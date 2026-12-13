import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { isAddress, type Address } from 'viem';

import { diffAddresses } from '../../address/address';
import { Announce } from '../../components/Announce';
import { liveRegion } from '../../components/a11y';
import { AddressText } from '../../components/AddressText';
import { AppText } from '../../components/AppText';
import { Badge } from '../../components/Badge';
import { Button } from '../../components/Button';
import { Checkbox } from '../../components/Checkbox';
import { Monogram } from '../../components/Monogram';
import { Row } from '../../components/Row';
import { SectionHeader } from '../../components/SectionHeader';
import { TextField } from '../../components/TextField';
import { copy } from '../../copy/copy';
import type { RecipientState } from '../../send/useRecipient';
import { useStore } from '../../store/store';
import { theme } from '../../theme';
import { useWallet } from '../../wallet/context';

export interface RecipientStepProps {
  text: string;
  onChangeText: (text: string) => void;
  state: RecipientState;
  chainName: string;
  /** Something about the scanned code the person must see before continuing. */
  notice?: string;
  onScan: () => void;
  onPaste: () => void;
  /** Text that arrived in the field in one step, which is how a system paste looks. */
  onTextPasted: (text: string) => void;
  onContinue: () => void;
}

type Ready = Extract<RecipientState, { kind: 'ready' }>;

function statusLine(state: Ready, chainName: string) {
  const status = state.status;
  switch (status.kind) {
    case 'blocked':
      return {
        tone: 'danger' as const,
        text: status.reason === 'burn' ? copy.send.burn : copy.send.tokenContract('token'),
      };
    case 'clipboard-mismatch':
      return { tone: 'danger' as const, text: copy.send.clipboardTitle };
    case 'similar':
      return { tone: 'danger' as const, text: copy.send.lookalikeTitle(status.of.label) };
    case 'ens-changed':
      return { tone: 'danger' as const, text: copy.send.nameChanged(status.name) };
    case 'contract':
      return { tone: 'warning' as const, text: copy.send.contract };
    case 'delegated':
      return { tone: 'warning' as const, text: copy.send.delegated };
    case 'own':
      return { tone: 'neutral' as const, text: copy.send.ownAccount(status.name) };
    case 'known':
      return { tone: 'safe' as const, text: copy.send.knownAddress(status.name, status.times) };
    case 'new':
      return {
        tone: 'warning' as const,
        text:
          state.chainRecordMissing && state.name !== null
            ? copy.send.chainRecordMissing(state.name, chainName)
            : copy.send.newAddress,
      };
  }
}

function problemText(
  state: Extract<RecipientState, { kind: 'typo' | 'invalid' | 'name-problem' }>,
) {
  if (state.kind === 'typo') return copy.send.typo;
  if (state.kind === 'invalid') return copy.send.notAddress;
  switch (state.problem.kind) {
    case 'unusual':
      return copy.send.unusualName;
    case 'no-address':
      return copy.send.nameHasNoAddress(state.problem.name);
    case 'unconfirmed':
      return copy.send.nameUnconfirmed;
  }
}

/** The typed address over the one it imitates, with the differing characters marked by an underline. */
function SimilarDiff({ typed, of }: { typed: Address; of: string }) {
  return (
    <View style={styles.diff}>
      <AddressText address={typed} marks={diffAddresses(typed, of)} testID="diff-typed" />
      <AddressText address={of} marks={diffAddresses(of, typed)} testID="diff-known" />
    </View>
  );
}

/** One character added or removed anywhere: what typing, backspace or a keyboard suggestion does. */
function isSingleCharacterEdit(before: string, after: string): boolean {
  if (Math.abs(before.length - after.length) !== 1) return false;
  const [short, long] = before.length < after.length ? [before, after] : [after, before];
  let at = 0;
  while (at < short.length && short[at] === long[at]) at += 1;
  return short.slice(at) === long.slice(at + 1);
}

/**
 * The keyboard's own paste never goes through the Paste button. More than one character
 * arriving at once is a paste whatever it looks like, because a name can stand in for a copied
 * address just as well. A whole address that replaces the text in place is one too.
 */
function looksPasted(before: string, after: string): boolean {
  if (after.length - before.length > 1) return true;
  return isAddress(after.trim(), { strict: false }) && !isSingleCharacterEdit(before, after);
}

export function RecipientStep({
  text,
  onChangeText,
  state,
  chainName,
  notice,
  onScan,
  onPaste,
  onTextPasted,
  onContinue,
}: RecipientStepProps) {
  const wallet = useWallet();
  const contacts = useStore(wallet.persona, (data) => data.contacts);
  const [checked, setChecked] = useState(false);
  const ready = state.kind === 'ready' ? state : null;
  const line = ready === null ? null : statusLine(ready, chainName);
  const problem =
    state.kind === 'typo' || state.kind === 'invalid' || state.kind === 'name-problem'
      ? problemText(state)
      : undefined;
  const similar = ready?.status.kind === 'similar' ? ready.status : null;
  const mismatch = ready?.status.kind === 'clipboard-mismatch' ? ready.status : null;
  const canContinue = ready !== null && ready.canContinue && (!ready.acknowledgement || checked);
  const continueBlocker =
    ready === null
      ? copy.send.continueNeedsRecipient
      : ready.acknowledgement && !checked
        ? copy.send.continueNeedsTick
        : (line?.text ?? copy.send.continueNeedsRecipient);
  // Only a failed two-source code check turns Continue off for an address that is not blocked.
  const unverified = ready !== null && !ready.canContinue && ready.status.kind !== 'blocked';

  return (
    <View style={styles.step}>
      <TextField
        label={copy.send.to}
        value={text}
        onChangeText={(next) => {
          setChecked(false);
          if (looksPasted(text, next)) onTextPasted(next);
          onChangeText(next);
        }}
        placeholder={copy.send.placeholder}
        autoCapitalize="none"
        autoCorrect={false}
        {...(problem === undefined ? {} : { error: problem })}
        trailing={
          <View style={styles.accessories}>
            <Button variant="ghost" size="sm" label={copy.send.paste} onPress={onPaste} />
            <Button variant="ghost" size="sm" label={copy.send.scan} onPress={onScan} />
          </View>
        }
        testID="send-recipient-input"
      />

      {notice === undefined ? null : (
        <AppText variant="footnote" accessibilityLiveRegion="polite" testID="send-token-notice">
          {notice}
        </AppText>
      )}

      {state.kind === 'looking-up' ? (
        <AppText variant="footnote" color="secondary">
          {copy.send.lookingUp}
        </AppText>
      ) : null}

      {ready !== null && line !== null ? (
        <View style={styles.status} {...liveRegion('polite')}>
          <Announce message={line.text} />
          <Badge
            variant={line.tone}
            label={line.tone === 'danger' ? 'Check this' : line.tone === 'safe' ? 'Known' : 'Note'}
          />
          <AppText variant="footnote" testID="recipient-status">
            {line.text}
          </AppText>
        </View>
      ) : null}

      {unverified ? (
        <AppText variant="footnote" color="secondary" testID="recipient-unverified">
          {copy.send.unverified}
        </AppText>
      ) : null}

      {ready !== null && similar !== null ? (
        <>
          <AppText variant="footnote" color="secondary">
            {copy.send.lookalikeBody}
          </AppText>
          <SimilarDiff typed={ready.address} of={similar.of.address} />
          <Checkbox
            label={copy.send.lookalikeCheck}
            checked={checked}
            onChange={setChecked}
            testID="send-lookalike-check"
          />
        </>
      ) : null}

      {ready !== null && mismatch !== null ? (
        <>
          <AppText variant="footnote" color="secondary">
            {copy.send.clipboardBody}
          </AppText>
          <View style={styles.diff}>
            <AppText variant="caption" color="secondary">
              {copy.send.clipboardCopied}
            </AppText>
            <AddressText
              address={mismatch.copied}
              marks={diffAddresses(mismatch.copied, ready.address)}
              testID="clipboard-copied"
            />
            <AppText variant="caption" color="secondary">
              {copy.send.clipboardPasted}
            </AppText>
            <AddressText
              address={ready.address}
              marks={diffAddresses(ready.address, mismatch.copied)}
              testID="clipboard-pasted"
            />
          </View>
          <Button
            variant="secondary"
            size="md"
            label={copy.send.clipboardUseCopied}
            onPress={() => {
              setChecked(false);
              onChangeText(mismatch.copied);
            }}
            testID="clipboard-use-copied"
          />
          <Checkbox
            label={copy.send.clipboardCheck}
            checked={checked}
            onChange={setChecked}
            testID="send-clipboard-check"
          />
        </>
      ) : null}

      {ready !== null && ready.name !== null ? (
        <AddressText address={ready.address} testID="resolved-address" />
      ) : null}

      {state.kind === 'empty' && contacts.length > 0 ? (
        <View>
          <SectionHeader title={copy.send.addressBook} />
          {contacts.map((contact) => (
            <Row
              key={contact.address}
              variant="contact"
              title={contact.name}
              leading={<Monogram name={contact.name} />}
              subtitle={`${contact.address.slice(0, 6)}\u2026${contact.address.slice(-4)}`}
              onPress={() => {
                onChangeText(contact.address);
              }}
            />
          ))}
        </View>
      ) : null}

      <Button
        label={copy.send.continue}
        state={canContinue ? 'default' : 'disabled'}
        {...(canContinue ? {} : { hint: continueBlocker })}
        onPress={onContinue}
        testID="send-continue"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  step: { gap: theme.space['4'] },
  accessories: { flexDirection: 'row' },
  status: { gap: theme.space['2'] },
  diff: { gap: theme.space['2'] },
});
