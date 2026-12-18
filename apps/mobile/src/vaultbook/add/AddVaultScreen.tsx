import { useState } from 'react';
import type { ReactNode } from 'react';

import { useSlowOp } from '../../components/useSlowOp';
import type { CameraPermission } from '../../pairing/camera';
import { useSecureScreen } from '../../shell/useSecureScreen';
import type { WalletId } from '../../../modules/signer';
import { useWallet } from '../../wallet/context';
import { ChooseWalletSheet } from '../../wallet/ChooseWalletSheet';
import { useWalletAmounts } from '../../wallet/useWalletAmounts';
import { useWallets } from '../../wallet/useWallets';
import { useVaultsService } from '../context';
import { parseLocator } from '../locator';
import { vaultChainId } from '../network';
import { AddVaultView, type AddVaultStage } from './AddVaultView';

export interface AddVaultScreenProps {
  permission: CameraPermission;
  onRequestPermission: () => void;
  renderCamera: (onCode: (data: string) => void) => ReactNode;
  readText: () => Promise<string>;
  onFinish: () => void;
  onBack: () => void;
  /** Opens the detail of a wallet picked to make room. */
  onOpenWallet: (id: WalletId) => void;
}

/**
 * Reads a vault code from the old phone. The code is only checked for shape, expiry and network
 * here; whether this wallet is on the vault is decided by the chain and the native confirmation.
 */
export function AddVaultScreen(props: AddVaultScreenProps) {
  const wallet = useWallet();
  const service = useVaultsService();
  useSecureScreen(wallet.vault);
  const [stage, setStage] = useState<AddVaultStage>({ kind: 'scan' });
  const [verifying, setVerifying] = useState<string | null>(null);
  const [verified, setVerified] = useState<readonly string[]>([]);
  const [attempt, setAttempt] = useState(0);
  const [full, setFull] = useState<string | null>(null);
  const [choosing, setChoosing] = useState(false);
  const { state: listed } = useWallets();
  const amountOf = useWalletAmounts();
  const phase = useSlowOp({ running: stage.kind === 'checking', attempt });

  const onText = (text: string) => {
    if (stage.kind !== 'scan') return;
    const read = parseLocator(text, {
      chainId: vaultChainId,
      now: Math.floor(wallet.nowMs() / 1000),
    });
    if (!read.ok) {
      setStage({ kind: 'refused', reason: read.reason });
      return;
    }
    setStage({ kind: 'checking' });
    void service.addVaultByAddress(read.safe).then((result) => {
      if (!result.ok) {
        setStage({ kind: 'offline' });
        return;
      }
      setStage(
        result.value.length === 0
          ? { kind: 'none' }
          : {
              kind: 'list',
              candidates: result.value,
              verifying: null,
              verified: [],
            },
      );
    });
  };

  const shown: AddVaultStage =
    stage.kind === 'list'
      ? {
          ...stage,
          verifying,
          verified,
          ...(full === null || listed.status !== 'ready'
            ? {}
            : { full: { id: full, max: listed.limit } }),
        }
      : stage;
  return (
    <>
      <AddVaultView
        stage={shown}
        phase={phase}
        permission={props.permission}
        onRequestPermission={props.onRequestPermission}
        renderCamera={props.renderCamera}
        onText={onText}
        readText={props.readText}
        onScanAgain={() => {
          setStage({ kind: 'scan' });
        }}
        onVerify={(id) => {
          setVerifying(id);
          setFull(null);
          void service.verifyCandidate(id).then((result) => {
            setVerifying(null);
            if (result.ok) setVerified((list) => [...list, id]);
            else if (result.reason === 'wallets-full') setFull(id);
          });
        }}
        onNotMine={(id) => {
          service.dismissCandidate(id);
          setStage({ kind: 'none' });
        }}
        onFinish={props.onFinish}
        onKeepWaiting={() => {
          setAttempt((value) => value + 1);
        }}
        onChooseRemove={() => {
          setChoosing(true);
        }}
        onBack={props.onBack}
      />
      {listed.status === 'ready' && listed.wallets[0] !== undefined ? (
        <ChooseWalletSheet
          visible={choosing}
          variant="remove"
          wallets={listed.wallets}
          lastSigning={listed.wallets[0].id}
          limit={listed.limit}
          keysExhausted={listed.keysExhausted}
          amountOf={amountOf}
          onPick={(picked) => {
            setChoosing(false);
            props.onOpenWallet(picked.id);
          }}
          onClose={() => {
            setChoosing(false);
          }}
          onAddWallet={() => {
            setChoosing(false);
          }}
          onChooseRemove={() => {
            setChoosing(false);
          }}
        />
      ) : null}
    </>
  );
}
