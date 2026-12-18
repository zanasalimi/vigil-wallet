import { useLocalSearchParams } from 'expo-router';

import { ModalSheet } from '../src/components/ModalSheet';
import { useNav } from '../src/nav/useNav';
import { AccountGate } from '../src/screens/AccountGate';
import { SendScreen } from '../src/screens/send/SendScreen';
import type { SendPrefill } from '../src/send/scan';

export default function SendRoute() {
  const nav = useNav();
  const params = useLocalSearchParams<{ recipient?: string; amount?: string; token?: string }>();
  const prefill: SendPrefill = {
    ...(params.recipient === undefined ? {} : { recipient: params.recipient }),
    ...(params.amount === undefined ? {} : { amountText: params.amount }),
    ...(params.token === undefined ? {} : { token: params.token }),
  };
  return (
    <ModalSheet
      onClosed={() => {
        nav.close('send');
      }}
    >
      {(dismiss) => (
        <AccountGate as="signing">
          {(account) => (
            <SendScreen
              account={account}
              prefill={prefill}
              onScan={() => {
                nav.open('/scan');
              }}
              onClose={dismiss}
              onActivity={() => {
                nav.resetTo(['/', '/history']);
              }}
              onSent={() => {
                nav.finish('send', 'sent');
              }}
            />
          )}
        </AccountGate>
      )}
    </ModalSheet>
  );
}
