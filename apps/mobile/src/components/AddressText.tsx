import { StyleSheet, View, useWindowDimensions } from 'react-native';

import { chunkAddress, diffAddresses } from '../address/address';
import { theme } from '../theme';
import { monoStyle } from '../theme/mono';
import { AppText } from './AppText';

export interface AddressTextProps {
  address: string;
  /** Marks (by hex position) the characters that differ from another address. */
  marks?: readonly boolean[];
  /** Where the groups sit when the address wraps. Centre it under a centred heading. */
  align?: 'start' | 'center';
  /** Sets the first and last group bolder, the ends a sender checks first. */
  edges?: boolean;
  testID?: string;
}

/** "3", "3 and 7" or "3, 7 and 9", for saying which groups of four differ. */
function listGroups(numbers: readonly number[]): string {
  const words = numbers.map(String);
  const last = words.pop();
  if (last === undefined) return '';
  return words.length === 0 ? last : `${words.join(', ')} and ${last}`;
}

function differingGroups(address: string, marks: readonly boolean[] | undefined): number[] {
  return chunkAddress(address).flatMap((_group, at) =>
    [0, 1, 2, 3].some((offset) => marks?.[at * 4 + offset] === true) ? [at + 1] : [],
  );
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
  edges = false,
  testID = 'address-text',
}: AddressTextProps) {
  const groups = groupsWithMarks(address, marks);
  const differing = differingGroups(address, marks);
  const difference =
    differing.length === 0
      ? undefined
      : `Differs in ${differing.length === 1 ? 'group' : 'groups'} ${listGroups(differing)}`;
  return (
    <View
      testID={testID}
      accessible
      accessibilityLabel={`Address ${chunkAddress(address).join(' ')}${difference === undefined ? '' : `. ${difference}`}`}
    >
      <View
        testID={`${testID}-groups`}
        style={[styles.wrap, align === 'center' ? styles.centered : null]}
      >
        <AppText
          variant="callout"
          testID={edges ? `${testID}-edge` : undefined}
          {...(edges ? { weight: '600' as const } : {})}
          style={styles.mono}
        >
          0x
        </AppText>
        {groups.map((group, at) => (
          <AppText key={at} variant="callout" style={styles.mono}>
            {group.map((entry, index) => (
              <AppText
                key={index}
                variant="callout"
                testID={entry.marked ? 'address-mark' : undefined}
                {...(entry.marked || (edges && (at === 0 || at === groups.length - 1))
                  ? { weight: '600' as const }
                  : {})}
                style={[styles.mono, entry.marked ? styles.marked : null]}
              >
                {entry.char}
              </AppText>
            ))}
          </AppText>
        ))}
      </View>
      {difference === undefined ? null : (
        <AppText
          testID="address-difference"
          variant="footnote"
          color="secondary"
          style={align === 'center' ? styles.centeredText : null}
        >
          {difference}
        </AppText>
      )}
    </View>
  );
}

/**
 * The whole address for a screen that only shows it, as Receive does. It wraps only between groups
 * of four, never inside one, so a large font cannot split a group over two lines. The first six and
 * last four characters are the ones a sender checks, so they are bolder than the rest.
 */
export function AddressLine({
  address,
  testID = 'address-line',
}: {
  address: string;
  testID?: string;
}) {
  const groups = chunkAddress(address);
  const last = groups.length - 1;
  // Two even lines: letting the row wrap on its own left the last group alone on a second line.
  const split = Math.ceil(groups.length / 2);
  return (
    <View
      testID={testID}
      accessible
      accessibilityLabel={`Address ${groups.join(' ')}`}
      style={styles.lines}
    >
      {[groups.slice(0, split), groups.slice(split)].map((line, row) => (
        <View
          key={row}
          testID={`${testID}-row-${String(row)}`}
          style={[styles.wrap, styles.centered]}
        >
          {line.map((group, index) => {
            const at = row === 0 ? index : split + index;
            const edge = at === 0 || at === last;
            const name = at === 0 ? 'start' : at === last ? 'end' : undefined;
            return (
              <AppText
                key={at}
                testID={name === undefined ? undefined : `${testID}-${name}`}
                variant="footnote"
                color="secondary"
                {...(edge ? { weight: '600' as const } : {})}
                style={styles.mono}
              >
                {at === 0 ? `0x${group}` : group}
              </AppText>
            );
          })}
        </View>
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
  lines: { alignItems: 'center', gap: theme.space['0.5'] },
  centered: { justifyContent: 'center' },
  centeredText: { textAlign: 'center' },
  mono: { fontVariant: ['tabular-nums'] },
  marked: { textDecorationLine: 'underline' },
  diff: { gap: theme.space['1.5'] },
  block: { alignItems: 'center', gap: theme.space['1'] },
  blockLine: { flexDirection: 'row', gap: theme.space['2.5'] },
  blockLineNarrow: { gap: theme.space['2'] },
});

/** At or under this width the kit sets the address a little smaller and closer. */
const narrowWidth = 370;
const groupsPerLine = 5;
const addressLarge = theme.typography.address.fontSize;
const addressSmall = theme.typography['address-sm'].fontSize;

/**
 * An address shown on its own, as the kit's check and detail pages draw it: ten groups in two
 * centred lines, the first and last bold and the rest quieter, since those are the ones that are
 * compared by eye.
 */
export function AddressBlock({
  address,
  testID = 'address-block',
}: {
  address: string;
  testID?: string;
}) {
  const { width } = useWindowDimensions();
  const narrow = width <= narrowWidth;
  const [first = '', ...rest] = chunkAddress(address);
  const groups = [`0x${first}`, ...rest];
  const lines = [groups.slice(0, groupsPerLine), groups.slice(groupsPerLine)];
  return (
    <View
      testID={testID}
      accessible
      accessibilityLabel={`Address ${chunkAddress(address).join(' ')}`}
      style={styles.block}
    >
      {lines.map((line, row) => (
        <View key={row} style={[styles.blockLine, narrow ? styles.blockLineNarrow : null]}>
          {line.map((group, at) => {
            const edge = row === 0 && at === 0 ? true : row === 1 && at === line.length - 1;
            return (
              <AppText
                key={at}
                variant={narrow ? 'address-sm' : 'address'}
                color={edge ? 'primary' : 'secondary'}
                {...(edge ? { weight: '600' as const } : {})}
                style={monoStyle(narrow ? addressSmall : addressLarge, edge ? '600' : '500')}
                importantForAccessibility="no"
              >
                {group}
              </AppText>
            );
          })}
        </View>
      ))}
    </View>
  );
}
