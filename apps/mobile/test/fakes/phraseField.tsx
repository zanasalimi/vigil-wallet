import type { PhraseFieldState, VigilPhraseFieldProps } from '../../modules/signer/phraseField';

/** The latest props the screen gave the native phrase field, and a way to report counts as it would. */
export const phraseFieldHarness: {
  mounted: VigilPhraseFieldProps[];
  state: (state: PhraseFieldState) => void;
  reset: () => void;
} = {
  mounted: [],
  state(state) {
    const last = phraseFieldHarness.mounted[phraseFieldHarness.mounted.length - 1];
    if (last === undefined) throw new Error('No native phrase field is mounted.');
    last.onState?.(state);
  },
  reset() {
    phraseFieldHarness.mounted = [];
  },
};

/** Stands in for the native view in tests: records the props, draws nothing but a marker. */
export function FakePhraseField(props: VigilPhraseFieldProps) {
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  phraseFieldHarness.mounted.push(props);
  return <View testID="phrase-field" style={props.style} />;
}
