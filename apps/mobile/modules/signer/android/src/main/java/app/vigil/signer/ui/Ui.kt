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
import android.view.VelocityTracker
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
import app.vigil.signer.logic.SheetLayout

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
  weight: Int = if (bold) WEIGHT_SEMIBOLD else WEIGHT_MEDIUM,
  /** In em, as the kit writes it; large titles are drawn tighter. */
  tracking: Float = DEFAULT_TRACKING,
): TextView =
  TextView(this).apply {
    text = value
    // sp, so the system font size applies.
    setTextSize(TypedValue.COMPLEX_UNIT_SP, size)
    setTextColor(color)
    typeface = face(weight)
    letterSpacing = tracking
    this.gravity = gravity
  }

/**
 * The bundled typeface for a weight, the same files the React Native screens draw with. A build
 * without the files falls back to the system face rather than failing to open a window.
 */
internal fun Context.face(weight: Int): Typeface =
  faces.getOrPut(weight) {
    val file = Fonts.files[weight] ?: Fonts.files.getValue(WEIGHT_MEDIUM)
    try {
      Typeface.createFromAsset(assets, file)
    } catch (missing: RuntimeException) {
      Typeface.create(Typeface.DEFAULT, weight, false)
    }
  }

private val faces = HashMap<Int, Typeface>()

internal const val WEIGHT_REGULAR = 400
internal const val WEIGHT_MEDIUM = 500
internal const val WEIGHT_SEMIBOLD = 600
private const val DEFAULT_TRACKING = -0.01f

/** Running text in the kit sits at 1.45 of its size; labels keep the face's own line gap. */
internal fun TextView.paragraph(): TextView {
  setLineSpacing(0f, PARAGRAPH_LINE_HEIGHT)
  return this
}

private const val PARAGRAPH_LINE_HEIGHT = 1.2f

/** A page or sheet title, 28 or 30 on the kit's tight tracking. */
internal fun Context.title(value: CharSequence, size: Float = TITLE_SP, gravity: Int = Gravity.START): TextView =
  text(value, size, bold = true, gravity = gravity, tracking = TITLE_TRACKING).asHeading()

internal const val TITLE_SP = 28f
private const val TITLE_TRACKING = -0.035f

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

/** The token spring as a SpringForce resting at [target], with the mass folded into the stiffness. */
internal fun Spring.force(target: Float): SpringForce =
  SpringForce(target).setStiffness(forceStiffness).setDampingRatio(dampingRatio)

/**
 * A spring from the motion tokens driving [property] of this view to [target]. A spring already
 * running on the same property is retargeted, so it keeps its velocity instead of restarting.
 */
internal fun View.spring(
  property: DynamicAnimation.ViewProperty,
  target: Float,
  spring: Spring,
  velocity: Float? = null,
  onEnd: (() -> Unit)? = null,
) {
  if (context.reducedMotion()) {
    springs(this).remove(property)?.cancel()
    property.setValue(this, target)
    onEnd?.invoke()
    return
  }
  val running = springs(this)[property]
  val animation = running ?: SpringAnimation(this, property).also { created ->
    springs(this)[property] = created
    created.addEndListener { _, _, _, _ -> springs(this).remove(property) }
  }
  animation.spring = spring.force(target)
  if (velocity != null) animation.setStartVelocity(velocity)
  if (onEnd != null) {
    animation.addEndListener(object : DynamicAnimation.OnAnimationEndListener {
      override fun onAnimationEnd(done: DynamicAnimation<*>, canceled: Boolean, value: Float, speed: Float) {
        done.removeEndListener(this)
        if (!canceled) onEnd()
      }
    })
  }
  animation.start()
}

private fun springs(view: View): HashMap<DynamicAnimation.ViewProperty, SpringAnimation> =
  running.getOrPut(view) { HashMap() }

// Weak keys, so a closed window's views are not kept alive by the springs that moved them.
private val running = java.util.WeakHashMap<View, HashMap<DynamicAnimation.ViewProperty, SpringAnimation>>()

/**
 * "No": a sideways kick that rings on the shake spring and comes to rest where it started, as the
 * kit plays it. The kick is a velocity, not a target, so the view never jumps. Skipped under
 * reduced motion, where the words that go with it carry the meaning alone.
 */
internal fun View.shake(spring: Spring = Springs.shakeField, kick: Int = SHAKE_KICK) {
  if (context.reducedMotion()) return
  spring(DynamicAnimation.TRANSLATION_X, 0f, spring, velocity = -context.dp(kick).toFloat())
}

// dp per second, as the kit kicks the word picker and the hold button.
internal const val SHAKE_KICK = 800

/**
 * Keeps another app's overlay from collecting a tap on this view, and from Android 14 keeps what it
 * shows to accessibility tools alone. Used on the views that carry a recovery phrase.
 */
internal fun View.guardAgainstOverlays() {
  filterTouchesWhenObscured = true
  if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
    setAccessibilityDataSensitive(View.ACCESSIBILITY_DATA_SENSITIVE_YES)
  }
}

/** True in every build a user can install; only a debuggable build made with the fixtures flag lets capture through. */
internal fun Context.capturePolicyBlocks(): Boolean = CapturePolicy.blocked(isDebuggableBuild(), BuildConfig.DEV_FIXTURES)

/**
 * A full-screen window for anything that shows or takes a secret. Capture is blocked from the
 * first frame, system bars are drawn behind, and the back gesture, predictive or not, goes
 * through [onBack] so a screen can refuse or confirm it.
 */
internal open class SecureDialog(host: Activity, private val onBack: () -> Unit, private val sheet: Boolean = false) :
  // A sheet keeps the status bar, so it cannot use the fullscreen theme the pages do.
  ComponentDialog(host, if (sheet) android.R.style.Theme_Translucent_NoTitleBar else android.R.style.Theme_Black_NoTitleBar_Fullscreen) {
  init {
    window?.let { window ->
      if (host.capturePolicyBlocks()) window.setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE)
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
      // The window itself is clear so the page can slide up over a scrim, as the kit's sheets do.
      window.setBackgroundDrawable(android.graphics.drawable.ColorDrawable(android.graphics.Color.TRANSPARENT))
      window.clearFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND)
      window.setWindowAnimations(0)
      WindowCompat.setDecorFitsSystemWindows(window, false)
      if (sheet) {
        window.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        window.statusBarColor = android.graphics.Color.TRANSPARENT
        window.navigationBarColor = android.graphics.Color.TRANSPARENT
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) window.isNavigationBarContrastEnforced = false
        // The sheet places itself above the keyboard from the insets, so the system must not also resize the window.
        window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_NOTHING)
      }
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

  private val scrim = View(context).apply {
    setBackgroundColor(Palette.canvas)
    alpha = 0f
    importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
  }
  private val page = android.widget.FrameLayout(context).apply { setBackgroundColor(Palette.canvas) }
  private var leaving = false

  // The view-level filter drops obscured touches too, but only this hook can tell the screen it happened.
  override fun dispatchTouchEvent(ev: MotionEvent): Boolean {
    // A page on its way out takes no more touches.
    if (leaving) return true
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
    page.addView(content, android.widget.FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
    val stage = android.widget.FrameLayout(context).apply {
      addView(scrim, android.widget.FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
      addView(page, android.widget.FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
    }
    setContentView(stage)
  }

  /** What a tap on the dimmed area, or a swipe down on the sheet, does. */
  protected open fun onSheetDismissed() = Unit

  /**
   * Shows [content] as a bottom sheet over the app: the app stays visible behind the scrim, the
   * status bar is kept, and the sheet rides above the keyboard and the navigation bar. A tap on the
   * scrim and a swipe down on [dragHandles] both end in [onSheetDismissed].
   */
  fun setSheet(content: View, paneTitle: String, dragHandles: List<View> = emptyList()) {
    content.filterTouchesWhenObscured = true
    ViewCompat.setAccessibilityPaneTitle(page, paneTitle)
    window?.setTitle(paneTitle)
    page.background = GradientDrawable().apply {
      setColor(Palette.sheet)
      val top = context.dp(Radius.XL).toFloat()
      cornerRadii = floatArrayOf(top, top, top, top, 0f, 0f, 0f, 0f)
    }
    val grabber = View(context).apply {
      background = context.roundedBackground(Palette.surface4, Radius.FULL)
      importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
    }
    val grabZone = android.widget.FrameLayout(context).apply {
      importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
      addView(
        grabber,
        android.widget.FrameLayout.LayoutParams(context.dp(Sizes.SHEET_HANDLE_WIDTH), context.dp(Sizes.SHEET_HANDLE_HEIGHT), Gravity.CENTER),
      )
    }
    val column = LinearLayout(context).apply {
      orientation = LinearLayout.VERTICAL
      addView(grabZone, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, context.dp(Space.S6)))
      addView(content, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
    }
    page.addView(column, android.widget.FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
    (listOf(grabZone) + dragHandles).forEach(::dragToDismiss)
    scrim.setOnClickListener { if (!leaving) onSheetDismissed() }
    val stage = android.widget.FrameLayout(context).apply {
      addView(scrim, android.widget.FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
      addView(
        page,
        android.widget.FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM),
      )
    }
    ViewCompat.setOnApplyWindowInsetsListener(stage) { view, insets ->
      val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
      val keyboard = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom
      view.setPadding(bars.left, SheetLayout.topClearance(bars.top, context.dp(Space.S4)), bars.right, 0)
      page.setPadding(0, 0, 0, SheetLayout.bottomInset(bars.bottom, keyboard) + context.dp(Sizes.SHEET_BOTTOM_SM))
      WindowInsetsCompat.CONSUMED
    }
    setContentView(stage)
  }

  private fun dragToDismiss(handle: View) {
    var startY = 0f
    var tracker: VelocityTracker? = null
    handle.setOnTouchListener { _, event ->
      if (leaving) return@setOnTouchListener true
      when (event.actionMasked) {
        MotionEvent.ACTION_DOWN -> {
          startY = event.rawY
          tracker = VelocityTracker.obtain().also { it.addMovement(event) }
        }
        MotionEvent.ACTION_MOVE -> {
          tracker?.addMovement(event)
          page.translationY = (event.rawY - startY).coerceAtLeast(0f)
        }
        MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
          val velocity = tracker?.let {
            it.addMovement(event)
            it.computeCurrentVelocity(VELOCITY_UNITS)
            it.yVelocity
          } ?: 0f
          tracker?.recycle()
          tracker = null
          if (event.actionMasked == MotionEvent.ACTION_UP && SheetLayout.shouldDismiss(page.translationY, velocity, page.height.toFloat())) {
            onSheetDismissed()
          } else {
            page.spring(DynamicAnimation.TRANSLATION_Y, 0f, Springs.smooth)
          }
        }
      }
      true
    }
  }

  /** The page rises from the bottom edge on the smooth spring while the scrim behind it darkens. */
  override fun onStart() {
    super.onStart()
    if (context.reducedMotion()) {
      scrim.alpha = Sizes.SCRIM_ALPHA
      return
    }
    page.translationY = context.resources.displayMetrics.heightPixels.toFloat()
    page.spring(DynamicAnimation.TRANSLATION_Y, 0f, Springs.smooth)
    scrim.spring(DynamicAnimation.ALPHA, Sizes.SCRIM_ALPHA, Springs.smooth)
  }

  /**
   * Leaves the way it came, then closes. Whatever the subclass clears on dismiss is already gone
   * before the page starts to move, because subclasses clear first and call this last.
   */
  override fun dismiss() {
    if (leaving) return
    if (!isShowing || context.reducedMotion() || !page.isAttachedToWindow) {
      super.dismiss()
      return
    }
    leaving = true
    scrim.spring(DynamicAnimation.ALPHA, 0f, Springs.smooth)
    page.spring(DynamicAnimation.TRANSLATION_Y, page.height.toFloat().coerceAtLeast(1f), Springs.smooth) {
      leaving = false
      super.dismiss()
    }
  }
}

private const val VELOCITY_UNITS = 1000
