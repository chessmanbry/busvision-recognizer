import AVFoundation
import CoreImage
import UIKit
import WebKit
import Capacitor

/// Camera configuration and frame reads are serialized. The preview is rendered by AVFoundation.
final class BusCamera: NSObject, AVCaptureVideoDataOutputSampleBufferDelegate {
    private let queue = DispatchQueue(label: "busvision.camera", qos: .userInitiated)
    private let context = CIContext(options: [.cacheIntermediates: false])
    private let colorSpace = CGColorSpaceCreateDeviceRGB()
    private var session: AVCaptureSession?
    private var device: AVCaptureDevice?
    private var token = ""
    private var sequence = 0
    private var latest: CVPixelBuffer?
    private var searchBuffer: CVPixelBuffer?
    private var searchSequence = -1
    // Preview views are accessed only on the main queue.
    private var preview: AVCaptureVideoPreviewLayer?
    private var container: UIView?

    override init() {
        super.init()
        NotificationCenter.default.addObserver(self, selector: #selector(background),
            name: UIApplication.didEnterBackgroundNotification, object: nil)
    }

    @objc private func background() {
        queue.async { self.close() }
    }

    private func close() {
        session?.stopRunning()
        session = nil
        device = nil
        latest = nil
        searchBuffer = nil
        searchSequence = -1
        token = ""
        DispatchQueue.main.async {
            self.container?.removeFromSuperview()
            self.container = nil
            self.preview = nil
        }
    }

    func start(_ call: CAPPluginCall, webView: WKWebView?) {
        guard let token = call.getString("session"), let webView, webView.superview != nil else {
            call.reject("Camera view unavailable")
            return
        }
        queue.async {
            self.close()
            self.token = token
            func configure(_ granted: Bool) {
                self.queue.async {
                    guard self.token == token, granted else { call.reject("Camera cancelled or permission denied"); return }
                    let types: [AVCaptureDevice.DeviceType] = [.builtInTripleCamera, .builtInDualWideCamera, .builtInDualCamera, .builtInWideAngleCamera]
                    guard let device = types.lazy.compactMap({ AVCaptureDevice.default($0, for: .video, position: .back) }).first else {
                        call.reject("No rear camera")
                        return
                    }
                    do {
                        let input = try AVCaptureDeviceInput(device: device)
                        let session = AVCaptureSession()
                        let output = AVCaptureVideoDataOutput()
                        output.alwaysDiscardsLateVideoFrames = true
                        output.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarFullRange]
                        guard session.canAddInput(input) else { call.reject("Camera input unavailable"); return }
                        session.addInput(input)
                        guard session.canAddOutput(output) else { call.reject("Camera output unavailable"); return }
                        session.addOutput(output)
                        if session.canSetSessionPreset(.hd1920x1080) { session.sessionPreset = .hd1920x1080 }
                        let wideIndex = device.constituentDevices.firstIndex { $0.deviceType == .builtInWideAngleCamera } ?? 0
                        let switchPoints = device.virtualDeviceSwitchOverVideoZoomFactors
                        let base = switchPoints.indices.contains(wideIndex - 1) ? CGFloat(switchPoints[wideIndex - 1].doubleValue) : 1
                        self.baseZoom = base
                        try device.lockForConfiguration()
                        device.videoZoomFactor = device.minAvailableVideoZoomFactor
                        if device.activeFormat.videoSupportedFrameRateRanges.contains(where: { $0.minFrameRate <= 20 && $0.maxFrameRate >= 20 }) {
                            device.activeVideoMinFrameDuration = CMTime(value: 1, timescale: 20)
                        }
                        if device.isFocusModeSupported(.continuousAutoFocus) { device.focusMode = .continuousAutoFocus }
                        if device.isExposureModeSupported(.continuousAutoExposure) { device.exposureMode = .continuousAutoExposure }
                        device.unlockForConfiguration()
                        output.connection(with: .video)?.videoOrientation = .portrait
                        output.setSampleBufferDelegate(self, queue: self.queue)
                        self.session = session
                        self.device = device
                        DispatchQueue.main.async {
                            let layer = AVCaptureVideoPreviewLayer(session: session)
                            layer.videoGravity = .resizeAspect
                            layer.connection?.videoOrientation = .portrait
                            let view = UIView()
                            view.isUserInteractionEnabled = false
                            view.accessibilityElementsHidden = true
                            view.accessibilityIdentifier = token
                            view.clipsToBounds = true
                            webView.isOpaque = false
                            webView.backgroundColor = .clear
                            webView.scrollView.backgroundColor = .clear
                            webView.superview?.insertSubview(view, belowSubview: webView)
                            view.layer.addSublayer(layer)
                            self.container = view
                            self.preview = layer
                        }
                        session.startRunning()
                        let widest = device.minAvailableVideoZoomFactor / base
                        let stops = switchPoints.map { CGFloat($0.doubleValue) / base }.filter { $0 > 1.1 }
                        call.resolve(["min": widest, "initial": widest, "lenses": stops,
                                      "max": min(15, device.maxAvailableVideoZoomFactor / base), "searchThumbnails": true])
                    } catch { self.close(); call.reject("Camera setup failed", nil, error) }
                }
            }
            if AVCaptureDevice.authorizationStatus(for: .video) == .notDetermined {
                AVCaptureDevice.requestAccess(for: .video, completionHandler: configure)
            } else { configure(AVCaptureDevice.authorizationStatus(for: .video) == .authorized) }
        }
    }

    private var baseZoom: CGFloat = 1

    func captureOutput(_ output: AVCaptureOutput, didOutput sampleBuffer: CMSampleBuffer, from connection: AVCaptureConnection) {
        guard output === session?.outputs.first else { return }
        latest = CMSampleBufferGetImageBuffer(sampleBuffer)
        sequence += 1
    }

    func frame(_ call: CAPPluginCall) {
        queue.async {
            guard self.token == call.getString("session") else { call.reject("Camera closed"); return }
            let small = call.getBool("search") == true
            let buffer: CVPixelBuffer
            let seq: Int
            if let captured = call.getInt("captured") {
                guard captured == self.searchSequence, let saved = self.searchBuffer else {
                    call.reject("Search frame expired"); return
                }
                buffer = saved
                seq = captured
            } else {
                guard let latest = self.latest, self.sequence != call.getInt("after") else { call.resolve(); return }
                buffer = latest
                seq = self.sequence
                if small { self.searchBuffer = buffer; self.searchSequence = seq }
            }
            var image = CIImage(cvPixelBuffer: buffer)
            if small {
                let scale = min(1, 320 / max(image.extent.width, image.extent.height))
                image = image.transformed(by: CGAffineTransform(scaleX: scale, y: scale))
            }
            let options: [CIImageRepresentationOption: Any] = [
                kCGImageDestinationLossyCompressionQuality as CIImageRepresentationOption: small ? 0.78 : 0.9
            ]
            guard let jpeg = self.context.jpegRepresentation(of: image, colorSpace: self.colorSpace, options: options) else {
                call.reject("Camera JPEG unavailable"); return
            }
            var result: [String: Any] = ["jpeg": jpeg.base64EncodedString(), "seq": seq, "rotation": 0,
                                         "lens": self.device?.activePrimaryConstituent?.deviceType.rawValue ?? self.device?.deviceType.rawValue ?? "",
                                         "zoomRatio": (self.device?.videoZoomFactor ?? self.baseZoom) / self.baseZoom]
            if small {
                let process = ProcessInfo.processInfo
                result["lowPower"] = process.isLowPowerModeEnabled
                switch process.thermalState {
                case .nominal: result["thermal"] = 0
                case .fair: result["thermal"] = 1
                case .serious: result["thermal"] = 3
                case .critical: result["thermal"] = 4
                @unknown default: result["thermal"] = 2
                }
            }
            call.resolve(result)
        }
    }

    func exposure(_ call: CAPPluginCall) {
        queue.async {
            guard self.token == call.getString("session"), let d = self.device else { call.reject("Camera closed"); return }
            do {
                try d.lockForConfiguration()
                defer { d.unlockForConfiguration() }
                let mode = call.getString("mode") ?? "auto"
                let format = d.activeFormat
                let metered = CMTimeGetSeconds(d.exposureDuration)
                let dark = metered >= 0.012 && d.iso >= 400
                let proposed = mode == "flicker" ? 1.0/120 : min(dark ? 1.0/60 : 1.0/250, metered)
                let seconds = min(CMTimeGetSeconds(format.maxExposureDuration), max(CMTimeGetSeconds(format.minExposureDuration), proposed))
                let iso = d.iso * Float(metered/seconds)
                if mode != "auto", d.isExposureModeSupported(.custom), seconds.isFinite, seconds > 0,
                   iso.isFinite, iso > 0, iso <= format.maxISO {
                    d.setExposureModeCustom(duration: CMTime(seconds: seconds, preferredTimescale: 1_000_000_000),
                                            iso: max(format.minISO, iso), completionHandler: nil)
                } else if d.isExposureModeSupported(.continuousAutoExposure) {
                    d.exposureMode = .continuousAutoExposure
                }
                call.resolve()
            } catch { call.reject("Camera exposure unavailable", nil, error) }
        }
    }

    func zoom(_ call: CAPPluginCall) {
        queue.async {
            guard self.token == call.getString("session"), let d = self.device else { call.reject("Camera closed"); return }
            do {
                try d.lockForConfiguration()
                defer { d.unlockForConfiguration() }
                self.latest = nil
                self.searchBuffer = nil
                d.videoZoomFactor = min(d.maxAvailableVideoZoomFactor, max(d.minAvailableVideoZoomFactor, CGFloat(call.getDouble("ratio") ?? 1) * self.baseZoom))
                call.resolve()
            } catch { call.reject("Zoom unavailable", nil, error) }
        }
    }

    func layout(_ call: CAPPluginCall, webView: WKWebView?) {
        guard let webView, let container, let preview, container.accessibilityIdentifier == call.getString("session") else { call.resolve(); return }
        let scale = webView.bounds.width / CGFloat(max(1, call.getDouble("viewport") ?? 1))
        func points(_ key: String) -> CGFloat { CGFloat(call.getDouble(key) ?? 0) * scale }
        container.frame = webView.convert(CGRect(x: points("x"), y: points("y"), width: points("width"), height: points("height")), to: webView.superview)
        let extra = CGFloat(max(1, call.getDouble("extension") ?? 1))
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        preview.bounds = container.bounds
        preview.position = CGPoint(x: container.bounds.midX, y: container.bounds.midY)
        preview.setAffineTransform(CGAffineTransform(scaleX: call.getBool("mirror") == true ? -extra : extra, y: extra))
        CATransaction.commit()
        call.resolve()
    }

    func stop(_ call: CAPPluginCall) {
        queue.async {
            if self.token == call.getString("session") { self.close() }
            call.resolve()
        }
    }
}
