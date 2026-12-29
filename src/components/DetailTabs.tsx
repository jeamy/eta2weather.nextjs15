import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

interface DetailTab {
  key: string;
  label: string;
  icon: ReactNode;
  content: ReactNode;
}

interface DetailTabsProps {
  label: string;
  tabs: DetailTab[];
  selectedIndex: number;
  onSelect: (index: number) => void;
}

export default function DetailTabs({ label, tabs, selectedIndex, onSelect }: DetailTabsProps) {
  const id = useId();
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const [focusedIndex, setFocusedIndex] = useState<number | null>(null);
  const tabStop = focusedIndex !== null && focusedIndex < tabs.length ? focusedIndex : selectedIndex;
  const tabId = (index: number) => `${id}-tab-${index}`;
  const panelId = (index: number) => `${id}-panel-${index}`;

  function moveFocus(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;

    let next: number;
    switch (event.key) {
      case 'ArrowLeft': next = (index - 1 + tabs.length) % tabs.length; break;
      case 'ArrowRight': next = (index + 1) % tabs.length; break;
      case 'Home': next = 0; break;
      case 'End': next = tabs.length - 1; break;
      default: return;
    }

    // Use manual activation: focusing another tab must not start a network request.
    // Enter and Space activate the focused tab via the native button click.
    event.preventDefault();
    buttons.current[next]?.focus();
  }

  if (!tabs.length) return null;

  return (
    <div>
      <div
        className="tabs__list tabs__list--sticky"
        role="tablist"
        aria-label={label}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setFocusedIndex(null);
        }}
      >
        {tabs.map((tab, index) => {
          const selected = selectedIndex === index;
          return (
            <button
              key={tab.key}
              ref={(button) => { buttons.current[index] = button; }}
              type="button"
              role="tab"
              id={tabId(index)}
              aria-label={tab.label}
              aria-selected={selected}
              aria-controls={panelId(index)}
              tabIndex={tabStop === index ? 0 : -1}
              className={`tabs__button${selected ? ' tabs__button--active' : ''}`}
              title={tab.label}
              onFocus={() => setFocusedIndex(index)}
              onKeyDown={(event) => moveFocus(event, index)}
              onClick={() => onSelect(index)}
            >
              <span className="tabs__icon" aria-hidden="true">{tab.icon}</span>
              <span className="tabs__label">{tab.label}</span>
            </button>
          );
        })}
      </div>
      <div>
        {tabs.map((tab, index) => (
          <div
            key={tab.key}
            className="tabs__panel"
            id={panelId(index)}
            role="tabpanel"
            aria-labelledby={tabId(index)}
            hidden={selectedIndex !== index}
            tabIndex={0}
          >
            {tab.content}
          </div>
        ))}
      </div>
    </div>
  );
}
