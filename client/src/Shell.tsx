import { useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { CONTACT_EMAIL } from './config.ts';
import { getTheme, subscribeTheme, toggleTheme } from './theme.ts';

const paths = {
  arrow: 'M4 12h15m-6-6 6 6-6 6',
  back: 'M20 12H5m6-6-6 6 6 6',
  video: 'M3 7a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Zm13 3 5-3v10l-5-3',
  videoOff: 'M3 3l18 18M9 5h5a2 2 0 0 1 2 2v4l5-3v8m-5 1a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7',
  mic: 'M12 3a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3ZM5 10v2a7 7 0 0 0 14 0v-2M12 19v3m-3 0h6',
  micOff: 'M3 3l18 18M9 6a3 3 0 0 1 6 0v5m-6 1a3 3 0 0 0 4.6 2.5M5 10v2a7 7 0 0 0 11.9 5M19 10v2c0 .8-.1 1.5-.4 2.2M12 19v3m-3 0h6',
  chat: 'M4 5h16v12h-8l-5 4v-4H4z M8 9h8m-8 4h5',
  shield: 'M12 22s7-3 7-9V5l-7-3-7 3v8c0 6 7 9 7 9Zm-3-10 2 2 4-4',
  flag: 'M5 22V3m0 1c5-4 9 4 15 0v11c-6 4-10-4-15 0',
  stop: 'M6 6h12v12H6z',
  send: 'M22 2 7 17m15-15-5 20-5-10-10-5Z',
  close: 'm6 6 12 12M6 18 18 6',
  refresh: 'M20 7v5h-5M4 17v-5h5m-4-1a7 7 0 0 1 12-5l3 3M4 15l3 3a7 7 0 0 0 12-5',
  sun: 'M12 2v2m0 16v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M2 12h2m16 0h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
  moon: 'M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5Z',
  expand: 'M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5',
  fit: 'M4 9h5V4m11 5h-5V4M9 20v-5H4m11 5v-5h5',
};

function ThemeToggle() {
  const theme = useSyncExternalStore(subscribeTheme, getTheme);
  const label = theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode';
  return (
    <button type="button" className="icon-button theme-toggle" onClick={toggleTheme} aria-label={label} title={label}>
      <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
    </button>
  );
}

export function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round"
      strokeLinejoin="round" aria-hidden="true">
      <path d={paths[name]} />
    </svg>
  );
}

export function Shell({ children, route, room = false }: { children: ReactNode; route: string; room?: boolean }) {
  const wordmark = (
    <>
      <img src="/gist.svg" width="34" height="34" alt="" />
      <span>gisty<span className="brand-period">.</span></span>
    </>
  );

  return (
    <div className={room ? 'shell room-shell' : 'shell'}>
      <a href="#main-content" className="skip-link" onClick={(event) => {
        const main = document.getElementById('main-content');
        if (!main) return;
        event.preventDefault();
        main.focus();
      }}>Skip to content</a>
      <header className="site-header">
        <div className={room ? 'room-wrap header-inner' : 'wrap header-inner'}>
          {room ? <span className="brand">{wordmark}</span> : <a className="brand" href="#/" aria-label="Gisty home">{wordmark}</a>}
          <nav className="site-nav" aria-label="Main navigation">
            <a href="#/rules" aria-current={route === '/rules' ? 'page' : undefined}
              target={room ? '_blank' : undefined} rel={room ? 'noreferrer' : undefined}>
              {room ? 'Rules' : 'Community rules'}
            </a>
            {!room && <a className="nav-contact" href={`mailto:${CONTACT_EMAIL}`}>Contact</a>}
            <ThemeToggle />
          </nav>
        </div>
      </header>
      {children}
      {!room && (
        <footer className="site-footer">
          <div className="wrap footer-inner">
            <span>Gisty · Random video and text chat</span>
            <nav aria-label="Footer navigation">
              <a href="#/rules">Rules</a>
              <a href="#/terms">Terms</a>
              <a href={`mailto:${CONTACT_EMAIL}`}>Contact</a>
            </nav>
          </div>
        </footer>
      )}
    </div>
  );
}
