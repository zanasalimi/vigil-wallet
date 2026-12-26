import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '../components/AppText';
import { BiometricPlate, type BiometricPlatePhase } from '../components/BiometricPlate';
import { Button, ButtonRow } from '../components/Button';
import { haptic } from '../components/haptics';
import { Sheet } from '../components/Sheet';
import { lockCopy, type BiometricKind } from '../copy/lock';
import { theme } from '../theme';

export interface BiometricsAgainSheetProps {
  visible: boolean;
  kind: BiometricKind;
  /** Asks the phone for the sensor; true when it is on again. */
  onTurnOn: () => Promise<boolean>;
  /** The sheet has been answered and has closed: carry on to the wallet. */
  onDone: () => void;
}

// The scan sweeps twice at 620 ms before the plate can turn green, as in the design.
const scanMs = 1240;
// The sheet stays on "Turned on" for a moment so the change can be seen.
const turnedOnMs = 700;
// The sheet closes before the page behind it moves on.
const closeMs = 260;

/**
 * Offered after a password unlock that followed a change to the phone's biometrics. The password
 * already worked, so every way out of this sheet opens the wallet; a refused sensor changes nothing.
 */
export function BiometricsAgainSheet({
  visible,
  kind,
  onTurnOn,
  onDone,
}: BiometricsAgainSheetProps) {
  const [phase, setPhase] = useState<BiometricPlatePhase>('idle');
  const [open, setOpen] = useState(visible);
  const pending = useRef(false);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const copy = lockCopy.again;

  useEffect(() => {
    setOpen(visible);
    return () => {
      timers.current.forEach(clearTimeout);
    };
  }, [visible]);

  function later(run: () => void, ms: number) {
    timers.current.push(setTimeout(run, ms));
  }

  function finish() {
    setOpen(false);
    later(onDone, closeMs);
  }

  function turnOn() {
    if (pending.current) return;
    pending.current = true;
    haptic('primary-press');
    setPhase('scanning');
    const floor = new Promise<void>((resolve) => {
      later(resolve, scanMs);
    });
    void Promise.all([onTurnOn().catch(() => false), floor]).then(([enrolled]) => {
      if (!enrolled) {
        setPhase('idle');
        finish();
        return;
      }
      setPhase('on');
      haptic('success');
      later(finish, turnedOnMs);
    });
  }

  return (
    <Sheet
      visible={open}
      bare
      mustDecide
      title={copy.title(kind)}
      onDismiss={() => undefined}
      testID="biometrics-again"
    >
      <View style={styles.body}>
        <BiometricPlate
          size="sheet"
          sensor={kind === 'face-id' || kind === 'face' ? 'face' : 'finger'}
          phase={phase}
          testID="again-plate"
        />
        <AppText variant="sheet-title" accessibilityRole="header" style={styles.center}>
          {copy.title(kind)}
        </AppText>
        <AppText variant="message" color="secondary" style={styles.center}>
          {copy.body(kind)}
        </AppText>
        <AppText variant="message" style={styles.center} testID="again-warning">
          {copy.warning(kind)}
        </AppText>
      </View>
      <View style={styles.actions}>
        <ButtonRow>
          <Button
            label={copy.notNow}
            width="fill"
            testID="again-not-now"
            onPress={() => {
              if (!pending.current) finish();
            }}
          />
          <Button
            label={phase === 'on' ? copy.turnedOn : copy.turnOn}
            variant="secondary"
            width="fill"
            testID="again-turn-on"
            onPress={turnOn}
          />
        </ButtonRow>
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: {
    alignItems: 'center',
    gap: theme.space['2'],
    paddingBottom: theme.space['1'],
    paddingHorizontal: theme.space['1'],
    paddingTop: theme.space['1.5'],
  },
  center: { textAlign: 'center' },
  actions: { marginTop: theme.space['4'] },
});
