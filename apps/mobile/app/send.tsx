import { useLocalSearchParams, useRouter } from 'expo-router';

import { AccountGate } from '../src/screens/AccountGate';
import { SendScreen } from '../src/screens/send/SendScreen';
import type { SendPrefill } from '../src/send/scan';

export default function SendRoute() {
  const router = useRouter();
  const params = useLocalSearchParams<{ recipient?: string; amount?: string; token?: string }>();
  const prefill: SendPrefill = {
    ...(params.recipient === undefined ? {} : { recipient: params.recipient }),
    ...(params.amount === undefined ? {} : { amountText: params.amount }),
    ...(params.token === undefined ? {} : { token: params.token }),
  };
  return (
    <AccountGate>
      {(account) => (
        <SendScreen
          account={account}
          prefill={prefill}
          onScan={() => {
            router.push('/scan');
          }}
          onClose={() => {
            router.back();
          }}
          onActivity={() => {
            router.dismissAll();
            router.push('/history');
          }}
          onSent={() => {
            router.dismissAll();
          }}
        />
      )}
    </AccountGate>
  );
}
