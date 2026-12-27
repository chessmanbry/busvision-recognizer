import Foundation
import CoreML
import ImageIO
import Capacitor

final class BusDetector {
    private let queue = DispatchQueue(label: "busvision.detector", qos: .userInitiated)
    private let gate = DispatchSemaphore(value: 1)
    private var model: MLModel?

    func detect(_ call: CAPPluginCall) {
        guard let image = call.getString("image"), image.utf8.count <= 600000,
              gate.wait(timeout: .now()) == .success else {
            call.reject("Invalid or busy YOLO input")
            return
        }
        queue.async {
            let result = Result { try self.predict(image) }
            self.gate.signal()
            switch result {
            case .success(let rows): call.resolve(["rows": rows])
            case .failure(let e): call.reject("YOLOX-S Core ML unavailable", nil, e)
            }
        }
    }

    private func predict(_ encoded: String) throws -> [Float] {
        guard let data = Data(base64Encoded: encoded),
              let source = CGImageSourceCreateWithData(data as CFData, nil),
              let image = CGImageSourceCreateImageAtIndex(source, 0, nil),
              image.width == 320, image.height == 320 else { throw CocoaError(.fileReadCorruptFile) }
        if model == nil {
            guard let url = Bundle.main.url(forResource: "YOLOXS", withExtension: "mlmodelc")
                else { throw CocoaError(.fileNoSuchFile) }
            let config = MLModelConfiguration()
            config.computeUnits = .all
            model = try MLModel(contentsOf: url, configuration: config)
        }
        guard let model, let constraint = model.modelDescription.inputDescriptionsByName["image"]?.imageConstraint
            else { throw CocoaError(.fileReadCorruptFile) }
        let input = try MLFeatureValue(cgImage: image, constraint: constraint)
        let features = try MLDictionaryFeatureProvider(dictionary: ["image":input])
        let prediction = try model.prediction(from: features)
        guard let tensor = prediction.featureValue(for: "predictions")?.multiArrayValue,
              tensor.dataType == .float32, tensor.shape.map({$0.intValue}) == [1,2100,85]
            else { throw CocoaError(.fileReadCorruptFile) }
        // Filter COCO class 5 before crossing the bridge. Only ship matching anchors.
        var rows: [Float] = []
        tensor.withUnsafeBufferPointer(ofType: Float.self) { values in
            let row = tensor.strides[1].intValue, col = tensor.strides[2].intValue
            for i in 0..<2100 {
                let p = i*row
                let bus = values[p+10*col]
                let score = values[p+4*col]*bus
                guard score >= 0.55, !(5..<85).contains(where: { values[p+$0*col] > bus }) else { continue }
                rows.append(contentsOf:[Float(i), values[p], values[p+col], values[p+2*col], values[p+3*col], score])
            }
        }
        return rows
    }
}
