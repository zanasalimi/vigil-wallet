package app.vigil.signer.ui

import android.view.Choreographer
import android.view.View
import app.vigil.signer.logic.SpringStep

/**
 * One value on a token spring, stepped by the frames of a [FrameLoop]. It keeps its velocity
 * when it is retargeted, so a mood or a fill that changes halfway carries on from where it is,
 * the way the kit's springs do. The physics are in [SpringStep], which the tests drive.
 */
internal class ValueSpring(initial: Float, private var spring: Spring, private val restEpsilon: Float = REST_EPSILON) {
  var value: Float = initial
    private set
  var velocity: Float = 0f
    private set
  private var target = initial
  private var onRest: (() -> Unit)? = null

  val moving: Boolean
    get() = value != target || velocity != 0f

  fun to(target: Float, with: Spring = spring, velocity: Float? = null, onRest: (() -> Unit)? = null) {
    this.target = target
    spring = with
    if (velocity != null) this.velocity = velocity
    this.onRest = onRest
  }

  fun set(value: Float) {
    this.value = value
    target = value
    velocity = 0f
  }

  /** Jumps to the target, for reduced motion. */
  fun settle() {
    set(target)
    onRest?.let {
      onRest = null
      it()
    }
  }

  /** Returns true while it still moves. */
  fun step(seconds: Float): Boolean {
    if (!moving) return false
    val next = SpringStep.advance(value, velocity, target, spring.stiffness, spring.damping, spring.mass, seconds)
    value = next.first
    velocity = next.second
    if (SpringStep.atRest(value, velocity, target, restEpsilon)) {
      settle()
      return false
    }
    return true
  }

  private companion object {
    const val REST_EPSILON = 0.002f
  }
}

/**
 * Calls [frame] with the seconds since the last frame while the view is on screen and [frame]
 * asks for more. Everything runs on the UI thread's frame clock, never on a timer.
 */
internal class FrameLoop(private val view: View, private val frame: (seconds: Float, nowSeconds: Float) -> Boolean) :
  Choreographer.FrameCallback, View.OnAttachStateChangeListener {
  private var last = 0L
  private var running = false

  init {
    view.addOnAttachStateChangeListener(this)
  }

  fun start() {
    if (running || !view.isAttachedToWindow) return
    running = true
    last = 0L
    Choreographer.getInstance().postFrameCallback(this)
  }

  override fun doFrame(frameTimeNanos: Long) {
    if (!running) return
    val seconds = if (last == 0L) FIRST_FRAME else ((frameTimeNanos - last) / NANOS).coerceAtMost(LONGEST_FRAME)
    last = frameTimeNanos
    if (frame(seconds, frameTimeNanos / NANOS)) {
      Choreographer.getInstance().postFrameCallback(this)
    } else {
      running = false
    }
    view.invalidate()
  }

  fun stop() {
    running = false
    Choreographer.getInstance().removeFrameCallback(this)
  }

  override fun onViewAttachedToWindow(v: View) = start()

  override fun onViewDetachedFromWindow(v: View) = stop()

  private companion object {
    const val NANOS = 1_000_000_000f
    const val FIRST_FRAME = 1f / 60f
    // A dropped stretch of frames must not fling a spring: the kit caps a step the same way.
    const val LONGEST_FRAME = 1f / 30f
  }
}
