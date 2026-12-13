import React, { useEffect, useState } from 'react';
import { formatClock, lockSecondsLeft, type LockKind } from '../utils/loginLock';

/** Shows a login error. While this device is locked out it shows a ticking countdown instead. */
export const LiveLockText: React.FC<{ text: string; kind: LockKind }> = ({ text, kind }) => {
  const [left, setLeft] = useState(() => lockSecondsLeft(kind));
  useEffect(() => {
    setLeft(lockSecondsLeft(kind));
    const t = window.setInterval(() => setLeft(lockSecondsLeft(kind)), 1000);
    return () => window.clearInterval(t);
  }, [kind, text]);
  if (left > 0) return <span>Too many wrong tries. Please wait <b className="tabular-nums">{formatClock(left)}</b> before trying again.</span>;
  return <span>{text}</span>;
};
