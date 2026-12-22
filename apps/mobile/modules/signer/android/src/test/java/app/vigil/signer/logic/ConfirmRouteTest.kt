package app.vigil.signer.logic

import org.junit.Assert.assertEquals
import org.junit.Test

class ConfirmRouteTest {
  @Test
  fun `a screen lock with a presence key confirms with the system prompt`() {
    assertEquals(ConfirmRoute.Prompt, ConfirmRoute.of(presenceAvailable = true, hasScreenLock = true, hasPresenceKey = true))
  }

  @Test
  fun `no screen lock says so and takes the password`() {
    assertEquals(ConfirmRoute.PasswordNoScreenLock, ConfirmRoute.of(presenceAvailable = true, hasScreenLock = false, hasPresenceKey = false))
    assertEquals(ConfirmRoute.PasswordNoScreenLock, ConfirmRoute.of(presenceAvailable = false, hasScreenLock = false, hasPresenceKey = true))
  }

  @Test
  fun `a screen lock but no key never claims there is no screen lock and sets the key up again`() {
    assertEquals(ConfirmRoute.PasswordRepair, ConfirmRoute.of(presenceAvailable = true, hasScreenLock = true, hasPresenceKey = false))
  }

  @Test
  fun `a screen lock with no usable biometric prompt takes the password without a repair`() {
    assertEquals(ConfirmRoute.PasswordNoPrompt, ConfirmRoute.of(presenceAvailable = false, hasScreenLock = true, hasPresenceKey = true))
    assertEquals(ConfirmRoute.PasswordNoPrompt, ConfirmRoute.of(presenceAvailable = false, hasScreenLock = true, hasPresenceKey = false))
  }
}
