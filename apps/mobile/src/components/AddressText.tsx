import { StyleSheet, View } from 'react-native';

import { chunkAddress, diffAddresses } from '../address/address';
import { theme } from '../theme';
import { AppText } from './AppText';

export interface AddressTextProps {
  address: string;
  /** Marks (by hex position) the characters that differ from another address. */
  marks?: readonly boolean[];
  /** Where the groups sit when the address wraps. Centre it under a centred heading. */
  align?: 'start' | 'center';
  testID?: string;
}

function groupsWithMarks(address: string, marks: readonly boolean[] | undefined) {
  return chunkAddress(address).map((group, at) =>
    Array.from(group).map((char, offset) => ({
      char,
      marked: marks?.[at * 4 + offset] === true,
    })),
  );
}

/**
 * The full address in groups of four. Differing characters are underlined and bold, so the
 * difference never depends on colour alone.
 */
export function AddressText({
  address,
  marks,
  align = 'start',
  testID = 'address-text',
}: AddressTextProps) {
  const groups = groupsWithMarks(address, marks);
  return (
    <View
      testID={testID}
      accessible
      accessibilityLabel={`Address ${chunkAddress(address).join(' ')}`}
      style={[styles.wrap, align === 'center' ? styles.centered : null]}
    >
      <AppText variant="callout" style={styles.mono}>
        0x
      </AppText>
      {groups.map((group, at) => (
        <AppText key={at} variant="callout" style={styles.mono}>
          {group.map((entry, index) => (
            <AppText
              key={index}
              variant="callout"
              testID={entry.marked ? 'address-mark' : undefined}
              {...(entry.marked ? { weight: '600' as const } : {})}
              style={[styles.mono, entry.marked ? styles.marked : null]}
            >
              {entry.char}
            </AppText>
          ))}
        </AppText>
      ))}
    </View>
  );
}

export interface AddressDiffProps {
  known: { label: string; address: string };
  candidate: string;
}

/** Two addresses stacked with the differing characters marked in both. */
export function AddressDiff({ known, candidate }: AddressDiffProps) {
  const marks = diffAddresses(known.address, candidate);
  return (
    <View testID="address-diff" style={styles.diff}>
      <AppText variant="footnote" color="secondary">
        {known.label}
      </AppText>
      <AddressText address={known.address} marks={marks} testID="address-diff-known" />
      <AppText variant="footnote" color="secondary">
        This address
      </AppText>
      <AddressText address={candidate} marks={marks} testID="address-diff-candidate" />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    columnGap: theme.space['2'],
    flexDirection: 'row',
    flexWrap: 'wrap',
    rowGap: theme.space['0.5'],
  },
  centered: { justifyContent: 'center' },
  mono: { fontVariant: ['tabular-nums'] },
  marked: { textDecorationLine: 'underline' },
  diff: { gap: theme.space['1.5'] },
});
