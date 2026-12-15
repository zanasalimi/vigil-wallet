import { useLocalSearchParams } from 'expo-router';

import { GuardianWordsGate } from '../src/guardian/GuardianWordsGate';
import { GuardianWordsScreen } from '../src/guardian/GuardianWordsScreen';
import { useNav } from '../src/nav/useNav';
import { withParams } from '../src/nav/routes';

type Step = 'gate' | 'show' | 'check';

// A link can name any value, so anything but the two window modes opens the gate, which only explains.
function stepFrom(value: string | string[] | undefined): Step {
  return value === 'show' || value === 'check' ? value : 'gate';
}

export default function GuardianWordsRoute() {
  const nav = useNav();
  const { mode } = useLocalSearchParams<{ mode?: string }>();
  const step = stepFrom(mode);
  if (step === 'gate') {
    return (
      <GuardianWordsGate
        onBackUp={() => {
          nav.replace(withParams('/guardian-words', { mode: 'show' }));
        }}
        onCancel={() => {
          nav.back();
        }}
      />
    );
  }
  return (
    <GuardianWordsScreen
      mode={step}
      onDone={() => {
        nav.back();
      }}
      onBack={() => {
        nav.back();
      }}
    />
  );
}
