import { GuardPill, type GuardPillTone } from '../components/GuardPill';
import { protectionCopy } from '../copy/protection';
import type { ProtectionLevel } from './status';

const tones: Readonly<Record<ProtectionLevel, GuardPillTone>> = {
  checking: 'neutral',
  protected: 'safe',
  limited: 'warning',
  offline: 'asleep',
};

export interface ProtectionPillProps {
  level: ProtectionLevel;
  /** Opens Settings > Protection. */
  onPress?: () => void;
  testID?: string;
}

/** The pill reads the level only; it says "Protected" for nothing but `protected`. */
export function ProtectionPill({
  level,
  onPress,
  testID = 'protection-pill',
}: ProtectionPillProps) {
  return (
    <GuardPill
      tone={tones[level]}
      label={protectionCopy.pill[level]}
      {...(onPress === undefined ? {} : { onPress })}
      testID={testID}
    />
  );
}
