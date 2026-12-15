import { usePathname, useRouter, type Href } from 'expo-router';
import { useMemo, useRef } from 'react';

import { createNav, type Nav } from './nav';

// Routes reach the helper as plain strings (saved stacks, flow origins), so the router's typed
// route union cannot be checked here; the router itself refuses a path no screen answers.
const href = (route: string) => route as Href;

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
          router.push(href(route));
        },
        navigate: (route) => {
          router.navigate(href(route));
        },
        pop: () => {
          router.back();
        },
        replace: (route) => {
          router.replace(href(route));
        },
        canGoBack: () => router.canGoBack(),
        reset: (stack) => {
          const [root, ...rest] = stack;
          if (router.canDismiss()) router.dismissAll();
          router.replace(href(root ?? '/'));
          for (const route of rest) router.push(href(route));
        },
      }),
    [router],
  );
}
