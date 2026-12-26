import { useState, type ReactNode } from 'react';

import type { Wallet, WalletId } from '../../modules/signer';
import { AddWalletSheet } from './add/AddWalletSheet';
import { renderWatchScanner } from './add/WatchScanner';
import { ChooseWalletSheet } from './ChooseWalletSheet';
import { eligibleFor, soleEligible, type ChooseVariant } from './chooseWallet';
import { useHomeSelection } from './useHomeSelection';
import { useWalletAmounts } from './useWalletAmounts';
import { useWallets } from './useWallets';

export interface WalletChoiceGateProps {
  variant: Exclude<ChooseVariant, 'remove'>;
  /** False when the flow needs no choice, for example Send while the picked wallet can already sign. */
  needed?: boolean;
  /** Leaves the flow: the sheet was cancelled. */
  onCancel: () => void;
  /** Opens the detail of a wallet picked to make room, when the list is full. */
  onOpenWallet: (id: WalletId) => void;
  /** The flow, given the wallet to use, or null when no choice was needed. */
  children: (walletId: WalletId | null) => ReactNode;
}

/**
 * "Which wallet?" in front of a flow. With exactly one wallet that fits it is used without asking; with
 * none, an owner flow offers to add one, or to make room for one. The choice is for this flow only and
 * never changes the wallet picked on Home.
 */
export function WalletChoiceGate({
  variant,
  needed = true,
  onCancel,
  onOpenWallet,
  children,
}: WalletChoiceGateProps) {
  const { state, refresh } = useWallets();
  const selection = useHomeSelection();
  const amountOf = useWalletAmounts();
  const [chosen, setChosen] = useState<WalletId | null>(null);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState(false);

  if (!needed) return <>{children(null)}</>;
  if (chosen !== null) return <>{children(chosen)}</>;
  const wallets: readonly Wallet[] =
    state.status === 'ready' ? state.wallets : state.status === 'unreadable' ? [state.first] : [];
  if (state.status === 'loading' || state.status === 'locked') return null;
  const only = soleEligible(variant, wallets);
  if (only !== null) return <>{children(only.id)}</>;

  const limit = state.status === 'ready' ? state.limit : wallets.length;
  const keysExhausted = state.status === 'ready' && state.keysExhausted;
  const focus =
    selection?.lastSigning.id ?? eligibleFor(variant, wallets)[0]?.id ?? wallets[0]?.id ?? null;
  if (focus === null) return null;
  return (
    <>
      <ChooseWalletSheet
        visible={!adding && !removing}
        variant={variant}
        wallets={wallets}
        lastSigning={focus}
        limit={limit}
        keysExhausted={keysExhausted}
        amountOf={amountOf}
        onPick={(wallet) => {
          setChosen(wallet.id);
        }}
        onClose={onCancel}
        onAddWallet={() => {
          setAdding(true);
        }}
        onChooseRemove={() => {
          setRemoving(true);
        }}
      />
      {state.status === 'ready' ? (
        <AddWalletSheet
          visible={adding}
          renderScanner={renderWatchScanner}
          wallets={wallets}
          limit={state.limit}
          keysExhausted={state.keysExhausted}
          onClose={() => {
            setAdding(false);
          }}
          onAdded={(added) => {
            setAdding(false);
            refresh();
            // Only a wallet made from the recovery phrase can own a vault; anything else leaves the sheet as it was.
            if (eligibleFor(variant, [added]).length > 0) setChosen(added.id);
          }}
        />
      ) : null}
      <ChooseWalletSheet
        visible={removing}
        variant="remove"
        wallets={wallets}
        lastSigning={focus}
        limit={limit}
        keysExhausted={keysExhausted}
        amountOf={amountOf}
        onPick={(wallet) => {
          setRemoving(false);
          onOpenWallet(wallet.id);
        }}
        onClose={() => {
          setRemoving(false);
        }}
        onAddWallet={() => {
          setRemoving(false);
        }}
        onChooseRemove={() => {
          setRemoving(false);
        }}
      />
    </>
  );
}
