import type { SecretOutcome, VigilSecretFieldProps } from '../../modules/signer/secretField';

/** The latest props the screen gave the native password field, and a way to answer as it would. */
export const secretFieldHarness: {
  mounted: VigilSecretFieldProps[];
  emit: (outcome: SecretOutcome) => void;
  state: (empty: boolean, score?: 0 | 1 | 2 | 3 | 4) => void;
  latest: () => VigilSecretFieldProps;
  reset: () => void;
} = {
  mounted: [],
  emit(outcome) {
    secretFieldHarness.latest().onResult?.(outcome);
  },
  state(empty, score) {
    secretFieldHarness.latest().onState?.(score === undefined ? { empty } : { empty, score });
  },
  latest() {
    const last = secretFieldHarness.mounted[secretFieldHarness.mounted.length - 1];
    if (last === undefined) throw new Error('No native password field is mounted.');
    return last;
  },
  reset() {
    secretFieldHarness.mounted = [];
  },
};

/** Stands in for the native view in tests: records the props, draws nothing but a marker. */
export function FakeSecretField(props: VigilSecretFieldProps) {
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  secretFieldHarness.mounted.push(props);
  return <View testID={`secret-field-${props.purpose}`} />;
}
