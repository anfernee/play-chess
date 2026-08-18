import { useMemo, useState, useEffect } from 'react';
import { Chess } from 'chess.js';
import { Chessboard } from 'react-chessboard';

import PromotionDialog from './PromotionDialog.jsx';

const HIGHLIGHT = {
  lastMove: { background: 'rgba(155, 199, 0, 0.41)' },
  check: {
    background: 'radial-gradient(circle, rgba(255,0,0,0.85) 0%, rgba(231,0,0,0.6) 32%, rgba(169,0,0,0) 72%)',
  },
  selected: { background: 'rgba(20, 85, 30, 0.5)' },
  target: {
    background: 'radial-gradient(circle, rgba(20,85,30,0.35) 22%, transparent 24%)',
  },
  targetCapture: {
    background: 'radial-gradient(transparent 55%, rgba(20,85,30,0.35) 57%)',
  },
};

export default function Board({ fen, lastMove, inCheck, turn, myColor, canMove, onMove }) {
  const [selected, setSelected] = useState(null);
  const [promotion, setPromotion] = useState(null); // { from, to }

  const chess = useMemo(() => {
    try {
      return new Chess(fen);
    } catch {
      return new Chess();
    }
  }, [fen]);

  useEffect(() => {
    setSelected(null);
  }, [fen]);

  const orientation = myColor === 'b' ? 'black' : 'white';
  const myTurn = canMove && turn === myColor;

  const legalFromSelected = useMemo(() => {
    if (!selected) return [];
    try {
      return chess.moves({ square: selected, verbose: true });
    } catch {
      return [];
    }
  }, [chess, selected]);

  const squareStyles = useMemo(() => {
    const styles = {};
    if (lastMove) {
      styles[lastMove.from] = { ...HIGHLIGHT.lastMove };
      styles[lastMove.to] = { ...HIGHLIGHT.lastMove };
    }
    if (inCheck) {
      const kingSquare = findKing(chess, turn);
      if (kingSquare) styles[kingSquare] = { ...(styles[kingSquare] || {}), ...HIGHLIGHT.check };
    }
    if (selected) {
      styles[selected] = { ...(styles[selected] || {}), ...HIGHLIGHT.selected };
      for (const m of legalFromSelected) {
        styles[m.to] = {
          ...(styles[m.to] || {}),
          ...(m.captured ? HIGHLIGHT.targetCapture : HIGHLIGHT.target),
        };
      }
    }
    return styles;
  }, [chess, lastMove, inCheck, turn, selected, legalFromSelected]);

  function isPromotion(from, to) {
    const piece = chess.get(from);
    if (!piece || piece.type !== 'p') return false;
    const rank = to[1];
    return (piece.color === 'w' && rank === '8') || (piece.color === 'b' && rank === '1');
  }

  function attempt(from, to) {
    if (!myTurn) return false;
    const legal = chess.moves({ square: from, verbose: true }).some((m) => m.to === to);
    if (!legal) return false;
    if (isPromotion(from, to)) {
      setPromotion({ from, to });
      setSelected(null);
      return true;
    }
    setSelected(null);
    onMove({ from, to });
    return true;
  }

  function handleDrop({ sourceSquare, targetSquare }) {
    if (!targetSquare) return false;
    return attempt(sourceSquare, targetSquare);
  }

  function handleSquareClick({ square, piece }) {
    if (!myTurn) return;
    if (selected) {
      if (square === selected) {
        setSelected(null);
        return;
      }
      if (attempt(selected, square)) return;
    }
    if (piece && piece.pieceType[0] === myColor) setSelected(square);
    else setSelected(null);
  }

  const options = {
    id: 'main-board',
    position: fen,
    boardOrientation: orientation,
    allowDragging: myTurn,
    animationDurationInMs: 180,
    squareStyles,
    darkSquareStyle: { backgroundColor: '#6f8f5b' },
    lightSquareStyle: { backgroundColor: '#eeeed2' },
    canDragPiece: ({ piece }) => myTurn && piece.pieceType[0] === myColor,
    onPieceDrop: handleDrop,
    onSquareClick: handleSquareClick,
  };

  return (
    <div className="board-wrap">
      <Chessboard options={options} />
      {promotion && (
        <PromotionDialog
          color={myColor}
          onPick={(piece) => {
            onMove({ from: promotion.from, to: promotion.to, promotion: piece });
            setPromotion(null);
          }}
          onCancel={() => setPromotion(null)}
        />
      )}
    </div>
  );
}

function findKing(chess, color) {
  for (const row of chess.board()) {
    for (const sq of row) {
      if (sq && sq.type === 'k' && sq.color === color) return sq.square;
    }
  }
  return null;
}
