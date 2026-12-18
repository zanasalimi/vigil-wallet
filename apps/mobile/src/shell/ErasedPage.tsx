import { Button } from '../components/Button';
import { GuardianMark } from '../components/GuardianMark';
import { eraseCopy } from '../copy/backup';
import { onboardingMetrics } from '../onboarding/metrics';
import { StepLayout } from '../onboarding/StepLayout';

export interface ErasedPageProps {
  onContinue: () => void;
}

/** Said once after Vigil was erased from this phone, before setup starts again. */
export function ErasedPage({ onContinue }: ErasedPageProps) {
  const copy = eraseCopy.done;
  return (
    <StepLayout
      align="center"
      anchor="top"
      testID="wallet-erased"
      mark={<GuardianMark size="lg" mood="sleep" decorative />}
      markTop={onboardingMetrics.eyesTop}
      markGap={onboardingMetrics.eyesBottom}
      title={copy.title}
      body={copy.body}
      actions={<Button label={copy.action} testID="erased-continue" onPress={onContinue} />}
    />
  );
}
