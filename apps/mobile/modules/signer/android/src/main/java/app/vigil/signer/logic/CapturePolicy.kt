package app.vigil.signer.logic

/**
 * Whether secret screens must block screenshots and recording. They always do, except in a build
 * that can be debugged and was made with the development fixtures, where design review needs to
 * capture them. `debuggable` is read from the installed app, not from a library constant, so
 * every window asks the same question and gets the same answer.
 */
object CapturePolicy {
  fun blocked(debuggable: Boolean, devFixtures: Boolean): Boolean = !(debuggable && devFixtures)
}
