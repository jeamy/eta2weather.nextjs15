import strictAssert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import type { DatabaseService } from './sqliteService';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`);
  console.log(`PASS: ${message}`);
}

function weatherPayload(temperature: number | string) {
  return {
    outdoor: {
      temperature: { value: temperature },
      humidity: { value: 71 },
    },
    pressure: { relative: { value: 1013 } },
    indoor: {
      temperature: { value: 21 },
      humidity: { value: 44 },
    },
    temp_and_humidity_ch1: {
      temperature: { value: 18 },
      humidity: { value: 52 },
    },
  };
}

function createPreviousYearDatabase(filePath: string, timestamp: string, year: number): void {
  const database = new Database(filePath);
  try {
    database.exec(`
      CREATE TABLE ecowitt_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        timestamp TEXT NOT NULL,
        year INTEGER NOT NULL,
        month INTEGER NOT NULL,
        day INTEGER NOT NULL,
        hour INTEGER NOT NULL,
        minute INTEGER NOT NULL,
        data TEXT NOT NULL,
        UNIQUE(year, month, day, hour, minute)
      );
      CREATE TABLE eta_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, timestamp TEXT NOT NULL);
      CREATE TABLE config_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, timestamp TEXT NOT NULL);
      CREATE TABLE temp_diff_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, timestamp TEXT NOT NULL);
      CREATE TABLE min_temp_status_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, timestamp TEXT NOT NULL);
    `);
    const date = new Date(timestamp);
    database.prepare(`
      INSERT INTO ecowitt_logs (timestamp, year, month, day, hour, minute, data)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      timestamp,
      year,
      date.getMonth() + 1,
      date.getDate(),
      date.getHours(),
      date.getMinutes(),
      JSON.stringify(weatherPayload(-2)),
    );
  } finally {
    database.close();
  }
}

function schemaSnapshot(db: Database.Database): unknown[] {
  return db.prepare('SELECT type, name, tbl_name, sql FROM sqlite_schema ORDER BY name').all();
}

async function testMigrationRollbackAndRestart(service: DatabaseService, filename: string): Promise<void> {
  const fixture = new Database(filename);
  try {
    fixture.exec(`
      CREATE TABLE config_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT, timestamp TEXT NOT NULL,
        year INTEGER NOT NULL, month INTEGER NOT NULL, day INTEGER NOT NULL,
        hour INTEGER NOT NULL, minute INTEGER NOT NULL, data TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(year, month, day, hour, minute)
      );
      CREATE TABLE temp_diff_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT, timestamp TEXT NOT NULL UNIQUE,
        diff REAL NOT NULL, slider_position INTEGER, t_soll REAL, t_delta REAL, indoor_temp REAL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX idx_temp_diff_timestamp ON temp_diff_logs(timestamp);
      CREATE TABLE migration_metadata (
        key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
      INSERT INTO config_logs VALUES (7, '2025-01-02T03:04:36Z', 2025, 1, 2, 3, 4, '{"legacy":true}', '2025-01-02 03:04:36');
      INSERT INTO temp_diff_logs VALUES (9, '2025-01-02T03:04:36Z', 1.5, 4, 20, 2, 19.5, '2025-01-02 03:04:36');
      INSERT INTO migration_metadata VALUES ('schema_version', '1', '2025-01-02 03:04:36');
      -- Fail the last write, after both table rebuilds have executed.
      CREATE TRIGGER fail_schema_version BEFORE INSERT ON migration_metadata
      WHEN NEW.key = 'schema_version' BEGIN SELECT RAISE(ABORT, 'simulated migration failure'); END;
    `);
    const oldSchema = schemaSnapshot(fixture);
    const configRows = fixture.prepare('SELECT * FROM config_logs').all() as Record<string, unknown>[];
    const tempDiffRows = fixture.prepare('SELECT * FROM temp_diff_logs').all();
    const metadataRows = fixture.prepare('SELECT * FROM migration_metadata').all();

    await strictAssert.rejects(service.initialize(), /simulated migration failure/);
    strictAssert.throws(() => service.getDatabase(), /Database not initialized/);
    strictAssert.equal(service.getCurrentYear(), null);
    strictAssert.deepEqual(schemaSnapshot(fixture), oldSchema);
    strictAssert.deepEqual(fixture.prepare('SELECT * FROM config_logs').all(), configRows);
    strictAssert.deepEqual(fixture.prepare('SELECT * FROM temp_diff_logs').all(), tempDiffRows);
    strictAssert.deepEqual(fixture.prepare('SELECT * FROM migration_metadata').all(), metadataRows);
    fixture.exec('DROP TRIGGER fail_schema_version');

    // Retry without resetting the singleton, then close and reopen as on restart.
    await service.initialize();
    await service.close();
    await service.initialize();
    const migrated = service.getDatabase();
    strictAssert.deepEqual(migrated.prepare('SELECT * FROM config_logs').all(), configRows.map(row => ({ ...row, second: 36 })));
    strictAssert.deepEqual(migrated.prepare('SELECT * FROM temp_diff_logs').all(), tempDiffRows);
    strictAssert.equal(migrated.prepare("SELECT type FROM pragma_table_info('temp_diff_logs') WHERE name = 'slider_position'").pluck().get(), 'REAL');
    strictAssert.equal(migrated.prepare("SELECT tbl_name FROM sqlite_schema WHERE name = 'idx_temp_diff_timestamp'").pluck().get(), 'temp_diff_logs');
    strictAssert.equal(migrated.prepare("SELECT value FROM migration_metadata WHERE key = 'schema_version'").pluck().get(), '2');
    strictAssert.equal(migrated.prepare("SELECT count(*) FROM sqlite_schema WHERE name IN ('config_logs_old', 'temp_diff_logs_old')").pluck().get(), 0);
    assert(true, 'failed schema migration rolls back both rebuilds and metadata; retry and restart retain the migrated data');
  } finally {
    fixture.close();
  }
}

async function testInterruptedMigrationLeftovers(service: DatabaseService, filename: string): Promise<void> {
  await service.close();
  const fixture = new Database(filename);
  try {
    fixture.exec(`
      ALTER TABLE config_logs RENAME TO config_logs_old;
      CREATE TABLE temp_diff_logs_old AS SELECT * FROM temp_diff_logs;
    `);
    const oldSchema = schemaSnapshot(fixture);
    const strandedConfig = fixture.prepare('SELECT * FROM config_logs_old').all();
    const strandedTempDiff = fixture.prepare('SELECT * FROM temp_diff_logs_old').all();
    const retainedTempDiff = fixture.prepare('SELECT * FROM temp_diff_logs').all();
    const metadata = fixture.prepare('SELECT * FROM migration_metadata').all();
    await strictAssert.rejects(service.initialize(), /migration blocked.*config_logs_old, temp_diff_logs_old.*Back up/);
    strictAssert.throws(() => service.getDatabase(), /Database not initialized/);
    strictAssert.deepEqual(schemaSnapshot(fixture), oldSchema);
    strictAssert.deepEqual(fixture.prepare('SELECT * FROM config_logs_old').all(), strandedConfig);
    strictAssert.deepEqual(fixture.prepare('SELECT * FROM temp_diff_logs_old').all(), strandedTempDiff);
    strictAssert.deepEqual(fixture.prepare('SELECT * FROM temp_diff_logs').all(), retainedTempDiff);
    strictAssert.deepEqual(fixture.prepare('SELECT * FROM migration_metadata').all(), metadata);
    assert(true, 'existing migration leftovers block startup without changing schema, rows, or metadata');
  } finally {
    fixture.close();
  }
}

async function main(): Promise<void> {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eta2weather-db-integration-'));
  const originalCwd = process.cwd();
  process.env.DATABASE_PATH = path.join(tempDir, 'database.db');

  const { DatabaseService } = await import('./sqliteService');
  const { DatabaseHelpers } = await import('./dbHelpers');
  const { GET: getDatabaseLog } = await import('../../app/api/logs/[...path]/route');
  const { GET: listLogs } = await import('../../app/api/logs/route');

  const service = DatabaseService.getInstance();

  try {
  const filename = path.join(tempDir, `eta2weather_${new Date().getFullYear()}.db`);
  await testMigrationRollbackAndRestart(service, filename);
  await testInterruptedMigrationLeftovers(service, filename);
  fs.unlinkSync(filename); // Keep the remaining checks on a freshly created temporary database.
  await service.initialize();

  const boundaryEnd = new Date(new Date().getFullYear(), 0, 1, 12, 0, 0, 0);
  const previousTimestamp = new Date(boundaryEnd.getTime() - 12 * 60 * 60 * 1000).toISOString();
  const currentTimestamp = new Date(boundaryEnd.getTime() - 60 * 60 * 1000).toISOString();
  const previousYear = boundaryEnd.getFullYear() - 1;
  const currentYear = boundaryEnd.getFullYear();

  createPreviousYearDatabase(
    path.join(tempDir, `eta2weather_${previousYear}.db`),
    previousTimestamp,
    previousYear,
  );

  const currentDatabase = service.getDatabase();
  const currentDate = new Date(currentTimestamp);
  currentDatabase.prepare(`
    INSERT INTO ecowitt_logs (timestamp, year, month, day, hour, minute, data)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    currentTimestamp,
    currentYear,
    currentDate.getMonth() + 1,
    currentDate.getDate(),
    currentDate.getHours(),
    currentDate.getMinutes(),
    JSON.stringify({ temperature: 3.5, indoorTemperature: 21, allData: weatherPayload('3,5') }),
  );

  const helpers = new DatabaseHelpers();
  const rows = await helpers.getWeatherData('24h', boundaryEnd);
  assert(rows.length === 2, 'weather query combines rows across the year boundary');
  assert(rows[0].timestamp === previousTimestamp, 'cross-year weather rows remain chronological');
  assert(rows[0].channels.ch1.temperature === 18, 'cross-year query uses normal channel parsing');
  assert(rows[0].temperature === -2, 'legacy raw sensor readings are retained');
  assert(rows[1].temperature === 3.5 && rows[1].indoor.temperature === 21, 'nested live readings and decimal commas are parsed');
  assert(rows[1].humidity === 71 && rows[1].indoor.humidity === 44 && rows[1].pressure === 1013, 'nested humidity and pressure are parsed');
  assert(rows[1].channels.ch1.temperature === 18 && rows[1].channels.ch1.humidity === 52, 'nested additional channels are parsed');

  const recentDate = new Date(Date.now() - 10_000);
  const recentTimestamp = recentDate.toISOString();
  currentDatabase.prepare(`
    INSERT OR REPLACE INTO ecowitt_logs (timestamp, year, month, day, hour, minute, data)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    recentTimestamp, recentDate.getFullYear(), recentDate.getMonth() + 1, recentDate.getDate(),
    recentDate.getHours(), recentDate.getMinutes(),
    JSON.stringify({ temperature: 9.1, indoorTemperature: 21.4, allData: weatherPayload('9.1') }),
  );
  const { GET: getWeather } = await import('../../app/api/weather/route');
  const weatherResponse = await getWeather(new Request('http://localhost/api/weather?range=24h'));
  const weatherRows = await weatherResponse.json();
  const recentPoint = weatherRows.find((row: { timestamp: string }) => row.timestamp === recentTimestamp);
  assert(weatherResponse.status === 200 && recentPoint?.temperature === 9.1, 'weather API returns real values from nested database records');
  assert(recentPoint.indoor.temperature === 21 && recentPoint.channels.ch1.temperature === 18, 'weather API includes nested indoor and channel readings');

  const logPaths = await helpers.getLogsAsFilePaths('ecowitt', 1);
  assert(logPaths.length === 1, 'SQLite-backed log listing enforces its requested limit');
  assert(logPaths[0].startsWith(`ecowitt/${currentYear}/`), 'the global limit selects the newest year first');
  assert(logPaths[0].includes('-id'), 'SQLite-backed log listing returns addressable row identifiers');

  process.chdir(tempDir);
  const response = await getDatabaseLog(
    new Request(`http://localhost/api/logs/${logPaths[0]}`),
    { params: Promise.resolve({ path: logPaths[0].split('/') }) },
  );
  const body = await response.text();
  assert(response.status === 200, 'virtual SQLite log path is served through the API route');
  assert(response.headers.get('content-type')?.includes('application/xml'), 'virtual weather log has XML content type');
  assert(body.includes('<ecowittData'), 'virtual weather log renders the stored database payload');

  const listResponse = await listLogs(new Request('http://localhost/api/logs?limit=1'));
  const listedLogs = await listResponse.json() as Array<{ time: string; date: string }>;
  assert(/^\d{2}:\d{2}:\d{2}$/.test(listedLogs[0]?.time || ''), 'log list preserves seconds in display time');
  assert(/T\d{2}:\d{2}:\d{2}$/.test(listedLogs[0]?.date || ''), 'log list preserves seconds in sort timestamp');
  } finally {
    process.chdir(originalCwd);
    await service.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

void main();
