import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import ErrorBoundary from './components/ErrorBoundary';
import './styles.css';

// Dev-only console helpers (no-op in production)
if (process.env.NODE_ENV !== 'production') {
  import('./modules/devExpose.js').catch(() => {});
}

const root = createRoot(document.getElementById('root'));
root.render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);

// Register service worker only when a SW file exists (prevents 404 in dev)
const isLocalhost =
  typeof window !== 'undefined' &&
  (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');

if ('serviceWorker' in navigator && !isLocalhost) {
  const tryRegister = async () => {
    try {
      const resp = await fetch('/service-worker.js', { method: 'HEAD' });
      if (resp && resp.ok) {
        await navigator.serviceWorker.register('/service-worker.js');
        navigator.serviceWorker.addEventListener('controllerchange', () => {
          try { window.location.reload(); } catch {}
        });
      }
    } catch (e) {
      console.warn('[sw] registration skipped:', e?.message || e);
    }
  };
  tryRegister();
}
