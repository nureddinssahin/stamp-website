import SwiftUI
import Capacitor

/// Zemin, sayfanın theme-color'ını izler: koyu temada kenarlarda açılış ekranının sarısı görünmesin
class ThemedViewController: CAPBridgeViewController {
    private var themeObserver: NSKeyValueObservation?

    override func capacitorDidLoad() {
        guard let webView else { return }
        if #available(iOS 26.0, *) {
            webView.scrollView.topEdgeEffect.isHidden = true
            webView.scrollView.bottomEdgeEffect.isHidden = true
        }
        themeObserver = webView.observe(\.themeColor, options: [.initial, .new]) { webView, _ in
            guard let color = webView.themeColor else { return }
            webView.backgroundColor = color
            webView.scrollView.backgroundColor = color
        }
    }
}

public struct CapacitorView: UIViewControllerRepresentable {
    public func makeUIViewController(context: Context) -> CAPBridgeViewController {
        ThemedViewController()
    }

    public func updateUIViewController(_ vc: CAPBridgeViewController, context: Context) {}
}
