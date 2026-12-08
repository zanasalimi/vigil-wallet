package app.vigil.signer.ui

import android.app.Activity
import android.content.Context
import android.graphics.Typeface
import android.os.Build
import android.graphics.drawable.GradientDrawable
import android.provider.Settings
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.ComponentDialog
import androidx.activity.OnBackPressedCallback
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.dynamicanimation.animation.DynamicAnimation
import androidx.dynamicanimation.animation.SpringAnimation
import androidx.dynamicanimation.animation.SpringForce
import app.vigil.signer.logic.Overlay

internal fun Context.dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

/** The system "remove animations" setting, which turns every spring into a short fade. */
internal fun Context.reducedMotion(): Boolean =
  Settings.Global.getFloat(contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f

internal fun Context.text(
  value: CharSequence,
  size: Float = 16f,
  color: Int = Palette.textPrimary,
  bold: Boolean = false,
  gravity: Int = Gravity.START,
): TextView =
  TextView(this).apply {
    text = value
    // sp, so the system font size applies.
    setTextSize(TypedValue.COMPLEX_UNIT_SP, size)
    setTextColor(color)
    setTypeface(typeface, if (bold) Typeface.BOLD else Typeface.NORMAL)
    this.gravity = gravity
  }

internal fun Context.roundedBackground(color: Int, radius: Int, stroke: Int? = null): GradientDrawable =
  GradientDrawable().apply {
    setColor(color)
    cornerRadius = dp(radius).toFloat()
    if (stroke != null) setStroke(dp(1), stroke)
  }

internal fun Context.column(vararg children: View): LinearLayout =
  LinearLayout(this).apply {
    orientation = LinearLayout.VERTICAL
    children.forEach(::addView)
  }

internal fun View.spaced(top: Int = 0, bottom: Int = 0, start: Int = 0, end: Int = 0): View {
  val params = (layoutParams as? ViewGroup.MarginLayoutParams)
    ?: LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
  params.setMargins(context.dp(start), context.dp(top), context.dp(end), context.dp(bottom))
  layoutParams = params
  return this
}

/** A spring from the motion tokens driving [property] of this view to [target]. */
internal fun View.spring(property: DynamicAnimation.ViewProperty, target: Float, spring: Spring, velocity: Float = 0f) {
  if (context.reducedMotion()) {
    property.setValue(this, target)
    return
  }
  SpringAnimation(this, property).apply {
    this.spring = SpringForce(target).setStiffness(spring.stiffness).setDampingRatio(spring.dampingRatio)
    setStartVelocity(velocity)
    start()
  }
}

/** A single horizontal shake that settles on a spring, never a loop. Skipped under reduced motion. */
internal fun View.shake() {
  if (context.reducedMotion()) return
  translationX = context.dp(SHAKE_DISTANCE).toFloat()
  spring(DynamicAnimation.TRANSLATION_X, 0f, Springs.bouncy, velocity = -context.dp(SHAKE_VELOCITY).toFloat())
}

private const val SHAKE_DISTANCE = 12
private const val SHAKE_VELOCITY = 600

/**
 * A full-screen window for anything that shows or takes a secret. Capture is blocked from the
 * first frame, system bars are drawn behind, and the back gesture, predictive or not, goes
 * through [onBack] so a screen can refuse or confirm it.
 */
internal open class SecureDialog(host: Activity, private val onBack: () -> Unit) :
  ComponentDialog(host, android.R.style.Theme_Black_NoTitleBar_Fullscreen) {
  init {
    window?.let { window ->
      window.setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE)
      // Another app's overlay must not be able to sit over a button and collect the tap, so touches
      // are dropped while anything covers the window, and from Android 12 overlays are hidden.
      window.decorView.filterTouchesWhenObscured = true
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) window.setHideOverlayWindows(true)
      // Only accessibility tools such as a screen reader may read this window's content.
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
        window.decorView.setAccessibilityDataSensitive(View.ACCESSIBILITY_DATA_SENSITIVE_YES)
      }
      window.setBackgroundDrawable(android.graphics.drawable.ColorDrawable(Palette.canvas))
      WindowCompat.setDecorFitsSystemWindows(window, false)
      WindowCompat.getInsetsController(window, window.decorView).apply {
        isAppearanceLightStatusBars = false
        isAppearanceLightNavigationBars = false
      }
    }
    setCancelable(false)
    onBackPressedDispatcher.addCallback(
      this,
      object : OnBackPressedCallback(true) {
        override fun handleOnBackPressed() = onBack()
      },
    )
  }

  /** A touch arrived through another window drawn over this one. It is dropped before any view sees it. */
  protected open fun onObscuredTouch() = Unit

  /** A touch that nothing covered, before the views get it. */
  protected open fun onCleanTouch(event: MotionEvent) = Unit

  // The view-level filter drops obscured touches too, but only this hook can tell the screen it happened.
  override fun dispatchTouchEvent(ev: MotionEvent): Boolean {
    if (Overlay.isObscured(ev.flags)) {
      onObscuredTouch()
      return true
    }
    onCleanTouch(ev)
    return super.dispatchTouchEvent(ev)
  }

  fun setScreen(content: View) {
    content.filterTouchesWhenObscured = true
    ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
      val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.ime())
      view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
      WindowInsetsCompat.CONSUMED
    }
    setContentView(content)
  }
}
