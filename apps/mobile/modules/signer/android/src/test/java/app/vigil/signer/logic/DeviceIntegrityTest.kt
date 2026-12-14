package app.vigil.signer.logic

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class DeviceIntegrityTest {
  private fun probe(signal: IntegritySignal, result: () -> Boolean) = IntegrityProbe(signal, result)

  @Test
  fun `no probe finding anything is clean`() {
    val (state, signals) = IntegrityPolicy.device(
      listOf(probe(IntegritySignal.SuBinary) { false }, probe(IntegritySignal.TestKeys) { false }),
    )
    assertEquals(DeviceState.Clean, state)
    assertTrue(signals.isEmpty())
  }

  @Test
  fun `every probe that finds something is reported`() {
    val (state, signals) = IntegrityPolicy.device(
      listOf(
        probe(IntegritySignal.SuBinary) { true },
        probe(IntegritySignal.TestKeys) { false },
        probe(IntegritySignal.Magisk) { true },
      ),
    )
    assertEquals(DeviceState.Compromised, state)
    assertEquals(listOf(IntegritySignal.SuBinary, IntegritySignal.Magisk), signals)
  }

  @Test
  fun `a probe that fails and finds nothing else is unknown, not clean`() {
    val (state, signals) = IntegrityPolicy.device(
      listOf(probe(IntegritySignal.SuBinary) { false }, probe(IntegritySignal.Magisk) { error("denied") }),
    )
    assertEquals(DeviceState.Unknown, state)
    assertTrue(signals.isEmpty())
  }

  @Test
  fun `a finding outranks a probe that failed`() {
    val (state, signals) = IntegrityPolicy.device(
      listOf(probe(IntegritySignal.TestKeys) { true }, probe(IntegritySignal.Magisk) { error("denied") }),
    )
    assertEquals(DeviceState.Compromised, state)
    assertEquals(listOf(IntegritySignal.TestKeys), signals)
  }

  @Test
  fun `no probes at all is unknown`() {
    assertEquals(DeviceState.Unknown, IntegrityPolicy.device(emptyList()).first)
  }

  @Test
  fun `the wire form names only states and signals`() {
    val wire = DeviceIntegrity(DeviceState.Compromised, AppState.Tampered, listOf(IntegritySignal.WritableSystem)).toWire()
    assertEquals(
      mapOf("device" to "compromised", "app" to "tampered", "signals" to listOf("writable_system")),
      wire,
    )
  }

  @Test
  fun `the unknown result is what a failed check reports`() {
    assertEquals(
      mapOf("device" to "unknown", "app" to "unknown", "signals" to emptyList<String>()),
      DeviceIntegrity.Unknown.toWire(),
    )
  }
}
