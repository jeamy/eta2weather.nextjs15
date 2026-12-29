export type TimeWindowRange = { start: string; end: string };
export const DAY_END_INDEX = 96;

function parseQuarterIndex(value: unknown): number | null {
  const index = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  return typeof index === 'number' && Number.isInteger(index) && index >= 0 && index <= DAY_END_INDEX
    ? index
    : null;
}

export function validateTimeWindowIndices(beginValue: unknown, endValue: unknown) {
  const begin = parseQuarterIndex(beginValue);
  const end = parseQuarterIndex(endValue);
  // Index 96 is 24:00 and can only be an end. The ETA uses 0/0 for inactive windows.
  if (begin === null || end === null || (!(begin === 0 && end === 0) && end <= begin)) return null;
  return { begin, end };
}

function timeToQuarterIndex(time: string): number | null {
  const match = /^(\d{1,2}):(00|15|30|45)$/.exec(time);
  if (!match) return null;
  return parseQuarterIndex(Number(match[1]) * 4 + Number(match[2]) / 15);
}

export function validateTimeWindow({ start, end }: TimeWindowRange) {
  const beginIndex = timeToQuarterIndex(start);
  const endIndex = timeToQuarterIndex(end);
  if (beginIndex === null || endIndex === null || beginIndex === DAY_END_INDEX) {
    return { valid: false, error: 'Beginn und Ende als HH:MM im 15-Minuten-Raster eingeben. 24:00 ist nur als Ende möglich.' } as const;
  }
  const indices = validateTimeWindowIndices(beginIndex, endIndex);
  if (!indices) {
    return {
      valid: false,
      error: endIndex < beginIndex
        ? 'Über Mitternacht: Bitte direkt an der ETA bearbeiten.'
        : 'Ende muss nach Beginn liegen. 00:00–00:00 deaktiviert das Zeitfenster.',
    } as const;
  }
  return { valid: true, ...indices } as const;
}
