package app.vigil.signer.logic

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class CapturePolicyTest {
  @Test
  fun `a release build blocks capture whatever the fixtures flag says`() {
    assertTrue(CapturePolicy.blocked(debugBuild = false, devFixtures = false))
    assertTrue(CapturePolicy.blocked(debugBuild = false, devFixtures = true))
  }

  @Test
  fun `a debug build without the fixtures flag still blocks capture`() {
    assertTrue(CapturePolicy.blocked(debugBuild = true, devFixtures = false))
  }

  @Test
  fun `only a debug build with the fixtures flag lets a screenshot through`() {
    assertFalse(CapturePolicy.blocked(debugBuild = true, devFixtures = true))
  }
}
