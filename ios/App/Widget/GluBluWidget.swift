import AppIntents
import SwiftUI
import WidgetKit

struct Kare: TimelineEntry {
    let date: Date
    let hal: [String: Any]
    let bardak: Int
}

struct Saglayici: TimelineProvider {
    /// Widget galerisindeki örnek
    static let ornek = Oda(me: "0", today: nil, members: [
        Uye(id: "0", goal: 2500, total: 1300, color: "mavi"), Uye(id: "1", name: "Elif", goal: 100, total: 62, color: "pembe"),
        Uye(id: "2", name: "Deniz", goal: 100, total: 100, color: "turuncu"), Uye(id: "3", name: "Kaan", goal: 100, total: 0, color: "yesil"),
    ])

    private func kare(_ oda: Oda?, _ an: Date = .now) -> Kare {
        Kare(date: an, hal: Veri.hal(oda, an, .autoupdatingCurrent), bardak: Veri.oturum?.cup ?? 200)
    }

    func placeholder(in context: Context) -> Kare { kare(Self.ornek) }

    func getSnapshot(in context: Context, completion: @escaping (Kare) -> Void) {
        completion(kare(Veri.oturum.flatMap(Veri.oda) ?? (context.isPreview ? Self.ornek : nil)))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<Kare>) -> Void) {
        Task {
            let oda = await Veri.yenile()
            let kareler = Veri.anlar(.now, .autoupdatingCurrent).map { kare(oda, $0) }
            completion(Timeline(entries: kareler, policy: .after(.now + 30 * 60))) // iPhone bunu geciktirebilir
        }
    }
}

@available(iOS 17, *)
struct SuEkle: AppIntent {
    static let title: LocalizedStringResource = "Su ekle"
    static let isDiscoverable = false

    func perform() async throws -> some IntentResult {
        await Veri.suEkle()
        WidgetCenter.shared.reloadAllTimelines() // iki widget birden duruyorsa öteki de yenilensin
        return .result()
    }
}

struct Gorunum: View {
    static let cizer = Cizer { Bundle.main.url(forResource: $0, withExtension: nil) }
    let stil: String
    let kare: Kare
    @Environment(\.widgetFamily) private var boy
    @Environment(\.colorScheme) private var tema
    @Environment(\.widgetRenderingMode) private var kip
    @Environment(\.displayScale) private var yogunluk

    var body: some View {
        GeometryReader { yer in
            let cizim = ciz(yer.size)
            ZStack {
                if let cizim, let resim = UIImage(data: cizim.png) {
                    cizimGorunumu(Image(uiImage: resim).resizable())
                        .accessibilityElement()
                        .accessibilityLabel(okunus)
                    if #available(iOS 17, *), let arti = cizim.arti {
                        Button(intent: SuEkle()) { Color.clear.contentShape(Rectangle()) }
                            .buttonStyle(.plain)
                            .frame(width: max(52, arti.r * 2 * yer.size.width), height: max(52, arti.r * 2 * yer.size.width))
                            .position(x: arti.x * yer.size.width, y: arti.y * yer.size.height)
                            .accessibilityLabel("\(kare.bardak) mililitre ekle")
                    }
                }
            }
        }
        .modifier(Zemin())
    }

    @ViewBuilder private func cizimGorunumu(_ resim: Image) -> some View {
        if #available(iOS 18, *) {
            resim.widgetAccentedRenderingMode(.fullColor).invalidatableContent() // renkli simge kipinde yüzler düz leke olmasın
        } else if #available(iOS 17, *) {
            resim.invalidatableContent()
        } else {
            resim
        }
    }

    private func ciz(_ yer: CGSize) -> Cizer.Cizim? {
        var hal = kare.hal
        hal["dark"] = tema == .dark
        hal["mono"] = kip != .fullColor
        return autoreleasepool {
            Self.cizer?.resim(stil, boy == .systemSmall ? "s" : boy == .systemMedium ? "m" : "l", hal,
                              en: Int((yer.width * yogunluk).rounded()), yukseklik: Int((yer.height * yogunluk).rounded()))
        }
    }

    private var okunus: String {
        guard let ml = kare.hal["ml"] as? Int, let hedef = kare.hal["goal"] as? Int else { return "GluBlu. Uygulamayı aç" }
        return "Bugün \(ml) mililitre içtin, hedefin \(hedef)"
    }
}

private struct Zemin: ViewModifier {
    func body(content: Content) -> some View {
        if #available(iOS 17, *) {
            content.containerBackground(for: .widget) { Color.clear } // zemini çizim boyar
        } else {
            content
        }
    }
}

private func yapilandir(_ stil: String, _ ad: String, _ aciklama: String) -> some WidgetConfiguration {
    StaticConfiguration(kind: stil, provider: Saglayici()) { Gorunum(stil: stil, kare: $0) }
        .configurationDisplayName(ad)
        .description(aciklama)
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
        .contentMarginsDisabled()
}

struct RakamAdasi: Widget {
    var body: some WidgetConfiguration { yapilandir("ada", "Rakam Adası", "Hayvanın içtiğin suyun üstünde oturur. İçtikçe deniz yükselir.") }
}

struct OdaSelfisi: Widget {
    var body: some WidgetConfiguration { yapilandir("selfi", "Oda Selfisi", "Sen ve oda arkadaşların aynı karede.") }
}

@main
struct GluBluWidgetlari: WidgetBundle {
    var body: some Widget {
        RakamAdasi()
        OdaSelfisi()
    }
}
