'use client';

import React from 'react';
import { useSelector } from 'react-redux';
import { RootState } from '@/redux';
import { calculateMinTempDiff } from '@/utils/Functions';
import { ConfigKeys } from '@/reader/functions/types-constants/ConfigConstants';
import { calculateLiveTemperatureDiff } from '@/utils/temperatureCalculations';

const formatDateTime = (timestamp: number): string => {
  return new Date(timestamp).toLocaleString('de-DE', {
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Europe/Vienna'
  });
};

const WifiAf83Data: React.FC<{ detailsHref?: string }> = ({ detailsHref }) => {
  const config = useSelector((state: RootState) => state.config);
  const wifiData = useSelector((state: RootState) => state.wifiAf83.data);
  const isLoading = useSelector((state: RootState) => state.wifiAf83.loadingState.isLoading);

  const available = !isLoading && wifiData.time > 0;

  return (
    <div className="card wifiSummaryCard">
      <div className="card__header card__header--modern">
        <span className="card__icon" aria-hidden="true">☁</span>
        <div>
          <h2 className="card__title">WiFi-Sensoren</h2>
          <p className="card__subtitle">Außen- und Raumklima</p>
        </div>
      </div>
      {available ? <>
        {wifiData.stale && <p className="alert alert--warning">Sensordaten veraltet; automatische Regelung pausiert.</p>}
        <div className="space-y-3 text-sm sm:text-base">
          <div className="grid grid-cols-1 gap-2">
            <div className="flex flex-col space-y-2">
              <div className="flex justify-between items-center gap-2">
                <span className="font-medium">Außentemperatur:</span>
                <span className={`badge ${wifiData.temperature > 0 ? 'badge--ok' : wifiData.temperature < 0 ? 'badge--warn' : 'badge--neutral'}`}>
                  {wifiData.temperature}°C
                </span>
              </div>
              <div className="flex justify-between items-center">
                <span className="font-medium">Innentemperatur:</span>
                {(() => {
                  const min = Number(config.data[ConfigKeys.T_MIN]);
                  const ind = Number(wifiData.indoorTemperature);
                  const hasMin = Number.isFinite(min);
                  const cls = hasMin ? (ind >= min ? 'badge--ok' : 'badge--warn') : 'badge--neutral';
                  return <span className={`badge ${cls}`}>{ind}°C</span>;
                })()}
              </div>
              <div className="flex justify-between items-center">
                <span className="font-medium">Diff Indoor/Soll:</span>
                {(() => {
                  const tSoll = Number(config.data[ConfigKeys.T_SOLL] ?? NaN);
                  const tDelta = Number(config.data[ConfigKeys.T_DELTA] ?? NaN);
                  const indoor = Number(wifiData.indoorTemperature ?? NaN);

                  const roundedDiff = calculateLiveTemperatureDiff(tSoll, tDelta, indoor);
                  if (roundedDiff === null) {
                    return <span className="badge badge--warn">--</span>;
                  }

                  // Positive diff => kälter als Soll (blau), Negative => wärmer als Soll (grün)
                  const cls = roundedDiff > 0 ? 'badge--primary' : roundedDiff < 0 ? 'badge--ok' : 'badge--neutral';
                  return <span className={`badge ${cls}`}>{roundedDiff.toFixed(2)}°C</span>;
                })()}
              </div>
              {config.data[ConfigKeys.T_MIN] && (
                <div className="flex justify-between items-center">
                  <span className="font-medium">Diff Min/Indoor:</span>
                  {(() => {
                    const d = calculateMinTempDiff(wifiData.indoorTemperature, config.data[ConfigKeys.T_MIN]);
                    const cls = d > 0 ? 'badge--ok' : d < 0 ? 'badge--warn' : 'badge--neutral';
                    return <span className={`badge ${cls}`}>{d}°C</span>;
                  })()}
                </div>
              )}
            </div>
          </div>
          <div className="mt-4 pt-4 border-t">
            <div className="flex items-center justify-between">
              <span className="font-medium">Letztes Update:</span>
              <span className="badge badge--neutral">{formatDateTime(wifiData.time)}</span>
            </div>
          </div>
        </div>
      </> : (
        <p className="text-muted" role="status">WiFi-Messwerte noch nicht verfügbar.</p>
      )}
      {detailsHref && <div className="card__footer wifiSummaryCard__footer">
        <a href={detailsHref} className="btn btn--ghost">Alle WiFi-Messwerte</a>
      </div>}
    </div>
  );
};

export default WifiAf83Data;
