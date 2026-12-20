import Foundation

/// Uygulamanın widget'a bıraktığı bilgi. Hem uygulama hem widget derler. Ortak klasördeki dosyalarda durur:
/// UserDefaults için Apple'a gizlilik beyanı gerekir.
struct Oturum: Codable, Equatable {
    var url, key, token, code: String
    var cup: Int // artının ekleyeceği ml
    var tema: String? // odanın teması, boş: telefona göre. 1.1'den kalan dosyada yok
}

struct Uye: Codable {
    var id: String
    var name: String?
    var goal, total: Int
    var color: String
}

struct Oda: Codable {
    var me: String?
    var today: String?
    var members: [Uye]
}

enum Veri {
    private struct Kayit: Codable { var token, code: String; var oda: Oda }

    static let klasor = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: "group.com.glublu.app")

    private static func yol(_ ad: String) -> URL? { klasor?.appendingPathComponent(ad + ".json") }
    private static func oku<T: Decodable>(_ ad: String) -> T? {
        yol(ad).flatMap { try? Data(contentsOf: $0) }.flatMap { try? JSONDecoder().decode(T.self, from: $0) }
    }
    private static func yaz(_ ad: String, _ deger: some Encodable) {
        guard let yol = yol(ad) else { return }
        // Kilitli ekranda da okunabilsin, ama telefon açıldıktan sonra ilk kilit açılana kadar değil
        try? JSONEncoder().encode(deger).write(to: yol, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }

    static var oturum: Oturum? { oku("oturum") }
    /// Son bilinen oda. Başka oturumdan ya da odadan kalan sayılmaz.
    static func oda(_ oturum: Oturum) -> Oda? {
        guard let k: Kayit = oku("oda"), k.token == oturum.token, k.code == oturum.code else { return nil }
        return k.oda
    }
    static func kaydet(_ oturum: Oturum, _ oda: Oda) {
        yaz("oturum", oturum)
        yaz("oda", Kayit(token: oturum.token, code: oturum.code, oda: oda))
    }
    static func sil() {
        for ad in ["oturum", "oda"] { yol(ad).map { try? FileManager.default.removeItem(at: $0) } }
    }

    private static func iste(_ oturum: Oturum, _ adres: String, _ govde: [String: Any]) async throws -> Data {
        guard let url = URL(string: oturum.url + adres) else { throw URLError(.badURL) }
        var istek = URLRequest(url: url, timeoutInterval: 12)
        istek.httpMethod = "POST"
        istek.setValue("application/json", forHTTPHeaderField: "Content-Type")
        istek.setValue(oturum.key, forHTTPHeaderField: "apikey")
        istek.httpBody = try JSONSerialization.data(withJSONObject: govde)
        let (data, cevap) = try await URLSession.shared.data(for: istek)
        guard let http = cevap as? HTTPURLResponse, 200..<300 ~= http.statusCode else { throw URLError(.badServerResponse) }
        return data
    }

    /// Odanın son hali. Ağ yoksa son bilinen, oturum ya da oda artık yoksa nil.
    static func yenile() async -> Oda? {
        guard let o = oturum else { return nil }
        guard let data = try? await iste(o, "/rest/v1/rpc/get_room", ["p_code": o.code, "p_token": o.token]) else { return oda(o) }
        guard let yeni = try? JSONDecoder().decode(Oda?.self, from: data), yeni.me != nil else { return nil }
        if oturum == o { yaz("oda", Kayit(token: o.token, code: o.code, oda: yeni)) } // beklerken çıkış yapılmış olabilir
        return yeni
    }

    /// Bir kez denenir: cevap gelmezse su yine de yazılmış olabilir, tekrar denemek iki kez eklerdi.
    static func suEkle() async {
        guard let o = oturum, (try? await iste(o, "/rest/v1/rpc/add_water", ["p_code": o.code, "p_token": o.token, "p_ml": o.cup])) != nil else { return }
        // Uygulaması açık olan arkadaşlar hemen görsün (app.js save() ile aynı haber)
        _ = try? await iste(o, "/realtime/v1/api/broadcast",
                            ["messages": [["topic": "room:" + o.code, "event": "changed", "payload": [String: String]()] as [String: Any]]])
    }

    // ---------- Çizilecek hal ----------

    /// Görünümün değiştiği saatler; 0: yeni gün, sayılar sıfırlanır
    private static let saatler = [0, 6, 11, 17, 22]

    static func vakit(_ saat: Int) -> String { saat < 6 || saat >= 22 ? "gece" : saat < 11 ? "sabah" : saat < 17 ? "ogle" : "aksam" }

    /// Şimdi ve sıradaki üç değişim. iPhone widget'ı geç yenilese de gece ve yeni gün doğru görünür.
    static func anlar(_ simdi: Date, _ takvim: Calendar) -> [Date] {
        let degisim = saatler.compactMap { takvim.nextDate(after: simdi, matching: DateComponents(hour: $0, minute: 0, second: 0), matchingPolicy: .nextTime) }
        return [simdi] + degisim.sorted().prefix(3)
    }

    /// cizim.js'teki ciz() için
    /// tema: oda teması, nil ise renk saate göre
    static func hal(_ oda: Oda?, _ an: Date, _ takvim: Calendar, tema: String? = nil) -> [String: Any] {
        let p = takvim.dateComponents([.year, .month, .day, .hour, .weekday], from: an)
        let gun = String(format: "%04d-%02d-%02d", p.year!, p.month!, p.day!), vakit = vakit(p.hour!)
        var hal: [String: Any] = ["d": p.weekday! - 1, "t": vakit]
        hal["o"] = tema
        guard let oda, let ben = oda.members.first(where: { $0.id == oda.me }) else {
            hal["word"] = "Merhaba!"
            return hal
        }
        let eski = gun > (oda.today ?? gun) // gece yarısı geçti, bilinen sayılar düne ait
        let ml = eski ? 0 : ben.total
        hal["ml"] = ml
        hal["goal"] = ben.goal
        hal["color"] = ben.color
        if ml >= ben.goal, vakit != "gece" { hal["t"] = "hedef" }
        hal["fr"] = oda.members.filter { $0.id != ben.id }.map {
            ["n": $0.name ?? "", "p": eski ? 0 : $0.total * 100 / max($0.goal, 1), "c": $0.color] as [String: Any]
        }
        return hal
    }
}
