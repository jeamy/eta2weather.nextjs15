'use client';

import React, { useMemo } from 'react';
import { useAppSelector } from '@/redux/hooks';
import { ConfigKeys } from '@/reader/functions/types-constants/ConfigConstants';
import { ETA_MODE_LABELS } from '@/reader/functions/types-constants/EtaConstants';
import { EtaConstants } from '@/reader/functions/types-constants/Names2IDconstants';
import { getEtaModeState } from '@/lib/etaModeState';
import { parseNum } from '@/utils/numberParser';
import { calculateLiveTemperatureDiff } from '@/utils/temperatureCalculations';

const temperature = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const percent = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 2, signDisplay: 'exceptZero' });
const signedTemperature = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 2, signDisplay: 'exceptZero' });
const time = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const asTemperature = (value: number | null) => value === null ? '–' : `${temperature.format(value)} °C`;

function hasMeasurementTime(value: number) {
  return value > 0 && Number.isFinite(new Date(value).getTime());
}

export default function HomeHero() {
  const wifi = useAppSelector(state => state.wifiAf83.data);
  const config = useAppSelector(state => state.config.data);
  const eta = useAppSelector(state => state.eta.data);
  const etaIsStale = useAppSelector(state => state.eta.isStale);
  const etaControlReady = useAppSelector(state => state.eta.controlDataReady);
  const etaValues = useMemo(() => {
    const byShort = new Map(Object.values(eta).map(entry => [entry.short, entry]));
    const flow = byShort.get(EtaConstants.VORLAUFTEMP);
    const outside = byShort.get(EtaConstants.AUSSENTEMP);
    const switching = byShort.get(EtaConstants.SCHALTZUSTAND);
    return {
      slider: parseNum(byShort.get(EtaConstants.SCHIEBERPOS)?.strValue),
      flow: parseNum(flow?.strValue),
      outdoor: parseNum(outside?.strValue) ?? parseNum(outside?.value),
      switching: switching?.strValue?.trim() || null,
      mode: getEtaModeState(eta),
    };
  }, [eta]);

  const hasWifi = hasMeasurementTime(wifi.time);
  const indoor = hasWifi && Number.isFinite(wifi.indoorTemperature) ? wifi.indoorTemperature : null;
  const outdoor = hasWifi && Number.isFinite(wifi.temperature) ? wifi.temperature : null;
  const setpoint = parseNum(config[ConfigKeys.T_SOLL]);
  const minimum = parseNum(config[ConfigKeys.T_MIN]);
  const delta = parseNum(config[ConfigKeys.T_DELTA]);
  const difference = setpoint !== null && delta !== null && indoor !== null
    ? calculateLiveTemperatureDiff(setpoint, delta, indoor) : null;
  const etaAvailable = Object.keys(eta).length > 0;
  const { mode, slider } = etaValues;
  const modeName = mode.activeButton ? ETA_MODE_LABELS[mode.activeButton] : null;
  const sliderLabel = slider === null ? '–' : `${percent.format(slider)} %`;

  return (
    <section className="homeHero" aria-label="Raumklima und Anlagenzustand">
      <div className="homeHero__grid">
        <section className="homeClimate" aria-labelledby="cockpit-climate">
          <div className="homeHero__cardHead">
            <h2 id="cockpit-climate">Raumklima</h2>
            <span className="homeSource" data-state={!hasWifi ? 'empty' : wifi.stale ? 'warning' : 'live'}>
              {!hasWifi ? 'Warte auf Daten' : wifi.stale ? 'WiFi · veraltet' : 'WiFi · aktuell'}
            </span>
          </div>
          <div className="homeClimate__reading">
            <span className="homeClimate__label">Innentemperatur</span>
            <div className="homeClimate__value">
              {indoor === null ? '–' : <>{temperature.format(indoor)} <small>°C</small></>}
            </div>
            {hasWifi && <span className="homeClimate__label">Letzte Messung: <time dateTime={new Date(wifi.time).toISOString()}>{time.format(wifi.time)} Uhr</time></span>}
            {indoor !== null && minimum !== null && indoor < minimum && <p className="homeClimate__warning">Unter der Mindesttemperatur ({asTemperature(minimum)})</p>}
          </div>
          <dl className="homeClimate__stats">
            <div><dt>Solltemperatur</dt><dd>{asTemperature(setpoint)}</dd></div>
            <div><dt>Außen · WiFi</dt><dd>{asTemperature(outdoor)}</dd></div>
            <div><dt title="Positiv = unter dem Regel-Soll (einschließlich Delta)">Abweichung zum Regel-Soll</dt><dd>{difference === null ? '–' : `${signedTemperature.format(difference)} °C`}</dd></div>
          </dl>
        </section>
        <section className="card homeSystem" aria-labelledby="cockpit-system">
          <div className="homeHero__cardHead">
            <h2 id="cockpit-system">Anlagenzustand</h2>
            <span className="homeSource" data-state={!etaAvailable ? 'empty' : etaIsStale ? 'warning' : 'live'}>
              {!etaAvailable ? 'ETA · keine Daten' : etaIsStale ? 'ETA · veraltet' : 'ETA · aktuell'}
            </span>
          </div>
          <div className="homeSystem__mode">
            <span>Betriebsmodus{etaAvailable && etaIsStale ? ' · zuletzt bekannt' : ''}</span>
            <strong>{modeName ?? 'Unbekannt'}</strong>
            {mode.activeButtons.length > 1 && <p className="homeSystem__notice">Mehrere ETA-Modustasten sind aktiv.</p>}
            {etaAvailable && (!etaControlReady || etaIsStale) && <p className="homeSystem__notice">
              {!etaControlReady ? 'Regelung pausiert.' : ''}{etaIsStale ? ' ETA-Abruf veraltet/unvollständig.' : ''}
            </p>}
          </div>
          <dl className="homeSystem__stats">
            <div><dt>Vorlauf</dt><dd>{asTemperature(etaValues.flow)}</dd></div>
            <div><dt>Außen · ETA</dt><dd>{asTemperature(etaValues.outdoor)}</dd></div>
            {etaValues.outdoor !== null && outdoor !== null && (
              <div><dt>ETA minus WiFi</dt><dd>{signedTemperature.format(etaValues.outdoor - outdoor)} °C</dd></div>
            )}
            <div className="homeSystem__slider">
              <dt>Schieber</dt><dd>{sliderLabel}</dd>
              {slider !== null && <meter min={-100} max={100} value={Math.max(-100, Math.min(100, slider))}
                aria-label="ETA-Schieberposition" aria-valuetext={sliderLabel} />}
            </div>
            {etaValues.switching && <div><dt>Schaltzustand</dt><dd>{etaValues.switching}</dd></div>}
          </dl>
        </section>
      </div>
    </section>
  );
}
