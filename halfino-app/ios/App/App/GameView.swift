import SwiftUI
import Capacitor

class GameViewController: CAPBridgeViewController, WKScriptMessageHandler {
    // UserDefaults değil dosya: UserDefaults için Apple'a gizlilik beyanı gerekir
    private let file = URL.applicationSupportDirectory.appendingPathComponent("oyun.json")

    override func capacitorDidLoad() {
        guard let webView else { return }
        if #available(iOS 26.0, *) {
            webView.scrollView.topEdgeEffect.isHidden = true
            webView.scrollView.bottomEdgeEffect.isHidden = true
        }
        webView.scrollView.bounces = false
        let content = webView.configuration.userContentController
        content.add(self, name: "save")
        // Web kaydı silinmişse oyun açılmadan önce dosyadaki kayıt geri konur
        if let saved = try? String(contentsOf: file, encoding: .utf8), let text = try? JSONEncoder().encode(saved) {
            content.addUserScript(WKUserScript(source: "try { localStorage.halfyV1 ??= \(String(decoding: text, as: UTF8.self)) } catch {}",
                                               injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, let json = message.body as? String else { return }
        try? FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try? Data(json.utf8).write(to: file, options: .atomic)
    }
}

struct GameView: UIViewControllerRepresentable {
    func makeUIViewController(context: Context) -> GameViewController { GameViewController() }
    func updateUIViewController(_ controller: GameViewController, context: Context) {}
}
