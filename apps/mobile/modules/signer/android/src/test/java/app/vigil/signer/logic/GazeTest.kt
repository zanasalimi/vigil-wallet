package app.vigil.signer.logic

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class GazeTest {
  @Test
  fun `an empty field looks left, eight characters look ahead and sixteen look right`() {
    assertEquals(-1f, Gaze.across(0), 0f)
    assertEquals(0f, Gaze.across(8), 0f)
    assertEquals(1f, Gaze.across(16), 0f)
  }

  @Test
  fun `the gaze grows with every character up to the end of the sweep`() {
    val sweep = (0..16).map(Gaze::across)
    assertTrue(sweep.zipWithNext().all { (before, after) -> after > before })
  }

  @Test
  fun `the gaze stops at the end of the sweep and does not move for a longer password`() {
    val past = listOf(16, 17, 24, 40, 64, 1_000).map(Gaze::across)
    assertTrue(past.all { it == 1f })
  }

  @Test
  fun `a negative length reads as empty`() {
    assertEquals(-1f, Gaze.across(-3), 0f)
  }

  private class Recorder : GazeSink {
    val looks = mutableListOf<Pair<Float, Float>>()

    override fun look(across: Float, down: Float) {
      looks += across to down
    }
  }

  @Test
  fun `a typed length reaches the attached eyes as a direction looking down`() {
    val link = GazeLink()
    val eyes = Recorder()
    link.attach(eyes)
    link.typed(12)
    assertEquals(listOf(Gaze.across(12) to Gaze.DOWN), eyes.looks)
  }

  @Test
  fun `typing with no eyes attached does nothing`() {
    GazeLink().typed(5)
  }

  @Test
  fun `a detached pair of eyes is left alone`() {
    val link = GazeLink()
    val eyes = Recorder()
    link.attach(eyes)
    link.detach(eyes)
    link.typed(5)
    assertTrue(eyes.looks.isEmpty())
  }

  @Test
  fun `an old pair of eyes cannot detach the newer one`() {
    val link = GazeLink()
    val old = Recorder()
    val current = Recorder()
    link.attach(old)
    link.attach(current)
    link.detach(old)
    link.typed(9)
    assertEquals(1, current.looks.size)
  }

  // Same lengths in, same traffic out, whatever the characters were: the link takes a number
  // and has no way to be given anything else.
  @Test
  fun `a main password and a duress password of one length look identical`() {
    fun traffic(password: String): List<Pair<Float, Float>> {
      val link = GazeLink()
      val eyes = Recorder()
      link.attach(eyes)
      (1..password.length).forEach { link.typed(it) }
      (password.length - 1 downTo 0).forEach { link.typed(it) }
      link.typed(password.length + 30)
      return eyes.looks
    }
    assertEquals(traffic("quiet-lake-bottom-92"), traffic("duress-lake-pass-77!"))
    assertEquals(traffic("x"), traffic("y"))
  }
}
