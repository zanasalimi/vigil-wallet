package app.vigil.signer.logic

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SpringStepTest {
  private fun run(stiffness: Float, damping: Float, mass: Float, from: Float = 0f, to: Float = 1f, velocity: Float = 0f): List<Float> {
    var x = from
    var v = velocity
    val trace = mutableListOf<Float>()
    repeat(FRAMES) {
      val next = SpringStep.advance(x, v, to, stiffness, damping, mass, FRAME)
      x = next.first
      v = next.second
      trace += x
    }
    return trace
  }

  @Test
  fun `bouncy overshoots its target a little and settles`() {
    val trace = run(420f, 20f, 1f)
    assertTrue("bouncy should pass the target", trace.max() > 1.05f)
    assertEquals(1f, trace.last(), 0.002f)
  }

  @Test
  fun `snappy settles without a visible overshoot`() {
    val trace = run(520f, 36f, 1f)
    assertTrue(trace.max() < 1.03f)
    assertEquals(1f, trace.last(), 0.002f)
  }

  @Test
  fun `heavy moves slower than a unit mass with the same spring`() {
    val heavy = run(220f, 30f, 1.6f)
    val light = run(220f, 30f, 1f)
    assertTrue("mass slows the start", heavy[5] < light[5])
  }

  @Test
  fun `a velocity kick around rest rings and comes back to rest`() {
    val trace = run(900f, 14f, 1f, from = 0f, to = 0f, velocity = -800f)
    assertTrue("the kick moves it", trace.min() < -10f)
    assertTrue("and it swings back past rest", trace.max() > 1f)
    assertEquals(0f, trace.last(), 0.05f)
  }

  @Test
  fun `rest needs both a small distance and a slow speed`() {
    assertTrue(SpringStep.atRest(1.0001f, 0.001f, 1f, 0.002f))
    assertFalse(SpringStep.atRest(1.0001f, 1f, 1f, 0.002f))
    assertFalse(SpringStep.atRest(1.1f, 0f, 1f, 0.002f))
  }

  private companion object {
    const val FRAME = 1f / 60f
    const val FRAMES = 180
  }
}
