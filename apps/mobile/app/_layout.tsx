import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { Linking } from 'react-native';
import { useState } from 'react';

import { useBackendRefresh } from '../src/api/useBackendRefresh';
import { createApp } from '../src/app/createApp';
import { usePrices } from '../src/prices/usePrices';
import { AppRoot } from '../src/shell/AppRoot';
import { SigningPromptHost } from '../src/signing/ui/SigningPromptHost';
import { theme } from '../src/theme';
import { linkInbox } from '../src/walletconnect/links';
import { usePairingLinks } from '../src/walletconnect/usePairingLinks';
import { DappPromptHost } from '../src/walletconnect/ui/DappPromptHost';

function PriceRefresh({ onLinkFailure }: { onLinkFailure: (message: string) => void }) {
  usePrices();
  useBackendRefresh();
  usePairingLinks(linkInbox, onLinkFailure);
  return null;
}

export default function RootLayout() {
  const [app] = useState(createApp);
  return (
    <AppRoot
      shell={app.shell}
      vault={app.vault}
      base={app.base}
      openSystemSettings={() => {
        void Linking.openSettings();
      }}
    >
      <PriceRefresh
        onLinkFailure={(message) => {
          app.dappPrompts.notify(message);
        }}
      />
      <SigningPromptHost bus={app.prompts} />
      <DappPromptHost bus={app.dappPrompts} />
      <StatusBar style="light" />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: theme.color.background.canvas },
        }}
      />
    </AppRoot>
  );
}
