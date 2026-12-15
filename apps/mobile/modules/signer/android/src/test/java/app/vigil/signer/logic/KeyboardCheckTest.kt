package app.vigil.signer.logic

import android.content.pm.ApplicationInfo
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class KeyboardCheckTest {
  private val system = InputMethod("com.google.android.inputmethod.latin/.LatinIME", ApplicationInfo.FLAG_SYSTEM)
  private val updated = InputMethod("com.samsung.android.honeyboard/.service.HoneyBoardService", ApplicationInfo.FLAG_UPDATED_SYSTEM_APP)
  private val store = InputMethod("com.example.keyboard/.Ime", 0)
  private val enabled = listOf(system, updated, store)

  @Test
  fun `a keyboard shipped with the system needs no warning`() {
    assertTrue(KeyboardCheck.isSystem(system.id, enabled))
  }

  @Test
  fun `a system keyboard updated from the store is still a system one`() {
    assertTrue(KeyboardCheck.isSystem(updated.id, enabled))
  }

  @Test
  fun `a keyboard installed by the user is warned about`() {
    assertFalse(KeyboardCheck.isSystem(store.id, enabled))
  }

  @Test
  fun `a default that cannot be resolved is warned about`() {
    assertFalse(KeyboardCheck.isSystem(null, enabled))
    assertFalse(KeyboardCheck.isSystem("com.gone/.Ime", enabled))
    assertFalse(KeyboardCheck.isSystem(system.id, emptyList()))
  }
}
