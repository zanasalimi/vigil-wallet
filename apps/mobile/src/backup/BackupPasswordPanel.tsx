import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { VigilSecretField, type BackupScore, type SecretOutcome } from '../../modules/signer';
import { StrengthBars } from '../components/StrengthBars';
import { theme } from '../theme';

export interface BackupPasswordPanelProps {
  /** Raised by the page's own button; the native field then submits what is typed. */
  submitSignal: number;
  /** The save is running or finished: the meter keeps what it showed while the field empties. */
  frozen: boolean;
  /** The strength of what is typed, 0 to 4; the page wakes its button from the design's "Strong". */
  onScore: (score: BackupScore) => void;
  /** The native side took the password and kept it for the save. */
  onAccepted: () => void;
  /** The core refused the password, or the field could not read it. The field words it itself. */
  onRefused: () => void;
}

/**
 * The backup file's password, typed once in the native field with the eye to check it, and the
 * four-bar meter under it. JavaScript learns only the score and the outcome; the characters and
 * the rule stay native. The page's own button raises `submitSignal`.
 */
export function BackupPasswordPanel({
  submitSignal,
  frozen,
  onScore,
  onAccepted,
  onRefused,
}: BackupPasswordPanelProps) {
  const [score, setScore] = useState<BackupScore>(0);

  // The field empties on submit; when the save ends and the person tries again it is empty, so
  // the meter starts over rather than showing the strength of what was typed before.
  const wasFrozen = useRef(frozen);
  useEffect(() => {
    if (wasFrozen.current && !frozen) {
      setScore(0);
      onScore(0);
    }
    wasFrozen.current = frozen;
  }, [frozen]);

  function onState(state: { score?: BackupScore }) {
    if (frozen) return;
    const next = state.score ?? 0;
    setScore(next);
    onScore(next);
  }

  function onResult(result: SecretOutcome) {
    if (result.outcome === 'done') onAccepted();
    else onRefused();
  }

  return (
    <View style={styles.wrap}>
      <VigilSecretField
        purpose="backup_file"
        submitSignal={submitSignal}
        onState={onState}
        onResult={onResult}
      />
      <StrengthBars score={score} />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: theme.space['3'] },
});
