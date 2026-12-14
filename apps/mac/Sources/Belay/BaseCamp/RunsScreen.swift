import SwiftUI
import AppKit

// Run inspector (N-25), the Runs tab of the Library: every agent turn as a timeline you can read. What you asked, each step with when
// it began and how long it took, how it ended, the cost line the agent itself reported (never estimated). You can copy a run, run its
// prompt again (changed or not) and compare two runs. It reads what the core recorded; it starts nothing except a run you ask for.
// Not built: rewinding a chat to an earlier state (the agents' own CLIs do not offer it).

struct RunsPane: View {
    @ObservedObject private var core = CoreLink.shared
    @ObservedObject private var nav = LibraryNav.shared
    @ObservedObject private var store = WorkspaceStore.shared
    @State private var query = ""
    @State private var onlyProblems = false
    @State private var confirmClear = false
    @State private var pending: (thread: String, base: String)?
    @State private var notice: String?
    private let tick = Timer.publish(every: 2, on: .main, in: .common).autoconnect()

    private var shown: [RunDTO] { RunsLogic.filter(core.runs, query: query, onlyProblems: onlyProblems) }
    private var selected: RunDTO? { core.runs.first { $0.id == nav.run } }
    private var other: RunDTO? { core.runs.first { $0.id == nav.compare } }

    var body: some View {
        HStack(spacing: 0) {
            list.frame(width: 340)
            Rectangle().fill(BC.line).frame(width: 1)
            Group {
                if let a = selected, let b = other, a.id != b.id {
                    RunCompare(a: a, b: b, name: name) { nav.compare = nil }
                } else if let r = selected {
                    RunDetail(run: r, name: name(r.thread), notice: notice,
                              rerun: { text in rerun(r, text) },
                              compareWith: { id in nav.compare = id },
                              others: core.runs.filter { $0.id != r.id }.prefix(30).map { $0 },
                              delete: { core.runDelete(r.id); nav.run = nil; nav.compare = nil })
                        .id(r.id)
                } else {
                    VStack(spacing: 6) {
                        Text(core.runs.isEmpty ? "No runs yet." : "Choose a run to see its steps.").font(BC.text(13)).foregroundStyle(Tok.ink2)
                        if core.runs.isEmpty { Text("Send a Crew buddy a message. Each answer it works on is recorded here, step by step.").font(BC.text(12)).foregroundStyle(Tok.ink3).multilineTextAlignment(.center) }
                    }.frame(maxWidth: .infinity, maxHeight: .infinity).padding(32)
                }
            }.frame(maxWidth: .infinity)
        }
        .onAppear { core.runsLoad() }
        .onReceive(tick) { _ in if core.runs.contains(where: { $0.outcome == "running" }) { core.runsLoad() } }
        .onChange(of: core.runs) { _, runs in
            // `--runs-open` / `--runs-compare`: open the newest run (or the two newest side by side) for screenshots.
            if nav.run == nil, CommandLine.arguments.contains("--runs-open") || CommandLine.arguments.contains("--runs-compare"), runs.count >= 2 {
                nav.run = runs[2 < runs.count ? 2 : 0].id
                if CommandLine.arguments.contains("--runs-compare") { nav.compare = runs[1].id }
            }
            guard let p = pending, let base = runs.first(where: { $0.id == p.base }),
                  let n = runs.first(where: { $0.thread == p.thread && $0.id != p.base && $0.startedAt > base.startedAt }) else { return }
            pending = nil; notice = nil; nav.run = base.id; nav.compare = n.id
        }
    }

    private func name(_ thread: String) -> String { store.workspace(thread)?.title ?? "A chat" }

    private func rerun(_ r: RunDTO, _ text: String) {
        guard let engine = r.engine else { return }
        notice = "Started. The new run opens beside this one when it appears."
        pending = (r.thread, r.id)
        core.agentSend(workspace: r.thread, engine: engine, text: text, model: r.model, mode: nil)
        let base = r.id
        Task { @MainActor in
            try? await Task.sleep(nanoseconds: 5_000_000_000)
            if pending?.base == base { pending = nil; notice = "Nothing started. The Crew buddy may still be working on something: stop it or wait, then try again." }
        }
    }

    // MARK: list

    private var list: some View {
        VStack(spacing: 0) {
            HStack(spacing: 6) {
                Image(systemName: "magnifyingglass").font(.system(size: 11)).foregroundStyle(Tok.ink3)
                TextField("Search runs and steps", text: $query).textFieldStyle(.plain).bcTextCursor().font(BC.text(12)).foregroundStyle(Tok.ink).accessibilityLabel("Search runs")
            }
            .padding(.horizontal, 10).frame(height: 30).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field))
            .padding(.horizontal, 10).padding(.top, 8)
            HStack(spacing: 8) {
                BCSegmented(items: [(false, "All"), (true, "Problems")], selection: $onlyProblems)
                Spacer(minLength: 0)
                if confirmClear { libraryPill("Clear for good", symbol: "trash") { core.runsClear(); nav.run = nil; nav.compare = nil; confirmClear = false } }
                else if !core.runs.isEmpty { BCIconButton(symbol: "trash", label: "Clear all runs", size: 26) { confirmClear = true } }
            }.padding(.horizontal, 10).padding(.vertical, 8)
            if let d = RunsLogic.digest(core.runs) {
                Text(RunsLogic.digestLine(d)).font(BC.text(11)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 12).padding(.bottom, 6)
            }
            ScrollView(.vertical, showsIndicators: false) {
                LazyVStack(alignment: .leading, spacing: 1) {
                    ForEach(shown) { r in row(r) }
                    if !core.runs.isEmpty && shown.isEmpty { Text("Nothing matches.").font(BC.text(12)).foregroundStyle(Tok.ink3).padding(14) }
                }.padding(.horizontal, 6).padding(.bottom, 8)
            }
        }
    }

    private func row(_ r: RunDTO) -> some View {
        let on = nav.run == r.id
        return Button { nav.run = r.id; nav.compare = nil; notice = nil } label: {
            HStack(alignment: .top, spacing: 8) {
                RunDotMark(run: r).padding(.top, 4)
                VStack(alignment: .leading, spacing: 2) {
                    Text(r.prompt).font(BC.text(13, .medium)).foregroundStyle(Tok.ink).lineLimit(2).multilineTextAlignment(.leading)
                    Text("\(RunsLogic.summary(r)) · \(IssueLogic.ago(r.startedAt.replacingOccurrences(of: #"\.\d+Z$"#, with: "Z", options: .regularExpression)))")
                        .font(BC.text(11)).foregroundStyle(Tok.ink3).lineLimit(1)
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 8).padding(.vertical, 7)
            .background(RoundedRectangle(cornerRadius: BC.rRow, style: .continuous).fill(on ? BC.selected : .clear))
            .contentShape(Rectangle())
        }.buttonStyle(.bcRow).accessibilityLabel("\(r.prompt), \(RunsLogic.outcomeText(r)), \(RunsLogic.summary(r))").accessibilityAddTraits(on ? .isSelected : [])
    }
}

/// A small status mark: a spinner while it works, green when it finished, red when it failed, amber when it was stopped.
struct RunDotMark: View {
    let run: RunDTO
    var body: some View {
        if run.outcome == "running" {
            ProgressView().controlSize(.mini).frame(width: 8, height: 8)
        } else {
            Circle().fill(run.outcome == "error" || RunsLogic.failedCount(run) > 0 ? Tok.danger : run.outcome == "cancelled" ? Tok.warning : BC.add).frame(width: 8, height: 8)
        }
    }
}

// MARK: one run

struct RunDetail: View {
    let run: RunDTO
    let name: String
    let notice: String?
    let rerun: (String) -> Void
    let compareWith: (String) -> Void
    let others: [RunDTO]
    let delete: () -> Void
    @State private var editing = false
    @State private var draft = ""
    @State private var open: Set<String> = []
    @State private var confirmDelete = false

    var body: some View {
        ScrollView(.vertical) {
            VStack(alignment: .leading, spacing: 16) {
                header
                if editing { editor }
                if let n = notice { Text(n).font(BC.text(12)).foregroundStyle(Tok.ink2) }
                stats
                timeline
                if let m = run.message, !m.isEmpty { Text(m).font(BC.text(12)).foregroundStyle(run.outcome == "error" ? Tok.danger : Tok.ink2) }
            }
            .padding(16).frame(maxWidth: 760, alignment: .leading).frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(run.prompt).font(BC.text(15, .medium)).foregroundStyle(Tok.ink).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
            HStack(spacing: 8) {
                Text([RunsLogic.outcomeText(run), name, run.model, run.route.map { "picked by routing: \($0)" }].compactMap { $0 }.joined(separator: " · ")).font(BC.text(12)).foregroundStyle(Tok.ink3)
                Spacer(minLength: 0)
            }
            ScrollView(.horizontal, showsIndicators: false) { HStack(spacing: 8) {
                if run.engine != nil && run.outcome != "running" {
                    libraryPill("Run again", symbol: "arrow.clockwise") { rerun(run.prompt) }
                    libraryPill("Change and run again", symbol: "pencil") { draft = run.prompt; editing.toggle() }
                }
                if !others.isEmpty {
                    Menu {
                        ForEach(others) { o in Button("\(String(o.prompt.prefix(48))) · \(RunsLogic.summary(o))") { compareWith(o.id) } }
                    } label: {
                        HStack(spacing: 6) { Image(systemName: "rectangle.split.2x1").font(.system(size: 11, weight: .medium)); Text("Compare with…").font(BC.text(12, .medium)) }
                            .foregroundStyle(Tok.ink).padding(.horizontal, 12).frame(height: 28).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field))
                    }.menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize()
                }
                libraryPill("Copy", symbol: "doc.on.doc") { NSPasteboard.general.clearContents(); NSPasteboard.general.setString(RunsLogic.exportText(run), forType: .string) }
                if confirmDelete { libraryPill("Delete for good", symbol: "trash") { delete() } } else { libraryPill("Delete", symbol: "trash") { confirmDelete = true } }
            } }
        }
    }

    private var editor: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Change the words, then run it again in the same chat. It becomes a new turn there, and the two runs open side by side.").font(BC.text(12)).foregroundStyle(Tok.ink3)
            TextEditor(text: $draft).font(BC.text(13)).foregroundStyle(Tok.ink).scrollContentBackground(.hidden).frame(minHeight: 80, maxHeight: 160)
                .padding(8).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field)).accessibilityLabel("Prompt to run again")
            HStack(spacing: 8) {
                libraryPill("Run it", symbol: "play.fill") { let t = draft.trimmingCharacters(in: .whitespacesAndNewlines); if !t.isEmpty { editing = false; rerun(t) } }
                libraryPill("Cancel") { editing = false }
            }
        }
    }

    private var stats: some View {
        let t = RunsLogic.totalMs(run)
        let slow = RunsLogic.slowest(run)
        return VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 22) {
                stat("Time", t.map(RunsLogic.duration) ?? "-")
                stat("Steps", "\(run.steps.count)")
                stat("Failed", "\(RunsLogic.failedCount(run))")
                stat("Cost", run.cost ?? "not reported")
            }
            if let s = slow, run.steps.count > 1 { Text("Slowest: \(s.label) took \(RunsLogic.duration(s.ms ?? 0)).").font(BC.text(12)).foregroundStyle(Tok.ink2) }
            let mix = RunsLogic.toolMix(run)
            if mix.count > 1 { Text(mix.prefix(6).map { "\($0.name) \($0.count)" }.joined(separator: " · ")).font(BC.text(11)).foregroundStyle(Tok.ink3) }
        }
    }

    private func stat(_ label: String, _ value: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label).font(BC.text(11)).foregroundStyle(Tok.ink3)
            Text(value).font(BC.text(14, .medium)).foregroundStyle(Tok.ink).lineLimit(1)
        }
    }

    private var timeline: some View {
        let bars = RunsLogic.bars(run)
        return VStack(alignment: .leading, spacing: 2) {
            Text("Steps").font(BC.text(12, .medium)).foregroundStyle(Tok.ink2).padding(.bottom, 4)
            if bars.isEmpty { Text(run.outcome == "running" ? "Nothing yet." : "It answered without using any tools.").font(BC.text(12)).foregroundStyle(Tok.ink3) }
            ForEach(bars, id: \.step.id) { b in stepRow(b) }
        }
    }

    private func stepRow(_ b: RunBar) -> some View {
        let s = b.step
        let on = open.contains(s.id)
        let tint: Color = s.status == "failed" ? Tok.danger : s.status == "running" ? Tok.warning : BC.add
        return VStack(alignment: .leading, spacing: 6) {
            Button { if on { open.remove(s.id) } else if s.detail != nil { open.insert(s.id) } } label: {
                VStack(alignment: .leading, spacing: 5) {
                    HStack(spacing: 8) {
                        Image(systemName: s.status == "failed" ? "xmark.circle.fill" : s.status == "running" ? "circle.dotted" : "checkmark.circle.fill").font(.system(size: 12)).foregroundStyle(tint)
                        Text(s.label).font(BC.text(13)).foregroundStyle(Tok.ink).lineLimit(1).truncationMode(.middle)
                        Spacer(minLength: 8)
                        Text(s.ms.map(RunsLogic.duration) ?? "…").font(BC.mono(11)).foregroundStyle(Tok.ink3)
                        if s.detail != nil { Image(systemName: on ? "chevron.up" : "chevron.down").font(.system(size: 9)).foregroundStyle(Tok.ink3) }
                    }
                    GeometryReader { g in
                        ZStack(alignment: .leading) {
                            Capsule().fill(BC.field)
                            Capsule().fill(tint.opacity(0.75)).frame(width: max(3, g.size.width * b.width)).offset(x: g.size.width * b.start)
                        }
                    }.frame(height: 4)
                }.contentShape(Rectangle())
            }.buttonStyle(.bcRow).accessibilityLabel("\(s.label), \(s.status), \(s.ms.map(RunsLogic.duration) ?? "still going")")
            if on, let d = s.detail {
                Text(d).font(BC.mono(11)).foregroundStyle(Tok.ink2).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading)
                    .padding(10).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.card))
            }
        }
        .padding(.horizontal, 10).padding(.vertical, 8)
        .background(RoundedRectangle(cornerRadius: BC.rRow, style: .continuous).fill(on ? BC.card : .clear))
    }
}

// MARK: two runs

private struct RunCompare: View {
    let a: RunDTO
    let b: RunDTO
    let name: (String) -> String
    let close: () -> Void

    var body: some View {
        ScrollView(.vertical) {
            VStack(alignment: .leading, spacing: 16) {
                HStack {
                    Text("Compare runs").font(BC.text(15, .medium)).foregroundStyle(Tok.ink)
                    Spacer(minLength: 0)
                    libraryPill("Close", symbol: "xmark") { close() }
                }
                Text(RunsLogic.verdict(a, b)).font(BC.text(13)).foregroundStyle(Tok.ink2)
                HStack(alignment: .top, spacing: 12) { head("First", a); head("Second", b) }
                VStack(spacing: 1) {
                    ForEach(RunsLogic.compare(a, b), id: \.label) { r in
                        HStack(alignment: .top, spacing: 12) {
                            Text(r.label).font(BC.text(12)).foregroundStyle(Tok.ink3).frame(width: 96, alignment: .leading)
                            cell(r.a, good: r.better == -1)
                            cell(r.b, good: r.better == 1)
                        }.padding(.horizontal, 10).padding(.vertical, 7)
                    }
                }.background(RoundedRectangle(cornerRadius: BC.rRow, style: .continuous).fill(BC.card))
                HStack(alignment: .top, spacing: 12) { steps(a); steps(b) }
            }
            .padding(16).frame(maxWidth: 900, alignment: .leading).frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private func head(_ title: String, _ r: RunDTO) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(title).font(BC.text(11)).foregroundStyle(Tok.ink3)
            Text(r.prompt).font(BC.text(13, .medium)).foregroundStyle(Tok.ink).lineLimit(3)
            Text([RunsLogic.outcomeText(r), r.model].compactMap { $0 }.joined(separator: " · ")).font(BC.text(11)).foregroundStyle(Tok.ink3)
        }.frame(maxWidth: .infinity, alignment: .leading)
    }

    private func cell(_ text: String, good: Bool) -> some View {
        Text(text).font(BC.text(12, good ? .medium : .regular)).foregroundStyle(good ? BC.add : Tok.ink).frame(maxWidth: .infinity, alignment: .leading).fixedSize(horizontal: false, vertical: true)
    }

    private func steps(_ r: RunDTO) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            ForEach(Array(RunsLogic.bars(r).enumerated()), id: \.offset) { _, bar in
                HStack(spacing: 6) {
                    Circle().fill(bar.step.status == "failed" ? Tok.danger : BC.add).frame(width: 6, height: 6)
                    Text(bar.step.label).font(BC.text(12)).foregroundStyle(Tok.ink2).lineLimit(1).truncationMode(.middle)
                    Spacer(minLength: 4)
                    Text(bar.step.ms.map(RunsLogic.duration) ?? "…").font(BC.mono(10)).foregroundStyle(Tok.ink3)
                }
            }
            if r.steps.isEmpty { Text("No steps.").font(BC.text(12)).foregroundStyle(Tok.ink3) }
        }.frame(maxWidth: .infinity, alignment: .leading)
    }
}


// MARK: in a workspace's side panel

/// The runs of one chat, in the workspace side panel: a short list, and a run opens in place with its steps. The Library's Runs tab has
/// everything across chats, with search and compare.
struct ThreadRunsPane: View {
    let thread: String
    @ObservedObject private var core = CoreLink.shared
    @State private var selected: String?
    @State private var notice: String?
    private let tick = Timer.publish(every: 2, on: .main, in: .common).autoconnect()

    private var runs: [RunDTO] { core.runs.filter { $0.thread == thread } }

    var body: some View {
        Group {
            if let r = runs.first(where: { $0.id == selected }) {
                VStack(alignment: .leading, spacing: 0) {
                    Button { selected = nil } label: {
                        HStack(spacing: 4) { Image(systemName: "chevron.left").font(.system(size: 10, weight: .medium)); Text("All runs").font(BC.text(12)) }
                            .foregroundStyle(Tok.ink2).padding(.horizontal, 16).padding(.vertical, 8)
                    }.buttonStyle(.plain).bcPointer()
                    RunDetail(run: r, name: "this chat", notice: notice,
                              rerun: { text in
                                  guard let e = r.engine else { return }
                                  notice = "Started in this chat."
                                  core.agentSend(workspace: thread, engine: e, text: text, model: r.model, mode: nil)
                              },
                              compareWith: { _ in }, others: [], delete: { core.runDelete(r.id); selected = nil })
                        .id(r.id)
                }
            } else if runs.isEmpty {
                VStack(spacing: 6) {
                    Text("No runs yet.").font(BC.text(13)).foregroundStyle(Tok.ink2)
                    Text("Each answer this Crew buddy works on is recorded here, step by step.").font(BC.text(12)).foregroundStyle(Tok.ink3).multilineTextAlignment(.center)
                }.frame(maxWidth: .infinity, maxHeight: .infinity).padding(24)
            } else {
                ScrollView(.vertical, showsIndicators: false) {
                    LazyVStack(alignment: .leading, spacing: 1) {
                        ForEach(runs) { r in
                            Button { selected = r.id; notice = nil } label: {
                                HStack(alignment: .top, spacing: 8) {
                                    RunDotMark(run: r).padding(.top, 4)
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(r.prompt).font(BC.text(13, .medium)).foregroundStyle(Tok.ink).lineLimit(2).multilineTextAlignment(.leading)
                                        Text(RunsLogic.summary(r)).font(BC.text(11)).foregroundStyle(Tok.ink3).lineLimit(1)
                                    }
                                    Spacer(minLength: 0)
                                }.padding(.horizontal, 10).padding(.vertical, 7).contentShape(Rectangle())
                            }.buttonStyle(.bcRow).accessibilityLabel("\(r.prompt), \(RunsLogic.outcomeText(r)), \(RunsLogic.summary(r))")
                        }
                    }.padding(.horizontal, 6).padding(.vertical, 8)
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .onAppear { core.runsLoad() }
        .onReceive(tick) { _ in if runs.contains(where: { $0.outcome == "running" }) { core.runsLoad() } }
    }
}
