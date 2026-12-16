package app.vigil.signer.logic

/**
 * Whether secret screens must block screenshots and recording. They always do, except in a debug
 * build made with the development fixtures, where design review needs to capture them.
 */
object CapturePolicy {
  fun blocked(debugBuild: Boolean, devFixtures: Boolean): Boolean = !(debugBuild && devFixtures)
}
