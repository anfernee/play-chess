import { Chess } from 'chess.js';
import { randomUUID } from 'node:crypto';

const GAME_ID_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

export function makeGameId(length = 8) {
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += GAME_ID_ALPHABET[Math.floor(Math.random() * GAME_ID_ALPHABET.length)];
  }
  return out;
}

export function otherColor(color) {
  return color === 'w' ? 'b' : 'w';
}

/**
 * Can `color` conceivably deliver checkmate with the material on the board?
 * Used to score timeouts: flagging against a bare king is a draw, not a loss.
 */
function hasMatingMaterial(chess, color) {
  let knights = 0;
  let bishops = 0;
  for (const row of chess.board()) {
    for (const sq of row) {
      if (!sq || sq.color !== color) continue;
      if (sq.type === 'p' || sq.type === 'r' || sq.type === 'q') return true;
      if (sq.type === 'n') knights += 1;
      if (sq.type === 'b') bishops += 1;
    }
  }
  // K+B+B, K+B+N, K+N+N (mate is possible with help) all count as mating material.
  return bishops + knights >= 2;
}

export class Game {
  constructor({ id, timeControl, hostColor, hostName }) {
    this.id = id;
    // timeControl: { id, label, initial (seconds|null), increment (seconds) }
    this.timeControl = timeControl;
    this.chess = new Chess();
    this.status = 'waiting'; // waiting | active | over
    this.result = null; // { winner: 'w'|'b'|null, reason, label }
    this.createdAt = Date.now();
    this.lastActivityAt = Date.now();

    const initialMs = timeControl.initial === null ? null : timeControl.initial * 1000;
    this.clocks = { w: initialMs, b: initialMs };
    this.turnStartedAt = null;

    this.seats = { w: null, b: null }; // { token, name, connected, socketId }
    this.spectators = new Map(); // socketId -> { name }
    this.chat = [];
    this.drawOffer = null; // 'w' | 'b' | null
    this.rematchOffer = null; // 'w' | 'b' | null
    this.gameNumber = 1;

    this.hostColor = hostColor; // color the creator sits on
    this.hostName = hostName;
  }

  // ---------------------------------------------------------------- seats ---

  seatPlayer(color, { name }) {
    const token = randomUUID();
    this.seats[color] = { token, name: name || defaultName(color), connected: true, socketId: null };
    this.touch();
    return token;
  }

  findSeatByToken(token) {
    if (!token) return null;
    for (const color of ['w', 'b']) {
      if (this.seats[color]?.token === token) return color;
    }
    return null;
  }

  openSeats() {
    return ['w', 'b'].filter((c) => this.seats[c] === null);
  }

  bothSeated() {
    return this.seats.w !== null && this.seats.b !== null;
  }

  maybeStart() {
    if (this.status === 'waiting' && this.bothSeated()) {
      this.status = 'active';
      this.turnStartedAt = Date.now();
      this.touch();
      return true;
    }
    return false;
  }

  // --------------------------------------------------------------- clocks ---

  /** Milliseconds left for `color` right now, accounting for the running clock. */
  remaining(color) {
    if (this.clocks[color] === null) return null;
    if (this.status !== 'active' || this.chess.turn() !== color || this.turnStartedAt === null) {
      return this.clocks[color];
    }
    return Math.max(0, this.clocks[color] - (Date.now() - this.turnStartedAt));
  }

  /** Commit elapsed time to the mover's clock and add their increment. */
  #settleClockAfterMove(mover) {
    if (this.clocks[mover] === null) return;
    const elapsed = this.turnStartedAt === null ? 0 : Date.now() - this.turnStartedAt;
    this.clocks[mover] = Math.max(0, this.clocks[mover] - elapsed) + this.timeControl.increment * 1000;
  }

  /** Returns the flagged color, or null. Called by the server tick loop. */
  checkFlag() {
    if (this.status !== 'active') return null;
    const turn = this.chess.turn();
    if (this.clocks[turn] === null) return null;
    if (this.remaining(turn) > 0) return null;

    this.clocks[turn] = 0;
    const opponent = otherColor(turn);
    if (hasMatingMaterial(this.chess, opponent)) {
      this.finish({ winner: opponent, reason: 'timeout' });
    } else {
      this.finish({ winner: null, reason: 'timeout-insufficient-material' });
    }
    return turn;
  }

  // ---------------------------------------------------------------- moves ---

  /**
   * @returns {{ok: true, move: object} | {ok: false, error: string}}
   */
  move(color, { from, to, promotion }) {
    if (this.status !== 'active') return { ok: false, error: 'Game is not in progress.' };
    if (this.chess.turn() !== color) return { ok: false, error: 'Not your turn.' };

    let move;
    try {
      move = this.chess.move({ from, to, promotion: promotion || 'q' });
    } catch {
      return { ok: false, error: 'Illegal move.' };
    }
    if (!move) return { ok: false, error: 'Illegal move.' };

    this.#settleClockAfterMove(color);
    this.turnStartedAt = Date.now();
    this.drawOffer = null; // any move withdraws a pending draw offer
    this.touch();

    this.#checkNaturalEnd();
    return { ok: true, move };
  }

  #checkNaturalEnd() {
    const chess = this.chess;
    if (!chess.isGameOver()) return;
    if (chess.isCheckmate()) {
      this.finish({ winner: otherColor(chess.turn()), reason: 'checkmate' });
    } else if (chess.isStalemate()) {
      this.finish({ winner: null, reason: 'stalemate' });
    } else if (chess.isThreefoldRepetition()) {
      this.finish({ winner: null, reason: 'threefold-repetition' });
    } else if (chess.isInsufficientMaterial()) {
      this.finish({ winner: null, reason: 'insufficient-material' });
    } else if (chess.isDrawByFiftyMoves()) {
      this.finish({ winner: null, reason: 'fifty-move-rule' });
    } else {
      this.finish({ winner: null, reason: 'draw' });
    }
  }

  // ----------------------------------------------------------- game enders ---

  finish({ winner, reason }) {
    if (this.status === 'over') return;
    // Freeze the running clock.
    const turn = this.chess.turn();
    if (this.clocks[turn] !== null) this.clocks[turn] = this.remaining(turn);
    this.status = 'over';
    this.turnStartedAt = null;
    this.drawOffer = null;
    this.result = { winner, reason, label: resultLabel(winner, reason), score: scoreString(winner) };
    this.touch();
  }

  resign(color) {
    if (this.status !== 'active') return false;
    this.finish({ winner: otherColor(color), reason: 'resignation' });
    return true;
  }

  offerDraw(color) {
    if (this.status !== 'active') return false;
    if (this.drawOffer === color) return false;
    if (this.drawOffer === otherColor(color)) {
      this.finish({ winner: null, reason: 'agreement' });
      return true;
    }
    this.drawOffer = color;
    this.touch();
    return true;
  }

  respondDraw(color, accept) {
    if (this.status !== 'active') return false;
    if (this.drawOffer !== otherColor(color)) return false;
    if (accept) this.finish({ winner: null, reason: 'agreement' });
    else this.drawOffer = null;
    this.touch();
    return true;
  }

  offerRematch(color) {
    if (this.status !== 'over') return false;
    if (this.rematchOffer === otherColor(color)) {
      this.startRematch();
      return true;
    }
    this.rematchOffer = color;
    this.touch();
    return true;
  }

  declineRematch() {
    this.rematchOffer = null;
    this.touch();
  }

  /** Swap colours and reset the board, keeping both players seated. */
  startRematch() {
    const w = this.seats.w;
    const b = this.seats.b;
    this.seats = { w: b, b: w };
    this.chess = new Chess();
    const initialMs = this.timeControl.initial === null ? null : this.timeControl.initial * 1000;
    this.clocks = { w: initialMs, b: initialMs };
    this.status = this.bothSeated() ? 'active' : 'waiting';
    this.turnStartedAt = this.status === 'active' ? Date.now() : null;
    this.result = null;
    this.drawOffer = null;
    this.rematchOffer = null;
    this.gameNumber += 1;
    this.touch();
  }

  // ----------------------------------------------------------------- misc ---

  addChat({ from, color, text }) {
    const message = {
      id: randomUUID(),
      from,
      color, // 'w' | 'b' | 'spectator' | 'system'
      text: String(text).slice(0, 500),
      at: Date.now(),
    };
    this.chat.push(message);
    if (this.chat.length > 200) this.chat.shift();
    this.touch();
    return message;
  }

  pgn() {
    const chess = this.chess;
    chess.setHeader('Event', 'Online Chess');
    chess.setHeader('Site', `game/${this.id}`);
    const d = new Date(this.createdAt);
    chess.setHeader(
      'Date',
      `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`,
    );
    chess.setHeader('Round', String(this.gameNumber));
    chess.setHeader('White', this.seats.w?.name || 'White');
    chess.setHeader('Black', this.seats.b?.name || 'Black');
    chess.setHeader('TimeControl', this.timeControl.id);
    chess.setHeader('Result', this.result ? this.result.score : '*');
    return chess.pgn();
  }

  touch() {
    this.lastActivityAt = Date.now();
  }

  /** The snapshot every client renders from. */
  snapshot() {
    const verbose = this.chess.history({ verbose: true });
    const last = verbose[verbose.length - 1] || null;
    return {
      id: this.id,
      gameNumber: this.gameNumber,
      timeControl: this.timeControl,
      fen: this.chess.fen(),
      turn: this.chess.turn(),
      status: this.status,
      result: this.result,
      inCheck: this.chess.inCheck(),
      moves: verbose.map((m) => ({ san: m.san, from: m.from, to: m.to, color: m.color })),
      lastMove: last ? { from: last.from, to: last.to } : null,
      clocks: { w: this.remaining('w'), b: this.remaining('b') },
      turnStartedAt: this.status === 'active' ? this.turnStartedAt : null,
      players: {
        w: this.seats.w ? { name: this.seats.w.name, connected: this.seats.w.connected } : null,
        b: this.seats.b ? { name: this.seats.b.name, connected: this.seats.b.connected } : null,
      },
      openSeats: this.openSeats(),
      spectators: this.spectators.size,
      drawOffer: this.drawOffer,
      rematchOffer: this.rematchOffer,
      chat: this.chat,
      pgn: this.status === 'over' ? this.pgn() : null,
    };
  }
}

function defaultName(color) {
  return color === 'w' ? 'White' : 'Black';
}

function scoreString(winner) {
  if (winner === 'w') return '1-0';
  if (winner === 'b') return '0-1';
  return '1/2-1/2';
}

const REASON_TEXT = {
  checkmate: 'by checkmate',
  resignation: 'by resignation',
  timeout: 'on time',
  'timeout-insufficient-material': 'timeout vs insufficient material',
  stalemate: 'by stalemate',
  'threefold-repetition': 'by threefold repetition',
  'insufficient-material': 'by insufficient material',
  'fifty-move-rule': 'by the fifty-move rule',
  agreement: 'by agreement',
  abandoned: 'by abandonment',
  draw: '',
};

function resultLabel(winner, reason) {
  const tail = REASON_TEXT[reason] ?? '';
  if (winner === null) return `Draw ${tail}`.trim();
  const side = winner === 'w' ? 'White' : 'Black';
  return `${side} wins ${tail}`.trim();
}
