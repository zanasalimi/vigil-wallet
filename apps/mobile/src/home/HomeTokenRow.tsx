import { memo } from 'react';
import Animated from 'react-native-reanimated';

import { Row } from '../components/Row';
import { TokenAvatar } from '../components/TokenAvatar';
import { homeCopy } from '../copy/home';
import { theme } from '../theme';
import type { HomeRow } from './model';
import { rowEntering } from './stagger';

export interface HomeTokenRowProps {
  row: HomeRow;
  index: number;
  /** True for the first load only, when rows trail in 45 ms apart. */
  stagger: boolean;
  /** True on mainnet when a row has no price, so the row says so instead of leaving a gap. */
  priceNote: boolean;
  dimmed?: boolean;
  onOpen: (row: HomeRow) => void;
  /** Press and hold: the shortcut to hide or show the token, for tokens that can be hidden. */
  onHold?: (row: HomeRow) => void;
}

/** One token line. Memoised on the row, so a balance poll re-renders only the rows that changed. */
export const HomeTokenRow = memo(function HomeTokenRow({
  row,
  index,
  stagger,
  priceNote,
  dimmed = false,
  onOpen,
  onHold,
}: HomeTokenRowProps) {
  const subtitle = dimmed
    ? row.lookalikeOf === null
      ? row.listed
        ? homeCopy.hiddenByYou
        : homeCopy.hiddenRowNotOnList
      : homeCopy.hiddenRowCopy(row.lookalikeOf)
    : row.chainName;
  return (
    <Animated.View
      testID={`${dimmed ? 'hidden' : 'token'}-${row.key}-wrap`}
      {...(stagger ? { entering: rowEntering(index) } : {})}
      // Hidden rows read as secondary: present, but quieter than what the user chose to show.
      style={dimmed ? { opacity: theme.opacity.dimmed } : undefined}
    >
      <Row
        variant="token"
        title={row.displayName}
        subtitle={subtitle}
        leading={<TokenAvatar symbol={row.symbol} network={row.chainName} />}
        value={row.amount}
        {...(row.fiat !== null
          ? { subValue: row.fiat }
          : priceNote
            ? { subValue: homeCopy.pricesUnavailableRow }
            : {})}
        onPress={() => {
          onOpen(row);
        }}
        {...(onHold === undefined
          ? {}
          : {
              onLongPress: () => {
                onHold(row);
              },
              longPressLabel: dimmed ? homeCopy.holdShow : homeCopy.holdHide,
            })}
        testID={`${dimmed ? 'hidden' : 'token'}-${row.key}`}
      />
    </Animated.View>
  );
});
