import { useEffect, useState, useCallback } from 'react';
import DetailTabs from '@/components/DetailTabs';
import { useSelector } from 'react-redux';
import { RootState } from '@/redux/index';
import { MenuNode } from '@/types/menu';
import { formatValue } from '@/utils/formatters';
import { getUrisForNode } from '@/utils/etaUtils';
import { useEtaData } from '@/hooks/useEtaData';
import { ConfigKeys } from '@/reader/functions/types-constants/ConfigConstants';
import { 
  ClockIcon, 
  CalendarIcon, 
  ChartBarIcon,
  FireIcon,
  CubeIcon,
  CircleStackIcon,
  Cog6ToothIcon,
  ArrowPathIcon
} from '@heroicons/react/24/outline';

interface EtaTabProps {
  menuItems?: MenuNode[];
}

export default function EtaTab({ menuItems = [] }: EtaTabProps) {
  const { values, loading, error, fetchValues, cleanupAllAbortControllers } = useEtaData();
  const config = useSelector((state: RootState) => state.config.data);
  const [requestedIndex, setRequestedIndex] = useState(0);
  const selectedIndex = requestedIndex < menuItems.length ? requestedIndex : 0;
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<number | null>(null);

  const renderValue = useCallback((data: any, itemName?: string) => {
    // Spezialbehandlung für Schieberposition: Verwende Config-Werte statt ETA-Daten
    if (itemName && itemName.toLowerCase().includes('schieber')) {
      const basePos = config?.[ConfigKeys.T_SLIDER_BASE];
      const finalPos = config?.[ConfigKeys.T_SLIDER];
      
      // Wenn Config-Werte vorhanden sind, verwende diese
      if (basePos !== undefined && finalPos !== undefined && basePos !== null && finalPos !== null) {
        const baseNum = parseFloat(basePos);
        const finalNum = parseFloat(finalPos);
        
        // Prüfe ob Werte gültig sind
        if (!isNaN(baseNum) && !isNaN(finalNum)) {
          // Zeige beide Werte wenn tatsächlich unterschiedlich (nicht nur Rundungsdifferenz)
          if (Math.abs(baseNum - finalNum) > 0.1) {
            return (
              <span className="text-strong">
                {Math.round(baseNum)} % <span className="text-muted">→</span> {Math.round(finalNum)} %
              </span>
            );
          }
          
          // Wenn gleich, zeige nur einen Wert
          return <span className="text-strong">{Math.round(finalNum)} %</span>;
        }
      }
      
      // Fallback: Wenn Config-Werte fehlen, zeige ETA-Daten
      const { text, color } = formatValue(data);
      return (
        <span className={color}>
          {text} <span className="text-xs text-muted">(ETA)</span>
        </span>
      );
    }
    
    // Für alle anderen Werte: normale Formatierung
    const { text, color } = formatValue(data);
    return <span className={color}>{text}</span>;
  }, [config]);

  const getTabIcon = (categoryName: string) => {
    const name = categoryName.toLowerCase();
    if (name.includes('kessel')) {
      return <FireIcon className="w-5 h-5" />;
    } else if (name.includes('lager')) {
      return <CubeIcon className="w-5 h-5" />;
    } else if (name.includes('speicher') || name.includes('boiler')) {
      return <CircleStackIcon className="w-5 h-5" />;
    } else if (name.includes('system') || name.includes('sys')) {
      return <Cog6ToothIcon className="w-5 h-5" />;
    } else if (name === 'heute') {
      return <CalendarIcon className="w-5 h-5" />;
    } else if (name === 'jetzt') {
      return <ClockIcon className="w-5 h-5" />;
    }
    return <ChartBarIcon className="w-5 h-5" />;
  };

  const fetchActiveValues = useCallback(async () => {
    if (!menuItems?.length) return;
    const activeNode = menuItems[selectedIndex];
    const uris = getUrisForNode(activeNode);
    if (!uris.length) return;
    if (await fetchValues(uris, { chunkSize: 100, concurrency: 3 })) {
      setLastUpdated(Date.now());
    }
  }, [menuItems, selectedIndex, fetchValues]);

  const handleRefresh = async () => {
    setIsRefreshing(true);
    try {
      await fetchActiveValues();
    } finally {
      setIsRefreshing(false);
    }
  };

  // Initial and on-tab-change load
  useEffect(() => {
    fetchActiveValues();
    return cleanupAllAbortControllers;
  }, [fetchActiveValues, cleanupAllAbortControllers]);

  // Polling for active tab every 60s
  useEffect(() => {
    if (!menuItems?.length) return;
    const interval = setInterval(() => {
      fetchActiveValues();
    }, 60000);
    return () => clearInterval(interval);
  }, [menuItems, fetchActiveValues]);

  return (
    <div className="tabs">
      <div className="card__header">
        <h2 className="text-lg font-semibold">ETA-Details</h2>
        {lastUpdated && (
          <span className="text-xs text-muted">Zuletzt aktualisiert: {new Date(lastUpdated).toLocaleTimeString()}</span>
        )}
        <button
          onClick={handleRefresh}
          className="btn btn--ghost"
          disabled={isRefreshing}
          title="Aktualisieren"
        >
          <ArrowPathIcon className={`w-5 h-5 ${isRefreshing ? 'animate-spin' : ''}`} />
        </button>
      </div>
      <DetailTabs
        label="ETA-Kategorien"
        selectedIndex={selectedIndex}
        onSelect={setRequestedIndex}
        tabs={menuItems.map((category, categoryIndex) => ({
          key: `${categoryIndex}-${category.name}`,
          label: category.name,
          icon: getTabIcon(category.name),
          content: (
            <div className="space-y-4">
              {category.children?.map((item, itemIndex) => {
                const itemId = `${categoryIndex}-${itemIndex}-${item.name}`;
                return (
                  <div key={itemId} className="bg-raised rounded-lg p-4 border">
                    <h3 className="text-lg font-medium text-strong mb-2">
                      {item.name}
                      {item.uri && (
                        <div className="flex items-center space-x-2 mt-1">
                          {loading[item.uri] ? (
                            <span className="text-muted">Laden…</span>
                          ) : error[item.uri] ? (
                            <span className="text-danger">{error[item.uri]}</span>
                          ) : values[item.uri] ? (
                            renderValue(values[item.uri], item.name)
                          ) : null}
                        </div>
                      )}
                    </h3>
                    <div className="space-y-2">
                      {item.children?.map((subItem, subIndex) => {
                        const subItemId = `${itemId}-${subIndex}`;
                        return (
                          <div
                            key={subItemId}
                            className="flex items-center justify-between text-sm"
                          >
                            <span className="text-muted">{subItem.name}</span>
                            <div className="flex items-center space-x-2">
                              {loading[subItem.uri] ? (
                                <span className="text-muted">Laden…</span>
                              ) : error[subItem.uri] ? (
                                <span className="text-danger">{error[subItem.uri]}</span>
                              ) : values[subItem.uri] ? (
                                renderValue(values[subItem.uri], subItem.name)
                              ) : null}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          ),
        }))}
      />
    </div>
  );
}
