package app.vigil.signer.logic

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import java.io.File
import org.junit.Test

class CapturePolicyTest {
  @Test
  fun `a build that cannot be debugged blocks capture whatever the fixtures flag says`() {
    assertTrue(CapturePolicy.blocked(debuggable = false, devFixtures = false))
    assertTrue(CapturePolicy.blocked(debuggable = false, devFixtures = true))
  }

  @Test
  fun `a debuggable build without the fixtures flag still blocks capture`() {
    assertTrue(CapturePolicy.blocked(debuggable = true, devFixtures = false))
  }

  @Test
  fun `only a debuggable build with the fixtures flag lets a screenshot through`() {
    assertFalse(CapturePolicy.blocked(debuggable = true, devFixtures = true))
  }

  @Test
  fun `every place that sets the secure flag asks the policy first`() {
    val sources = File("src/main/java").walkTopDown().filter { it.extension == "kt" }.toList()
    assertTrue("the signer sources were not found", sources.isNotEmpty())
    val setters = sources.filter { file ->
      file.readLines().any { "LayoutParams.FLAG_SECURE" in it && ("addFlags" in it || "setFlags" in it) }
    }
    assertTrue("no window sets the secure flag at all", setters.isNotEmpty())
    for (file in setters) {
      val lines = file.readLines()
      lines.forEachIndexed { at, line ->
        if ("LayoutParams.FLAG_SECURE" in line && ("addFlags" in line || "setFlags" in line)) {
          val nearby = lines.subList((at - 3).coerceAtLeast(0), at + 1).joinToString("\n")
          assertTrue("${file.name}:${at + 1} sets the secure flag without capturePolicyBlocks()", "capturePolicyBlocks()" in nearby)
        }
      }
    }
  }
}
