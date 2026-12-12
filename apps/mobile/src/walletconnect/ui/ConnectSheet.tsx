import { StyleSheet, View } from 'react-native';

import {
  AppText,
  Button,
  DomainDisplay,
  RiskBadge,
  Sheet,
  UntrustedText,
  type RiskLevel,
} from '../../components';
import { theme } from '../../theme';
import { chainName } from '../chains';
import { findingCopy, permissions } from '../copy';
import { shortAddress } from '../format';
import type { ProposalAssessment, ProposalInput } from '../proposal';
import { sanitizeDappText } from '../sanitize';

export interface ConnectSheetProps {
  visible: boolean;
  assessment: ProposalAssessment;
  proposal: ProposalInput;
  /** The signing account the session would use. */
  account: string;
  onConnect: () => void;
  onConnectAnyway: () => void;
  /** Cancels the proposal. Also what swipe-down and system back do. */
  onCancel: () => void;
  /** Closes a blocked proposal. */
  onClose: () => void;
}

// Said before each finding so its weight never depends on colour or position alone.
const severityWord: Record<ProposalAssessment['findings'][number]['severity'], string> = {
  info: 'Good',
  caution: 'Caution',
  blocked: 'Blocked',
};

const riskOf: Record<ProposalAssessment['outcome'], RiskLevel> = {
  safe: 'low',
  caution: 'caution',
  blocked: 'high',
};

export function ConnectSheet({
  visible,
  assessment,
  proposal,
  account,
  onConnect,
  onConnectAnyway,
  onCancel,
  onClose,
}: ConnectSheetProps) {
  const host = assessment.host ?? 'unknown';
  const { outcome } = assessment;
  const shown = assessment.findings.filter(
    (finding) => outcome === 'safe' || finding.severity !== 'info' || outcome === 'caution',
  );
  const name = sanitizeDappText(proposal.proposer.name, 60);

  const actions =
    outcome === 'safe' ? (
      <View style={styles.actions}>
        <Button
          label="Connect"
          variant="primary"
          size="lg"
          onPress={onConnect}
          testID="wc-connect"
        />
        <Button label="Cancel" variant="ghost" size="md" onPress={onCancel} testID="wc-cancel" />
      </View>
    ) : outcome === 'caution' ? (
      <View style={styles.actions}>
        <Button label="Cancel" variant="primary" size="lg" onPress={onCancel} testID="wc-cancel" />
        <Button
          label="Connect anyway"
          variant="secondary"
          size="md"
          onPress={onConnectAnyway}
          testID="wc-connect-anyway"
        />
      </View>
    ) : (
      <View style={styles.actions}>
        <Button label="Close" variant="secondary" size="lg" onPress={onClose} testID="wc-close" />
      </View>
    );

  return (
    <Sheet
      visible={visible}
      title="Connect"
      detent="large"
      onDismiss={outcome === 'blocked' ? onClose : onCancel}
      actions={actions}
      testID="wc-connect-sheet"
    >
      <View style={styles.content}>
        <RiskBadge level={riskOf[outcome]} />
        {assessment.host === null ? null : <DomainDisplay host={assessment.host} />}
        <View style={styles.findings}>
          {shown.map((finding) => {
            const copy = findingCopy(finding, host);
            return (
              <View
                key={finding.kind}
                style={styles.finding}
                accessible
                accessibilityLabel={[severityWord[finding.severity], copy.title, copy.detail]
                  .filter((part) => part !== undefined)
                  .join('. ')}
              >
                <AppText variant="caption" weight="600" color="secondary">
                  {severityWord[finding.severity]}
                </AppText>
                <AppText variant="callout" weight="600">
                  {copy.title}
                </AppText>
                {copy.detail === undefined ? null : (
                  <AppText variant="footnote" color="secondary">
                    {copy.detail}
                  </AppText>
                )}
              </View>
            );
          })}
        </View>
        <UntrustedText origin={host} maxLength={80}>
          {`Calls itself “${name}” · not verified`}
        </UntrustedText>
        {outcome === 'blocked' ? null : (
          <>
            <Detail label="Account" value={shortAddress(account)} />
            <Detail label="Networks" values={assessment.approvedChains.map(chainName)} />
            <View style={styles.permissions}>
              <AppText variant="subhead" color="secondary">
                It will be able to
              </AppText>
              {permissions.map((permission) => (
                <AppText key={permission} variant="callout">
                  {permission}
                </AppText>
              ))}
            </View>
          </>
        )}
      </View>
    </Sheet>
  );
}

function Detail({ label, value, values }: { label: string; value?: string; values?: string[] }) {
  return (
    <View style={styles.detail}>
      <AppText variant="subhead" color="secondary">
        {label}
      </AppText>
      {(values ?? [value ?? '']).map((text) => (
        <AppText key={text} variant="callout">
          {text}
        </AppText>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  content: { gap: theme.space['4'] },
  findings: { gap: theme.space['3'] },
  finding: { gap: theme.space['0.5'] },
  detail: { gap: theme.space['1'] },
  permissions: { gap: theme.space['1.5'] },
  actions: { gap: theme.space['2'] },
});
