import React from 'react';

/**
 * XSS-safe React announcement banner for Garhwali / Hindi / English stop alerts.
 * Replaces legacy imperative innerHTML overlay.
 */
const LandmarkOverlay = ({ announcement }) => {
  if (!announcement || !announcement.name) return null;

  const isReached = String(announcement.stage || 'APPROACHING').toUpperCase() === 'REACHED';
  const name = String(announcement.name).trim();

  const lineGhw = isReached ? `हम ${name} मा पौंछिगे` : `हम ${name} पोचण वाळ छ`;
  const lineHi = isReached ? `हम ${name} पहुँच गए हैं` : `हम ${name} के पास पहुँच रहे हैं`;
  const lineEn = isReached ? `Reached ${name}` : `Approaching ${name}`;

  return (
    <div
      className={`mb-landmark-banner ${isReached ? 'is-reached' : 'is-approaching'}`}
      role="status"
      aria-live="assertive"
    >
      <div className="mb-landmark-head">
        <div className="mb-landmark-en">{lineEn}</div>
        <span className="mb-landmark-state">
          {isReached ? 'Now arriving' : 'Arriving soon'}
        </span>
      </div>
      <div className="mb-landmark-hi" lang="hi">{lineHi}</div>
      <div className="mb-landmark-ghw" lang="hi">{lineGhw}</div>
    </div>
  );
};

export default LandmarkOverlay;
