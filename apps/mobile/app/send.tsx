import { useLocalSearchParams } from 'expo-router';

import { ModalSheet } from '../src/components/ModalSheet';
import { sendCopy } from '../src/copy/send';
import { useNav } from '../src/nav/useNav';
import { AccountGate } from '../src/screens/AccountGate';
import { SendScreen } from '../src/screens/send/SendScreen';
import type { SendPrefill } from '../src/send/scan';
import { useAccounts } from '../src/wallet/context';
import { useHomeSelection } from '../src/wallet/useHomeSelection';
import { withParams } from '../src/nav/routes';
import { WalletChoiceGate } from '../src/wallet/WalletChoiceGate';

export default function SendRoute() {
  const nav = useNav();
  const params = useLocalSearchParams<{ recipient?: string; amount?: string; token?: string }>();
  const prefill: SendPrefill = {
    ...(params.recipient === undefined ? {} : { recipient: params.recipient }),
    ...(params.amount === undefined ? {} : { amountText: params.amount }),
    ...(params.token === undefined
      ? {}
      : { token: params.token === 'native' ? null : params.token }),
  };
  const accountsState = useAccounts();
  const accounts = accountsState.status === 'ready' ? accountsState.accounts : [];
  const selection = useHomeSelection();
  // A payment link or scanned code names who to pay, not who pays: when the wallet on Home only watches,
  // the person picks the paying wallet here, for this payment only.
  const fromLink = params.recipient !== undefined;
  const pickedCanSign = selection?.lastWallet.canSign ?? true;
  return (
    <ModalSheet
      onClosed={() => {
        nav.close('send');
      }}
    >
      {(dismiss) => (
        <AccountGate
          as="signing"
          frame={{ title: sendCopy.title, leading: 'close', onBack: dismiss }}
        >
          {(account) => (
            <WalletChoiceGate
              variant="send"
              needed={fromLink && !pickedCanSign}
              onCancel={dismiss}
              onOpenWallet={(id) => {
                nav.open(withParams('/wallet', { id: String(id) }));
              }}
            >
              {(chosen) => (
                <SendScreen
                  account={accounts.find((entry) => entry.walletId === chosen) ?? account}
                  prefill={prefill}
                  onScan={() => {
                    nav.open('/scan');
                  }}
                  onClose={dismiss}
                  onReceive={() => {
                    nav.open('/receive');
                  }}
                  onActivity={() => {
                    nav.resetTo(['/', '/history']);
                  }}
                  onSent={() => {
                    nav.finish('send', 'sent');
                  }}
                />
              )}
            </WalletChoiceGate>
          )}
        </AccountGate>
      )}
    </ModalSheet>
  );
}
