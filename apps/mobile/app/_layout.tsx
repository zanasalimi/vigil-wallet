// Hermes has no global crypto. The libraries that read it when they load, such as the noble
// hashes under viem and WalletConnect, must find it, so this runs before every other import.
import 'react-native-get-random-values';
import { Stack, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { Linking, StyleSheet } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useState } from 'react';

import { useAlertsRefresh } from '../src/alerts/useAlerts';
import { useProtectionMonitor } from '../src/protection/useProtectionMonitor';
import { useBackendRefresh } from '../src/api/useBackendRefresh';
import { sharedApp } from '../src/app/createApp';
import { OverlayProvider } from '../src/components/Overlay';
import { StackKeeper } from '../src/nav/StackKeeper';
import { usePrices } from '../src/prices/usePrices';
import { tapInbox } from '../src/push/tapInbox';
import { useTapCapture } from '../src/push/useTapCapture';
import { useTapRouting } from '../src/push/useTapRouting';
import { AppRoot } from '../src/shell/AppRoot';
import { useOffline } from '../src/shell/useOffline';
import { SigningPromptHost } from '../src/signing/ui/SigningPromptHost';
import { theme } from '../src/theme';
import { VaultsHost } from '../src/vaultbook/VaultsHost';
import { linkInbox } from '../src/walletconnect/links';
import { usePairingLinks } from '../src/walletconnect/usePairingLinks';
import { ConnectedDappPromptHost } from '../src/walletconnect/ui/DappPromptHost';
import { LinkWaitingCapsule } from '../src/walletconnect/ui/LinkWaitingCapsule';

function PriceRefresh({ onLinkFailure }: { onLinkFailure: (message: string) => void }) {
  usePrices();
  useBackendRefresh();
  useAlertsRefresh();
  useProtectionMonitor();
  usePairingLinks(linkInbox, onLinkFailure);
  const router = useRouter();
  // The route comes from the install mode, never from the notification, so it is not a deep link.
  useTapRouting(tapInbox, (route) => {
    router.navigate(route);
  });
  return null;
}

const sheetRoute = {
  presentation: 'transparentModal',
  animation: 'none',
  contentStyle: { backgroundColor: 'transparent' },
} as const;

export default function RootLayout() {
  const [app] = useState(sharedApp);
  useTapCapture(app.base.alerts.wakes, tapInbox);
  const offline = useOffline();
  return (
    <GestureHandlerRootView style={styles.root}>
      <OverlayProvider>
        <AppRoot
          shell={app.shell}
          vault={app.vault}
          base={app.base}
          offline={offline}
          openSystemSettings={() => {
            void Linking.openSettings();
          }}
        >
          <PriceRefresh
            onLinkFailure={(message) => {
              app.dappPrompts.notify(message);
            }}
          />
          <StackKeeper tracker={app.stack} />
          <SigningPromptHost bus={app.prompts} />
          <ConnectedDappPromptHost bus={app.dappPrompts} />
          <StatusBar style="light" />
          <VaultsHost>
            {/* A second scope inside the wallet services: what opens from a screen keeps their context. */}
            <OverlayProvider>
              <Stack
                screenOptions={{
                  headerShown: false,
                  contentStyle: { backgroundColor: theme.color.background.canvas },
                }}
              >
                {/* Send and Receive are sheets: they draw their own motion over the screen that opened them. */}
                <Stack.Screen name="send" options={sheetRoute} />
                <Stack.Screen name="receive" options={sheetRoute} />
              </Stack>
            </OverlayProvider>
          </VaultsHost>
        </AppRoot>
        <LinkWaitingCapsule inbox={linkInbox} />
      </OverlayProvider>
    </GestureHandlerRootView>
  );
}

// The window behind every screen is the canvas, so a screen that is still mounting shows it and not black.
const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: theme.color.background.canvas },
});
