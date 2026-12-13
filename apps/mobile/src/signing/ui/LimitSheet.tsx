import { useState } from 'react';
import { View } from 'react-native';

import { AppText, Banner, Button, Sheet, TextField } from '../../components';
import { SegmentedControl } from '../../components/SegmentedControl';
import { copy } from '../../copy/copy';
import { formatTokenDetail, parseUnits } from '../../money/amount';
import { theme } from '../../theme';
import type { LimitChoice, LimitQuestion } from '../prompts';

export interface LimitSheetProps {
  question: LimitQuestion;
  onAnswer: (choice: LimitChoice | null) => void;
}

type Mode = 'exact' | 'unlimited';

/**
 * Offers an exact amount for an approval the dapp wrote as unlimited. The default is exact
 * whenever the token's decimals are known, because that is the safer choice.
 */
export function LimitSheet({ question, onAnswer }: LimitSheetProps) {
  const { decimals, stated, balance, isBroad } = question;
  const canLimit = decimals !== null;
  const [mode, setMode] = useState<Mode>(canLimit ? 'exact' : 'unlimited');
  const [text, setText] = useState(
    canLimit && stated !== null ? formatTokenDetail(stated, decimals).replaceAll(',', '') : '',
  );
  const [error, setError] = useState<string | undefined>(undefined);

  const submit = () => {
    if (mode === 'unlimited' || decimals === null) {
      onAnswer({ kind: 'unlimited' });
      return;
    }
    const parsed = parseUnits(text.replaceAll(',', '').trim(), decimals);
    if (!parsed.ok || parsed.value === 0n) {
      setError(copy.signing.errors.invalid);
      return;
    }
    if (isBroad(parsed.value)) {
      setError(copy.signing.limitTooLarge);
      return;
    }
    onAnswer({ kind: 'exact', amount: parsed.value });
  };

  return (
    <Sheet
      visible
      title={copy.signing.limitTitle}
      onDismiss={() => {
        onAnswer(null);
      }}
      testID="limit-sheet"
      actions={
        <View style={{ gap: theme.space['2'] }}>
          <Button
            label={copy.signing.limitContinue}
            size="lg"
            onPress={submit}
            testID="limit-continue"
          />
          <Button
            label={copy.signing.intentCancel}
            variant="ghost"
            size="lg"
            onPress={() => {
              onAnswer(null);
            }}
            testID="limit-cancel"
          />
        </View>
      }
    >
      <View style={{ gap: theme.space['4'] }}>
        <AppText variant="body" color="secondary">
          {copy.signing.limitBody(question.requester.domain, question.symbol)}
        </AppText>
        {canLimit ? (
          <SegmentedControl
            label={copy.signing.limitTitle}
            value={mode}
            onChange={(next) => {
              setMode(next);
              setError(undefined);
            }}
            options={[
              { key: 'exact', label: copy.signing.limitExact, testID: 'limit-mode-exact' },
              {
                key: 'unlimited',
                label: copy.signing.limitUnlimited,
                testID: 'limit-mode-unlimited',
              },
            ]}
            testID="limit-mode"
          />
        ) : (
          <AppText variant="caption" color="secondary">
            {copy.signing.limitNoDecimals}
          </AppText>
        )}
        {mode === 'exact' && canLimit ? (
          <>
            <TextField
              label={copy.signing.limitAmount}
              value={text}
              onChangeText={(next) => {
                setText(next);
                setError(undefined);
              }}
              {...(error === undefined ? {} : { error })}
              keyboardType="decimal-pad"
              testID="limit-amount"
            />
            {balance === null ? null : (
              <Button
                label={copy.signing.limitUseBalance}
                variant="ghost"
                size="md"
                onPress={() => {
                  setText(formatTokenDetail(balance, decimals).replaceAll(',', ''));
                  setError(undefined);
                }}
                testID="limit-use-balance"
              />
            )}
          </>
        ) : (
          <Banner
            variant="warning"
            title={copy.signing.limitUnlimitedTitle}
            message={copy.signing.limitUnlimitedWarning}
            testID="limit-unlimited-warning"
          />
        )}
      </View>
    </Sheet>
  );
}
