import Foundation
import LocalAuthentication
import Security

enum EnclaveError: Error, Equatable {
  case unavailable
  case cancelled
  case failed
}

/// Which hardware-backed key a blob is wrapped under.
enum KeyRole {
  case kek(SlotLetter)
  case presence(SlotLetter)
  case wrap
  case bio

  var tag: Data {
    switch self {
    case let .kek(slot): return Data("app.vigil.signer.kek.\(slot.rawValue)".utf8)
    case let .presence(slot): return Data("app.vigil.signer.presence.\(slot.rawValue)".utf8)
    case .wrap: return Data("app.vigil.signer.wrap".utf8)
    case .bio: return Data("app.vigil.signer.bio".utf8)
    }
  }
}

/// Secure Enclave keys: creation, lookup, ECDH, ECIES wrapping and presence signatures.
/// The simulator has no Enclave, so there keys are ordinary Keychain keys; `isHardwareBacked`
/// reports that and release builds refuse it.
final class EnclaveCrypto {
  static let eciesAlgorithm = SecKeyAlgorithm.eciesEncryptionCofactorVariableIVX963SHA256AESGCM

  #if targetEnvironment(simulator)
    static let isHardwareBacked = false
  #else
    static let isHardwareBacked = true
  #endif

  // MARK: Keys

  func exists(_ role: KeyRole) -> Bool { load(role, context: nil) != nil }

  /// Creates the key if it is missing and returns it.
  @discardableResult
  func ensure(_ role: KeyRole) throws -> SecKey {
    if let existing = load(role, context: nil) { return existing }
    return try create(role)
  }

  private func create(_ role: KeyRole) throws -> SecKey {
    var flags: SecAccessControlCreateFlags = EnclaveCrypto.isHardwareBacked ? [.privateKeyUsage] : []
    var accessible = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
    switch role {
    case .kek: break
    // Usable after first unlock, because the push handler reads the match filter while locked.
    case .wrap: accessible = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
    case .presence: flags.insert(.userPresence)
    case .bio: flags.insert(.biometryCurrentSet)
    }
    var error: Unmanaged<CFError>?
    guard let access = SecAccessControlCreateWithFlags(nil, accessible, flags, &error) else {
      throw EnclaveError.unavailable
    }
    var privateAttributes: [String: Any] = [
      kSecAttrIsPermanent as String: true,
      kSecAttrApplicationTag as String: role.tag,
      kSecAttrAccessControl as String: access,
    ]
    // Software keys in the simulator cannot carry the Enclave-only usage flag.
    if !EnclaveCrypto.isHardwareBacked { privateAttributes.removeValue(forKey: kSecAttrAccessControl as String) }
    var attributes: [String: Any] = [
      kSecAttrKeyType as String: kSecAttrKeyTypeECSECPrimeRandom,
      kSecAttrKeySizeInBits as String: 256,
      kSecPrivateKeyAttrs as String: privateAttributes,
    ]
    if EnclaveCrypto.isHardwareBacked {
      attributes[kSecAttrTokenID as String] = kSecAttrTokenIDSecureEnclave
    }
    guard let key = SecKeyCreateRandomKey(attributes as CFDictionary, &error) else {
      throw EnclaveError.unavailable
    }
    return key
  }

  func load(_ role: KeyRole, context: LAContext?) -> SecKey? {
    var query: [String: Any] = [
      kSecClass as String: kSecClassKey,
      kSecAttrApplicationTag as String: role.tag,
      kSecAttrKeyType as String: kSecAttrKeyTypeECSECPrimeRandom,
      kSecReturnRef as String: true,
      kSecMatchLimit as String: kSecMatchLimitOne,
    ]
    if let context { query[kSecUseAuthenticationContext as String] = context }
    var item: CFTypeRef?
    guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess, let found = item,
      CFGetTypeID(found) == SecKeyGetTypeID()
    else { return nil }
    return unsafeBitCast(found, to: SecKey.self)
  }

  /// 65-byte SEC1 uncompressed public key.
  func publicKey(_ role: KeyRole) -> Data? {
    guard let key = load(role, context: nil), let pub = SecKeyCopyPublicKey(key) else { return nil }
    var error: Unmanaged<CFError>?
    return SecKeyCopyExternalRepresentation(pub, &error) as Data?
  }

  func delete(_ role: KeyRole) {
    SecItemDelete([
      kSecClass as String: kSecClassKey, kSecAttrApplicationTag as String: role.tag,
    ] as CFDictionary)
  }

  // MARK: ECDH

  /// The x coordinate of the shared point, for the hardware half of the KEK.
  func ecdh(_ role: KeyRole, peer: Data) throws -> Data {
    guard peer.count == 65, peer.first == 0x04 else { throw EnclaveError.failed }
    guard let key = load(role, context: nil) else { throw EnclaveError.unavailable }
    let attributes: [String: Any] = [
      kSecAttrKeyType as String: kSecAttrKeyTypeECSECPrimeRandom,
      kSecAttrKeyClass as String: kSecAttrKeyClassPublic,
      kSecAttrKeySizeInBits as String: 256,
    ]
    var error: Unmanaged<CFError>?
    guard let peerKey = SecKeyCreateWithData(peer as CFData, attributes as CFDictionary, &error) else {
      throw EnclaveError.failed
    }
    let parameters: [String: Any] = [SecKeyKeyExchangeParameter.requestedSize.rawValue as String: 32]
    guard
      let shared = SecKeyCopyKeyExchangeResult(
        key, .ecdhKeyExchangeStandard, peerKey, parameters as CFDictionary, &error) as Data?,
      shared.count == 32
    else { throw EnclaveError.failed }
    return shared
  }

  // MARK: ECIES

  /// A fresh ephemeral key is generated by the algorithm on every call, so rewriting the same
  /// plaintext always produces different bytes.
  func seal(_ plaintext: Data, with role: KeyRole) throws -> Data {
    let key = try ensure(role)
    guard let pub = SecKeyCopyPublicKey(key) else { throw EnclaveError.unavailable }
    var error: Unmanaged<CFError>?
    guard
      let sealed = SecKeyCreateEncryptedData(pub, Self.eciesAlgorithm, plaintext as CFData, &error) as Data?
    else { throw EnclaveError.failed }
    return sealed
  }

  func open(_ blob: Data, with role: KeyRole, context: LAContext? = nil) throws -> Data {
    guard let key = load(role, context: context) else { throw EnclaveError.unavailable }
    var error: Unmanaged<CFError>?
    guard let plain = SecKeyCreateDecryptedData(key, Self.eciesAlgorithm, blob as CFData, &error) as Data?
    else { throw Self.classify(error?.takeRetainedValue()) }
    return plain
  }

  // MARK: Presence

  /// DER ECDSA signature by the slot's presence key. The system prompt appears here and the
  /// call blocks until it is answered, so it must not run on the main thread.
  func sign(_ message: Data, with role: KeyRole, reason: String) throws -> Data {
    let context = LAContext()
    context.localizedReason = reason
    guard let key = load(role, context: context) else { throw EnclaveError.unavailable }
    var error: Unmanaged<CFError>?
    guard
      let signature = SecKeyCreateSignature(
        key, .ecdsaSignatureMessageX962SHA256, message as CFData, &error) as Data?
    else { throw Self.classify(error?.takeRetainedValue()) }
    return signature
  }

  private static func classify(_ error: CFError?) -> EnclaveError {
    guard let error else { return .failed }
    let code = CFErrorGetCode(error)
    // errSecUserCanceled, errSecAuthFailed and the LocalAuthentication cancel codes all mean
    // the person declined or failed the prompt, which is not a broken key.
    if code == Int(errSecUserCanceled) || code == Int(errSecAuthFailed)
      || (CFErrorGetDomain(error) as String == LAError.errorDomain
        && [LAError.userCancel.rawValue, LAError.appCancel.rawValue, LAError.systemCancel.rawValue,
          LAError.authenticationFailed.rawValue, LAError.userFallback.rawValue].contains(code))
    {
      return .cancelled
    }
    return .failed
  }
}

/// The Secure Enclave half of the KEK, as the core's `HardwareBinding` needs it.
final class EnclaveHardware: HardwareDevice {
  private let crypto: EnclaveCrypto

  init(crypto: EnclaveCrypto) { self.crypto = crypto }

  func derive(slot: SlotLetter, input: Data) throws -> Data {
    do {
      return try crypto.ecdh(.kek(slot), peer: input)
    } catch EnclaveError.unavailable {
      throw HardwareFailure(code: .unavailable)
    } catch {
      throw HardwareFailure(code: .failed)
    }
  }
}
