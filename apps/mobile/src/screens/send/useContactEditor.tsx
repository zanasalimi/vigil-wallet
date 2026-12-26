import { useState, type ReactNode } from 'react';

import { sameAddress } from '../../address/address';
import { Dialog } from '../../components/Dialog';
import { sendCopy } from '../../copy/send';
import { contactLookalike } from '../../send/contactLookalike';
import type { OwnWallet } from '../../send/recipient';
import { recentsOf } from '../../send/useRecipient';
import {
  addContact,
  maxContactName,
  removeContact,
  updateContact,
  type ContactError,
} from '../../store/persona';
import { useStore } from '../../store/store';
import { useWallet } from '../../wallet/context';
import { ContactSheet } from './ContactSheet';

const copy = sendCopy.contacts;

interface Editing {
  mode: 'save' | 'edit';
  address: string;
  /** A new sheet each time it opens, so the fields start from the contact and not from the last one. */
  opening: number;
}

export interface ContactToast {
  message: string;
  caption: string;
}

function refusal(error: ContactError): string {
  switch (error.kind) {
    case 'duplicate':
      return copy.duplicate(error.existing);
    case 'name-empty':
      return copy.nameHelp;
    case 'name-too-long':
      return copy.nameTooLong(maxContactName);
    case 'note-too-long':
    case 'bad-address':
    case 'missing':
      return copy.failed;
  }
}

/**
 * Saving, editing and removing address-book contacts for the send flow: the sheet, the removal
 * question and the toast that confirms each. The contact list is the persona's own, so the decoy
 * persona gets the same behaviour and writes the same shape.
 */
export function useContactEditor(own: readonly OwnWallet[]) {
  const wallet = useWallet();
  const persona = useStore(wallet.persona, (value) => value);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const [removing, setRemoving] = useState<{ address: string; name: string } | null>(null);
  const [savedHere, setSavedHere] = useState<string | null>(null);
  const [toast, setToast] = useState<ContactToast | null>(null);

  const saved = (address: string) =>
    persona.contacts.find((entry) => sameAddress(entry.address, address));

  function open(address: string, mode: 'save' | 'edit') {
    setProblem(undefined);
    setEditing((before) => ({ mode, address, opening: (before?.opening ?? 0) + 1 }));
    setSheetOpen(true);
  }

  function save(value: { name: string; note: string }) {
    if (editing === null) return;
    const data = wallet.persona.get();
    const result =
      editing.mode === 'edit'
        ? updateContact(data, editing.address, value)
        : addContact(data, { ...value, address: editing.address });
    if (!result.ok) {
      setProblem(refusal(result.error));
      return;
    }
    wallet.persona.set(() => result.data);
    setSheetOpen(false);
    if (editing.mode === 'save') setSavedHere(editing.address);
    setToast({ message: copy.saved, caption: value.name });
  }

  function remove() {
    if (removing === null) return;
    wallet.persona.set((data) => removeContact(data, removing.address));
    setRemoving(null);
    setSheetOpen(false);
    setToast({ message: copy.removed, caption: removing.name });
  }

  const current = editing === null ? undefined : saved(editing.address);

  const lookalike =
    editing?.mode === 'save'
      ? contactLookalike(editing.address, {
          contacts: persona.contacts,
          recents: recentsOf(persona.sent),
          own,
          now: wallet.nowMs(),
        })
      : null;

  const dialogs: ReactNode =
    editing === null ? null : (
      <>
        <ContactSheet
          key={editing.opening}
          visible={sheetOpen}
          mode={editing.mode}
          address={editing.address}
          {...(current === undefined
            ? {}
            : {
                initial: {
                  name: current.name,
                  ...(current.note === undefined ? {} : { note: current.note }),
                },
              })}
          lookalike={lookalike === null ? null : { label: lookalike.label }}
          {...(problem === undefined ? {} : { problem })}
          onSave={save}
          onRemove={() => {
            setRemoving({ address: editing.address, name: current?.name ?? '' });
          }}
          onDismiss={() => {
            setSheetOpen(false);
          }}
        />
        <Dialog
          visible={removing !== null}
          variant="destructive"
          title={copy.removeTitle(removing?.name ?? '')}
          body={copy.removeBody(removing?.name ?? '')}
          confirm={{ label: copy.removeConfirm, onPress: remove }}
          cancel={{
            label: copy.removeCancel,
            onPress: () => {
              setRemoving(null);
            },
          }}
          testID="contact-remove-dialog"
        />
      </>
    );

  return {
    /** Opens the sheet to name an address, or to change the contact already at it. */
    open,
    /** The name an address was saved under from this screen, so the success page can say so. */
    savedHere: (address: string): string | null =>
      savedHere !== null && sameAddress(savedHere, address) ? (saved(address)?.name ?? null) : null,
    isSaved: (address: string): boolean => saved(address) !== undefined,
    toast,
    clearToast: () => {
      setToast(null);
    },
    dialogs,
  };
}
