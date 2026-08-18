import { useState } from 'react';

import { getName, setName as persistName } from '../lib/storage.js';

export default function JoinScreen({ info, error, onJoin }) {
  const [name, setName] = useState(getName());
  const [busy, setBusy] = useState(false);
  const seatsOpen = info?.openSeats?.length > 0;

  async function go(role) {
    setBusy(true);
    persistName(name.trim());
    await onJoin({ role, name: name.trim() });
    setBusy(false);
  }

  const opponent = info?.players?.w?.name || info?.players?.b?.name;

  return (
    <div className="page join">
      <div className="card">
        <h1 className="join__title">Join this game</h1>
        <p className="muted">
          {info ? (
            <>
              {info.timeControl.label} · {info.timeControl.category}
              {opponent ? ` · ${opponent} is waiting` : ''}
            </>
          ) : (
            'Loading…'
          )}
        </p>

        <label className="field">
          <span className="field__label">Your name</span>
          <input
            className="input"
            value={name}
            maxLength={24}
            placeholder="Anonymous"
            onChange={(e) => setName(e.target.value)}
          />
        </label>

        {error && <p className="error">{error}</p>}

        <div className="join__actions">
          <button
            className="btn btn--primary btn--lg"
            disabled={busy || !seatsOpen}
            onClick={() => go('player')}
          >
            {seatsOpen ? 'Play' : 'Both seats taken'}
          </button>
          <button className="btn btn--lg" disabled={busy} onClick={() => go('viewer')}>
            Watch
          </button>
        </div>

        {info && (
          <p className="muted join__meta">
            {info.spectators} watching · game {info.id}
          </p>
        )}
      </div>
    </div>
  );
}
