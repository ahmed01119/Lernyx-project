import UIKit
import Capacitor

/// What the page asks of the screen (M11.4): `awake` keeps it on. WebKit refuses the web's own wake
/// lock inside an app. `secret` has no answer on iPhone: the watermark stands in for it (D124).
@objc(PhoneScreenPlugin)
public class PhoneScreenPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "PhoneScreenPlugin"
    public let jsName = "PhoneScreen"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "set", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "state", returnType: CAPPluginReturnPromise)
    ]

    @objc func set(_ call: CAPPluginCall) {
        let awake = call.getBool("awake", false)
        DispatchQueue.main.async {
            UIApplication.shared.isIdleTimerDisabled = awake
            call.resolve()
        }
    }

    /// What the phone does now, for the walk (apps/mobile/walk).
    @objc func state(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            call.resolve(["awake": UIApplication.shared.isIdleTimerDisabled])
        }
    }
}
