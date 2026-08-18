// Shared catalogue of supported time controls.
// `initial` and `increment` are in SECONDS.

export const TIME_CONTROLS = [
  { id: '1+0', label: '1 + 0', initial: 60, increment: 0, category: 'Bullet' },
  { id: '2+1', label: '2 + 1', initial: 120, increment: 1, category: 'Bullet' },
  { id: '3+0', label: '3 + 0', initial: 180, increment: 0, category: 'Blitz' },
  { id: '3+2', label: '3 + 2', initial: 180, increment: 2, category: 'Blitz' },
  { id: '5+0', label: '5 + 0', initial: 300, increment: 0, category: 'Blitz' },
  { id: '5+2', label: '5 + 2', initial: 300, increment: 2, category: 'Blitz' },
  { id: '10+0', label: '10 + 0', initial: 600, increment: 0, category: 'Rapid' },
  { id: '10+5', label: '10 + 5', initial: 600, increment: 5, category: 'Rapid' },
  { id: '15+10', label: '15 + 10', initial: 900, increment: 10, category: 'Rapid' },
  { id: '30+0', label: '30 + 0', initial: 1800, increment: 0, category: 'Classical' },
  { id: 'unlimited', label: 'Unlimited', initial: null, increment: 0, category: 'Casual' },
];

export function findTimeControl(id) {
  return TIME_CONTROLS.find((tc) => tc.id === id) || null;
}
