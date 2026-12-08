import { useState } from 'react';
import { ScrollView, StyleSheet } from 'react-native';

import { AppText } from '../components/AppText';
import { Button } from '../components/Button';
import { Checkbox } from '../components/Checkbox';
import { Row } from '../components/Row';
import { Sheet } from '../components/Sheet';
import { Toast } from '../components/Toast';
import { chainsForMode } from '../chains/chains';
import { copy } from '../copy/copy';
import { useStore } from '../store/store';
import { theme } from '../theme';
import { useSettings, useWallet } from '../wallet/context';
import { setMode, toggleChain } from '../wallet/settings';
import { Screen } from './Screen';

export function NetworkSettingsScreen({ onBack }: { onBack: () => void }) {
  const wallet = useWallet();
  const settings = useSettings();
  const mainnet = settings.mode === 'mainnet';
  const [confirming, setConfirming] = useState(false);
  const [understood, setUnderstood] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  useStore(wallet.settings, (value) => value);

  return (
    <Screen title="Networks" onBack={onBack}>
      <ScrollView contentContainerStyle={styles.content}>
        <Row
          variant="setting"
          title={copy.network.mainnetChip}
          subtitle={mainnet ? copy.network.mainnetBannerBody : copy.network.stayOnTestnets}
          control="switch"
          checked={mainnet}
          onCheckedChange={(on) => {
            if (on) {
              setUnderstood(false);
              setConfirming(true);
            } else {
              wallet.settings.set((value) => setMode(value, 'testnet'));
              setToast(copy.network.backOnTestnets);
            }
          }}
          testID="settings-mainnet-switch"
        />
        {chainsForMode(settings.mode).map((chain) => (
          <Row
            key={chain.id}
            variant="setting"
            title={chain.name}
            subtitle={copy.network.subtitle.builtIn}
            control="switch"
            checked={settings.enabledChainIds.includes(chain.id)}
            onCheckedChange={(on) => {
              const result = toggleChain(wallet.settings.get(), chain.id, on);
              if (result.ok) wallet.settings.set(result.settings);
              else setToast(copy.network.keepOne);
            }}
            testID={`network-toggle-${String(chain.id)}`}
          />
        ))}
      </ScrollView>

      <Sheet
        visible={confirming}
        title={copy.network.disclaimerTitle}
        onDismiss={() => {
          setConfirming(false);
        }}
        actions={
          <>
            <Button
              label={copy.network.turnOn}
              testID="network-turn-on"
              state={understood ? 'default' : 'disabled'}
              onPress={() => {
                wallet.settings.set((value) => setMode(value, 'mainnet'));
                setConfirming(false);
              }}
            />
            <Button
              variant="ghost"
              label={copy.network.stayOnTestnets}
              onPress={() => {
                setConfirming(false);
              }}
            />
          </>
        }
      >
        <AppText>{copy.network.disclaimerBody}</AppText>
        <Checkbox label={copy.network.understand} checked={understood} onChange={setUnderstood} />
      </Sheet>

      <Toast
        visible={toast !== null}
        message={toast ?? ''}
        onDismiss={() => {
          setToast(null);
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: theme.space['screen-gutter'],
    paddingBottom: theme.size['tab-bar'] + theme.space['6'],
    gap: theme.space['2'],
  },
});
