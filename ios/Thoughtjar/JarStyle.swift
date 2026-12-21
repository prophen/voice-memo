import SwiftUI

// Shared with the web palette in src/styles/globals.css. Semantic colors follow iOS appearance.
enum JarStyle {
    static let amber = Color(red: 0.89, green: 0.55, blue: 0.14)
    static let glow = Color(red: 1, green: 0.89, blue: 0.48)
    static func adaptive(_ light: UInt32, _ dark: UInt32) -> Color {
        Color(uiColor: UIColor { traits in
            let value = traits.userInterfaceStyle == .dark ? dark : light
            return UIColor(red: CGFloat((value >> 16) & 255) / 255,
                           green: CGFloat((value >> 8) & 255) / 255,
                           blue: CGFloat(value & 255) / 255, alpha: 1)
        })
    }
    static let page = adaptive(0xfff8ec, 0x1e1850)
    static let panel = adaptive(0xfffdf7, 0x2e2470)
    static let border = adaptive(0xf3e1c2, 0x4b4187)
    static let ink = adaptive(0x3b2a1a, 0xfff8ec)
    static let muted = adaptive(0x7a6450, 0xc8bfea)
    static let link = adaptive(0x2e2470, 0xffe27a)
    static let quoteFill = adaptive(0xfff3c4, 0x2e2470)
    static let quoteText = adaptive(0x3b2a1a, 0xffe27a)
    static let chip = adaptive(0xfff3c4, 0x49407a)
    static func body(_ size: CGFloat = 16, relativeTo style: Font.TextStyle = .body) -> Font {
        .custom("Inter-Regular", size: size, relativeTo: style)
    }
    static func heading(_ size: CGFloat = 28, relativeTo style: Font.TextStyle = .title) -> Font {
        .custom("Nunito-ExtraBold", size: size, relativeTo: style)
    }
}

extension View {
    func jarCard() -> some View {
        padding(20).frame(maxWidth: .infinity, alignment: .leading)
            .background(JarStyle.panel, in: RoundedRectangle(cornerRadius: 10))
            .overlay(RoundedRectangle(cornerRadius: 10).stroke(JarStyle.border, lineWidth: 1))
    }
}

struct JarActionStyle: ButtonStyle {
    @Environment(\.isEnabled) private var enabled
    var primary = false
    var destructive = false

    func makeBody(configuration: Configuration) -> some View {
        let destructive = self.destructive || configuration.role == .destructive
        let danger = JarStyle.adaptive(0x9b2924, 0xffb4aa)
        let ink = primary ? JarStyle.adaptive(0x382411, 0x382411) : JarStyle.link
        let shape = RoundedRectangle(cornerRadius: 12)
        configuration.label
            .font(JarStyle.heading(16, relativeTo: .headline))
            .foregroundStyle(destructive ? danger : ink)
            .multilineTextAlignment(.center)
            .padding(.horizontal, 14).padding(.vertical, 6)
            .frame(minHeight: 44)
            .background(primary ? JarStyle.amber : JarStyle.chip, in: shape)
            .overlay(shape.strokeBorder((destructive ? danger : ink).opacity(0.3)))
            .contentShape(shape)
            .opacity(!enabled ? 0.45 : configuration.isPressed ? 0.7 : 1)
    }
}

extension View {
    func jarInput(focused: Bool = false) -> some View {
        let shape = RoundedRectangle(cornerRadius: 12)
        return textFieldStyle(.plain)
            .foregroundStyle(JarStyle.ink)
            .padding(.horizontal, 12).padding(.vertical, 10)
            .frame(minHeight: 48)
            .background(JarStyle.adaptive(0xffffff, 0x393078), in: shape)
            .overlay(shape.strokeBorder(focused ? JarStyle.link : JarStyle.muted.opacity(0.65),
                                        lineWidth: focused ? 2 : 1).allowsHitTesting(false))
    }
}
