import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useState } from 'react';

import { useBackendRefresh } from '../src/api/useBackendRefresh';
import { createServices } from '../src/app/createServices';
import { usePrices } from '../src/prices/usePrices';
import { theme } from '../src/theme';
import { WalletProvider } from '../src/wallet/context';

function PriceRefresh() {
  usePrices();
  useBackendRefresh();
  return null;
}

export default function RootLayout() {
  const [services] = useState(() => createServices());
  return (
    <WalletProvider services={services}>
      <PriceRefresh />
      <StatusBar style="light" />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: theme.color.background.canvas },
        }}
      />
    </WalletProvider>
  );
}
