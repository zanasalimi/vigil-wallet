import Foundation

/// What a staged password is for. A confirmed one is only ever handed to that purpose.
enum StageKind: Equatable { case new, change, second, backup }

enum ConfirmResult: Equatable {
  case matched(StageKind)
  case mismatch
  case nothingStaged
}

/// A new password between the step that chose it and the step that repeated it. It lives only
/// in native memory, one at a time, and is wiped when replaced, taken or cleared. Used on the
/// main actor only.
final class SecretStage {
  private var held: Data?
  private var confirmed = false
  private(set) var kind: StageKind?

  /// Takes ownership of `secret`.
  func stage(_ kind: StageKind, _ secret: Data) {
    clear()
    held = secret
    self.kind = kind
  }

  /// Takes ownership of `secret`, which needs no repeat: the page asked for it once and drew it.
  func stageConfirmed(_ kind: StageKind, _ secret: Data) {
    stage(kind, secret)
    confirmed = true
  }

  /// Compares in constant time and wipes `repeat`. A mismatch keeps the first entry.
  func confirm(_ repeated: inout Data) -> ConfirmResult {
    defer { wipe(&repeated) }
    guard let first = held, let kind else { return .nothingStaged }
    guard constantTimeEqual(first, repeated) else { return .mismatch }
    confirmed = true
    return .matched(kind)
  }

  /// The confirmed secret for `kind`, now owned by the caller who wipes it; nil otherwise.
  func take(_ kind: StageKind) -> Data? {
    guard confirmed, self.kind == kind else { return nil }
    let secret = held
    held = nil
    self.kind = nil
    confirmed = false
    return secret
  }

  func clear() {
    held?.wipeInPlace()
    held = nil
    kind = nil
    confirmed = false
  }
}

/// Equal length and equal bytes, in time that depends only on the length.
func constantTimeEqual(_ a: Data, _ b: Data) -> Bool {
  guard a.count == b.count else { return false }
  var difference: UInt8 = 0
  for (x, y) in zip(a, b) { difference |= x ^ y }
  return difference == 0
}
