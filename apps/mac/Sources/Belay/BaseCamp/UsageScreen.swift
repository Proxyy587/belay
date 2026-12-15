import SwiftUI

// Base camp page "Usage" (B-075): what the agents reported using in the last 7, 30 or 90 days, from Belay's own run records. belayd adds it
// up (`usage.report`); this only shows it. Every number is one an agent printed: a cost nobody reported reads "not reported", never $0, and the
// page says how much is left out. The sidebar keeps the range and the plan limits the agents themselves report (the same rings as the list footer).

// MARK: - Rings

/// A small ring that fills as a plan window does, in the usage-bar colours. Static: nothing animates, nothing loops.
struct UsageRing: View {
    let percent: Double?
    var size: CGFloat = 16
    var body: some View {
        let tone = UsageLogic.tone(percent)
        let color: Color = tone == "danger" ? Tok.danger : tone == "warn" ? Tok.warning : Tok.ink2
        ZStack {
            Circle().stroke(Tok.ink.opacity(0.12), lineWidth: 2.2)
            Circle().trim(from: 0, to: UsageLogic.fill(percent)).stroke(color, style: StrokeStyle(lineWidth: 2.2, lineCap: .round)).rotationEffect(.degrees(-90))
        }
        .frame(width: size, height: size)
    }
}

/// The footer's usage button, as Paradev draws it: the plan windows the agent reports as small rings and nothing else (two empty rings
/// when none is reported). A tap opens the usage screen; the tooltip says what each ring is.
struct UsageRingsButton: View {
    @ObservedObject private var core = CoreLink.shared
    @ObservedObject var nav: CampNav

    private var windows: [UsageWindowDTO] {
        for e in core.engines where e.status.installed && e.status.auth == "signed-in" {
            if let u = core.insights[e.id]?.usage, u.state == "ok", !u.windows.isEmpty { return Array(u.windows.prefix(2)) }
        }
        return []
    }

    var body: some View {
        let ws = windows
        let tip = ws.isEmpty ? "Usage" : ws.map { "\($0.label): \($0.percent.map { "\(Int($0.rounded()))% used" } ?? "not reported")" }.joined(separator: "  ·  ")
        Button { withAnimation(Tok.hover) { nav.open(.usage) } } label: {
            HStack(spacing: 5) {
                if ws.isEmpty { UsageRing(percent: nil, size: 15); UsageRing(percent: nil, size: 15) }
                else { ForEach(ws) { w in UsageRing(percent: w.percent, size: 15) } }
            }
            .padding(.horizontal, 8).frame(height: 30)
            .background(Capsule().fill(nav.current == .usage ? BC.field : Color.clear))
            .contentShape(Capsule())
        }
        .buttonStyle(.plain).bcPointer()
        .bcTip(tip, edge: .top)
        .accessibilityLabel("Usage").accessibilityValue(tip)
        .onAppear { for e in core.engines where e.status.installed && e.status.auth == "signed-in" && core.insights[e.id] == nil { core.loadInsight(e.id) } }
    }
}

/// The plan windows an agent reports for itself (Claude Code: 5-hour and weekly), as rings with their labels. Nothing when none is reported.
struct UsageRingsRow: View {
    @ObservedObject private var core = CoreLink.shared
    @ObservedObject var nav: CampNav

    /// The first signed-in agent that reported windows.
    private var windows: [UsageWindowDTO] {
        for e in core.engines where e.status.installed && e.status.auth == "signed-in" {
            if let u = core.insights[e.id]?.usage, u.state == "ok", !u.windows.isEmpty { return Array(u.windows.prefix(2)) }
        }
        return []
    }

    var body: some View {
        HStack(spacing: 10) {
            ForEach(windows) { w in
                HStack(spacing: 5) {
                    UsageRing(percent: w.percent)
                    Text(w.percent.map { "\(Int($0.rounded()))%" } ?? "–").font(BC.text(11)).foregroundStyle(Tok.ink3)
                }
                .help("\(w.label): \(w.percent.map { "\(Int($0.rounded()))% used" } ?? "not reported")\(w.resetsAt.map { ", resets \($0)" } ?? "")")
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("\(w.label), \(w.percent.map { "\(Int($0.rounded())) percent used" } ?? "not reported")")
            }
            Spacer(minLength: 0)
        }
        .contentShape(Rectangle()).onTapGesture { if !windows.isEmpty { withAnimation(Tok.hover) { nav.open(.usage) } } }
        .onAppear { for e in core.engines where e.status.installed && e.status.auth == "signed-in" && core.insights[e.id] == nil { core.loadInsight(e.id) } }
    }
}

// MARK: - Sidebar

struct UsageSidebarList: View {
    @ObservedObject var nav: CampNav
    @ObservedObject private var core = CoreLink.shared

    var body: some View {
        VStack(alignment: .leading, spacing: 1) {
            ForEach([(7, "Last 7 days"), (30, "Last 30 days"), (90, "Last 90 days")], id: \.0) { d, title in
                let on = nav.usageDays == d
                Button { withAnimation(Tok.hover) { nav.usageDays = d; nav.open(.usage); core.loadUsage(days: d) } } label: {
                    HStack { Text(title).font(BC.text(13, .medium)).foregroundStyle(on ? Tok.ink : Tok.ink2); Spacer(minLength: 0) }
                        .padding(.horizontal, 10).padding(.vertical, 7)
                        .background(RoundedRectangle(cornerRadius: BC.rRow, style: .continuous).fill(on ? BC.selected : .clear))
                        .contentShape(Rectangle())
                }
                .buttonStyle(.bcRow).accessibilityLabel(title).accessibilityAddTraits(on ? .isSelected : [])
            }
            let rows = core.engines.filter { $0.status.installed && $0.status.auth == "signed-in" }
            // No signed-in agent means nothing to list, so no heading hangs over empty space.
            if !rows.isEmpty { Text("Plan limits").font(BC.text(12, .medium)).foregroundStyle(Tok.ink3).padding(.horizontal, 10).padding(.top, 14).padding(.bottom, 4) }
            ForEach(rows, id: \.id) { e in
                let u = core.insights[e.id]?.usage
                VStack(alignment: .leading, spacing: 4) {
                    Text(e.status.name).font(BC.text(12, .medium)).foregroundStyle(Tok.ink2)
                    if let u, u.state == "ok", !u.windows.isEmpty {
                        ForEach(u.windows) { w in
                            HStack(spacing: 6) {
                                UsageRing(percent: w.percent, size: 13)
                                Text(w.label).font(BC.text(12)).foregroundStyle(Tok.ink3)
                                Spacer(minLength: 0)
                                Text(w.percent.map { "\(Int($0.rounded()))%" } ?? "–").font(BC.text(12)).foregroundStyle(Tok.ink2)
                            }
                        }
                    } else {
                        Text(u?.note ?? (u == nil ? "Asking…" : "Not reported")).font(BC.text(12)).foregroundStyle(Tok.ink3)
                    }
                }
                .padding(.horizontal, 10).padding(.vertical, 6)
                .onAppear { if core.insights[e.id] == nil { core.loadInsight(e.id) } }
            }
        }
    }
}

// MARK: - Page

struct UsageScreen: View {
    @ObservedObject var nav: CampNav
    @ObservedObject private var core = CoreLink.shared
    @ObservedObject private var work = WorkspaceStore.shared

    private var report: UsageReportDTO? { core.usageReport?.days == nav.usageDays ? core.usageReport : nil }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 8) {
                Image(systemName: "chart.bar").font(.system(size: 13)).foregroundStyle(Tok.ink2)
                Text("Usage").font(BC.text(13, .medium)).foregroundStyle(Tok.ink)
                Text("last \(nav.usageDays) days").font(BC.text(13)).foregroundStyle(Tok.ink3)
                Spacer(minLength: 0)
                BCIconButton(symbol: "arrow.clockwise", label: "Refresh") { core.loadUsage(days: nav.usageDays) }
            }
            .padding(.horizontal, 16).frame(height: 44)
            LimitsBanner()
            content
        }
        .onAppear { core.loadUsage(days: nav.usageDays) }
        .onChange(of: nav.usageDays) { _, d in core.loadUsage(days: d) }
    }

    @ViewBuilder private var content: some View {
        if core.state != .ready {
            message("Belay's engine isn't running", "Usage is read from the engine's records. It appears once the engine is back.")
        } else if let r = report {
            if r.totals.runs == 0 { message("Nothing recorded yet", "Each finished turn is added here with what the agent said it used. Nothing is estimated.") }
            else { ScrollView(.vertical, showsIndicators: false) { page(r).frame(maxWidth: 760, alignment: .leading).padding(.horizontal, 24).padding(.vertical, 18).frame(maxWidth: .infinity) } }
        } else {
            VStack { ProgressView().controlSize(.small); Text("Adding it up…").font(BC.text(13)).foregroundStyle(Tok.ink3).padding(.top, 8) }.frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    private func message(_ title: String, _ detail: String) -> some View {
        VStack(spacing: 6) {
            Text(title).font(BC.text(14, .medium)).foregroundStyle(Tok.ink2)
            Text(detail).font(BC.text(13)).foregroundStyle(Tok.ink3).multilineTextAlignment(.center).frame(maxWidth: 380)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private func page(_ r: UsageReportDTO) -> some View {
        VStack(alignment: .leading, spacing: 26) {
            HStack(alignment: .top, spacing: 32) {
                stat("Cost", UsageLogic.cost(r.totals.costUsd), r.totals.costUsd != nil && r.totals.costUnreported > 0 ? "\(r.totals.costUnreported) without a cost" : nil)
                stat("Turns", "\(r.totals.runs)", nil)
                stat("Tokens in", UsageLogic.tokens(r.totals.inputTokens + r.totals.cacheReadTokens + r.totals.cacheWriteTokens), "\(UsageLogic.tokens(r.totals.cacheReadTokens)) from cache")
                stat("Tokens out", UsageLogic.tokens(r.totals.outputTokens), nil)
            }
            bars(r)
            if let n = r.note { Text(n).font(BC.text(12)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true) }
            table("By model", r.byModel.map { ($0.id, ($0.model.map(AgentPickText.name) ?? "model not reported"), $0.engine, $0.runs, $0.inputTokens + $0.cacheReadTokens + $0.cacheWriteTokens, $0.outputTokens, UsageLogic.costLine(costUsd: $0.costUsd, unreported: $0.costUnreported)) })
            table("By workspace", r.byWorkspace.map { w in
                let live = work.workspace(w.workspaceId)
                return (w.id, w.title, w.project.isEmpty ? (live == nil ? "gone" : "") : w.project, w.runs, w.inputTokens + w.cacheReadTokens + w.cacheWriteTokens, w.outputTokens, UsageLogic.costLine(costUsd: w.costUsd, unreported: w.costUnreported))
            })
        }
    }

    private func stat(_ label: String, _ value: String, _ sub: String?) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(label).font(BC.text(12)).foregroundStyle(Tok.ink3)
            Text(value).font(BC.text(22, .medium)).foregroundStyle(value == "not reported" ? Tok.ink3 : Tok.ink)
            if let sub { Text(sub).font(BC.text(11)).foregroundStyle(Tok.ink3) }
        }
        .accessibilityElement(children: .combine)
    }

    /// One bar per day, scaled by cost when any day reported one, else by tokens. The caption says which.
    private func bars(_ r: UsageReportDTO) -> some View {
        let byCost = UsageLogic.canUseCost(r.byDay)
        let peak = UsageLogic.peak(r.byDay, byCost: byCost)
        return VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 0) {
                Text("Per day").font(BC.text(12, .medium)).foregroundStyle(Tok.ink2)
                Text(byCost ? ", by reported cost" : ", by tokens (no cost reported)").font(BC.text(12)).foregroundStyle(Tok.ink3)
            }
            HStack(alignment: .bottom, spacing: r.byDay.count > 45 ? 1.5 : 3) {
                ForEach(r.byDay) { d in
                    let v = UsageLogic.barValue(d, byCost: byCost)
                    RoundedRectangle(cornerRadius: 2, style: .continuous).fill(v > 0 ? Tok.ink2 : Tok.ink.opacity(0.08))
                        .frame(height: max(2, 84 * CGFloat(v / peak)))
                        .frame(maxWidth: .infinity)
                        .help("\(UsageLogic.dayLabel(d.day)): \(d.runs) turns, \(byCost ? UsageLogic.costLine(costUsd: d.costUsd, unreported: d.costUnreported) : UsageLogic.tokens(d.inputTokens + d.outputTokens) + " tokens")")
                }
            }
            .frame(height: 84, alignment: .bottom)
            HStack { Text(UsageLogic.dayLabel(r.byDay.first?.day ?? "")); Spacer(); Text(UsageLogic.dayLabel(r.byDay.last?.day ?? "")) }
                .font(BC.text(11)).foregroundStyle(Tok.ink3)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Per day over \(r.days) days, \(r.totals.runs) turns")
    }

    private func table(_ title: String, _ rows: [(id: String, name: String, sub: String, runs: Int, tin: Int, tout: Int, cost: String)]) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(title).font(BC.text(12, .medium)).foregroundStyle(Tok.ink2).padding(.bottom, 8)
            HStack(spacing: 12) {
                Text("").frame(maxWidth: .infinity, alignment: .leading)
                Text("Turns").frame(width: 48, alignment: .trailing)
                Text("In").frame(width: 56, alignment: .trailing)
                Text("Out").frame(width: 56, alignment: .trailing)
                Text("Cost").frame(width: 150, alignment: .trailing)
            }
            .font(BC.text(11)).foregroundStyle(Tok.ink3).padding(.bottom, 4)
            ForEach(rows, id: \.id) { r in
                HStack(spacing: 12) {
                    HStack(spacing: 6) {
                        Text(r.name).font(BC.text(13)).foregroundStyle(Tok.ink).lineLimit(1).truncationMode(.middle)
                        if !r.sub.isEmpty { Text(r.sub).font(BC.text(12)).foregroundStyle(Tok.ink3).lineLimit(1) }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    Text("\(r.runs)").frame(width: 48, alignment: .trailing)
                    Text(UsageLogic.tokens(r.tin)).frame(width: 56, alignment: .trailing)
                    Text(UsageLogic.tokens(r.tout)).frame(width: 56, alignment: .trailing)
                    Text(r.cost).foregroundStyle(r.cost == "not reported" ? Tok.ink3 : Tok.ink2).frame(width: 150, alignment: .trailing).lineLimit(1)
                }
                .font(BC.text(12)).foregroundStyle(Tok.ink2).monospacedDigit()
                .padding(.vertical, 7)
                .overlay(alignment: .top) { Rectangle().fill(BC.line).frame(height: 1) }
            }
        }
    }
}
