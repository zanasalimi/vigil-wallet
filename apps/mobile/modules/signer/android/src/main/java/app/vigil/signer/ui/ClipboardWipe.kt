package app.vigil.signer.ui

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.os.Build

/** Empties the system clipboard once a secret has been read from it. */
internal object ClipboardWipe {
  fun run(context: Context) {
    val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      clipboard.clearPrimaryClip()
    } else {
      clipboard.setPrimaryClip(ClipData.newPlainText("", ""))
    }
  }
}
