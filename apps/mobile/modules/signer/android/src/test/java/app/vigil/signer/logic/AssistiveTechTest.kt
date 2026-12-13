package app.vigil.signer.logic

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AssistiveTechTest {
  @Test
  fun `touch exploration needs two steps`() {
    assertTrue(AssistiveTech.needsTwoStep(true, emptyList()))
  }

  @Test
  fun `switch access and voice access need two steps without touch exploration`() {
    assertTrue(AssistiveTech.needsTwoStep(false, listOf("com.google.android.accessibility.switchaccess")))
    assertTrue(AssistiveTech.needsTwoStep(false, listOf("x", "com.google.android.apps.accessibility.voiceaccess")))
  }

  @Test
  fun `other services such as a password manager keep the hold`() {
    assertFalse(AssistiveTech.needsTwoStep(false, listOf("com.example.autofill")))
    assertFalse(AssistiveTech.needsTwoStep(false, emptyList()))
  }
}
