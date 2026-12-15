import { usePathname, useRouter } from 'expo-router';
import { useMemo, useRef } from 'react';

import { createNav, type Nav } from './nav';

/** Binds the helper to Expo Router. The router calls live here and nowhere else. */
export function useNav(): Nav {
  const router = useRouter();
  const pathname = usePathname();
  const current = useRef(pathname);
  current.current = pathname;
  return useMemo(
    () =>
      createNav({
        current: () => current.current,
        push: (route) => {
          router.push(route);
        },
        pop: () => {
          router.back();
        },
        replace: (route) => {
          router.replace(route);
        },
        canGoBack: () => router.canGoBack(),
        reset: (stack) => {
          const [root, ...rest] = stack;
          if (router.canDismiss()) router.dismissAll();
          router.replace(root ?? '/');
          for (const route of rest) router.push(route);
        },
      }),
    [router],
  );
}
