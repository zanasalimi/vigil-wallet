import { Pressable, StyleSheet, View } from 'react-native';

import { componentCopy } from '../copy/components';
import { theme } from '../theme';
import { AppText } from './AppText';
import { Button } from './Button';
import { Identicon } from './Identicon';
import { Icon, type IconName } from './Icon';
import { haptic } from './haptics';
import { identiconCard, minTouchTarget, vaultFooterMin } from './metrics';
import { RoleChip, type VaultRole } from './RoleChip';
import { Skeleton } from './Skeleton';
import { displayVaultName, vaultSpoken } from './vaultName';

export const vaultRowStates = ['default', 'pressed', 'disabled', 'loading'] as const;
export type VaultRowState = (typeof vaultRowStates)[number];

export interface VaultRowCardProps {
  /** As the owner wrote it; the card cleans it before it is drawn or spoken. */
  name: string | undefined;
  role: VaultRole;
  /** One line, for example "Guarding since March". */
  status: string;
  statusIcon: IconName;
  /** The word beside the icon, so the status is never a colour or a glyph alone. */
  statusWord: string;
  /** The network line under the name. With a balance the card is drawn as the owner's card. */
  subtitle?: string;
  /** What the vault holds, already formatted. Present on an owner's card, absent in the guarding list. */
  balance?: string;
  /** Owner card: who guards it, kept on the left while `status` carries the attention on the right. */
  guardian?: string;
  /** Owner card: the guardian's address, drawn as its identicon beside the name. */
  guardianAddress?: string;
  /** Owner card: a button on the right of the footer, such as adding a guardian. */
  action?: { label: string; onPress: () => void };
  /** Requests waiting for this phone. */
  waiting?: number;
  state?: VaultRowState;
  onPress?: () => void;
  testID?: string;
}

// The status, its word and the badge often carry the same fact; a screen reader should hear it once.
function spokenOnce(parts: readonly (string | undefined)[]): string {
  const said: string[] = [];
  for (const part of parts) {
    if (part === undefined) continue;
    const text = part.toLowerCase();
    if (!said.some((earlier) => earlier.toLowerCase().includes(text))) said.push(part);
  }
  return said.join('. ');
}

/** One vault in a list: who it belongs to, how it is doing, and how many requests wait on this phone. */
export function VaultRowCard({
  name,
  role,
  status,
  statusIcon,
  statusWord,
  subtitle,
  balance,
  guardian,
  guardianAddress,
  action,
  waiting = 0,
  state = 'default',
  onPress,
  testID = 'vault-row',
}: VaultRowCardProps) {
  if (state === 'loading') {
    return (
      <View testID={testID} style={styles.loading}>
        <Skeleton
          width={theme.size['touch-min-ios']}
          height={theme.size['touch-min-ios']}
          radius="full"
        />
        <View style={styles.main}>
          <Skeleton text="headline" ratio={0.5} />
          <Skeleton text="callout" ratio={0.7} />
        </View>
      </View>
    );
  }
  const shown = displayVaultName(name);
  const disabled = state === 'disabled';
  const count = waiting > 0 ? componentCopy.vault.waiting(waiting) : undefined;
  const spoken = spokenOnce([
    vaultSpoken(shown, role),
    subtitle,
    balance,
    status,
    statusWord,
    count,
  ]);
  const press = () => {
    haptic('selection');
    onPress?.();
  };
  if (balance !== undefined) {
    const attention = statusIcon === 'alert' || statusIcon === 'timer';
    return (
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={spoken}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={press}
        style={({ pressed }) => [
          styles.ownerCard,
          {
            backgroundColor:
              pressed || state === 'pressed'
                ? theme.color.background['surface-2']
                : theme.color.background['surface-1'],
            opacity: disabled ? theme.opacity.disabled : 1,
          },
        ]}
      >
        <View style={styles.title}>
          <View style={styles.plate}>
            <Icon name="vault" size={theme.size['icon-md']} color={theme.color.text.primary} />
          </View>
          <View testID={`${testID}-heading`} style={styles.heading}>
            <AppText variant="row-title" numberOfLines={1}>
              {shown}
            </AppText>
            {subtitle === undefined ? null : (
              <AppText variant="detail" color="secondary" numberOfLines={1}>
                {subtitle}
              </AppText>
            )}
          </View>
          <RoleChip role={role} testID={`${testID}-role`} />
        </View>
        <AppText variant="title-1" style={styles.balance}>
          {balance}
        </AppText>
        <View style={styles.footer}>
          {guardian !== undefined && guardianAddress !== undefined ? (
            <Identicon address={guardianAddress} size={identiconCard} />
          ) : (
            <Icon
              name={guardian === undefined ? statusIcon : 'shieldCheck'}
              size={theme.size['icon-sm']}
              color={
                attention && guardian === undefined
                  ? theme.color.status.warning
                  : theme.color.text.secondary
              }
            />
          )}
          <AppText
            variant="callout"
            style={attention && guardian === undefined ? [styles.main, styles.warn] : styles.main}
            numberOfLines={1}
            {...(attention && guardian === undefined ? {} : { color: 'secondary' as const })}
          >
            {guardian ?? status}
          </AppText>
          {guardian !== undefined && attention ? (
            <AppText variant="callout" weight="600" style={styles.warn}>
              {status}
            </AppText>
          ) : null}
          {action === undefined ? null : (
            <Button
              label={action.label}
              variant="secondary"
              size="sm"
              width="auto"
              onPress={action.onPress}
            />
          )}
        </View>
      </Pressable>
    );
  }
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={spoken}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={press}
      style={({ pressed }) => [
        styles.card,
        {
          backgroundColor:
            pressed || state === 'pressed'
              ? theme.color.background['surface-2']
              : theme.color.background['surface-1'],
          opacity: disabled ? theme.opacity.disabled : 1,
        },
      ]}
    >
      <View style={styles.main}>
        <View style={styles.title}>
          <AppText variant="headline" style={styles.name}>
            {shown}
          </AppText>
          <RoleChip role={role} testID={`${testID}-role`} />
        </View>
        <AppText variant="callout" color="secondary">
          {status}
        </AppText>
      </View>
      <View style={styles.trail}>
        <View style={styles.statusLine}>
          <Icon name={statusIcon} size={theme.size['icon-sm']} color={theme.color.text.secondary} />
          <AppText variant="footnote" weight="600" color="secondary">
            {statusWord}
          </AppText>
        </View>
        {count === undefined ? null : (
          <View testID={`${testID}-count`} style={styles.badge}>
            <AppText variant="caption" weight="600" style={styles.badgeText}>
              {count}
            </AppText>
          </View>
        )}
      </View>
      <Icon name="chevR" size={theme.size['icon-sm']} color={theme.color.text.tertiary} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  ownerCard: {
    alignSelf: 'stretch',
    borderRadius: theme.radius.tile,
    gap: theme.space['3.5'],
    padding: theme.space['4'],
  },
  plate: {
    alignItems: 'center',
    backgroundColor: theme.color.background['surface-2'],
    borderRadius: theme.radius.md,
    height: theme.size['touch-min-ios'],
    justifyContent: 'center',
    width: theme.size['touch-min-ios'],
  },
  // The kit sets the amount on a line as tall as its type.
  balance: { fontVariant: ['tabular-nums'], lineHeight: theme.typography['title-1'].fontSize },
  warn: { color: theme.color.status.warning },
  footer: {
    alignItems: 'center',
    borderTopColor: theme.color.border.hairline,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: theme.space['2'],
    minHeight: vaultFooterMin,
    paddingTop: theme.space['3'],
  },
  card: {
    alignItems: 'center',
    alignSelf: 'stretch',
    borderRadius: theme.radius.hero,
    flexDirection: 'row',
    gap: theme.space['3'],
    minHeight: minTouchTarget() + theme.space['6'],
    padding: theme.space['4'],
  },
  // The kit's loading row is a round avatar and two bars, with no card behind it.
  loading: {
    alignItems: 'center',
    alignSelf: 'stretch',
    flexDirection: 'row',
    gap: theme.space['3'],
    minHeight: minTouchTarget() + theme.space['6'],
    paddingHorizontal: theme.space['4'],
  },
  main: { flex: 1, gap: theme.space['1'], minWidth: 0 },
  // The kit sets the network line 2 points under the name, which keeps the head row at the plate's height.
  heading: { flex: 1, gap: theme.space['0.5'], minWidth: 0 },
  title: {
    alignItems: 'center',
    columnGap: theme.space['2'],
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  name: { flexShrink: 1 },
  trail: { alignItems: 'flex-end', gap: theme.space['1'] },
  statusLine: { alignItems: 'center', flexDirection: 'row', gap: theme.space['1'] },
  badge: {
    backgroundColor: theme.color.status['warning-bg'],
    borderRadius: theme.radius.full,
    paddingHorizontal: theme.space['2'],
    paddingVertical: theme.space['0.5'],
  },
  badgeText: { color: theme.color.status.warning },
});
