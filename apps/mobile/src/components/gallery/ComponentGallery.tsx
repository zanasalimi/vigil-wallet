import { useState, type ReactNode } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { theme } from '../../theme';
import {
  ActionTile,
  AppText,
  Banner,
  BannerStack,
  Button,
  EmptyState,
  PermissionState,
  QrCode,
  RoleChip,
  WalletChip,
  walletChipKinds,
  SegmentedControl,
  Switch,
  UnderlineTabs,
  VaultRowCard,
  GuardianMark,
  HoldButton,
  Row,
  Sheet,
  Skeleton,
  TextField,
  Toast,
  bannerVariants,
  buttonSizes,
  buttonStates,
  buttonVariants,
  guardianMoods,
  guardianSizes,
  holdButtonSizes,
  holdButtonStates,
  holdButtonVariants,
  permissionVariants,
  rowStates,
  rowVariants,
  sheetDetents,
  textFieldStates,
  toastAppearances,
  vaultRoles,
  vaultRowStates,
  type SheetDetent,
  type ToastAppearance,
} from '..';

const noop = () => undefined;

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={styles.section}>
      <AppText variant="title-2" accessibilityRole="header">
        {title}
      </AppText>
      {children}
    </View>
  );
}

function Caption({ children }: { children: string }) {
  return (
    <AppText variant="caption" color="tertiary">
      {children}
    </AppText>
  );
}

function Swatch({ children }: { children: ReactNode }) {
  return <View style={styles.swatch}>{children}</View>;
}

function ButtonSection() {
  return (
    <Section title="Button">
      {buttonVariants.map((variant) => (
        <Swatch key={variant}>
          <Caption>{variant}</Caption>
          {buttonStates.map((state) =>
            buttonSizes.map((size) => (
              <Button
                key={`${state}-${size}`}
                label={`Button ${variant}`}
                variant={variant}
                size={size}
                state={state}
                width={size === 'sm' ? 'auto' : 'full'}
                onPress={noop}
              />
            )),
          )}
        </Swatch>
      ))}
    </Section>
  );
}

function HoldSection() {
  const [confirmations, setConfirmations] = useState(0);
  return (
    <Section title="Hold to confirm">
      <Caption>{`Confirmed ${String(confirmations)} times`}</Caption>
      {holdButtonVariants.map((variant) =>
        holdButtonStates.map((state) =>
          holdButtonSizes.map((size) => (
            <Swatch key={`${variant}-${state}-${size}`}>
              <Caption>{`${variant} ${size} ${state}`}</Caption>
              <HoldButton
                variant={variant}
                size={size}
                state={state}
                onConfirm={() => {
                  setConfirmations((count) => count + 1);
                }}
              />
            </Swatch>
          )),
        ),
      )}
    </Section>
  );
}

function RowSection() {
  const [checked, setChecked] = useState(true);
  return (
    <Section title="Row">
      {rowVariants.map((variant) =>
        rowStates.map((state) => (
          <Swatch key={`${variant}-${state}`}>
            <Caption>{`Row ${variant} ${state}`}</Caption>
            <Row
              variant={variant}
              state={state}
              title={variant === 'contact' ? 'Mum' : 'Ether'}
              subtitle={variant === 'contact' ? '0x1234\u2026abcd' : 'Ethereum'}
              leading={
                <Skeleton
                  width={theme.size['avatar-token']}
                  height={theme.size['avatar-token']}
                  radius="full"
                />
              }
              {...(variant === 'token' || variant === 'transaction' || variant === 'approval'
                ? {
                    value: variant === 'approval' ? 'Unlimited' : '1.25 ETH',
                    subValue: variant === 'approval' ? '3 days ago' : '$4,250.00',
                    valueTone: variant === 'approval' ? ('danger' as const) : ('default' as const),
                  }
                : {})}
              {...(variant === 'setting'
                ? { control: 'switch' as const, checked, onCheckedChange: setChecked }
                : {})}
              {...(variant === 'approval' ? { onRevoke: noop } : {})}
              onPress={noop}
            />
          </Swatch>
        )),
      )}
    </Section>
  );
}

function FieldSection() {
  const [value, setValue] = useState('');
  return (
    <Section title="Text field">
      {textFieldStates.map((state) => (
        <TextField
          key={state}
          label={`Field ${state}`}
          value={state === 'filled' || state === 'disabled' ? '0x1234abcd' : value}
          onChangeText={setValue}
          placeholder="Address or ENS"
          helper="Paste or scan"
          state={state}
          {...(state === 'error' ? { error: 'That is not a valid address.' } : {})}
          trailing={<Text style={styles.accessory}>Paste</Text>}
        />
      ))}
    </Section>
  );
}

function BannerSection() {
  return (
    <Section title="Banner">
      {bannerVariants.map((variant) => (
        <Banner
          key={variant}
          variant={variant}
          title={`Banner ${variant}`}
          message="One line that says what to do next."
          actionLabel="Open"
          onAction={noop}
        />
      ))}
    </Section>
  );
}

function SelectionSection() {
  const [range, setRange] = useState('1d');
  const [tab, setTab] = useState('tokens');
  const [on, setOn] = useState(true);
  const ranges = ['1h', '1d', '1w', '1m', '1y'].map((key) => ({ key, label: key.toUpperCase() }));
  return (
    <Section title="Selection">
      <SegmentedControl label="Range" options={ranges} value={range} onChange={setRange} />
      <UnderlineTabs
        label="View"
        tabs={[
          { key: 'tokens', label: 'Tokens' },
          { key: 'activity', label: 'Activity' },
        ]}
        value={tab}
        onChange={setTab}
      />
      <Switch label="Alerts" value={on} onValueChange={setOn} testID="gallery-switch" />
      <View style={styles.tiles}>
        <ActionTile label="Send" icon="send" variant="primary" />
        <ActionTile label="Receive" icon="receive" badge={2} />
        <ActionTile label="Scan" icon="scan" state="disabled" />
      </View>
    </Section>
  );
}

function VaultSection() {
  return (
    <Section title="Vaults">
      {vaultRoles.map((role) => (
        <RoleChip key={role} role={role} testID={`gallery-role-${role}`} />
      ))}
      {walletChipKinds.map((kind) => (
        <WalletChip
          key={kind}
          name={kind === 'derived' ? 'Main' : 'Old key'}
          address="0x71C90e3a8F21bD4c7709Ab1e44e2b9d05c7e8a3F"
          kind={kind}
          testID={`gallery-wallet-${kind}`}
        />
      ))}
      {vaultRowStates.map((state) => (
        <VaultRowCard
          key={state}
          name="Ana's vault"
          role="guardian"
          status="Guarding since March"
          statusIcon="shieldCheck"
          statusWord="Watching"
          waiting={state === 'default' ? 2 : 0}
          state={state}
          testID={`gallery-vault-${state}`}
        />
      ))}
    </Section>
  );
}

function StatesSection() {
  return (
    <Section title="Empty and permission">
      <EmptyState title="No approvals yet" body="Approvals you give to apps will appear here." />
      {permissionVariants.map((variant) => (
        <PermissionState key={variant} variant={variant} onAction={noop} onAlternative={noop} />
      ))}
      <BannerStack
        banners={[
          { id: 'info', variant: 'info', title: 'Info', message: 'Lowest priority.' },
          { id: 'danger', variant: 'danger', title: 'Danger', message: 'Shown first.' },
        ]}
      />
      <QrCode value="0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed" label="QR code of your address" />
    </Section>
  );
}

function GuardianSection() {
  return (
    <Section title="Guardian mark">
      <View style={styles.guardians}>
        {guardianMoods.map((mood) => (
          <GuardianMark key={mood} mood={mood} size="md" testID={`gallery-guardian-${mood}`} />
        ))}
      </View>
      <View style={styles.guardians}>
        {guardianSizes.map((size) => (
          <GuardianMark key={size} size={size} decorative />
        ))}
      </View>
    </Section>
  );
}

function SkeletonSection() {
  return (
    <Section title="Skeleton">
      <Skeleton width="100%" height={theme.size['row-min']} radius="md" />
      <Skeleton width="60%" height={theme.space['4']} />
    </Section>
  );
}

function ToastSection() {
  const [appearance, setAppearance] = useState<ToastAppearance | null>(null);
  return (
    <Section title="Toast">
      {toastAppearances.map((name) => (
        <Button
          key={name}
          label={name === 'capsule' ? 'Show toast' : 'Show snackbar'}
          variant="secondary"
          size="md"
          onPress={() => {
            setAppearance(name);
          }}
        />
      ))}
      <Toast
        visible={appearance !== null}
        appearance={appearance ?? 'capsule'}
        message="Address copied"
        {...(appearance === 'snackbar' ? { actionLabel: 'Undo', onAction: noop } : {})}
        onDismiss={() => {
          setAppearance(null);
        }}
      />
    </Section>
  );
}

function SheetSection() {
  const [detent, setDetent] = useState<SheetDetent | null>(null);
  const [step, setStep] = useState(0);
  return (
    <Section title="Sheet">
      {sheetDetents.map((name) => (
        <Button
          key={name}
          label={name === 'content' ? 'Open sheet' : `Open ${name} sheet`}
          variant="secondary"
          size="md"
          onPress={() => {
            setStep(0);
            setDetent(name);
          }}
        />
      ))}
      <Sheet
        visible={detent !== null}
        detent={detent ?? 'content'}
        title="Speed up"
        step={step}
        onDismiss={() => {
          setDetent(null);
        }}
        actions={
          <Button
            label={step === 0 ? 'Next' : 'Confirm'}
            size="md"
            onPress={() => {
              if (step === 0) setStep(1);
              else setDetent(null);
            }}
          />
        }
      >
        <AppText>{step === 0 ? 'Choose a gas option.' : 'Review the exact cost.'}</AppText>
      </Sheet>
    </Section>
  );
}

/** Every component in every variant and state, for review on a device. Development builds only. */
export function ComponentGallery() {
  return (
    <SafeAreaView style={styles.screen} edges={['top', 'bottom', 'left', 'right']}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.content}
      >
        <AppText variant="title-1">Components</AppText>
        <ButtonSection />
        <HoldSection />
        <RowSection />
        <FieldSection />
        <BannerSection />
        <SelectionSection />
        <VaultSection />
        <StatesSection />
        <GuardianSection />
        <SkeletonSection />
        <ToastSection />
        <SheetSection />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.color.background.canvas },
  content: {
    gap: theme.space['section-gap'],
    padding: theme.space['screen-gutter'],
    paddingBottom: theme.space['12'],
  },
  section: { gap: theme.space['3'] },
  swatch: { gap: theme.space['2'] },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.space['2'] },
  guardians: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: theme.space['4'],
  },
  accessory: { color: theme.color.text.secondary },
});
