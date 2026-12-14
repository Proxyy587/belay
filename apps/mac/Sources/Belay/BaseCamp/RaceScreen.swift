import SwiftUI

// A race (B-022): one prompt, several contenders, side by side. Columns shows each contender live; Compare lists the files they touched
// with real diffs against the shared base, side by side. Pick winner keeps one (and can take files from the others into it).
// belayd decides who wins, what is archived and what is kept; this page only shows it and asks.

enum RaceTab: Hashable { case columns, compare }

@MainActor private func raceName(_ engine: String, _ model: String?, core: CoreLink) -> String {
    let n = core.engines.first { $0.id == engine }?.status.name ?? core.customAgents.first { $0.id == engine }?.name
    return RaceLogic.name(engine: engine, engineName: n, model: model)
}

@MainActor private func stateColor(_ s: String) -> Color {
    switch s {
    case "working": Tok.live
    case "needs-you": Tok.warning
    case "failed": BC.remove
    case "done": BC.add
    default: Tok.ink3
    }
}

struct RaceScreen: View {
    let id: String
    /// Opens a contender's own chat, where its approvals are answered as for any workspace.
    var openChat: (String) -> Void
    @ObservedObject private var core = CoreLink.shared
    @State private var tab = RaceTab.columns
    @State private var winner: String?
    @State private var taking = RaceLogic.Taking()

    private var race: RaceDTO? { core.race(id) }

    var body: some View {
        if let r = race {
            VStack(spacing: 0) {
                header(r)
                switch tab {
                case .columns: columns(r)
                case .compare: RaceCompareView(race: r, winner: winner, taking: $taking)
                }
                if let w = winner, r.status != "picked" { pickBar(r, w) }
                else if r.status == "picked" { pickedBar(r) }
            }
            .onChange(of: winner) { _, w in if let w { taking.drop(winner: w) } }
        } else {
            Text("This race is gone").font(BC.text(13)).foregroundStyle(Tok.ink3).frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    // MARK: header

    private func header(_ r: RaceDTO) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 10) {
                Image(systemName: "flag.2.crossed").font(.system(size: 13)).foregroundStyle(Tok.ink2)
                Text(r.title).font(BC.text(13, .medium)).foregroundStyle(Tok.ink).lineLimit(1)
                Text(r.status == "picked" ? "Picked" : RaceLogic.summary(r)).font(BC.text(12)).foregroundStyle(r.status == "running" ? Tok.live : Tok.ink3).lineLimit(1)
                Spacer(minLength: 8)
                BCSegmented(items: [(RaceTab.columns, "Columns"), (RaceTab.compare, "Compare")], selection: $tab)
                if r.status == "running" {
                    Button { core.stopRace(r.id) } label: {
                        Text("Stop all").font(BC.text(12, .medium)).foregroundStyle(Tok.ink).padding(.horizontal, 12).frame(height: 28)
                            .background(Capsule().fill(BC.hover)).contentShape(Capsule())
                    }
                    .buttonStyle(.plain).bcPointer().accessibilityLabel("Stop all contenders")
                }
            }
            Text(r.prompt).font(BC.text(12)).foregroundStyle(Tok.ink3).lineLimit(2)
            HStack(spacing: 8) {
                Text("from \(r.base) \(String(r.baseSha.prefix(7)))").font(BC.mono(11)).foregroundStyle(Tok.ink3)
                if let v = r.verifyCommand { Text("checks: \(v)").font(BC.mono(11)).foregroundStyle(Tok.ink3).lineLimit(1) }
            }
            if let n = core.raceNotice { Text(n).font(BC.text(12)).foregroundStyle(Tok.warning).lineLimit(3) }
        }
        .padding(.horizontal, 16).padding(.vertical, 10)
    }

    // MARK: columns

    private func columns(_ r: RaceDTO) -> some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(alignment: .top, spacing: 10) {
                ForEach(r.contenders) { c in
                    RaceColumn(race: r, contender: c, isWinner: (winner ?? r.winner) == c.workspaceId, canPick: r.status != "picked",
                               open: { openChat(c.workspaceId) }, pick: { withAnimation(Tok.hover) { winner = c.workspaceId } })
                        .frame(width: 268)
                }
            }
            .padding(.horizontal, 16).padding(.bottom, 12)
        }
        .frame(maxHeight: .infinity, alignment: .top)
    }

    // MARK: picking

    private func pickBar(_ r: RaceDTO, _ w: String) -> some View {
        let c = r.contenders.first { $0.workspaceId == w }
        let stops = RaceLogic.pickStops(r, winner: w)
        return VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Text("Winner: \(c.map { raceName($0.engine, $0.model, core: core) } ?? "")").font(BC.text(13, .medium)).foregroundStyle(Tok.ink)
                Spacer(minLength: 8)
                Button { withAnimation(Tok.hover) { winner = nil; taking = RaceLogic.Taking() } } label: {
                    Text("Cancel").font(BC.text(12, .medium)).foregroundStyle(Tok.ink2).padding(.horizontal, 12).frame(height: 28).contentShape(Capsule())
                }
                .buttonStyle(.plain).bcPointer()
                Button { core.pickRace(r.id, winner: w, files: taking.list); winner = nil; taking = RaceLogic.Taking() } label: {
                    Text(RaceLogic.pickTitle(taking: taking.count)).font(BC.text(12, .medium)).foregroundStyle(BC.frame).padding(.horizontal, 14).frame(height: 28)
                        .background(Capsule().fill(Tok.ink)).contentShape(Capsule())
                }
                .buttonStyle(.plain).bcPointer()
            }
            Text(PlainWords.t("The others are saved as a commit on their own branches, then their folders are removed") + (stops > 0 ? "; \(stops) still going will be stopped" : "") + ". "
                 + (tab == .compare ? "Tick files in Compare to take them into the winner." : "Open Compare to take files from the others."))
                .font(BC.text(12)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true)
        }
        .padding(.horizontal, 16).padding(.vertical, 10)
        .background(BC.card)
        .overlay(alignment: .top) { Rectangle().fill(BC.line).frame(height: 1) }
    }

    private func pickedBar(_ r: RaceDTO) -> some View {
        let w = r.contenders.first { $0.workspaceId == r.winner }
        return VStack(alignment: .leading, spacing: 4) {
            HStack {
                Text("Picked \(w.map { raceName($0.engine, $0.model, core: core) } ?? "a winner")").font(BC.text(13, .medium)).foregroundStyle(Tok.ink)
                Spacer(minLength: 8)
                if let w { Button { openChat(w.workspaceId) } label: { Text("Open its workspace").font(BC.text(12, .medium)).foregroundStyle(Tok.ink).padding(.horizontal, 12).frame(height: 28).background(Capsule().fill(BC.hover)).contentShape(Capsule()) }.buttonStyle(.plain).bcPointer() }
            }
            ForEach(core.raceKept, id: \.workspaceId) { k in
                Text("Kept a folder: \(k.why)").font(BC.text(12)).foregroundStyle(Tok.warning).lineLimit(3)
            }
        }
        .padding(.horizontal, 16).padding(.vertical, 10).background(BC.card)
        .overlay(alignment: .top) { Rectangle().fill(BC.line).frame(height: 1) }
    }
}

// MARK: - one contender

private struct RaceColumn: View {
    let race: RaceDTO
    let contender: ContenderDTO
    let isWinner: Bool
    let canPick: Bool
    let open: () -> Void
    let pick: () -> Void
    @ObservedObject private var core = CoreLink.shared
    @State private var showOutput = false

    var body: some View {
        let c = contender
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Circle().fill(stateColor(c.state)).frame(width: 7, height: 7)
                Text(raceName(c.engine, c.model, core: core)).font(BC.text(13, .medium)).foregroundStyle(Tok.ink).lineLimit(1).truncationMode(.tail)
                Spacer(minLength: 4)
                Text("#\(c.n)").font(BC.text(11)).foregroundStyle(Tok.ink3)
            }
            HStack(spacing: 8) {
                Text(RaceLogic.stateLabel(c.state)).font(BC.text(12, .medium)).foregroundStyle(stateColor(c.state))
                clock
                Spacer(minLength: 0)
            }
            HStack(spacing: 8) {
                Text("+\(c.additions)").foregroundStyle(BC.add)
                Text("−\(c.deletions)").foregroundStyle(BC.remove)
                Text("\(c.files) \(c.files == 1 ? "file" : "files")").foregroundStyle(Tok.ink3)
            }
            .font(BC.text(12, .medium))
            if let cost = c.costUsd { Text(String(format: "$%.2f", cost)).font(BC.text(12)).foregroundStyle(Tok.ink3) }
            if let pct = c.contextPercent { Text("Context \(Int(pct.rounded()))%").font(BC.text(12)).foregroundStyle(Tok.ink3) }
            if let n = c.note { Text(n).font(BC.text(12)).foregroundStyle(c.state == "failed" ? BC.remove : Tok.ink3).lineLimit(4).fixedSize(horizontal: false, vertical: true) }
            if let v = RaceLogic.verifyLabel(c.verify) {
                Button { withAnimation(Tok.hover) { showOutput.toggle() } } label: {
                    HStack(spacing: 6) {
                        Image(systemName: c.verify.state == "passed" ? "checkmark.circle" : c.verify.state == "running" ? "circle.dotted" : "xmark.circle")
                            .font(.system(size: 12)).foregroundStyle(c.verify.state == "passed" ? BC.add : c.verify.state == "running" ? Tok.ink3 : BC.remove)
                        Text(v).font(BC.text(12)).foregroundStyle(Tok.ink2)
                        if let ms = c.verify.ms { Text(RaceLogic.clock(ms)).font(BC.text(11)).foregroundStyle(Tok.ink3) }
                        Spacer(minLength: 0)
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain).bcPointer()
                if showOutput, !c.verify.tail.isEmpty {
                    Text(c.verify.tail).font(BC.mono(10)).foregroundStyle(Tok.ink2).lineLimit(14).textSelection(.enabled)
                        .padding(8).frame(maxWidth: .infinity, alignment: .leading)
                        .background(RoundedRectangle(cornerRadius: 6, style: .continuous).fill(BC.frame.opacity(0.6)))
                }
            }
            Spacer(minLength: 0)
            HStack(spacing: 8) {
                Button(action: open) {
                    Text(c.state == "needs-you" ? "Answer in chat" : "Open chat").font(BC.text(12, .medium)).foregroundStyle(Tok.ink)
                        .padding(.horizontal, 12).frame(height: 28).background(Capsule().fill(c.state == "needs-you" ? Tok.warning.opacity(0.22) : BC.hover)).contentShape(Capsule())
                }
                .buttonStyle(.plain).bcPointer()
                if canPick {
                    Button(action: pick) {
                        Text("Pick winner").font(BC.text(12, .medium)).foregroundStyle(Tok.ink).padding(.horizontal, 12).frame(height: 28)
                            .background(Capsule().fill(BC.hover)).contentShape(Capsule())
                    }
                    .buttonStyle(.plain).bcPointer()
                }
            }
        }
        .padding(14).frame(maxWidth: .infinity, minHeight: 220, alignment: .topLeading)
        .background(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous).fill(BC.card))
        .overlay(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous).strokeBorder(isWinner ? Tok.ink.opacity(0.5) : BC.line, lineWidth: isWinner ? 1.5 : 1))
        .accessibilityElement(children: .contain)
        .accessibilityLabel("\(raceName(c.engine, c.model, core: core)), \(RaceLogic.stateLabel(c.state)), plus \(c.additions) minus \(c.deletions)")
    }

    /// Ticks once a second only while this contender is working: a finished or queued one is plain text, so an idle race costs nothing.
    @ViewBuilder private var clock: some View {
        if RaceLogic.isActive(contender.state), contender.startedAt != nil {
            TimelineView(.periodic(from: .now, by: 1)) { ctx in
                Text(RaceLogic.clock(RaceLogic.elapsed(contender, now: ctx.date))).font(BC.text(12)).foregroundStyle(Tok.ink3).monospacedDigit()
            }
        } else if contender.startedAt != nil {
            Text(RaceLogic.clock(RaceLogic.elapsed(contender, now: Date()))).font(BC.text(12)).foregroundStyle(Tok.ink3).monospacedDigit()
        }
    }
}

// MARK: - compare

struct RaceCompareView: View {
    let race: RaceDTO
    let winner: String?
    @Binding var taking: RaceLogic.Taking
    @ObservedObject private var core = CoreLink.shared
    @State private var open: Set<String> = []

    private var compare: RaceCompareDTO? { core.raceCompares[race.id] }
    /// Reloads when anyone's numbers change, not on a timer.
    private var signature: String { race.contenders.map { "\($0.state)\($0.files)\($0.additions)\($0.deletions)" }.joined(separator: ",") }

    var body: some View {
        Group {
            if race.status == "picked" {
                note("This race is settled", "The other contenders were archived. Their work is on their branches.")
            } else if let cmp = compare {
                if cmp.files.isEmpty { note("Nothing changed yet", "Files appear here as the contenders edit them.") } else { list(cmp) }
            } else {
                note("Loading", "Reading what each contender changed…")
            }
        }
        .task(id: signature) { core.loadRaceCompare(race.id) }
    }

    private func note(_ title: String, _ text: String) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title).font(BC.text(13, .medium)).foregroundStyle(Tok.ink2)
            Text(text).font(BC.text(12)).foregroundStyle(Tok.ink3)
        }
        .padding(.horizontal, 16).padding(.top, 4).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private func list(_ cmp: RaceCompareDTO) -> some View {
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                Text("\(cmp.files.count) \(cmp.files.count == 1 ? "file" : "files")").foregroundStyle(Tok.ink3)
                Text("\(cmp.overlapCount) touched by more than one").foregroundStyle(cmp.overlapCount > 0 ? Tok.warning : Tok.ink3)
                Spacer(minLength: 0)
                ForEach(cmp.contenders) { c in
                    Text("#\(c.n) +\(c.additions) −\(c.deletions)").foregroundStyle(Tok.ink2)
                }
            }
            .font(BC.text(12, .medium)).padding(.horizontal, 16).padding(.bottom, 8)
            ScrollView(.vertical, showsIndicators: false) {
                LazyVStack(alignment: .leading, spacing: 2) { ForEach(cmp.files) { f in row(f, cmp) } }
                    .padding(.horizontal, 10).padding(.bottom, 10)
            }
        }
    }

    private func row(_ f: CompareFileDTO, _ cmp: RaceCompareDTO) -> some View {
        let isOpen = open.contains(f.path)
        return VStack(alignment: .leading, spacing: 0) {
            Button {
                withAnimation(Tok.hover) {
                    if isOpen { open.remove(f.path) } else {
                        open.insert(f.path)
                        for w in f.touchedBy { core.loadRaceDiff(race.id, workspace: w, path: f.path) }
                    }
                }
            } label: {
                HStack(spacing: 8) {
                    Image(systemName: "chevron.right").font(.system(size: 9, weight: .bold)).foregroundStyle(Tok.ink3).rotationEffect(.degrees(isOpen ? 90 : 0)).frame(width: 12)
                    Text(f.path).font(BC.text(12)).foregroundStyle(Tok.ink).lineLimit(1).truncationMode(.head)
                    Spacer(minLength: 6)
                    if f.overlap { Text(f.same ? "Same result" : "Differs").font(BC.text(11, .medium)).foregroundStyle(f.same ? Tok.ink3 : Tok.warning) }
                    ForEach(cmp.contenders) { c in
                        Text("#\(c.n)").font(BC.text(11, .medium)).foregroundStyle(f.touchedBy.contains(c.workspaceId) ? Tok.ink : Tok.ink3.opacity(0.4))
                    }
                }
                .padding(.horizontal, 8).frame(height: 30).contentShape(Rectangle())
            }
            .buttonStyle(.plain).bcPointer()
            if isOpen {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(alignment: .top, spacing: 8) {
                        ForEach(cmp.contenders) { c in column(f, c) }
                    }
                    .padding(.horizontal, 8).padding(.bottom, 8)
                }
            }
        }
    }

    private func column(_ f: CompareFileDTO, _ c: CompareContenderDTO) -> some View {
        let cell = f.by[c.workspaceId]
        let key = "\(race.id)|\(c.workspaceId)|\(f.path)"
        return VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 6) {
                Text("#\(c.n) \(raceName(c.engine, c.model, core: core))").font(BC.text(11, .medium)).foregroundStyle(Tok.ink2).lineLimit(1)
                Spacer(minLength: 4)
                if let cell { Text("+\(cell.additions)").foregroundStyle(BC.add).font(BC.text(11, .medium)); Text("−\(cell.deletions)").foregroundStyle(BC.remove).font(BC.text(11, .medium)) }
            }
            if cell != nil, let w = winner, w != c.workspaceId {
                Button { taking.toggle(from: c.workspaceId, path: f.path) } label: {
                    HStack(spacing: 6) {
                        Image(systemName: taking.has(from: c.workspaceId, path: f.path) ? "checkmark.square.fill" : "square").font(.system(size: 12))
                        Text("Take this file").font(BC.text(11))
                    }
                    .foregroundStyle(taking.has(from: c.workspaceId, path: f.path) ? Tok.ink : Tok.ink2).contentShape(Rectangle())
                }
                .buttonStyle(.plain).bcPointer().accessibilityLabel("Take \(f.path) from contender \(c.n)")
            }
            if cell == nil {
                Text("Did not touch it").font(BC.text(12)).foregroundStyle(Tok.ink3).padding(.vertical, 6)
            } else if let parsed = core.raceDiffs[key] {
                if let file = parsed.first, !file.lines.isEmpty { DiffFileView(file: file) } else { Text("No text changes to show").font(BC.text(12)).foregroundStyle(Tok.ink3) }
            } else {
                Text("Loading the diff…").font(BC.text(12)).foregroundStyle(Tok.ink3)
            }
        }
        .padding(10).frame(width: 380, alignment: .topLeading)
        .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.card))
    }
}
