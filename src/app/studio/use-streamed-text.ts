import { useLayoutEffect, useRef, useState } from 'react';

/** Smooth only text already received; a short adaptive buffer never generates content. */
export const useStreamedText = (text: string, identity: string, live: boolean): string => {
  const [display, setDisplay] = useState({ identity, text });
  const current = useRef(display);
  const wasLive = useRef(live);
  useLayoutEffect(() => {
    const previous = current.current;
    const update = (next: string) => {
      current.current = { identity, text: next };
      setDisplay(current.current);
    };
    if (previous.identity !== identity || !text.startsWith(previous.text) || !live && !wasLive.current || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      update(text); wasLive.current = live; return;
    }
    wasLive.current = live || previous.text !== text;
    if (previous.text === text) { wasLive.current = live; return; }
    let frame = 0;
    let last = performance.now();
    const advance = (now: number) => {
      const remaining = Array.from(text.slice(current.current.text.length));
      const elapsed = Math.min(48, Math.max(1, now - last)); last = now;
      // Drain any burst in roughly 160ms, with continuous one-character movement.
      const count = Math.min(remaining.length, Math.max(1, Math.ceil(remaining.length * elapsed / 80)));
      update(current.current.text + remaining.slice(0, count).join(''));
      if (current.current.text !== text) frame = requestAnimationFrame(advance);
      else wasLive.current = live;
    };
    frame = requestAnimationFrame(advance);
    return () => cancelAnimationFrame(frame);
  }, [text, identity, live]);
  return display.identity === identity && text.startsWith(display.text) ? display.text : text;
};
