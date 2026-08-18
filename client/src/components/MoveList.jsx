import { useEffect, useRef } from 'react';

export default function MoveList({ moves, pgn, gameId }) {
  const scrollRef = useRef(null);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [moves.length]);

  const rows = [];
  for (let i = 0; i < moves.length; i += 2) {
    rows.push({ n: i / 2 + 1, white: moves[i], black: moves[i + 1] });
  }

  function copyPgn() {
    if (!pgn) return;
    navigator.clipboard?.writeText(pgn);
  }

  function downloadPgn() {
    if (!pgn) return;
    const blob = new Blob([pgn], { type: 'application/x-chess-pgn' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `chess-${gameId}.pgn`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <section className="panel movelist">
      <header className="panel__head">
        <h2>Moves</h2>
        {pgn && (
          <div className="panel__actions">
            <button className="btn btn--ghost btn--sm" onClick={copyPgn}>
              Copy PGN
            </button>
            <button className="btn btn--ghost btn--sm" onClick={downloadPgn}>
              Download
            </button>
          </div>
        )}
      </header>
      <div className="movelist__scroll" ref={scrollRef}>
        {rows.length === 0 && <p className="muted movelist__empty">No moves yet.</p>}
        {rows.map((row) => (
          <div className="movelist__row" key={row.n}>
            <span className="movelist__num">{row.n}.</span>
            <span className="movelist__san">{row.white?.san ?? ''}</span>
            <span className="movelist__san">{row.black?.san ?? ''}</span>
          </div>
        ))}
      </div>
    </section>
  );
}
