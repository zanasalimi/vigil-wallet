import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { AppText } from '../components/AppText';
import { Button } from '../components/Button';
import { Checkbox } from '../components/Checkbox';
import { CheckRow } from '../components/CheckRow';
import { copy } from '../copy/copy';
import { theme } from '../theme';

export interface VaultPrerequisitesProps {
  /** The backup banner is clear for this phone. */
  backedUp: boolean;
  /** The account holds some native coin to pay for creating the vault; null until it is read. */
  hasFeeBalance: boolean | null;
  network: string;
  symbol: string;
  onBackUp: () => void;
  onReceive: () => void;
  onContinue: () => void;
  bottomClearance?: number;
}

/** What a vault needs before the setup form. Continue stays off until every row passes. */
export function VaultPrerequisites({
  backedUp,
  hasFeeBalance,
  network,
  symbol,
  onBackUp,
  onReceive,
  onContinue,
  bottomClearance = 0,
}: VaultPrerequisitesProps) {
  // Nothing on this phone can see the second phone, so the user says it is there.
  const [hasPhone, setHasPhone] = useState(false);
  const ready = backedUp && hasFeeBalance === true && hasPhone;
  return (
    <ScrollView
      contentContainerStyle={[styles.content, { paddingBottom: bottomClearance }]}
      testID="vault-prerequisites"
    >
      <View style={styles.intro}>
        <AppText variant="headline">{copy.vault.prereqTitle}</AppText>
        <AppText variant="body" color="secondary">
          {copy.vault.prereqBody}
        </AppText>
      </View>
      <View style={styles.group}>
        <CheckRow
          label={copy.vault.prereqBackup}
          state={backedUp ? 'pass' : 'fail'}
          testID="vault-prereq-backup"
        />
        {backedUp ? null : (
          <>
            <AppText variant="footnote" color="secondary">
              {copy.vault.prereqBackupFix}
            </AppText>
            <Button
              label={copy.vault.prereqBackupAction}
              variant="secondary"
              onPress={onBackUp}
              testID="vault-prereq-backup-fix"
            />
          </>
        )}
      </View>
      <View style={styles.group}>
        <CheckRow
          label={copy.vault.prereqBalance(symbol)}
          state={hasFeeBalance === null ? 'loading' : hasFeeBalance ? 'pass' : 'fail'}
          testID="vault-prereq-balance"
        />
        {hasFeeBalance !== false ? null : (
          <>
            <AppText variant="footnote" color="secondary">
              {copy.vault.prereqBalanceFix(symbol, network)}
            </AppText>
            <Button
              label={copy.vault.prereqBalanceAction(symbol)}
              variant="secondary"
              onPress={onReceive}
              testID="vault-prereq-balance-fix"
            />
          </>
        )}
      </View>
      <View style={styles.group}>
        <CheckRow
          label={copy.vault.prereqPhone}
          state={hasPhone ? 'pass' : 'fail'}
          testID="vault-prereq-phone"
        />
        {hasPhone ? null : (
          <AppText variant="footnote" color="secondary">
            {copy.vault.prereqPhoneFix}
          </AppText>
        )}
        <Checkbox
          label={copy.vault.prereqPhoneConfirm}
          checked={hasPhone}
          onChange={setHasPhone}
          testID="vault-prereq-phone-confirm"
        />
      </View>
      <Button
        label={copy.vault.prereqContinue}
        width="full"
        state={ready ? 'default' : 'disabled'}
        onPress={onContinue}
        testID="vault-prereq-continue"
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {
    gap: theme.space['4'],
    paddingHorizontal: theme.space['screen-gutter'],
    paddingBottom: theme.space['6'],
  },
  intro: { gap: theme.space['1'] },
  group: {
    backgroundColor: theme.color.background['surface-1'],
    borderRadius: theme.radius.md,
    gap: theme.space['2'],
    padding: theme.space['4'],
    alignItems: 'stretch',
  },
});
