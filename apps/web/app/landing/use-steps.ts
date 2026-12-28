"use client";

import { useEffect, useState, type RefObject } from "react";

export const wantsStillness = () =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Whether an element is on screen; false until the page is running. */
export function useOnScreen(ref: RefObject<Element | null>, margin = "0px") {
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (!ref.current) return;
    const watcher = new IntersectionObserver(([entry]) => setSeen(entry.isIntersecting), {
      rootMargin: margin,
    });
    watcher.observe(ref.current);
    return () => watcher.disconnect();
  }, [ref, margin]);
  return seen;
}

/**
 * Plays a demo: step 0, 1, 2 … and around again, each for its own time. It stands
 * still off screen, and never starts for people who asked for less motion, so
 * step 0 has to make sense alone.
 */
export function useSteps(ref: RefObject<Element | null>, durations: readonly number[]) {
  const [step, setStep] = useState(0);
  const seen = useOnScreen(ref);
  useEffect(() => {
    if (!seen || wantsStillness()) return;
    const timer = setTimeout(() => setStep((step + 1) % durations.length), durations[step]);
    return () => clearTimeout(timer);
  }, [seen, step, durations]);
  return step;
}
