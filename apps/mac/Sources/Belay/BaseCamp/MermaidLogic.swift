import Foundation

// Mermaid diagrams in chat (B-104). The pure parts: what a drawn diagram must not contain, the page the drawing runs in, and the one calm
// error line. Foundation only, so Tests/AttachmentsSelfTest runs it without the app.
//
// How it stays safe: the diagram text goes to the bundled library as data (never as page markup), the library runs with its strict security
// level and without HTML labels, in a page that has no network (a content policy that allows nothing, a non-persistent store, every
// navigation refused). What it returns is only an SVG string. That string is checked here (`isSafeSVG`) and is shown as a picture in a view
// that runs no script at all, so even a library bug cannot run code or fetch anything.

enum MermaidLogic {
    /// The language a fence must carry to be drawn.
    static func isMermaid(_ language: String) -> Bool { language.trimmingCharacters(in: .whitespaces).lowercased() == "mermaid" }

    /// A diagram bigger than this is shown as source (the drawing would be slow and unreadable anyway).
    static let maxSource = 20_000
    static let maxSVG = 2_000_000

    static func canDraw(_ source: String) -> Bool {
        let t = source.trimmingCharacters(in: .whitespacesAndNewlines)
        return !t.isEmpty && t.utf8.count <= maxSource
    }

    /// The drawn diagram is accepted only when it is plain vector drawing: no script, no frames, no HTML inside, no event handlers, no
    /// reference to anything outside the picture. Conservative: a diagram that trips it is shown as source with a calm line.
    static func isSafeSVG(_ svg: String) -> Bool {
        guard svg.utf8.count <= maxSVG, svg.range(of: "<svg", options: .caseInsensitive) != nil else { return false }
        // The XML namespaces are the one place a web address is normal.
        let s = svg.lowercased()
            .replacingOccurrences(of: "http://www.w3.org/2000/svg", with: "")
            .replacingOccurrences(of: "http://www.w3.org/1999/xlink", with: "")
            .replacingOccurrences(of: "http://www.w3.org/1999/xhtml", with: "")
        let banned = ["<script", "javascript:", "vbscript:", "<foreignobject", "<iframe", "<object", "<embed", "<link", "<meta", "<base", "<audio", "<video",
                      "@import", "<!entity", "<!doctype", "data:text/html", "http:", "https:", "ftp:", "file:", "//"]
        if banned.contains(where: { s.contains($0) }) { return false }
        // `on...=` attributes (onclick, onload, ...), with any spacing.
        if s.range(of: #"[\s"'/]on[a-z]+\s*="#, options: .regularExpression) != nil { return false }
        // url(...) may only point inside the picture (#id).
        var rest = Substring(s)
        while let r = rest.range(of: "url(") {
            let tail = rest[r.upperBound...].drop { $0 == " " || $0 == "'" || $0 == "\"" }
            if !tail.hasPrefix("#") { return false }
            rest = tail
        }
        // href and src may only point inside the picture too.
        var h = Substring(s)
        while let r = h.range(of: #"(href|src)\s*=\s*["']?"#, options: .regularExpression) {
            let tail = h[r.upperBound...]
            if !tail.hasPrefix("#") { return false }
            h = tail
        }
        return true
    }

    /// One short line for the reader, from whatever the library said. Never the stack, never more than 120 characters.
    static func errorLine(_ raw: String) -> String {
        let first = raw.split(whereSeparator: \.isNewline).map { $0.trimmingCharacters(in: .whitespaces) }.first { !$0.isEmpty } ?? ""
        var cleaned = first
        if cleaned.hasPrefix("Error:") { cleaned = String(cleaned.dropFirst(6)).trimmingCharacters(in: .whitespaces) }
        if cleaned.isEmpty { return "Couldn't draw this diagram." }
        let line = cleaned.count > 120 ? String(cleaned.prefix(119)) + "…" : cleaned
        return "Couldn't draw this diagram: \(line)"
    }

    /// The page the library runs in. It holds no diagram text: that is passed to `belayRender` as an argument. The policy forbids every
    /// request, so nothing can load from anywhere even if the library tried.
    static let pageHTML = """
    <!doctype html><html><head><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'">
    </head><body><div id="stage"></div></body></html>
    """

    /// Run once after the library is in the page: sets it up and defines `belayRender(source, dark)`, which resolves to the SVG text.
    static let bootstrap = """
    window.belayRender = async function (source, dark) {
      mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', htmlLabels: false, theme: dark ? 'dark' : 'neutral',
        flowchart: { htmlLabels: false }, sequence: { htmlLabels: false }, class: { htmlLabels: false }, state: { htmlLabels: false } });
      const id = 'd' + Math.random().toString(36).slice(2);
      const out = await mermaid.render(id, source);
      return out.svg;
    };
    """
}
