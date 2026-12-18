import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AddressText } from '../components/AddressText';
import { AppText } from '../components/AppText';
import { Banner } from '../components/Banner';
import { Button } from '../components/Button';
import { ProgressLine } from '../components/ProgressLine';
import { Sheet } from '../components/Sheet';
import { slowOpTimeouts } from '../components/slowOp';
import { useSlowOp } from '../components/useSlowOp';
import { tokenCopy } from '../copy/home';
import { useStore } from '../store/store';
import { theme } from '../theme';
import { useWallet } from '../wallet/context';
import { sanitizeName, sanitizeSymbol } from '../text/sanitize';
import { addWatchedToken, type WatchedToken } from './watch';

const words = tokenCopy.add;

/** What the contract said when asked whether it behaves like a token. */
export type TokenCheck = 'token' | 'not-a-token' | 'failed';

export interface AddTokenRequest {
  /** Host of the app that asked, shown as the source. */
  app: string;
  token: WatchedToken;
  chainName: string;
}

export interface AddTokenSheetProps {
  visible: boolean;
  request: AddTokenRequest;
  /** Reads the contract. The sheet never adds a token it could not check. */
  verify: () => Promise<TokenCheck>;
  onClose: () => void;
}

type Checked = TokenCheck | 'checking';

/** An app asked Vigil to track a token. It lands in Hidden, so nothing appears on Home unasked. */
export function AddTokenSheet({ visible, request, verify, onClose }: AddTokenSheetProps) {
  const wallet = useWallet();
  const offline = useStore(wallet.connectivity, (value) => value.offline);
  const [checked, setChecked] = useState<Checked>('checking');
  const [attempt, setAttempt] = useState(0);
  // Keep waiting restarts the wait, not the request.
  const [ladder, setLadder] = useState(0);
  const phase = useSlowOp({
    running: checked === 'checking',
    timeoutMs: slowOpTimeouts.chainRead,
    attempt: ladder,
  });

  useEffect(() => {
    if (!visible) return;
    const ticket = { live: true };
    setChecked('checking');
    verify().then(
      (result) => {
        if (ticket.live) setChecked(result);
      },
      () => {
        if (ticket.live) setChecked('failed');
      },
    );
    return () => {
      ticket.live = false;
    };
  }, [visible, verify, attempt]);

  const retry = useCallback(() => {
    setAttempt((value) => value + 1);
  }, []);
  const keepWaiting = useCallback(() => {
    setLadder((value) => value + 1);
  }, []);

  const symbol = sanitizeSymbol(request.token.symbol).text;
  const name = sanitizeName(request.token.name).text;
  const reason = offline
    ? words.offline
    : checked === 'not-a-token'
      ? words.notAToken(request.chainName)
      : undefined;
  const ready = checked === 'token' && !offline;

  return (
    <Sheet
      visible={visible}
      title={words.title(symbol)}
      onDismiss={onClose}
      actions={
        <>
          <Button
            label={words.action}
            onPress={() => {
              if (!ready) return;
              wallet.persona.set((data) =>
                addWatchedToken(data, {
                  ...request.token,
                  symbol,
                  name,
                  addedBy: { app: request.app, atMs: wallet.nowMs() },
                }),
              );
              onClose();
            }}
            state={checked === 'checking' ? 'loading' : ready ? 'default' : 'disabled'}
            {...(reason === undefined ? {} : { reason })}
          />
          <Button label={words.cancel} variant="ghost" onPress={onClose} />
        </>
      }
    >
      <View style={styles.content}>
        <AppText color="secondary">{words.body(request.app)}</AppText>
        <Detail label={words.name} value={name} />
        <Detail label={words.symbol} value={symbol} />
        <Detail label={words.network} value={request.chainName} />
        <View style={styles.detail}>
          <AppText variant="subhead" color="secondary">
            {words.contract}
          </AppText>
          <AddressText address={request.token.address} />
        </View>
        {checked === 'token' ? (
          <Banner variant="warning" title={words.unverified} message={words.unverifiedBody} />
        ) : null}
        {checked === 'failed' ? (
          <View style={styles.detail}>
            <AppText color="secondary">{words.error}</AppText>
            <Button variant="secondary" label={tokenCopy.detail.tryAgain} onPress={retry} />
          </View>
        ) : null}
        <ProgressLine
          phase={phase}
          words={words.checking}
          actions={[
            { label: words.keepWaiting, onPress: keepWaiting },
            { label: words.cancel, onPress: onClose },
          ]}
        />
      </View>
    </Sheet>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.detail}>
      <AppText variant="subhead" color="secondary">
        {label}
      </AppText>
      <AppText>{value}</AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { gap: theme.space['3'] },
  detail: { gap: theme.space['1'] },
});
