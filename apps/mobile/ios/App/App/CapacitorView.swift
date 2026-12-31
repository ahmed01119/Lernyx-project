import SwiftUI
import Capacitor

/// An iPhone has no back button: a swipe from the edge goes back, as Android's does (M11.1).
final class LernovaViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        webView?.allowsBackForwardNavigationGestures = true
        // The reader and live classes offer the full screen only where it exists.
        webView?.configuration.preferences.isElementFullscreenEnabled = true
    }
}

public struct CapacitorView: UIViewControllerRepresentable {
    public func makeUIViewController(context: Context) -> CAPBridgeViewController {
        LernovaViewController()
    }

    public func updateUIViewController(_ vc: CAPBridgeViewController, context: Context) {}
}
