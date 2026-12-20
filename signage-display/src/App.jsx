import React, { useEffect, useState } from 'react';
import screenfull from 'screenfull';
import BusSelector from './components/BusSelector';
import Display from './components/Display';
import { LocationProvider } from './context/LocationContext.jsx';
import { getDisplayTheme } from './utils/time';

const App = () => {
  const [step, setStep] = useState('loading');
  const [busNumber, setBusNumber] = useState('');
  const [depot, setDepot] = useState('');
  const [theme, setTheme] = useState(() => getDisplayTheme());

  // Sync automatic system-time Day (06:00–18:00) / Night (18:00–06:00) theme every 30s
  useEffect(() => {
    const apply = () => {
      const next = getDisplayTheme();
      setTheme((prev) => (prev === next ? prev : next));
      try {
        document.documentElement.setAttribute('data-theme', next);
        const meta = document.querySelector('meta[name="theme-color"]');
        if (meta) meta.setAttribute('content', next === 'day' ? '#ECEFF4' : '#080A0F');
      } catch {}
    };
    apply();
    const id = setInterval(apply, 30000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      const hasBus = localStorage.getItem('tv_bus_number');
      const hasDepot = localStorage.getItem('tv_depot');
      const hasRevokedNotice = !!localStorage.getItem('tv_revoked_notice');

      if ((!hasBus && !hasDepot) || hasRevokedNotice) {
        setStep('bus-selector');
      } else {
        setBusNumber(hasBus || '');
        setDepot(hasDepot || '');
        setStep('display');
        if (screenfull.isEnabled) {
          screenfull.request().catch(() => {});
        }
      }
    }, 100);

    return () => clearTimeout(timer);
  }, []);

  if (step === 'loading') {
    return (
      <div className="mb-setup-screen" data-theme={theme}>
        <div className="mb-setup-card" style={{ maxWidth: 460 }}>
          <div className="mb-setup-brand">
            <span className="mb-brand-dot" aria-hidden="true" />
            <span>MargBoard</span>
          </div>
          <h1 className="mb-setup-title">Initializing display…</h1>
          <p className="mb-setup-hint">Loading route configuration and offline cache.</p>
        </div>
      </div>
    );
  }

  if (step === 'bus-selector') {
    return (
      <BusSelector
        theme={theme}
        onDone={() => {
          const bus = localStorage.getItem('tv_bus_number') || '';
          const savedDepot = localStorage.getItem('tv_depot') || '';
          setBusNumber(bus);
          setDepot(savedDepot);
          setStep('display');

          if (screenfull.isEnabled) {
            screenfull.request().catch(() => {});
          }
        }}
      />
    );
  }

  if (step === 'display') {
    return (
      <LocationProvider>
        <Display busNumber={busNumber} depot={depot} theme={theme} />
      </LocationProvider>
    );
  }

  return (
    <div className="mb-setup-screen" data-theme={theme}>
      <div className="mb-setup-card" style={{ maxWidth: 460 }}>
        <div className="mb-setup-brand">
          <span className="mb-brand-dot" aria-hidden="true" />
          <span>MargBoard</span>
        </div>
        <h1 className="mb-setup-title">Unexpected state</h1>
        <p className="mb-setup-hint">Reset the display pairing to continue.</p>
        <div className="mb-setup-actions">
          <button className="mb-btn mb-btn-primary" onClick={() => setStep('bus-selector')}>
            Open Setup
          </button>
        </div>
      </div>
    </div>
  );
};

export default App;
