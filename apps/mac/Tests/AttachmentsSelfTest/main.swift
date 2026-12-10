import Foundation
import CoreGraphics

nonisolated(unsafe) var failed = 0
func check(_ ok: Bool, _ what: String) { if ok { print("ok    \(what)") } else { print("FAIL  \(what)"); failed += 1 } }

// Large paste to a file (the table the ticket asks for): below the line it stays, at and above it becomes a file, past the limit it is left.
for (bytes, file) in [(0, false), (1, false), (PasteLogic.threshold - 1, false), (PasteLogic.threshold, true), (PasteLogic.threshold + 1, true), (1_000_000, true), (PasteLogic.ceiling, true), (PasteLogic.ceiling + 1, false)] {
    check((PasteLogic.split(String(repeating: "a", count: bytes)).file != nil) == file, "paste: \(bytes) bytes \(file ? "becomes a file" : "stays in the message")")
}

// Gallery
func entry(_ n: String, image: Bool, size: Int = 10, path: String = "/tmp/x", at: String = "t") -> AttachmentEntry {
    let json = #"{"name":"\#(n)","path":"\#(path)","size":\#(size),"image":\#(image),"at":"\#(at)"}"#
    return try! JSONDecoder().decode(AttachmentEntry.self, from: Data(json.utf8))
}
let items = [entry("a.png", image: true), entry("b.txt", image: false), entry("c.jpg", image: true), entry("d.log", image: false)]
check(AttachmentsLogic.filter(items, .all).count == 4 && AttachmentsLogic.filter(items, .images).map(\.name) == ["a.png", "c.jpg"] && AttachmentsLogic.filter(items, .files).map(\.name) == ["b.txt", "d.log"], "gallery: filters")
check(AttachmentsLogic.summary(items) == "2 pictures, 2 files" && AttachmentsLogic.summary([items[0]]) == "1 picture" && AttachmentsLogic.summary([]) == "", "gallery: summary words")
check(AttachmentsLogic.size(0) == "0 B" && AttachmentsLogic.size(1023) == "1023 B" && AttachmentsLogic.size(2048) == "2 KB" && AttachmentsLogic.size(3_500_000) == "3.3 MB" && AttachmentsLogic.size(50_000_000) == "48 MB", "gallery: sizes")
check(AttachmentsLogic.canOpen(items[0]) && !AttachmentsLogic.canOpen(entry("x", image: false, path: "relative/x")), "gallery: only absolute paths open")
check(items[0].id != entry("a.png", image: true, at: "later").id, "gallery: the same file sent twice is two rows")

// Crop
let shown = CGSize(width: 200, height: 100), px = CGSize(width: 2000, height: 1000)
check(CropLogic.pixelRect(drag: CGRect(x: 20, y: 10, width: 100, height: 50), shown: shown, pixels: px) == CGRect(x: 200, y: 100, width: 1000, height: 500), "crop: a drag maps to pixels")
check(CropLogic.pixelRect(drag: CGRect(x: 120, y: 60, width: -100, height: -50), shown: shown, pixels: px) == CGRect(x: 200, y: 100, width: 1000, height: 500), "crop: dragging up and left is the same rectangle")
check(CropLogic.pixelRect(drag: CGRect(x: -50, y: -50, width: 100, height: 100), shown: shown, pixels: px) == CGRect(x: 0, y: 0, width: 500, height: 500), "crop: clamped to the picture")
check(CropLogic.pixelRect(drag: CGRect(x: 300, y: 10, width: 50, height: 50), shown: shown, pixels: px) == nil, "crop: outside the picture is nothing")
check(CropLogic.pixelRect(drag: CGRect(x: 10, y: 10, width: 0.5, height: 0.5), shown: shown, pixels: px) == nil, "crop: a click crops nothing")
check(CropLogic.pixelRect(drag: CGRect(x: 0, y: 0, width: 10, height: 10), shown: .zero, pixels: px) == nil, "crop: no size, no crop")
check(CropLogic.pixelRect(drag: CGRect(x: 0, y: 0, width: 200, height: 100), shown: shown, pixels: CGSize(width: 333, height: 111)) == CGRect(x: 0, y: 0, width: 333, height: 111), "crop: whole picture, odd pixel sizes")
check(CropLogic.fit(pixels: CGSize(width: 2000, height: 1000), in: CGSize(width: 500, height: 500)) == CGSize(width: 500, height: 250), "crop: a big picture is shown shrunk")
check(CropLogic.fit(pixels: CGSize(width: 100, height: 50), in: CGSize(width: 500, height: 500)) == CGSize(width: 100, height: 50), "crop: a small picture is never enlarged")

// Mermaid
check(MermaidLogic.isMermaid("mermaid") && MermaidLogic.isMermaid(" Mermaid ") && !MermaidLogic.isMermaid("mermaidjs") && !MermaidLogic.isMermaid(""), "mermaid: fence language")
check(MermaidLogic.canDraw("graph TD; A-->B") && !MermaidLogic.canDraw("  \n") && !MermaidLogic.canDraw(String(repeating: "A-->B\n", count: 5000)), "mermaid: empty and huge sources are not drawn")
let good = ##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><style>#d1{fill:#333}.a{stroke:url(#grad)}</style><defs><linearGradient id="grad"/></defs><g><text>A &amp; B</text><use href="#grad"/></g></svg>"##
check(MermaidLogic.isSafeSVG(good), "mermaid: plain vector drawing is accepted")
let evil: [(String, String)] = [
    ("script tag", #"<svg><script>alert(1)</script></svg>"#),
    ("onload", #"<svg onload="x()"></svg>"#),
    ("onclick with spacing", "<svg><rect onclick = \"x()\"/></svg>"),
    ("javascript url", #"<svg><a href="javascript:alert(1)"><text>x</text></a></svg>"#),
    ("foreignObject", #"<svg><foreignObject><div>hi</div></foreignObject></svg>"#),
    ("external image", #"<svg><image href="https://evil.example/a.png"/></svg>"#),
    ("external image, xlink", #"<svg xmlns:xlink="http://www.w3.org/1999/xlink"><image xlink:href="http://evil.example/a.png"/></svg>"#),
    ("protocol-relative", #"<svg><image href="//evil.example/a.png"/></svg>"#),
    ("css import", #"<svg><style>@import url(x.css);</style></svg>"#),
    ("css url outside", #"<svg><rect style="fill:url(https://evil.example/x)"/></svg>"#),
    ("css url to a file", #"<svg><rect style="fill:url(x.svg#a)"/></svg>"#),
    ("href to a file", #"<svg><use href="other.svg#a"/></svg>"#),
    ("iframe", #"<svg><iframe src="x"></iframe></svg>"#),
    ("entity", #"<!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]><svg>&x;</svg>"#),
    ("data html", #"<svg><a href="data:text/html;base64,AAAA"/></svg>"#),
    ("mixed case", #"<svg><ScRiPt>1</ScRiPt></svg>"#),
    ("not an svg", "<html><body>hi</body></html>"),
    ("empty", ""),
]
for (name, svg) in evil { check(!MermaidLogic.isSafeSVG(svg), "mermaid: refuses \(name)") }
check(!MermaidLogic.isSafeSVG("<svg>" + String(repeating: "a", count: MermaidLogic.maxSVG) + "</svg>"), "mermaid: refuses a huge drawing")
check(MermaidLogic.errorLine("Error: Parse error on line 2:\n...stack\n at x") == "Couldn't draw this diagram: Parse error on line 2:", "mermaid: one calm error line, no stack")
check(MermaidLogic.errorLine("") == "Couldn't draw this diagram." && MermaidLogic.errorLine(String(repeating: "x", count: 300)).count <= 160, "mermaid: empty and long errors")
check(MermaidLogic.pageHTML.contains("default-src 'none'") && MermaidLogic.pageHTML.contains("connect-src 'none'") && !MermaidLogic.pageHTML.contains("<script"), "mermaid: the page allows no requests and carries no script or diagram text")
check(MermaidLogic.bootstrap.contains("securityLevel: 'strict'") && MermaidLogic.bootstrap.contains("htmlLabels: false"), "mermaid: strict level, no HTML labels")

print(failed == 0 ? "attachments self-test: PASS" : "attachments self-test: \(failed) FAILED")
exit(failed == 0 ? 0 : 1)
