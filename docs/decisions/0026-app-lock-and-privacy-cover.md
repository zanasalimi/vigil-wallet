# 0026. App lock and privacy cover

- Status: Proposed
- Date: 2026-12-15

## Context

The app covers its screen whenever it stops being active and, with auto-lock set to
"Immediately", locks as soon as it goes to the background. The cover also appears for Control
Center, the notification centre, a call banner, Face ID, permission prompts and the share
sheet, and on Android for every dialog that pauses the app. Users see a black flash many times
a day, and a backup or a scan can be cut off by a lock in the middle. Only the share sheet is
exempt today, for 1.5 seconds. The cover exists for one reason: the task switcher must not keep
an image of balances, addresses or words. The lock exists for another: a wallet left behind must
close. Neither may weaken.

## Decision

**The cover is a plain black screen, shown only where a snapshot is taken.** It has no logo, no
text and no animation, and it never shows during normal use.

- iOS takes the switcher snapshot after the app enters the background. The native layer adds the
  cover to the window synchronously in the scene's did-enter-background callback, before that
  snapshot, and removes it in will-enter-foreground, before the first frame is shown again. It
  is never shown on `inactive`, so Control Center, the notification centre, call banners,
  Face ID, permission and share sheets and screenshots show the app as it is. JavaScript is not
  in this path, because an asynchronous event could arrive after the snapshot.
- Android has no pause cover. On Android 13 and later the main activity calls
  `setRecentsScreenshotEnabled(false)`, so recents shows a blank card. Below 13, screens that show
  balances, addresses, words, vault codes or a signing request set the secure window flag, which
  also blanks recents. Screens that already block capture keep doing so on both platforms.

**Auto-lock and the app's own prompts.** The cover no longer depends on prompts, so the marker
only decides auto-lock. On Android, a permission prompt, the document picker, the biometric
prompt and the share sheet put the app in the background. On iOS they only make it inactive,
which never starts auto-lock. Every call that opens system UI goes through one helper that marks
the prompt as the app's own until the app is active again. While marked, going to the
background starts no auto-lock timer. Links that send the user out of the app, such as
"Open Settings", are not marked: that is leaving.

**Bounds that keep the lock.**

- A mark lasts at most 120 seconds. If the app is still away when it ends, the time away counts
  from the moment the prompt opened, and auto-lock applies as usual.
- Locking the device screen always locks the wallet, marked or not: on Android on
  `ACTION_SCREEN_OFF`, on iOS when protected data becomes unavailable or the app is in the
  background at device lock.
- A mark set while the app is already in the background is ignored, so it cannot extend an
  absence that has started.
- The marker lives in one module, and the native unlock entry and biometric prompt use it too.

**Auto-lock setting.** The default stays 1 minute. "Immediately" keeps its meaning of locking
when the user leaves the app, which a marked prompt is not. The setting is shared by both
personas.

## Consequences

- No black flash in normal use on either platform.
- While the app is inactive on iOS, for example with Control Center over it, the screen behind
  shows as it is. That is the user's own screen in front of them, and the switcher snapshot is
  still covered.
- Below Android 13 the listed screens also block the user's own screenshots.
- A stolen phone left on a marked prompt is unlocked for at most 120 seconds plus the auto-lock
  delay, and signing still needs user presence per signature.
- Every new system prompt must go through the helper; a test lists the prompt calls and fails on
  one that does not.

## Alternatives considered

- **Cover on every inactive or pause:** the flash users see today, for no snapshot it protects.
- **Cover from JavaScript on the background event:** the event can arrive after iOS has taken
  the snapshot.
- **Secure flag on every Android screen:** blocks every screenshot on every version, where
  recents alone needs blanking from 13.
- **Exempt each prompt by its own short window:** windows too short break the flow, and ones long
  enough for a backup become a gap nobody bounds.
- **Treat every background as leaving:** locks users out in the middle of a backup on Android.
