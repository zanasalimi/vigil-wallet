package app.vigil.signer.hardware

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class DeviceIntegrityCheckSourceTest {
  // The probes may read files, the build tags and the mount table. Starting a process would
  // let a hostile PATH run code inside the wallet, so none of them may.
  @Test
  fun `the probes never start a process`() {
    val source = File("src/main/java/app/vigil/signer/hardware/DeviceIntegrityCheck.kt")
    assertTrue("run from the module directory", source.exists())
    val code = source.readText()
    val forbidden = listOf("Runtime.getRuntime", ".exec(", "ProcessBuilder", "Process.start")
    assertEquals(emptyList<String>(), forbidden.filter { code.contains(it) })
  }
}
