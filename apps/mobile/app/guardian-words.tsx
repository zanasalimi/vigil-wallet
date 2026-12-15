import { useLocalSearchParams, useRouter } from 'expo-router';

import { GuardianWordsGate } from '../src/guardian/GuardianWordsGate';
import { GuardianWordsScreen } from '../src/guardian/GuardianWordsScreen';

type Step = 'gate' | 'show' | 'check';

// A link can name any value, so anything but the two window modes opens the gate, which only explains.
function stepFrom(value: string | string[] | undefined): Step {
  return value === 'show' || value === 'check' ? value : 'gate';
}

export default function GuardianWordsRoute() {
  const router = useRouter();
  const { mode } = useLocalSearchParams<{ mode?: string }>();
  const step = stepFrom(mode);
  if (step === 'gate') {
    return (
      <GuardianWordsGate
        onBackUp={() => {
          router.replace({ pathname: '/guardian-words', params: { mode: 'show' } });
        }}
        onCancel={() => {
          router.back();
        }}
      />
    );
  }
  return (
    <GuardianWordsScreen
      mode={step}
      onDone={() => {
        router.back();
      }}
      onBack={() => {
        router.back();
      }}
    />
  );
}
