import Capacitor
import WidgetKit

/// native.js buradan widget'a oturumu ve odanın son halini bırakır. json yoksa siler.
@objc(WidgetPlugin)
class WidgetPlugin: CAPInstancePlugin, CAPBridgedPlugin {
    let identifier = "WidgetPlugin"
    let jsName = "Widget"
    let pluginMethods: [CAPPluginMethod] = [CAPPluginMethod(name: "save", returnType: CAPPluginReturnPromise)]

    private struct Paket: Decodable { var oturum: Oturum; var oda: Oda }

    @objc func save(_ call: CAPPluginCall) {
        if let json = call.getString("json") {
            guard let p = try? JSONDecoder().decode(Paket.self, from: Data(json.utf8)) else { return call.reject("json") }
            Veri.kaydet(p.oturum, p.oda)
        } else {
            Veri.sil()
        }
        WidgetCenter.shared.reloadAllTimelines()
        call.resolve()
    }
}
