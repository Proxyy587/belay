import SwiftUI
import AppKit
@preconcurrency import UserNotifications

// Base camp page "Library" (B-062): the reports your buddies saved and the reminders waiting for you. Belay's engine keeps both
// (reports in its own folder, reminders in its own file); this file shows them and asks. A report is read as plain text, never run;
// a reminder only notifies, it starts nothing.

struct ReportDTO: Decodable, Identifiable, Equatable {
    let name: String, format: String, bytes: Int, createdAt: String, by: String
    var id: String { name }
}
struct ReminderDTO: Decodable, Identifiable, Equatable {
    let id: String, text: String, next: String?, repeats: String?, by: String, createdAt: String, lastFiredAt: String?
    enum CodingKeys: String, CodingKey { case id, text, next, repeats = "repeat", by, createdAt, lastFiredAt }
}
struct ReportTextDTO: Equatable { let name: String; let text: String; let truncated: Bool }

enum LibraryTab: String { case reports, reminders, runs }

enum LibraryLogic {
    static func date(_ iso: String) -> Date? {
        let a = ISO8601DateFormatter(); a.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return a.date(from: iso) ?? ISO8601DateFormatter().date(from: iso)
    }

    static func when(_ iso: String?, now: Date = Date()) -> String {
        guard let iso, let d = date(iso) else { return "finished" }
        let f = DateFormatter(); f.locale = .current
        if Calendar.current.isDateInToday(d) { f.dateFormat = "'today at' h:mm a" }
        else if Calendar.current.isDateInTomorrow(d) { f.dateFormat = "'tomorrow at' h:mm a" }
        else { f.dateFormat = "EEE d MMM 'at' h:mm a" }
        return f.string(from: d)
    }
    static func size(_ bytes: Int) -> String { bytes < 1024 ? "\(bytes) B" : bytes < 1_048_576 ? "\(bytes / 1024) KB" : String(format: "%.1f MB", Double(bytes) / 1_048_576) }
    static func symbol(_ format: String) -> String {
        switch format { case "csv": "tablecells"; case "html": "globe"; case "json": "curlybraces"; case "md": "doc.richtext"; default: "doc.text" }
    }
    /// What a reminder's notification says.
    static func notificationText(_ r: ReminderDTO) -> (title: String, body: String) { ("Reminder", r.text) }
}

/// One macOS notification per reminder that fires. The permission is asked the first time one is due, never at launch, and Belay never
/// presses the prompt; if notifications are off the Dock icon bounces instead.
@MainActor
enum ReminderNotifier {
    static func fire(_ r: ReminderDTO) {
        let t = LibraryLogic.notificationText(r)
        guard Bundle.main.bundleIdentifier != nil else { NSApp.requestUserAttention(.informationalRequest); return }
        let center = UNUserNotificationCenter.current()
        center.requestAuthorization(options: [.alert, .sound]) { granted, _ in
            guard granted else { Task { @MainActor in NSApp.requestUserAttention(.informationalRequest) }; return }
            let c = UNMutableNotificationContent()
            c.title = t.title; c.body = t.body; c.sound = .default
            center.add(UNNotificationRequest(identifier: r.id + (r.lastFiredAt ?? ""), content: c, trigger: nil))
        }
    }
}

@MainActor
final class LibraryNav: ObservableObject {
    static let shared = LibraryNav()
    @Published var tab = LibraryTab.reports
    @Published var report: String?
    /// The run open in the Runs tab, and the one it is being compared with.
    @Published var run: String?
    @Published var compare: String?
}

// MARK: - Sidebar

struct LibrarySidebarList: View {
    @ObservedObject private var core = CoreLink.shared
    @ObservedObject private var nav = LibraryNav.shared

    var body: some View {
        VStack(alignment: .leading, spacing: 1) {
            row("doc.text", "Reports", count: core.reports.count, on: nav.tab == .reports) { nav.tab = .reports }
            row("bell", "Reminders", count: core.reminders.filter { $0.next != nil }.count, on: nav.tab == .reminders) { nav.tab = .reminders }
            row("waveform.path.ecg", "Runs", count: core.runs.count, on: nav.tab == .runs) { nav.tab = .runs }
        }
        .onAppear { core.libraryLoad(); core.runsLoad() }
    }

    private func row(_ symbol: String, _ title: String, count: Int, on: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 8) {
                Image(systemName: symbol).font(.system(size: 12)).foregroundStyle(Tok.ink2).frame(width: 16)
                Text(title).font(BC.text(13, on ? .medium : .regular)).foregroundStyle(on ? Tok.ink : Tok.ink2)
                Spacer(minLength: 0)
                if count > 0 { Text("\(count)").font(BC.text(11)).foregroundStyle(Tok.ink3) }
            }
            .padding(.horizontal, 10).frame(height: 30)
            .background(RoundedRectangle(cornerRadius: BC.rRow, style: .continuous).fill(on ? BC.selected : .clear))
            .contentShape(Rectangle())
        }.buttonStyle(.bcRow).accessibilityLabel("\(title), \(count)").accessibilityAddTraits(on ? .isSelected : [])
    }
}

// MARK: - Page

struct LibraryScreen: View {
    @ObservedObject private var core = CoreLink.shared
    @ObservedObject private var nav = LibraryNav.shared

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 8) {
                Image(systemName: nav.tab == .reports ? "doc.text" : nav.tab == .runs ? "waveform.path.ecg" : "bell").font(.system(size: 13)).foregroundStyle(Tok.ink2)
                Text(nav.tab == .reports ? "Reports" : nav.tab == .runs ? "Runs" : "Reminders").font(BC.text(13, .medium)).foregroundStyle(Tok.ink)
                Spacer(minLength: 0)
                BCIconButton(symbol: "arrow.clockwise", label: "Refresh", size: 28) { core.libraryLoad(); core.runsLoad() }
            }
            .padding(.horizontal, 16).frame(height: 44)
            if core.state != .ready {
                note("The engine isn't running", "Reports and reminders live in Belay's engine. Open Settings, Agents, to see why.")
            } else if nav.tab == .reports { ReportsPane() } else if nav.tab == .runs { RunsPane() } else { RemindersPane() }
        }
        .onAppear { core.libraryLoad() }
    }

    private func note(_ title: String, _ detail: String) -> some View {
        VStack(spacing: 6) {
            Text(title).font(BC.text(14, .medium)).foregroundStyle(Tok.ink)
            Text(detail).font(BC.text(12)).foregroundStyle(Tok.ink2).multilineTextAlignment(.center)
        }.frame(maxWidth: .infinity, maxHeight: .infinity).padding(32)
    }
}

@MainActor func libraryPill(_ title: String, symbol: String? = nil, action: @escaping () -> Void) -> some View { pill(title, symbol: symbol, action: action) }

@MainActor private func pill(_ title: String, symbol: String? = nil, action: @escaping () -> Void) -> some View {
    Button(action: action) {
        HStack(spacing: 6) {
            if let symbol { Image(systemName: symbol).font(.system(size: 11, weight: .medium)) }
            Text(title).font(BC.text(12, .medium))
        }
        .foregroundStyle(Tok.ink).padding(.horizontal, 12).frame(height: 28)
        .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field)).contentShape(Rectangle())
    }.buttonStyle(.bcPill)
}

// MARK: Reports

private struct ReportsPane: View {
    @ObservedObject private var core = CoreLink.shared
    @ObservedObject private var nav = LibraryNav.shared
    @State private var confirmDelete: String?
    @State private var asPage = true

    var body: some View {
        HStack(spacing: 0) {
            list.frame(width: 340)
            Rectangle().fill(BC.line).frame(width: 1)
            reader.frame(maxWidth: .infinity)
        }
    }

    private var list: some View {
        ScrollView(.vertical, showsIndicators: false) {
            LazyVStack(alignment: .leading, spacing: 1) {
                ForEach(core.reports) { r in row(r) }
                if core.reports.isEmpty {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("No reports yet.").font(BC.text(13)).foregroundStyle(Tok.ink2)
                        Text("Ask a Crew buddy to research something and save it as a report. It lands here.").font(BC.text(12)).foregroundStyle(Tok.ink3)
                    }.padding(14)
                }
            }.padding(.horizontal, 6).padding(.vertical, 8)
        }
    }

    private func row(_ r: ReportDTO) -> some View {
        let on = nav.report == r.name
        return Button { nav.report = r.name; core.reportOpen(r.name) } label: {
            HStack(spacing: 8) {
                Image(systemName: LibraryLogic.symbol(r.format)).font(.system(size: 13)).foregroundStyle(Tok.ink2).frame(width: 18)
                VStack(alignment: .leading, spacing: 2) {
                    Text(r.name).font(BC.text(13, .medium)).foregroundStyle(Tok.ink).lineLimit(1).truncationMode(.middle)
                    Text("\(LibraryLogic.size(r.bytes)) · \(IssueLogic.ago(r.createdAt.replacingOccurrences(of: #"\.\d+Z$"#, with: "Z", options: .regularExpression)))")
                        .font(BC.text(11)).foregroundStyle(Tok.ink3)
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 8).padding(.vertical, 7)
            .background(RoundedRectangle(cornerRadius: BC.rRow, style: .continuous).fill(on ? BC.selected : .clear))
            .contentShape(Rectangle())
        }.buttonStyle(.bcRow).accessibilityLabel("\(r.name), \(LibraryLogic.size(r.bytes))").accessibilityAddTraits(on ? .isSelected : [])
    }

    @ViewBuilder private var reader: some View {
        if let t = core.reportText, t.name == nav.report {
            VStack(spacing: 0) {
                HStack(spacing: 8) {
                    Text(t.name).font(BC.text(13, .medium)).foregroundStyle(Tok.ink).lineLimit(1).truncationMode(.middle)
                    Spacer(minLength: 0)
                    pill("Show in Finder", symbol: "folder") { core.reportReveal(t.name) }
                    pill("Save as PDF", symbol: "arrow.down.doc") { ReportPDF.save(name: t.name, text: t.text) }
                    pill("Copy", symbol: "doc.on.doc") { NSPasteboard.general.clearContents(); NSPasteboard.general.setString(t.text, forType: .string) }
                    if confirmDelete == t.name {
                        pill("Delete for good", symbol: "trash") { core.reportDelete(t.name); confirmDelete = nil; nav.report = nil }
                    } else {
                        pill("Delete", symbol: "trash") { confirmDelete = t.name }
                    }
                }.padding(.horizontal, 16).padding(.vertical, 10)
                if t.name.hasSuffix(".html") {
                    HStack { BCSegmented(items: [(true, "Page"), (false, "Source")], selection: $asPage); Spacer(minLength: 0) }.padding(.horizontal, 16).padding(.bottom, 8)
                }
                if t.name.hasSuffix(".html") && asPage {
                    // A preview, not a browser: scripts off, nothing stored, links do nothing (HTMLPreview.swift).
                    HTMLPreview(html: t.text).frame(maxWidth: .infinity, maxHeight: .infinity).background(Color.white)
                    Text("Preview only: scripts and links are switched off. Use Show in Finder to open the file yourself.").font(BC.text(11)).foregroundStyle(Tok.ink3).padding(8)
                } else {
                ScrollView(.vertical) {
                    // Plain text otherwise: a report written by an agent is never run.
                    Text(t.text).font(t.name.hasSuffix(".csv") || t.name.hasSuffix(".json") ? BC.mono(12) : BC.text(13)).foregroundStyle(Tok.ink)
                        .textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading).padding(16)
                    if t.truncated { Text("Only the first part is shown. Open the file to read all of it.").font(BC.text(11)).foregroundStyle(Tok.ink3).padding(.horizontal, 16).padding(.bottom, 16) }
                }
                }
            }
        } else {
            Text(core.reports.isEmpty ? "" : "Choose a report to read it.").font(BC.text(13)).foregroundStyle(Tok.ink3).frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }
}

// MARK: Reminders

private struct RemindersPane: View {
    @ObservedObject private var core = CoreLink.shared
    @State private var text = ""
    @State private var when = ""

    var body: some View {
        ScrollView(.vertical, showsIndicators: false) {
            VStack(alignment: .leading, spacing: 18) {
                add
                if let n = core.libraryNotice { Text(n).font(BC.text(12)).foregroundStyle(Tok.warning) }
                let waiting = core.reminders.filter { $0.next != nil }
                let done = core.reminders.filter { $0.next == nil }
                if waiting.isEmpty { Text("Nothing is waiting. Add one above, or ask a Crew buddy to remind you.").font(BC.text(13)).foregroundStyle(Tok.ink2) }
                VStack(alignment: .leading, spacing: 1) { ForEach(waiting) { r in row(r) } }
                if !done.isEmpty {
                    Text("Already fired").font(BC.text(12, .medium)).foregroundStyle(Tok.ink3)
                    VStack(alignment: .leading, spacing: 1) { ForEach(done) { r in row(r) } }
                }
            }
            .padding(16).frame(maxWidth: 640, alignment: .leading)
        }.frame(maxWidth: .infinity, alignment: .leading)
    }

    private var add: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("New reminder").font(BC.text(12, .medium)).foregroundStyle(Tok.ink2)
            HStack(spacing: 8) {
                TextField("What should I remind you about?", text: $text).textFieldStyle(.plain).bcTextCursor().font(BC.text(13)).foregroundStyle(Tok.ink)
                    .padding(.horizontal, 10).frame(height: 32).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field))
                    .accessibilityLabel("Reminder text").onSubmit(submit)
                TextField("in 20 minutes, tomorrow at 9, weekdays at 8:30", text: $when).textFieldStyle(.plain).bcTextCursor().font(BC.text(13)).foregroundStyle(Tok.ink)
                    .padding(.horizontal, 10).frame(height: 32).frame(width: 300).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field))
                    .accessibilityLabel("When").onSubmit(submit)
                pill("Add") { submit() }
            }
        }
    }

    private func submit() {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines), w = when.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.isEmpty, !w.isEmpty else { return }
        core.reminderAdd(t, when: w)
        text = ""; when = ""
    }

    private func row(_ r: ReminderDTO) -> some View {
        HStack(spacing: 10) {
            Image(systemName: r.next == nil ? "checkmark.circle" : "bell").font(.system(size: 13)).foregroundStyle(r.next == nil ? Tok.ink3 : Tok.ink2).frame(width: 18)
            VStack(alignment: .leading, spacing: 2) {
                Text(r.text).font(BC.text(13, .medium)).foregroundStyle(r.next == nil ? Tok.ink3 : Tok.ink).lineLimit(2)
                Text([LibraryLogic.when(r.next), r.repeats].compactMap { $0 }.joined(separator: " · ")).font(BC.text(11)).foregroundStyle(Tok.ink3)
            }
            Spacer(minLength: 0)
            if r.next != nil { pill("Snooze 10 min") { core.reminderSnooze(r.id, minutes: 10) } }
            BCIconButton(symbol: "trash", label: "Delete reminder", size: 28) { core.reminderDelete(r.id) }
        }
        .padding(.horizontal, 10).padding(.vertical, 8)
        .background(RoundedRectangle(cornerRadius: BC.rRow, style: .continuous).fill(BC.card))
        .padding(.bottom, 4)
    }
}
