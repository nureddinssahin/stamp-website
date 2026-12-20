import AppIntents
import SwiftUI
import WidgetKit

struct Kare: TimelineEntry {
    let date: Date
    let hal: [String: Any]
    let bardak: Int
}

struct Kareler {
    /// Widget galerisindeki örnek
    static let ornek = Oda(me: "0", today: nil, members: [
        Uye(id: "0", goal: 2500, total: 1300, color: "mavi"), Uye(id: "1", name: "Elif", goal: 100, total: 62, color: "pembe"),
        Uye(id: "2", name: "Deniz", goal: 100, total: 100, color: "turuncu"), Uye(id: "3", name: "Kaan", goal: 100, total: 0, color: "yesil"),
    ])

    var saateGore = false

    private func kare(_ oda: Oda?, _ an: Date = .now) -> Kare {
        let oturum = Veri.oturum
        return Kare(date: an, hal: Veri.hal(oda, an, .autoupdatingCurrent, tema: saateGore ? nil : oturum?.tema ?? ""), bardak: oturum?.cup ?? 200)
    }

    var yer: Kare { kare(Self.ornek) }

    func anlik(_ galeri: Bool) -> Kare { kare(Veri.oturum.flatMap(Veri.oda) ?? (galeri ? Self.ornek : nil)) }

    func sira() async -> Timeline<Kare> {
        let oda = await Veri.yenile()
        return Timeline(entries: Veri.anlar(.now, .autoupdatingCurrent).map { kare(oda, $0) }, policy: .after(.now + 30 * 60)) // iPhone bunu geciktirebilir
    }
}

/// iOS 16: widget ayarı yok, renk hep odadan
struct Saglayici: TimelineProvider {
    func placeholder(in context: Context) -> Kare { Kareler().yer }
    func getSnapshot(in context: Context, completion: @escaping (Kare) -> Void) { completion(Kareler().anlik(context.isPreview)) }
    func getTimeline(in context: Context, completion: @escaping (Timeline<Kare>) -> Void) { Task { completion(await Kareler().sira()) } }
}

@available(iOS 17, *)
enum Renk: String, AppEnum {
    case oda, saat

    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Renk"
    static let caseDisplayRepresentations: [Renk: DisplayRepresentation] = [.oda: "Odamın rengi", .saat: "Saate göre değişsin"]
}

/// Widget'a basılı tutup "Widget'ı Düzenle" deyince çıkan ayar
@available(iOS 17, *)
struct RenkSecimi: WidgetConfigurationIntent {
    static let title: LocalizedStringResource = "Widget rengi"

    @Parameter(title: "Renk", default: .oda) var renk: Renk
}

@available(iOS 17, *)
struct SecimliSaglayici: AppIntentTimelineProvider {
    private func kareler(_ secim: RenkSecimi) -> Kareler { Kareler(saateGore: secim.renk == .saat) }

    func placeholder(in context: Context) -> Kare { Kareler().yer }
    func snapshot(for secim: RenkSecimi, in context: Context) async -> Kare { kareler(secim).anlik(context.isPreview) }
    func timeline(for secim: RenkSecimi, in context: Context) async -> Timeline<Kare> { await kareler(secim).sira() }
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

private struct Tanim {
    let stil, ad, aciklama: String

    static let ada = Tanim(stil: "ada", ad: "Rakam Adası", aciklama: "Hayvanın içtiğin suyun üstünde oturur. İçtikçe deniz yükselir.")
    static let selfi = Tanim(stil: "selfi", ad: "Oda Selfisi", aciklama: "Sen ve oda arkadaşların aynı karede.")

    func bicim(_ yapi: some WidgetConfiguration) -> some WidgetConfiguration {
        yapi.configurationDisplayName(ad)
            .description(aciklama)
            .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
            .contentMarginsDisabled()
    }

    /// Ayarlı ve ayarsız widget'ın adı (kind) aynı: 1.1'de eklenmiş olan yerinde kalsın
    var ayarsiz: some WidgetConfiguration { bicim(StaticConfiguration(kind: stil, provider: Saglayici()) { Gorunum(stil: stil, kare: $0) }) }

    @available(iOS 17, *)
    var ayarli: some WidgetConfiguration {
        bicim(AppIntentConfiguration(kind: stil, intent: RenkSecimi.self, provider: SecimliSaglayici()) { Gorunum(stil: stil, kare: $0) })
    }
}

struct EskiRakamAdasi: Widget { var body: some WidgetConfiguration { Tanim.ada.ayarsiz } }
struct EskiOdaSelfisi: Widget { var body: some WidgetConfiguration { Tanim.selfi.ayarsiz } }

@available(iOS 17, *)
struct RakamAdasi: Widget { var body: some WidgetConfiguration { Tanim.ada.ayarli } }
@available(iOS 17, *)
struct OdaSelfisi: Widget { var body: some WidgetConfiguration { Tanim.selfi.ayarli } }

struct EskiWidgetlar: WidgetBundle {
    var body: some Widget {
        EskiRakamAdasi()
        EskiOdaSelfisi()
    }
}

@available(iOS 17, *)
struct Widgetlar: WidgetBundle {
    var body: some Widget {
        RakamAdasi()
        OdaSelfisi()
    }
}

/// WidgetBundle içinde "yoksa" yazılamıyor, seçim burada
@main
struct Baslangic {
    @MainActor static func main() {
        if #available(iOS 17, *) { Widgetlar.main() } else { EskiWidgetlar.main() }
    }
}
