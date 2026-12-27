import SwiftUI
import Capacitor

public struct CapacitorView: UIViewControllerRepresentable {
    public func makeUIViewController(context: Context) -> CAPBridgeViewController {
        let controller = CAPBridgeViewController()
        #if DEBUG || targetEnvironment(simulator)
        if ProcessInfo.processInfo.arguments.contains("--busvision-smoke") { verifyRecognition(on: controller) }
        #endif
        return controller
    }

    public func updateUIViewController(_ vc: CAPBridgeViewController, context: Context) {}

    #if DEBUG || targetEnvironment(simulator)
    // Read only timing counters. Do not include camera images, OCR text or location.
    private func verifyRecognition(on controller: CAPBridgeViewController) {
        let probe = """
        (() => {
            const video = document.querySelector('.bv-video');
            const samples = JSON.parse(localStorage.getItem('busvision.recognition.timings.v1') || '[]')
                .filter(s => s.source === 'auto-preview-ocr' && Date.parse(s.at) >= performance.timeOrigin);
            const plugins = ['BusVisionNative', 'Camera', 'TextToSpeech'].map(name =>
                [name, !!window.Capacitor?.isPluginAvailable(name)]);
            return JSON.stringify({ready: document.readyState, visible: !document.hidden, plugins,
                camera: !!document.querySelector('.native-live'), width: video?.videoWidth,
                active: document.querySelector('.bv-auto-toggle')?.textContent || '',
                detector: samples.at(-1)?.detector, completed: samples.length, outcome: samples.at(-1)?.outcome, elapsedMs: samples.at(-1)?.totalMs});
        })()
        """
        for seconds in [3, 10, 20, 35] {
            DispatchQueue.main.asyncAfter(deadline: .now() + .seconds(seconds)) { [weak controller] in
                controller?.webView?.evaluateJavaScript(probe) { value, error in
                    let message = value as? String ?? error?.localizedDescription ?? "unavailable"
                    FileHandle.standardError.write(Data("BV_SMOKE \(message)\n".utf8))
                }
            }
        }
    }
    #endif
}
