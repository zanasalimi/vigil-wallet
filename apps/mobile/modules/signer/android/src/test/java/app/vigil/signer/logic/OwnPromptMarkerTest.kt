package app.vigil.signer.logic

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class OwnPromptMarkerTest {
  private var now = 1_000L
  private val marker = OwnPromptMarker { now }

  @Test
  fun `no mark, no age`() {
    assertNull(marker.ageMillis())
  }

  @Test
  fun `a mark tells how long ago the prompt opened`() {
    marker.mark()
    now += 4_000
    marker.enteredBackground()
    now += 6_000
    assertEquals(10_000L, marker.ageMillis())
  }

  @Test
  fun `a mark ends after two minutes`() {
    marker.mark()
    now += OwnPromptMarker.MAX_MILLIS
    assertEquals(OwnPromptMarker.MAX_MILLIS, marker.ageMillis())
    now += 1
    assertNull(marker.ageMillis())
  }

  @Test
  fun `a mark set while already away is ignored`() {
    marker.enteredBackground()
    marker.mark()
    assertNull(marker.ageMillis())
  }

  @Test
  fun `coming back to the app ends the mark`() {
    marker.mark()
    marker.enteredBackground()
    marker.becameActive()
    assertNull(marker.ageMillis())
  }

  @Test
  fun `a device lock ends the mark`() {
    marker.mark()
    marker.deviceLocked()
    assertNull(marker.ageMillis())
  }

  @Test
  fun `a clock that runs backwards ends the mark`() {
    marker.mark()
    now -= 1
    assertNull(marker.ageMillis())
  }
}
