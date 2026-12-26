import { StyleSheet, View } from 'react-native';

import { Button, Sheet, UntrustedText } from '../../components';
import { TokenAvatar } from '../../components/TokenAvatar';
import { ButtonRow } from '../../components/Button';
import { FactCard } from '../../components/FactCard';
import { SheetHero } from '../../components/SheetHero';
import { theme } from '../../theme';
import { avatarLogos } from '../../tokens/logos';
import { chainName } from '../chains';
import { watchAssetCopy } from '../copy';
import { shortAddress } from '../format';
import type { WatchAssetPrompt } from '../requests';
import { sanitizeDappText } from '../sanitize';

export interface WatchAssetSheetProps {
  visible: boolean;
  prompt: WatchAssetPrompt;
  onAdd: () => void;
  onCancel: () => void;
}

export function WatchAssetSheet({ visible, prompt, onAdd, onCancel }: WatchAssetSheetProps) {
  const symbol = sanitizeDappText(prompt.symbol, 12);
  const name = prompt.name === undefined ? symbol : sanitizeDappText(prompt.name, 40);
  const domain = prompt.domain;
  const hidden = prompt.kind === 'unlisted';
  const logos = avatarLogos(prompt.chainId, hidden ? null : prompt.address, symbol);
  const title = hidden ? watchAssetCopy.titleHidden(symbol) : watchAssetCopy.title(symbol);
  return (
    <Sheet
      visible={visible}
      bare
      title={title}
      onDismiss={onCancel}
      testID="watch-asset-sheet"
      actions={
        <ButtonRow>
          <Button
            label={watchAssetCopy.notNow}
            variant="secondary"
            size="lg"
            onPress={onCancel}
            testID="watch-asset-cancel"
          />
          <Button
            label={hidden ? watchAssetCopy.addHidden : watchAssetCopy.add}
            variant="primary"
            size="lg"
            onPress={onAdd}
            testID="watch-asset-add"
          />
        </ButtonRow>
      }
    >
      <View style={styles.content}>
        <SheetHero
          lead={
            <TokenAvatar
              symbol={symbol}
              size="hero"
              {...(logos.logo === undefined ? {} : { logo: logos.logo })}
            />
          }
          title={title}
          {...(prompt.kind === 'symbol_mismatch'
            ? {}
            : {
                body: hidden
                  ? watchAssetCopy.bodyHidden(domain, name)
                  : watchAssetCopy.body(domain, name),
              })}
        />
        {prompt.kind === 'symbol_mismatch' ? (
          <UntrustedText origin={domain} maxLength={120}>
            {watchAssetCopy.mismatch(domain, sanitizeDappText(prompt.claimedSymbol, 12), symbol)}
          </UntrustedText>
        ) : null}
        <FactCard
          facts={[
            {
              label: watchAssetCopy.token,
              value: name === symbol ? symbol : watchAssetCopy.tokenName(name, symbol),
            },
            { label: watchAssetCopy.network, value: chainName(prompt.chainId) },
            { label: watchAssetCopy.contract, value: shortAddress(prompt.address), mono: true },
          ]}
        />
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  content: { gap: theme.space['3'] },
});
