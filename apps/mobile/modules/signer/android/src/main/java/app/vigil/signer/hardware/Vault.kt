package app.vigil.signer.hardware

import app.vigil.signer.core.Provisioned
import app.vigil.signer.core.SlotLetter
import java.nio.ByteBuffer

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

  /** [backupFile] is set when the wallet was restored from a file, which stays the one to update. */
  fun writeProvisioned(provisioned: Provisioned, bioBlob: ByteArray, backupFile: ByteArray? = null) {
    files.writeAll(
      listOfNotNull(
        backupFile?.let { BACKUP to wrapper.wrap(it) },
        slotName(SlotLetter.A) to wrapper.wrap(provisioned.slotA),
        slotName(SlotLetter.B) to wrapper.wrap(provisioned.slotB),
        storeName(SlotLetter.A) to wrapper.wrap(provisioned.storeA),
        storeName(SlotLetter.B) to wrapper.wrap(provisioned.storeB),
        SALT to wrapper.wrap(provisioned.installSalt),
        FILTER to wrapper.wrap(provisioned.filter),
        FLAGS to wrapper.wrap(padFlags(ByteArray(0))),
        BIO to wrapper.wrap(bioBlob),
      ).toMap(),
    )
    files.writeAll(mapOf(MARKER to wrapper.wrap(byteArrayOf(0))))
  }

  /** Settings both personas share, kept in the marker so they are never a file of their own. */
  data class Flags(
    val biometricEnrolled: Boolean = false,
    /** The enrolled biometrics changed; the lock screen says so until the password opens the wallet. */
    val biometricsChanged: Boolean = false,
    /** Biometrics were turned off because they changed; Settings says so until they are turned on again. */
    val biometricsOffByChange: Boolean = false,
  )

  fun flags(): Flags {
    val byte = open(MARKER).firstOrNull()?.toInt() ?: 0
    return Flags(
      biometricEnrolled = byte and BIOMETRIC_BIT != 0,
      biometricsChanged = byte and CHANGED_BIT != 0,
      biometricsOffByChange = byte and OFF_BY_CHANGE_BIT != 0,
    )
  }

  fun writeFlags(flags: Flags) {
    var byte = 0
    if (flags.biometricEnrolled) byte = byte or BIOMETRIC_BIT
    if (flags.biometricsChanged) byte = byte or CHANGED_BIT
    if (flags.biometricsOffByChange) byte = byte or OFF_BY_CHANGE_BIT
    files.writeAll(mapOf(MARKER to wrapper.wrap(byteArrayOf(byte.toByte()))))
  }

  fun slots(): Pair<ByteArray, ByteArray> = pair(::slotName)

  fun stores(): Pair<ByteArray, ByteArray> = pair(::storeName)

  fun installSalt(): ByteArray = open(SALT)

  fun filter(): ByteArray = open(FILTER)

  /**
   * The install's public flag cache and feed cursor as the app serialised them. Null on an
   * install that predates the cache; empty until the first fetch. Readable without a persona.
   */
  fun installFlags(): ByteArray? = files.read(FLAGS)?.let { unpadFlags(wrapper.unwrap(it)) }

  /**
   * Replaces the cache. It is stored padded to one fixed size, so the file looks the same
   * whatever the feed holds and whichever persona fetched last. Throws [VaultCorrupted] when
   * [payload] does not fit, leaving the old cache in place.
   */
  fun writeInstallFlags(payload: ByteArray) {
    files.writeAll(mapOf(FLAGS to wrapper.wrap(padFlags(payload))))
  }

  fun bioBlob(): ByteArray = open(BIO)

  fun writeSlot(letter: SlotLetter, blob: ByteArray) = writePair(::slotName, letter, blob)

  /** The sealed backup file, shared by both personas. Null until a backup has been made. */
  fun backupFile(): ByteArray? = files.read(BACKUP)?.let(wrapper::unwrap)

  /** A slot and the backup file it was sealed against change together or not at all. */
  fun writeSlotAndBackup(letter: SlotLetter, slotBlob: ByteArray, backupFile: ByteArray) {
    val (a, b) = slots()
    val (first, second) = if (letter == SlotLetter.A) slotBlob to b else a to slotBlob
    files.writeAll(
      mapOf(
        slotName(SlotLetter.A) to wrapper.wrap(first),
        slotName(SlotLetter.B) to wrapper.wrap(second),
        BACKUP to wrapper.wrap(backupFile),
      ),
    )
  }

  /** A persona's slot and its store, written in one step as for a new second PIN. */
  fun writePersona(letter: SlotLetter, slotBlob: ByteArray, store: ByteArray) {
    val (slotA, slotB) = slots()
    val (storeA, storeB) = stores()
    val a = letter == SlotLetter.A
    files.writeAll(
      mapOf(
        slotName(SlotLetter.A) to wrapper.wrap(if (a) slotBlob else slotA),
        slotName(SlotLetter.B) to wrapper.wrap(if (a) slotB else slotBlob),
        storeName(SlotLetter.A) to wrapper.wrap(if (a) store else storeA),
        storeName(SlotLetter.B) to wrapper.wrap(if (a) storeB else store),
      ),
    )
  }

  /** [current] is the pair the caller has just read under the same lock; passing it spares opening both files again. */
  fun writeStore(letter: SlotLetter, sealed: ByteArray, current: Pair<ByteArray, ByteArray>? = null) =
    writePair(::storeName, letter, sealed, current)

  fun writeFilter(filter: ByteArray) {
    files.writeAll(mapOf(FILTER to wrapper.wrap(filter)))
  }

  fun writeBioBlob(blob: ByteArray) {
    files.writeAll(mapOf(BIO to wrapper.wrap(blob)))
  }

  fun erase() {
    files.names().forEach(files::delete)
  }

  private fun padFlags(payload: ByteArray): ByteArray {
    if (payload.size > FLAGS_CAPACITY - LENGTH_BYTES) throw VaultCorrupted()
    val padded = ByteArray(FLAGS_CAPACITY)
    ByteBuffer.wrap(padded).putInt(payload.size)
    payload.copyInto(padded, LENGTH_BYTES)
    return padded
  }

  private fun unpadFlags(padded: ByteArray): ByteArray {
    if (padded.size != FLAGS_CAPACITY) throw VaultCorrupted()
    val length = ByteBuffer.wrap(padded).getInt()
    if (length < 0 || length > FLAGS_CAPACITY - LENGTH_BYTES) throw VaultCorrupted()
    return padded.copyOfRange(LENGTH_BYTES, LENGTH_BYTES + length)
  }

  private fun open(name: String): ByteArray = wrapper.unwrap(files.read(name) ?: throw VaultCorrupted())

  private fun pair(name: (SlotLetter) -> String) = open(name(SlotLetter.A)) to open(name(SlotLetter.B))

  private fun writePair(name: (SlotLetter) -> String, letter: SlotLetter, replacement: ByteArray, current: Pair<ByteArray, ByteArray>? = null) {
    val (a, b) = current ?: pair(name)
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
    const val FLAGS = "install.flags"

    /** 500 flags with their facts fit well inside this; a fixed size keeps the file identical in every install. */
    const val FLAGS_CAPACITY = 512 * 1024
    private const val LENGTH_BYTES = 4
    const val BIO = "bio.blob"
    const val BACKUP = "backup.file"
    private const val BIOMETRIC_BIT = 1
    private const val CHANGED_BIT = 2
    private const val OFF_BY_CHANGE_BIT = 4

    // Neutral names: nothing here says which slot is real.
    fun slotName(letter: SlotLetter) = "slot-${letter.name.lowercase()}.blob"

    fun storeName(letter: SlotLetter) = "persona-${letter.name.lowercase()}.store"
  }
}
