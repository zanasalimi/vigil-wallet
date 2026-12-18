import { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import type { Address } from 'viem';

import { AppText } from '../components/AppText';
import { Chip } from '../components/Chip';
import { IconButton } from '../components/IconButton';
import { TextField } from '../components/TextField';
import { TokenAvatar } from '../components/TokenAvatar';
import { tokensCopy } from '../copy/home';
import { HomeTokenRow } from '../home/HomeTokenRow';
import type { HomeRow } from '../home/model';
import { filterTokens, tokenNetworks } from '../home/tokenFilter';
import { useHomeData } from '../home/useHomeData';
import { theme } from '../theme';
import { useSettings } from '../wallet/context';
import { networkLogoOf } from '../tokens/logos';
import { Screen } from './Screen';
import { ScreenList } from './ScreenList';

export interface TokensScreenProps {
  account: Address;
  onBack: () => void;
  onOpenToken: (row: HomeRow) => void;
}

/** Every token the wallet lists, narrowed by network chips and a search field. */
export function TokensScreen({ account, onBack, onOpenToken }: TokensScreenProps) {
  const { model } = useHomeData(account);
  const settings = useSettings();
  const [chainId, setChainId] = useState<number | null>(null);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  const networks = useMemo(() => tokenNetworks(model.rows), [model.rows]);
  const rows = useMemo(
    () => filterTokens(model.rows, chainId, searching ? query : ''),
    [model.rows, chainId, searching, query],
  );

  const header = (
    <View style={styles.header}>
      {searching ? (
        <TextField
          label={tokensCopy.search}
          placeholder={tokensCopy.searchPlaceholder}
          icon="search"
          value={query}
          onChangeText={setQuery}
          autoCapitalize="none"
          autoCorrect={false}
          testID="tokens-search-field"
        />
      ) : null}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        accessibilityLabel={tokensCopy.chipsLabel}
        contentContainerStyle={styles.chips}
      >
        <Chip
          label={tokensCopy.all}
          selected={chainId === null}
          onPress={() => {
            setChainId(null);
          }}
          testID="tokens-chip-all"
        />
        {networks.map((network) => {
          const logo = networkLogoOf(network.id);
          return (
            <Chip
              key={network.id}
              label={network.name}
              selected={chainId === network.id}
              leading={
                <TokenAvatar
                  size="bar"
                  symbol={network.name}
                  {...(logo === undefined ? {} : { logo })}
                />
              }
              onPress={() => {
                setChainId(network.id);
              }}
              testID={`tokens-chip-${String(network.id)}`}
            />
          );
        })}
      </ScrollView>
    </View>
  );

  return (
    <Screen
      title={tokensCopy.title}
      heading="large"
      onBack={onBack}
      trailing={
        <IconButton
          icon="search"
          label={tokensCopy.search}
          onPress={() => {
            setSearching((value) => !value);
            setQuery('');
          }}
          testID="tokens-search"
        />
      }
    >
      <ScreenList
        data={rows}
        keyExtractor={(row) => row.key}
        renderItem={({ item, index }) => (
          <HomeTokenRow
            row={item}
            index={index}
            stagger={false}
            priceNote={settings.mode === 'mainnet'}
            onOpen={onOpenToken}
          />
        )}
        ListHeaderComponent={header}
        ListEmptyComponent={
          <AppText color="secondary" style={styles.empty} testID="tokens-empty">
            {tokensCopy.noMatch}
          </AppText>
        }
        contentContainerStyle={styles.content}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: theme.space['screen-gutter'] },
  header: { gap: theme.space['3'], paddingBottom: theme.space['2'] },
  chips: { gap: theme.space['2'] },
  empty: { paddingTop: theme.space['6'], textAlign: 'center' },
});
