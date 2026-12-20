import { useState } from 'react';
import { ScrollView, StyleSheet } from 'react-native';

import { AppText } from '../../components/AppText';
import { Button } from '../../components/Button';
import { TextField } from '../../components/TextField';
import { vaultFlowCopy } from '../../copy/vaultFlows';
import { Screen } from '../../screens/Screen';
import { theme } from '../../theme';

export interface OwnerNameStepProps {
  kind: 'owner' | 'replace';
  /** A new vault is named here; a replacement keeps the name it has. */
  hasVaultName: boolean;
  defaultVaultName: string;
  onSubmit: (names: { ownerName: string; vaultName: string }) => void;
  onClose?: () => void;
}

/** Step 1: the name the guardian sees, and for a new vault the name it carries. */
export function OwnerNameStep(props: OwnerNameStepProps) {
  const text = vaultFlowCopy.pair;
  const [ownerName, setOwnerName] = useState('');
  const [vaultName, setVaultName] = useState(props.defaultVaultName);
  const ready = ownerName.trim() !== '' && (!props.hasVaultName || vaultName.trim() !== '');
  return (
    <Screen
      padded
      title={props.kind === 'owner' ? text.ownerTitle : text.replaceTitle}
      {...(props.onClose === undefined ? {} : { onBack: props.onClose })}
    >
      <ScrollView
        showsVerticalScrollIndicator={false}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        <AppText variant="footnote" color="secondary">
          {vaultFlowCopy.step(1, 5)}
        </AppText>
        <AppText color="secondary">
          {props.kind === 'owner' ? text.ownerIntro : text.replaceIntro}
        </AppText>
        <TextField
          label={text.nameLabel}
          helper={text.nameHelper}
          value={ownerName}
          onChangeText={setOwnerName}
          autoCapitalize="words"
        />
        {props.hasVaultName ? (
          <TextField label={text.vaultNameLabel} value={vaultName} onChangeText={setVaultName} />
        ) : null}
        <Button
          label={text.showCode}
          width="full"
          state={ready ? 'default' : 'disabled'}
          onPress={() => {
            props.onSubmit({ ownerName: ownerName.trim(), vaultName: vaultName.trim() });
          }}
        />
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { gap: theme.space['4'], paddingBottom: theme.space['8'] },
});
