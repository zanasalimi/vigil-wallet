import { useEffect, useRef } from 'react';
import Animated from 'react-native-reanimated';

import { theme } from '../theme';
import { Button, type ButtonSize, type ButtonVariant } from './Button';
import { haptic } from './haptics';
import { Icon } from './Icon';
import { useShake } from './motion';

export const morphPhases = ['idle', 'busy', 'done', 'error'] as const;
export type MorphPhase = (typeof morphPhases)[number];

export interface MorphButtonProps {
  phase: MorphPhase;
  /** What the button says in each phase; the label morphs between them. */
  labels: Readonly<Record<MorphPhase, string>>;
  onPress: () => void;
  /** Dims the button while idle. A reason, when the cause is not obvious, shows under it. A running or finished button ignores it. */
  disabled?: { reason?: string };
  variant?: Extract<ButtonVariant, 'primary' | 'secondary'>;
  size?: ButtonSize;
  testID?: string;
}

/**
 * The kit's async button: the label morphs to a busy word with a spinner, then to a check and the
 * result, or the button shakes and says what failed. It can be pressed again only after a failure.
 */
export function MorphButton({
  phase,
  labels,
  onPress,
  disabled,
  variant = 'primary',
  size = 'lg',
  testID,
}: MorphButtonProps) {
  const shaker = useShake();
  const previous = useRef<MorphPhase>(phase);
  useEffect(() => {
    if (previous.current === phase) return;
    previous.current = phase;
    if (phase === 'error') {
      haptic('error');
      shaker.shake();
    } else if (phase === 'done') {
      haptic('success');
    }
  }, [phase, shaker]);

  const finished = phase === 'done';
  const off = disabled !== undefined && phase === 'idle';
  return (
    <Animated.View style={shaker.style}>
      <Button
        label={labels[phase]}
        variant={variant}
        size={size}
        state={phase === 'busy' ? 'loading' : off ? 'disabled' : 'default'}
        {...(off && disabled.reason !== undefined ? { reason: disabled.reason } : {})}
        icon={
          finished ? (
            <Icon
              name="check"
              size={theme.size['icon-sm']}
              color={
                variant === 'primary'
                  ? theme.color.action['on-primary']
                  : theme.color.action['on-secondary']
              }
            />
          ) : undefined
        }
        onPress={() => {
          // A finished button keeps its look; dimming it as disabled would hide the result.
          if (!finished) onPress();
        }}
        {...(testID === undefined ? {} : { testID })}
      />
    </Animated.View>
  );
}
