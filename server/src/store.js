import { Game, makeGameId } from './game.js';

/** In-memory game store. Games live in this process only. */
class GameStore {
  constructor({ maxIdleMs = 3 * 60 * 60 * 1000 } = {}) {
    this.games = new Map();
    this.maxIdleMs = maxIdleMs;
  }

  create({ timeControl, hostColor, hostName }) {
    let id = makeGameId();
    while (this.games.has(id)) id = makeGameId();
    const game = new Game({ id, timeControl, hostColor, hostName });
    this.games.set(id, game);
    return game;
  }

  get(id) {
    return this.games.get(id) || null;
  }

  delete(id) {
    this.games.delete(id);
  }

  /** Drop games nobody has touched in a long while so memory stays bounded. */
  sweep(now = Date.now()) {
    let removed = 0;
    for (const [id, game] of this.games) {
      if (now - game.lastActivityAt > this.maxIdleMs) {
        this.games.delete(id);
        removed += 1;
      }
    }
    return removed;
  }

  get size() {
    return this.games.size;
  }
}

export const store = new GameStore();
