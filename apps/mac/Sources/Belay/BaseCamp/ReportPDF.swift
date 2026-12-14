import SwiftUI
import WebKit
import PDFKit
import AppKit

// A saved report as a PDF, made on this Mac: the report's own text becomes a plain page (HTML is used as it is, CSV becomes a table, anything
// else is wrapped text), a web view with scripts off lays it out, and the system turns it into a PDF you save where you choose. Nothing leaves
// the Mac and nothing the agent wrote is run: JavaScript is switched off for the page.

enum ReportPDFLogic {
    static func escape(_ s: String) -> String {
        s.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;").replacingOccurrences(of: ">", with: "&gt;")
    }

    /// One CSV record split into fields; quotes may hold commas, doubled quotes are a quote.
    static func csvRow(_ line: String) -> [String] {
        var out: [String] = [], cur = ""
        var quoted = false
        var it = line.makeIterator()
        var pending: Character? = nil
        while let ch = pending ?? it.next() {
            pending = nil
            if quoted {
                if ch == "\"" { if let n = it.next() { if n == "\"" { cur.append("\"") } else { quoted = false; pending = n } } else { quoted = false } }
                else { cur.append(ch) }
            } else if ch == "\"" { quoted = true }
            else if ch == "," { out.append(cur); cur = "" }
            else { cur.append(ch) }
        }
        out.append(cur)
        return out
    }

    /// Nothing the report names is fetched: no images from the web, no styles from elsewhere.
    static let csp = "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; img-src data:; style-src 'unsafe-inline'\">"

    static let style = """
    <style>
    body{font:13px -apple-system,Helvetica,Arial,sans-serif;color:#111;margin:0;line-height:1.5}
    h1{font-size:20px;margin:0 0 14px} table{border-collapse:collapse;width:100%} th,td{border-bottom:1px solid #ddd;padding:6px 8px;text-align:left;vertical-align:top}
    th{background:#f3f3f3} pre{white-space:pre-wrap;word-wrap:break-word;font:12px ui-monospace,Menlo,monospace}
    </style>
    """

    /// The page to print for a report's file name and text.
    static func html(name: String, text: String) -> String {
        if name.hasSuffix(".html") { return csp + text }
        let title = escape(name.replacingOccurrences(of: #"\.[a-z]+$"#, with: "", options: .regularExpression))
        if name.hasSuffix(".csv") {
            let lines = text.split(whereSeparator: \.isNewline).map(String.init).filter { !$0.isEmpty }
            guard let head = lines.first else { return "<html><body></body></html>" }
            let th = csvRow(head).map { "<th>\(escape($0))</th>" }.joined()
            let rows = lines.dropFirst().map { "<tr>" + csvRow($0).map { "<td>\(escape($0))</td>" }.joined() + "</tr>" }.joined()
            return "<html><head><meta charset=\"utf-8\">\(csp)\(style)</head><body><h1>\(title)</h1><table><tr>\(th)</tr>\(rows)</table></body></html>"
        }
        return "<html><head><meta charset=\"utf-8\">\(csp)\(style)</head><body><h1>\(title)</h1><pre>\(escape(text))</pre></body></html>"
    }
}

@MainActor final class ReportPDF: NSObject, WKNavigationDelegate {
    private static var live: [ReportPDF] = []
    private let web: WKWebView
    private let name: String

    private init(name: String, html: String) {
        let cfg = WKWebViewConfiguration()
        cfg.websiteDataStore = .nonPersistent()
        cfg.defaultWebpagePreferences.allowsContentJavaScript = false
        web = WKWebView(frame: NSRect(x: 0, y: 0, width: 612, height: 792), configuration: cfg)
        self.name = name
        super.init()
        web.navigationDelegate = self
        web.loadHTMLString(html, baseURL: nil)
    }

    /// Lays the report out and asks where to save the PDF.
    static func save(name: String, text: String) {
        let job = ReportPDF(name: name, html: ReportPDFLogic.html(name: name, text: text))
        live.append(job)
    }

    nonisolated func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        MainActor.assumeIsolated {
            // Lay the document out on pages: ask how tall it is, then cut it into Letter-sized slices and join them.
            webView.evaluateJavaScript("Math.max(document.documentElement.scrollHeight, document.body.scrollHeight)") { [self] value, _ in
                MainActor.assumeIsolated {
                    let total = (value as? Double) ?? 792
                    renderPages(webView, total: total, y: 0, pdf: PDFDocument())
                }
            }
        }
    }

    nonisolated func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { MainActor.assumeIsolated { finish() } }
    nonisolated func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { MainActor.assumeIsolated { finish() } }

    private func finish() { Self.live.removeAll { $0 === self } }

    private func renderPages(_ web: WKWebView, total: Double, y: Double, pdf: PDFDocument) {
        guard y < total, pdf.pageCount < 200 else { return save(pdf) }
        let cfg = WKPDFConfiguration()
        cfg.rect = CGRect(x: 0, y: y, width: 612, height: 792)
        web.createPDF(configuration: cfg) { [self] result in
            MainActor.assumeIsolated {
                guard case .success(let data) = result, let part = PDFDocument(data: data), let page = part.page(at: 0) else { return pdf.pageCount > 0 ? save(pdf) : finish() }
                pdf.insert(page, at: pdf.pageCount)
                renderPages(web, total: total, y: y + 792, pdf: pdf)
            }
        }
    }

    private func save(_ pdf: PDFDocument) {
        defer { finish() }
        guard pdf.pageCount > 0 else { return }
        let panel = NSSavePanel()
        panel.allowedContentTypes = [.pdf]
        panel.nameFieldStringValue = name.replacingOccurrences(of: #"\.[a-z]+$"#, with: "", options: .regularExpression) + ".pdf"
        if panel.runModal() == .OK, let url = panel.url { pdf.write(to: url) }
    }
}

/// A saved report in a chat: its kind, its name, and a click to show it in Finder.
struct ReportFileCard: View {
    let name: String
    @State private var hover = false
    private var ext: String { name.split(separator: ".").last.map(String.init)?.uppercased() ?? "" }

    var body: some View {
        Button { CoreLink.shared.reportReveal(name) } label: {
            HStack(spacing: 12) {
                Image(systemName: LibraryLogic.symbol(String(ext.lowercased()))).font(.system(size: 18)).foregroundStyle(Tok.ink2)
                    .frame(width: 40, height: 40).background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(BC.field))
                VStack(alignment: .leading, spacing: 1) {
                    Text(name).font(BC.text(14, .medium)).foregroundStyle(Tok.ink).lineLimit(1).truncationMode(.middle)
                    Text(ext + " · saved to your Reports").font(BC.text(12)).foregroundStyle(Tok.ink2)
                }
                Spacer(minLength: 8)
                Image(systemName: "folder").font(.system(size: 13)).foregroundStyle(Tok.ink3)
            }
            .padding(10).frame(maxWidth: 380, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(hover ? BC.selected : BC.hover))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain).bcPointer().onHover { h in withAnimation(Tok.hover) { hover = h } }
        .accessibilityLabel("Saved file \(name). Show in Finder.")
    }
}
