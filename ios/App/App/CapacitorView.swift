import SwiftUI
import Capacitor

/// Zemin, sayfanın theme-color'ını izler: koyu temada kenarlarda açılış ekranının sarısı görünmesin
class ThemedViewController: CAPBridgeViewController {
    private var themeObserver: NSKeyValueObservation?

    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(WidgetPlugin())
        guard let webView else { return }
        if #available(iOS 26.0, *) {
            webView.scrollView.topEdgeEffect.isHidden = true
            webView.scrollView.bottomEdgeEffect.isHidden = true
        }
        // Sayfa çizilene kadar son temanın rengi görünür, ilk açılışta açılış ekranınınki.
        // UserDefaults değil dosya: UserDefaults için Apple'a gizlilik beyanı gerekir.
        let file = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("zemin.json")
        var ground = UIColor { (traits: UITraitCollection) -> UIColor in
            traits.userInterfaceStyle == .dark
                ? UIColor(red: 35 / 255, green: 32 / 255, blue: 58 / 255, alpha: 1)
                : UIColor(red: 1, green: 240 / 255, blue: 184 / 255, alpha: 1)
        }
        if let data = try? Data(contentsOf: file), let c = try? JSONDecoder().decode([Double].self, from: data), c.count == 3 {
            ground = UIColor(red: CGFloat(c[0]), green: CGFloat(c[1]), blue: CGFloat(c[2]), alpha: 1)
        }
        webView.backgroundColor = ground
        webView.scrollView.backgroundColor = ground
        themeObserver = webView.observe(\.themeColor, options: [.initial, .new]) { webView, _ in
            guard let color = webView.themeColor else { return }
            webView.backgroundColor = color
            webView.scrollView.backgroundColor = color
            var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0
            guard color.getRed(&r, green: &g, blue: &b, alpha: nil) else { return }
            try? JSONEncoder().encode([Double(r), Double(g), Double(b)]).write(to: file)
        }
    }
}

public struct CapacitorView: UIViewControllerRepresentable {
    public func makeUIViewController(context: Context) -> CAPBridgeViewController {
        ThemedViewController()
    }

    public func updateUIViewController(_ vc: CAPBridgeViewController, context: Context) {}
}
