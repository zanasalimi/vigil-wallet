import { useState } from 'react';
import { ScrollView, StyleSheet } from 'react-native';

import { AppText } from '../components/AppText';
import { Banner } from '../components/Banner';
import { Dialog } from '../components/Dialog';
import { Icon } from '../components/Icon';
import { Row } from '../components/Row';
import { SectionHeader } from '../components/SectionHeader';
import { SegmentedControl } from '../components/SegmentedControl';
import { SettingsGroup } from '../components/SettingsGroup';
import { Toast } from '../components/Toast';
import { TokenAvatar } from '../components/TokenAvatar';
import { chainsForMode, type NetworkMode, type SupportedChain } from '../chains/chains';
import { networksCopy } from '../copy/settings';
import { useServerReading } from '../protection/useServerReading';
import { hostOf } from '../rpc/userEndpoint';
import { useStore } from '../store/store';
import { theme } from '../theme';
import { networkLogoOf } from '../tokens/logos';
import { useSettings, useWallet } from '../wallet/context';
import { setMode } from '../wallet/settings';
import { Screen } from './Screen';

const serverWords = {
  checking: networksCopy.serverChecking,
  reachable: networksCopy.serverWorking,
  limited: networksCopy.serverLimited,
  unreachable: networksCopy.serverDown,
  offline: networksCopy.serverOffline,
} as const;

/** The network mode first, then one row per network, each opening its own page. */
export function NetworkSettingsScreen({
  onBack,
  onOpenNetwork,
  onVerification,
}: {
  onBack: () => void;
  onOpenNetwork: (chainId: number) => void;
  /** Only passed in development builds, where the signed fixtures exist. */
  onVerification?: () => void;
}) {
  const wallet = useWallet();
  const settings = useSettings();
  const mode = settings.mode;
  const [confirming, setConfirming] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const server = useServerReading();
  const ownUrls = useStore(wallet.persona, (data) => data.rpcUrls);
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

  const sub = (chain: SupportedChain): string => {
    if (!settings.enabledChainIds.includes(chain.id)) return networksCopy.hiddenFromHome;
    const own = ownUrls[String(chain.id)];
    return own === undefined ? networksCopy.builtIn : networksCopy.ownRpc(hostOf(own));
  };

  return (
    <Screen title={networksCopy.title} onBack={onBack}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.content}
      >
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

        <SettingsGroup>
          {chainsForMode(mode).map((chain) => {
            const logo = networkLogoOf(chain.id);
            return (
              <Row
                key={chain.id}
                variant="setting"
                surface="card"
                control="chevron"
                leading={
                  <TokenAvatar
                    size="sm"
                    symbol={chain.name}
                    {...(logo === undefined ? {} : { logo })}
                  />
                }
                title={chain.name}
                subtitle={sub(chain)}
                {...(mode === 'testnet'
                  ? { badge: { label: networksCopy.testBadge, variant: 'neutral' as const } }
                  : {})}
                onPress={() => {
                  onOpenNetwork(chain.id);
                }}
                testID={`network-row-${String(chain.id)}`}
              />
            );
          })}
        </SettingsGroup>

        <SectionHeader title={networksCopy.serverTitle} />
        {server === 'unreachable' || server === 'limited' ? (
          <Banner
            variant="limited-protection"
            title={networksCopy.limitedTitle}
            message={
              server === 'limited' ? networksCopy.limitedChecksBody : networksCopy.limitedBody
            }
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
            valueReserve={Object.values(serverWords)}
            valueTone={
              server === 'reachable'
                ? 'positive'
                : server === 'limited' || server === 'unreachable'
                  ? 'warning'
                  : 'default'
            }
            testID="networks-server"
          />
          {onVerification === undefined ? null : (
            <Row
              variant="setting"
              surface="card"
              control="chevron"
              leading={
                <Icon
                  name="check"
                  size={theme.size['icon-md']}
                  color={theme.color.text.secondary}
                />
              }
              title={networksCopy.signedChecks}
              onPress={onVerification}
              testID="networks-verification"
            />
          )}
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
    paddingTop: theme.space['1.5'],
    paddingBottom: theme.size['tab-bar'] + theme.space['6'],
    gap: theme.space['3'],
  },
  note: { paddingHorizontal: theme.space['1'] },
});
