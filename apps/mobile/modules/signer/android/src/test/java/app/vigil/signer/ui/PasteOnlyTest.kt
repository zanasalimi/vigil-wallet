package app.vigil.signer.ui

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
}
