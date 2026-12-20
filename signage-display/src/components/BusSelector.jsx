import React, { useState } from "react";
import { getToken, saveDeviceToken } from "../services/auth";

const BusSelector = ({ onDone, theme }) => {
  const [busNumber, setBusNumber] = useState(
    localStorage.getItem("tv_bus_number") || ""
  );
  const [depot, setDepot] = useState(localStorage.getItem("tv_depot") || "");
  const [deviceToken, setDeviceToken] = useState(getToken() || "");
  const [revokedNotice] = useState(
    () => localStorage.getItem("tv_revoked_notice") || ""
  );
  const canContinue = !!(busNumber.trim() || depot.trim());

  const save = (e) => {
    if (e) e.preventDefault();
    if (!canContinue) return;
    localStorage.removeItem("tv_revoked_notice");
    if (busNumber.trim()) {
      localStorage.setItem("tv_bus_number", busNumber.trim());
    }
    if (depot.trim()) {
      localStorage.setItem("tv_depot", depot.trim());
    }
    if (deviceToken.trim()) {
      saveDeviceToken(deviceToken.trim());
    }
    onDone?.();
  };

  return (
    <div className="mb-setup-screen" data-theme={theme}>
      <form className="mb-setup-card" onSubmit={save}>
        <div className="mb-setup-brand">
          <span className="mb-brand-dot" aria-hidden="true" />
          <span>MargBoard</span>
        </div>
        <h1 className="mb-setup-title">Pair Vehicle Display</h1>
        <p className="mb-setup-hint">
          Assign this screen to a bus route and enter the device pairing token issued from the Admin CMS.
        </p>

        {revokedNotice && (
          <p className="mb-setup-hint" style={{ color: "var(--mb-amber)", marginTop: "8px" }}>
            {revokedNotice}
          </p>
        )}

        <div className="mb-setup-grid">
          <div className="mb-field">
            <label className="mb-field-label" htmlFor="mb-bus-number">Bus Number</label>
            <input
              id="mb-bus-number"
              className="mb-input"
              placeholder="UK-07-A-1001"
              value={busNumber}
              onChange={(e) => setBusNumber(e.target.value)}
              autoFocus
            />
          </div>

          <div className="mb-field">
            <label className="mb-field-label" htmlFor="mb-depot">Depot</label>
            <input
              id="mb-depot"
              className="mb-input"
              placeholder="Dehradun Depot"
              value={depot}
              onChange={(e) => setDepot(e.target.value)}
            />
          </div>

          <div className="mb-field is-full">
            <label className="mb-field-label" htmlFor="mb-device-token">
              Device Pairing Token (Optional for Read-Only Preview)
            </label>
            <input
              id="mb-device-token"
              className="mb-input"
              placeholder="Enter pairing token from Admin CMS"
              value={deviceToken}
              onChange={(e) => setDeviceToken(e.target.value)}
              type="password"
              autoComplete="off"
            />
          </div>
        </div>

        <div className="mb-setup-actions">
          <button
            type="submit"
            className="mb-btn mb-btn-primary"
            disabled={!canContinue}
          >
            Start MargBoard
          </button>
        </div>
      </form>
    </div>
  );
};

export default BusSelector;
