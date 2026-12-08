import { FlatList, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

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

export function VerificationScreen({ state }: { state: VerificationState }) {
  const summary =
    state.kind === 'ready'
      ? `${String(state.checks.filter((check) => check.outcome.kind === 'accepted').length)} of ${String(state.checks.length)} accepted by the Rust verifier`
      : null;
  return (
    <SafeAreaView style={styles.screen} edges={['top', 'bottom', 'left', 'right']}>
      <Text accessibilityRole="header" style={styles.title}>
        Signed response checks
      </Text>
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
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: theme.color.canvas,
    paddingHorizontal: theme.space.gutter,
  },
  title: {
    ...theme.type.title,
    color: theme.color.textPrimary,
    marginVertical: theme.space.sectionGap,
  },
  list: { gap: theme.space.stack, paddingBottom: theme.space.sectionGap },
  message: {
    ...theme.type.footnote,
    color: theme.color.textSecondary,
    marginBottom: theme.space.inline,
  },
  row: {
    minHeight: theme.size.rowMin,
    justifyContent: 'center',
    paddingHorizontal: theme.space.gutter,
    backgroundColor: theme.color.surface,
    borderRadius: theme.radius.md,
  },
  name: { ...theme.type.body, color: theme.color.textPrimary },
  result: theme.type.footnote,
  accepted: { color: theme.color.safe },
  rejected: { color: theme.color.danger },
});
