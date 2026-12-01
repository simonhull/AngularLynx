import Lynx
import Security

/// The native module behind the runtime's `crypto.getRandomValues()`, which
/// Lynx's main thread calls as `lynx.module("AngularLynxCrypto")`,
/// synchronously, through main-thread modules: Lynx has no secure random
/// source on either thread, and `getRandomValues()` returns its bytes at
/// once, so neither the background thread's `NativeModules` nor a relay to
/// it can answer (random-values.ts in the runtime).
///
/// `getRandomValues(byteLength)` returns that many bytes, at most 65,536
/// (the most `getRandomValues()` fills at once), from the system's secure
/// random generator (`SecRandomCopyBytes`), as 32-bit words with the byte
/// count last: Lynx's bridge carries no binary (see toWords in the runtime's
/// network/words.ts). It returns an empty array if the generator fails, or
/// for a count that isn't a whole number from 0 to 65,536, which the runtime
/// turns into an error rather than hand out fewer bytes than asked for.
///
/// Only an app whose code calls `getRandomValues()` has it: the generator
/// deletes this file from the others (`secureRandom` in
/// @blotch/angular-lynx-native's features.ts), and LynxViewController
/// registers it by name.
@objc(AngularLynxCryptoModule)
final class CryptoModule: NSObject, LynxModule {
  static var name: String { "AngularLynxCrypto" }

  static var methodLookup: [String: String] {
    [
      "getRandomValues": NSStringFromSelector(#selector(getRandomValues(_:)))
    ]
  }

  /// The most bytes one call returns.
  private static let maxBytes = 65536

  override init() {
    super.init()
  }

  // Swift can't import an optional initializer as optional, so Lynx's
  // initWithParam: is required here. Registered without a param, the module
  // ignores it.
  init(param: Any) {
    super.init()
  }

  // On the calling thread, Lynx's engine thread: SecRandomCopyBytes is
  // thread-safe, and the runtime waits for the answer.
  @objc func getRandomValues(_ byteLength: Double) -> [NSNumber] {
    // The bridge hands over any number: Int() would trap on NaN, an infinity
    // or one past Int's range, so a count that isn't a whole number from 0 to
    // maxBytes gets the empty array, as a failure does.
    guard byteLength.isFinite, byteLength >= 0,
      byteLength <= Double(CryptoModule.maxBytes),
      let count = Int(exactly: byteLength)
    else { return [] }
    var bytes = [UInt8](repeating: 0, count: count)
    guard SecRandomCopyBytes(kSecRandomDefault, count, &bytes) == errSecSuccess else { return [] }
    var words = [NSNumber]()
    words.reserveCapacity(count / 4 + 2)
    var index = 0
    while index < count {
      var word: UInt32 = 0
      for offset in 0..<min(4, count - index) {
        word |= UInt32(bytes[index + offset]) << (8 * UInt32(offset))
      }
      words.append(NSNumber(value: word))
      index += 4
    }
    words.append(NSNumber(value: count))
    return words
  }
}
