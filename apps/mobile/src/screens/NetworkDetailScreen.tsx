import { useRef, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { AppText } from '../components/AppText';
import { Button } from '../components/Button';
import { Disclosure } from '../components/Disclosure';
import { FactCard } from '../components/FactCard';
import { haptic } from '../components/haptics';
import { Icon } from '../components/Icon';
import { RadioCard } from '../components/RadioCard';
import { Row } from '../components/Row';
import { SectionHeader } from '../components/SectionHeader';
import { SettingsGroup } from '../components/SettingsGroup';
import { TextField } from '../components/TextField';
import { Toast } from '../components/Toast';
import { TokenAvatar } from '../components/TokenAvatar';
import { liveRegion } from '../components/a11y';
import { classifyChain, nativeInfo, supportedChains, type SupportedChain } from '../chains/chains';
import { networksCopy } from '../copy/settings';
import { groupDigits } from '../money/amount';
import { validateRpcUrl } from '../rpc/userEndpoint';
import { setRpcUrl } from '../store/persona';
import { useStore } from '../store/store';
import { theme } from '../theme';
import { networkLogoOf } from '../tokens/logos';
import { useSettings, useWallet } from '../wallet/context';
import { toggleChain } from '../wallet/settings';
import { Screen } from './Screen';

const copy = networksCopy.detail;
// A node that has not answered in this long is treated as unreachable.
const checkTimeoutMs = 15_000;

type Result =
  | { kind: 'idle' }
  | { kind: 'busy' }
  | { kind: 'ok'; block: bigint; ms: number }
  | { kind: 'wrong'; served: string | null }
  | { kind: 'down' }
  | { kind: 'refused'; reason: keyof typeof copy.errors };

function withTimeout<T>(work: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error('timeout'));
    }, checkTimeoutMs);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error('failed'));
      },
    );
  });
}

function hostOfExplorer(url: string | undefined): string {
  if (url === undefined) return '-';
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

export interface NetworkDetailScreenProps {
  chainId: number;
  onBack: () => void;
}

/**
 * One network: whether Home shows it and where its balances are read from. A node address is kept
 * only after it has said, over https, that it serves this network, so a wrong or dead one never
 * replaces a working default.
 */
export function NetworkDetailScreen({ chainId, onBack }: NetworkDetailScreenProps) {
  const chain = supportedChains.find((entry) => entry.id === chainId);
  if (chain === undefined) {
    return (
      <Screen title={networksCopy.title} onBack={onBack}>
        <AppText color="secondary" style={styles.missing}>
          {copy.missing}
        </AppText>
      </Screen>
    );
  }
  return <NetworkDetail chain={chain} onBack={onBack} />;
}

function NetworkDetail({ chain, onBack }: { chain: SupportedChain; onBack: () => void }) {
  const chainId = chain.id;
  const wallet = useWallet();
  const settings = useSettings();
  const ownUrls = useStore(wallet.persona, (data) => data.rpcUrls);
  const offline = useStore(wallet.connectivity, (value) => value.offline);
  const stored = ownUrls[String(chainId)];
  const [own, setOwn] = useState(stored !== undefined);
  const [text, setText] = useState(stored ?? '');
  const [result, setResult] = useState<Result>({ kind: 'idle' });
  const [toast, setToast] = useState<string | null>(null);
  // A newer test, or leaving the choice, makes an older answer stale.
  const latest = useRef(0);

  const native = nativeInfo(chain);
  const logo = networkLogoOf(chain.id);
  const shown = settings.enabledChainIds.includes(chain.id);
  const busy = result.kind === 'busy';

  function chooseVigil() {
    latest.current += 1;
    setOwn(false);
    setResult({ kind: 'idle' });
    if (stored !== undefined) {
      wallet.persona.set((data) => setRpcUrl(data, chainId, null));
      setToast(copy.resetDone);
    }
  }

  async function test() {
    const checked = validateRpcUrl(text);
    if (!checked.ok) {
      haptic('error');
      setResult({ kind: 'refused', reason: checked.reason });
      return;
    }
    latest.current += 1;
    const mine = latest.current;
    setResult({ kind: 'busy' });
    const started = Date.now();
    try {
      const served = await withTimeout(wallet.access.probeChainId(chain, checked.url));
      if (mine !== latest.current) return;
      if (served.chainId !== chainId) {
        haptic('error');
        const other = classifyChain(served.chainId, chain.mode);
        setResult({ kind: 'wrong', served: other.kind === 'unknown' ? null : other.chain.name });
        return;
      }
      wallet.persona.set((data) => setRpcUrl(data, chainId, checked.url));
      haptic('success');
      setResult({ kind: 'ok', block: served.block, ms: Date.now() - started });
    } catch {
      if (mine !== latest.current) return;
      haptic('error');
      setResult({ kind: 'down' });
    }
  }

  return (
    <Screen title={chain.name} onBack={onBack}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        <SettingsGroup>
          <Row
            variant="setting"
            surface="card"
            control="switch"
            leading={
              <TokenAvatar
                size="sm"
                symbol={chain.name}
                {...(logo === undefined ? {} : { logo })}
              />
            }
            title={copy.showOnHome}
            subtitle={copy.showOnHomeHint}
            checked={shown}
            onCheckedChange={(on) => {
              const next = toggleChain(wallet.settings.get(), chain.id, on);
              if (next.ok) wallet.settings.set(next.settings);
              else setToast(networksCopy.keepOne);
            }}
            testID="network-show"
          />
        </SettingsGroup>

        <SectionHeader title={copy.readsTitle} />
        <View style={styles.choices}>
          <RadioCard
            variant="choice"
            title={copy.vigil.title}
            subtitle={copy.vigil.hint}
            selected={!own}
            onSelect={chooseVigil}
            testID="network-vigil"
          />
          <RadioCard
            variant="choice"
            title={copy.own.title}
            subtitle={copy.own.hint}
            selected={own}
            onSelect={() => {
              setOwn(true);
            }}
            testID="network-own"
          />
        </View>

        {own ? (
          <View style={styles.own}>
            <TextField
              label={copy.field}
              icon="link"
              value={text}
              onChangeText={(next) => {
                setText(next);
                setResult({ kind: 'idle' });
              }}
              keyboardType="url"
              autoCapitalize="none"
              autoCorrect={false}
              disabled={busy}
              testID="network-rpc-field"
            />
            <View style={styles.actions}>
              <Button
                label={busy ? copy.testing : copy.test}
                variant="secondary"
                size="md"
                width="auto"
                icon={
                  <Icon
                    name="refresh"
                    size={theme.size['icon-sm']}
                    color={theme.color.text.primary}
                  />
                }
                state={busy ? 'loading' : offline || text.trim() === '' ? 'disabled' : 'default'}
                onPress={() => {
                  void test();
                }}
                testID="network-rpc-test"
              />
            </View>
            <View style={styles.result} {...liveRegion('polite')} testID="network-rpc-result">
              <ResultLine result={result} network={chain.name} offline={offline} />
            </View>
          </View>
        ) : null}

        <Disclosure label={copy.technical}>
          <FactCard
            facts={[
              { label: copy.chainId, value: String(chain.id) },
              { label: copy.currency, value: native.symbol },
              {
                label: copy.explorer,
                value: hostOfExplorer(chain.viem.blockExplorers?.default.url),
              },
            ]}
          />
        </Disclosure>
      </ScrollView>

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

function ResultLine({
  result,
  network,
  offline,
}: {
  result: Result;
  network: string;
  offline: boolean;
}) {
  if (result.kind === 'busy') return <Line text={copy.testing} tone="secondary" />;
  if (result.kind === 'ok') {
    return (
      <Line
        icon="checkCircle"
        tone="safe"
        text={copy.works(groupDigits(result.block.toString()), result.ms)}
      />
    );
  }
  if (result.kind === 'wrong') {
    return <Line icon="alert" tone="danger" text={copy.wrong(result.served, network)} />;
  }
  if (result.kind === 'down') return <Line icon="alert" tone="danger" text={copy.down} />;
  if (result.kind === 'refused') {
    return <Line icon="alert" tone="danger" text={copy.errors[result.reason]} />;
  }
  return <Line text={offline ? copy.offline : copy.idle} tone="tertiary" />;
}

function Line({
  text,
  tone,
  icon,
}: {
  text: string;
  tone: 'secondary' | 'tertiary' | 'safe' | 'danger';
  icon?: 'checkCircle' | 'alert';
}) {
  const color =
    tone === 'safe'
      ? theme.color.status.safe
      : tone === 'danger'
        ? theme.color.status.danger
        : tone === 'secondary'
          ? theme.color.text.secondary
          : theme.color.text.tertiary;
  return (
    <View style={styles.line}>
      {icon === undefined ? null : (
        <Icon name={icon} size={theme.size['icon-field']} color={color} />
      )}
      <AppText variant="subhead" style={[styles.lineText, { color }]}>
        {text}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: theme.space['screen-gutter'],
    paddingTop: theme.space['1.5'],
    paddingBottom: theme.size['tab-bar'] + theme.space['6'],
    gap: theme.space['3'],
  },
  missing: { paddingHorizontal: theme.space['screen-gutter'] },
  choices: { gap: theme.space['2'] },
  own: { gap: theme.space['2.5'], paddingTop: theme.space['1'] },
  actions: { flexDirection: 'row' },
  result: { minHeight: theme.size['touch-min-ios'], justifyContent: 'center' },
  line: { flexDirection: 'row', alignItems: 'center', gap: theme.space['2'] },
  lineText: { flex: 1 },
});
