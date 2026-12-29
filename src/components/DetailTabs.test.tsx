import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import DetailTabs from './DetailTabs';

const tabs = [
  { key: 'indoor', label: 'Innen', icon: 'Icon', content: 'Innenwerte' },
  { key: 'outdoor', label: 'Außen', icon: 'Icon', content: 'Außenwerte' },
];
const html = renderToStaticMarkup(
  <>
    <DetailTabs label="Erste Kategorien" tabs={tabs} selectedIndex={0} onSelect={() => {}} />
    <DetailTabs label="Zweite Kategorien" tabs={tabs} selectedIndex={1} onSelect={() => {}} />
  </>,
);

const readAttrs = (tag: string) => Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, key, value]) => [key, value]));
const tabAttrs = (role: string) => [...html.matchAll(/<(?:button|div) [^>]+>/g)]
  .map(([tag]) => readAttrs(tag))
  .filter(attrs => attrs.role === role);

assert.deepEqual(tabAttrs('tablist').map(attrs => attrs['aria-label']), ['Erste Kategorien', 'Zweite Kategorien']);
const tabButtons = tabAttrs('tab');
const panels = tabAttrs('tabpanel');
assert.equal(tabButtons.length, 4);
assert.equal(panels.length, 4);
assert.equal(new Set([...tabButtons, ...panels].map(attrs => attrs.id)).size, 8);
for (const [index, button] of tabButtons.entries()) {
  const selected = index === 0 || index === 3;
  const panel = panels.find(attrs => attrs.id === button['aria-controls']);
  assert.ok(panel);
  assert.equal(panel['aria-labelledby'], button.id);
  assert.equal(panel.hidden !== undefined, !selected);
  assert.equal(panel.tabindex, '0');
  assert.equal(button['aria-selected'], String(selected));
  assert.equal(button.tabindex, selected ? '0' : '-1');
  assert.equal(button.type, 'button');
  assert.equal(button['aria-label'], tabs[index % tabs.length].label);
}
assert.equal(renderToStaticMarkup(
  <DetailTabs label="Keine Kategorien" tabs={[]} selectedIndex={0} onSelect={() => {}} />,
), '');
console.log('PASS: detail tab groups have unique linked panels, labels and a single initial tab stop');
