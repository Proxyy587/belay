import Foundation
import CoreGraphics

// The attachments gallery and the image crop (B-104). Foundation and CoreGraphics only, so Tests/AttachmentsSelfTest runs it without the app.

/// One thing sent in a thread (protocol `AttachmentRecord`, from belayd's `agent.attachments`).
struct AttachmentEntry: Decodable, Equatable, Identifiable {
    var id: String { path + "|" + at }
    let name: String
    let path: String
    let mime: String?
    let size: Int
    let image: Bool
    let at: String
}

enum AttachmentsLogic {
    enum Filter: String, CaseIterable, Equatable { case all, images, files
        var title: String { switch self { case .all: "All"; case .images: "Pictures"; case .files: "Files" } }
    }

    static func filter(_ items: [AttachmentEntry], _ f: Filter) -> [AttachmentEntry] {
        switch f {
        case .all: items
        case .images: items.filter(\.image)
        case .files: items.filter { !$0.image }
        }
    }

    /// "12 KB", "3.4 MB": one unit, one decimal only where it helps.
    static func size(_ bytes: Int) -> String {
        let b = Double(max(0, bytes))
        if b < 1024 { return "\(Int(b)) B" }
        if b < 1024 * 1024 { return "\(Int((b / 1024).rounded())) KB" }
        let mb = b / (1024 * 1024)
        if mb < 1024 { return mb < 10 ? String(format: "%.1f MB", mb) : "\(Int(mb.rounded())) MB" }
        return String(format: "%.1f GB", mb / 1024)
    }

    /// "3 pictures, 2 files" for the tab's subtitle; empty when there is nothing.
    static func summary(_ items: [AttachmentEntry]) -> String {
        let p = items.filter(\.image).count, f = items.count - p
        var parts: [String] = []
        if p > 0 { parts.append("\(p) \(p == 1 ? "picture" : "pictures")") }
        if f > 0 { parts.append("\(f) \(f == 1 ? "file" : "files")") }
        return parts.joined(separator: ", ")
    }

    /// Only an absolute path can be opened or shown in Finder; belayd always gives one.
    static func canOpen(_ e: AttachmentEntry) -> Bool { e.path.hasPrefix("/") && !e.path.contains("\0") }
}

/// Cropping a picture before it is sent: a drag on the picture as shown becomes a rectangle in the picture's own pixels.
enum CropLogic {
    /// The smallest crop that is kept, in pixels. A click or a tiny slip of the mouse crops nothing.
    static let minimum: CGFloat = 8

    /// `drag` is in the shown picture's coordinates (origin top-left, `shown` is its size on screen). Returns the pixel rectangle, clamped to
    /// the picture, or nil when the selection is too small or lies outside.
    static func pixelRect(drag: CGRect, shown: CGSize, pixels: CGSize) -> CGRect? {
        guard shown.width > 0, shown.height > 0, pixels.width > 0, pixels.height > 0 else { return nil }
        let sel = drag.standardized.intersection(CGRect(origin: .zero, size: shown))
        guard !sel.isNull, sel.width > 0, sel.height > 0 else { return nil }
        let sx = pixels.width / shown.width, sy = pixels.height / shown.height
        let r = CGRect(x: (sel.minX * sx).rounded(.down), y: (sel.minY * sy).rounded(.down), width: (sel.width * sx).rounded(.up), height: (sel.height * sy).rounded(.up))
            .intersection(CGRect(origin: .zero, size: pixels))
        guard r.width >= minimum, r.height >= minimum else { return nil }
        return r
    }

    /// The size a picture is shown at inside `box`, never larger than it really is.
    static func fit(pixels: CGSize, in box: CGSize) -> CGSize {
        guard pixels.width > 0, pixels.height > 0, box.width > 0, box.height > 0 else { return .zero }
        let k = min(1, box.width / pixels.width, box.height / pixels.height)
        return CGSize(width: pixels.width * k, height: pixels.height * k)
    }
}
