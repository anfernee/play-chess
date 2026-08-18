import Clock from './Clock.jsx';

const GLYPHS = { p: '♟', n: '♞', b: '♝', r: '♜', q: '♛' };
const VALUES = { p: 1, n: 3, b: 3, r: 5, q: 9 };
const START = { p: 8, n: 2, b: 2, r: 2, q: 1 };

/** What `color` has captured, derived from the FEN. */
function capturedBy(fen, color) {
  const placement = fen.split(' ')[0];
  const enemy = color === 'w' ? 'b' : 'w';
  const counts = { p: 0, n: 0, b: 0, r: 0, q: 0 };
  for (const ch of placement) {
    if (!/[a-zA-Z]/.test(ch)) continue;
    const isWhite = ch === ch.toUpperCase();
    const type = ch.toLowerCase();
    if (!(type in counts)) continue;
    if ((isWhite ? 'w' : 'b') === enemy) counts[type] += 1;
  }
  const taken = [];
  let score = 0;
  for (const type of ['q', 'r', 'b', 'n', 'p']) {
    const n = START[type] - counts[type];
    for (let i = 0; i < n; i += 1) taken.push(type);
    score += Math.max(0, n) * VALUES[type];
  }
  return { taken, score };
}

export default function PlayerBar({ color, player, fen, clockMs, running, isYou, label }) {
  const mine = capturedBy(fen, color);
  const theirs = capturedBy(fen, color === 'w' ? 'b' : 'w');
  const edge = mine.score - theirs.score;

  return (
    <div className={`playerbar playerbar--${color}`}>
      <div className="playerbar__who">
        <span className={`dot ${player?.connected ? 'dot--on' : 'dot--off'}`} />
        <span className="playerbar__name">
          {player?.name || (label ?? 'Waiting…')}
          {isYou && <span className="tag">you</span>}
        </span>
        <span className="playerbar__captures">
          {mine.taken.map((t, i) => (
            <span key={i} className="cap">
              {GLYPHS[t]}
            </span>
          ))}
          {edge > 0 && <span className="playerbar__edge">+{edge}</span>}
        </span>
      </div>
      <Clock ms={clockMs} running={running} />
    </div>
  );
}
