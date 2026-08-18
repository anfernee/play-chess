import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { socket, emit } from '../lib/socket.js';
import { getToken, setToken, clearToken } from '../lib/storage.js';

/**
 * Owns the socket lifecycle for one game room: peek -> join -> live state.
 *
 * phase: 'connecting' | 'choose' | 'in' | 'gone'
 */
export function useGameRoom(gameId) {
  const [phase, setPhase] = useState('connecting');
  const [info, setInfo] = useState(null);
  const [state, setState] = useState(null);
  const [myColor, setMyColor] = useState(null);
  const [error, setError] = useState('');
  const [connected, setConnected] = useState(socket.connected);
  const [chatById, setChatById] = useState(() => new Map());

  const joinedRef = useRef(false);
  const nameRef = useRef('');

  const absorbChat = useCallback((messages) => {
    if (!messages?.length) return;
    setChatById((prev) => {
      const next = new Map(prev);
      let changed = false;
      for (const m of messages) {
        if (!next.has(m.id)) {
          next.set(m.id, m);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, []);

  const applyState = useCallback(
    (snapshot) => {
      setState(snapshot);
      absorbChat(snapshot.chat);
    },
    [absorbChat],
  );

  /** Join (or re-join) this game. role: 'player' | 'viewer'. */
  const join = useCallback(
    async ({ role, name }) => {
      if (name !== undefined) nameRef.current = name;
      const res = await emit('game:join', {
        gameId,
        role,
        name: nameRef.current,
        playerToken: getToken(gameId),
      });
      if (!res.ok) {
        setError(res.error || 'Could not join.');
        if (res.seatsFull) {
          // Refresh the peek so the join screen shows "watch only".
          const peek = await emit('game:peek', { gameId });
          if (peek.ok) setInfo(peek.info);
        }
        return res;
      }
      joinedRef.current = true;
      setMyColor(res.color);
      if (res.playerToken) setToken(gameId, res.playerToken);
      applyState(res.state);
      setError('');
      setPhase('in');
      return res;
    },
    [gameId, applyState],
  );

  // --- lifecycle -----------------------------------------------------------

  useEffect(() => {
    let cancelled = false;

    const onConnect = async () => {
      setConnected(true);
      const peek = await emit('game:peek', { gameId });
      if (cancelled) return;
      if (!peek.ok) {
        setPhase('gone');
        setError(peek.error || 'Game not found.');
        return;
      }
      setInfo(peek.info);

      // Auto-rejoin if this browser already holds a seat, or was watching.
      if (getToken(gameId)) {
        const res = await join({ role: 'player' });
        if (!res.ok) {
          clearToken(gameId);
          if (!cancelled) setPhase('choose');
        }
      } else if (joinedRef.current) {
        await join({ role: 'viewer' });
      } else if (!cancelled) {
        setPhase('choose');
      }
    };

    const onDisconnect = () => setConnected(false);
    const onState = (snapshot) => applyState(snapshot);
    const onChat = (message) => absorbChat([message]);
    // Sent privately to each seated player; a rematch swaps colours.
    const onYou = ({ color }) => setMyColor(color);

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('game:state', onState);
    socket.on('game:you', onYou);
    socket.on('chat:message', onChat);

    if (socket.connected) onConnect();
    else socket.connect();

    return () => {
      cancelled = true;
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('game:state', onState);
      socket.off('game:you', onYou);
      socket.off('chat:message', onChat);
      socket.emit('game:leave');
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameId]);

  const chat = useMemo(
    () => [...chatById.values()].sort((a, b) => a.at - b.at),
    [chatById],
  );

  // --- actions -------------------------------------------------------------

  const actions = useMemo(
    () => ({
      move: (payload) => emit('game:move', payload),
      resign: () => emit('game:resign', {}),
      offerDraw: () => emit('game:draw:offer', {}),
      respondDraw: (accept) => emit('game:draw:respond', { accept }),
      offerRematch: () => emit('game:rematch:offer', {}),
      declineRematch: () => emit('game:rematch:decline', {}),
      sendChat: (text) => emit('chat:send', { text }),
    }),
    [],
  );

  return { phase, setPhase, info, state, myColor, error, setError, connected, chat, join, actions };
}
