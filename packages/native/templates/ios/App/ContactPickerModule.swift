import Contacts
import ContactsUI
import Lynx
import UIKit

/// The native module behind the runtime's `LynxContacts.pick()`, which calls
/// it as `NativeModules.AngularLynxContactPicker` (from the background
/// thread, where NativeModules lives). Android's shell has one of the same
/// name.
///
/// `pick` takes `{ select }` and opens ContactsUI's
/// `CNContactPickerViewController`, which runs outside the app: the app gets
/// only what the person picks, so it needs no permission and no usage
/// description, and every app has this module. It calls back once:
///
/// - `{ contact }`: `{ id, name, phones, emails, postalAddresses }`. With
///   `select` `contact`, the person picked a whole contact, which comes with
///   all of its numbers and addresses. With `phone` or `email`, the picker
///   shows only the contacts that have one, and the person picks one of a
///   contact's numbers or addresses, which is the only one in its list.
/// - `{ canceled: true }` when the person closes the picker.
/// - `{ error, message }`: `busy` while a picker is open, or `failed`.
///
/// It doesn't use `CNContactStore`, which reads the address book and needs
/// `NSContactsUsageDescription`: that's `ContactsModule`, which only an app
/// with angular.json's `permissions.contacts` has.
@objc(AngularLynxContactPickerModule)
final class ContactPickerModule: NSObject, LynxModule, CNContactPickerDelegate {
  static var name: String { "AngularLynxContactPicker" }

  static var methodLookup: [String: String] {
    ["pick": NSStringFromSelector(#selector(pick(_:callback:)))]
  }

  /// Who to tell what the open picker's person picked, and what they were
  /// asked to pick. The picker keeps its delegate weakly, and Lynx keeps the
  /// module, so the module is the delegate.
  private var open: (callback: LynxCallbackBlock, select: String)?

  override init() {
    super.init()
  }

  // Swift can't import an optional initializer as optional, so Lynx's
  // initWithParam: is required here. Registered without a param, the module
  // ignores it.
  init(param: Any) {
    super.init()
  }

  @objc func pick(_ options: [String: Any], callback: @escaping LynxCallbackBlock) {
    let select = options["select"] as? String ?? "contact"
    // Lynx calls modules off the main thread, and the picker is UI.
    DispatchQueue.main.async {
      self.present(select, callback)
    }
  }

  private func present(_ select: String, _ callback: @escaping LynxCallbackBlock) {
    guard open == nil else {
      callback(["error": "busy", "message": "The contact picker is already open."])
      return
    }
    guard let presenter = topViewController() else {
      callback(["error": "failed", "message": "There's no screen to open the picker over."])
      return
    }
    // UIKit refuses to present over a controller that's still coming or
    // going, and then never calls the picker's delegate, which would leave
    // this request unanswered and every later one busy.
    guard !presenter.isBeingPresented, !presenter.isBeingDismissed else {
      callback(["error": "failed", "message": "Another screen is still opening or closing."])
      return
    }
    let picker = CNContactPickerViewController()
    picker.delegate = self
    switch select {
    case "phone", "email":
      let key = select == "phone" ? CNContactPhoneNumbersKey : CNContactEmailAddressesKey
      // Only the contacts with a number (or an address) can be tapped, and
      // tapping one opens its card, where the person picks one of them: a
      // contact can't be picked whole, so the delegate hears a property.
      picker.displayedPropertyKeys = [key]
      picker.predicateForEnablingContact = NSPredicate(format: "%K.@count > 0", key)
      picker.predicateForSelectionOfContact = NSPredicate(value: false)
      picker.predicateForSelectionOfProperty = NSPredicate(format: "key == %@", key)
    default:
      picker.predicateForSelectionOfContact = NSPredicate(value: true)
    }
    open = (callback, select)
    presenter.present(picker, animated: true)
  }

  func contactPicker(_ picker: CNContactPickerViewController, didSelect contact: CNContact) {
    finish(["contact": Self.describe(contact)])
  }

  func contactPicker(
    _ picker: CNContactPickerViewController, didSelect contactProperty: CNContactProperty
  ) {
    var contact = Self.describe(contactProperty.contact, fields: [])
    if let number = contactProperty.value as? CNPhoneNumber {
      contact["phones"] = [number.stringValue]
    } else if let address = contactProperty.value as? String {
      contact["emails"] = [address]
    }
    finish(["contact": contact])
  }

  func contactPickerDidCancel(_ picker: CNContactPickerViewController) {
    finish(["canceled": true])
  }

  /// Calls back once, however the picker closed. The picker dismisses
  /// itself before calling its delegate.
  private func finish(_ answer: [String: Any]) {
    guard let current = open else { return }
    open = nil
    current.callback(answer)
  }

  /// A contact as the runtime takes it, with the lists of `fields`. A key
  /// the contact wasn't fetched with is left out rather than read, which
  /// would raise an exception.
  static func describe(
    _ contact: CNContact, fields: Set<String> = ["phones", "emails", "postalAddresses"]
  ) -> [String: Any] {
    var phones: [String] = []
    var emails: [String] = []
    var postalAddresses: [String] = []
    if fields.contains("phones"), contact.isKeyAvailable(CNContactPhoneNumbersKey) {
      phones = contact.phoneNumbers.map { $0.value.stringValue }
    }
    if fields.contains("emails"), contact.isKeyAvailable(CNContactEmailAddressesKey) {
      emails = contact.emailAddresses.map { $0.value as String }
    }
    if fields.contains("postalAddresses"), contact.isKeyAvailable(CNContactPostalAddressesKey) {
      postalAddresses = contact.postalAddresses.map {
        CNPostalAddressFormatter.string(from: $0.value, style: .mailingAddress)
      }
    }
    return [
      "id": contact.identifier,
      "name": name(of: contact),
      "phones": phones,
      "emails": emails,
      "postalAddresses": postalAddresses,
    ]
  }

  /// The name as the phone shows it, or the company's for a company.
  private static func name(of contact: CNContact) -> String {
    let keys = CNContactFormatter.descriptorForRequiredKeys(for: .fullName)
    if contact.areKeysAvailable([keys]),
      let name = CNContactFormatter.string(from: contact, style: .fullName), !name.isEmpty
    {
      return name
    }
    if contact.isKeyAvailable(CNContactOrganizationNameKey) {
      return contact.organizationName
    }
    return ""
  }

  /// The view controller on top, which the picker opens over.
  private func topViewController() -> UIViewController? {
    let window = UIApplication.shared.connectedScenes
      .compactMap { $0 as? UIWindowScene }
      .flatMap(\.windows)
      .first(where: \.isKeyWindow)
    var top = window?.rootViewController
    while let presented = top?.presentedViewController {
      top = presented
    }
    return top
  }
}
