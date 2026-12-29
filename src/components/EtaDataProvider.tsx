'use client';

import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { API } from '@/constants/apiPaths';
import { MenuNode } from '@/types/menu';

const EtaMenuContext = createContext<MenuNode[] | null>(null);
const MENU_RETRY_MS = 30_000;

export const EtaDataProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const [menuItems, setMenuItems] = useState<MenuNode[]>([]);

    useEffect(() => {
        const controller = new AbortController();
        let retry: ReturnType<typeof setTimeout> | undefined;
        let loggedFailure = false;
        const loadMenu = async () => {
            try {
                const response = await fetch(API.ETA_MENU, { signal: controller.signal });
                if (!response.ok) throw new Error(`ETA menu request failed: ${response.status}`);
                const result = await response.json();
                if (!result.success || !Array.isArray(result.data) || !result.data.length) {
                    throw new Error(result.error || 'Invalid ETA menu response');
                }
                if (!controller.signal.aborted) setMenuItems(result.data);
            } catch (error) {
                if (controller.signal.aborted) return;
                if (!loggedFailure) {
                    console.warn('ETA menu unavailable; will retry:', error);
                    loggedFailure = true;
                }
                retry = setTimeout(() => { void loadMenu(); }, MENU_RETRY_MS);
            }
        };

        void loadMenu();
        return () => {
            controller.abort();
            clearTimeout(retry);
        };
    }, []);

    const value = useMemo(() => menuItems, [menuItems]);
    return <EtaMenuContext.Provider value={value}>{children}</EtaMenuContext.Provider>;
};

export function useEtaMenu(): MenuNode[] {
    const value = useContext(EtaMenuContext);
    if (value === null) throw new Error('useEtaMenu must be used within EtaDataProvider');
    return value;
}
