import SwiftUI

// The palette: a quiet centred card over a dim scrim. One field, one list. No brand, no footer, no hints beyond the placeholder.
// Keys: up and down move, Return acts, Esc closes. The mouse can click a row; moving over one selects it.

struct PaletteView: View {
    @ObservedObject var model: PaletteModel
    @FocusState private var focused: Bool
    @State private var mouseMoved = false

    private enum Row: Identifiable {
        case header(String)
        case hit(Int, PaletteHit)
        var id: String { switch self { case .header(let s): "h.\(s)"; case .hit(_, let h): h.id } }
        var isHeader: Bool { if case .header = self { true } else { false } }
    }

    /// With an empty box the list is sectioned (Recent, then groups); typing makes it one ranked list.
    private var rows: [Row] {
        var out: [Row] = []
        if model.query.trimmingCharacters(in: .whitespaces).isEmpty {
            var last = ""
            let recent = Set(model.recentIds.prefix(5))
            for (i, h) in model.hits.enumerated() {
                let label = recent.contains(h.id) ? "Recent" : h.entry.group
                if label != last { out.append(.header(label)); last = label }
                out.append(.hit(i, h))
            }
        } else {
            out = model.hits.enumerated().map { .hit($0.offset, $0.element) }
        }
        return out
    }

    var body: some View {
        if model.isOpen {
            ZStack(alignment: .top) {
                Color.black.opacity(0.32).contentShape(Rectangle()).onTapGesture { model.close() }
                    .accessibilityHidden(true)
                card
                    .padding(.top, 96)
                    .transition(Tok.reduceMotion ? .opacity : .scale(scale: 0.985, anchor: .top).combined(with: .opacity))
            }
            .transition(.opacity)
            .ignoresSafeArea()
            .background { Button("") { model.close() }.keyboardShortcut(.escape, modifiers: []).opacity(0).allowsHitTesting(false) }
        }
    }

    private var card: some View {
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                Image(systemName: "magnifyingglass").font(.system(size: 14)).foregroundStyle(Tok.ink3)
                TextField("Search or run a command", text: $model.query)
                    .textFieldStyle(.plain).bcTextCursor().font(BC.text(15)).foregroundStyle(Tok.ink)
                    .focused($focused)
                    .onSubmit { model.run() }
                    .onKeyPress(.upArrow) { mouseMoved = false; model.move(-1); return .handled }
                    .onKeyPress(.downArrow) { mouseMoved = false; model.move(1); return .handled }
                    .onKeyPress(characters: CharacterSet(charactersIn: "pn"), phases: .down) { k in
                        guard k.modifiers == .control else { return .ignored }
                        model.move(k.characters == "n" ? 1 : -1); return .handled
                    }
                    .accessibilityLabel("Search commands, workspaces and settings")
            }
            .padding(.horizontal, 16).frame(height: 48)
            if model.hits.isEmpty {
                Rectangle().fill(BC.line).frame(height: 1)
                Text("Nothing matches").font(BC.text(13)).foregroundStyle(Tok.ink3)
                    .frame(maxWidth: .infinity, minHeight: 64)
                    .accessibilityLabel("No results")
            } else {
                Rectangle().fill(BC.line).frame(height: 1)
                list
            }
        }
        .frame(width: 580)
        .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(BC.card))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(BC.line, lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .shadow(color: .black.opacity(0.45), radius: 28, y: 12)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Command palette")
        .onAppear { DispatchQueue.main.async { focused = true } }
        .onChange(of: model.hits.count) { _, n in
            if !model.query.isEmpty { AccessibilityNotification.Announcement(n == 0 ? "No results" : n == 1 ? "1 result" : "\(n) results").post() }
        }
    }

    private var list: some View {
        ScrollViewReader { proxy in
            ScrollView(.vertical, showsIndicators: false) {
                VStack(alignment: .leading, spacing: 1) {
                    ForEach(rows) { row in
                        switch row {
                        case .header(let s):
                            Text(s).font(BC.text(11, .medium)).foregroundStyle(Tok.ink3)
                                .padding(.horizontal, 10).frame(height: 26, alignment: .bottomLeading)
                                .accessibilityAddTraits(.isHeader)
                        case .hit(let i, let h):
                            PaletteRow(hit: h, selected: i == model.selection, showGroup: !model.query.isEmpty, act: { model.run(i) })
                                .id(h.id)
                                .onTapGesture { model.run(i) }.accessibilityAddTraits(.isButton)
                                .onContinuousHover { phase in if case .active = phase, model.selection != i { model.selection = i } }
                        }
                    }
                }
                .padding(6)
            }
            .frame(height: min(CGFloat(rows.reduce(0) { $0 + ($1.isHeader ? 27 : 35) }) + 12, 332))
            .onChange(of: model.selection) { _, i in
                guard model.hits.indices.contains(i) else { return }
                proxy.scrollTo(model.hits[i].id)
            }
        }
    }
}

private struct PaletteRow: View {
    let hit: PaletteHit
    let selected: Bool
    let showGroup: Bool
    let act: () -> Void

    private var title: AttributedString {
        var s = AttributedString(hit.entry.title)
        s.foregroundColor = hit.marks.isEmpty ? Tok.ink : Tok.ink2
        let chars = s.characters
        for m in hit.marks where m < chars.count {
            let a = chars.index(chars.startIndex, offsetBy: m), b = chars.index(after: a)
            s[a..<b].foregroundColor = Tok.ink
        }
        return s
    }

    var body: some View {
        HStack(spacing: 10) {
            Group {
                if let f = hit.entry.face, let id = BuddyID(rawValue: f) { BuddyView(id: id, size: 18) }
                else { Image(systemName: hit.entry.symbol).font(.system(size: 13)).foregroundStyle(Tok.ink2) }
            }
            .frame(width: 20)
            Text(title).font(BC.text(13)).lineLimit(1)
            if !hit.entry.subtitle.isEmpty { Text(hit.entry.subtitle).font(BC.text(12)).foregroundStyle(Tok.ink3).lineLimit(1).layoutPriority(-1) }
            Spacer(minLength: 8)
            if showGroup { Text(PaletteGroup.singular(hit.entry.group)).font(BC.text(11)).foregroundStyle(Tok.ink3) }
            else if !hit.entry.shortcut.isEmpty { Text(hit.entry.shortcut).font(BC.text(12)).foregroundStyle(Tok.ink3) }
        }
        .padding(.horizontal, 10).frame(height: 34)
        .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(selected ? BC.selected : .clear))
        .contentShape(Rectangle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(hit.entry.subtitle.isEmpty ? hit.entry.title : "\(hit.entry.title), \(hit.entry.subtitle)")
        .accessibilityHint(hit.entry.shortcut.isEmpty ? "" : "Shortcut \(hit.entry.shortcut)")
        .accessibilityAddTraits(selected ? [.isButton, .isSelected] : .isButton)
        .accessibilityAction { act() }
    }
}
