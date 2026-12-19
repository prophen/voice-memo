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
