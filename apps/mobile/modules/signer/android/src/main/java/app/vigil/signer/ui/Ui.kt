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
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityManager
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.ComponentDialog
import androidx.activity.OnBackPressedCallback
import androidx.core.view.AccessibilityDelegateCompat
import androidx.core.view.ViewCompat
import androidx.core.view.accessibility.AccessibilityNodeInfoCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.dynamicanimation.animation.DynamicAnimation
import androidx.dynamicanimation.animation.SpringAnimation
import androidx.dynamicanimation.animation.SpringForce
import app.vigil.signer.BuildConfig
import app.vigil.signer.logic.AssistiveTech
import app.vigil.signer.logic.CapturePolicy
import app.vigil.signer.logic.Overlay

internal fun Context.dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

/** The system "remove animations" setting, which turns every spring into a short fade. */
internal fun Context.reducedMotion(): Boolean =
  Settings.Global.getFloat(contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f

/**
 * True while a screen reader, Switch Access or Voice Access is running. None of them can press
 * and hold, so controls that need a hold offer two steps instead.
 */
internal fun Context.holdUnavailable(): Boolean {
  val manager = getSystemService(AccessibilityManager::class.java) ?: return false
  val services = manager.getEnabledAccessibilityServiceList(android.accessibilityservice.AccessibilityServiceInfo.FEEDBACK_ALL_MASK)
  return AssistiveTech.needsTwoStep(manager.isTouchExplorationEnabled, services.map { it.resolveInfo.serviceInfo.packageName })
}

/** Calls [onChange] whenever an accessibility service starts or stops, until the returned handle is run. */
internal fun Context.watchAssistiveTech(onChange: () -> Unit): () -> Unit {
  val manager = getSystemService(AccessibilityManager::class.java) ?: return { }
  val state = AccessibilityManager.AccessibilityStateChangeListener { onChange() }
  val touch = AccessibilityManager.TouchExplorationStateChangeListener { onChange() }
  manager.addAccessibilityStateChangeListener(state)
  manager.addTouchExplorationStateChangeListener(touch)
  return {
    manager.removeAccessibilityStateChangeListener(state)
    manager.removeTouchExplorationStateChangeListener(touch)
  }
}

/** Gives a clickable view the Button role, which a bare TextView does not announce. */
internal fun <T : View> T.asButton(): T {
  ViewCompat.setAccessibilityDelegate(
    this,
    object : AccessibilityDelegateCompat() {
      override fun onInitializeAccessibilityNodeInfo(host: View, info: AccessibilityNodeInfoCompat) {
        super.onInitializeAccessibilityNodeInfo(host, info)
        info.className = android.widget.Button::class.java.name
      }
    },
  )
  return this
}

/** A button that opens and closes something, so a screen reader says which it is now. */
internal fun <T : View> T.asToggleButton(expanded: () -> Boolean): T {
  ViewCompat.setAccessibilityDelegate(
    this,
    object : AccessibilityDelegateCompat() {
      override fun onInitializeAccessibilityNodeInfo(host: View, info: AccessibilityNodeInfoCompat) {
        super.onInitializeAccessibilityNodeInfo(host, info)
        info.className = android.widget.Button::class.java.name
        info.addAction(if (expanded()) AccessibilityNodeInfoCompat.AccessibilityActionCompat.ACTION_COLLAPSE else AccessibilityNodeInfoCompat.AccessibilityActionCompat.ACTION_EXPAND)
      }
    },
  )
  return this
}

/**
 * Names a view for the end-to-end flows, which find elements by resource id and cannot see a
 * programmatic view otherwise. The id is read each time the system describes the view, so a
 * view can lose its id while it is not meant to be found. It adds nothing a user hears.
 */
internal fun <T : View> T.testId(id: () -> String?): T {
  val previous = ViewCompat.getAccessibilityDelegate(this)
  ViewCompat.setAccessibilityDelegate(
    this,
    object : AccessibilityDelegateCompat() {
      override fun onInitializeAccessibilityNodeInfo(host: View, info: AccessibilityNodeInfoCompat) {
        if (previous != null) previous.onInitializeAccessibilityNodeInfo(host, info) else super.onInitializeAccessibilityNodeInfo(host, info)
        info.viewIdResourceName = id()
      }
    },
  )
  return this
}

internal fun <T : View> T.testId(id: String): T = testId { id }

/** True only in a build that can be debugged, which is where the flows may see more than a user does. */
internal fun Context.isDebuggableBuild(): Boolean =
  applicationInfo.flags and android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE != 0

internal fun <T : View> T.asHeading(): T {
  ViewCompat.setAccessibilityHeading(this, true)
  return this
}

/** Moves screen-reader focus to this view, for when a control is replaced under the user's finger. */
internal fun View.focusForAccessibility() {
  sendAccessibilityEvent(AccessibilityEvent.TYPE_VIEW_FOCUSED)
  performAccessibilityAction(AccessibilityNodeInfoCompat.ACTION_ACCESSIBILITY_FOCUS, null)
}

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
internal fun View.shake(spring: Spring = Springs.bouncy) {
  if (context.reducedMotion()) return
  translationX = context.dp(SHAKE_DISTANCE).toFloat()
  spring(DynamicAnimation.TRANSLATION_X, 0f, spring, velocity = -context.dp(SHAKE_VELOCITY).toFloat())
}

private const val SHAKE_DISTANCE = 12
private const val SHAKE_VELOCITY = 600

/** True in every build a user can install; only a debug build made with the fixtures flag lets capture through. */
internal fun capturePolicyBlocks(): Boolean = CapturePolicy.blocked(BuildConfig.DEBUG, BuildConfig.DEV_FIXTURES)

/**
 * A full-screen window for anything that shows or takes a secret. Capture is blocked from the
 * first frame, system bars are drawn behind, and the back gesture, predictive or not, goes
 * through [onBack] so a screen can refuse or confirm it.
 */
internal open class SecureDialog(host: Activity, private val onBack: () -> Unit) :
  ComponentDialog(host, android.R.style.Theme_Black_NoTitleBar_Fullscreen) {
  init {
    window?.let { window ->
      if (capturePolicyBlocks()) window.setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE)
      // Another app's overlay must not be able to sit over a button and collect the tap, so touches
      // are dropped while anything covers the window, and from Android 12 overlays are hidden.
      window.decorView.filterTouchesWhenObscured = true
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) window.setHideOverlayWindows(true)
      // Only services flagged isAccessibilityTool may read this window. TalkBack, Switch Access and
      // Voice Access are, so they keep working; other services that merely ask for the accessibility
      // permission, such as autofill or a password manager overlay, are kept out.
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

  /** [paneTitle] is what a screen reader says when the window opens, before it reads the content. */
  fun setScreen(content: View, paneTitle: String) {
    content.filterTouchesWhenObscured = true
    ViewCompat.setAccessibilityPaneTitle(content, paneTitle)
    window?.setTitle(paneTitle)
    ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
      val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.ime())
      view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
      WindowInsetsCompat.CONSUMED
    }
    setContentView(content)
  }
}
