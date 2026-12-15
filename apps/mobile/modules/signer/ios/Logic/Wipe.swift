import Foundation

/// Overwrites secret bytes in place. `memset_s` is used because the compiler may not drop it.
func wipe(_ bytes: inout [UInt8]) {
  bytes.withUnsafeMutableBytes { buffer in
    if let base = buffer.baseAddress, buffer.count > 0 {
      _ = memset_s(base, buffer.count, 0, buffer.count)
    }
  }
}

func wipe(_ data: inout Data) {
  data.withUnsafeMutableBytes { buffer in
    if let base = buffer.baseAddress, buffer.count > 0 {
      _ = memset_s(base, buffer.count, 0, buffer.count)
    }
  }
  data = Data()
}

/// Runs `body` and wipes `secret` afterwards, whether it returns or throws.
func withWiped<T>(_ secret: inout [UInt8], _ body: ([UInt8]) throws -> T) rethrows -> T {
  defer { wipe(&secret) }
  return try body(secret)
}

extension Data {
  /// `wipe` for an optional held in a property, through optional chaining, so the stored buffer
  /// itself is cleared rather than a copy of it.
  mutating func wipeInPlace() { wipe(&self) }
}
