import { useState, useSyncExternalStore } from 'react';

import type { Wallet, WalletId } from '../../../modules/signer';

import { Toast } from '../../components/Toast';
import { SecureScreen } from '../../shell/SecureScreen';
import { useStore } from '../../store/store';
import { useWallet } from '../../wallet/context';
import { eligibleFor } from '../../wallet/chooseWallet';
import { ChooseWalletSheet } from '../../wallet/ChooseWalletSheet';
import { useHomeSelection } from '../../wallet/useHomeSelection';
import { useWalletAmounts } from '../../wallet/useWalletAmounts';
import { useWallets } from '../../wallet/useWallets';
import { shortAddress } from '../format';
import type { RefusalInfo } from '../requests';
import type { DappBus } from './dappBus';
import { DappLogo } from './DappLogo';
import { ConnectSheet } from './ConnectSheet';
import { RefusalSheet } from './RefusalSheet';
import { WatchAssetSheet } from './WatchAssetSheet';

/** Shows what the WalletConnect manager is waiting on, and its toasts. Mounted once at the root. */
export function DappPromptHost({ bus, offline = false }: { bus: DappBus; offline?: boolean }) {
  const current = useSyncExternalStore(
    (listener) => bus.subscribe(listener),
    () => bus.current(),
    () => bus.current(),
  );
  const toast = useSyncExternalStore(
    (listener) => bus.subscribe(listener),
    () => bus.toast(),
    () => bus.toast(),
  );
  const island = useSyncExternalStore(
    (listener) => bus.subscribe(listener),
    () => bus.island(),
    () => bus.island(),
  );
  return (
    <>
      {current === null ? null : <Card prompt={current} offline={offline} />}
      <Toast
        visible={island !== null}
        kind="success"
        message={island?.message ?? ''}
        caption={island?.caption ?? ''}
        trailing={island?.trailing ?? ''}
        logo={island === null ? null : <DappLogo host={island.domain} size="row" />}
        onDismiss={() => {
          bus.clearIsland();
        }}
      />
      <Toast
        visible={toast !== null}
        message={toast ?? ''}
        onDismiss={() => {
          bus.clearToast();
        }}
      />
    </>
  );
}

function Card({
  prompt,
  offline,
}: {
  prompt: NonNullable<ReturnType<DappBus['current']>>;
  offline: boolean;
}) {
  switch (prompt.kind) {
    case 'checking':
      return (
        <ConnectSheet
          visible
          assessment={null}
          account=""
          onConnect={() => undefined}
          onCancel={prompt.cancel}
        />
      );
    case 'proposal':
      return <ProposalCard prompt={prompt} offline={offline} />;
    case 'refusal':
      return <RefusalCard info={prompt.info} onDismiss={prompt.answer} />;
    case 'watch':
      return (
        <WatchAssetSheet
          visible
          prompt={prompt.prompt}
          onAdd={() => {
            prompt.answer('add');
          }}
          onCancel={() => {
            prompt.answer('cancel');
          }}
        />
      );
  }
}

/** The refusal sheet with the wallet the request was for, named from the list so a lookalike name cannot be sent by the app. */
function RefusalCard({ info, onDismiss }: { info: RefusalInfo; onDismiss: () => void }) {
  const { state } = useWallets();
  const listed: readonly Wallet[] =
    state.status === 'ready' ? state.wallets : state.status === 'unreadable' ? [state.first] : [];
  const account = info.account;
  const name =
    account === undefined
      ? undefined
      : listed.find((wallet) => wallet.address.toLowerCase() === account.toLowerCase())?.name;
  const from =
    account === undefined
      ? undefined
      : name === undefined
        ? shortAddress(account)
        : `${name} · ${shortAddress(account)}`;
  return (
    <RefusalSheet
      visible
      info={info}
      onDismiss={onDismiss}
      {...(from === undefined ? {} : { from })}
    />
  );
}

type ProposalPrompt = Extract<NonNullable<ReturnType<DappBus['current']>>, { kind: 'proposal' }>;

/**
 * The connect sheet with the wallet it would use. With one wallet that can sign there is nothing to
 * ask; with more, the Account row opens the picker, starting from the wallet last used to sign. The
 * manager rechecks the choice against the signer's own list, so the screen cannot name any other.
 */
function ProposalCard({ prompt, offline }: { prompt: ProposalPrompt; offline: boolean }) {
  const { state } = useWallets();
  const selection = useHomeSelection();
  const amountOf = useWalletAmounts();
  const [chosen, setChosen] = useState<WalletId | null>(null);
  const [choosing, setChoosing] = useState(false);
  const listed: readonly Wallet[] =
    state.status === 'ready' ? state.wallets : state.status === 'unreadable' ? [state.first] : [];
  const allowed = new Set(
    prompt.assessment.signingAccounts.map((account) => account.toLowerCase()),
  );
  const eligible = eligibleFor('connect', listed).filter((wallet) =>
    allowed.has(wallet.address.toLowerCase()),
  );
  const current =
    eligible.find((wallet) => wallet.id === chosen) ??
    eligible.find((wallet) => wallet.id === selection?.lastSigning.id) ??
    eligible[0];
  const approve = () => {
    if (current === undefined) prompt.answer({ decision: 'cancel' });
    else prompt.answer({ decision: 'approve', walletId: current.id });
  };
  return (
    <>
      <SecureScreen />
      <ConnectSheet
        visible
        assessment={prompt.assessment}
        proposal={prompt.proposal}
        account={current?.address ?? ''}
        {...(current === undefined ? {} : { accountName: current.name })}
        {...(eligible.length > 1
          ? {
              onChangeAccount: () => {
                setChoosing(true);
              },
            }
          : {})}
        offline={offline}
        onConnect={approve}
        onCancel={() => {
          prompt.answer({ decision: 'cancel' });
        }}
      />
      {state.status === 'ready' && current !== undefined ? (
        <ChooseWalletSheet
          visible={choosing}
          variant="connect"
          wallets={listed}
          lastSigning={current.id}
          limit={state.limit}
          keysExhausted={state.keysExhausted}
          amountOf={amountOf}
          onPick={(wallet) => {
            setChosen(wallet.id);
            setChoosing(false);
          }}
          onClose={() => {
            setChoosing(false);
          }}
          onAddWallet={() => {
            setChoosing(false);
          }}
          onChooseRemove={() => {
            setChoosing(false);
          }}
        />
      ) : null}
    </>
  );
}

/** The prompt host with the device's own connection, so a connect sheet can say it needs one. */
export function ConnectedDappPromptHost({ bus }: { bus: DappBus }) {
  const { connectivity } = useWallet();
  const offline = useStore(connectivity, (value) => value.offline);
  return <DappPromptHost bus={bus} offline={offline} />;
}
