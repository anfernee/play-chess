import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { socket, emit } from '../lib/socket.js';
import { setToken, getName, setName as persistName } from '../lib/storage.js';
import { TIME_CONTROLS, CATEGORIES } from '../lib/timeControls.js';

const COLOR_OPTIONS = [
  { id: 'white', label: 'White', glyph: '♔' },
  { id: 'random', label: 'Random', glyph: '?' },
  { id: 'black', label: 'Black', glyph: '♚' },
];

export default function Lobby() {
  const navigate = useNavigate();
  const [name, setName] = useState(getName());
  const [timeControlId, setTimeControlId] = useState('5+2');
  const [colorPref, setColorPref] = useState('random');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [joinId, setJoinId] = useState('');

  useEffect(() => {
    if (!socket.connected) socket.connect();
  }, []);

  async function createGame() {
    setBusy(true);
    setError('');
    persistName(name.trim());
    const res = await emit('game:create', { timeControlId, colorPref, name: name.trim() });
    setBusy(false);
    if (!res.ok) {
      setError(res.error || 'Could not create the game.');
      return;
    }
    setToken(res.gameId, res.playerToken);
    navigate(`/game/${res.gameId}`);
  }

  function joinById(e) {
    e.preventDefault();
    const id = joinId.trim().replace(/.*\/game\//, '').replace(/[^a-z0-9]/gi, '');
    if (id) navigate(`/game/${id}`);
  }

  return (
    <div className="page lobby">
      <header className="lobby__header">
        <h1>
          <span className="lobby__glyph">♞</span> Chess
        </h1>
        <p className="muted">Pick a time control, share the link, play.</p>
      </header>

      <div className="card">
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

        <div className="field">
          <span className="field__label">Time control</span>
          {CATEGORIES.map((cat) => {
            const items = TIME_CONTROLS.filter((tc) => tc.category === cat);
            if (!items.length) return null;
            return (
              <div key={cat} className="tc-group">
                <span className="tc-group__name">{cat}</span>
                <div className="tc-grid">
                  {items.map((tc) => (
                    <button
                      key={tc.id}
                      type="button"
                      className={`tc ${timeControlId === tc.id ? 'is-selected' : ''}`}
                      onClick={() => setTimeControlId(tc.id)}
                      aria-pressed={timeControlId === tc.id}
                    >
                      {tc.label}
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>

        <div className="field">
          <span className="field__label">I want to play as</span>
          <div className="color-row">
            {COLOR_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={`color-pick color-pick--${opt.id} ${colorPref === opt.id ? 'is-selected' : ''}`}
                onClick={() => setColorPref(opt.id)}
                aria-pressed={colorPref === opt.id}
              >
                <span className="color-pick__glyph">{opt.glyph}</span>
                <span>{opt.label}</span>
              </button>
            ))}
          </div>
        </div>

        {error && <p className="error">{error}</p>}

        <button className="btn btn--primary btn--lg" onClick={createGame} disabled={busy}>
          {busy ? 'Creating…' : 'Create game link'}
        </button>
      </div>

      <form className="card card--slim" onSubmit={joinById}>
        <span className="field__label">Have a link or game code?</span>
        <div className="row">
          <input
            className="input"
            value={joinId}
            placeholder="e.g. k4m2pq7r"
            onChange={(e) => setJoinId(e.target.value)}
          />
          <button className="btn" type="submit" disabled={!joinId.trim()}>
            Go
          </button>
        </div>
      </form>

      <footer className="lobby__footer muted">
        Games live in the server's memory and disappear after a few hours of inactivity.
      </footer>
    </div>
  );
}
