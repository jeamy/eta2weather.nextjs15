import type { ParsedXmlData } from '@/reader/functions/types-constants/EtaConstants';
import { parseTimeWindow } from '@/utils/etaUtils';
import type { TimeWindowRange } from './zeitfensterValidation';

export type TimeWindowEdit = TimeWindowRange & {
  uri: string;
  current?: ParsedXmlData;
};

export function readTimeWindow(data?: ParsedXmlData): TimeWindowRange | null {
  // Read/display overnight values too; the editor only supports same-day writes.
  const parsed = parseTimeWindow((data?.strValue || data?.value || '').trim());
  return parsed && { start: parsed.start.padStart(5, '0'), end: parsed.end.padStart(5, '0') };
}

export function applyTimeWindowPatch(
  edits: Record<string, TimeWindowRange>,
  initialRanges: Record<string, TimeWindowRange | undefined>,
  uris: string[],
  patch: Partial<TimeWindowRange>,
) {
  const next = { ...edits };
  for (const uri of uris) {
    const initial = initialRanges[uri];
    if (!initial) return edits; // Do not partially apply a synced change to a group with missing data.
    next[uri] = { ...(edits[uri] ?? initial), ...patch };
  }
  return next;
}

export async function commitTimeWindowEdits(
  edits: TimeWindowEdit[],
  save: (edit: TimeWindowEdit) => Promise<void>,
  refresh: (uris: string[]) => Promise<boolean>,
) {
  const outcomes = await Promise.allSettled(edits.map(save));
  const saved = edits.filter((_, index) => outcomes[index].status === 'fulfilled');
  const failed = outcomes.flatMap((outcome, index) =>
    outcome.status === 'rejected' ? [{ uri: edits[index].uri, error: outcome.reason as unknown }] : [],
  );
  let readbackFailed = false;
  if (saved.length) {
    try {
      readbackFailed = !await refresh(saved.map(edit => edit.uri));
    } catch {
      readbackFailed = true;
    }
  }
  return { confirmed: readbackFailed ? [] : saved, savedCount: saved.length, failed, readbackFailed };
}

export function removeConfirmedWindowEdits(
  edits: Record<string, { start: string; end: string }>,
  confirmed: TimeWindowEdit[],
) {
  const remaining = { ...edits };
  for (const { uri, start, end } of confirmed) {
    if (remaining[uri]?.start === start && remaining[uri]?.end === end) {
      delete remaining[uri];
    }
  }
  return remaining;
}
