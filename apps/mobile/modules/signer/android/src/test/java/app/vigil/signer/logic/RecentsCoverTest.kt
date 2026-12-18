package app.vigil.signer.logic

import org.junit.Assert.assertEquals
import org.junit.Test

class RecentsCoverTest {
  @Test
  fun `api 33 and later opt out and older versions draw an overlay`() {
    assertEquals(RecentsCover.BlackOverlay, RecentsCoverPolicy.forSdk(29))
    assertEquals(RecentsCover.BlackOverlay, RecentsCoverPolicy.forSdk(32))
    assertEquals(RecentsCover.SystemOptOut, RecentsCoverPolicy.forSdk(33))
    assertEquals(RecentsCover.SystemOptOut, RecentsCoverPolicy.forSdk(35))
  }
}
