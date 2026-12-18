import { FlatList, StyleSheet, Text, View } from 'react-native';

import { Screen } from '../screens/Screen';
import { theme } from '../theme';
import type { Check } from './checks';

export type VerificationState =
  { kind: 'ready'; checks: readonly Check[] } | { kind: 'unavailable' };

function resultText(check: Check): string {
  return check.outcome.kind === 'accepted' ? 'Accepted' : `Rejected: ${check.outcome.reason}`;
}

function resultLabel(check: Check): string {
  return check.outcome.kind === 'accepted' ? 'accepted' : `rejected: ${check.outcome.reason}`;
}

function CheckRow({ check }: { check: Check }) {
  const accepted = check.outcome.kind === 'accepted';
  return (
    <View accessible accessibilityLabel={`${check.name}, ${resultLabel(check)}`} style={styles.row}>
      <Text style={styles.name}>{check.name}</Text>
      <Text style={[styles.result, accepted ? styles.accepted : styles.rejected]}>
        {resultText(check)}
      </Text>
    </View>
  );
}

function Message({ text }: { text: string }) {
  return <Text style={styles.message}>{text}</Text>;
}

export function VerificationScreen({
  state,
  onBack,
}: {
  state: VerificationState;
  onBack: () => void;
}) {
  const summary =
    state.kind === 'ready'
      ? `${String(state.checks.filter((check) => check.outcome.kind === 'accepted').length)} of ${String(state.checks.length)} accepted by the Rust verifier`
      : null;
  return (
    <Screen padded title="Signed response checks" onBack={onBack}>
      {state.kind === 'unavailable' ? (
        <Message text="Development fixtures are not part of this build, so there is nothing to verify." />
      ) : (
        <FlatList
          data={state.checks}
          keyExtractor={(check) => check.name}
          renderItem={({ item }) => <CheckRow check={item} />}
          ListHeaderComponent={summary === null ? undefined : <Message text={summary} />}
          ListEmptyComponent={<Message text="No fixtures were returned." />}
          contentContainerStyle={styles.list}
        />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  list: { gap: theme.space[1], paddingBottom: theme.space['section-gap'] },
  message: {
    ...theme.typography.footnote,
    color: theme.color.text.secondary,
    marginBottom: theme.space[3],
  },
  row: {
    minHeight: theme.size['row-min'],
    justifyContent: 'center',
    paddingHorizontal: theme.space['screen-gutter'],
    backgroundColor: theme.color.background['surface-1'],
    borderRadius: theme.radius.md,
  },
  name: { ...theme.typography.body, color: theme.color.text.primary },
  result: theme.typography.footnote,
  accepted: { color: theme.color.status.safe },
  rejected: { color: theme.color.status.danger },
});
