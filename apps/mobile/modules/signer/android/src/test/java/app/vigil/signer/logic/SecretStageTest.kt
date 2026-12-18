package app.vigil.signer.logic

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SecretStageTest {
  private val stage = SecretStage()

  private fun bytes(text: String) = text.toByteArray()

  @Test
  fun `nothing confirmed means nothing to take`() {
    stage.stage(StageKind.New, bytes("correct horse"))
    assertNull(stage.take(StageKind.New))
  }

  @Test
  fun `a matching confirmation lets the same kind be taken once`() {
    stage.stage(StageKind.New, bytes("correct horse"))
    assertEquals(ConfirmResult.Matched(StageKind.New), stage.confirm(bytes("correct horse")))
    assertArrayEquals(bytes("correct horse"), stage.take(StageKind.New))
    assertNull(stage.take(StageKind.New))
  }

  @Test
  fun `a secret staged as confirmed is handed over once and only to its own kind`() {
    stage.stageConfirmed(StageKind.Backup, bytes("correct horse"))
    assertNull(stage.take(StageKind.New))
    assertArrayEquals(bytes("correct horse"), stage.take(StageKind.Backup))
    assertNull(stage.take(StageKind.Backup))
  }

  @Test
  fun `a confirmed secret is not handed to another purpose`() {
    stage.stage(StageKind.Second, bytes("correct horse"))
    stage.confirm(bytes("correct horse"))
    assertNull(stage.take(StageKind.New))
    assertNull(stage.take(StageKind.Change))
  }

  @Test
  fun `a mismatch keeps the first entry so the repeat can be typed again`() {
    stage.stage(StageKind.New, bytes("correct horse"))
    assertEquals(ConfirmResult.Mismatch, stage.confirm(bytes("correct house")))
    assertEquals(ConfirmResult.Matched(StageKind.New), stage.confirm(bytes("correct horse")))
  }

  @Test
  fun `confirming with nothing staged says so`() {
    assertEquals(ConfirmResult.NothingStaged, stage.confirm(bytes("x")))
  }

  @Test
  fun `the repeat is wiped whatever the answer`() {
    stage.stage(StageKind.New, bytes("correct horse"))
    val repeat = bytes("correct house")
    stage.confirm(repeat)
    assertTrue(repeat.all { it == 0.toByte() })
  }

  @Test
  fun `staging again wipes and replaces the previous secret`() {
    val first = bytes("first one!!")
    stage.stage(StageKind.New, first)
    stage.stage(StageKind.Change, bytes("second one"))
    assertTrue(first.all { it == 0.toByte() })
    assertEquals(StageKind.Change, stage.kind)
  }

  @Test
  fun `clearing wipes the held secret`() {
    val held = bytes("correct horse")
    stage.stage(StageKind.New, held)
    stage.clear()
    assertTrue(held.all { it == 0.toByte() })
    assertNull(stage.kind)
  }
}
