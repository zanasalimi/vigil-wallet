import { Stack, useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';

import { useVaultsService } from '../src/vaultbook/context';
import { JoinScreen } from '../src/vaultbook/join/JoinScreen';
import { useNav } from '../src/nav/useNav';
import { withParams } from '../src/nav/routes';

type Entry = 'scan' | 'code';

/** Joining starts here from the Guarding list. No link opens it: scanning or typing is the only way in. */
export default function JoinRoute() {
  const nav = useNav();
  const service = useVaultsService();
  const [cancelled, setCancelled] = useState(false);
  // Set while the guardian words step is open, so coming back knows what the person asked for.
  const away = useRef<Entry | null>(null);

  const proceed = useCallback(
    (entry: Entry) => {
      nav.replace(withParams('/pair', { role: 'guardian', entry }));
    },
    [nav],
  );

  useFocusEffect(
    useCallback(() => {
      const entry = away.current;
      if (entry === null) return;
      away.current = null;
      void service.guardianWordsChecked().then((checked) => {
        if (checked) proceed(entry);
        else setCancelled(true);
      });
    }, [service, proceed]),
  );

  return (
    <>
      <Stack.Screen options={{ gestureEnabled: false }} />
      <JoinScreen
        wordsCancelled={cancelled}
        onProceed={proceed}
        onBackUpWords={(entry) => {
          away.current = entry;
          setCancelled(false);
          nav.open('/guardian-words');
        }}
        onClose={() => {
          nav.back();
        }}
      />
    </>
  );
}
