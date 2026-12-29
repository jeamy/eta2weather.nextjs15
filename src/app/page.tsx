'use client';

import Link from 'next/link';
import ConfigData from '@/components/ConfigData';
import EtaData from '@/components/EtaData';
import WifiAf83Data from '@/components/WifiAf83Data';
import EtaTab from '@/components/EtaTab';
import WifiTab from '@/components/WifiTab';
import ZeitfensterTab from '@/components/ZeitfensterTab';
import HomeHero from '@/components/HomeHero';
import { useAppSelector } from '@/redux/hooks';
import { useEtaMenu } from '@/components/EtaDataProvider';

export default function Home() {
  const menuItems = useEtaMenu();
  const wifiData = useAppSelector(state => state.wifiAf83.data.allData);
  return (
    <div className="home container">
      <div className="home__main">
        <header className="home__heading">
          <h1>Heizungs-Cockpit</h1>
          <nav className="home__jump" aria-label="Im Cockpit">
            <a href="#einstellungen">Regelparameter</a>
            <a href="#wifisensoren">WiFi-Sensoren</a>
            <a href="#heizbetrieb">Heizbetrieb</a>
            <a href="#zeitplan">Zeitplan</a>
          </nav>
        </header>

        <HomeHero />

        <div className="home__primaryGrid">
          <section id="einstellungen" aria-label="Regelparameter">
            <ConfigData />
          </section>
          <section id="wifisensoren" aria-label="WiFi-Sensoren">
            <WifiAf83Data detailsHref="#wifi-details" />
          </section>
          <section id="heizbetrieb" aria-label="Heizbetrieb">
            <EtaData />
          </section>
        </div>

        <section id="zeitplan" aria-label="Wochen-Zeitplan">
          <ZeitfensterTab menuItems={menuItems} />
        </section>

        <section id="messwerte" className="home__section" aria-labelledby="messwerte-title">
          <div className="home__sectionHeading">
            <h2 id="messwerte-title">Messwertdetails</h2>
            <Link href="/weather" className="btn btn--ghost">Wetterverlauf</Link>
          </div>
          <div className="home__detailsGrid">
            <div className="card"><EtaTab menuItems={menuItems} /></div>
            <div className="card" id="wifi-details"><WifiTab data={wifiData ?? undefined} /></div>
          </div>
        </section>
      </div>
      <footer className="home__footer">
        <span>ETA2Weather · <a href="https://github.com/jeamy">jeamy</a></span>
      </footer>
    </div>
  );
}
