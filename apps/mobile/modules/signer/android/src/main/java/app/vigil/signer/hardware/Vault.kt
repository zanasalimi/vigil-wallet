package app.vigil.signer.hardware

import app.vigil.signer.core.Provisioned
import app.vigil.signer.core.SlotLetter

/** Hardware-backed AES-GCM around everything stored. A fresh nonce on every call. */
interface Wrapper {
  fun wrap(plain: ByteArray): ByteArray

  /** Throws [VaultCorrupted] when the bytes were not produced by [wrap] on this device. */
  fun unwrap(wrapped: ByteArray): ByteArray
}

class VaultCorrupted : Exception("Stored data could not be opened")

/** Named byte blobs on disk. [writeAll] replaces every file or none of them. */
interface BlobFiles {
  fun read(name: String): ByteArray?

  fun writeAll(blobs: Map<String, ByteArray>)

  fun delete(name: String)

  fun names(): List<String>
}

/**
 * Everything the app stores about keys, in outer-wrapped files. Each write to one member of a
 * pair re-wraps both, so a copy of the storage taken before and after any change shows both
 * members changing and reveals nothing about which one was written.
 */
class Vault(private val files: BlobFiles, private val wrapper: Wrapper) {
  /** A completed provisioning leaves this marker last, so a killed run is recognisable. */
  fun isProvisioned(): Boolean = files.read(MARKER) != null

  /** Removes anything a run that never completed left behind. Returns true if there was any. */
  fun discardIncomplete(): Boolean {
    if (isProvisioned() || files.names().isEmpty()) return false
    erase()
    return true
  }

  fun writeProvisioned(provisioned: Provisioned, bioBlob: ByteArray) {
    files.writeAll(
      mapOf(
        slotName(SlotLetter.A) to wrapper.wrap(provisioned.slotA),
        slotName(SlotLetter.B) to wrapper.wrap(provisioned.slotB),
        storeName(SlotLetter.A) to wrapper.wrap(provisioned.storeA),
        storeName(SlotLetter.B) to wrapper.wrap(provisioned.storeB),
        SALT to wrapper.wrap(provisioned.installSalt),
        FILTER to wrapper.wrap(provisioned.filter),
        BIO to wrapper.wrap(bioBlob),
      ),
    )
    files.writeAll(mapOf(MARKER to wrapper.wrap(byteArrayOf(0))))
  }

  /** Settings both personas share, kept in the marker so they are never a file of their own. */
  data class Flags(val biometricEnrolled: Boolean = false, val passcode: Boolean = false)

  fun flags(): Flags {
    val byte = open(MARKER).firstOrNull()?.toInt() ?: 0
    return Flags(biometricEnrolled = byte and BIOMETRIC_BIT != 0, passcode = byte and PASSCODE_BIT != 0)
  }

  fun writeFlags(flags: Flags) {
    val byte = (if (flags.biometricEnrolled) BIOMETRIC_BIT else 0) or (if (flags.passcode) PASSCODE_BIT else 0)
    files.writeAll(mapOf(MARKER to wrapper.wrap(byteArrayOf(byte.toByte()))))
  }

  fun slots(): Pair<ByteArray, ByteArray> = pair(::slotName)

  fun stores(): Pair<ByteArray, ByteArray> = pair(::storeName)

  fun installSalt(): ByteArray = open(SALT)

  fun filter(): ByteArray = open(FILTER)

  fun bioBlob(): ByteArray = open(BIO)

  fun writeSlot(letter: SlotLetter, blob: ByteArray) = writePair(::slotName, letter, blob)

  fun writeStore(letter: SlotLetter, sealed: ByteArray) = writePair(::storeName, letter, sealed)

  fun writeFilter(filter: ByteArray) {
    files.writeAll(mapOf(FILTER to wrapper.wrap(filter)))
  }

  fun writeBioBlob(blob: ByteArray) {
    files.writeAll(mapOf(BIO to wrapper.wrap(blob)))
  }

  fun erase() {
    files.names().forEach(files::delete)
  }

  private fun open(name: String): ByteArray = wrapper.unwrap(files.read(name) ?: throw VaultCorrupted())

  private fun pair(name: (SlotLetter) -> String) = open(name(SlotLetter.A)) to open(name(SlotLetter.B))

  private fun writePair(name: (SlotLetter) -> String, letter: SlotLetter, replacement: ByteArray) {
    val (a, b) = pair(name)
    val updated = if (letter == SlotLetter.A) replacement to b else a to replacement
    files.writeAll(
      mapOf(
        name(SlotLetter.A) to wrapper.wrap(updated.first),
        name(SlotLetter.B) to wrapper.wrap(updated.second),
      ),
    )
  }

  companion object {
    const val MARKER = "install.ok"
    const val SALT = "install.salt"
    const val FILTER = "install.filter"
    const val BIO = "bio.blob"
    private const val BIOMETRIC_BIT = 1
    private const val PASSCODE_BIT = 2

    // Neutral names: nothing here says which slot is real.
    fun slotName(letter: SlotLetter) = "slot-${letter.name.lowercase()}.blob"

    fun storeName(letter: SlotLetter) = "persona-${letter.name.lowercase()}.store"
  }
}
