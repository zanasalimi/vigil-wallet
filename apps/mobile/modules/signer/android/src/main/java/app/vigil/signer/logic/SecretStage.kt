package app.vigil.signer.logic

import java.security.MessageDigest

/** What a staged password is for. A confirmed one is only ever handed to that purpose. */
enum class StageKind { New, Change, Second, Backup }

sealed interface ConfirmResult {
  data class Matched(val kind: StageKind) : ConfirmResult

  data object Mismatch : ConfirmResult

  data object NothingStaged : ConfirmResult
}

/**
 * A new password between the step that chose it and the step that repeated it. It lives only
 * in native memory, one at a time, and is wiped when replaced, taken or cleared.
 */
class SecretStage {
  private var held: ByteArray? = null
  private var confirmed = false

  var kind: StageKind? = null
    private set

  /** Takes ownership of [secret]. */
  @Synchronized
  fun stage(kind: StageKind, secret: ByteArray) {
    clear()
    held = secret
    this.kind = kind
  }

  /** Takes ownership of [secret], which needs no repeat: the page asked for it once and drew it. */
  @Synchronized
  fun stageConfirmed(kind: StageKind, secret: ByteArray) {
    stage(kind, secret)
    confirmed = true
  }

  /** Compares in constant time and wipes [repeat]. A mismatch keeps the first entry. */
  @Synchronized
  fun confirm(repeat: ByteArray): ConfirmResult = withWiped(repeat) {
    val first = held ?: return@withWiped ConfirmResult.NothingStaged
    val stagedKind = kind ?: return@withWiped ConfirmResult.NothingStaged
    if (MessageDigest.isEqual(first, repeat)) {
      confirmed = true
      ConfirmResult.Matched(stagedKind)
    } else {
      ConfirmResult.Mismatch
    }
  }

  /** The confirmed secret for [kind], now owned by the caller who wipes it; null otherwise. */
  @Synchronized
  fun take(kind: StageKind): ByteArray? {
    if (!confirmed || this.kind != kind) return null
    val secret = held
    held = null
    this.kind = null
    confirmed = false
    return secret
  }

  @Synchronized
  fun clear() {
    held?.wipe()
    held = null
    kind = null
    confirmed = false
  }
}
