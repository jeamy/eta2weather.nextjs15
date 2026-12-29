import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MenuNode } from '@/types/menu';
import { useEtaData } from '@/hooks/useEtaData';
import { API } from '@/constants/apiPaths';
import { useToast } from '@/components/ToastProvider';
import { applyTimeWindowPatch, commitTimeWindowEdits, readTimeWindow, removeConfirmedWindowEdits, type TimeWindowEdit } from '@/utils/zeitfensterSave';
import { DAY_END_INDEX, validateTimeWindow, type TimeWindowRange } from '@/utils/zeitfensterValidation';
import { findHeatingTimeNode } from '@/utils/etaUtils';

interface ZeitfensterTabProps {
  menuItems: MenuNode[];
}

function isDayNode(n: MenuNode): boolean {
  return ['Montag','Dienstag','Mittwoch','Donnerstag','Freitag','Samstag','Sonntag'].includes(n.name);
}

function isZeitfensterNode(n: MenuNode): boolean {
  return /^Zeitfenster\s+[1-3]$/.test(n.name);
}

const indexToTime = (idx: number) => {
  const clamped = Math.max(0, Math.min(DAY_END_INDEX, Math.round(idx)));
  const total = clamped * 15;
  const hh = Math.floor(total / 60);
  const mm = total % 60;
  const pad = (n: number) => n.toString().padStart(2, '0');
  return `${pad(hh)}:${pad(mm)}`;
};

async function saveZeitfenster({ uri, current, start, end }: TimeWindowEdit) {
  const validation = validateTimeWindow({ start, end });
  if (!validation.valid) throw new Error(validation.error);
  if (!current || !readTimeWindow(current)) throw new Error('Keine aktuellen ETA-Daten');
  const { begin, end: endIdx } = validation;
  const res = await fetch(API.ETA_UPDATE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: uri, value: current.value, begin: String(begin), end: String(endIdx) })
  });
  const json = await res.json();
  if (!res.ok || json?.error) {
    throw new Error(json?.error || `Fehler ${res.status}`);
  }
}

// Timeline (0–24h) for a day's windows
const DayTimeline: React.FC<{
  windows: MenuNode[];
  ranges: Record<string, TimeWindowRange | undefined>;
  lockedUris: ReadonlySet<string>;
  onChange: (uri: string, start: string, end: string) => void;
}> = ({ windows, ranges, lockedUris, onChange }) => {
  const barRef = useRef<HTMLDivElement>(null);
  const segments = useMemo(() => windows.flatMap(({ uri }) => {
    const range = ranges[uri];
    if (!range) return [];
    const validation = validateTimeWindow(range);
    if (!validation.valid || validation.end === validation.begin) return [];
    const { begin: b, end: e } = validation;
    const left = (b / DAY_END_INDEX) * 100;
    const width = ((e - b) / DAY_END_INDEX) * 100;
    return [{ left, width, ...range, uri, b, e }];
  }), [windows, ranges]);

  type DragType = 'left' | 'right' | 'move';
  const [drag, setDrag] = useState<null | {
    uri: string;
    type: DragType;
    startIdx: number;
    endIdx: number;
    grabOffset?: number;
    leftLimit?: number;
    rightLimit?: number;
  }>(null);
  const [bump, setBump] = useState<Record<string, boolean>>({});
  const [activeTooltip, setActiveTooltip] = useState<string | null>(null);
  const downRef = useRef<{ uri: string; idx: number; time: number } | null>(null);

  const triggerBump = useCallback((uri: string) => {
    setBump(prev => {
      if (prev[uri]) return prev;
      const next = { ...prev, [uri]: true };
      setTimeout(() => {
        setBump(p => {
          const next = { ...p };
          delete next[uri];
          return next;
        });
      }, 160);
      return next;
    });
  }, []);

  const pxToIndex = (clientX: number) => {
    const rect = barRef.current?.getBoundingClientRect();
    if (!rect) return 0;
    const rel = Math.min(Math.max(clientX - rect.left, 0), rect.width);
    const ratio = rect.width === 0 ? 0 : rel / rect.width;
    return Math.round(ratio * DAY_END_INDEX);
  };

  useEffect(() => {
    if (!drag) return;
    const handleMove = (e: PointerEvent) => {
      if (e.cancelable) e.preventDefault();
      const idx = pxToIndex(e.clientX);
      if (drag.type === 'left') {
        const leftLimit = drag.leftLimit ?? 0;
        const unclamped = idx;
        const newStart = Math.min(Math.max(leftLimit, idx), drag.endIdx - 1);
        if (unclamped < leftLimit || unclamped > drag.endIdx - 1) triggerBump(drag.uri);
        onChange(drag.uri, indexToTime(newStart), indexToTime(drag.endIdx));
      } else if (drag.type === 'right') {
        const rightLimit = drag.rightLimit ?? DAY_END_INDEX;
        const unclamped = idx;
        const newEnd = Math.max(Math.min(rightLimit, idx), drag.startIdx + 1);
        if (unclamped > rightLimit || unclamped < drag.startIdx + 1) triggerBump(drag.uri);
        onChange(drag.uri, indexToTime(drag.startIdx), indexToTime(newEnd));
      } else if (drag.type === 'move') {
        const span = drag.endIdx - drag.startIdx;
        let newStart = idx - (drag.grabOffset ?? 0);
        const leftLimit = drag.leftLimit ?? 0;
        const rightLimit = (drag.rightLimit ?? DAY_END_INDEX) - span;
        const unclamped = newStart;
        newStart = Math.min(Math.max(leftLimit, newStart), rightLimit);
        if (unclamped < leftLimit || unclamped > rightLimit) triggerBump(drag.uri);
        const newEnd = newStart + span;
        onChange(drag.uri, indexToTime(newStart), indexToTime(newEnd));
      }
    };
    const handleUp = (e: PointerEvent) => {
      // Tap-to-toggle bubble if it was a quick, small move
      const d = downRef.current;
      if (d) {
        const upIdx = pxToIndex(e.clientX);
        const moved = Math.abs(upIdx - d.idx);
        const dt = performance.now() - d.time;
        if (moved <= 1 && dt < 300) {
          setActiveTooltip(prev => (prev === d.uri ? null : d.uri));
        }
      }
      downRef.current = null;
      setDrag(null);
    };
    const handleCancel = () => {
      downRef.current = null;
      setDrag(null);
    };
    window.addEventListener('pointermove', handleMove, { passive: false });
    window.addEventListener('pointerup', handleUp, { once: true });
    window.addEventListener('pointercancel', handleCancel, { once: true });
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleCancel);
    };
  }, [drag, onChange, triggerBump]);

  const ticks = Array.from({ length: 13 }, (_, i) => i * 2);
  const labelTicks = [0, 6, 12, 18, 24];

  return (
    <div className="w-full">
      <div ref={barRef} className="relative h-3 sm:h-3 w-full rounded bg-raised-2 overflow-visible touch-none select-none">
        {ticks.map((t) => {
          const isMajor = t === 0 || t === 12 || t === 24;
          return (
            <div
              key={`tick-${t}`}
              className={`absolute top-0 bottom-0 ${isMajor ? 'bg-line-strong' : 'bg-line'}`}
              style={{ left: `${(t / 24) * 100}%`, width: isMajor ? '1px' : '1px' }}
            />
          );
        })}
        {segments.map((s, i) => (
          <div
            key={`seg-${i}`}
            className={`group absolute top-0 bottom-0 bg-primary ${lockedUris.has(s.uri) ? 'cursor-not-allowed' : 'cursor-grab'} ${bump[s.uri] ? 'timeline-shake' : ''}`}
            style={{ left: `${s.left}%`, width: `${s.width}%` }}
            tabIndex={0}
            aria-label={`${s.start} – ${s.end}`}
            onPointerDown={(e) => {
              if (lockedUris.has(s.uri)) return;
              if (e.cancelable) e.preventDefault();
              const idx = pxToIndex(e.clientX);
              const grabOffset = idx - s.b; // distance from start edge in indices
              const others = segments.filter(o => o.uri !== s.uri);
              const leftLimit = Math.max(0, ...[0, ...others.filter(o => o.e <= s.b).map(o => o.e)]);
              const rightLimit = Math.min(DAY_END_INDEX, ...others.filter(o => o.b >= s.e).map(o => o.b));
              downRef.current = { uri: s.uri, idx, time: performance.now() };
              setDrag({ uri: s.uri, type: 'move', startIdx: s.b, endIdx: s.e, grabOffset, leftLimit, rightLimit });
            }}
          >
            <div
              className={`absolute inset-y-0 left-0 w-2 ${lockedUris.has(s.uri) ? 'hidden' : 'cursor-ew-resize'}`}
              onPointerDown={(e) => {
                e.stopPropagation();
                if (e.cancelable) e.preventDefault();
                const others = segments.filter(o => o.uri !== s.uri);
                const leftLimit = Math.max(0, ...[0, ...others.filter(o => o.e <= s.e).map(o => o.e)]);
                setDrag({ uri: s.uri, type: 'left', startIdx: s.b, endIdx: s.e, leftLimit });
              }}
              aria-label="Start verschieben"
            >
              <span className="absolute top-1/2 -translate-y-1/2 -left-0.5 h-4 w-1.5 rounded bg-surface ring-1 ring-line-strong shadow pointer-events-none"></span>
            </div>
            <div
              className={`absolute inset-y-0 right-0 w-2 ${lockedUris.has(s.uri) ? 'hidden' : 'cursor-ew-resize'}`}
              onPointerDown={(e) => {
                e.stopPropagation();
                if (e.cancelable) e.preventDefault();
                const others = segments.filter(o => o.uri !== s.uri);
                const rightLimit = Math.min(DAY_END_INDEX, ...others.filter(o => o.b >= s.b).map(o => o.b));
                setDrag({ uri: s.uri, type: 'right', startIdx: s.b, endIdx: s.e, rightLimit });
              }}
              aria-label="Ende verschieben"
            >
              <span className="absolute top-1/2 -translate-y-1/2 -right-0.5 h-4 w-1.5 rounded bg-surface ring-1 ring-line-strong shadow pointer-events-none"></span>
            </div>
            <div className={`absolute -top-7 left-1/2 -translate-x-1/2 whitespace-nowrap rounded bg-strong text-bg text-[10px] px-2 py-1 shadow ${activeTooltip === s.uri ? 'block' : 'hidden'} group-hover:block group-focus:block pointer-events-none z-10`}>
              {s.start} – {s.end}
              <span className="absolute -bottom-1 left-1/2 -translate-x-1/2 w-2 h-2 bg-strong rotate-45"></span>
            </div>
          </div>
        ))}
      </div>
      <div className="mt-1 flex justify-between text-[10px] sm:text-xs text-muted">
        {labelTicks.map((t) => (
          <span key={`label-${t}`}>{t}</span>
        ))}
      </div>
    </div>
  );
};

const SectionHeader: React.FC<{ title: string, action?: React.ReactNode }>= ({ title, action }) => (
  <div className="flex justify-between items-center h-12 mb-2">
    <h2 className="text-lg font-semibold">{title}</h2>
    {action ?? null}
  </div>
);

export const ZeitfensterTab: React.FC<ZeitfensterTabProps> = ({ menuItems }) => {
  const { showToast } = useToast();
  const heizzeiten = useMemo(() => findHeatingTimeNode(menuItems), [menuItems]);

  const tagFenster = useMemo(() => {
    if (!heizzeiten) return [] as { day: string; windows: MenuNode[] }[];
    return (heizzeiten.children || [])
      .filter(isDayNode)
      .map(day => ({
        day: day.name,
        windows: (day.children || []).filter(isZeitfensterNode)
      }));
  }, [heizzeiten]);

  const allUris = useMemo(() => tagFenster.flatMap(d => d.windows.map(w => w.uri)), [tagFenster]);
  const { values, loading, error, fetchValues } = useEtaData();
  const [saving, setSaving] = useState<Record<string, boolean>>({});
  const [edited, setEdited] = useState<Record<string, TimeWindowRange>>({});
  const [syncedWindows, setSyncedWindows] = useState<Record<string, boolean>>({});
  const isSaving = Object.values(saving).some(Boolean);

  const reload = useCallback(() => fetchValues(allUris, { chunkSize: 50, concurrency: 3 }), [allUris, fetchValues]);
  useEffect(() => {
    if (allUris.length) void reload();
  }, [allUris.length, reload]);

  const initialRanges = useMemo(() => {
    const result: Record<string, TimeWindowRange | undefined> = {};
    for (const uri of allUris) {
      // The hook can retain cached values for failed reads and clears errors when retrying.
      const range = !error[uri] && !loading[uri] && readTimeWindow(values[uri]);
      if (range) result[uri] = range;
    }
    return result;
  }, [allUris, error, loading, values]);

  const ranges = useMemo(() => Object.fromEntries(Object.entries(initialRanges).map(([uri, initial]) => [
    uri, edited[uri] ?? initial,
  ])), [initialRanges, edited]);

  const syncedGroups = useMemo(() => {
    const groups: Record<string, string[]> = {};
    for (const { windows } of tagFenster) {
      for (const { name, uri } of windows) {
        if (!syncedWindows[uri]) continue;
        const num = name.match(/(\d+)/)?.[1] ?? '';
        (groups[num] ??= []).push(uri);
      }
    }
    return groups;
  }, [tagFenster, syncedWindows]);

  const lockedUris = useMemo(() => new Set(
    Object.values(syncedGroups).filter(group => group.some(uri => !initialRanges[uri])).flat(),
  ), [syncedGroups, initialRanges]);

  const dirtyEdits = useMemo(() => {
    const result: Record<string, TimeWindowEdit | undefined> = {};
    for (const uri of allUris) {
      const initial = initialRanges[uri];
      const range = ranges[uri];
      if (initial && range && (range.start !== initial.start || range.end !== initial.end)) {
        result[uri] = { uri, current: values[uri], ...range };
      }
    }
    return result;
  }, [allUris, initialRanges, ranges, values]);

  const saveEdits = useCallback(async (edits: TimeWindowEdit[], groupNumber?: string) => {
    if (!edits.length) return;
    // Validate the entire group before any ETA write. Transport errors are still handled per window.
    for (const edit of edits) {
      const validation = validateTimeWindow(edit);
      if (!validation.valid) {
        showToast(validation.error, 'error');
        return;
      }
    }
    const savingState = (busy: boolean) => Object.fromEntries(edits.map(({ uri }) => [uri, busy]));
    setSaving(prev => ({ ...prev, ...savingState(true) }));
    try {
      const result = await commitTimeWindowEdits(edits, saveZeitfenster, fetchValues);
      setEdited(prev => removeConfirmedWindowEdits(prev, result.confirmed));
      if (result.failed.length || result.readbackFailed) {
        if (!groupNumber) {
          if (result.failed.length) throw result.failed[0].error;
          throw new Error('Gespeichert, aber Nachlesen fehlgeschlagen');
        }
        const message = result.readbackFailed
          ? 'Nachlesen fehlgeschlagen; Eingaben bleiben erhalten'
          : `${result.failed.length} fehlgeschlagen`;
        showToast(`${result.savedCount}/${edits.length} gespeichert; ${message}`, 'error');
      } else {
        showToast(groupNumber
          ? `Zeitfenster ${groupNumber} für ${result.savedCount} Tage gespeichert`
          : 'Zeitfenster gespeichert', 'success');
      }
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Speichern fehlgeschlagen', 'error');
    } finally {
      setSaving(prev => ({ ...prev, ...savingState(false) }));
    }
  }, [fetchValues, showToast]);

  const handleTimeChange = useCallback((uri: string, patch: Partial<TimeWindowRange>) => {
    if (!initialRanges[uri]) return;
    const group = Object.values(syncedGroups).find(uris => uris.includes(uri));
    setEdited(prev => applyTimeWindowPatch(prev, initialRanges, group ?? [uri], patch));
  }, [initialRanges, syncedGroups]);

  const handleTimelineChange = useCallback((uri: string, start: string, end: string) => {
    const range = ranges[uri];
    if (!range) return;
    const patch: Partial<TimeWindowRange> = {};
    // A one-sided resize only updates that endpoint on synced days.
    if (start !== range.start) patch.start = start;
    if (end !== range.end) patch.end = end;
    if (Object.keys(patch).length) handleTimeChange(uri, patch);
  }, [ranges, handleTimeChange]);

  if (!heizzeiten) {
    return (
      <div className="card">
        <SectionHeader title="Heiz-Zeitfenster" />
        <div className="alert alert--warning">Keine Heizzeiten gefunden.</div>
      </div>
    );
  }

  return (
    <div className="card">
      <SectionHeader title="Heiz-Zeitfenster" action={allUris.some(uri => !initialRanges[uri] && !loading[uri]) && (
        <button className="btn btn--ghost" disabled={isSaving || Object.values(loading).some(Boolean)} onClick={() => void reload()}>
          Neu laden
        </button>
      )} />
      <div className="schedule__days">
        {tagFenster.map(({ day, windows }) => (
          <div key={day} className="border rounded-md">
            <div className="px-3 py-2 bg-raised-2 text-sm font-medium text-muted">{day}</div>
            <div className="px-3 py-3">
              <DayTimeline
                windows={windows}
                ranges={ranges}
                lockedUris={lockedUris}
                onChange={handleTimelineChange}
              />
            </div>
            <div className="divide-y">
              {windows.map(w => {
                const uri = w.uri;
                const num = w.name.match(/(\d+)/)?.[1] ?? '';
                const range = ranges[uri];
                const badge = <span className="inline-flex shrink-0 items-center justify-center w-8 h-8 sm:w-7 sm:h-7 rounded-full bg-primary accent-ink text-base sm:text-sm font-semibold">{num}</span>;
                if (!range) return (
                  <div key={uri} className="px-3 py-3 flex items-center gap-3">
                    {badge}
                    <span className="text-sm text-muted">{loading[uri] ? 'Zeitfenster wird geladen…' : 'Zeitfenster nicht verfügbar'}</span>
                  </div>
                );
                const validation = validateTimeWindow(range);
                const edit = dirtyEdits[uri];
                const isSynced = !!syncedWindows[uri];
                const group = isSynced ? syncedGroups[num] ?? [] : [];
                const groupEdits = group.flatMap(target => dirtyEdits[target] ?? []);
                const showGroupSave = group.length > 1 && groupEdits.length > 0;
                const groupUnavailable = lockedUris.has(uri);
                const groupInvalid = showGroupSave && groupEdits.some(edit => !validateTimeWindow(edit).valid);

                return (
                  <div key={uri} className="px-3 py-3 flex flex-col gap-3">
                    <div className="flex items-center gap-3">
                      {badge}
                      <div className="flex min-w-0 items-center gap-2 flex-1">
                        <input
                          type="text"
                          aria-label="Beginn (HH:MM)"
                          aria-invalid={!!edit && !validation.valid}
                          placeholder="HH:MM"
                          value={range.start}
                          disabled={groupUnavailable}
                          onChange={(e) => handleTimeChange(uri, { start: e.target.value })}
                          className="input min-w-0 min-h-[44px] text-base sm:text-sm flex-1 sm:w-28"
                        />
                        <span className="text-muted">-</span>
                        <input
                          type="text"
                          aria-label="Ende (HH:MM, auch 24:00)"
                          aria-invalid={!!edit && !validation.valid}
                          placeholder="HH:MM"
                          value={range.end}
                          disabled={groupUnavailable}
                          onChange={(e) => handleTimeChange(uri, { end: e.target.value })}
                          className="input min-w-0 min-h-[44px] text-base sm:text-sm flex-1 sm:w-28"
                        />
                      </div>
                    </div>
                    {!validation.valid && <span className="text-xs text-muted" role="status">{validation.error}</span>}
                    {validation.valid && validation.end === 0 && <span className="text-xs text-muted">Inaktiv</span>}
                    {groupUnavailable && !isSaving && <span className="text-xs text-muted">Ein Sync-Partner ist nicht verfügbar. Bitte neu laden oder Sync hier ausschalten.</span>}
                    <div className="flex items-center justify-between gap-3">
                      <label className="flex items-center gap-1 cursor-pointer whitespace-nowrap min-h-[44px]">
                        <input
                          type="checkbox"
                          checked={isSynced}
                          onChange={(e) => {
                            setSyncedWindows(prev => ({
                              ...prev,
                              [uri]: e.target.checked
                            }));
                          }}
                          className="rounded"
                        />
                        <span className="text-xs text-muted">Sync</span>
                      </label>
                      <div className="flex items-center gap-2">
                        {showGroupSave ? (
                          <button
                            className={`btn btn--success min-w-[44px] min-h-[44px] disabled:opacity-50`}
                            aria-label="Alle speichern"
                            title={groupInvalid ? 'Bitte alle geänderten Zeitfenster der Gruppe prüfen' : `${group.length} synchronisierte Zeitfenster speichern`}
                            disabled={isSaving || groupInvalid || groupUnavailable}
                            onClick={() => void saveEdits(groupEdits, num)}
                          >
                            ✓✓
                          </button>
                        ) : (
                          <button
                            className={`btn btn--primary min-w-[44px] min-h-[44px] disabled:opacity-50`}
                            aria-label="Speichern"
                            title="Speichern"
                            disabled={!edit || !validation.valid || isSaving}
                            onClick={() => { if (edit) void saveEdits([edit]); }}
                          >
                            ✓
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

export default ZeitfensterTab;
