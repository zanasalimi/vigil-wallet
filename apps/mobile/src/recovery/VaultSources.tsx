import { useRef, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { Announce } from '../components/Announce';
import { liveRegion } from '../components/a11y';
import { AppText } from '../components/AppText';
import { Button } from '../components/Button';
import { EmptyState } from '../components/EmptyState';
import { TextField } from '../components/TextField';
import { copy } from '../copy/copy';
import { recoveryCopy } from '../copy/recovery';
import { useSecureScreen } from '../shell/useSecureScreen';
import { theme } from '../theme';
import { parseDescriptor, parseVaultAddress } from '../vaults/descriptor';
import { useWallet } from '../wallet/context';
import type { VaultCandidate } from '../wallet/native';

export interface CameraAccess {
  permission: 'undetermined' | 'granted' | 'denied';
  onRequestPermission: () => void;
  /** The live preview; the route supplies the camera so this stays testable. */
  renderCamera: (onCode: (text: string) => void) => ReactNode;
}

export interface VaultSourcesProps {
  /** Null in a build with no camera: only pasting is offered. */
  camera: CameraAccess | null;
  onAdd: (candidate: VaultCandidate) => void;
}

type Mode = 'choose' | 'scan' | 'paste';

/**
 * The two ways to name a vault on a phone restored from the seed alone: the code the guardian
 * phone shows, or the address typed or pasted. Both are untrusted text; all they produce is a
 * candidate, which the chain check then accepts or refuses like any other.
 */
export function VaultSources({ camera, onAdd }: VaultSourcesProps) {
  const [mode, setMode] = useState<Mode>('choose');
  const back = () => {
    setMode('choose');
  };
  if (mode === 'scan' && camera !== null) {
    return (
      <Scanner
        camera={camera}
        onAdd={onAdd}
        onBack={back}
        onPaste={() => {
          setMode('paste');
        }}
      />
    );
  }
  if (mode === 'paste') return <PasteAddress onAdd={onAdd} onBack={back} />;
  return (
    <View style={styles.block}>
      {camera === null ? null : (
        <Button
          label={recoveryCopy.vault.scanCode}
          variant="secondary"
          onPress={() => {
            setMode('scan');
          }}
        />
      )}
      <Button
        label={recoveryCopy.vault.pasteAddress}
        variant="secondary"
        onPress={() => {
          setMode('paste');
        }}
      />
    </View>
  );
}

function Scanner({
  camera,
  onAdd,
  onBack,
  onPaste,
}: {
  camera: CameraAccess;
  onAdd: (candidate: VaultCandidate) => void;
  onBack: () => void;
  onPaste: () => void;
}) {
  const wallet = useWallet();
  // The code names the vault, so the scanner is a screen that blocks capture like the pairing one.
  useSecureScreen(wallet.vault);
  const [error, setError] = useState<string | null>(null);
  const handled = useRef(false);

  const onCode = (text: string) => {
    if (handled.current) return;
    const result = parseDescriptor(text);
    if (result.kind === 'ok') {
      handled.current = true;
      onAdd(result.candidate);
      return;
    }
    setError(
      result.kind === 'wrong-chain'
        ? recoveryCopy.vault.wrongChain
        : recoveryCopy.vault.invalidCode,
    );
  };

  if (camera.permission !== 'granted') {
    const denied = camera.permission === 'denied';
    return (
      <View style={styles.block}>
        <EmptyState
          icon="camera"
          title={denied ? copy.send.cameraDeniedTitle : copy.send.cameraTitle}
          body={denied ? copy.send.cameraDeniedBody : recoveryCopy.vault.cameraHint}
          actionLabel={denied ? copy.send.openSettings : copy.send.cameraAsk}
          onAction={denied ? wallet.platform.openSystemSettings : camera.onRequestPermission}
        />
        <Button variant="secondary" label={copy.send.pasteInstead} onPress={onPaste} />
        <Button variant="secondary" label={recoveryCopy.vault.backToChoices} onPress={onBack} />
      </View>
    );
  }
  const message = error ?? recoveryCopy.vault.cameraHint;
  return (
    <View style={styles.block}>
      <View style={styles.camera}>{camera.renderCamera(onCode)}</View>
      <Announce message={message} />
      <AppText
        variant="body"
        color={error === null ? 'secondary' : 'primary'}
        {...liveRegion('polite')}
      >
        {message}
      </AppText>
      <Button variant="secondary" label={recoveryCopy.vault.backToChoices} onPress={onBack} />
    </View>
  );
}

function PasteAddress({
  onAdd,
  onBack,
}: {
  onAdd: (candidate: VaultCandidate) => void;
  onBack: () => void;
}) {
  const wallet = useWallet();
  const [text, setText] = useState('');
  const [error, setError] = useState<string | undefined>(undefined);

  const check = () => {
    const result = parseVaultAddress(text);
    if (result.kind === 'ok') {
      setError(undefined);
      onAdd(result.candidate);
      return;
    }
    setError(recoveryCopy.vault.invalidAddress);
  };

  return (
    <View style={styles.block}>
      <TextField
        label={recoveryCopy.vault.addressLabel}
        value={text}
        onChangeText={(next) => {
          setText(next);
          setError(undefined);
        }}
        autoCapitalize="none"
        autoCorrect={false}
        testID="vault-address-input"
        {...(error === undefined ? {} : { error })}
        trailing={
          <Button
            label={recoveryCopy.vault.pasteButton}
            variant="secondary"
            size="md"
            width="auto"
            onPress={() => {
              // Only on this press: the clipboard is never read by itself.
              void wallet.platform.readText().then((pasted) => {
                setText(pasted);
                setError(undefined);
              });
            }}
          />
        }
      />
      <Button label={recoveryCopy.vault.checkAddress} onPress={check} />
      <Button variant="secondary" label={recoveryCopy.vault.backToChoices} onPress={onBack} />
    </View>
  );
}

const styles = StyleSheet.create({
  block: { gap: theme.space['2'] },
  camera: { height: theme.size['row-min'] * 5, overflow: 'hidden', borderRadius: theme.radius.md },
});
