package app.vigil.signer.logic

import org.junit.Assert.assertEquals
import org.junit.Test

class EraseGateTest {
  @Test
  fun `the password path needs an open session and asks for the password`() {
    assertEquals(EraseRoute.AskPassword, EraseGate.route("password", sessionOpen = true, hasScreenLock = true))
    assertEquals(EraseRoute.AskPassword, EraseGate.route("password", sessionOpen = true, hasScreenLock = false))
    assertEquals(EraseRoute.Refused, EraseGate.route("password", sessionOpen = false, hasScreenLock = true))
  }

  @Test
  fun `the device path is the locked wallet's way out and asks for the screen lock`() {
    assertEquals(EraseRoute.AskDeviceCredential, EraseGate.route("device", sessionOpen = false, hasScreenLock = true))
  }

  @Test
  fun `the device path is refused while a session is open so settings must use the password`() {
    assertEquals(EraseRoute.Refused, EraseGate.route("device", sessionOpen = true, hasScreenLock = true))
    assertEquals(EraseRoute.Refused, EraseGate.route("device", sessionOpen = true, hasScreenLock = false))
  }

  @Test
  fun `without a screen lock the device path is refused rather than gated by a dialog alone`() {
    assertEquals(EraseRoute.Refused, EraseGate.route("device", sessionOpen = false, hasScreenLock = false))
  }

  @Test
  fun `an unknown path is refused`() {
    assertEquals(EraseRoute.Refused, EraseGate.route("", sessionOpen = true, hasScreenLock = true))
    assertEquals(EraseRoute.Refused, EraseGate.route("Password", sessionOpen = true, hasScreenLock = true))
  }
}
