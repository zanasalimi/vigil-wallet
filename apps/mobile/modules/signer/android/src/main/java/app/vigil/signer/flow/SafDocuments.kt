package app.vigil.signer.flow

import android.app.Activity
import android.content.Intent
import android.net.Uri
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * The Storage Access Framework: the user picks or names the file in the system's own screen and
 * this app is handed only that one document.
 */
class SafDocuments(private val currentActivity: () -> Activity?, private val onOpen: () -> Unit = { }) : Documents {
  private var waiting: CompletableDeferred<Intent?>? = null
  private var waitingFor = 0

  /** Called with the result of the screen started by [pick] or [save]. */
  fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
    if (requestCode != waitingFor) return
    waiting?.complete(if (resultCode == Activity.RESULT_OK) data else null)
    waiting = null
  }

  override suspend fun pick(): Picked {
    val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
      addCategory(Intent.CATEGORY_OPENABLE)
      type = "*/*"
    }
    val uri = launch(intent, PICK)?.data ?: return Picked.Cancelled
    return withContext(Dispatchers.IO) { read(uri) }
  }

  override suspend fun save(name: String, bytes: ByteArray): Saved {
    val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
      addCategory(Intent.CATEGORY_OPENABLE)
      type = "application/octet-stream"
      putExtra(Intent.EXTRA_TITLE, name)
    }
    val uri = launch(intent, SAVE)?.data ?: return Saved.Cancelled
    return withContext(Dispatchers.IO) { write(uri, bytes) }
  }

  private suspend fun launch(intent: Intent, code: Int): Intent? {
    val activity = currentActivity() ?: return null
    val result = CompletableDeferred<Intent?>()
    waiting = result
    waitingFor = code
    // The picker sends the app to the background; marked, that trip starts no auto-lock.
    onOpen()
    withContext(Dispatchers.Main) { activity.startActivityForResult(intent, code) }
    return result.await()
  }

  private fun read(uri: Uri): Picked {
    val activity = currentActivity() ?: return Picked.Unreadable
    return try {
      val stream = activity.contentResolver.openInputStream(uri) ?: return Picked.Unreadable
      stream.use {
        val buffer = java.io.ByteArrayOutputStream()
        val chunk = ByteArray(CHUNK)
        while (true) {
          val count = it.read(chunk)
          if (count < 0) break
          buffer.write(chunk, 0, count)
          if (buffer.size() > MAX_BYTES) return Picked.Unreadable
        }
        Picked.Bytes(buffer.toByteArray())
      }
    } catch (failure: java.io.IOException) {
      Picked.Unreadable
    } catch (failure: SecurityException) {
      Picked.Unreadable
    }
  }

  private fun write(uri: Uri, bytes: ByteArray): Saved {
    val activity = currentActivity() ?: return Saved.Failed
    return try {
      // "wt" truncates, so saving over an older backup never leaves its tail behind.
      val stream = activity.contentResolver.openOutputStream(uri, "wt") ?: return Saved.Failed
      stream.use { it.write(bytes) }
      Saved.Done
    } catch (failure: java.io.IOException) {
      Saved.Failed
    } catch (failure: SecurityException) {
      Saved.Failed
    }
  }

  private companion object {
    const val PICK = 7101
    const val SAVE = 7102
    const val CHUNK = 8 * 1024
    // A backup file is about 64 KiB; anything much larger is not one.
    const val MAX_BYTES = 128 * 1024
  }
}
