package app.vigil.signer.hardware

import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import app.vigil.signer.BuildConfig
import app.vigil.signer.logic.ApkSignature
import app.vigil.signer.logic.DeviceIntegrity
import app.vigil.signer.logic.IntegrityPolicy
import app.vigil.signer.logic.IntegrityProbe
import app.vigil.signer.logic.IntegritySignal
import app.vigil.signer.logic.MountTable
import java.io.File
import java.security.MessageDigest

/**
 * Local heuristics only: Play Integrity needs a Google service and an account this app does not
 * use. They raise the cost of hiding a rooted phone but cannot prove one is clean, which is why
 * the answer is a warning and signing is never blocked by it.
 */
class DeviceIntegrityCheck(private val context: Context) {
  private val suPaths = listOf(
    "/system/bin/su", "/system/xbin/su", "/sbin/su", "/system/sbin/su", "/vendor/bin/su",
    "/su/bin/su", "/system/bin/.ext/.su", "/data/local/su", "/data/local/bin/su", "/data/local/xbin/su",
    "/system/app/Superuser.apk",
  )
  private val magiskPaths = listOf(
    "/sbin/.magisk", "/data/adb/magisk", "/data/adb/modules", "/cache/.disable_magisk",
    "/dev/.magisk.unblock", "/data/adb/magisk.db",
  )

  fun run(): DeviceIntegrity {
    val (device, signals) = IntegrityPolicy.device(probes())
    val app = ApkSignature.assess(BuildConfig.EXPECTED_SIGNING_CERT_SHA256, ::installedDigests)
    return DeviceIntegrity(device, app, signals)
  }

  private fun probes() = listOf(
    IntegrityProbe(IntegritySignal.SuBinary) { suPaths.any { File(it).exists() } || suOnPath() },
    IntegrityProbe(IntegritySignal.TestKeys) { Build.TAGS?.contains("test-keys") == true },
    IntegrityProbe(IntegritySignal.Magisk) {
      magiskPaths.any { File(it).exists() } || MountTable.hasMagiskMount(mounts())
    },
    IntegrityProbe(IntegritySignal.WritableSystem) { MountTable.systemWritable(mounts()) },
  )

  private fun suOnPath(): Boolean =
    System.getenv("PATH").orEmpty().split(':').filter { it.isNotEmpty() }.any { File(it, "su").exists() }

  // A missing file is a failed probe, not an empty table, so it cannot read as a clean answer.
  private fun mounts(): List<String> = File("/proc/mounts").readLines()

  @Suppress("DEPRECATION")
  private fun installedDigests(): List<String> {
    val packages = context.packageManager
    val signatures = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      val info = packages.getPackageInfo(context.packageName, PackageManager.GET_SIGNING_CERTIFICATES)
      info.signingInfo?.apkContentsSigners
    } else {
      packages.getPackageInfo(context.packageName, PackageManager.GET_SIGNATURES).signatures
    }
    return signatures.orEmpty().map { signature ->
      MessageDigest.getInstance("SHA-256").digest(signature.toByteArray()).joinToString("") { "%02x".format(it) }
    }
  }
}
