import { Button } from '../components/Button';
import { GuardianMark } from '../components/GuardianMark';
import { eraseCopy } from '../copy/backup';
import { useEyesSize, useOnboardingMetrics } from '../onboarding/metrics';
import { StepLayout } from '../onboarding/StepLayout';

export interface ErasedPageProps {
  onContinue: () => void;
}

/** Said once after Vigil was erased from this phone, before setup starts again. */
export function ErasedPage({ onContinue }: ErasedPageProps) {
  const metrics = useOnboardingMetrics();
  const eyes = useEyesSize();
  const copy = eraseCopy.done;
  return (
    <StepLayout
      align="center"
      anchor="top"
      testID="wallet-erased"
      mark={<GuardianMark size={eyes} mood="sleep" decorative />}
      markTop={metrics.eyesTop}
      markGap={metrics.eyesBottom}
      title={copy.title}
      body={copy.body}
      actions={<Button label={copy.action} testID="erased-continue" onPress={onContinue} />}
    />
  );
}
