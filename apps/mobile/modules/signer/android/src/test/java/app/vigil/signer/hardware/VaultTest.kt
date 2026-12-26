package app.vigil.signer.hardware

import app.vigil.signer.core.Provisioned
import app.vigil.signer.core.SlotLetter
import java.security.SecureRandom
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

internal class MemoryFiles : BlobFiles {
  val files = linkedMapOf<String, ByteArray>()
  val writes = mutableListOf<Set<String>>()

  override fun read(name: String) = files[name]

  override fun writeAll(blobs: Map<String, ByteArray>) {
    writes += blobs.keys
    files.putAll(blobs)
  }

  override fun delete(name: String) {
    files.remove(name)
  }

  override fun names() = files.keys.sorted()
}

// A stand-in for AES-GCM with the properties the vault relies on: a fresh nonce on every call
// and a failure on bytes it did not produce.
internal class MaskWrapper : Wrapper {
  private val random = SecureRandom()

  override fun wrap(plain: ByteArray): ByteArray {
    val nonce = ByteArray(12).also(random::nextBytes)
    return nonce + ByteArray(plain.size) { (plain[it].toInt() xor nonce[it % 12].toInt()).toByte() } + ByteArray(16)
  }

  override fun unwrap(wrapped: ByteArray): ByteArray {
    if (wrapped.size < 28 || wrapped.takeLast(16).any { it != 0.toByte() }) throw VaultCorrupted()
    val nonce = wrapped.copyOfRange(0, 12)
    val body = wrapped.copyOfRange(12, wrapped.size - 16)
    return ByteArray(body.size) { (body[it].toInt() xor nonce[it % 12].toInt()).toByte() }
  }
}

class VaultTest {
  private val files = MemoryFiles()
  private val vault = Vault(files, MaskWrapper())

  private fun provisioned() = Provisioned(
    slotA = ByteArray(582) { 1 },
    slotB = ByteArray(582) { 2 },
    storeA = ByteArray(64) { 3 },
    storeB = ByteArray(64) { 4 },
    installSalt = ByteArray(32) { 5 },
    filter = ByteArray(128) { 6 },
  )

  @Test
  fun `provisioning stores everything wrapped and writes the marker last`() {
    vault.writeProvisioned(provisioned(), ByteArray(BioBlob.SIZE) { 7 })
    assertEquals(setOf(Vault.MARKER), files.writes.last())
    assertTrue(vault.isProvisioned())
    assertArrayEquals(ByteArray(582) { 1 }, vault.slots().first)
    assertArrayEquals(ByteArray(582) { 2 }, vault.slots().second)
    assertArrayEquals(ByteArray(64) { 4 }, vault.stores().second)
    assertArrayEquals(ByteArray(32) { 5 }, vault.installSalt())
    // A wrapped slot is a constant 28 bytes bigger than the blob and shows nothing else.
    assertEquals(582 + 28, files.files.getValue(Vault.slotName(SlotLetter.A)).size)
  }

  @Test
  fun `a killed provisioning is recognised and discarded`() {
    files.files[Vault.slotName(SlotLetter.A)] = ByteArray(10)
    assertFalse(vault.isProvisioned())
    assertTrue(vault.discardIncomplete())
    assertEquals(emptyList<String>(), files.names())
    assertFalse(vault.discardIncomplete())
  }

  @Test
  fun `a completed install is never discarded`() {
    vault.writeProvisioned(provisioned(), ByteArray(BioBlob.SIZE))
    assertFalse(vault.discardIncomplete())
    assertTrue(vault.isProvisioned())
  }

  @Test
  fun `writing one slot changes both slot files and no other`() {
    vault.writeProvisioned(provisioned(), ByteArray(BioBlob.SIZE))
    val before = files.files.mapValues { it.value.copyOf() }
    vault.writeSlot(SlotLetter.B, ByteArray(582) { 9 })
    val changed = files.files.filter { !it.value.contentEquals(before.getValue(it.key)) }.keys
    assertEquals(setOf(Vault.slotName(SlotLetter.A), Vault.slotName(SlotLetter.B)), changed)
    assertArrayEquals(ByteArray(582) { 1 }, vault.slots().first)
    assertArrayEquals(ByteArray(582) { 9 }, vault.slots().second)
  }

  @Test
  fun `writing one persona store changes both store files`() {
    vault.writeProvisioned(provisioned(), ByteArray(BioBlob.SIZE))
    val before = files.files.mapValues { it.value.copyOf() }
    vault.writeStore(SlotLetter.A, ByteArray(64) { 8 })
    listOf(SlotLetter.A, SlotLetter.B).forEach {
      assertNotEquals(before.getValue(Vault.storeName(it)).toList(), files.files.getValue(Vault.storeName(it)).toList())
    }
    assertArrayEquals(ByteArray(64) { 4 }, vault.stores().second)
  }

  @Test
  fun `a pair is written in one call so a kill leaves both old or both new`() {
    vault.writeProvisioned(provisioned(), ByteArray(BioBlob.SIZE))
    vault.writeSlot(SlotLetter.A, ByteArray(582))
    assertEquals(setOf(Vault.slotName(SlotLetter.A), Vault.slotName(SlotLetter.B)), files.writes.last())
  }

  @Test
  fun `file names do not say which persona is real`() {
    vault.writeProvisioned(provisioned(), ByteArray(BioBlob.SIZE))
    assertEquals(
      listOf("bio.blob", "install.filter", "install.flags", "install.ok", "install.salt", "persona-a.store", "persona-b.store", "slot-a.blob", "slot-b.blob"),
      files.names(),
    )
  }

  @Test
  fun `unwrapping bytes that were not wrapped here fails`() {
    vault.writeProvisioned(provisioned(), ByteArray(BioBlob.SIZE))
    files.files[Vault.slotName(SlotLetter.A)] = ByteArray(610) { 1 }
    assertThrows(VaultCorrupted::class.java) { vault.slots() }
  }

  @Test
  fun `shared settings live in the marker and survive each other`() {
    vault.writeProvisioned(provisioned(), ByteArray(BioBlob.SIZE))
    assertEquals(Vault.Flags(), vault.flags())
    vault.writeFlags(Vault.Flags(biometricEnrolled = true))
    assertEquals(Vault.Flags(biometricEnrolled = true), vault.flags())
    val changed = Vault.Flags(biometricEnrolled = false, biometricsChanged = true, biometricsOffByChange = true)
    vault.writeFlags(changed)
    assertEquals(changed, vault.flags())
    vault.writeFlags(Vault.Flags(biometricEnrolled = true, biometricsOffByChange = true))
    assertEquals(Vault.Flags(biometricEnrolled = true, biometricsOffByChange = true), vault.flags())
    assertTrue(vault.isProvisioned())
  }

  @Test
  fun `erase removes every file`() {
    vault.writeProvisioned(provisioned(), ByteArray(BioBlob.SIZE))
    vault.erase()
    assertEquals(emptyList<String>(), files.names())
    assertFalse(vault.isProvisioned())
  }

  @Test
  fun `a wallet with no marker does not exist`() {
    assertFalse(vault.isProvisioned())
    vault.writeProvisioned(provisioned(), ByteArray(BioBlob.SIZE))
    assertTrue(vault.isProvisioned())
  }

  @Test
  fun `there is no backup file until one is written`() {
    vault.writeProvisioned(provisioned(), ByteArray(BioBlob.SIZE))
    assertEquals(null, vault.backupFile())
  }

  @Test
  fun `a slot and its backup file are written in one call`() {
    vault.writeProvisioned(provisioned(), ByteArray(BioBlob.SIZE))
    vault.writeSlotAndBackup(SlotLetter.A, ByteArray(582) { 9 }, ByteArray(40) { 8 })
    assertEquals(
      setOf(Vault.slotName(SlotLetter.A), Vault.slotName(SlotLetter.B), Vault.BACKUP),
      files.writes.last(),
    )
    assertArrayEquals(ByteArray(582) { 9 }, vault.slots().first)
    assertArrayEquals(ByteArray(582) { 2 }, vault.slots().second)
    assertArrayEquals(ByteArray(40) { 8 }, vault.backupFile())
  }

  @Test
  fun `a restored wallet keeps the file it came from`() {
    vault.writeProvisioned(provisioned(), ByteArray(BioBlob.SIZE), backupFile = ByteArray(40) { 5 })
    assertArrayEquals(ByteArray(40) { 5 }, vault.backupFile())
    assertEquals(setOf(Vault.MARKER), files.writes.last())
  }

  @Test
  fun `a persona's slot and store change together`() {
    vault.writeProvisioned(provisioned(), ByteArray(BioBlob.SIZE))
    vault.writePersona(SlotLetter.B, ByteArray(582) { 9 }, ByteArray(64) { 8 })
    assertEquals(
      setOf(Vault.slotName(SlotLetter.A), Vault.slotName(SlotLetter.B), Vault.storeName(SlotLetter.A), Vault.storeName(SlotLetter.B)),
      files.writes.last(),
    )
    assertArrayEquals(ByteArray(582) { 1 }, vault.slots().first)
    assertArrayEquals(ByteArray(582) { 9 }, vault.slots().second)
    assertArrayEquals(ByteArray(64) { 3 }, vault.stores().first)
    assertArrayEquals(ByteArray(64) { 8 }, vault.stores().second)
  }

  @Test
  fun `the flag cache exists from setup at its fixed size and is empty`() {
    vault.writeProvisioned(provisioned(), ByteArray(BioBlob.SIZE))
    assertArrayEquals(ByteArray(0), vault.installFlags())
    assertEquals(Vault.FLAGS_CAPACITY + 28, files.files.getValue(Vault.FLAGS).size)
  }

  @Test
  fun `a cache written later has the size of the empty one`() {
    vault.writeProvisioned(provisioned(), ByteArray(BioBlob.SIZE))
    val text = ByteArray(300_000) { 'x'.code.toByte() }
    vault.writeInstallFlags(text)
    assertArrayEquals(text, vault.installFlags())
    assertEquals(Vault.FLAGS_CAPACITY + 28, files.files.getValue(Vault.FLAGS).size)
  }

  @Test
  fun `a cache that does not fit is refused and the old one stays`() {
    vault.writeProvisioned(provisioned(), ByteArray(BioBlob.SIZE))
    vault.writeInstallFlags(ByteArray(10) { 1 })
    assertThrows(VaultCorrupted::class.java) { vault.writeInstallFlags(ByteArray(Vault.FLAGS_CAPACITY)) }
    assertArrayEquals(ByteArray(10) { 1 }, vault.installFlags())
  }

  @Test
  fun `an install from before the cache existed reads as having none`() {
    vault.writeProvisioned(provisioned(), ByteArray(BioBlob.SIZE))
    files.delete(Vault.FLAGS)
    assertEquals(null, vault.installFlags())
  }

  @Test
  fun `a cache whose stated length is impossible is corrupt`() {
    vault.writeProvisioned(provisioned(), ByteArray(BioBlob.SIZE))
    val plain = ByteArray(Vault.FLAGS_CAPACITY)
    plain[0] = 0x7f
    files.files[Vault.FLAGS] = MaskWrapper().wrap(plain)
    assertThrows(VaultCorrupted::class.java) { vault.installFlags() }
  }

  @Test
  fun `writing the cache or the filter touches no other file`() {
    vault.writeProvisioned(provisioned(), ByteArray(BioBlob.SIZE))
    vault.writeInstallFlags(ByteArray(5))
    assertEquals(setOf(Vault.FLAGS), files.writes.last())
    vault.writeFilter(ByteArray(128) { 9 })
    assertEquals(setOf(Vault.FILTER), files.writes.last())
    assertArrayEquals(ByteArray(128) { 9 }, vault.filter())
  }
}

class VaultEnvelopeTest {
  private class Counting(private val inner: Wrapper) : Wrapper {
    var unwraps = 0

    override fun wrap(plain: ByteArray) = inner.wrap(plain)

    override fun unwrap(wrapped: ByteArray): ByteArray {
      unwraps++
      return inner.unwrap(wrapped)
    }
  }

  private val files = MemoryFiles()
  private val counting = Counting(MaskWrapper())
  private val vault = Vault(files, EnvelopeWrapper(counting))
  private val old = Vault(files, MaskWrapper())

  private fun store(fill: Int) = ByteArray(1024) { fill.toByte() }

  private fun seed(target: Vault) {
    target.writeProvisioned(
      Provisioned(ByteArray(582) { 1 }, ByteArray(582) { 2 }, store(3), store(4), ByteArray(32) { 5 }, ByteArray(128) { 6 }),
      ByteArray(BioBlob.SIZE) { 7 },
    )
  }


  @Test
  fun `a store written in the earlier format is read, and the next write moves both members to the new one`() {
    seed(old)
    val before = files.files[Vault.storeName(SlotLetter.A)]!!
    assertArrayEquals(store(3), vault.stores().first)
    vault.writeStore(SlotLetter.A, store(9))
    assertArrayEquals(store(9), vault.stores().first)
    assertArrayEquals(store(4), vault.stores().second)
    // The one-time change: the new blobs are longer than the old by the same fixed amount.
    assertTrue(files.files[Vault.storeName(SlotLetter.A)]!!.size > before.size)
    assertEquals(files.files[Vault.storeName(SlotLetter.A)]!!.size, files.files[Vault.storeName(SlotLetter.B)]!!.size)
  }

  @Test
  fun `both members are rewritten with equal sizes whichever one changes`() {
    seed(vault)
    for (letter in SlotLetter.entries) {
      val a = files.files[Vault.storeName(SlotLetter.A)]!!
      val b = files.files[Vault.storeName(SlotLetter.B)]!!
      vault.writeStore(letter, store(8))
      val newA = files.files[Vault.storeName(SlotLetter.A)]!!
      val newB = files.files[Vault.storeName(SlotLetter.B)]!!
      assertNotEquals(a.toList(), newA.toList())
      assertNotEquals(b.toList(), newB.toList())
      assertEquals(newA.size, newB.size)
    }
  }

  @Test
  fun `a write that is given the pair it just read opens nothing again`() {
    seed(vault)
    val current = vault.stores()
    val opened = counting.unwraps
    vault.writeStore(SlotLetter.B, store(7), current)
    assertEquals(opened, counting.unwraps)
    assertArrayEquals(store(7), vault.stores().second)
    assertArrayEquals(store(3), vault.stores().first)
  }

  @Test
  fun `the install flags keep their fixed size under the new format`() {
    vault.writeInstallFlags(ByteArray(10))
    val small = files.files[Vault.FLAGS]!!.size
    vault.writeInstallFlags(ByteArray(5000))
    assertEquals(small, files.files[Vault.FLAGS]!!.size)
    assertEquals(5000, vault.installFlags()!!.size)
  }
}
