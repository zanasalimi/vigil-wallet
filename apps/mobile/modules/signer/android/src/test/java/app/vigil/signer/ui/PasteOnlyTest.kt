package app.vigil.signer.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PasteOnlyTest {
  @Test
  fun `only paste entries survive in a key field menu`() {
    assertTrue(PasteOnly.keeps(android.R.id.paste))
    assertTrue(PasteOnly.keeps(android.R.id.pasteAsPlainText))
  }

  @Test
  fun `process text, translate, copy, cut, select all, autofill and share are removed`() {
    val others = listOf(
      android.R.id.copy, android.R.id.cut, android.R.id.selectAll, android.R.id.autofill, android.R.id.shareText,
      android.R.id.textAssist, 0x01020041, 12345,
    )
    others.forEach { assertFalse("item $it", PasteOnly.keeps(it)) }
  }

  @Test
  fun `items are hidden by position, so a repeated id cannot hide or keep the wrong one`() {
    val paste = android.R.id.paste
    assertEquals(listOf(1, 2, 4), PasteOnly.positionsToHide(listOf(paste, 7, 7, paste, 7)))
    assertEquals(emptyList<Int>(), PasteOnly.positionsToHide(listOf(paste, android.R.id.pasteAsPlainText)))
  }
}
