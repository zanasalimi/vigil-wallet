# 0031. Envelope encryption for stored blobs

- Status: Accepted
- Date: 2026-12-19
- Amends: [0004](0004-key-storage-and-persona-partitioning.md) (storage wrapping on Android)

## Context

Every file the signer stores was encrypted whole by the hardware-backed `wrap` key. On Android the
persona stores and the flag cache are padded to 1 MB and 512 KB, and a save opened both store
files twice and wrapped both once, which is four megabytes of Keystore decryption and two of
encryption. The Keystore streams each call through binder in chunks, copying and concatenating
buffers as it goes, so a save took about 30 seconds on a debug emulator. It held the single
native call queue, so every other signer call waited, and the garbage it left slowed unrelated
network fetches to several seconds.

The cost is not in the cipher but in moving bulk bytes through the Keystore. The key itself does
not need to touch them.

## Decision

**The hardware key wraps a 32-byte data key; the data key encrypts the blob.** Each blob is
AES-256-GCM in software under a fresh random data key and a fresh 96-bit nonce. The data key is
stored in the blob wrapped by the same Keystore `wrap` key as before, so key properties are
unchanged: StrongBox where available, usable after first unlock for the push handler, deleted by
reset.

**Layout.** `"VGE"`, a version byte, the length of the wrapped data key, the wrapped data key, the
nonce, then ciphertext and tag. The header and wrapped key are authenticated as associated data,
so none of it can be changed unseen.

**Data keys live for one call.** A data key is generated per blob, used once and zeroed. Nothing
is cached between saves, so no key sits in memory while the app idles, no nonce can repeat under
one key, and a blob is self-contained: there is no separate key file whose loss or half-written
state could strand data. It costs one 32-byte Keystore call per blob, a few milliseconds.

**Old blobs stay readable.** The earlier format is a 12-byte nonce followed by the Keystore
ciphertext, and its first bytes are random, so a version byte cannot tell the two apart with
certainty. The reader tries the new format when the header matches and falls back to the Keystore
cipher when it does not parse or does not authenticate. A blob that fails both is reported as
corrupted. Old blobs are rewritten in the new format by the next write that touches them. Writes
go through temporary files and renames, so an interruption leaves each file either old or new,
and both are readable. The fallback is permanent: files that are never rewritten, such as the
install salt, stay in the earlier format for the life of the install, and forcing a migration
would only add a write path to get wrong. It is safe because the wrapped data key carries its own
authenticated context in the Keystore cipher, which the earlier format lacks, so a data key cut out
of a new blob and planted as an old-format file does not open on the fallback path.

**One read per save.** A persona save reads the store pair once under the wallet-list lock and
hands the same pair to the write, instead of opening both files a second time. Both members are
still rewritten on every save with the same size, so a snapshot of storage before and after shows
the same change whichever persona saved.

**iOS is unchanged.** Stored blobs use ECIES against the Secure Enclave key. The enclave performs
one key agreement per open whatever the size, and the AES-GCM over the bulk bytes already runs in
software, so there is no per-byte hardware cost to remove.

## Consequences

- A save drops from tens of seconds to milliseconds, and the queue and heap pressure go with it.
- New blobs are 66 bytes longer than old ones. Each file moves to the new format on its own next
  write; files never rewritten (the install salt) stay in the earlier format. Both members of a
  slot or store pair always move together, so the format never differs between personas.
- A data key exists in process memory for the length of one call, in a copy the code zeroes and a
  copy inside the cipher it cannot. Before, the plaintext blob was in memory just the same; the
  data key adds no new exposure beyond it.
- The software cipher is not hardware-isolated, but its key is never at rest unwrapped and the
  blobs it protects were already decrypted in the process to be used.

## Alternatives considered

- **One long-lived data key in memory.** Fewer Keystore calls, but a key held for the process
  lifetime and a single file to migrate and protect. Not worth a few milliseconds per blob.
- **Smaller padded stores.** Reduces the cost without removing it and changes what the padding
  hides.
- **Chunked Keystore calls tuned to the binder limit.** Still seconds for megabytes.
