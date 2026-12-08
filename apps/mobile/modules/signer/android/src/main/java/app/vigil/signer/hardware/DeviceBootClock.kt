package app.vigil.signer.hardware

import android.content.Context
import android.os.SystemClock
import android.provider.Settings
import app.vigil.signer.logic.BootClock

/**
 * `elapsedRealtime` counts through sleep and restarts at boot; the boot count tells a restart
 * apart from a long wait. The wall clock is never consulted, so changing it shortens nothing.
 */
class DeviceBootClock(private val context: Context) : BootClock {
  override fun elapsedMillis(): Long = SystemClock.elapsedRealtime()

  override fun bootId(): String =
    Settings.Global.getInt(context.contentResolver, Settings.Global.BOOT_COUNT, -1).toString()
}
