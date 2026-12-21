import { memo } from 'react';
import Animated from 'react-native-reanimated';

import { Row } from '../components/Row';
import { TokenAvatar } from '../components/TokenAvatar';
import { homeCopy } from '../copy/home';
import { theme } from '../theme';
import { avatarLogos } from '../tokens/logos';
import type { HomeRow } from './model';
import { rowEntering, rowLeaving } from './stagger';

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
    : `${row.amount} ${row.symbol}`;
  // Dollars lead and the day's change sits under them. Without a price the row says so; on a test
  // network the money is not real, so it says that instead.
  const trailing = dimmed
    ? { value: row.amount }
    : row.fiat !== null
      ? {
          value: row.fiat,
          ...(row.change === null ? {} : { subValue: row.change.text }),
        }
      : priceNote
        ? { value: homeCopy.pricesUnavailableRow }
        : { badge: { variant: 'neutral' as const, label: homeCopy.testValue } };
  return (
    <Animated.View
      testID={`${dimmed ? 'hidden' : 'token'}-${row.key}-wrap`}
      {...(stagger ? { entering: rowEntering(index) } : {})}
      {...(dimmed ? {} : { exiting: rowLeaving })}
      // Hidden rows read as secondary: present, but quieter than what the user chose to show.
      style={dimmed ? { opacity: theme.opacity.dimmed } : undefined}
    >
      <Row
        variant="token"
        title={row.displayName}
        subtitle={subtitle}
        spokenContext={row.chainName}
        leading={
          <TokenAvatar symbol={row.symbol} {...avatarLogos(row.chainId, row.token, row.symbol)} />
        }
        {...trailing}
        {...(row.change === null || dimmed
          ? {}
          : {
              subValueTone:
                row.change.direction === 'up'
                  ? 'positive'
                  : row.change.direction === 'down'
                    ? 'danger'
                    : 'default',
            })}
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
