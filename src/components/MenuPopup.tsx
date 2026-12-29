"use client";

import { useEffect, useId, useLayoutEffect, useRef } from 'react';
import { MenuNode } from '../types/menu';
import { ParsedXmlData } from '@/reader/functions/types-constants/EtaConstants';
import { formatValue } from '@/utils/formatters';
import { useEtaData } from '@/hooks/useEtaData';
import { getAllUris } from '@/utils/etaUtils';

interface MenuPopupProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  menuItems: MenuNode[];
}

export function MenuPopupValue({ data }: { data: ParsedXmlData }) {
  const { text, color } = formatValue(data);
  return <span className={color}>{text}</span>;
}

export default function MenuPopup({ isOpen, onClose, title, menuItems }: MenuPopupProps) {
  const { values, loading, error, fetchValues, cleanupAllAbortControllers } = useEtaData();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (isOpen && dialog && !dialog.open) dialog.showModal();
  }, [isOpen]);

  const closeDialog = () => {
    // End the modal's inert state before the header restores focus.
    dialogRef.current?.close();
    onClose();
  };

  useEffect(() => {
    if (isOpen && menuItems.length > 0) {
      void fetchValues(getAllUris(menuItems), { chunkSize: 100, concurrency: 3 });
    }
    return cleanupAllAbortControllers;
  }, [isOpen, menuItems, fetchValues, cleanupAllAbortControllers]);

  const renderMenuItem = (item: MenuNode, index: number, parentKey: string = '') => {
    const itemKey = `${parentKey}${index}-${item.name}`;
    
    return (
      <li key={itemKey} className="text-sm">
        <div className="flex items-center group relative">
          <div className={`flex-1 ${parentKey ? 'ml-4' : ''}`}>
            <span 
              className="text-muted cursor-help"
              title={item.uri}
            >
              {item.name}
            </span>
          </div>
          {item.uri && (
            <div className="flex justify-end min-w-[8rem]">
              {loading[item.uri] ? (
                <span className="text-muted">Laden…</span>
              ) : error[item.uri] ? (
                <span className="text-danger text-sm" title={error[item.uri]}>Fehler</span>
              ) : values[item.uri] ? (
                <div 
                  className="tabular-nums cursor-help"
                  title={item.uri}
                >
                  <span className="inline-block min-w-[3rem] text-right">
                    <MenuPopupValue data={values[item.uri]} />
                  </span>
                </div>
              ) : (
                <span className="text-muted">Keine Daten</span>
              )}
            </div>
          )}
        </div>
        {item.children && item.children.length > 0 && (
          <ul className="mt-1 space-y-1">
            {item.children.map((child, childIndex) => renderMenuItem(child, childIndex, itemKey))}
          </ul>
        )}
      </li>
    );
  };

  if (!isOpen) return null;

  return (
    <dialog
      ref={dialogRef}
      className="eta-popup"
      aria-labelledby={titleId}
      onCancel={event => {
        event.preventDefault();
        closeDialog();
      }}
      onClick={event => {
        if (event.target !== event.currentTarget) return;
        const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect();
        if (event.clientX < left || event.clientX >= right || event.clientY < top || event.clientY >= bottom) {
          closeDialog();
        }
      }}
    >
      <div className="eta-popup__heading">
        <h2 id={titleId} className="text-lg font-medium leading-6 text-strong">{title}</h2>
        <button
          type="button"
          onClick={closeDialog}
          className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted hover:text-strong"
          aria-label="Schließen"
        >
          <svg aria-hidden="true" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>
      <ul className="eta-popup__items space-y-2 list-disc pl-4">
        {menuItems.map((item, index) => renderMenuItem(item, index))}
      </ul>
    </dialog>
  );
}
