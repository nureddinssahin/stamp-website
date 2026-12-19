import CoreGraphics
import CoreText
import Foundation
import ImageIO
import JavaScriptCore

/// cizim.js'in verdiği SVG'yi PNG yapar. Yalnızca oradaki parçaları bilir, genel bir SVG okuyucu değildir.
/// UIKit kullanmaz: ios.yml aynı dosyayı Mac'te derleyip bütün hallerin resmini çıkarır.
final class Cizer {
    struct Cizim {
        var png: Data
        var arti: (x: Double, y: Double, r: Double)? // resim içinde, 0...1 (r: genişliğe göre)
    }

    private let ciz: JSValue
    private let yazilar: [String: CGFont]

    init?(_ klasor: (String) -> URL?) {
        guard let js = JSContext() else { return nil }
        for ad in ["animals.js", "cizim.js"] {
            guard let url = klasor(ad), let kod = try? String(contentsOf: url, encoding: .utf8) else { return nil }
            js.evaluateScript(kod)
        }
        guard let f = js.evaluateScript("ciz"), f.isObject else { return nil }
        ciz = f
        var yazilar: [String: CGFont] = [:]
        for (kalin, ad) in ["600": "Nunito-SemiBold.ttf", "700": "Nunito-Bold.ttf", "800": "Nunito-ExtraBold.ttf"] {
            yazilar[kalin] = klasor(ad).flatMap { CGDataProvider(url: $0 as CFURL) }.flatMap { CGFont($0) }
        }
        self.yazilar = yazilar
    }

    /// boy: 's', 'm', 'l'. en ve yukseklik: piksel. Çizim, boşluk kalmayacak şekilde ortalanıp büyütülür.
    func resim(_ stil: String, _ boy: String, _ hal: [String: Any], en: Int, yukseklik: Int) -> Cizim? {
        struct Sonuc: Decodable { var plus: [Double]?; var svg: String }
        guard en > 0, yukseklik > 0,
              let json = ciz.call(withArguments: [stil, boy, hal])?.toString(), let data = json.data(using: .utf8),
              let s = try? JSONDecoder().decode(Sonuc.self, from: data), let svg = s.svg.data(using: .utf8),
              let ctx = CGContext(data: nil, width: en, height: yukseklik, bitsPerComponent: 8, bytesPerRow: 0,
                                  space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
        else { return nil }
        let w = 364.0, kutu = boy == "s" ? CGSize(width: 170, height: 170) : CGSize(width: w, height: boy == "m" ? 170 : 382)
        let olcek = max(Double(en) / kutu.width, Double(yukseklik) / kutu.height)
        let dx = (Double(en) - kutu.width * olcek) / 2, dy = (Double(yukseklik) - kutu.height * olcek) / 2
        ctx.translateBy(x: 0, y: CGFloat(yukseklik))
        ctx.scaleBy(x: 1, y: -1)
        ctx.translateBy(x: dx, y: dy)
        ctx.scaleBy(x: olcek, y: olcek)
        let okur = Okur(ctx, yazilar), xml = XMLParser(data: svg)
        xml.delegate = okur
        guard xml.parse(), let resim = ctx.makeImage() else { return nil }
        let png = NSMutableData()
        guard let hedef = CGImageDestinationCreateWithData(png, "public.png" as CFString, 1, nil) else { return nil }
        CGImageDestinationAddImage(hedef, resim, nil)
        guard CGImageDestinationFinalize(hedef) else { return nil }
        return Cizim(png: png as Data, arti: s.plus.map {
            (($0[0] * olcek + dx) / Double(en), ($0[1] * olcek + dy) / Double(yukseklik), $0[2] * olcek / Double(en))
        })
    }
}

private final class Okur: NSObject, XMLParserDelegate {
    private struct Bicim { var dolgu: CGColor?; var cizgi: CGColor?; var kalinlik = 1.0; var uc = CGLineCap.butt; var kose = CGLineJoin.miter }
    private let ctx: CGContext, yazilar: [String: CGFont]
    private var bicimler = [Bicim(dolgu: CGColor(srgbRed: 0, green: 0, blue: 0, alpha: 1))]
    private var katmanlar: [Bool] = []
    private var kirpma: [String: CGPath] = [:], acik: String? // açık clipPath
    private var yazi: [String: String]?, metin = ""

    init(_ ctx: CGContext, _ yazilar: [String: CGFont]) { (self.ctx, self.yazilar) = (ctx, yazilar) }

    static func renk(_ s: String) -> CGColor? {
        guard s.hasPrefix("#"), let n = Int(s.dropFirst(), radix: 16) else { return nil }
        return CGColor(srgbRed: CGFloat(n >> 16) / 255, green: CGFloat(n >> 8 & 255) / 255, blue: CGFloat(n & 255) / 255, alpha: 1)
    }

    func parser(_ parser: XMLParser, didStartElement ad: String, namespaceURI: String?, qualifiedName: String?, attributes a: [String: String]) {
        func n(_ k: String) -> Double { a[k].flatMap(Double.init) ?? 0 }
        var b = bicimler.last!
        if let f = a["fill"] { b.dolgu = Self.renk(f) }
        if let f = a["stroke"] { b.cizgi = Self.renk(f) }
        if let o = a["stroke-opacity"].flatMap(Double.init) { b.cizgi = b.cizgi?.copy(alpha: o) }
        if a["stroke-width"] != nil { b.kalinlik = n("stroke-width") }
        if a["stroke-linecap"] == "round" { b.uc = .round }
        if a["stroke-linejoin"] == "round" { b.kose = .round }
        let t = a["transform"].map(Self.donusum) ?? .identity

        switch ad {
        case "g":
            bicimler.append(b)
            ctx.saveGState()
            ctx.concatenate(t)
            if let id = a["clip-path"]?.dropFirst(5).dropLast() { // url(#id)
                ctx.addPath(kirpma[String(id)] ?? CGMutablePath())
                ctx.clip()
            }
            katmanlar.append(a["opacity"] != nil)
            if a["opacity"] != nil {
                ctx.setAlpha(n("opacity"))
                ctx.beginTransparencyLayer(auxiliaryInfo: nil)
            }
        case "clipPath": acik = a["id"]
        case "text": (yazi, metin) = (a, "")
        case "path", "ellipse", "circle", "rect":
            let rx = ad == "circle" ? n("r") : n("rx"), ry = ad == "circle" ? n("r") : n("ry"), sekil: CGPath
            switch ad {
            case "path": sekil = Self.yol(a["d"] ?? "")
            case "rect":
                let k = CGRect(x: n("x"), y: n("y"), width: n("width"), height: n("height"))
                sekil = rx > 0 ? CGPath(roundedRect: k, cornerWidth: rx, cornerHeight: rx, transform: nil) : CGPath(rect: k, transform: nil)
            default: sekil = CGPath(ellipseIn: CGRect(x: n("cx") - rx, y: n("cy") - ry, width: 2 * rx, height: 2 * ry), transform: nil)
            }
            if let acik { // parçaların birleşimi: ters yönlü parçalar üst üste gelince delik açılmasın
                var t = t
                let p = sekil.copy(using: &t) ?? sekil
                kirpma[acik] = kirpma[acik].map { $0.union(p) } ?? p
                return
            }
            ctx.saveGState()
            ctx.concatenate(t)
            if a["opacity"] != nil { ctx.setAlpha(n("opacity")) }
            if let dolgu = b.dolgu {
                ctx.setFillColor(dolgu)
                ctx.addPath(sekil)
                ctx.fillPath()
            }
            if let cizgi = b.cizgi {
                ctx.setStrokeColor(cizgi)
                ctx.setLineWidth(b.kalinlik)
                ctx.setLineCap(b.uc)
                ctx.setLineJoin(b.kose)
                if let d = a["stroke-dasharray"]?.split(separator: " ").compactMap({ Double($0) }) { // yalnızca can simidi (elips), birimi çevrenin yüzdesi
                    let h = pow((rx - ry) / (rx + ry), 2), birim = .pi * (rx + ry) * (1 + 3 * h / (10 + sqrt(4 - 3 * h))) / n("pathLength")
                    ctx.setLineDash(phase: (n("stroke-dashoffset") + d.reduce(0, +)) * birim, lengths: d.map { $0 * birim })
                }
                ctx.addPath(sekil)
                ctx.strokePath()
            }
            ctx.restoreGState()
        default: break
        }
    }

    func parser(_ parser: XMLParser, foundCharacters s: String) { if yazi != nil { metin += s } }

    func parser(_ parser: XMLParser, didEndElement ad: String, namespaceURI: String?, qualifiedName: String?) {
        switch ad {
        case "g":
            if katmanlar.removeLast() { ctx.endTransparencyLayer() }
            ctx.restoreGState()
            bicimler.removeLast()
        case "clipPath": acik = nil
        case "text":
            guard let a = yazi else { return }
            yazi = nil
            func n(_ k: String) -> Double { a[k].flatMap(Double.init) ?? 0 }
            let boy = n("font-size")
            let font = yazilar[a["font-weight"] ?? ""].map { CTFontCreateWithGraphicsFont($0, boy, nil, nil) } ?? CTFontCreateUIFontForLanguage(.system, boy, nil)!
            var nitelik: [NSAttributedString.Key: Any] = [.init(kCTFontAttributeName as String): font, .init(kCTForegroundColorAttributeName as String): Self.renk(a["fill"] ?? "") as Any]
            if n("letter-spacing") != 0 { nitelik[.init(kCTKernAttributeName as String)] = n("letter-spacing") }
            var satir = CTLineCreateWithAttributedString(NSAttributedString(string: metin, attributes: nitelik))
            if n("data-max") > 0 {
                let nokta = CTLineCreateWithAttributedString(NSAttributedString(string: "…", attributes: nitelik))
                satir = CTLineCreateTruncatedLine(satir, n("data-max"), .end, nokta) ?? satir
            }
            let en = CTLineGetTypographicBounds(satir, nil, nil, nil)
            ctx.saveGState()
            ctx.textMatrix = CGAffineTransform(scaleX: 1, y: -1)
            ctx.textPosition = CGPoint(x: n("x") - (a["text-anchor"] == "middle" ? en / 2 : 0), y: n("y"))
            CTLineDraw(satir, ctx)
            ctx.restoreGState()
        default: break
        }
    }

    /// "-4.5.2 3" -> -4.5, .2, 3
    private static func sayilar(_ s: Substring) -> [Double] {
        var sonuc: [Double] = [], su = ""
        func bitir() { if let d = Double(su) { sonuc.append(d) }; su = "" }
        for c in s {
            if c == "-", su.last != "e" { bitir(); su = "-" }
            else if c == ".", su.contains(".") { bitir(); su = "." }
            else if c.isNumber || c == "." || c == "e" || c == "-" { su.append(c) }
            else { bitir() }
        }
        bitir()
        return sonuc
    }

    private static func donusum(_ s: String) -> CGAffineTransform {
        var t = CGAffineTransform.identity
        for parca in s.split(separator: ")") {
            let ikili = parca.split(separator: "(")
            guard ikili.count == 2 else { continue }
            let v = sayilar(ikili[1])
            switch ikili[0].trimmingCharacters(in: .whitespaces) {
            case "translate": t = t.translatedBy(x: v[0], y: v.count > 1 ? v[1] : 0)
            case "scale": t = t.scaledBy(x: v[0], y: v.count > 1 ? v[1] : v[0])
            case "rotate":
                let (x, y) = v.count > 2 ? (v[1], v[2]) : (0, 0)
                t = t.translatedBy(x: x, y: y).rotated(by: v[0] * .pi / 180).translatedBy(x: -x, y: -y)
            default: break
            }
        }
        return t
    }

    private static func yol(_ d: String) -> CGPath {
        let p = CGMutablePath()
        var son = CGPoint.zero, bas = CGPoint.zero, tutamac: CGPoint? // önceki eğrinin ikinci tutamacı, S ve T için
        var kalan = Substring(d)
        while let harf = kalan.first(where: { $0.isLetter && $0 != "e" }), let yer = kalan.firstIndex(of: harf) {
            kalan = kalan[kalan.index(after: yer)...]
            let bitis = kalan.firstIndex { $0.isLetter && $0 != "e" } ?? kalan.endIndex
            let v = sayilar(kalan[..<bitis])
            kalan = kalan[bitis...]
            let goreli = harf.isLowercase
            var i = 0
            func nokta() -> CGPoint { defer { i += 2 }; return CGPoint(x: v[i] + (goreli ? son.x : 0), y: v[i + 1] + (goreli ? son.y : 0)) }
            func ayna() -> CGPoint { tutamac.map { CGPoint(x: 2 * son.x - $0.x, y: 2 * son.y - $0.y) } ?? son }
            let adim = ["M": 2, "L": 2, "H": 1, "V": 1, "C": 6, "S": 4, "Q": 4, "T": 2][harf.uppercased()] ?? 0
            if adim == 0 { // Z
                p.closeSubpath()
                (son, tutamac) = (bas, nil)
                continue
            }
            while i + adim <= v.count {
                switch harf.uppercased() {
                case "M":
                    let ilk = i == 0
                    son = nokta()
                    if ilk { p.move(to: son); bas = son } else { p.addLine(to: son) }
                    tutamac = nil
                case "L": son = nokta(); p.addLine(to: son); tutamac = nil
                case "H": son.x = v[i] + (goreli ? son.x : 0); i += 1; p.addLine(to: son); tutamac = nil
                case "V": son.y = v[i] + (goreli ? son.y : 0); i += 1; p.addLine(to: son); tutamac = nil
                case "C", "S":
                    let a = harf.uppercased() == "C" ? nokta() : ayna(), b = nokta(), c = nokta()
                    p.addCurve(to: c, control1: a, control2: b)
                    (son, tutamac) = (c, b)
                default: // Q, T
                    let a = harf.uppercased() == "Q" ? nokta() : ayna(), c = nokta()
                    p.addQuadCurve(to: c, control: a)
                    (son, tutamac) = (c, a)
                }
            }
        }
        return p
    }
}
