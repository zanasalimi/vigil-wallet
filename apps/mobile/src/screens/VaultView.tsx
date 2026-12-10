import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { AppText } from '../components/AppText';
import { Button } from '../components/Button';
import { EmptyState } from '../components/EmptyState';
import { Banner } from '../components/Banner';
import { Toast } from '../components/Toast';
import { copy } from '../copy/copy';
import { theme } from '../theme';
import type { VaultState } from '../vaults/controller';
import { noticeText, vaultNoticeIsPersistent } from '../vaults/notice';
import { VaultDashboard, type VaultDashboardProps } from './VaultDashboard';
import { VaultPrerequisites } from './VaultPrerequisites';
import { VaultSetupForm, type VaultSetupFormProps } from './VaultSetupForm';
import { Screen } from './Screen';

export interface VaultViewProps
  extends
    Pick<
      VaultDashboardProps,
      | 'network'
      | 'symbol'
      | 'decimals'
      | 'topUpWei'
      | 'onRefresh'
      | 'onQueue'
      | 'onRelease'
      | 'onReplace'
      | 'onShowHandover'
      | 'onExecute'
      | 'onClearExpired'
      | 'watchStatus'
      | 'onTopUp'
      | 'onMarkTested'
      | 'onCopyAddress'
      | 'bottomClearance'
    >,
    Pick<VaultSetupFormProps, 'ownAddress' | 'reserveFor' | 'onCreate' | 'paired' | 'onPair'> {
  state: VaultState;
  /** Vaults only exist on the demo network for now. */
  supported: boolean;
  /** The hours a withdrawal waits, shown before there is a vault. */
  defaultHours: number;
  onDismissNotice: () => void;
  onReset: () => void;
  /** Reads an unfinished setup from the chain again. */
  onRecheck: () => void;
  /** The backup banner is clear for this phone. */
  backedUp: boolean;
  /** This account has native coin to pay for creating the vault. */
  hasFeeBalance: boolean | null;
  onBackUp: () => void;
  onReceive: () => void;
}

export function VaultView(props: VaultViewProps) {
  const { state, supported, symbol, network, decimals } = props;
  // A pairing that just finished has already passed the checks, so it returns to the form.
  const [step, setStep] = useState<'explainer' | 'checks' | 'form'>(
    props.paired === undefined ? 'explainer' : 'form',
  );
  const { stage } = state;

  const body = (() => {
    if (stage.kind === 'ready') return <VaultDashboard {...props} />;
    if (stage.kind === 'creating' || stage.kind === 'confirming') {
      return (
        <EmptyState
          mood="scan"
          title={stage.kind === 'creating' ? copy.vault.creating : copy.vault.confirming}
          body={stage.kind === 'creating' ? copy.vault.creatingBody : copy.vault.confirmingBody}
          testID="vault-progress"
        />
      );
    }
    if (stage.kind === 'mismatch') {
      return (
        <EmptyState
          icon="warning"
          title={copy.vault.mismatchTitle}
          body={`${copy.vault.mismatchBody} ${copy.vault.mismatchField(
            copy.vault.mismatchFields[stage.field],
          )}`}
          actionLabel={copy.vault.startAgain}
          onAction={() => {
            setStep('explainer');
            props.onReset();
          }}
          testID="vault-mismatch"
        />
      );
    }
    if (stage.kind === 'unfinished') {
      return (
        <View style={styles.unfinished}>
          <EmptyState
            icon="warning"
            title={copy.vault.unfinishedTitle}
            body={copy.vault.unfinishedBody}
            actionLabel={copy.vault.checkAgain}
            onAction={props.onRecheck}
            testID="vault-unfinished"
          />
          <Button
            label={copy.vault.startAgain}
            variant="secondary"
            width="full"
            onPress={() => {
              setStep('explainer');
              props.onReset();
            }}
            testID="vault-start-again"
          />
        </View>
      );
    }
    if (!supported) {
      return (
        <EmptyState
          icon="lock"
          title={copy.vault.unsupportedTitle}
          body={copy.vault.unsupportedBody}
          testID="vault-unsupported"
        />
      );
    }
    if (step === 'checks') {
      return (
        <VaultPrerequisites
          backedUp={props.backedUp}
          hasFeeBalance={props.hasFeeBalance}
          network={network}
          symbol={symbol}
          onBackUp={props.onBackUp}
          onReceive={props.onReceive}
          onContinue={() => {
            setStep('form');
          }}
          {...(props.bottomClearance === undefined
            ? {}
            : { bottomClearance: props.bottomClearance })}
        />
      );
    }
    if (step === 'form') {
      return (
        <VaultSetupForm
          network={network}
          symbol={symbol}
          decimals={decimals}
          ownAddress={props.ownAddress}
          busy={state.busy}
          reserveFor={props.reserveFor}
          onCreate={props.onCreate}
          onPair={props.onPair}
          {...(props.paired === undefined ? {} : { paired: props.paired })}
          {...(props.bottomClearance === undefined
            ? {}
            : { bottomClearance: props.bottomClearance })}
        />
      );
    }
    return (
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: props.bottomClearance ?? 0 }]}
        testID="vault-explainer"
      >
        {copy.vault.explainer.map((card) => (
          <View key={card.id} style={styles.card} testID={`vault-explainer-${card.id}`}>
            <AppText variant="headline">{card.title}</AppText>
            <AppText variant="body" color="secondary">
              {card.id === 'delay'
                ? card.body(props.defaultHours)
                : card.id === 'guardian'
                  ? card.body(symbol)
                  : card.body}
            </AppText>
          </View>
        ))}
        <Button
          label={copy.vault.setUp}
          width="full"
          onPress={() => {
            setStep('checks');
          }}
          testID="vault-set-up"
        />
      </ScrollView>
    );
  })();

  return (
    <Screen title={copy.vault.title} heading="large">
      {state.notice !== null && vaultNoticeIsPersistent(state.notice) ? (
        <View style={styles.notice}>
          <Banner
            variant="warning"
            title={copy.vault.noticeTitle}
            message={noticeText(state.notice, { network, symbol, decimals })}
            onDismiss={props.onDismissNotice}
            testID="vault-notice"
          />
        </View>
      ) : null}
      {body}
      <Toast
        visible={state.notice !== null && !vaultNoticeIsPersistent(state.notice)}
        message={
          state.notice === null || vaultNoticeIsPersistent(state.notice)
            ? ''
            : noticeText(state.notice, { network, symbol, decimals })
        }
        onDismiss={props.onDismissNotice}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  notice: { paddingBottom: theme.space['3'], paddingHorizontal: theme.space['screen-gutter'] },
  unfinished: {
    gap: theme.space['4'],
    paddingHorizontal: theme.space['screen-gutter'],
  },
  content: {
    gap: theme.space['4'],
    paddingHorizontal: theme.space['screen-gutter'],
    paddingBottom: theme.space['6'],
  },
  card: {
    backgroundColor: theme.color.background['surface-1'],
    borderRadius: theme.radius.md,
    gap: theme.space['1'],
    padding: theme.space['4'],
  },
});
