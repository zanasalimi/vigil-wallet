import Foundation

/// The stored slots the password flows read and replace.
protocol SlotFiles: AnyObject {
  func slots() throws -> (a: Data, b: Data)
  func update(_ changes: [VaultStorage.Name: Data]) throws
}

extension VaultStorage: SlotFiles {
  func slots() throws -> (a: Data, b: Data) {
    guard let a = try read(.slotA), let b = try read(.slotB) else { throw SignerError.notProvisioned }
    return (a, b)
  }
}

enum PasswordUnlock {
  case opened(PasswordSession, mustSetPassword: Bool)
  case refused(SecretOutcome)
}

/// What happens to the counter and the stored slots when a password opens, checks, changes or
/// seals a slot. It holds no view and reads no text field, so a unit test can run all of it.
/// The core is passed in as plain functions for the same reason.
final class PasswordFlows {
  typealias Open = (_ password: Data, _ slotA: Data, _ slotB: Data) throws -> PasswordSession
  typealias Settable = (Data) throws -> Bool

  private let files: SlotFiles
  private let counter: AttemptCounter
  private let hardware: HardwareDevice

  init(files: SlotFiles, counter: AttemptCounter, hardware: HardwareDevice) {
    self.files = files
    self.counter = counter
    self.hardware = hardware
  }

  /// Opens whichever slot `password` belongs to. The attempt is counted before the key derivation
  /// starts. Input that cannot be any password is turned away without costing an attempt. A slot
  /// that opened with a secret the core would no longer accept as a new password, such as an old
  /// PIN, has to set one now.
  func unlock(_ password: Data, open: Open, settable: Settable) -> PasswordUnlock {
    let result = counted(password, open: open)
    guard case let .opened(session, _) = result else { return result }
    counter.passwordSucceeded()
    // If the core cannot answer, the user is not forced through a step that could not finish.
    let mustSet = !((try? settable(password)) ?? true)
    return .opened(session, mustSetPassword: mustSet)
  }

  /// A counted check that `password` opens the slot that is open now, by opening both slots
  /// again. The other slot's password is wrong here, and says so in the same words.
  func verify(_ password: Data, expected: SlotLetter, open: Open) -> SecretOutcome {
    switch counted(password, open: open) {
    case let .refused(outcome): return outcome
    case let .opened(session, _):
      let matches = session.slot() == expected
      session.lock()
      guard matches else { return refusal(wrongPassword: true) }
      counter.passwordSucceeded()
      return .done
    }
  }

  /// Re-seals the open slot under `newPassword`. The check against the other slot is a counted
  /// attempt, and a password that opens it asks for a different one. `current` is the verified password the core
  /// checks again; it is nil only in a session an old PIN opened.
  func change(_ session: PasswordSession, current: Data?, newPassword: Data, settable: Settable) -> SecretOutcome {
    guard (try? settable(newPassword)) == true else { return .weak }
    return counting {
      let slot = session.slot()
      let (a, b) = try files.slots()
      let blob = try session.changePassword(
        current: current, newPassword: newPassword, otherSlot: slot == .a ? b : a, hardware: hardware)
      try files.update([slot == .a ? .slotA : .slotB: blob])
      counter.passwordSucceeded()
      return .done
    }
  }

  /// Seals the other slot under `newPassword` with an empty store. The same calls and writes from
  /// either slot, so nothing here depends on which persona is open.
  func sealOther(
    _ session: PasswordSession, current: Data?, newPassword: Data, presenceKey: Data?, settable: Settable
  ) -> SecretOutcome {
    guard (try? settable(newPassword)) == true else { return .weak }
    return counting {
      let sealed = try session.sealOther(
        current: current, newPassword: newPassword, presenceKey: presenceKey, hardware: hardware)
      try writeOther(of: session.slot(), sealed)
      counter.passwordSucceeded()
      return .done
    }
  }

  /// Seals the other slot under a key nobody keeps, so no password opens it.
  func clearOther(_ session: PasswordSession, current: Data) -> SecretOutcome {
    do {
      try writeOther(of: session.slot(), try session.clearOther(current: current, hardware: hardware))
      return .done
    } catch {
      return .failed
    }
  }

  /// What the entry says after a failed attempt, from the counter as it stands now.
  func refusal(wrongPassword: Bool) -> SecretOutcome {
    switch entryVerdict(counter.gate(), wrongPassword: wrongPassword, failedAttempts: counter.failedAttempts) {
    case let .lockedOut(remaining): return .lockedOut(remainingMillis: remaining)
    case let .wrong(triesLeft): return .wrong(triesLeft: triesLeft)
    case .failed: return .failed
    }
  }

  private func writeOther(of slot: SlotLetter, _ sealed: SealedPersona) throws {
    if slot == .a {
      try files.update([.slotB: sealed.slot, .storeB: sealed.store])
    } else {
      try files.update([.slotA: sealed.slot, .storeA: sealed.store])
    }
  }

  private func counted(_ password: Data, open: Open) -> PasswordUnlock {
    if password.isEmpty || password.count > PasswordRules.maxBytes { return .refused(.wrong(triesLeft: nil)) }
    do {
      try counter.begin()
    } catch let locked as LockedOutError {
      return .refused(.lockedOut(remainingMillis: locked.remainingMillis))
    } catch {
      return .refused(.failed)
    }
    do {
      let (a, b) = try files.slots()
      return .opened(try open(password, a, b), mustSetPassword: false)
    } catch let failure as UnlockFailure {
      return .refused(refusal(wrongPassword: failure.code == .wrongPassword))
    } catch {
      return .refused(.failed)
    }
  }

  private func counting(_ body: () throws -> SecretOutcome) -> SecretOutcome {
    do {
      try counter.begin()
      return try body()
    } catch let locked as LockedOutError {
      return .lockedOut(remainingMillis: locked.remainingMillis)
    } catch let failure as KeyFailure {
      switch failure.code {
      case .passwordsEqual: return .differentRequired
      case .weakPassword, .invalidPassword: return .weak
      default: return .failed
      }
    } catch {
      return .failed
    }
  }
}
