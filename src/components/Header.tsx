"use client";

import { useState, useEffect, useId, useRef, type KeyboardEvent } from 'react';
import { usePathname } from 'next/navigation';
import Link from 'next/link';
import MenuPopup from './MenuPopup';
import { useEtaMenu } from './EtaDataProvider';
import { MenuNode } from '@/types/menu';
import ThemeControls from './ThemeControls';
import { useAppSelector } from '@/redux/hooks';

const emptyMenuItems: MenuNode[] = [];

const navLinks = [
  { href: '/', label: 'Home' },
  { href: '/raw-eta', label: 'Raw Eta Data' },
  { href: '/logs', label: 'System Logs' },
  { href: '/weather', label: 'Weather' },
];

export default function Header() {
  const [disclosure, setDisclosure] = useState<'mobile' | 'eta' | null>(null);
  const mobileOpen = disclosure === 'mobile';
  const etaOpen = disclosure === 'eta';
  const mobileDrawerId = useId();
  const etaMenuId = useId();
  const brandRef = useRef<HTMLAnchorElement>(null);
  const mobileButtonRef = useRef<HTMLButtonElement>(null);
  const etaButtonRef = useRef<HTMLButtonElement>(null);
  const etaMenuRef = useRef<HTMLDivElement>(null);
  const popupOpenerRef = useRef<HTMLButtonElement>(null);
  const menuData = useEtaMenu();
  const pathname = usePathname();
  const wifiData = useAppSelector(state => state.wifiAf83.data);
  const etaState = useAppSelector(state => state.eta);
  const hasSources = wifiData.time > 0 && Object.keys(etaState.data || {}).length > 0;
  const sourcesReady = hasSources && !wifiData.stale && !etaState.isStale;
  const [popupData, setPopupData] = useState<{
    title: string;
    menuItems: MenuNode[];
  } | null>(null);

  useEffect(() => {
    if (!etaOpen || popupData) return;

    const handleClickOutside = (event: PointerEvent) => {
      if (!etaMenuRef.current?.contains(event.target as Node)) {
        setDisclosure(null);
      }
    };

    document.addEventListener('pointerdown', handleClickOutside);
    return () => document.removeEventListener('pointerdown', handleClickOutside);
  }, [etaOpen, popupData]);

  const handleNavKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape' || !disclosure) return;
    const trigger = mobileOpen ? mobileButtonRef.current : etaButtonRef.current;
    if (!trigger?.getClientRects().length) return;

    event.preventDefault();
    setDisclosure(null);
    trigger.focus();
  };

  const openMenuPopup = (item: MenuNode, opener: HTMLButtonElement) => {
    popupOpenerRef.current = opener;
    // Keep the disclosure open so the item remains the dialog's return target.
    setPopupData({
      title: item.name,
      menuItems: item.children?.length ? item.children : [item],
    });
  };

  const closeMenuPopup = () => {
    setPopupData(null);
    // If the viewport changed, use a visible trigger instead of the hidden item.
    for (const target of [popupOpenerRef.current, etaButtonRef.current, mobileButtonRef.current, brandRef.current]) {
      if (target?.getClientRects().length) {
        target.focus();
        break;
      }
    }
    popupOpenerRef.current = null;
  };

  return (
    <>
      <nav className="header" aria-label="Hauptnavigation" onKeyDown={handleNavKeyDown}>
        <div className="container">
          <div className="header__inner">
            <div className="header__leading">
              <Link href="/" className="header__brand" aria-label="ETA Control" ref={brandRef}>
                <span className="header__brandMark" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M13 2 4.5 13.2A5.5 5.5 0 0 0 9 22h6a5.5 5.5 0 0 0 4.5-8.8L13 2Z"/><path d="M9 16c1.8.4 3.7-.4 5-2.4"/></svg>
                </span>
                <span className="header__brandText">ETA Control</span>
              </Link>

              {menuData.length > 0 && (
                <div className="header__etaDisclosure" ref={etaMenuRef}>
                  <button
                    type="button"
                    className="header__navButton"
                    ref={etaButtonRef}
                    onClick={() => setDisclosure(etaOpen ? null : 'eta')}
                    aria-controls={etaMenuId}
                    aria-expanded={etaOpen}
                  >
                    ETA Menü <span aria-hidden="true">⌄</span>
                  </button>
                  <div className="header__etaMenu" id={etaMenuId} hidden={!etaOpen}>
                    {menuData.map((item) => (
                      <button
                        type="button"
                        key={item.uri || item.name}
                        onClick={event => openMenuPopup(item, event.currentTarget)}
                        className="header__etaMenuItem"
                        aria-haspopup="dialog"
                      >
                        <span className="truncate">{item.name}</span>
                        {item.children?.length ? <span aria-hidden="true">›</span> : null}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="header__links">
              {navLinks.map(({ href, label }) => (
                <Link key={href} href={href} className="header__navButton" aria-current={pathname === href ? 'page' : undefined}>{label}</Link>
              ))}
            </div>

            <div className={`header__source ${sourcesReady ? 'header__source--live' : ''}`} title={sourcesReady ? 'ETA- und WiFi-Daten aktuell' : hasSources ? 'ETA- oder WiFi-Daten veraltet' : 'Warte auf ETA- oder WiFi-Daten'}>
              <span className="header__sourceDot" />
              <span>{sourcesReady ? 'ETA & WiFi aktuell' : hasSources ? 'Daten veraltet' : 'Daten werden geladen'}</span>
            </div>

            <ThemeControls />

            <div className="header__mobileToggle">
              <button
                type="button"
                ref={mobileButtonRef}
                onClick={() => setDisclosure(mobileOpen ? null : 'mobile')}
                className="header__mobileButton"
                aria-label="Menü"
                aria-controls={mobileDrawerId}
                aria-expanded={mobileOpen}
              >
                <svg aria-hidden="true" className="block h-6 w-6" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d={mobileOpen ? 'M6 18L18 6M6 6l12 12' : 'M4 6h16M4 12h16M4 18h16'} />
                </svg>
              </button>
            </div>
          </div>

          <div className="header__drawer" id={mobileDrawerId} hidden={!mobileOpen}>
            <div className="space-y-2">
              {navLinks.map(({ href, label }) => (
                <Link
                  key={href}
                  href={href}
                  className="btn btn--ghost w-full text-left"
                  aria-current={pathname === href ? 'page' : undefined}
                  onNavigate={() => { setDisclosure(null); mobileButtonRef.current?.focus(); }}
                >
                  {label}
                </Link>
              ))}
              {menuData.length > 0 && (
                <div className="mt-2 border-t border-[rgba(255,255,255,.06)] pt-2">
                  {menuData.map((item) => (
                    <button
                      type="button"
                      key={item.uri || item.name}
                      onClick={event => openMenuPopup(item, event.currentTarget)}
                      className="btn btn--ghost w-full text-left"
                      aria-haspopup="dialog"
                    >
                      {item.name}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </nav>
      <MenuPopup
        isOpen={popupData !== null}
        onClose={closeMenuPopup}
        title={popupData?.title ?? ''}
        menuItems={popupData?.menuItems ?? emptyMenuItems}
      />
    </>
  );
}
