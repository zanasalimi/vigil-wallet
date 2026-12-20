import { ScrollView, StyleSheet } from 'react-native';

import { AppText } from '../components/AppText';
import { Banner } from '../components/Banner';
import { IconPlate } from '../components/IconPlate';
import { protectionCopy } from '../copy/protection';
import { networkNameOf } from '../protection/networkName';
import { useProtectionStatus } from '../protection/source';
import { theme } from '../theme';
import { Screen } from './Screen';

const bodies = {
  checking: protectionCopy.screen.checkingBody,
  offline: protectionCopy.screen.offlineBody,
  limited: protectionCopy.screen.limitedBody,
  protected: protectionCopy.screen.safeBody,
} as const;

/** Every reason the status holds, in the order the core ranks them, so nothing hides behind one pill. */
export function ProtectionScreen({ onBack }: { onBack: () => void }) {
  const status = useProtectionStatus();
  const reasons = status.reasons.flatMap((entry) => {
    const words = protectionCopy.reason(entry.reason, networkNameOf(entry.chainId), null);
    return words === null ? [] : [{ key: `${entry.reason}-${String(entry.chainId)}`, ...words }];
  });
  return (
    <Screen title={protectionCopy.screen.title} onBack={onBack}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.content}
      >
        {status.level === 'protected' ? (
          <>
            <IconPlate icon="shieldCheck" tone="safe" testID="protection-plate" />
            <AppText variant="headline" style={styles.centered}>
              {protectionCopy.screen.safe}
            </AppText>
          </>
        ) : null}
        <AppText
          color="secondary"
          style={status.level === 'protected' ? styles.centered : undefined}
        >
          {bodies[status.level]}
        </AppText>
        {status.level === 'limited'
          ? reasons.map((reason) => (
              <Banner
                key={reason.key}
                variant="warning"
                title={reason.title}
                message={reason.line}
                testID={`protection-reason-${reason.key}`}
              />
            ))
          : null}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: {
    alignItems: 'stretch',
    gap: theme.space['4'],
    padding: theme.space['4'],
  },
  centered: { textAlign: 'center' },
});
