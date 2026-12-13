import { reasonSummary } from '../../signing/reasons';
import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import type { Hex } from 'viem';

import { copy } from '../../copy/copy';
import { findListedToken } from '../../tokens/lists';
import { useHomeData } from '../../home/useHomeData';
import { nativeInfo } from '../../chains/chains';
import { balanceKey, type PersonaData } from '../../store/persona';
import { formatTokenDetail } from '../../money/amount';
import { executeSend, type ExecuteResult } from '../../send/execute';
import { prepareSend, type PrepareFailure, type SendAsset } from '../../send/prepare';
import type { SendPrefill } from '../../send/scan';
import { useFeeEstimate } from '../../send/useFeeEstimate';
import { useRecipient } from '../../send/useRecipient';
import { coreRiskSubjects } from '../../signing/riskSubjects';
import { useStore } from '../../store/store';
import { theme } from '../../theme';
import { useActiveChain, useWallet } from '../../wallet/context';
import type { WalletAccount } from '../../wallet/services';
import { Screen } from '../Screen';
import { AmountStep } from './AmountStep';
import { RecipientStep } from './RecipientStep';
import type { HomeRow } from '../../home/model';

export interface SendScreenProps {
  account: WalletAccount;
  prefill?: SendPrefill;
  onScan: () => void;
  onClose: () => void;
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
    : copy.send.wouldFail(reason.reason);
}

function resultMessage(result: Exclude<ExecuteResult, { kind: 'sent' | 'cancelled' }>): string {
  switch (result.kind) {
    case 'blocked':
      return reasonSummary(result.reasons) ?? copy.send.blocked;
    case 'locked':
      return copy.send.locked;
    case 'unavailable':
      return copy.send.signerUnavailable;
    case 'broadcast-failed':
      switch (result.reason) {
        case 'slot-used':
          return copy.send.broadcastSlotUsed;
        case 'fee-up':
          return copy.send.broadcastFeeUp;
        case 'balance':
          return copy.send.broadcastBalanceChanged;
        case 'unreachable':
          return copy.send.broadcastUnreachable;
      }
  }
}

export function SendScreen({ account, prefill, onScan, onClose, onSent }: SendScreenProps) {
  const wallet = useWallet();
  const chain = useActiveChain();
  const offline = useStore(wallet.connectivity, (value) => value.offline);
  const persona: PersonaData = useStore(wallet.persona, (value) => value);
  const { model } = useHomeData(account.address);
  const [step, setStep] = useState<'recipient' | 'amount'>('recipient');
  const [text, setText] = useState(prefill?.recipient ?? '');
  const [amountText, setAmountText] = useState(prefill?.amountText ?? '');
  const [assetKey, setAssetKey] = useState<string | null>(null);
  const [tokenDismissed, setTokenDismissed] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  // A scan that returns to this screen updates the fields instead of opening a second send.
  useEffect(() => {
    if (prefill?.recipient === undefined) return;
    setText(prefill.recipient);
    setAmountText(prefill.amountText ?? '');
    setTokenDismissed(false);
    setStep(prefill.amountText === undefined ? 'recipient' : 'amount');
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
  const { state, recheck } = useRecipient(text, [account.address], asset?.token);
  const fee = useFeeEstimate(chain, asset?.token === null);
  const native = nativeInfo(chain);
  const nativeBalance = persona.balances[balanceKey(chain.id, account.address)]?.native ?? 0n;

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
    setStep('amount');
  }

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
    const draft = {
      chain,
      from: account.address,
      recipient: state.address,
      asset: sendAsset,
      amount: value,
      recipientIsPlainAddress: state.plain,
      cautions: state.cautions,
    };
    const prepared = await prepareSend(wallet.access, draft);
    if (!prepared.ok) {
      setProblem(prepareMessage(prepared.reason));
      setReviewing(false);
      return;
    }
    const result = await executeSend(
      {
        access: wallet.access,
        signer: wallet.signer,
        persona: wallet.persona,
        nowMs: wallet.nowMs,
        verdict: wallet.backend.verdict,
        risk: wallet.backend.risk,
        riskSubjects: coreRiskSubjects,
      },
      {
        draft,
        prepared: prepared.prepared,
        signer: account.signer,
        recipientName: state.name,
        symbol: asset.symbol,
        decimals: asset.decimals,
      },
    );
    setReviewing(false);
    if (result.kind === 'sent') {
      onSent({
        hash: result.hash,
        amount: `${formatTokenDetail(value, asset.decimals)} ${asset.symbol}`,
        to: state.name ?? `${state.address.slice(0, 6)}\u2026${state.address.slice(-4)}`,
        address: state.address,
        named: persona.contacts.some(
          (contact) => contact.address.toLowerCase() === state.address.toLowerCase(),
        ),
      });
    } else if (result.kind !== 'cancelled') {
      setProblem(resultMessage(result));
    }
  }

  return (
    <Screen
      title={copy.send.title}
      onBack={() => {
        if (step === 'amount') setStep('recipient');
        else onClose();
      }}
    >
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {step === 'recipient' || asset === undefined ? (
          <RecipientStep
            text={text}
            onChangeText={setText}
            state={state}
            chainName={chain.name}
            {...(missingToken ? { notice: copy.send.tokenNotHeld(missingSymbol, chain.name) } : {})}
            onScan={onScan}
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
          />
        ) : (
          <AmountStep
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
            chainName={chain.name}
            nativeSymbol={native.symbol}
            offline={offline}
            reviewing={reviewing}
            problem={problem}
            onReview={(value) => {
              void review(value);
            }}
          />
        )}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: theme.space['screen-gutter'],
    paddingBottom: theme.space['6'],
    gap: theme.space['4'],
  },
});
