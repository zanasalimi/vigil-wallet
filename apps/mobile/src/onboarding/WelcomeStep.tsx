import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '../components/AppText';
import { Button } from '../components/Button';
import { GuardianMark } from '../components/GuardianMark';
import { haptic } from '../components/haptics';
import { Icon } from '../components/Icon';
import { onboardingCopy } from '../copy/onboarding';
import { useLayout } from '../layout/useLayout';
import { theme } from '../theme';
import { StepLayout } from './StepLayout';

// How long the welcome guardian smiles after a tap before it goes back to watching.
export const smileMs = 1400;

/** The guardian on the welcome step: tap it and it smiles. */
function WelcomeMark() {
  const { compactHeight } = useLayout();
  const [smiling, setSmiling] = useState(false);
  useEffect(() => {
    if (!smiling) return undefined;
    const timer = setTimeout(() => {
      setSmiling(false);
    }, smileMs);
    return () => {
      clearTimeout(timer);
    };
  }, [smiling]);
  return (
    <GuardianMark
      size={compactHeight ? 'xl' : 'hero'}
      mood={smiling ? 'happy' : 'idle'}
      testID="welcome-guardian"
      pressHint={onboardingCopy.guardianTapHint}
      onPress={() => {
        haptic('selection');
        setSmiling(true);
      }}
    />
  );
}

export interface WelcomeStepProps {
  offline: boolean;
  onCreate: () => void;
  onImport: () => void;
}

/** The first screen: two ways in, nothing else. Back on Android leaves the app. */
export function WelcomeStep({ offline, onCreate, onImport }: WelcomeStepProps) {
  const text = onboardingCopy;
  return (
    <StepLayout
      testID="step-welcome"
      headline
      mark={<WelcomeMark />}
      title={text.welcomeTitle}
      body={text.welcomeBody}
      actions={
        <>
          <Button label={text.create} testID="create" onPress={onCreate} />
          <Button
            label={text.haveWallet}
            variant="secondary"
            testID="have-wallet"
            onPress={onImport}
          />
          <View style={styles.footnote}>
            <Icon
              name={offline ? 'wifiOff' : 'lock'}
              size={theme.space['3.5']}
              color={theme.color.text.tertiary}
            />
            <AppText variant="footnote" color="tertiary" testID="welcome-footnote">
              {offline ? text.welcomeOffline : text.welcomeFootnote}
            </AppText>
          </View>
        </>
      }
    />
  );
}

const styles = StyleSheet.create({
  footnote: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: theme.space['1.5'],
    justifyContent: 'center',
    paddingTop: theme.space['1.5'],
  },
});
