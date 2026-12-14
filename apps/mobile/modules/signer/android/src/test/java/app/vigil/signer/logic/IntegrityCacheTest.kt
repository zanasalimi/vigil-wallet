package app.vigil.signer.logic

import org.junit.After
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class IntegrityCacheTest {
  @After
  fun reset() = IntegrityCache.clear()

  private fun result(device: DeviceState, app: AppState) = DeviceIntegrity(device, app, emptyList())

  @Test
  fun `nothing recorded yet means no warning`() {
    assertFalse(IntegrityCache.warns)
  }

  @Test
  fun `a compromised device warns`() {
    IntegrityCache.record(result(DeviceState.Compromised, AppState.Verified))
    assertTrue(IntegrityCache.warns)
  }

  @Test
  fun `a tampered app warns`() {
    IntegrityCache.record(result(DeviceState.Clean, AppState.Tampered))
    assertTrue(IntegrityCache.warns)
  }

  @Test
  fun `clean, unknown and unverified builds stay quiet on the sheet`() {
    IntegrityCache.record(result(DeviceState.Clean, AppState.Verified))
    assertFalse(IntegrityCache.warns)
    IntegrityCache.record(result(DeviceState.Unknown, AppState.Unknown))
    assertFalse(IntegrityCache.warns)
    IntegrityCache.record(result(DeviceState.Clean, AppState.UnverifiedBuild))
    assertFalse(IntegrityCache.warns)
  }

  @Test
  fun `the latest run replaces the earlier one`() {
    IntegrityCache.record(result(DeviceState.Compromised, AppState.Verified))
    IntegrityCache.record(result(DeviceState.Clean, AppState.Verified))
    assertFalse(IntegrityCache.warns)
  }
}
