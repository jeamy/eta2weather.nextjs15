import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import {
  applyTheme,
  DEFAULT_PALETTE_ID,
  THEME_MODE_KEY,
  THEME_PALETTE_KEY,
  THEME_PALETTES,
  themeInitScript,
  type ThemeMode,
} from './themePalettes';

function createDocument() {
  const dataset: Record<string, string> = {};
  const css: Record<string, string> = {};
  const document = {
    documentElement: { dataset, style: { setProperty: (name: string, value: string) => { css[name] = value; } } },
  };
  return { document, dataset, css };
}

const initScript = themeInitScript();
function initTheme(storedMode: string | null, storedPalette: string | null, preferLight = false) {
  const { document, dataset, css } = createDocument();
  const storage: Record<string, string | null> = { [THEME_MODE_KEY]: storedMode, [THEME_PALETTE_KEY]: storedPalette };
  runInNewContext(initScript, {
    document,
    localStorage: { getItem: (key: string) => storage[key] },
    matchMedia: (query: string) => ({ matches: preferLight && query === '(prefers-color-scheme: light)' }),
  });
  return { dataset, css };
}

function liveTheme(mode: ThemeMode, palette: string) {
  const { document, dataset, css } = createDocument();
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { value: document, configurable: true });
  try {
    applyTheme(mode, palette);
  } finally {
    if (previous) Object.defineProperty(globalThis, 'document', previous);
    else Reflect.deleteProperty(globalThis, 'document');
  }
  return { dataset, css };
}

function luminance(hex: string) {
  assert.match(hex, /^#[0-9a-f]{6}$/i);
  const rgb = Number.parseInt(hex.slice(1), 16);
  const linear = (part: number) => {
    const srgb = part / 255;
    return srgb > 0.04045 ? ((srgb + 0.055) / 1.055) ** 2.4 : srgb / 12.92;
  };
  return 0.2126 * linear(rgb >> 16) + 0.7152 * linear((rgb >> 8) & 255) + 0.0722 * linear(rgb & 255);
}

function contrast(a: string, b: string) {
  const l1 = luminance(a);
  const l2 = luminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

let checked = 0;
let minimum = Infinity;
for (const palette of THEME_PALETTES) {
  for (const mode of ['light', 'dark'] as const) {
    const initial = initTheme(mode, palette.id);
    const live = liveTheme(mode, palette.id);
    assert.deepEqual(initial, live, `Initial and live theme differ for ${palette.id}/${mode}`);
    assert.deepEqual(live.dataset, { mode, palette: palette.id });
    assert.equal(live.css['--color-a'], palette[mode].a);
    assert.equal(live.css['--color-b'], palette[mode].b);
    assert.equal(live.css['--color-c'], palette[mode].c);
    const ratio = contrast(live.css['--accent-ink'], live.css['--color-a']);
    assert.ok(ratio >= 4.5, `${palette.id}/${mode} accent contrast was only ${ratio.toFixed(2)}:1`);
    minimum = Math.min(minimum, ratio);
    checked++;
  }
}
assert.ok(checked >= 28);
assert.deepEqual(initTheme(null, null, true), liveTheme('light', DEFAULT_PALETTE_ID));
assert.deepEqual(initTheme('invalid', 'missing'), liveTheme('dark', DEFAULT_PALETTE_ID));
assert.deepEqual(liveTheme('dark', 'missing'), liveTheme('dark', DEFAULT_PALETTE_ID));
console.log(`PASS: all ${checked} initial/live theme pairs meet 4.5:1 accent contrast (minimum ${minimum.toFixed(2)}:1)`);
