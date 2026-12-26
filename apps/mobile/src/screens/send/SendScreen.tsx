import { useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, ScrollView, StyleSheet, View } from 'react-native';
import { formatGwei, type Hex } from 'viem';

import { AssetSheet } from '../../components/AssetSheet';
import { IconButton } from '../../components/IconButton';
import { Toast } from '../../components/Toast';
import { TokenAvatar } from '../../components/TokenAvatar';
import { avatarLogos } from '../../tokens/logos';
import { useSlowOp } from '../../components/useSlowOp';
import { sendCopy } from '../../copy/send';
import { defaultAsset, sendRows, sendSections, startNetwork } from '../../send/assetOptions';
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
import { chainById, nativeInfo, type SupportedChain } from '../../chains/chains';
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
import { parseRecipient, sameAddress } from '../../address/address';
import { coreRiskSubjects } from '../../signing/riskSubjects';
import { useStore } from '../../store/store';
import { theme } from '../../theme';
import { useActiveChain, useEnabledChains, useWallet } from '../../wallet/context';
import type { WalletAccount } from '../../wallet/services';
import { useWallets } from '../../wallet/useWallets';
import { ownNameFor, ownWalletsOf } from '../../send/ownWallets';
import { useVaultEntries } from '../../wallet/useHomeSelection';
import { Screen } from '../Screen';
import { SecureScreen } from '../../shell/SecureScreen';
import { AmountStep } from './AmountStep';
import { ChecksStep, type ChecksSummary } from './ChecksStep';
import { SuccessStep, type SentConfirmation, type SuccessView } from './SuccessStep';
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
  /** Opens Receive from the asset drawer when there is nothing to send. */
  onReceive?: () => void;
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
  switch (reason.kind) {
    case 'unreachable':
      return copy.send.broadcastUnreachable;
    case 'sources-disagree':
      return copy.network.sourcesDisagreeBlocked;
    case 'would-fail':
      return sendCopy.amount.wouldFail(reason.reason);
  }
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
  onReceive,
  onActivity,
  onSent,
}: SendScreenProps) {
  const wallet = useWallet();
  const activeChain = useActiveChain();
  const enabled = useEnabledChains();
  // The network of this payment. Picking an asset on another network moves the payment, not the
  // wallet's active network, which belongs to Home.
  const [sendChainId, setSendChainId] = useState<number | null>(null);
  // A vault's network is used even when it is not one the wallet lists: the vault is only there.
  const chain =
    sendChainId === null
      ? activeChain
      : (enabled.find((entry) => entry.id === sendChainId) ?? chainById(sendChainId));
  const offline = useStore(wallet.connectivity, (value) => value.offline);
  const persona: PersonaData = useStore(wallet.persona, (value) => value);
  const prices = useStore(wallet.prices, (value) => value);
  const { model, status: balancesStatus, refresh } = useHomeData(account.address);
  // A request with an amount opens on the amount; starting there keeps the title from changing.
  const [stage, setStage] = useState<Stage>(() => ({
    step:
      prefill?.recipient !== undefined && prefill.amountText !== undefined ? 'amount' : 'recipient',
  }));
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
  // The last text that came in by paste and was handed to the clipboard guard.
  const pastedText = useRef<string | null>(null);
  // The last text chosen from Recent or the book. It never came through the clipboard, so Continue
  // must not read it: Android announces every read to the person.
  const pickedText = useRef<string | null>(null);
  const [amountText, setAmountText] = useState(prefill?.amountText ?? '');
  const [assetKey, setAssetKey] = useState<string | null>(null);
  const [tokenDismissed, setTokenDismissed] = useState(false);
  const [choosing, setChoosing] = useState(false);
  // Bumped whenever the asset or network changes, so a review that started for the old one is dropped.
  const reviewTicket = useRef(0);
  // Set once the asset was changed on the amount step: the recipient is then checked again for it.
  const switched = useRef(false);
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
    setAssetKey(null);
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
  // A request with an amount or a named asset means exactly that; only an open one gets a choice.
  const asked = prefill?.amountText !== undefined || prefill?.token !== undefined;
  const asset = missingToken
    ? undefined
    : (assets.find((row) => row.key === assetKey) ??
      heldWanted ??
      (asked ? assets.find((row) => row.token === null) : defaultAsset(assets)));
  // Once there is something to lose, the asset stays put: a price or balance read that lands later
  // must not turn a typed amount into another coin.
  const settledKey =
    asset !== undefined && (asset.balance > 0n || amountText !== '') ? asset.key : null;
  useEffect(() => {
    if (step === 'amount' && assetKey === null && settledKey !== null) setAssetKey(settledKey);
  }, [step, assetKey, settledKey]);
  const missingSymbol =
    prefill?.token === undefined || prefill.token === null
      ? ''
      : (findListedToken(chain.id, prefill.token)?.symbol ?? '');
  const { state: walletsState } = useWallets();
  const vaultEntries = useVaultEntries();
  const ownWallets = ownWalletsOf(walletsState, account, vaultEntries);
  const fromKind =
    walletsState.status === 'ready'
      ? (walletsState.wallets.find((entry) => entry.id === account.walletId)?.kind ?? 'derived')
      : 'derived';
  const {
    state,
    recheck,
    current: recipientCurrent,
  } = useRecipient(text, ownWallets, asset?.token, chain);
  const contacts = useContactEditor(ownWallets);
  // Sending to one of this persona's vaults happens on the vault's network and no other: the same
  // address elsewhere is not the vault.
  const vaultChainId =
    state.kind === 'ready' && state.status.kind === 'own' && state.status.role === 'vault'
      ? (ownWallets.find(
          (entry) => entry.role === 'vault' && sameAddress(entry.address, state.address),
        )?.chainId ?? null)
      : null;
  useEffect(() => {
    if (vaultChainId === null || vaultChainId === chain.id) return;
    reviewTicket.current += 1;
    scanTicket.current += 1;
    setReviewing(false);
    setSendChainId(vaultChainId);
    setAssetKey(null);
    setAmountText('');
    setProblem(null);
  }, [vaultChainId, chain.id]);
  const sheetChains = useMemo(
    () => (vaultChainId === null ? enabled : [chainById(vaultChainId)]),
    [enabled, vaultChainId],
  );
  const sheetRows = useMemo(
    () =>
      sendRows(
        vaultChainId === null
          ? model.rows
          : model.rows.filter((row) => row.chainId === vaultChainId),
        sheetChains,
      ),
    [model.rows, sheetChains, vaultChainId],
  );
  const sheetNetworks = useMemo(
    () => sheetChains.map((entry) => ({ id: entry.id, name: entry.name })),
    [sheetChains],
  );
  // Only an answer that was worked out for this asset on this network counts.
  const recipientSettled = state.kind === 'ready' && recipientCurrent;
  // A changed asset can turn a clear recipient into one that needs a look: that goes back to the
  // recipient step, where it is shown and, if needed, acknowledged again.
  useEffect(() => {
    if (stage.step !== 'amount' || !switched.current) return;
    if (state.kind !== 'ready' || !recipientCurrent) return;
    switched.current = false;
    if (!state.canContinue || state.acknowledgement) setStage({ step: 'recipient' });
  }, [stage.step, state, recipientCurrent]);
  const fee = useFeeEstimate(chain, asset?.token === null, feeAttempt);
  const native = nativeInfo(chain);
  const nativeBalance = persona.balances[balanceKey(chain.id, account.address)]?.native ?? 0n;
  const testnet = chain.mode === 'testnet';
  const priceOf = (token: string | null, on: SupportedChain = chain): bigint | null =>
    on.mode === 'testnet' || prices === null
      ? null
      : (priceFor(prices, on.id, token)?.usdE18 ?? null);
  const recents = recentRecipients(persona.sent, persona.contacts, account.address);
  const counts = sendCounts(persona.sent, account.address);
  const book = persona.contacts.map((contact) => ({
    ...contact,
    sends: counts.get(contact.address.toLowerCase()) ?? 0,
  }));

  /**
   * The name shown on these screens. The signer is given only the resolved name it checked, so
   * what the native sheet shows does not change.
   */
  const shownName = (resolved: string | null, address: string, chainId: number): string | null =>
    resolved ??
    persona.contacts.find((entry) => sameAddress(entry.address, address))?.name ??
    ownNameFor(ownWallets, address, chainId);
  const shownTo = (job: CheckJob): string =>
    shownName(job.recipientName, job.draft.recipient, job.draft.chain.id) ??
    shortAddress(job.draft.recipient);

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
    // A paste that already went through the guard is not read again: Android announces every read
    // of the clipboard, and a second notice at Continue would alarm for nothing.
    const current = text.trim().toLowerCase();
    const alreadyChecked = pastedText.current === current || pickedText.current === current;
    const clipboard = alreadyChecked
      ? ''
      : await wallet.platform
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

  function chooseAsset(row: HomeRow) {
    if (row.key === asset?.key) {
      setChoosing(false);
      return;
    }
    // Anything started for the old asset is worthless now: a review in flight, a scan, an amount.
    reviewTicket.current += 1;
    scanTicket.current += 1;
    switched.current = true;
    setReviewing(false);
    setSendChainId(row.chainId);
    setAssetKey(row.key);
    setTokenDismissed(true);
    setAmountText('');
    setProblem(null);
    setChoosing(false);
  }

  const scan = (job: CheckJob) => {
    scanTicket.current += 1;
    const ticket = scanTicket.current;
    const checkedAtMs = wallet.nowMs();
    void checkSend(checkDeps, {
      chainId: job.draft.chain.id,
      from: job.draft.from,
      unsignedTransaction: job.prepared.unsignedTransaction,
      headBlock: job.prepared.headBlock ?? null,
    }).then((checks) => {
      if (ticket !== scanTicket.current) return;
      setStage((now) =>
        now.step === 'checks'
          ? { step: 'checks', job: { ...now.job, checks: { ...checks, checkedAtMs } } }
          : now,
      );
    });
  };

  async function review(value: bigint) {
    if (state.kind !== 'ready' || !recipientSettled || asset === undefined) return;
    reviewTicket.current += 1;
    const ticket = reviewTicket.current;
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
    // The asset or network changed, or the person left, while this was being prepared.
    if (ticket !== reviewTicket.current) return;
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
      to: shownTo(job),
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

  function confirmationOf(job: CheckJob): SentConfirmation | null {
    if (confirmation === null) return null;
    const jobChain = job.draft.chain;
    const price = priceOf(null, jobChain);
    return {
      kind: confirmation.kind,
      blockNumber: confirmation.blockNumber,
      tookSeconds: confirmation.tookSeconds,
      feeExact: `${formatFeeCeiling(confirmation.feePaid, 18)} ${nativeInfo(jobChain).symbol}`,
      ...(price === null
        ? {}
        : { feeFiat: formatFiat(fiatValueE18(confirmation.feePaid, 18, price)) }),
    };
  }

  function summaryOf(job: CheckJob): ChecksSummary {
    // Everything shown comes from the draft that was prepared, not from what is picked now.
    const jobChain = job.draft.chain;
    const jobNative = nativeInfo(jobChain);
    const price = priceOf(job.asset.token, jobChain);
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
      recipientName: shownName(job.recipientName, job.draft.recipient, jobChain.id),
      address: job.draft.recipient,
      from: { name: account.name, address: account.address },
      networkName: jobChain.name,
      fee: networkFee({
        maxFee: prepared.maxTotalFee,
        symbol: jobNative.symbol,
        priceUsdE18: priceOf(null, jobChain),
        testnet: jobChain.mode === 'testnet',
      }),
      technical: {
        chainId: jobChain.id,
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

  function back() {
    reviewTicket.current += 1;
    if (stage.step === 'amount') setStage({ step: 'recipient' });
    else if (stage.step === 'checks') {
      scanTicket.current += 1;
      setStage({ step: 'amount' });
    } else onClose();
  }

  // The sheet around this screen closes it on Back, which would throw away the amount and the
  // recipient. From the second step on, Back goes one step back instead. This registers after the
  // sheet's own handler, so it runs first; on the first step it stays out and the sheet closes.
  const stepBack = useRef(back);
  stepBack.current = back;
  const signingNow = stage.step === 'checks' && stage.job.signing;
  useEffect(() => {
    if (step !== 'amount' && step !== 'checks') return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      // The drawer is an overlay of its own and closes first.
      if (choosing) return false;
      if (!signingNow) stepBack.current();
      return true;
    });
    return () => {
      subscription.remove();
    };
  }, [step, choosing, signingNow]);

  /** Who the amount step pays, known from the text alone while the address is still checked. */
  function payee(): string | null {
    if (state.kind === 'ready') {
      return shownName(state.name, state.address, chain.id) ?? shortAddress(state.address);
    }
    const parsed = parseRecipient(text);
    if (parsed.kind === 'name') return parsed.name;
    if (parsed.kind !== 'address') return null;
    return shownName(null, parsed.address, chain.id) ?? shortAddress(parsed.address);
  }
  const paying = step === 'amount' && asset !== undefined ? payee() : null;

  const title =
    paying !== null
      ? sendCopy.titleTo(paying)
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
        {step === 'amount' && walletsState.status === 'ready' && walletsState.wallets.length > 1 ? (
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
            onTextPicked={(picked) => {
              pickedText.current = picked.trim().toLowerCase();
              setText(picked);
            }}
            state={state}
            chainName={chain.name}
            recents={recents}
            contacts={book}
            offline={offline}
            onRetryCheck={recheck}
            {...(missingToken ? { notice: copy.send.tokenNotHeld(missingSymbol, chain.name) } : {})}
            onTextPasted={(pasted) => {
              pastedText.current = pasted.trim().toLowerCase();
              wallet.clipboard.notePaste(pasted);
            }}
            onPaste={() => {
              void wallet.platform.readText().then((pasted) => {
                pastedText.current = pasted.trim().toLowerCase();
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
            asset={asset}
            onChooseAsset={() => {
              setChoosing(true);
            }}
            choosing={choosing}
            recipientChecked={recipientSettled}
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
          <>
            <SecureScreen />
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
          </>
        ) : (
          <SuccessStep
            view={stage.view}
            amount={`${formatTokenDetail(stage.job.value, stage.job.asset.decimals)} ${stage.job.asset.symbol}`}
            to={shownTo(stage.job)}
            fiat={summaryOf(stage.job).fiat}
            from={account.name}
            networkName={stage.job.draft.chain.name}
            chainId={stage.job.draft.chain.id}
            fee={summaryOf(stage.job).fee}
            onDone={() => {
              finish(stage.job, () => undefined);
            }}
            onRetry={() => {
              setStage({ step: 'checks', job: stage.job });
            }}
            {...explorer(stage.job)}
            {...saveContact(stage.job.draft.recipient)}
            confirmation={confirmationOf(stage.job)}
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
      <AssetSheet
        visible={choosing}
        mode="send"
        rows={sheetRows}
        sections={sendSections}
        networks={sheetNetworks}
        selectedId={asset?.key ?? null}
        initialNetworkId={startNetwork(sheetRows, chain.id)}
        status={balancesStatus === 'loading' ? 'loading' : 'ready'}
        offline={offline}
        onSelect={(id) => {
          const row = model.rows.find((entry) => entry.key === id);
          if (row !== undefined && row.balance > 0n) chooseAsset(row);
        }}
        onDismiss={() => {
          setChoosing(false);
        }}
        onRetry={() => {
          void refresh();
        }}
        {...(onReceive === undefined ? {} : { onReceive })}
      />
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
          caption={sendCopy.sentTo(shownTo(stage.job))}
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
  from: {
    alignItems: 'center',
    alignSelf: 'center',
    flexDirection: 'row',
    gap: theme.space['2'],
  },
  content: {
    paddingHorizontal: theme.space['screen-gutter'],
    paddingBottom: theme.space['6'],
    gap: theme.space['4'],
  },
});
