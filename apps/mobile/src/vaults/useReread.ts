import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';

/**
 * How often an open vault screen reads the chain again when no news has come. A read asks only
 * for history not seen yet, so it is cheap.
 */
export const rereadMs = 20_000;

/**
 * Reads again on a fixed beat while the screen is open and the app is in front, so a change
 * made from the other phone shows without leaving the screen. The beat does not depend on what
 * the vault holds, so the traffic says nothing about whether a withdrawal is waiting.
 *
 * `news` changes when an alert about the vault arrives, by push or by the feed's own poll; the
 * chain is then read at once instead of at the next beat. A read is never started while the
 * last one is still running; news that comes during one is read right after it.
 */
export function useReread(read: () => Promise<void>, news = ''): void {
  const latest = useRef(read);
  latest.current = read;
  const run = useRef<() => void>(() => undefined);

  useEffect(() => {
    let running = false;
    let again = false;
    let active = AppState.currentState !== 'background';
    run.current = () => {
      if (!active) return;
      if (running) {
        again = true;
        return;
      }
      running = true;
      again = false;
      void latest.current().finally(() => {
        running = false;
        if (again) run.current();
      });
    };
    const timer = setInterval(() => {
      if (!running) run.current();
    }, rereadMs);
    const subscription = AppState.addEventListener('change', (next) => {
      active = next === 'active';
      if (active) run.current();
    });
    return () => {
      active = false;
      clearInterval(timer);
      subscription.remove();
    };
  }, []);

  const seen = useRef(news);
  useEffect(() => {
    if (seen.current === news) return;
    seen.current = news;
    run.current();
  }, [news]);
}
