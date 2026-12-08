import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '../components/AppText';
import { Button } from '../components/Button';
import { HoldButton } from '../components/HoldButton';
import { Sheet } from '../components/Sheet';
import { copy } from '../copy/copy';
import { isBackedUp } from '../store/persona';
import { useStore } from '../store/store';
import { theme } from '../theme';
import { useWallet } from '../wallet/context';
import { Screen } from './Screen';

export interface ResetScreenProps {
  onBack: () => void;
  onBackUp: () => void;
}

/** Erases the wallet from this phone. The native PIN check comes before anything is erased. */
export function ResetScreen({ onBack, onBackUp }: ResetScreenProps) {
  const { persona, lifecycle } = useWallet();
  const backedUp = useStore(persona, (data) => isBackedUp(data.backup));
  const [warning, setWarning] = useState(false);
  const [erasing, setErasing] = useState(false);

  function reset(): void {
    setWarning(false);
    setErasing(true);
    void lifecycle.reset().then((erased) => {
      if (!erased) setErasing(false);
    });
  }

  return (
    <Screen title={copy.security.reset} onBack={onBack}>
      <View style={styles.content}>
        <AppText color="secondary">{copy.security.resetBody}</AppText>
        {backedUp ? (
          <HoldButton
            variant="destructive"
            label={copy.security.resetHoldBacked}
            confirmedLabel={copy.security.erasing}
            testID="reset-hold"
            onConfirm={reset}
          />
        ) : (
          <Button
            label={copy.security.reset}
            variant="destructive"
            testID="reset-start"
            state={erasing ? 'loading' : 'default'}
            onPress={() => {
              setWarning(true);
            }}
          />
        )}
      </View>
      <Sheet
        visible={warning}
        title={copy.security.resetNoBackupTitle}
        onDismiss={() => {
          setWarning(false);
        }}
        actions={
          <>
            <Button
              label={copy.security.backUpFirst}
              testID="reset-backup-first"
              onPress={() => {
                setWarning(false);
                onBackUp();
              }}
            />
            <HoldButton
              variant="destructive"
              label={copy.security.resetHold}
              confirmedLabel={copy.security.erasing}
              testID="reset-anyway"
              onConfirm={reset}
            />
          </>
        }
      >
        <AppText color="secondary">{copy.security.resetNoBackupBody}</AppText>
      </Sheet>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: theme.space['screen-gutter'], gap: theme.space['4'] },
});
