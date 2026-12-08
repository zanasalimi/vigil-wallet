import UIKit
import UniformTypeIdentifiers

enum PickedFile {
  case cancelled
  /// Nothing readable came back, or the file is far too large to be a backup.
  case unreadable
  case bytes(Data)
}

enum SavedFile { case done, cancelled, failed }

/// The system document picker. The app is handed one file the person chose and needs no access to
/// the rest of their storage.
@MainActor
final class Documents: NSObject, UIDocumentPickerDelegate {
  // A backup file is about 64 KiB; anything much larger is not one.
  private static let maxBytes = 128 * 1024

  private let presenter: Presenter
  private var waiting: CheckedContinuation<[URL], Never>?

  init(presenter: Presenter) {
    self.presenter = presenter
    super.init()
  }

  func pick() async -> PickedFile {
    let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.data], asCopy: true)
    guard let url = await present(picker).first else { return .cancelled }
    defer { try? FileManager.default.removeItem(at: url) }
    guard let data = try? Data(contentsOf: url), data.count <= Self.maxBytes else { return .unreadable }
    return .bytes(data)
  }

  func save(name: String, bytes: Data) async -> SavedFile {
    let source = FileManager.default.temporaryDirectory.appendingPathComponent(name)
    do { try bytes.write(to: source, options: .atomic) } catch { return .failed }
    defer { try? FileManager.default.removeItem(at: source) }
    let picker = UIDocumentPickerViewController(forExporting: [source], asCopy: true)
    return await present(picker).isEmpty ? .cancelled : .done
  }

  private func present(_ picker: UIDocumentPickerViewController) async -> [URL] {
    await withCheckedContinuation { continuation in
      guard let top = presenter.topViewController() else {
        continuation.resume(returning: [])
        return
      }
      waiting = continuation
      picker.delegate = self
      top.present(picker, animated: true)
    }
  }

  private func finish(_ urls: [URL]) {
    waiting?.resume(returning: urls)
    waiting = nil
  }

  func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
    finish(urls)
  }

  func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
    finish([])
  }
}
