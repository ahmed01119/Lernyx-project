import SwiftUI
import Capacitor

/// An iPhone has no back button: a swipe from the edge goes back, as Android's does (M11.1).
final class LernovaViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(PhoneScreenPlugin())
        webView?.allowsBackForwardNavigationGestures = true
        // The reader and live classes offer the full screen only where it exists.
        webView?.configuration.preferences.isElementFullscreenEnabled = true

        // Behind the page: the canvas of styles.css, light and dark.
        let canvas = UIColor { traits in
            traits.userInterfaceStyle == .dark
                ? UIColor(red: 15 / 255, green: 16 / 255, blue: 16 / 255, alpha: 1)
                : UIColor(red: 236 / 255, green: 237 / 255, blue: 237 / 255, alpha: 1)
        }
        webView?.backgroundColor = canvas
        webView?.scrollView.backgroundColor = canvas
        // The page draws its own top: the system's blur there is a light smear over a dark page.
        if #available(iOS 26.0, *) {
            webView?.scrollView.topEdgeEffect.isHidden = true
        }
    }
}

public struct CapacitorView: UIViewControllerRepresentable {
    public func makeUIViewController(context: Context) -> CAPBridgeViewController {
        LernovaViewController()
    }

    public func updateUIViewController(_ vc: CAPBridgeViewController, context: Context) {}
}
