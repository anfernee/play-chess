import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';

import { useGameRoom } from '../hooks/useGameRoom.js';
import Board from '../components/Board.jsx';
import PlayerBar from '../components/PlayerBar.jsx';
import MoveList from '../components/MoveList.jsx';
import Chat from '../components/Chat.jsx';
import JoinScreen from '../components/JoinScreen.jsx';
import ShareLink from '../components/ShareLink.jsx';

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export default function GameRoom() {
  const { gameId } = useParams();
  const { phase, info, state, myColor, error, setError, connected, chat, join, actions } =
    useGameRoom(gameId);
  const [moveError, setMoveError] = useState('');
  const [confirmResign, setConfirmResign] = useState(false);

  if (phase === 'gone') {
    return (
      <div className="page center">
        <div className="card">
          <h1>Game not found</h1>
          <p className="muted">{error || 'This link has expired or was never valid.'}</p>
          <Link className="btn btn--primary" to="/">
            Start a new game
          </Link>
        </div>
      </div>
    );
  }

  if (phase !== 'in' || !state) {
    if (phase === 'choose') {
      return <JoinScreen info={info} error={error} onJoin={join} />;
    }
    return (
      <div className="page center">
        <p className="muted">Connecting…</p>
      </div>
    );
  }

  const opponentColor = myColor === 'w' ? 'b' : 'w';
  const bottomColor = myColor === 'b' ? 'b' : 'w';
  const topColor = bottomColor === 'w' ? 'b' : 'w';
  const isPlayer = Boolean(myColor);
  const over = state.status === 'over';
  const active = state.status === 'active';
  const waiting = state.status === 'waiting';

  const drawFromOpponent = isPlayer && state.drawOffer === opponentColor;
  const drawFromMe = isPlayer && state.drawOffer === myColor;
  const rematchFromOpponent = isPlayer && state.rematchOffer === opponentColor;
  const rematchFromMe = isPlayer && state.rematchOffer === myColor;

  async function handleMove(payload) {
    setMoveError('');
    const res = await actions.move(payload);
    if (!res.ok) setMoveError(res.error || 'Move rejected.');
  }

  async function run(fn) {
    setError('');
    const res = await fn();
    if (!res.ok) setError(res.error || 'That did not work.');
  }

  return (
    <div className="page room">
      <header className="topbar">
        <Link to="/" className="topbar__home">
          ♞ Chess
        </Link>
        <div className="topbar__meta">
          <span className="pill">{state.timeControl.label}</span>
          <span className="pill">👁 {state.spectators}</span>
          {!isPlayer && <span className="pill pill--muted">watching</span>}
          {!connected && <span className="pill pill--warn">reconnecting…</span>}
        </div>
      </header>

      <main className="room__grid">
        <div className="room__board">
          <PlayerBar
            color={topColor}
            player={state.players[topColor]}
            fen={state.fen}
            clockMs={state.clocks[topColor]}
            running={active && state.turn === topColor}
            isYou={myColor === topColor}
          />

          <Board
            fen={state.fen || START_FEN}
            lastMove={state.lastMove}
            inCheck={state.inCheck}
            turn={state.turn}
            myColor={myColor}
            canMove={isPlayer && active}
            onMove={handleMove}
          />

          <PlayerBar
            color={bottomColor}
            player={state.players[bottomColor]}
            fen={state.fen}
            clockMs={state.clocks[bottomColor]}
            running={active && state.turn === bottomColor}
            isYou={myColor === bottomColor}
          />

          {moveError && <p className="error error--inline">{moveError}</p>}
        </div>

        <aside className="room__side">
          {waiting && (
            <section className="panel">
              {isPlayer ? (
                <ShareLink gameId={gameId} />
              ) : (
                <p className="muted">Waiting for a second player to join…</p>
              )}
            </section>
          )}

          {over && (
            <section className="panel panel--result">
              <p className="result__label">{state.result?.label}</p>
              <p className="result__score">{state.result?.score}</p>
              {isPlayer && (
                <div className="row row--center">
                  {rematchFromOpponent ? (
                    <>
                      <button className="btn btn--primary" onClick={() => run(actions.offerRematch)}>
                        Accept rematch
                      </button>
                      <button className="btn" onClick={() => run(actions.declineRematch)}>
                        Decline
                      </button>
                    </>
                  ) : (
                    <button
                      className="btn btn--primary"
                      disabled={rematchFromMe}
                      onClick={() => run(actions.offerRematch)}
                    >
                      {rematchFromMe ? 'Rematch offered…' : 'Rematch'}
                    </button>
                  )}
                  <Link className="btn" to="/">
                    New game
                  </Link>
                </div>
              )}
            </section>
          )}

          {active && isPlayer && (
            <section className="panel controls">
              {drawFromOpponent ? (
                <div className="controls__offer">
                  <span>Your opponent offers a draw.</span>
                  <div className="row">
                    <button className="btn btn--primary btn--sm" onClick={() => run(() => actions.respondDraw(true))}>
                      Accept
                    </button>
                    <button className="btn btn--sm" onClick={() => run(() => actions.respondDraw(false))}>
                      Decline
                    </button>
                  </div>
                </div>
              ) : (
                <div className="row">
                  <button
                    className="btn btn--sm"
                    disabled={drawFromMe}
                    onClick={() => run(actions.offerDraw)}
                  >
                    {drawFromMe ? 'Draw offered…' : 'Offer draw'}
                  </button>
                  {confirmResign ? (
                    <>
                      <button
                        className="btn btn--danger btn--sm"
                        onClick={() => {
                          setConfirmResign(false);
                          run(actions.resign);
                        }}
                      >
                        Confirm resign
                      </button>
                      <button className="btn btn--ghost btn--sm" onClick={() => setConfirmResign(false)}>
                        Cancel
                      </button>
                    </>
                  ) : (
                    <button className="btn btn--sm" onClick={() => setConfirmResign(true)}>
                      Resign
                    </button>
                  )}
                </div>
              )}
              {error && <p className="error">{error}</p>}
            </section>
          )}

          <MoveList moves={state.moves} pgn={state.pgn} gameId={gameId} />

          <Chat
            messages={chat}
            onSend={(text) => actions.sendChat(text)}
            placeholder={isPlayer ? 'Message your opponent…' : 'Chat as a spectator…'}
          />
        </aside>
      </main>
    </div>
  );
}
