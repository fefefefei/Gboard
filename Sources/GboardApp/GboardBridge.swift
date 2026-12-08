import Foundation
import WebKit

final class GboardBridge: NSObject, WKScriptMessageHandler {
    struct Request {
        let id: String
        let command: String
        let payload: [String: Any]
    }

    weak var webView: WKWebView?
    var commandHandler: ((String, [String: Any]) throws -> Any)?
    var bootstrapProvider: (() throws -> [String: Any])?
    var beginWindowDrag: (() -> Void)?
    var onWebReady: (([String: Any]) -> Void)?
    var onRuntimeError: (([String: Any]) -> Void)?

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame,
              message.frameInfo.securityOrigin.protocol == "gboard",
              message.frameInfo.securityOrigin.host == "app",
              let body = message.body as? [String: Any],
              let id = body["id"] as? String else { return }
        do {
            let request = try Self.decode(body)
            let result: Any
            if request.command == "bootstrap" {
                result = try bootstrapProvider?() ?? [:]
            } else if request.command == "beginWindowDrag" {
                beginWindowDrag?()
                result = NSNull()
            } else if request.command == "webReady" {
                onWebReady?(request.payload)
                result = NSNull()
            } else if request.command == "reportRuntimeError" {
                onRuntimeError?(request.payload)
                result = NSNull()
            } else if let commandHandler {
                result = try commandHandler(request.command, request.payload)
            } else {
                throw Self.failure("Unsupported command: \(request.command)")
            }
            receive(["id": id, "result": result, "error": NSNull()])
        } catch {
            receive(["id": id, "result": NSNull(), "error": ["message": error.localizedDescription]])
        }
    }

    func send(event: String, payload: Any) {
        receive(["event": event, "payload": payload])
    }

    static func decode(_ body: Any) throws -> Request {
        guard let envelope = body as? [String: Any],
              let id = envelope["id"] as? String, !id.isEmpty,
              let command = envelope["command"] as? String, !command.isEmpty else {
            throw failure("Invalid bridge request")
        }
        let payload: [String: Any]
        if envelope["payload"] == nil || envelope["payload"] is NSNull {
            payload = [:]
        } else if let object = envelope["payload"] as? [String: Any] {
            payload = object
        } else {
            throw failure("Invalid command payload")
        }
        return Request(id: id, command: command, payload: payload)
    }

    static func encode(_ envelope: [String: Any]) throws -> String {
        guard JSONSerialization.isValidJSONObject(envelope) else { throw failure("Invalid bridge response") }
        let data = try JSONSerialization.data(withJSONObject: envelope, options: [.sortedKeys, .fragmentsAllowed])
        guard let json = String(data: data, encoding: .utf8) else { throw failure("Invalid response encoding") }
        return json
    }

    private static func failure(_ message: String) -> Error {
        NSError(domain: "GboardBridge", code: 1, userInfo: [NSLocalizedDescriptionKey: message])
    }

    private func receive(_ envelope: [String: Any]) {
        guard let json = try? Self.encode(envelope) else { return }
        webView?.evaluateJavaScript("window.GboardBridge?.receive(\(json))")
    }
}
