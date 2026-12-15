package app.vigil.signer.hardware

import android.content.Context
import android.os.SystemClock
import android.provider.Settings
import app.vigil.signer.logic.AttemptClock
import app.vigil.signer.logic.BootClock

/**
 * `elapsedRealtime` counts through sleep and restarts at boot; the boot count tells a restart
 * apart from a long wait. The wall clock only ever makes the password required sooner, so moving it
 * shortens no wait.
 */
class DeviceBootClock(private val context: Context) : BootClock {
  override fun now(): AttemptClock =
    AttemptClock(
      wallSecs = (System.currentTimeMillis() / MILLIS_PER_SECOND).coerceAtLeast(0),
      bootId = Settings.Global.getInt(context.contentResolver, Settings.Global.BOOT_COUNT, 0).toLong().coerceAtLeast(0),
      uptimeSecs = SystemClock.elapsedRealtime() / MILLIS_PER_SECOND,
    )

  private companion object {
    const val MILLIS_PER_SECOND = 1_000L
  }
}
