const PIECES = [
  { id: 'q', w: '♕', b: '♛', name: 'Queen' },
  { id: 'r', w: '♖', b: '♜', name: 'Rook' },
  { id: 'b', w: '♗', b: '♝', name: 'Bishop' },
  { id: 'n', w: '♘', b: '♞', name: 'Knight' },
];

export default function PromotionDialog({ color, onPick, onCancel }) {
  return (
    <div className="promo" role="dialog" aria-label="Choose promotion piece">
      <div className="promo__panel">
        <p className="promo__title">Promote to</p>
        <div className="promo__row">
          {PIECES.map((p) => (
            <button key={p.id} className="promo__btn" onClick={() => onPick(p.id)} title={p.name}>
              <span className={color === 'b' ? 'promo__glyph promo__glyph--black' : 'promo__glyph'}>
                {color === 'b' ? p.b : p.w}
              </span>
            </button>
          ))}
        </div>
        <button className="btn btn--ghost btn--sm" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}
