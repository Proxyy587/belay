import SwiftUI

/// A routine's limits (T-24): the most it may spend in a day and the most runs a day. belayd counts and pauses the routine itself when one is
/// spent, and says why; this only edits the two numbers. Empty means no limit.
struct RoutineBudgetView: View {
    let routine: RoutineDTO
    @ObservedObject private var core = CoreLink.shared
    @State private var cap = ""
    @State private var runs = ""
    @State private var bad = false

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 12) {
                Text("Daily limits").font(BC.text(14)).foregroundStyle(Tok.ink)
                Spacer(minLength: Tok.s3)
                field("No cap", $cap, prefix: "$", width: 70, label: "Daily spend cap in dollars")
                field("Any", $runs, prefix: nil, width: 54, label: "Runs a day")
                Text("runs").font(BC.text(12)).foregroundStyle(Tok.ink3)
            }
            Text(bad ? "Use a dollar amount above zero, and a whole number of runs. Leave a box empty for no limit."
                     : BudgetLogic.sentence(cap: routine.costCapUsd, runs: routine.maxRunsPerDay))
                .font(BC.text(12)).foregroundStyle(bad ? Tok.warning : Tok.ink3).fixedSize(horizontal: false, vertical: true)
            if let why = routine.pausedWhy {
                HStack(spacing: 6) {
                    Image(systemName: "pause.circle").font(.system(size: 11))
                    Text(why).fixedSize(horizontal: false, vertical: true)
                }.font(BC.text(12)).foregroundStyle(Tok.warning)
            }
        }
        .onAppear(perform: seed)
        .onChange(of: routine.id) { _, _ in seed() }
    }

    private func seed() { cap = BudgetLogic.dollars(routine.costCapUsd); runs = routine.maxRunsPerDay.map(String.init) ?? ""; bad = false }

    private func field(_ placeholder: String, _ text: Binding<String>, prefix: String?, width: CGFloat, label: String) -> some View {
        HStack(spacing: 2) {
            if let prefix { Text(prefix).font(BC.text(13)).foregroundStyle(Tok.ink3) }
            TextField(placeholder, text: text).textFieldStyle(.plain).bcTextCursor().font(BC.text(13)).foregroundStyle(Tok.ink).multilineTextAlignment(.trailing)
                .onSubmit(save).accessibilityLabel(label)
        }
        .padding(.horizontal, 8).frame(width: width, height: 28).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.hover))
        .onChange(of: text.wrappedValue) { _, _ in bad = false }
    }

    private func save() {
        let c = BudgetLogic.parseDollars(cap), r = BudgetLogic.parseRuns(runs)
        var patch: [String: Any] = [:]
        switch c { case .clear: patch["costCapUsd"] = NSNull(); case .value(let v): patch["costCapUsd"] = v; case .invalid: bad = true; return }
        switch r { case .clear: patch["maxRunsPerDay"] = NSNull(); case .value(let v): patch["maxRunsPerDay"] = v; case .invalid: bad = true; return }
        bad = false
        core.updateRoutine(routine.id, patch)
    }
}
