import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Button } from '../components/Button';
import { TextField } from '../components/TextField';
import { copy } from '../copy/copy';
import { theme } from '../theme';

// A clipboard can hand over a stray NUL or DEL with the text, which would corrupt a part. Tab
// and line breaks stay: they separate parts.
// eslint-disable-next-line no-control-regex
const controlCharacters = /[\u0000-\u0008\u000e-\u001f\u007f]/g;

export interface FrameTextFieldProps {
  /** Ids the field `testID`, its Paste button `testID-clipboard` and its submit `testID-submit`. */
  testID: string;
  /** Every part of what was entered, one per word. The collector decides whether it is a frame. */
  onParts: (parts: string[]) => void;
  /** The system clipboard, read only when the user presses Paste. */
  readText: () => Promise<string>;
}

/**
 * The text path for a frame, for a denied camera or a user who cannot aim it. It is a real field,
 * so the text can be typed, pasted by the system or taken from the clipboard with the button.
 */
export function FrameTextField({ testID, onParts, readText }: FrameTextFieldProps) {
  const [text, setText] = useState('');
  const [error, setError] = useState<string | undefined>(undefined);

  const submit = (): void => {
    const parts = text.split(/\s+/).filter((part) => part !== '');
    if (parts.length === 0) {
      setError(copy.pairing.pasteEmpty);
      return;
    }
    setText('');
    setError(undefined);
    onParts(parts);
  };

  return (
    <View style={styles.block}>
      <TextField
        label={copy.pairing.fieldLabel}
        helper={copy.pairing.fieldHelper}
        value={text}
        onChangeText={(next) => {
          setText(next);
          setError(undefined);
        }}
        autoCapitalize="none"
        autoCorrect={false}
        multiline
        testID={testID}
        {...(error === undefined ? {} : { error })}
        trailing={
          <Button
            label={copy.pairing.paste}
            variant="secondary"
            size="md"
            width="auto"
            onPress={() => {
              void readText().then((pasted) => {
                setText(pasted.replace(controlCharacters, ''));
                setError(undefined);
              });
            }}
            testID={`${testID}-clipboard`}
          />
        }
      />
      <Button
        label={copy.pairing.useText}
        variant="secondary"
        width="full"
        onPress={submit}
        testID={`${testID}-submit`}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  block: { gap: theme.space['2'] },
});
