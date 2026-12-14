'use client';

import { useEffect, useState } from 'react';

interface Props {
  text: string;
  /** ms per normal character (default 25) */
  charDelay?: number;
  /** ms on punctuation / spaces (default 60) */
  pauseDelay?: number;
}

export function TypewriterText({ text, charDelay = 25, pauseDelay = 60 }: Props) {
  const [displayed, setDisplayed] = useState('');
  useEffect(() => {
    setDisplayed('');
    let i = 0;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      if (i >= text.length) return;
      i++;
      setDisplayed(text.slice(0, i));
      const ch = text[i - 1] ?? '';
      timer = setTimeout(tick, /[，。！？…\s]/.test(ch) ? pauseDelay : charDelay);
    };
    tick();
    return () => clearTimeout(timer);
  }, [text, charDelay, pauseDelay]);

  return <>{displayed}</>;
}
