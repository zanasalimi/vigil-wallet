import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';

/**
 * How often an open vault screen reads the chain again. A read asks only for history not seen
 * yet, so it is cheap, and a stop from the other phone shows within seconds of being mined.
 */
export const rereadMs = 20_000;

/**
 * Reads again on a fixed beat while the screen is open and the app is in front, so a change
 * made from the other phone shows without leaving the screen. The beat does not depend on what
 * the vault holds, so the traffic says nothing about whether a withdrawal is waiting. A read is
 * never started while the last one is still running.
 */
export function useReread(read: () => Promise<void>): void {
  const latest = useRef(read);
  latest.current = read;
  useEffect(() => {
    let running = false;
    let active = AppState.currentState !== 'background';
    const run = () => {
      if (running || !active) return;
      running = true;
      void latest.current().finally(() => {
        running = false;
      });
    };
    const timer = setInterval(run, rereadMs);
    const subscription = AppState.addEventListener('change', (next) => {
      active = next === 'active';
      if (active) run();
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, []);
}
