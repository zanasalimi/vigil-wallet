import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import type { Address, Hex } from 'viem';

import { sameAddress } from '../address/address';
import { AppText } from '../components/AppText';
import { Banner } from '../components/Banner';
import { Button } from '../components/Button';
import { SegmentedControl } from '../components/SegmentedControl';
import { copy } from '../copy/copy';
import { formatTokenDetail } from '../money/amount';
import { theme } from '../theme';
import { cooldownChoices, type CooldownHours, type PairedGuardian } from '../vaults/types';
import { AddressText } from '../components/AddressText';

export interface VaultSetupFormProps {
  network: string;
  symbol: string;
  decimals: number;
  /** This phone's account; the guardian has to be somebody else. */
  ownAddress: Address;
  busy: boolean;
  /** Wei the setup sends to the guardian, once the core has planned the vault. */
  reserveFor: (guardian: Address, hours: CooldownHours) => bigint | null;
  onCreate: (input: {
    guardian: Address;
    guardianLabel: string;
    cooldownHours: CooldownHours;
    salt?: Hex;
  }) => void;
  /** The guardian phone this phone paired with. Set after the pairing screen. */
  paired?: PairedGuardian;
  /** Opens the pairing screen for the chosen delay. */
  onPair: (hours: CooldownHours) => void;
  bottomClearance?: number;
}

const options = cooldownChoices.map((hours) => ({
  key: String(hours),
  label: copy.vault.delayOption(hours),
}));

export function VaultSetupForm({
  network,
  symbol,
  decimals,
  ownAddress,
  busy,
  reserveFor,
  onCreate,
  paired,
  onPair,
  bottomClearance = 0,
}: VaultSetupFormProps) {
  const [chosenHours, setHours] = useState<CooldownHours>(48);
  const hours = paired?.hours ?? chosenHours;
  // The signer only creates a vault for the guardian of a stored pairing, so there is no typed
  // address to offer here: an unpaired form waits for the pairing screen.
  const guardian =
    paired !== undefined && !sameAddress(paired.guardian, ownAddress) ? paired.guardian : null;
  const reserve = guardian === null ? null : reserveFor(guardian, hours);

  return (
    <ScrollView
      contentContainerStyle={[styles.content, { paddingBottom: bottomClearance }]}
      keyboardShouldPersistTaps="handled"
      testID="vault-setup"
    >
      {paired === undefined ? (
        <Button
          label={copy.vault.pairGuardian}
          variant="secondary"
          width="full"
          onPress={() => {
            onPair(hours);
          }}
          testID="vault-pair"
        />
      ) : (
        <View style={styles.group} testID="vault-paired-guardian">
          <AppText variant="footnote" color="secondary">
            {copy.vault.pairedGuardian}
          </AppText>
          <AppText variant="headline">{paired.label}</AppText>
          <AddressText address={paired.guardian} />
        </View>
      )}
      <View style={styles.group}>
        <AppText variant="footnote" color="secondary">
          {copy.vault.delayLabel}
        </AppText>
        <SegmentedControl
          options={options}
          value={String(hours)}
          onChange={(key) => {
            if (paired === undefined) setHours(key === '24' ? 24 : 48);
          }}
          label={copy.vault.delayLabel}
          testID="vault-delay"
        />
      </View>
      {reserve === null ? null : (
        <View style={styles.group} testID="vault-gas-line">
          <AppText variant="body">
            {copy.vault.gasLine(`${formatTokenDetail(reserve, decimals)} ${symbol}`)}
          </AppText>
          <AppText variant="footnote" color="secondary">
            {copy.vault.gasLineBody}
          </AppText>
        </View>
      )}
      <Banner variant="warning" title={copy.vault.keepApartTitle} message={copy.vault.keepApart} />
      <Button
        label={copy.vault.create(network)}
        state={guardian !== null && !busy ? 'default' : busy ? 'loading' : 'disabled'}
        width="full"
        onPress={() => {
          if (paired !== undefined && guardian !== null) {
            onCreate({
              guardian,
              guardianLabel: paired.label,
              cooldownHours: hours,
              salt: paired.salt,
            });
          }
        }}
        testID="vault-create"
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
  group: { gap: theme.space['1'] },
});
