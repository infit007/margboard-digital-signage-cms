import React, { useState } from 'react';
import { saveRegistration } from '../services/auth';

const Registration = ({ onRegistered, theme }) => {
  const [deviceName, setDeviceName] = useState('');
  const [location, setLocation] = useState('');
  const [approvalCode, setApprovalCode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const canSubmit = deviceName.trim() && location.trim() && /^\w{4,}$/.test(approvalCode.trim());

  const submit = async (e) => {
    if (e) e.preventDefault();
    if (!canSubmit || submitting) return;
    setSubmitting(true);
    setError('');
    try {
      saveRegistration(approvalCode.trim(), deviceName.trim());
      onRegistered?.();
    } catch (err) {
      setError(err?.response?.data?.error || err.message || 'Registration failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mb-setup-screen" data-theme={theme}>
      <form className="mb-setup-card" onSubmit={submit}>
        <div className="mb-setup-brand">
          <span className="mb-brand-dot" aria-hidden="true" />
          <span>MargBoard</span>
        </div>
        <h1 className="mb-setup-title">Register Display</h1>
        <p className="mb-setup-hint">
          First-time screen setup. Enter the device details and pairing token from your CMS admin.
        </p>

        <div className="mb-setup-grid">
          <div className="mb-field">
            <label className="mb-field-label" htmlFor="mb-reg-name">Device Name</label>
            <input
              id="mb-reg-name"
              className="mb-input"
              placeholder="TV-DEH-1001"
              value={deviceName}
              onChange={(e) => setDeviceName(e.target.value)}
            />
          </div>

          <div className="mb-field">
            <label className="mb-field-label" htmlFor="mb-reg-loc">Location / Depot</label>
            <input
              id="mb-reg-loc"
              className="mb-input"
              placeholder="Dehradun ISBT"
              value={location}
              onChange={(e) => setLocation(e.target.value)}
            />
          </div>

          <div className="mb-field is-full">
            <label className="mb-field-label" htmlFor="mb-reg-code">Pairing Token</label>
            <input
              id="mb-reg-code"
              className="mb-input"
              placeholder="Admin-issued pairing token"
              value={approvalCode}
              onChange={(e) => setApprovalCode(e.target.value)}
              type="password"
              autoComplete="off"
            />
          </div>
        </div>

        <div className="mb-setup-actions">
          <button
            type="submit"
            className="mb-btn mb-btn-primary"
            disabled={!canSubmit || submitting}
          >
            {submitting ? 'Registering…' : 'Register'}
          </button>
          {error && <div className="mb-error-text">{error}</div>}
        </div>
      </form>
    </div>
  );
};

export default Registration;
