package app.vigil.signer.hardware

import java.io.File
import java.io.FileOutputStream

/** [BlobFiles] on a private directory that Android does not back up. */
class FileBlobs(private val directory: File) : BlobFiles {
  init {
    directory.mkdirs()
  }

  override fun read(name: String): ByteArray? = File(directory, name).takeIf { it.isFile }?.readBytes()

  // Every temporary file is complete and synced before the first rename, so a kill in between
  // leaves each name holding either its old or its new, fully written contents.
  override fun writeAll(blobs: Map<String, ByteArray>) {
    val temporary = blobs.mapKeys { (name, _) -> File(directory, "$name.tmp") }
    temporary.forEach { (file, bytes) ->
      FileOutputStream(file).use {
        it.write(bytes)
        it.fd.sync()
      }
    }
    blobs.keys.forEach { name ->
      val target = File(directory, name)
      check(File(directory, "$name.tmp").renameTo(target)) { "could not replace $name" }
    }
  }

  override fun delete(name: String) {
    File(directory, name).delete()
  }

  override fun names(): List<String> =
    directory.list()?.filterNot { it.endsWith(".tmp") }?.sorted() ?: emptyList()
}
