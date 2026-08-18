import { useEffect, useRef, useState } from 'react';

function format(ms) {
  if (ms === null || ms === undefined) return '∞';
  const total = Math.max(0, ms);
  const minutes = Math.floor(total / 60000);
  const seconds = Math.floor((total % 60000) / 1000);
  if (total < 20000) {
    const tenths = Math.floor((total % 1000) / 100);
    return `${minutes}:${String(seconds).padStart(2, '0')}.${tenths}`;
  }
  if (minutes >= 60) {
    const hours = Math.floor(minutes / 60);
    return `${hours}:${String(minutes % 60).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

/**
 * Counts down locally from the last server snapshot, so the display is smooth
 * without trusting the client's wall clock against the server's.
 */
export default function Clock({ ms, running, low = 20000 }) {
  const [display, setDisplay] = useState(ms);
  const baseRef = useRef({ ms, at: Date.now() });

  useEffect(() => {
    baseRef.current = { ms, at: Date.now() };
    setDisplay(ms);
  }, [ms]);

  useEffect(() => {
    if (!running || ms === null) return undefined;
    const tick = () => {
      const { ms: base, at } = baseRef.current;
      setDisplay(Math.max(0, base - (Date.now() - at)));
    };
    tick();
    const interval = setInterval(tick, 100);
    return () => clearInterval(interval);
  }, [running, ms]);

  const isLow = display !== null && display <= low;

  return (
    <div className={`clock ${running ? 'is-running' : ''} ${isLow ? 'is-low' : ''}`}>
      {format(display)}
    </div>
  );
}
