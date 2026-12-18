import { useState, type ReactNode } from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';

import {
  AppText,
  Button,
  HoldButton,
  RiskBadge,
  Sheet,
  Skeleton,
  UntrustedText,
  type RiskLevel,
} from '../../components';
import { ButtonRow } from '../../components/Button';
import { Icon, type IconName } from '../../components/Icon';
import { Identicon } from '../../components/Identicon';
import { ProgressLine } from '../../components/ProgressLine';
import { SectionHeader } from '../../components/SectionHeader';
import { SheetHero } from '../../components/SheetHero';
import { TokenAvatar } from '../../components/TokenAvatar';
import { useSlowOp } from '../../components/useSlowOp';
import { Screen } from '../../screens/Screen';
import { ScreenScroll } from '../../screens/ScreenScroll';
import { theme } from '../../theme';
import { networkLogoOf } from '../../tokens/logos';
import { chainName, knownChainName } from '../chains';
import { isIdnHost } from '../domain';
import { connectCopy, findingCopy, permissions } from '../copy';
import { shortAddress, unicodeHost } from '../format';
import type { ProposalAssessment, ProposalInput } from '../proposal';
import { sanitizeDappText } from '../sanitize';
import { DappLogo } from './DappLogo';

export interface ConnectSheetProps {
  visible: boolean;
  /** Null while the app is still being checked. */
  assessment: ProposalAssessment | null;
  /** Absent while the app is still being checked. */
  proposal?: ProposalInput;
  /** The signing account the session would use. */
  account: string;
  /** The wallet's own name, shown before its address. */
  accountName?: string;
  /** Present when more than one wallet could be used: the row opens the wallet picker. */
  onChangeAccount?: () => void;
  /** Connecting needs the network; offline the way to connect is off and says why. */
  offline?: boolean;
  /** Connects. A caution is held for, a safe app is tapped. */
  onConnect: () => void;
  /** Cancels the proposal. Also what swipe-down and system back do. */
  onCancel: () => void;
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

const permissionIcons: Record<(typeof permissions)[number]['icon'], IconName> = {
  eye: 'eye',
  send: 'send',
  blocked: 'blocked',
};

export function ConnectSheet({
  visible,
  assessment,
  proposal,
  account,
  accountName,
  onChangeAccount,
  offline = false,
  onConnect,
  onCancel,
}: ConnectSheetProps) {
  if (assessment === null || proposal === undefined) {
    return <CheckingSheet visible={visible} onCancel={onCancel} />;
  }
  const host = assessment.host ?? 'unknown';
  const { outcome } = assessment;
  const shown = assessment.findings.filter(
    (finding) => finding.severity !== 'info' || outcome === 'caution',
  );
  const name = sanitizeDappText(proposal.proposer.name, 60);
  const verified =
    outcome === 'safe' && assessment.findings.some((finding) => finding.kind === 'verify_valid');

  const lookalike = assessment.findings.find((finding) => finding.kind === 'lookalike');
  const copied = lookalike === undefined ? undefined : brandOf(lookalike.known);

  const unknownChain = assessment.findings.find((finding) => finding.kind === 'chain_unknown');
  if (outcome === 'blocked' && unknownChain !== undefined) {
    return (
      <UnsupportedNetworkSheet
        visible={visible}
        app={assessment.registrable ?? host}
        host={host}
        chainId={unknownChain.chainId}
        onClose={onCancel}
      />
    );
  }

  const actions =
    outcome === 'safe' ? (
      <ButtonRow>
        <Button
          label={connectCopy.cancel}
          variant="secondary"
          size="lg"
          onPress={onCancel}
          testID="wc-cancel"
        />
        <Button
          label={connectCopy.connect}
          variant="primary"
          size="lg"
          state={offline ? 'disabled' : 'default'}
          {...(offline ? { hint: connectCopy.offline } : {})}
          onPress={onConnect}
          testID="wc-connect"
        />
      </ButtonRow>
    ) : outcome === 'caution' ? (
      <View style={styles.actions}>
        {offline ? (
          <AppText variant="callout" color="secondary" testID="wc-offline">
            {connectCopy.offline}
          </AppText>
        ) : null}
        <HoldButton
          verb={connectCopy.connectVerb}
          label={connectCopy.holdToConnect}
          confirmedLabel={connectCopy.connect}
          onConfirm={onConnect}
          state={offline ? 'disabled' : 'default'}
          testID="wc-connect-anyway"
        />
        <Button
          label={connectCopy.cancel}
          variant="ghost"
          size="md"
          onPress={onCancel}
          testID="wc-cancel"
        />
      </View>
    ) : (
      <View style={styles.actions}>
        <AppText variant="callout" color="secondary" testID="wc-flagged">
          {connectCopy.flagged}
        </AppText>
        <Button
          label={connectCopy.cancel}
          variant="ghost"
          size="md"
          onPress={onCancel}
          testID="wc-cancel"
        />
      </View>
    );

  const idn = assessment.host !== null && isIdnHost(assessment.host);
  const shownAs =
    idn && assessment.host !== null ? sanitizeDappText(unicodeHost(assessment.host), 253) : null;
  return (
    <Modal
      visible={visible}
      animationType="slide"
      onRequestClose={onCancel}
      statusBarTranslucent
      navigationBarTranslucent
    >
      <Screen title={connectCopy.page} leading="close" onBack={onCancel} footer={actions}>
        <ScreenScroll testID="wc-connect-sheet">
          <View style={styles.content}>
            <View style={styles.identity}>
              <DappLogo host={host} size="hero" />
              <AppText variant="title-2" accessibilityRole="header" testID="wc-name">
                {idn ? host : (assessment.registrable ?? host)}
              </AppText>
              {assessment.host === null ? null : (
                <View style={styles.domain} testID="wc-domain-chip">
                  <Icon
                    name="lock"
                    size={theme.size['icon-sm']}
                    color={theme.color.text.secondary}
                  />
                  <AppText variant="subhead" weight="500" color="secondary" testID="wc-domain">
                    {assessment.host}
                  </AppText>
                </View>
              )}
              {shownAs === null ? null : (
                <AppText variant="footnote" color="secondary" style={styles.centred}>
                  {`Shown as ${host}. Its letters look like: ${shownAs}`}
                </AppText>
              )}
              <RiskBadge
                level={copied === undefined ? riskOf[outcome] : 'high'}
                {...(copied === undefined
                  ? verified
                    ? { label: connectCopy.verified }
                    : {}
                  : { label: connectCopy.copies(copied) })}
              />
            </View>
            {outcome === 'blocked' ? null : (
              <AppText variant="callout" color="secondary">
                {connectCopy.intro}
              </AppText>
            )}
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
              {connectCopy.callsItself(name)}
            </UntrustedText>
            {outcome === 'blocked' ? null : (
              <>
                <View style={styles.card}>
                  <Line
                    label={connectCopy.account}
                    value={
                      accountName === undefined
                        ? shortAddress(account)
                        : `${sanitizeDappText(accountName, 24)} · ${shortAddress(account)}`
                    }
                    {...(onChangeAccount === undefined ? {} : { onPress: onChangeAccount })}
                    lead={
                      <Identicon
                        address={account}
                        size={theme.size['avatar-token'] - theme.space['2']}
                      />
                    }
                  />
                  {assessment.approvedChains.map((chain, index) => (
                    <Line
                      key={chain}
                      label={index === 0 ? connectCopy.network : ''}
                      value={chainName(chain)}
                      lead={<NetworkMark chain={chain} />}
                    />
                  ))}
                </View>
                <View>
                  <SectionHeader title={connectCopy.ableTo} />
                  {permissions.map((permission) => (
                    <View key={permission.text} style={styles.permission}>
                      <Icon
                        name={permissionIcons[permission.icon]}
                        size={theme.size['icon-md']}
                        color={theme.color.text.primary}
                      />
                      <AppText variant="callout" color="secondary" style={styles.permissionText}>
                        {permission.text}
                      </AppText>
                    </View>
                  ))}
                </View>
              </>
            )}
          </View>
        </ScreenScroll>
      </Screen>
    </Modal>
  );
}

/** "uniswap.org" reads as "Uniswap" in the chip, the way people say it. */
function brandOf(domain: string): string {
  const first = domain.split('.')[0] ?? domain;
  return first.charAt(0).toUpperCase() + first.slice(1);
}

/** The app asked for a network Vigil does not know: nothing was connected and nothing was shared. */
function UnsupportedNetworkSheet({
  visible,
  app,
  host,
  chainId,
  onClose,
}: {
  visible: boolean;
  app: string;
  host: string;
  chainId: number | null;
  onClose: () => void;
}) {
  const known = chainId === null ? null : knownChainName(chainId);
  const title = connectCopy.unsupportedTitle(app);
  return (
    <Sheet
      visible={visible}
      bare
      title={title}
      onDismiss={onClose}
      testID="wc-connect-sheet"
      actions={
        <Button
          label={connectCopy.ok}
          variant="primary"
          size="lg"
          onPress={onClose}
          testID="wc-cancel"
        />
      }
    >
      <SheetHero
        lead={<DappLogo host={host} size="hero" />}
        title={title}
        body={connectCopy.unsupportedBody(known)}
      />
    </Sheet>
  );
}

/** The card shape on screen while Vigil looks at the app, so the real one replaces it in place. */
function CheckingSheet({ visible, onCancel }: { visible: boolean; onCancel: () => void }) {
  const [attempt, setAttempt] = useState(0);
  const phase = useSlowOp({ running: visible, attempt });
  return (
    <Sheet
      visible={visible}
      title={connectCopy.checking}
      detent="large"
      onDismiss={onCancel}
      actions={
        <Button
          label={connectCopy.cancel}
          variant="ghost"
          size="md"
          onPress={onCancel}
          testID="wc-cancel"
        />
      }
      testID="wc-connect-sheet"
    >
      <View style={styles.content} testID="wc-checking">
        <Skeleton width="100%" height={theme.size['row-min'] * 2} radius="lg" />
        <ProgressLine
          phase={phase}
          words={connectCopy.checking}
          stuckWords={connectCopy.checkingStuck}
          actions={[
            {
              label: connectCopy.keepWaiting,
              onPress: () => {
                setAttempt((value) => value + 1);
              },
            },
            { label: connectCopy.cancel, onPress: onCancel },
          ]}
        />
      </View>
    </Sheet>
  );
}

function NetworkMark({ chain }: { chain: number }) {
  const logo = networkLogoOf(chain);
  return (
    <TokenAvatar symbol={chainName(chain)} size="sm" {...(logo === undefined ? {} : { logo })} />
  );
}

function Line({
  label,
  value,
  lead,
  onPress,
}: {
  label: string;
  value: string;
  lead?: ReactNode;
  onPress?: () => void;
}) {
  const content = (
    <>
      {lead}
      <AppText variant="headline" style={styles.lineLabel}>
        {label}
      </AppText>
      <AppText variant="callout" weight="600">
        {value}
      </AppText>
    </>
  );
  if (onPress === undefined) return <View style={styles.line}>{content}</View>;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}, ${value}`}
      accessibilityHint={connectCopy.changeAccountHint}
      hitSlop={theme.space['2']}
      onPress={onPress}
      style={[styles.line, styles.pressable]}
      testID="connect-account"
    >
      {content}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  content: { gap: theme.space['4'] },
  identity: { alignItems: 'center', gap: theme.space['2.5'], paddingTop: theme.space['4'] },
  domain: {
    alignItems: 'center',
    backgroundColor: theme.color.background['surface-1'],
    borderRadius: theme.radius.full,
    flexDirection: 'row',
    gap: theme.space['1.5'],
    paddingHorizontal: theme.space['3'],
    paddingVertical: theme.space['1.5'],
  },
  centred: { textAlign: 'center' },
  lineLabel: { flex: 1 },
  pressable: { minHeight: theme.size['row-min'] },
  findings: { gap: theme.space['3'] },
  finding: { gap: theme.space['0.5'] },
  card: {
    backgroundColor: theme.color.background['surface-1'],
    borderRadius: theme.radius.lg,
    paddingHorizontal: theme.space['4'],
    paddingVertical: theme.space['2'],
  },
  line: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: theme.size['touch-min-ios'],
  },
  permission: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: theme.space['3'],
    minHeight: theme.size['touch-min-ios'],
  },
  permissionText: { flex: 1 },
  actions: { gap: theme.space['2'] },
});
