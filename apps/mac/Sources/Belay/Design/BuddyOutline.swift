import SwiftUI

/// A buddy as a line drawing: its outline stroked in one colour with the eyes filled, so it sits with outline icons (the rail).
struct BuddyOutline: View {
    let id: BuddyID
    var size: CGFloat = 22
    var color: Color = Tok.ink2
    var line: CGFloat = 1.5

    private struct Scaled: Shape {
        let path: Path
        let k: CGFloat
        func path(in rect: CGRect) -> Path { path.applying(CGAffineTransform(scaleX: k, y: k)) }
    }

    var body: some View {
        let art = BuddyArt.smooth(id)
        let k = size / max(art.size.width, art.size.height)
        ZStack(alignment: .topLeading) {
            Scaled(path: art.silhouette, k: k).stroke(color, style: StrokeStyle(lineWidth: line, lineJoin: .round))
            Scaled(path: art.eyes, k: k).fill(color)
        }
        .frame(width: art.size.width * k, height: art.size.height * k)
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}
