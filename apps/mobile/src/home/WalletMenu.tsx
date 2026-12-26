import { useEffect, useRef, useState } from 'react';
import { Platform, type HostInstance } from 'react-native';

import { AccountPill } from '../components/AccountPill';
import { haptic } from '../components/haptics';
import { Menu, type MenuAnchor } from '../components/Menu';
import { walletCopy } from '../copy/wallets';
import type { Wallet } from '../../modules/signer';
import {
  menuRowsOf,
  rowWaitSteps,
  selectionOfRow,
  type AmountView,
  type RowWait,
} from '../wallet/menuRows';
import type { HomeSelection } from '../wallet/selection';
import type { VaultEntry } from '../wallet/vaultEntries';

export interface WalletMenuProps {
  /** What the pill shows. A null address is a vault. */
  current: { name: string; address: string | null };
  wallets: readonly Wallet[];
  vaults: readonly VaultEntry[];
  selection: HomeSelection;
  amountOf: (entry: Wallet | VaultEntry) => AmountView;
  offline: boolean;
  /** True while the search for the wallets of the recovery phrase has not finished. */
  discovering: boolean;
  /** True once this persona has seen the one-line explainer. */
  explained: boolean;
  onExplained: () => void;
  onPick: (selection: HomeSelection) => void;
  /** A vault whose setup is not finished or that does not match: the menu closes and its screen opens. */
  onOpenVault: (entry: VaultEntry) => void;
  onAdd: () => void;
}

/** The wallet pill at the top of Home and the menu it opens. */
export function WalletMenu({
  current,
  wallets,
  vaults,
  selection,
  amountOf,
  offline,
  discovering,
  explained,
  onExplained,
  onPick,
  onOpenVault,
  onAdd,
}: WalletMenuProps) {
  const pill = useRef<HostInstance>(null);
  const [anchor, setAnchor] = useState<MenuAnchor | null>(null);
  // Marking it said must not take it away from the menu that is showing it.
  const [explaining, setExplaining] = useState(false);

  const open = () => {
    pill.current?.measureInWindow((x, y, _width, height) => {
      // Android has no light impact tick for this; it stays silent there.
      if (Platform.OS === 'ios') haptic('primary-press');
      setAnchor({ x, y, height });
      if (!explained) {
        setExplaining(true);
        onExplained();
      }
    });
  };
  const close = () => {
    setAnchor(null);
    setExplaining(false);
  };

  // Rows are not actions, so they have no ladder of their own: a skeleton, then words, then a failure.
  const [waited, setWaited] = useState<RowWait>('quick');
  const opened = anchor !== null;
  useEffect(() => {
    if (!opened) {
      setWaited('quick');
      return;
    }
    const updating = setTimeout(() => {
      setWaited('updating');
    }, rowWaitSteps.updatingAfterMs);
    const failed = setTimeout(() => {
      setWaited('failed');
    }, rowWaitSteps.failedAfterMs);
    return () => {
      clearTimeout(updating);
      clearTimeout(failed);
    };
  }, [opened]);

  const rows = menuRowsOf({ wallets, vaults, selection, amountOf, offline, waited });

  const pick = (id: string) => {
    const next = selectionOfRow(id);
    if (next === null) return;
    if (next.kind === 'wallet') {
      onPick(next);
      return;
    }
    // A vault that is ready becomes the picked one; one that is not goes where it can be finished or checked.
    const entry = vaults.find(
      (candidate) =>
        candidate.vault.chainId === next.vault.chainId &&
        candidate.vault.safe.toLowerCase() === next.vault.safe.toLowerCase(),
    );
    if (entry === undefined) return;
    if (entry.state === 'ready') onPick(next);
    else onOpenVault(entry);
  };

  return (
    <>
      <AccountPill
        ref={pill}
        name={current.name}
        address={current.address}
        expanded={anchor !== null}
        hint={walletCopy.menu.label}
        onPress={() => {
          if (anchor === null) open();
          else close();
        }}
      />
      <Menu
        testID="wallet-menu"
        visible={anchor !== null}
        anchor={anchor}
        label={walletCopy.menu.label}
        closeLabel={walletCopy.menu.close}
        rows={rows}
        action={{ label: walletCopy.menu.addOrImport, hint: walletCopy.menu.addOrImportHint }}
        {...(explaining
          ? { explainer: walletCopy.menu.explainer }
          : // Once a second wallet is listed the search has found what it was looking for.
            discovering && wallets.length <= 1
            ? {
                explainer: `${walletCopy.notices.discovery.title}. ${walletCopy.notices.discovery.body}`,
              }
            : {})}
        onPick={pick}
        onAction={onAdd}
        onClose={close}
      />
    </>
  );
}
