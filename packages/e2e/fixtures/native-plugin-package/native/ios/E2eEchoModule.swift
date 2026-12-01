import Foundation
import Lynx

/// `E2eEcho`, the module of the E2E tests' plugin package: it answers with
/// what it's given, so a test sees a package's module registered and called.
final class E2eEchoModule: NSObject, LynxModule {
  static var name: String { "E2eEcho" }

  static var methodLookup: [String: String] {
    ["echo": NSStringFromSelector(#selector(echo(_:)))]
  }

  override init() {
    super.init()
  }

  // The shell passes its plugin host, which this module doesn't need. Swift
  // can't import Lynx's optional initWithParam: as optional, so it's here.
  init(param: Any) {
    super.init()
  }

  /// Answers at once: the return value is the call's result.
  @objc func echo(_ text: String) -> String {
    "e2e-native-plugin echoes \(text)"
  }
}
