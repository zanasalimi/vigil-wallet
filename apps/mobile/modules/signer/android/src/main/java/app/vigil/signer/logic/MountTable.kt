package app.vigil.signer.logic

/** Reads lines of `/proc/mounts`: source, mount point, type, options. */
object MountTable {
  private val systemMountPoints = setOf("/", "/system", "/system_ext", "/vendor", "/product")

  /** A locked-down device mounts its system partitions read-only; read-write means they can be changed. */
  fun systemWritable(lines: List<String>): Boolean = lines.any { line ->
    val fields = line.trim().split(Regex("\\s+"))
    fields.size >= 4 && fields[1] in systemMountPoints && "rw" in fields[3].split(',')
  }

  /** Magisk hides behind a tmpfs it mounts over system paths. */
  fun hasMagiskMount(lines: List<String>): Boolean = lines.any { line ->
    val fields = line.trim().split(Regex("\\s+"))
    fields.size >= 2 && (fields[0].equals("magisk", ignoreCase = true) || fields[1].contains("magisk", ignoreCase = true))
  }
}
