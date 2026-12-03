import AppKit
import WebKit
import XCTest
@testable import Gboard

@MainActor
final class GboardWebKitTests: XCTestCase {
    func testPackagedWebUIBootstrapsEmptyStateAndKeepsFrameAcrossViews() async throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        let suite = "GboardWebKitTests.\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        var engine: BoardEngine? = try BoardEngine(databaseURL: directory.appendingPathComponent("gboard.sqlite"), defaults: defaults)
        let emptyState = try XCTUnwrap(engine).snapshot()
        _ = try XCTUnwrap(engine).execute(command: "saveEvent", payload: ["id": "probe", "title": "Bridge probe"])
        let board = DesktopBoard()
        defer {
            board.bridge.bootstrapProvider = nil
            board.close()
            engine = nil
            defaults.removePersistentDomain(forName: suite)
            try? FileManager.default.removeItem(at: directory)
        }
        let bootstrap = expectation(description: "native bootstrap")
        board.bridge.bootstrapProvider = {
            bootstrap.fulfill()
            return ["state": try XCTUnwrap(engine).snapshot(), "appearance": "dark", "reduceMotion": true]
        }
        let tracker = WKUserScript(source: "window.__gboardErrors = []; window.addEventListener('error', e => window.__gboardErrors.push(e.message)); window.addEventListener('unhandledrejection', e => window.__gboardErrors.push(String(e.reason)));", injectionTime: .atDocumentStart, forMainFrameOnly: true)
        board.webView.configuration.userContentController.addUserScript(tracker)
        board.load()
        await fulfillment(of: [bootstrap], timeout: 15)
        let state = try await board.webView.callAsyncJavaScript("""
            for (let i = 0; i < 100 && !document.body.innerText.includes('Bridge probe'); i++) await new Promise(resolve => setTimeout(resolve, 50));
            return { url: location.href, native: window.GboardBridge.isNative, cards: document.querySelectorAll('.ex-card').length, errors: window.__gboardErrors, resources: performance.getEntriesByType('resource').map(item => item.name), text: document.body.innerText };
            """, arguments: [:], in: nil, contentWorld: .page) as? [String: Any]
        let result = try XCTUnwrap(state)
        XCTAssertEqual(result["url"] as? String, "gboard://app/index.html")
        XCTAssertEqual(result["native"] as? Bool, true)
        XCTAssertTrue((result["text"] as? String ?? "").contains("Bridge probe"))
        XCTAssertEqual(result["errors"] as? [String], [])
        XCTAssertFalse((result["resources"] as? [String] ?? []).contains { $0.hasPrefix("http:") || $0.hasPrefix("https:") })
        XCTAssertTrue((result["text"] as? String ?? "").contains("今日待办"))
        board.bridge.send(event: "stateDidSync", payload: emptyState)
        let empty = try await board.webView.callAsyncJavaScript("""
            for (let i = 0; i < 100 && document.body.innerText.includes('Bridge probe'); i++) await new Promise(resolve => setTimeout(resolve, 50));
            return { text: document.body.innerText, cards: document.querySelectorAll('.ex-card').length };
            """, arguments: [:], in: nil, contentWorld: .page) as? [String: Any]
        XCTAssertFalse((empty?["text"] as? String ?? "Bridge probe").contains("Bridge probe"))
        XCTAssertEqual(empty?["cards"] as? Int, 0)
        XCTAssertEqual(board.minSize, NSSize(width: 520, height: 440))
        let frame = board.frame
        for (selector, expectedActive) in [("#btnToolNew", true), ("#btnToolSettings", true), ("#btnToolSettings", false)] {
            let active = try await board.webView.callAsyncJavaScript("""
                const button = document.querySelector(selector);
                button.click();
                await new Promise(resolve => setTimeout(resolve, 500));
                return button.classList.contains('active-tool');
                """, arguments: ["selector": selector], in: nil, contentWorld: .page) as? Bool
            XCTAssertEqual(active, expectedActive)
            XCTAssertEqual(board.frame, frame)
        }
        let errors = try await board.webView.evaluateJavaScript("window.__gboardErrors") as? [String]
        XCTAssertEqual(errors, [])
    }
}
