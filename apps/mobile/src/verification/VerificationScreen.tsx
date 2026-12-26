import { StyleSheet, View } from 'react-native';

import { AppText } from '../components/AppText';
import { Icon } from '../components/Icon';
import { Row } from '../components/Row';
import { SettingsGroup } from '../components/SettingsGroup';
import { Screen } from '../screens/Screen';
import { ScreenScroll } from '../screens/ScreenScroll';
import { theme } from '../theme';
import type { Check } from './checks';
import { rowDetail, summaryWords } from './words';

export type VerificationState =
  { kind: 'ready'; checks: readonly Check[] } | { kind: 'unavailable' };

function CheckRow({ check }: { check: Check }) {
  const accepted = check.outcome.kind === 'accepted';
  const detail = rowDetail(check);
  return (
    <Row
      variant="setting"
      surface="card"
      leading={
        <Icon
          name={accepted ? 'checkCircle' : 'blocked'}
          size={theme.size['icon-md']}
          color={accepted ? theme.color.status.safe : theme.color.status.danger}
        />
      }
      title={check.name}
      {...(detail === null ? {} : { subtitle: detail })}
      value={accepted ? 'Accepted' : 'Rejected'}
      valueTone={accepted ? 'positive' : 'danger'}
      testID={`check-${check.name}`}
    />
  );
}

function Note({ text }: { text: string }) {
  return (
    <AppText variant="footnote" color="secondary" style={styles.note}>
      {text}
    </AppText>
  );
}

export function VerificationScreen({
  state,
  onBack,
}: {
  state: VerificationState;
  onBack: () => void;
}) {
  return (
    <Screen title="Signed response checks" onBack={onBack}>
      <ScreenScroll>
        {state.kind === 'unavailable' ? (
          <Note text="Development fixtures are not part of this build, so there is nothing to verify." />
        ) : state.checks.length === 0 ? (
          <Note text="No fixtures were returned." />
        ) : (
          <View>
            <Note text={summaryWords(state.checks)} />
            <SettingsGroup>
              {state.checks.map((check) => (
                <CheckRow key={check.name} check={check} />
              ))}
            </SettingsGroup>
          </View>
        )}
      </ScreenScroll>
    </Screen>
  );
}

const styles = StyleSheet.create({
  // The kit sets the note 6 under the title, 12 above the list and 4 in from the edge.
  note: {
    marginBottom: theme.space['3'],
    marginHorizontal: theme.space['1'],
    marginTop: theme.space['1.5'],
  },
});
