import SwiftUI

struct DisplayPreferences: Decodable, Equatable {
    var summariesPalette: String?
    var summariesAppearance: String?
    var summariesQueueAutoplay: Bool?
    var summariesQueueDelay: Int?
    var autoplay: Bool { summariesQueueAutoplay ?? true }
    var delay: Int { min(60, max(0, summariesQueueDelay ?? 5)) }
    var scheme: ColorScheme? {
        switch summariesAppearance {
        case "dark": .dark
        case "light": .light
        default: nil
        }
    }
    var palette: Palette { Palette(rawValue: summariesPalette ?? "") ?? .graphite }
}

enum Palette: String, CaseIterable {
    case graphite, ocean, iris, ember, olive

    private static func color(_ light: Int, _ dark: Int) -> Color {
        Color(uiColor: UIColor { traits in
            let hex = traits.userInterfaceStyle == .dark ? dark : light
            return UIColor(red: CGFloat(hex >> 16) / 255, green: CGFloat(hex >> 8 & 255) / 255,
                           blue: CGFloat(hex & 255) / 255, alpha: 1)
        })
    }

    var canvas: Color {
        switch self {
        case .graphite: Self.color(0xf5f6f8, 0x151619)
        case .ocean: Self.color(0xf1f6fb, 0x101723)
        case .iris: Self.color(0xf7f5fc, 0x18161f)
        case .ember: Self.color(0xfaf5ef, 0x1d1816)
        case .olive: Self.color(0xf6f5f2, 0x171916)
        }
    }
    var surface: Color {
        switch self {
        case .graphite: Self.color(0xffffff, 0x202125)
        case .ocean: Self.color(0xffffff, 0x182335)
        case .iris: Self.color(0xffffff, 0x24212e)
        case .ember: Self.color(0xfffdfa, 0x29211f)
        case .olive: Self.color(0xffffff, 0x22251f)
        }
    }
    var accent: Color {
        switch self {
        case .graphite: Self.color(0x343943, 0xdee1e9)
        case .ocean: Self.color(0x155797, 0x9bceff)
        case .iris: Self.color(0x6044a3, 0xccb6ff)
        case .ember: Self.color(0x944021, 0xffb48b)
        case .olive: Self.color(0x536844, 0xbed5a6)
        }
    }
}

extension Session {
    func reloadPreferences() async {
        do { preferences = try await native("preferences", as: DisplayPreferences.self) }
        catch is CancellationError {}
        catch { notify("Couldn’t read playback settings.") }
    }

    func preference<T>(_ key: String, _ path: WritableKeyPath<DisplayPreferences, T?>, default value: T) -> Binding<T> {
        Binding(get: { self.preferences[keyPath:path] ?? value }, set: { new in
            self.preferences[keyPath:path] = new
            self.run {
                do {
                    _ = try await self.native("preferences", ["name":key, "value":new], as: Receipt.self)
                } catch {
                    await self.reloadPreferences()
                    throw error
                }
            }
        })
    }
}

struct DisplaySettings: View {
    @Environment(Session.self) private var session
    var body: some View {
        LibraryForm {
            Section("Appearance") {
                Picker("Appearance", selection: session.preference("summariesAppearance", \.summariesAppearance, default:"auto")) {
                    Text("System").tag("auto")
                    Text("Light").tag("light")
                    Text("Dark").tag("dark")
                }.pickerStyle(.segmented)
                ForEach(Palette.allCases, id:\.self) { option in
                    Button {
                        session.preference("summariesPalette", \.summariesPalette, default:"graphite").wrappedValue = option.rawValue
                    } label: {
                        HStack {
                            Circle().fill(LinearGradient(colors:[option.accent,option.canvas], startPoint:.topLeading, endPoint:.bottomTrailing))
                                .frame(width:25,height:25).overlay(Circle().stroke(.quaternary))
                            Text(option.rawValue.capitalized)
                            Spacer()
                            if session.preferences.palette == option { Image(systemName:"checkmark") }
                        }
                    }.accessibilityAddTraits(session.preferences.palette == option ? .isSelected : [])
                }
            }
            Section("Playback") {
                Toggle("Autoplay", isOn: session.preference("summariesQueueAutoplay", \.summariesQueueAutoplay, default:true))
                Stepper("Next video after \(session.preferences.delay)s",
                        value: session.preference("summariesQueueDelay", \.summariesQueueDelay, default:5), in:0...60)
            }
            Section {
                Button("Advanced settings", systemImage:"slider.horizontal.3") { session.display(.options) }
            } footer: { Text("Manage prompts, services and browser preferences in Watchlater’s web settings.") }
        }.navigationTitle("Settings")
    }
}

extension View {
    func libraryCard(_ palette: Palette) -> some View {
        background(palette.surface, in: .rect(cornerRadius: 16))
            .clipShape(.rect(cornerRadius: 16))
            .overlay(RoundedRectangle(cornerRadius: 16).stroke(.quaternary, lineWidth: 0.75))
    }
}

/// Group related actions in Library-coloured sections while retaining native
/// selection, keyboard handling, section footers and accessibility.
struct LibraryForm<Content: View>: View {
    @Environment(Session.self) private var session
    @ViewBuilder var content: () -> Content

    var body: some View {
        let palette = session.preferences.palette
        List {
            Group { content() }
                .listRowBackground(palette.surface)
                .listRowSeparatorTint(.primary.opacity(0.08))
        }
        .listStyle(.insetGrouped)
        .listSectionSpacing(16)
        .contentMargins(.top, 10, for: .scrollContent)
        .scrollContentBackground(.hidden)
        .background(palette.canvas)
        .navigationBarTitleDisplayMode(.inline)
        .environment(\.defaultMinListRowHeight, 49)
        .font(.body)
    }
}

struct ToolLabelStyle: LabelStyle {
    let palette: Palette

    func makeBody(configuration: Configuration) -> some View {
        HStack(spacing: 12) {
            configuration.icon
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(palette.accent)
                .frame(width: 32, height: 32)
                .background(palette.accent.opacity(0.09), in: .rect(cornerRadius: 10))
            configuration.title.font(.body.weight(.medium)).tracking(-0.2)
                .foregroundStyle(.primary).multilineTextAlignment(.leading)
        }
    }
}
