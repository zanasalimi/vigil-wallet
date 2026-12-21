import { useEffect, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { getAddress, isAddress, type Address } from 'viem';

import { diffAddresses } from '../../address/address';
import { Announce } from '../../components/Announce';
import { liveRegion } from '../../components/a11y';
import { AddressText } from '../../components/AddressText';
import { AppText } from '../../components/AppText';
import { ResultLine } from '../../components/ResultLine';
import { Button } from '../../components/Button';
import { Checkbox } from '../../components/Checkbox';
import { Enter } from '../../components/Enter';
import { Icon } from '../../components/Icon';
import { Identicon } from '../../components/Identicon';
import { identiconSizes, recipientHintHeight } from '../../components/metrics';
import { ProgressLine } from '../../components/ProgressLine';
import { Row } from '../../components/Row';
import { SectionHeader } from '../../components/SectionHeader';
import { Spinner } from '../../components/Spinner';
import { FieldButton, TextField } from '../../components/TextField';
import { slowOpTimeouts } from '../../components/slowOp';
import { useSlowOp } from '../../components/useSlowOp';
import { sendCopy } from '../../copy/send';
import type { RecentPerson } from '../../send/recents';
import type { RecipientState } from '../../send/useRecipient';
import { theme } from '../../theme';

export interface RecipientStepProps {
  text: string;
  onChangeText: (text: string) => void;
  /** Text chosen from a list rather than typed or pasted, so there is nothing to compare with the clipboard. */
  onTextPicked: (text: string) => void;
  state: RecipientState;
  chainName: string;
  /** Something about the scanned code the person must see before continuing. */
  notice?: string;
  /** Up to five people this account sent to, newest first. */
  recents: readonly RecentPerson[];
  /** `sends` is how often this account has sent to them, shown as the row's second line. */
  contacts: readonly { name: string; address: string; sends?: number; note?: string }[];
  offline: boolean;
  onPaste: () => void;
  /** Text that arrived in the field in one step, which is how a system paste looks. */
  onTextPasted: (text: string) => void;
  onContinue: () => void;
  /** Asks for the two-source check again, when it could not be completed. */
  onRetryCheck: () => void;
  /** Opens a saved contact for editing. Without it the address book is read only. */
  onEditContact?: (address: string) => void;
}

type Ready = Extract<RecipientState, { kind: 'ready' }>;

type Tone = 'info' | 'warning' | 'danger';

interface Line {
  tone: Tone;
  title: string;
  message: string;
}

/** The kit writes every address in checksum case; stored ones may be lower case. */
function checksummed(address: string): string {
  return isAddress(address, { strict: false }) ? getAddress(address) : address;
}

function shortAddress(address: string): string {
  const shown = checksummed(address);
  return `${shown.slice(0, 6)}\u2026${shown.slice(-4)}`;
}

/** The inline row for what is known about the recipient, or null when it is good news. */
function lineFor(state: Ready): Line | null {
  const status = state.status;
  switch (status.kind) {
    case 'blocked':
      // A different lead and icon from the yellow warnings: this one cannot be sent past, and
      // that must not depend on colour alone.
      return {
        tone: 'danger',
        title: sendCopy.status.blockedTitle,
        message:
          status.reason === 'burn' ? sendCopy.status.burn : sendCopy.status.tokenContract('token'),
      };
    case 'clipboard-mismatch':
      return {
        tone: 'warning',
        title: sendCopy.checks.caution,
        message: sendCopy.status.clipboard,
      };
    case 'similar':
      return {
        tone: 'danger',
        title: sendCopy.status.lookalike(status.of.label),
        message: sendCopy.status.lookalikeBody(shortAddress(status.of.address)),
      };
    case 'ens-changed':
      return {
        tone: 'warning',
        title: sendCopy.checks.caution,
        message: sendCopy.status.nameChanged(status.name),
      };
    case 'contract':
      return { tone: 'warning', title: sendCopy.checks.caution, message: sendCopy.status.contract };
    case 'delegated':
      return {
        tone: 'warning',
        title: sendCopy.checks.caution,
        message: sendCopy.status.delegated,
      };
    case 'own':
      return {
        tone: 'info',
        title: status.name,
        message:
          status.role === 'other'
            ? sendCopy.status.own.other(status.name)
            : sendCopy.status.own[status.role],
      };
    case 'new':
      return {
        tone: 'warning',
        title: sendCopy.status.first,
        message: sendCopy.status.firstHint,
      };
    case 'known':
      return null;
  }
}

function problemText(
  state: Extract<RecipientState, { kind: 'typo' | 'invalid' | 'name-problem' }>,
): string {
  if (state.kind === 'typo') return sendCopy.status.typo;
  if (state.kind === 'invalid') return sendCopy.status.invalid;
  switch (state.problem.kind) {
    case 'unusual':
      return sendCopy.status.unusualName;
    case 'no-address':
      return sendCopy.status.nameNotFound;
    case 'unconfirmed':
      return sendCopy.status.nameUnconfirmed;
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
  onTextPicked,
  state,
  notice,
  recents,
  contacts,
  offline,
  onPaste,
  onTextPasted,
  onContinue,
  onRetryCheck,
  onEditContact,
}: RecipientStepProps) {
  const [checked, setChecked] = useState(false);
  const [editing, setEditing] = useState(false);
  const ready = state.kind === 'ready' ? state : null;
  const line = ready === null ? null : lineFor(ready);
  const isRawAddress = isAddress(text.trim(), { strict: false });
  // Only a name is looked up by name; an address, such as a tapped recent, is just being read.
  const lookingUp = state.kind === 'looking-up' && !isRawAddress;
  // Reading an address's code can take a few seconds or retry; the area must never go blank.
  const checkingAddress = state.kind === 'looking-up' && isRawAddress;
  const phase = useSlowOp({ running: lookingUp, timeoutMs: slowOpTimeouts.chainRead });
  // A name needs the network; a pasted address does not.
  const needsNetwork = offline && text.trim() !== '' && !isRawAddress;
  const problem =
    state.kind === 'typo' || state.kind === 'invalid' || state.kind === 'name-problem'
      ? problemText(state)
      : undefined;
  const similar = ready?.status.kind === 'similar' ? ready.status : null;
  const mismatch = ready?.status.kind === 'clipboard-mismatch' ? ready.status : null;
  const canContinue = ready !== null && ready.canContinue && (!ready.acknowledgement || checked);
  const continueBlocker =
    ready === null
      ? sendCopy.needsRecipient
      : ready.acknowledgement && !checked
        ? sendCopy.needsTick
        : (line?.message ?? sendCopy.needsRecipient);
  // Only a failed two-source code check turns Continue off for an address that is not blocked.
  const unverified = ready !== null && !ready.canContinue && ready.status.kind !== 'blocked';
  const known = ready?.status.kind === 'known' ? ready.status : null;
  // Someone already in the book or the history is the one case with nothing to read first, so
  // picking, typing or pasting them moves on by itself. Anything with a warning keeps a button.
  const [wantsOn, setWantsOn] = useState(false);
  // The state follows the text one render late, so it only counts when it is about this text.
  const typed = text.trim().toLowerCase();
  const current =
    ready !== null &&
    (typed === ready.address.toLowerCase() || typed === ready.name?.toLowerCase());
  const goesOn = known !== null && canContinue && current;
  useEffect(() => {
    if (!wantsOn || !goesOn) return;
    setWantsOn(false);
    onContinue();
  }, [wantsOn, goesOn]);
  const listed = recents.length > 0;
  const idle = text.trim() === '' && state.kind === 'empty';
  // The kit lists each person once, so the book holds only the contacts not already in Recent.
  const recentKeys = new Set(recents.map((person) => person.address.toLowerCase()));
  const savedName = (address: string): string | undefined =>
    contacts.find((contact) => contact.address.toLowerCase() === address.toLowerCase())?.name;
  // A saved person opens for editing on a long press wherever they are listed.
  const editShortcut = (address: string) => {
    const name = savedName(address);
    return onEditContact === undefined || name === undefined
      ? {}
      : {
          onLongPress: () => {
            onEditContact(address);
          },
          longPressLabel: sendCopy.contacts.editContact(name),
        };
  };
  const bookOnly = contacts.filter((contact) => !recentKeys.has(contact.address.toLowerCase()));
  // Without book rows there is nothing to edit, and the next contact saved should not arrive in edit mode.
  const bookEmpty = bookOnly.length === 0;
  useEffect(() => {
    if (bookEmpty) setEditing(false);
  }, [bookEmpty]);

  return (
    <View style={styles.step}>
      <View style={styles.field}>
        <TextField
          label={sendCopy.field.label}
          value={text}
          onChangeText={(next) => {
            setChecked(false);
            setWantsOn(true);
            if (looksPasted(text, next)) onTextPasted(next);
            onChangeText(next);
          }}
          placeholder={sendCopy.field.placeholder}
          autoCapitalize="none"
          autoCorrect={false}
          // Keeps the keyboard from learning addresses or offering them back as suggestions.
          {...(Platform.OS === 'android' ? { keyboardType: 'visible-password' as const } : {})}
          {...(problem === undefined ? {} : { error: problem })}
          icon="search"
          ellipsizeIdle
          trailing={
            <FieldButton
              icon="clipboard"
              label={sendCopy.field.paste}
              onPress={() => {
                setWantsOn(true);
                onPaste();
              }}
            />
          }
          testID="send-recipient-input"
        />

        {notice === undefined ? null : (
          <AppText variant="footnote" accessibilityLiveRegion="polite" testID="send-token-notice">
            {notice}
          </AppText>
        )}

        {idle ? (
          <View style={styles.hint} testID="send-recipient-hint">
            <AppText variant="footnote" color="tertiary">
              {sendCopy.status.idle}
            </AppText>
          </View>
        ) : null}

        {needsNetwork ? (
          <AppText
            variant="callout"
            color="secondary"
            style={styles.meta}
            testID="send-name-offline"
          >
            {sendCopy.lookup.offline}
          </AppText>
        ) : null}

        {lookingUp && !needsNetwork && phase !== 'explain' && phase !== 'stuck' ? (
          <View style={styles.looking} testID="send-looking-up">
            <Spinner size={theme.size['icon-md']} />
            <AppText variant="callout" color="secondary">
              {sendCopy.lookup.working}
            </AppText>
          </View>
        ) : null}
        {checkingAddress ? (
          <View style={styles.looking} testID="send-checking-address" {...liveRegion('polite')}>
            <Spinner size={theme.size['icon-md']} />
            <AppText variant="callout" color="secondary">
              {sendCopy.lookup.checking}
            </AppText>
          </View>
        ) : null}
        {lookingUp ? (
          <ProgressLine
            phase={phase}
            words={sendCopy.lookup.explain}
            stuckWords={sendCopy.lookup.stuck}
            align="start"
            testID="send-lookup-progress"
          />
        ) : null}

        {known !== null && ready !== null ? (
          <View style={styles.result} testID="recipient-status" {...liveRegion('polite')}>
            <Announce message={sendCopy.status.known(known.name, known.times)} />
            <AppText variant="callout" style={styles.grow}>
              {sendCopy.status.known(known.name, known.times)}
            </AppText>
            <Icon name="check" size={theme.size['icon-md']} color={theme.color.status.safe} />
          </View>
        ) : null}
      </View>

      {line === null ? null : (
        <View style={styles.notice}>
          <ResultLine
            tone={line.tone}
            title={line.title}
            message={line.message}
            icon={
              ready?.status.kind === 'blocked'
                ? 'blocked'
                : ready?.status.kind === 'new'
                  ? 'user'
                  : line.tone === 'info'
                    ? 'info'
                    : 'alert'
            }
            testID="recipient-status"
          />
        </View>
      )}

      {ready?.status.kind === 'new' ? (
        <AppText
          variant="subhead"
          color="secondary"
          style={styles.explain}
          testID="recipient-first-explain"
        >
          {sendCopy.status.firstExplain}
        </AppText>
      ) : null}

      {unverified ? (
        <View style={styles.unverified}>
          <AppText
            variant="footnote"
            color="secondary"
            style={styles.grow}
            testID="recipient-unverified"
          >
            {sendCopy.status.unverified}
          </AppText>
          <Button
            variant="secondary"
            size="sm"
            width="auto"
            label={sendCopy.status.unverifiedRetry}
            onPress={onRetryCheck}
            testID="recipient-retry-check"
          />
        </View>
      ) : null}

      {ready !== null && similar !== null ? (
        <>
          <SimilarDiff typed={ready.address} of={similar.of.address} />
          <Checkbox
            label={sendCopy.status.lookalikeCheck}
            checked={checked}
            onChange={setChecked}
            testID="send-lookalike-check"
          />
        </>
      ) : null}

      {ready !== null && mismatch !== null ? (
        <>
          <View style={styles.diff}>
            <AppText variant="caption" color="secondary">
              {sendCopy.status.clipboardCopied}
            </AppText>
            <AddressText
              address={mismatch.copied}
              marks={diffAddresses(mismatch.copied, ready.address)}
              testID="clipboard-copied"
            />
            <AppText variant="caption" color="secondary">
              {sendCopy.status.clipboardPasted}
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
            label={sendCopy.status.clipboardUse}
            onPress={() => {
              setChecked(false);
              onTextPicked(mismatch.copied);
            }}
            testID="clipboard-use-copied"
          />
          <Checkbox
            label={sendCopy.status.clipboardCheck}
            checked={checked}
            onChange={setChecked}
            testID="send-clipboard-check"
          />
        </>
      ) : null}

      {ready !== null && ready.name !== null ? (
        <View style={styles.resolved}>
          <AppText variant="headline" testID="resolved-name">
            {ready.name}
          </AppText>
          <AddressText address={ready.address} testID="resolved-address" />
        </View>
      ) : null}

      {state.kind === 'empty' ? (
        <View style={idle ? styles.lists : null}>
          <SectionHeader title={sendCopy.recents.title} />
          {listed ? (
            <View accessibilityRole="list" accessibilityLabel={sendCopy.recents.list}>
              {recents.map((person, index) => (
                <Enter key={person.address} index={index}>
                  <Row
                    variant="contact"
                    leading={
                      <Identicon address={checksummed(person.address)} size={identiconSizes.card} />
                    }
                    title={person.name ?? shortAddress(person.address)}
                    // A person with no name is already titled by the short address, which must not be said twice.
                    subtitle={
                      person.name === null
                        ? person.when
                        : `${shortAddress(person.address)} \u00b7 ${person.when}`
                    }
                    onPress={() => {
                      setWantsOn(true);
                      onTextPicked(person.address);
                    }}
                    {...editShortcut(person.address)}
                    testID={`recent-${person.address}`}
                  />
                </Enter>
              ))}
            </View>
          ) : (
            <AppText variant="callout" color="secondary" testID="recents-empty">
              {sendCopy.recents.empty}
            </AppText>
          )}
          {bookOnly.length > 0 ? (
            <>
              <SectionHeader
                title={sendCopy.recents.book}
                {...(onEditContact === undefined
                  ? {}
                  : {
                      action: {
                        label: editing ? sendCopy.contacts.done : sendCopy.contacts.edit,
                        onPress: () => {
                          setEditing(!editing);
                        },
                      },
                    })}
              />
              {bookOnly.map((contact, index) => (
                <Enter key={contact.address} index={index}>
                  <Row
                    variant="contact"
                    leading={
                      <Identicon
                        address={checksummed(contact.address)}
                        size={identiconSizes.card}
                      />
                    }
                    title={contact.name}
                    subtitle={sendCopy.recents.bookLine(
                      shortAddress(contact.address),
                      contact.sends ?? 0,
                      contact.note,
                    )}
                    editable={editing}
                    onPress={() => {
                      if (editing && onEditContact !== undefined) {
                        onEditContact(contact.address);
                        return;
                      }
                      setWantsOn(true);
                      onTextPicked(contact.address);
                    }}
                    {...editShortcut(contact.address)}
                    testID={`contact-${contact.address}`}
                  />
                </Enter>
              ))}
            </>
          ) : null}
        </View>
      ) : null}

      {/* A pick of someone known moves on by itself; arriving back at them needs the button. */}
      {ready === null || (known !== null && wantsOn) ? null : (
        <Button
          label={sendCopy.continue}
          state={canContinue ? 'default' : 'disabled'}
          {...(canContinue ? {} : { hint: continueBlocker })}
          onPress={onContinue}
          testID="send-continue"
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  step: { gap: theme.space['4'], paddingTop: theme.space['2'] },
  field: { gap: theme.space['2'] },
  // The kit centres the helper line in a 52 point box, then sets the first label 2 below it.
  hint: {
    marginTop: -theme.space['1'],
    justifyContent: 'center',
    minHeight: recipientHintHeight,
    paddingHorizontal: theme.space['1.5'],
  },
  // Takes back the step gap and the label's own top padding, which the box above already supplies.
  lists: { marginTop: -(theme.space['4'] + theme.space['6'] - theme.space['0.5']) },
  // The kit sets the notice straight under the field, with no gap of its own.
  notice: { marginTop: -theme.space['2'] },
  unverified: { alignItems: 'center', flexDirection: 'row', gap: theme.space['3'] },
  explain: { paddingHorizontal: theme.space['1.5'] },
  meta: { paddingHorizontal: theme.space['1.5'] },
  looking: { alignItems: 'center', flexDirection: 'row', gap: theme.space['2.5'] },
  result: {
    alignItems: 'center',
    backgroundColor: theme.color.background['surface-1'],
    borderRadius: theme.radius.xl,
    flexDirection: 'row',
    gap: theme.space['3'],
    padding: theme.space['2.5'],
  },
  resolved: { gap: theme.space['1.5'] },
  grow: { flex: 1 },
  diff: { gap: theme.space['2'] },
});
