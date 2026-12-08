import { View } from 'react-native';

import { AppText, Button, Sheet, UntrustedText } from '../../components';
import { theme } from '../../theme';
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
  const domain = prompt.domain;
  const message =
    prompt.kind === 'symbol_mismatch'
      ? `${domain} calls this token “${sanitizeDappText(prompt.claimedSymbol, 12)}”, but the token list calls it “${symbol}”. It will be listed as ${symbol}.`
      : prompt.kind === 'unlisted'
        ? "This token isn't on a known list. Vigil will keep it in Hidden."
        : null;
  return (
    <Sheet
      visible={visible}
      title={`Add ${symbol} to your list?`}
      onDismiss={onCancel}
      testID="watch-asset-sheet"
      actions={
        <View style={{ gap: theme.space['2'] }}>
          <Button
            label={prompt.kind === 'unlisted' ? 'Add to Hidden' : 'Add'}
            variant="primary"
            size="lg"
            onPress={onAdd}
          />
          <Button label="Cancel" variant="ghost" size="md" onPress={onCancel} />
        </View>
      }
    >
      <View style={{ gap: theme.space['4'] }}>
        <AppText variant="body" color="secondary">
          {`Contract ${shortAddress(prompt.address)}`}
        </AppText>
        {message === null ? null : <AppText variant="body">{message}</AppText>}
        <UntrustedText origin={domain} maxLength={80}>
          {`Asked by ${domain}`}
        </UntrustedText>
      </View>
    </Sheet>
  );
}
