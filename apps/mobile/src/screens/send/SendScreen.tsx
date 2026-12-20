import { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { formatGwei, type Hex } from 'viem';

import { IconButton } from '../../components/IconButton';
import { Toast } from '../../components/Toast';
import { TokenAvatar } from '../../components/TokenAvatar';
import { avatarLogos } from '../../tokens/logos';
import { useSlowOp } from '../../components/useSlowOp';
import { sendCopy } from '../../copy/send';
import { copy } from '../../copy/copy';
import { groupDigits } from '../../money/amount';
import { priceFor } from '../../prices/prices';
import { recentRecipients, sendCounts } from '../../send/recents';
import { checkOutcome, checkSend, sourceCount, type SendChecks } from '../../send/checks';
import { networkFee } from '../../send/feeText';
import { useConfirmation } from '../../send/useConfirmation';
import { reasonSummary } from '../../signing/reasons';
import { explorerTxUrl } from '../../chains/explorer';
import { findListedToken } from '../../tokens/lists';
import { useHomeData } from '../../home/useHomeData';
import { nativeInfo } from '../../chains/chains';
import { balanceKey, type PersonaData } from '../../store/persona';
import { fiatValueE18, formatFeeCeiling, formatFiat, formatTokenDetail } from '../../money/amount';
import { broadcastSend, signSend } from '../../send/execute';
import {
  prepareSend,
  type PrepareFailure,
  type PreparedSend,
  type SendAsset,
  type SendDraft,
} from '../../send/prepare';
import type { SendPrefill } from '../../send/scan';
import { useFeeEstimate } from '../../send/useFeeEstimate';
import { useRecipient } from '../../send/useRecipient';
import { sameAddress } from '../../address/address';
import { coreRiskSubjects } from '../../signing/riskSubjects';
import { useStore } from '../../store/store';
import { theme } from '../../theme';
import { useActiveChain, useWallet } from '../../wallet/context';
import type { WalletAccount } from '../../wallet/services';
import { useWallets } from '../../wallet/useWallets';
import { ownWalletsOf } from '../../send/ownWallets';
import { Screen } from '../Screen';
import { AmountStep } from './AmountStep';
import { ChecksStep, type ChecksSummary } from './ChecksStep';
import { SuccessStep, type SuccessView } from './SuccessStep';
import { AppText } from '../../components/AppText';
import { WalletChip } from '../../components/WalletChip';
import { RecipientStep } from './RecipientStep';
import { useContactEditor } from './useContactEditor';
import type { HomeRow } from '../../home/model';

export interface SendScreenProps {
  account: WalletAccount;
  prefill?: SendPrefill;
  onScan: () => void;
  onClose: () => void;
  /** Leaves the flow and opens Activity, where the pending send already sits. */
  onActivity?: () => void;
  onSent: (result: {
    hash: Hex;
    amount: string;
    to: string;
    address: string;
    named: boolean;
  }) => void;
}

function prepareMessage(reason: PrepareFailure): string {
  return reason.kind === 'unreachable'
    ? copy.send.broadcastUnreachable
    : sendCopy.amount.wouldFail(reason.reason);
}

type Stage =
  | { step: 'recipient' }
  | { step: 'amount' }
  | { step: 'checks'; job: CheckJob }
  | { step: 'done'; view: SuccessView; job: CheckJob };

interface CheckJob {
  draft: SendDraft;
  prepared: PreparedSend;
  asset: HomeRow;
  value: bigint;
  recipientName: string | null;
  checks: SendChecks | null;
  blockedReason: string | null;
  signing: boolean;
  signError: string | null;
  sent: { hash: Hex } | null;
}

function shortAddress(address: string): string {
  return `${address.slice(0, 6)}\u2026${address.slice(-4)}`;
}

export function SendScreen({
  account,
  prefill,
  onScan,
  onClose,
  onActivity,
  onSent,
}: SendScreenProps) {
  const wallet = useWallet();
  const chain = useActiveChain();
  const offline = useStore(wallet.connectivity, (value) => value.offline);
  const persona: PersonaData = useStore(wallet.persona, (value) => value);
  const prices = useStore(wallet.prices, (value) => value);
  const { model } = useHomeData(account.address);
  const [stage, setStage] = useState<Stage>({ step: 'recipient' });
  const [broadcastAttempt, setBroadcastAttempt] = useState(0);
  const sending = stage.step === 'done' && stage.view.kind === 'sending';
  const sentNow = stage.step === 'done' && stage.view.kind === 'sent';
  const [toastOpen, setToastOpen] = useState(false);
  useEffect(() => {
    if (sentNow) setToastOpen(true);
  }, [sentNow]);
  const broadcastAtRef = useRef(0);
  const receiptReaders = useMemo(() => wallet.access.display(chain, 2), [wallet.access, chain]);
  const confirmation = useConfirmation(
    receiptReaders,
    stage.step === 'done' ? (stage.job.sent?.hash ?? null) : null,
    broadcastAtRef.current,
    wallet.nowMs,
  );
  const broadcastPhase = useSlowOp({ running: sending, attempt: broadcastAttempt });
  const [text, setText] = useState(prefill?.recipient ?? '');
  const [amountText, setAmountText] = useState(prefill?.amountText ?? '');
  const [assetKey, setAssetKey] = useState<string | null>(null);
  const [tokenDismissed, setTokenDismissed] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [feeAttempt, setFeeAttempt] = useState(0);
  const [scanAttempt, setScanAttempt] = useState(0);
  // A newer scan or a cancel makes an older answer worthless.
  const scanTicket = useRef(0);
  const step = stage.step;

  // A scan that returns to this screen updates the fields instead of opening a second send.
  useEffect(() => {
    if (prefill?.recipient === undefined) return;
    setText(prefill.recipient);
    setAmountText(prefill.amountText ?? '');
    setTokenDismissed(false);
    setStage({ step: prefill.amountText === undefined ? 'recipient' : 'amount' });
  }, [prefill?.recipient, prefill?.amountText]);

  const assets = model.rows.filter((row) => row.chainId === chain.id);
  const wantedToken = prefill?.token?.toLowerCase();
  const heldWanted = assets.find(
    (row) => wantedToken !== undefined && row.token?.toLowerCase() === wantedToken,
  );
  // A code for a token the wallet does not hold must not turn into a payment of the native coin.
  const missingToken =
    wantedToken !== undefined && assetKey === null && !tokenDismissed && heldWanted === undefined;
  const asset = missingToken
    ? undefined
    : (assets.find((row) => row.key === assetKey) ??
      heldWanted ??
      assets.find((row) => row.token === null));
  const missingSymbol =
    prefill?.token === undefined || prefill.token === null
      ? ''
      : (findListedToken(chain.id, prefill.token)?.symbol ?? '');
  const { state: walletsState } = useWallets();
  const ownWallets = ownWalletsOf(walletsState, account);
  const fromKind =
    walletsState.status === 'ready'
      ? (walletsState.wallets.find((entry) => entry.id === account.walletId)?.kind ?? 'derived')
      : 'derived';
  const { state, recheck } = useRecipient(text, ownWallets, asset?.token);
  const contacts = useContactEditor(ownWallets);
  const fee = useFeeEstimate(chain, asset?.token === null, feeAttempt);
  const native = nativeInfo(chain);
  const nativeBalance = persona.balances[balanceKey(chain.id, account.address)]?.native ?? 0n;
  const testnet = chain.mode === 'testnet';
  const priceOf = (token: string | null): bigint | null =>
    testnet || prices === null ? null : (priceFor(prices, chain.id, token)?.usdE18 ?? null);
  const recents = recentRecipients(persona.sent, persona.contacts, account.address);
  const counts = sendCounts(persona.sent, account.address);
  const book = persona.contacts.map((contact) => ({
    ...contact,
    sends: counts.get(contact.address.toLowerCase()) ?? 0,
  }));

  const checkDeps = {
    verdict: wallet.backend.verdict,
    risk: wallet.backend.risk,
    riskSubjects: coreRiskSubjects,
  };

  /**
   * The system paste menu can bypass the field's change handler, so before moving on the field
   * is compared with what is on the clipboard. A match goes through the same guard as a paste.
   */
  async function continueFromRecipient() {
    const clipboard = await wallet.platform
      .readText()
      .then((value) => value.trim())
      .catch(() => '');
    const equal = clipboard !== '' && clipboard.toLowerCase() === text.trim().toLowerCase();
    if (equal) {
      wallet.clipboard.notePaste(clipboard);
      const warned = state.kind === 'ready' && state.status.kind === 'clipboard-mismatch';
      if (
        state.kind === 'ready' &&
        !warned &&
        wallet.clipboard.mismatchFor(state.address) !== null
      ) {
        recheck();
        return;
      }
    }
    if (missingToken) {
      setAmountText('');
      setTokenDismissed(true);
    }
    setStage({ step: 'amount' });
  }

  const scan = (job: CheckJob) => {
    scanTicket.current += 1;
    const ticket = scanTicket.current;
    void checkSend(checkDeps, {
      chainId: job.draft.chain.id,
      from: job.draft.from,
      unsignedTransaction: job.prepared.unsignedTransaction,
      headBlock: job.prepared.headBlock ?? null,
    }).then((checks) => {
      if (ticket !== scanTicket.current) return;
      setStage((now) =>
        now.step === 'checks' ? { step: 'checks', job: { ...now.job, checks } } : now,
      );
    });
  };

  async function review(value: bigint) {
    if (state.kind !== 'ready' || asset === undefined) return;
    setReviewing(true);
    setProblem(null);
    const sendAsset: SendAsset =
      asset.token === null
        ? { kind: 'native' }
        : {
            kind: 'token',
            address: asset.token,
            symbol: asset.symbol,
            decimals: asset.decimals,
            listed: asset.listed,
          };
    const draft: SendDraft = {
      chain,
      from: account.address,
      recipient: state.address,
      asset: sendAsset,
      amount: value,
      recipientIsPlainAddress: state.plain,
      cautions: state.cautions,
    };
    const prepared = await prepareSend(wallet.access, draft);
    setReviewing(false);
    if (!prepared.ok) {
      setProblem(prepareMessage(prepared.reason));
      return;
    }
    const job: CheckJob = {
      draft,
      prepared: prepared.prepared,
      asset,
      value,
      recipientName: state.name,
      checks: null,
      blockedReason: null,
      signing: false,
      signError: null,
      sent: null,
    };
    setStage({ step: 'checks', job });
    scan(job);
  }

  async function sign(job: CheckJob) {
    if (job.checks === null) return;
    setStage({ step: 'checks', job: { ...job, signing: true, signError: null } });
    const deps = {
      access: wallet.access,
      signer: wallet.signer,
      persona: wallet.persona,
      nowMs: wallet.nowMs,
      ...checkDeps,
    };
    const input = {
      draft: job.draft,
      prepared: job.prepared,
      walletId: account.walletId,
      recipientName: job.recipientName,
      symbol: job.asset.symbol,
      decimals: job.asset.decimals,
      checks: job.checks,
    };
    const idle = { ...job, signing: false };
    const signed = await signSend(deps, input);
    if (signed.kind === 'cancelled') {
      setStage({ step: 'checks', job: idle });
      return;
    }
    if (signed.kind === 'blocked') {
      setStage({
        step: 'checks',
        job: { ...idle, blockedReason: reasonSummary(signed.reasons) ?? copy.send.blocked },
      });
      return;
    }
    if (signed.kind !== 'signed') {
      setStage({ step: 'checks', job: { ...idle, signError: sendCopy.checks.signFailed } });
      return;
    }
    // From here the wait is the network's, so the slow ladder starts and the sheet is behind us.
    setStage({ step: 'done', view: { kind: 'sending' }, job: idle });
    setBroadcastAttempt(1);
    broadcastAtRef.current = wallet.nowMs();
    const result = await broadcastSend(deps, input, signed.signed);
    if (result.kind === 'sent') {
      setStage({
        step: 'done',
        view: { kind: 'sent' },
        job: { ...idle, sent: { hash: result.hash } },
      });
    } else if (result.kind === 'blocked') {
      setStage({
        step: 'checks',
        job: { ...idle, blockedReason: reasonSummary(result.reasons) ?? copy.send.blocked },
      });
    } else {
      setStage({ step: 'done', view: { kind: 'error', offline }, job: idle });
    }
  }

  function explorer(job: CheckJob): { onCopyLink?: () => void } {
    const url = job.sent === null ? null : explorerTxUrl(job.draft.chain.id, job.sent.hash);
    if (url === null) return {};
    return {
      onCopyLink: () => {
        void wallet.platform.copyText(url);
      },
    };
  }

  function finish(job: CheckJob, after: () => void) {
    onSent({
      hash: job.sent?.hash ?? '0x',
      amount: `${formatTokenDetail(job.value, job.asset.decimals)} ${job.asset.symbol}`,
      to: job.recipientName ?? shortAddress(job.draft.recipient),
      address: job.draft.recipient,
      named: persona.contacts.some(
        (contact) => contact.address.toLowerCase() === job.draft.recipient.toLowerCase(),
      ),
    });
    after();
  }

  /** Offered for someone who is not in the address book, and not one of the person's own wallets. */
  function saveContact(address: string): {
    contact?: { savedAs: string | null; onSave: () => void };
  } {
    const savedAs = contacts.savedHere(address);
    if (savedAs !== null) {
      return {
        contact: {
          savedAs,
          onSave: () => undefined,
        },
      };
    }
    if (
      contacts.isSaved(address) ||
      ownWallets.some((entry) => sameAddress(entry.address, address))
    ) {
      return {};
    }
    return {
      contact: {
        savedAs: null,
        onSave: () => {
          contacts.open(address, 'save');
        },
      },
    };
  }

  function trailingFiat(job: CheckJob): { trailing?: string } {
    const fiat = summaryOf(job).fiat;
    return fiat === null ? {} : { trailing: fiat };
  }

  function summaryOf(job: CheckJob): ChecksSummary {
    const price = priceOf(job.asset.token);
    const known = persona.contacts.some(
      (c) => c.address.toLowerCase() === job.draft.recipient.toLowerCase(),
    )
      ? 'book'
      : persona.sent.some((r) => r.to.toLowerCase() === job.draft.recipient.toLowerCase())
        ? 'sent'
        : 'new';
    const prepared = job.prepared;
    return {
      amount: `${formatTokenDetail(job.value, job.asset.decimals)} ${job.asset.symbol}`,
      symbol: job.asset.symbol,
      fiat: price === null ? null : formatFiat(fiatValueE18(job.value, job.asset.decimals, price)),
      recipientName:
        job.recipientName ??
        persona.contacts.find((c) => c.address.toLowerCase() === job.draft.recipient.toLowerCase())
          ?.name ??
        null,
      address: job.draft.recipient,
      from: { name: account.name, address: account.address },
      networkName: chain.name,
      fee: networkFee({
        maxFee: prepared.maxTotalFee,
        symbol: native.symbol,
        priceUsdE18: priceOf(null),
        testnet,
      }),
      technical: {
        chainId: chain.id,
        nonce: prepared.nonce,
        gasLimit: groupDigits(prepared.gasLimit.toString()),
        maxPrice: `${formatGwei(prepared.maxFeePerGas)} gwei`,
        contract: job.asset.token,
        data: prepared.unsignedTransaction,
      },
      knownAddress: known,
      plainTransfer: job.asset.token === null && job.draft.recipientIsPlainAddress,
    };
  }

  const recipientName =
    state.kind === 'ready'
      ? (state.name ??
        persona.contacts.find((c) => c.address.toLowerCase() === state.address.toLowerCase())
          ?.name ??
        null)
      : null;

  function back() {
    if (stage.step === 'amount') setStage({ step: 'recipient' });
    else if (stage.step === 'checks') {
      scanTicket.current += 1;
      setStage({ step: 'amount' });
    } else onClose();
  }

  const title =
    step === 'amount' && recipientName !== null
      ? sendCopy.titleTo(recipientName)
      : step === 'checks'
        ? sendCopy.checks.title
        : step === 'done'
          ? undefined
          : sendCopy.title;

  return (
    <Screen
      {...(title === undefined ? {} : { title })}
      {...(step === 'done' ? {} : { onBack: back })}
      leading={step === 'recipient' ? 'close' : 'back'}
      trailing={
        step === 'recipient' ? (
          <IconButton icon="scan" label={sendCopy.scan} onPress={onScan} testID="send-scan" />
        ) : undefined
      }
    >
      <ScrollView
        showsVerticalScrollIndicator={false}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        {step === 'amount' ? (
          <View style={styles.from} testID="send-from">
            <AppText variant="footnote" color="secondary">
              {sendCopy.from}
            </AppText>
            <WalletChip name={account.name} address={account.address} kind={fromKind} />
          </View>
        ) : null}
        {stage.step === 'recipient' || asset === undefined ? (
          <RecipientStep
            text={text}
            onChangeText={setText}
            state={state}
            chainName={chain.name}
            recents={recents}
            contacts={book}
            offline={offline}
            onRetryCheck={recheck}
            {...(missingToken ? { notice: copy.send.tokenNotHeld(missingSymbol, chain.name) } : {})}
            onTextPasted={(pasted) => {
              wallet.clipboard.notePaste(pasted);
            }}
            onPaste={() => {
              void wallet.platform.readText().then((pasted) => {
                wallet.clipboard.notePaste(pasted);
                setText(pasted);
              });
            }}
            onContinue={() => {
              void continueFromRecipient();
            }}
            onEditContact={(address) => {
              contacts.open(address, 'edit');
            }}
          />
        ) : stage.step === 'amount' ? (
          <AmountStep
            walletName={account.name}
            assets={assets}
            asset={asset}
            onAsset={(row: HomeRow) => {
              setAssetKey(row.key);
              setAmountText('');
            }}
            nativeBalance={nativeBalance}
            text={amountText}
            onChangeText={(next) => {
              setProblem(null);
              setAmountText(next);
            }}
            fee={fee}
            onRetryFee={() => {
              setFeeAttempt((n) => n + 1);
            }}
            chainName={chain.name}
            nativeSymbol={native.symbol}
            priceUsdE18={priceOf(asset.token)}
            nativePriceUsdE18={priceOf(null)}
            testnet={testnet}
            offline={offline}
            reviewing={reviewing}
            problem={problem}
            feeNoteSeen={persona.feeNoteSeen}
            onFeeNoteSeen={() => {
              wallet.persona.set((data) => ({ ...data, feeNoteSeen: true }));
            }}
            onReview={(value) => {
              void review(value);
            }}
          />
        ) : stage.step === 'checks' ? (
          <ChecksStep
            view={
              stage.job.blockedReason !== null
                ? { kind: 'blocked', reason: sendCopy.amount.blocked(stage.job.blockedReason) }
                : stage.job.checks === null
                  ? { kind: 'scanning' }
                  : {
                      kind: 'result',
                      outcome: checkOutcome(stage.job.checks, stage.job.prepared.cautions),
                    }
            }
            sources={sourceCount(checkDeps)}
            summary={summaryOf(stage.job)}
            cautions={stage.job.prepared.cautions}
            signing={stage.job.signing}
            error={stage.job.signError}
            attempt={scanAttempt}
            onSign={() => {
              void sign(stage.job);
            }}
            onTimeout={() => {
              scanTicket.current += 1;
              setStage({
                step: 'checks',
                job: { ...stage.job, checks: { verdict: null, riskVerdicts: [] } },
              });
            }}
            onKeepWaiting={() => {
              setScanAttempt((n) => n + 1);
            }}
            onCancel={back}
          />
        ) : (
          <SuccessStep
            view={stage.view}
            amount={`${formatTokenDetail(stage.job.value, stage.job.asset.decimals)} ${stage.job.asset.symbol}`}
            to={stage.job.recipientName ?? shortAddress(stage.job.draft.recipient)}
            fiat={summaryOf(stage.job).fiat}
            from={account.name}
            networkName={chain.name}
            chainId={chain.id}
            fee={summaryOf(stage.job).fee}
            onDone={() => {
              finish(stage.job, () => undefined);
            }}
            onRetry={() => {
              setStage({ step: 'checks', job: stage.job });
            }}
            {...explorer(stage.job)}
            {...saveContact(stage.job.draft.recipient)}
            confirmation={
              confirmation === null
                ? null
                : {
                    kind: confirmation.kind,
                    blockNumber: confirmation.blockNumber,
                    tookSeconds: confirmation.tookSeconds,
                    feeExact: `${formatFeeCeiling(confirmation.feePaid, 18)} ${native.symbol}`,
                  }
            }
            phase={broadcastPhase}
            onKeepWaiting={() => {
              setBroadcastAttempt((n) => n + 1);
            }}
            onCheckLater={() => {
              finish(stage.job, () => onActivity?.());
            }}
          />
        )}
      </ScrollView>
      {contacts.dialogs}
      {contacts.toast === null ? null : (
        <Toast
          visible
          kind="success"
          caption={contacts.toast.caption}
          message={contacts.toast.message}
          onDismiss={contacts.clearToast}
        />
      )}
      {stage.step === 'done' && contacts.toast === null ? (
        <Toast
          visible={toastOpen && stage.view.kind === 'sent'}
          caption={sendCopy.sentTo(
            stage.job.recipientName ?? shortAddress(stage.job.draft.recipient),
          )}
          message={`${formatTokenDetail(stage.job.value, stage.job.asset.decimals)} ${stage.job.asset.symbol}`}
          {...trailingFiat(stage.job)}
          logo={
            <TokenAvatar
              symbol={stage.job.asset.symbol}
              size="toast"
              {...avatarLogos(
                stage.job.asset.chainId,
                stage.job.asset.token,
                stage.job.asset.symbol,
              )}
            />
          }
          onDismiss={() => {
            setToastOpen(false);
          }}
        />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  from: { alignItems: 'center', flexDirection: 'row', gap: theme.space['2'] },
  content: {
    paddingHorizontal: theme.space['screen-gutter'],
    paddingBottom: theme.space['6'],
    gap: theme.space['4'],
  },
});
