import { ScrollView, StyleSheet, View } from 'react-native';

import { AppText } from '../components/AppText';
import { Button } from '../components/Button';
import { EmptyState } from '../components/EmptyState';
import { copy } from '../copy/copy';
import { FrameQr } from '../pairing/FrameQr';
import { Screen } from '../screens/Screen';
import { theme } from '../theme';

export interface HandoverViewProps {
  /** The code to show; null when the signer could not make it, undefined while it is being made. */
  parts: readonly string[] | null | undefined;
  onRetry: () => void;
  onShare: (text: string) => void;
  /** The user saw the new guardian show the vault. */
  onConfirm: () => void;
  onClose: () => void;
}

/** The main phone's side of the new guardian joining: the vault code stays available until it did. */
export function HandoverView({ parts, onRetry, onShare, onConfirm, onClose }: HandoverViewProps) {
  const text = copy.replaceGuardian;
  return (
    <Screen title={text.showHandover} onBack={onClose}>
      {parts === undefined ? (
        <View style={styles.centered}>
          <EmptyState
            mood="scan"
            title={text.handoverLoading}
            body={text.handoverLoadingBody}
            testID="handover-loading"
          />
        </View>
      ) : parts === null ? (
        <View style={styles.centered}>
          <EmptyState
            icon="warning"
            title={text.showHandover}
            body={text.handoverUnavailable}
            testID="handover-unavailable"
          />
          <Button
            label={text.handoverRetry}
            width="full"
            onPress={onRetry}
            testID="handover-retry"
          />
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.content} testID="handover-ready">
          <AppText variant="title-3" accessibilityRole="header">
            {text.handoverTitle}
          </AppText>
          <AppText color="secondary">{text.handoverBody}</AppText>
          <FrameQr parts={parts} onShare={onShare} />
          <AppText variant="footnote" color="secondary">
            {text.handoverConfirmNote}
          </AppText>
          <Button
            label={text.handoverConfirm}
            width="full"
            onPress={onConfirm}
            testID="handover-confirm"
          />
        </ScrollView>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: {
    gap: theme.space['4'],
    paddingHorizontal: theme.space['screen-gutter'],
    paddingBottom: theme.space['8'],
  },
  centered: {
    flex: 1,
    justifyContent: 'center',
    gap: theme.space['4'],
    padding: theme.space['screen-gutter'],
  },
});
