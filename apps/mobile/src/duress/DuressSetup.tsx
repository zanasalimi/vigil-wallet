import { useState } from 'react';

import { AppText } from '../components/AppText';
import { Button } from '../components/Button';
import { Sheet } from '../components/Sheet';
import { Toast } from '../components/Toast';
import { duressCopy } from '../copy/duress';
import { useWallet } from '../wallet/context';

export interface DuressSetupProps {
  visible: boolean;
  onClose: () => void;
}

type Step = 'explain' | 'failed' | 'biometrics' | 'biometrics-how';

/**
 * The same sheets run in both wallets. The native layer decides whether the PIN is acceptable
 * and answers with one generic failure, so nothing here can tell which wallet is open.
 */
export function DuressSetup({ visible, onClose }: DuressSetupProps) {
  const { vault, persona } = useWallet();
  const [step, setStep] = useState<Step>('explain');
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  const close = () => {
    setStep('explain');
    onClose();
  };

  const proceed = () => {
    setBusy(true);
    void vault
      .setSecondPassword()
      .then((result) => {
        if (result === 'set') {
          persona.set((data) => ({ ...data, duressSet: true }));
          setSaved(true);
          setStep('biometrics');
        } else if (result === 'failed') {
          setStep('failed');
        } else {
          close();
        }
      })
      .finally(() => {
        setBusy(false);
      });
  };

  return (
    <>
      <Sheet
        visible={visible}
        title={sheetTitle(step)}
        onDismiss={close}
        actions={actionsFor(step, busy, proceed, close, setStep)}
        testID="duress-sheet"
      >
        <AppText variant="body" color="secondary">
          {bodyFor(step)}
        </AppText>
      </Sheet>
      <Toast
        visible={saved}
        message={duressCopy.saved}
        onDismiss={() => {
          setSaved(false);
        }}
      />
    </>
  );
}

function sheetTitle(step: Step): string {
  switch (step) {
    case 'explain':
      return duressCopy.explainerTitle;
    case 'failed':
      return duressCopy.failedTitle;
    case 'biometrics':
    case 'biometrics-how':
      return duressCopy.biometricsTitle;
  }
}

function bodyFor(step: Step): string {
  switch (step) {
    case 'explain':
      return duressCopy.explainerBody;
    case 'failed':
      return duressCopy.failedBody;
    case 'biometrics':
      return duressCopy.biometricsBody;
    case 'biometrics-how':
      return duressCopy.biometricsHowBody;
  }
}

function actionsFor(
  step: Step,
  busy: boolean,
  proceed: () => void,
  close: () => void,
  go: (step: Step) => void,
) {
  switch (step) {
    case 'explain':
      return (
        <Button
          label={duressCopy.explainerContinue}
          state={busy ? 'loading' : 'default'}
          onPress={proceed}
        />
      );
    case 'failed':
      return (
        <Button
          label={duressCopy.explainerContinue}
          onPress={() => {
            go('explain');
          }}
        />
      );
    case 'biometrics':
      return (
        <>
          <Button label={duressCopy.biometricsKeep} onPress={close} />
          <Button
            label={duressCopy.biometricsHow}
            variant="secondary"
            onPress={() => {
              go('biometrics-how');
            }}
          />
        </>
      );
    case 'biometrics-how':
      return <Button label={duressCopy.biometricsKeep} onPress={close} />;
  }
}
