import { useState } from 'react';

export default function ShareLink({ gameId }) {
  const [copied, setCopied] = useState(false);
  const url = `${window.location.origin}/game/${gameId}`;

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      /* clipboard blocked — the input is selectable as a fallback */
    }
  }

  async function share() {
    if (navigator.share) {
      try {
        await navigator.share({ title: 'Play me at chess', url });
        return;
      } catch {
        /* user cancelled */
      }
    }
    copy();
  }

  return (
    <div className="share">
      <p className="share__lead">Send this link to your opponent</p>
      <div className="row">
        <input className="input share__input" readOnly value={url} onFocus={(e) => e.target.select()} />
        <button className="btn btn--primary" onClick={share}>
          {copied ? 'Copied!' : 'Copy'}
        </button>
      </div>
      <p className="muted share__hint">
        Anyone with the link can take the open seat or watch the game live.
      </p>
    </div>
  );
}
