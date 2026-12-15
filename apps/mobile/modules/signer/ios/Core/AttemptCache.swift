import Foundation

/// Holds what was minted for the attempt in progress, so every step of one signing attempt sees the same
/// value. An attempt is named by its id, and a later attempt with equal fields has another id and mints
/// again. Only the latest attempt is kept.
final class AttemptCache<Value> {
  private let lock = NSLock()
  private var current: (id: UUID, value: Value)?

  func clear() {
    lock.lock()
    defer { lock.unlock() }
    current = nil
  }

  func get(_ id: UUID, mint: () throws -> Value) rethrows -> Value {
    lock.lock()
    defer { lock.unlock() }
    if let current, current.id == id { return current.value }
    let value = try mint()
    current = (id, value)
    return value
  }
}
