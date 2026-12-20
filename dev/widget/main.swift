// ios.yml Mac'te çalıştırır: widget'ın her halini Cizer.swift ile PNG yapar, saat ve gün hesabını dener. Yerelde (Windows) derlenmez.
import Foundation

let cikti = URL(fileURLWithPath: CommandLine.arguments[1]), kok = URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
func sart(_ dogru: Bool, _ ne: String) { if !dogru { print("::error::Widget: \(ne)"); exit(1) } }

var takvim = Calendar(identifier: .gregorian)
takvim.timeZone = TimeZone(identifier: "Europe/Istanbul")!
func an(_ gun: Int, _ saat: Int) -> Date { takvim.date(from: DateComponents(year: 2026, month: 12, day: gun, hour: saat, minute: 30))! }
let oda = Oda(me: "a", today: "2026-12-19", members: [
    Uye(id: "a", name: "Ben", goal: 2500, total: 1300, color: "mavi"), Uye(id: "b", name: "Elif", goal: 2000, total: 1240, color: "pembe"),
    Uye(id: "c", name: "Deniz", goal: 2000, total: 2000, color: "turuncu"), Uye(id: "d", name: "Kaan", goal: 2000, total: 0, color: "yesil"),
])

// Cumartesi 14.30: kaplumbağa, öğle. Pazar 02.30: yeni gün, baykuş, gece, sıfır.
let ogle = Veri.hal(oda, an(19, 14), takvim), yeniGun = Veri.hal(oda, an(20, 2), takvim)
sart(ogle["d"] as? Int == 6 && ogle["t"] as? String == "ogle" && ogle["ml"] as? Int == 1300, "öğle hali")
sart((ogle["fr"] as? [[String: Any]])?.map { $0["p"] as? Int } == [62, 100, 0], "arkadaş yüzdeleri")
sart(yeniGun["d"] as? Int == 0 && yeniGun["t"] as? String == "gece" && yeniGun["ml"] as? Int == 0, "yeni gün sıfırlanmadı")
let anlar = Veri.anlar(an(19, 23), takvim).dropFirst().map { takvim.component(.hour, from: $0) }
sart(anlar == [0, 6, 11], "değişim saatleri \(anlar)")
var dolu = oda
dolu.members[0].total = 2500
sart(Veri.hal(dolu, an(19, 14), takvim)["t"] as? String == "hedef" && Veri.hal(dolu, an(19, 23), takvim)["t"] as? String == "gece", "hedef hali")
sart(Veri.hal(nil, an(19, 14), takvim)["word"] as? String == "Merhaba!", "oturumsuz hal")

sart(ogle["o"] == nil && Veri.hal(oda, an(19, 14), takvim, tema: "deniz")["o"] as? String == "deniz", "oda teması")
let eskiDosya = try JSONDecoder().decode(Oturum.self, from: Data(#"{"url":"u","key":"k","token":"t","code":"c","cup":200}"#.utf8))
sart(eskiDosya.tema == nil, "1.1'den kalan oturum")

guard let cizer = Cizer({ $0 == "animals.js" ? kok.appendingPathComponent($0) : kok.appendingPathComponent("ios/App/Widget/" + $0) }) else {
    print("::error::Widget çizimi yüklenemedi"); exit(1)
}
let haller = try JSONSerialization.jsonObject(with: Data(contentsOf: kok.appendingPathComponent("dev/widget/haller.json"))) as! [[String: Any]]
for stil in ["ada", "selfi"] {
    for (i, hal) in haller.enumerated() {
        for (boy, en, yukseklik) in [("s", 510, 510), ("m", 1092, 510), ("l", 1092, 1146)] {
            guard let c = cizer.resim(stil, boy, hal, en: en, yukseklik: yukseklik) else { print("::error::Widget çizilemedi: \(stil) \(i) \(boy)"); exit(1) }
            sart((c.arti == nil) == (hal["word"] != nil), "artı düğmesi \(stil) \(i) \(boy)")
            try c.png.write(to: cikti.appendingPathComponent("\(stil)-\(i)-\(boy).png"))
        }
    }
}
print("::notice::Widget: \(haller.count * 6) resim çizildi")
