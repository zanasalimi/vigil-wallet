import { useState } from 'react';
import { ScrollView, StyleSheet } from 'react-native';

import { useBackendStatus } from '../api/useBackendStatus';
import { AppText } from '../components/AppText';
import { Banner } from '../components/Banner';
import { Dialog } from '../components/Dialog';
import { Icon } from '../components/Icon';
import { Row } from '../components/Row';
import { SectionHeader } from '../components/SectionHeader';
import { SegmentedControl } from '../components/SegmentedControl';
import { SettingsGroup } from '../components/SettingsGroup';
import { Toast } from '../components/Toast';
import { chainsForMode, type NetworkMode, type SupportedChain } from '../chains/chains';
import { networksCopy } from '../copy/settings';
import { hostOf } from '../rpc/userEndpoint';
import { setRpcUrl } from '../store/persona';
import { useStore } from '../store/store';
import { theme } from '../theme';
import { useSettings, useWallet } from '../wallet/context';
import { setMode, toggleChain } from '../wallet/settings';
import { RpcAddressSheet } from './RpcAddressSheet';
import { Screen } from './Screen';

const serverWords = {
  checking: networksCopy.serverChecking,
  reachable: networksCopy.serverWorking,
  unreachable: networksCopy.serverDown,
  offline: networksCopy.serverOffline,
} as const;

/** The network mode first, in plain words. Per-network switches sit behind one Advanced row. */
export function NetworkSettingsScreen({ onBack }: { onBack: () => void }) {
  const wallet = useWallet();
  const settings = useSettings();
  const mode = settings.mode;
  const [confirming, setConfirming] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const server = useBackendStatus();
  const [editing, setEditing] = useState<SupportedChain | null>(null);
  const ownUrls = useStore(wallet.persona, (data) => data.rpcUrls);
  const offline = useStore(wallet.connectivity, (value) => value.offline);
  useStore(wallet.settings, (value) => value);

  function choose(next: 'real' | 'test'): void {
    if (next === 'real') {
      if (mode !== 'mainnet') setConfirming(true);
      return;
    }
    if (mode === 'mainnet') {
      wallet.settings.set((value) => setMode(value, 'testnet'));
      setToast(networksCopy.backOnTest);
    }
  }

  return (
    <Screen title={networksCopy.title} onBack={onBack}>
      <ScrollView contentContainerStyle={styles.content}>
        <AppText color="secondary">{networksCopy.body}</AppText>
        <SegmentedControl
          label={networksCopy.mode}
          options={[
            { key: 'real', label: networksCopy.real, testID: 'networks-real' },
            { key: 'test', label: networksCopy.test, testID: 'networks-test' },
          ]}
          value={mode === 'mainnet' ? 'real' : 'test'}
          onChange={choose}
        />
        <AppText variant="footnote" color="secondary" style={styles.note}>
          {mode === 'mainnet' ? networksCopy.realNote : networksCopy.testNote}
        </AppText>

        <SectionHeader title={networksCopy.serverTitle} />
        {server === 'unreachable' ? (
          <Banner
            variant="limited-protection"
            title={networksCopy.limitedTitle}
            message={networksCopy.limitedBody}
          />
        ) : null}
        <SettingsGroup>
          <Row
            variant="setting"
            surface="card"
            leading={
              <Icon name="shield" size={theme.size['icon-md']} color={theme.color.text.secondary} />
            }
            title={networksCopy.serverRow}
            subtitle={networksCopy.serverHint}
            value={serverWords[server]}
            testID="networks-server"
          />
        </SettingsGroup>

        <SettingsGroup>
          <Row
            variant="setting"
            surface="card"
            control="chevron"
            title={networksCopy.advanced}
            expanded={advanced}
            onPress={() => {
              setAdvanced((open) => !open);
            }}
            testID="networks-advanced"
          />
          {advanced
            ? chainsForMode(mode).flatMap((chain) => [
                <Row
                  key={chain.id}
                  variant="setting"
                  surface="card"
                  title={chain.name}
                  subtitle={networksCopy.builtIn}
                  control="switch"
                  checked={settings.enabledChainIds.includes(chain.id)}
                  onCheckedChange={(on) => {
                    const result = toggleChain(wallet.settings.get(), chain.id, on);
                    if (result.ok) wallet.settings.set(result.settings);
                    else setToast(networksCopy.keepOne);
                  }}
                  testID={`network-toggle-${String(chain.id)}`}
                />,
                <Row
                  key={`${String(chain.id)}-address`}
                  variant="setting"
                  surface="card"
                  control="chevron"
                  title={networksCopy.rpc.row(chain.name)}
                  value={
                    ownUrls[String(chain.id)] === undefined
                      ? networksCopy.rpc.builtIn
                      : hostOf(ownUrls[String(chain.id)] ?? '')
                  }
                  onPress={() => {
                    setEditing(chain);
                  }}
                  testID={`network-address-${String(chain.id)}`}
                />,
              ])
            : null}
        </SettingsGroup>
      </ScrollView>

      <Dialog
        visible={confirming}
        title={networksCopy.switchTitle}
        body={networksCopy.switchBody}
        confirm={{
          label: networksCopy.switchConfirm,
          onPress: () => {
            wallet.settings.set((value) => setMode(value, 'mainnet' satisfies NetworkMode));
            setConfirming(false);
          },
        }}
        cancel={{
          label: networksCopy.switchCancel,
          onPress: () => {
            setConfirming(false);
          },
        }}
        testID="networks-switch"
      />

      {editing === null ? null : (
        <RpcAddressSheet
          visible
          network={editing.name}
          chainId={editing.id}
          current={ownUrls[String(editing.id)]}
          offline={offline}
          probe={(url) => wallet.access.probeChainId(editing, url)}
          onSave={(url) => {
            wallet.persona.set((data) => setRpcUrl(data, editing.id, url));
            setEditing(null);
            setToast(networksCopy.rpc.saved);
          }}
          onReset={() => {
            wallet.persona.set((data) => setRpcUrl(data, editing.id, null));
            setEditing(null);
            setToast(networksCopy.rpc.resetDone);
          }}
          onDismiss={() => {
            setEditing(null);
          }}
        />
      )}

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
    gap: theme.space['3'],
  },
  note: { paddingHorizontal: theme.space['1'] },
});
