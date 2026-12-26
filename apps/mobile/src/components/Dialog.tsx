import { useEffect, useRef } from 'react';
import { StyleSheet, View, type HostInstance } from 'react-native';

import { theme } from '../theme';
import { useFocusOnChange } from './a11y';
import { AppText } from './AppText';
import { Button } from './Button';
import { haptic } from './haptics';
import { HoldButton } from './HoldButton';
import { Icon, type IconName } from './Icon';
import { dialogDisc, dialogIconSize } from './metrics';
import { Sheet } from './Sheet';

export const dialogVariants = ['neutral', 'destructive', 'hold'] as const;
export type DialogVariant = (typeof dialogVariants)[number];

export const dialogTones = ['neutral', 'danger', 'warning'] as const;
export type DialogTone = (typeof dialogTones)[number];

export interface DialogAction {
  label: string;
  onPress: () => void;
  /** The action cannot run now; `reason` says why, in text under the button. */
  disabled?: boolean;
  reason?: string;
}

export interface DialogProps {
  visible: boolean;
  title: string;
  body?: string;
  variant?: DialogVariant;
  /** The picture in the disc above the title. A destructive ask shows a warning by default. */
  icon?: IconName;
  /** The disc's colour. Defaults to red for a destructive ask and grey otherwise. */
  tone?: DialogTone;
  /** Names its object, for example "Erase Vigil on this phone", never just "OK". */
  confirm: DialogAction;
  /** The safe choice. A tap on the scrim, a swipe down and Back all pick it. */
  cancel: DialogAction;
  /** A secondary choice between the two, for example returning leftover fees. */
  extra?: DialogAction;
  /** Loading or disabled while the confirmed action runs. A hold keeps its own states. */
  confirmState?: 'default' | 'loading' | 'disabled';
  /** For the `hold` variant: the verb the button holds for, such as "erase". */
  verb?: string;
  testID?: string;
}

const discColors: Readonly<Record<DialogTone, { background: string; foreground: string }>> = {
  neutral: {
    background: theme.color.background['surface-3'],
    foreground: theme.color.text.primary,
  },
  danger: { background: theme.color.status['danger-bg'], foreground: theme.color.status.danger },
  warning: {
    background: theme.color.status['warning-bg'],
    foreground: theme.color.status.warning,
  },
};

/**
 * A decision that blocks the flow, drawn as a bottom sheet on both platforms: the question above, the
 * choices stacked full width under it. The scrim, a swipe down and Back all mean the safe choice.
 */
export function Dialog({
  visible,
  title,
  body,
  variant = 'neutral',
  icon,
  tone,
  confirm,
  cancel,
  extra,
  confirmState = 'default',
  verb = 'confirm',
  testID = 'dialog',
}: DialogProps) {
  const titleRef = useRef<HostInstance>(null);
  useFocusOnChange(titleRef, visible ? title : null);

  useEffect(() => {
    // A destructive ask warns the hand; a plain confirmation stays quiet.
    if (visible && variant !== 'neutral') haptic('warning');
  }, [visible, variant]);

  const destructive = variant !== 'neutral';
  const disc = discColors[tone ?? (destructive ? 'danger' : 'neutral')];
  const glyph = icon ?? (destructive ? 'alert' : 'info');

  const actions = (
    <>
      {variant === 'hold' ? (
        <HoldButton
          testID={`${testID}-confirm`}
          variant="destructive"
          size="md"
          verb={verb}
          label={confirm.label}
          onConfirm={confirm.onPress}
        />
      ) : (
        <Button
          testID={`${testID}-confirm`}
          label={confirm.label}
          size="md"
          variant={variant === 'destructive' ? 'destructive' : 'primary'}
          state={confirm.disabled === true ? 'disabled' : confirmState}
          {...(confirm.reason === undefined ? {} : { reason: confirm.reason })}
          onPress={confirm.onPress}
        />
      )}
      {extra === undefined ? null : (
        <Button
          testID={`${testID}-extra`}
          label={extra.label}
          size="md"
          variant="secondary"
          onPress={extra.onPress}
        />
      )}
      <Button
        testID={`${testID}-cancel`}
        label={cancel.label}
        size="md"
        variant="secondary"
        onPress={cancel.onPress}
      />
    </>
  );

  return (
    <Sheet
      visible={visible}
      title={title}
      bare
      testID={testID}
      onDismiss={cancel.onPress}
      actions={actions}
    >
      <View style={styles.content}>
        <View
          testID={`${testID}-icon`}
          importantForAccessibility="no-hide-descendants"
          accessibilityElementsHidden
          style={[styles.disc, { backgroundColor: disc.background }]}
        >
          <Icon name={glyph} size={dialogIconSize} color={disc.foreground} />
        </View>
        <View
          ref={titleRef}
          accessible
          accessibilityRole="header"
          accessibilityLabel={title}
          style={styles.titleBlock}
        >
          <AppText variant="title-3" importantForAccessibility="no" style={styles.centered}>
            {title}
          </AppText>
        </View>
        {body === undefined ? null : (
          <AppText variant="message" color="secondary" style={styles.centered}>
            {body}
          </AppText>
        )}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  content: { gap: theme.space['1.5'] },
  disc: {
    alignItems: 'center',
    alignSelf: 'center',
    borderRadius: dialogDisc / 2,
    height: dialogDisc,
    justifyContent: 'center',
    marginBottom: theme.space['1.5'],
    width: dialogDisc,
  },
  titleBlock: { alignSelf: 'stretch' },
  centered: { textAlign: 'center' },
});
