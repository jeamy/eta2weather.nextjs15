import { NextRequest, NextResponse } from 'next/server';
import { EtaApi } from '@/reader/functions/EtaApi';
import { getConfig, getNames2Id } from '@/utils/cache';
import { requireWriteAccess } from '@/utils/apiAuth';
import { getHeatingButtonIds } from '@/lib/heatingMode';
import { normalizeEtaVariableId } from '@/utils/etaIdentifiers';
import { validateTimeWindowIndices } from '@/utils/zeitfensterValidation';

export async function POST(request: NextRequest) {
  let etaApi: EtaApi | null = null;

  try {
    const authError = requireWriteAccess(request);
    if (authError) return authError;

    const body: unknown = await request.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
    }
    const { id, value, begin = '0', end = '0' } = body as Record<string, unknown>;

    if (typeof id !== 'string' || !id.trim() || value === undefined || value === null) {
      return NextResponse.json(
        { error: 'Missing required parameters' },
        { status: 400 }
      );
    }

    const normalizedId = normalizeEtaVariableId(id);
    if (!normalizedId) {
      return NextResponse.json({ error: 'Invalid ETA variable id' }, { status: 400 });
    }
    // The generic update route still defaults each omitted offset to zero (including scalar writes).
    // Explicit offsets are now restricted to a same-day ETA range or the inactive 0/0 pair.
    const range = validateTimeWindowIndices(begin, end);
    if (!range) {
      return NextResponse.json({ error: 'Ungültiges Zeitfenster: 0–96, Ende nach Beginn oder 0/0 (inaktiv).' }, { status: 400 });
    }

    const config = await getConfig();
    const modeIds = Object.values(getHeatingButtonIds(await getNames2Id()));
    if (modeIds.some(modeId => normalizeEtaVariableId(modeId) === normalizedId)) {
      return NextResponse.json(
        { error: 'Heating mode buttons must be changed through the heating-mode endpoint' },
        { status: 400 }
      );
    }

    if (!config.s_eta) {
      return NextResponse.json(
        { error: 'ETA server address not configured' },
        { status: 500 }
      );
    }

    etaApi = new EtaApi(config.s_eta);
    const result = await etaApi.setUserVar(normalizedId, String(value), String(range.begin), String(range.end));

    if (result.error) {
      console.error('ETA API error result:', result);
      return NextResponse.json(
        { error: `ETA API error: ${result.error}` },
        { status: 500 }
      );
    }

    if (!result.result) {
      console.error('No result from ETA API');
      return NextResponse.json(
        { error: 'No response from ETA API' },
        { status: 500 }
      );
    }

    return NextResponse.json({ success: true, data: result.result });
  } catch (error) {
    console.error('Error in eta/update:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to update ETA data' },
      { status: 500 }
    );
  } finally {
    etaApi?.dispose();
  }
}
