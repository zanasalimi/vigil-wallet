import { StyleSheet, View } from 'react-native';

import { componentCopy } from '../copy/components';
import { useLayout } from '../layout/useLayout';
import { theme } from '../theme';
import { AppText } from './AppText';
import { Button } from './Button';
import { GuardianMark } from './GuardianMark';
import type { GuardianMood } from './guardian';

export const permissionVariants = [
  'camera-undetermined',
  'camera-denied',
  'notifications-denied',
  'file-denied',
] as const;
export type PermissionVariant = (typeof permissionVariants)[number];

export interface PermissionStateProps {
  variant: PermissionVariant;
  /** Asks the system, or opens the phone's settings when it will not ask again. */
  onAction: () => void;
  /** The way round a blocked camera: paste the code instead. Only the camera-denied variant shows it. */
  onAlternative?: () => void;
  testID?: string;
}

const looks: Readonly<
  Record<
    PermissionVariant,
    { mood: GuardianMood; copy: { title: string; body: string; action: string } }
  >
> = {
  'camera-undetermined': { mood: 'sleep', copy: componentCopy.permission.cameraUndetermined },
  'camera-denied': { mood: 'warn', copy: componentCopy.permission.cameraDenied },
  'notifications-denied': { mood: 'warn', copy: componentCopy.permission.notificationsDenied },
  // A cancelled picker is a choice, not a fault, so the guardian rests instead of worrying.
  'file-denied': { mood: 'sleep', copy: componentCopy.permission.fileDenied },
};

/** One component for every permission: the guardian, what is off and why it matters, and the way forward. */
export function PermissionState({
  variant,
  onAction,
  onAlternative,
  testID = 'permission-state',
}: PermissionStateProps) {
  const { compactHeight } = useLayout();
  const look = looks[variant];
  return (
    <View testID={testID} style={styles.container}>
      <GuardianMark size={compactHeight ? 'sm' : 'md'} mood={look.mood} decorative />
      <AppText variant="title-2" accessibilityRole="header" style={styles.center}>
        {look.copy.title}
      </AppText>
      <AppText variant="callout" color="secondary" style={styles.center}>
        {look.copy.body}
      </AppText>
      <View style={styles.actions}>
        <Button label={look.copy.action} onPress={onAction} width="full" />
        {variant === 'camera-denied' && onAlternative !== undefined ? (
          <Button
            label={componentCopy.permission.cameraDenied.alternative}
            variant="ghost"
            onPress={onAlternative}
            width="full"
          />
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    alignSelf: 'stretch',
    gap: theme.space['3'],
    padding: theme.space['6'],
  },
  center: { textAlign: 'center' },
  actions: { alignSelf: 'stretch', gap: theme.space['2'], marginTop: theme.space['2'] },
});
