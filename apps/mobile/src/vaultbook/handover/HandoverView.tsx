import { ScrollView, StyleSheet, View } from 'react-native';

import { AppText } from '../../components/AppText';
import { Banner } from '../../components/Banner';
import { Button } from '../../components/Button';
import { ProgressLine } from '../../components/ProgressLine';
import { QrCode } from '../../components/QrCode';
import { Skeleton } from '../../components/Skeleton';
import type { SlowOpPhase } from '../../components/slowOp';
import { vaultFlowCopy } from '../../copy/vaultFlows';
import { Screen } from '../../screens/Screen';
import { theme } from '../../theme';
import { clock } from '../clock';
import type { HandoverCode } from '../service';
import type { FailReason } from '../types';

const text = vaultFlowCopy.handover;

export type HandoverStatus =
  | { status: 'loading' }
  | { status: 'ready'; code: HandoverCode; secondsLeft: number }
  | { status: 'error'; reason: FailReason };

export interface HandoverViewProps {
  state: HandoverStatus;
  phase: SlowOpPhase;
  onNewCode: () => void;
  onRetry: () => void;
  onClose: () => void;
}

/** The one-time code a replaced guardian's successor scans. It works offline: it is made here. */
export function HandoverView({ state, phase, onNewCode, onRetry, onClose }: HandoverViewProps) {
  const expired = state.status === 'ready' && state.secondsLeft <= 0;
  return (
    <Screen title={text.title} onBack={onClose}>
      <ScrollView contentContainerStyle={styles.content} testID="handover-body">
        <AppText color="secondary">{text.body}</AppText>
        {state.status === 'loading' ? (
          <View style={styles.content} testID="handover-loading">
            <Skeleton text="headline" ratio={0.5} />
            <Skeleton text="callout" ratio={0.8} />
            <ProgressLine phase={phase} words={text.loading} />
          </View>
        ) : null}
        {state.status === 'error' ? (
          <View style={styles.content} testID="handover-error">
            <Banner
              variant="warning"
              title={text.error}
              message={vaultFlowCopy.failure(state.reason)}
            />
            <Button
              label={vaultFlowCopy.withdraw.retry}
              variant="secondary"
              width="full"
              onPress={onRetry}
            />
          </View>
        ) : null}
        {state.status === 'ready' ? (
          <View style={styles.content}>
            <View style={[styles.center, expired ? styles.dim : null]} testID="handover-qr">
              <QrCode value={state.code.qr} label={text.qrLabel} />
            </View>
            <View
              accessible
              accessibilityLabel={`${text.wordsLabel}. ${state.code.words.join(' ')}`}
            >
              <AppText variant="footnote" color="secondary" style={styles.centerText}>
                {text.wordsLabel}
              </AppText>
              <AppText
                variant="headline"
                style={[styles.centerText, styles.words]}
                testID="handover-words"
              >
                {state.code.words.join('  ')}
              </AppText>
            </View>
            {expired ? (
              <View style={styles.content} testID="handover-expired">
                <AppText variant="title-2" accessibilityRole="header" style={styles.centerText}>
                  {text.expiredTitle}
                </AppText>
                <AppText color="secondary" style={styles.centerText}>
                  {text.expiredBody}
                </AppText>
                <Button label={text.getNew} width="full" onPress={onNewCode} />
              </View>
            ) : (
              <>
                <AppText variant="callout" style={styles.centerText} testID="handover-expiry">
                  {text.expires(clock(state.secondsLeft))}
                </AppText>
                <AppText color="secondary" style={styles.centerText}>
                  {text.waiting}
                </AppText>
              </>
            )}
            <Banner variant="warning" title={text.warnTitle} message={text.warnBody} />
          </View>
        ) : null}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { gap: theme.space['4'], paddingBottom: theme.space['8'] },
  center: { alignItems: 'center' },
  centerText: { textAlign: 'center' },
  dim: { opacity: theme.opacity.disabled },
  words: { fontVariant: ['tabular-nums'] },
});
