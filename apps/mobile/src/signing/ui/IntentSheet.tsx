import { useState } from 'react';
import { View } from 'react-native';

import { AppText, Button, Sheet, TextField } from '../../components';
import { Chip } from '../../components/Chip';
import { copy } from '../../copy/copy';
import { theme } from '../../theme';
import {
  buildIntent,
  intentChips,
  type IntentAsset,
  type IntentDraft,
  type IntentErrors,
  type IntentKind,
} from '../intent';
import type { IntentQuestion } from '../prompts';
import type { IntentInput } from '../../../modules/signer';

export interface IntentSheetProps {
  question: IntentQuestion;
  onAnswer: (intent: IntentInput | null) => void;
}

const emptyDraft = (kind: IntentKind, first: string): IntentDraft => {
  switch (kind) {
    case 'send':
      return { kind, asset: first, recipient: '', amount: '' };
    case 'swap':
      return { kind, sell: first, sellAmount: '', buy: '', buyMin: '' };
    case 'approve':
      return { kind, asset: first, amount: '' };
    case 'sign_in':
    case 'not_sure':
      return { kind };
  }
};

function AssetChips({
  assets,
  value,
  onChange,
  label,
  testID,
}: {
  assets: readonly IntentAsset[];
  value: string;
  onChange: (key: string) => void;
  label: string;
  testID: string;
}) {
  return (
    <View
      style={{ gap: theme.space['2'] }}
      accessibilityRole="radiogroup"
      accessibilityLabel={label}
    >
      <AppText variant="caption" color="secondary">
        {label}
      </AppText>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.space['2'] }}>
        {assets.map((asset) => (
          <Chip
            key={asset.key}
            label={asset.symbol}
            selected={asset.key === value}
            onPress={() => {
              onChange(asset.key);
            }}
            testID={`${testID}-${asset.key}`}
          />
        ))}
      </View>
    </View>
  );
}

/**
 * Collects what the user believes the request does, before the native sheet is drawn. The card
 * never reads the request, so its answer is an independent claim the core can check.
 */
export function IntentSheet({ question, onAnswer }: IntentSheetProps) {
  const first = question.assets[0]?.key ?? '';
  const [draft, setDraft] = useState<IntentDraft | null>(null);
  const [errors, setErrors] = useState<IntentErrors>({});

  const set = (patch: Partial<IntentDraft>) => {
    setDraft((now) => (now === null ? now : ({ ...now, ...patch } as IntentDraft)));
    setErrors({});
  };
  const message = (key: keyof IntentErrors) => {
    const error = errors[key];
    return error === undefined ? undefined : copy.signing.errors[error];
  };

  const fieldError = (key: keyof IntentErrors) => {
    const text = message(key);
    return text === undefined ? {} : { error: text };
  };

  const submit = () => {
    if (draft === null) return;
    const built = buildIntent(draft, question.assets);
    if (built.ok) onAnswer(built.intent);
    else setErrors(built.errors);
  };

  return (
    <Sheet
      visible
      title={copy.signing.intentTitle}
      detent="large"
      onDismiss={() => {
        onAnswer(null);
      }}
      testID="intent-sheet"
      actions={
        <View style={{ gap: theme.space['2'] }}>
          <Button
            label={copy.signing.intentContinue}
            size="lg"
            state={draft === null ? 'disabled' : 'default'}
            onPress={submit}
            testID="intent-continue"
          />
          <Button
            label={copy.signing.intentCancel}
            variant="ghost"
            size="lg"
            onPress={() => {
              onAnswer(null);
            }}
            testID="intent-cancel"
          />
        </View>
      }
    >
      <View style={{ gap: theme.space['4'] }}>
        <AppText variant="body" color="secondary">
          {copy.signing.intentBody(question.requester.domain)}
        </AppText>
        <View
          accessibilityRole="radiogroup"
          accessibilityLabel={copy.signing.intentTitle}
          style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.space['2'] }}
        >
          {intentChips.map((chip) => (
            <Chip
              key={chip.kind}
              label={chip.label}
              selected={draft?.kind === chip.kind}
              onPress={() => {
                setDraft(emptyDraft(chip.kind, first));
                setErrors({});
              }}
              testID={`intent-chip-${chip.kind}`}
            />
          ))}
        </View>

        {draft?.kind === 'send' ? (
          <>
            <AssetChips
              assets={question.assets}
              value={draft.asset}
              onChange={(asset) => {
                set({ asset });
              }}
              label={copy.signing.fieldAsset}
              testID="intent-asset"
            />
            <TextField
              label={copy.signing.fieldRecipient}
              value={draft.recipient}
              onChangeText={(recipient) => {
                set({ recipient });
              }}
              {...fieldError('recipient')}
              autoCapitalize="none"
              autoCorrect={false}
              testID="intent-recipient"
            />
            <TextField
              label={copy.signing.fieldAmount}
              value={draft.amount}
              onChangeText={(amount) => {
                set({ amount });
              }}
              {...fieldError('amount')}
              keyboardType="decimal-pad"
              testID="intent-amount"
            />
          </>
        ) : null}

        {draft?.kind === 'swap' ? (
          <>
            <AssetChips
              assets={question.assets}
              value={draft.sell}
              onChange={(sell) => {
                set({ sell });
              }}
              label={copy.signing.fieldSell}
              testID="intent-sell"
            />
            <TextField
              label={copy.signing.fieldSellAmount}
              value={draft.sellAmount}
              onChangeText={(sellAmount) => {
                set({ sellAmount });
              }}
              {...fieldError('sellAmount')}
              keyboardType="decimal-pad"
              testID="intent-sell-amount"
            />
            <AssetChips
              assets={question.assets}
              value={draft.buy}
              onChange={(buy) => {
                set({ buy });
              }}
              label={copy.signing.fieldBuy}
              testID="intent-buy"
            />
            {message('buy') === undefined ? null : (
              <AppText variant="caption" style={{ color: theme.color.status.danger }}>
                {message('buy')}
              </AppText>
            )}
            <TextField
              label={copy.signing.fieldBuyMin}
              value={draft.buyMin}
              onChangeText={(buyMin) => {
                set({ buyMin });
              }}
              {...fieldError('buyMin')}
              keyboardType="decimal-pad"
              testID="intent-buy-min"
            />
          </>
        ) : null}

        {draft?.kind === 'approve' ? (
          <>
            <AssetChips
              assets={question.assets}
              value={draft.asset}
              onChange={(asset) => {
                set({ asset });
              }}
              label={copy.signing.fieldAsset}
              testID="intent-asset"
            />
            <TextField
              label={copy.signing.fieldApproveAmount}
              value={draft.amount}
              onChangeText={(amount) => {
                set({ amount });
              }}
              {...fieldError('amount')}
              keyboardType="decimal-pad"
              testID="intent-approve-amount"
            />
          </>
        ) : null}

        {draft?.kind === 'sign_in' ? (
          <AppText variant="body" color="secondary">
            {copy.signing.signInNote}
          </AppText>
        ) : null}
        {draft?.kind === 'not_sure' ? (
          <AppText variant="body" color="secondary">
            {copy.signing.notSureNote}
          </AppText>
        ) : null}
      </View>
    </Sheet>
  );
}
