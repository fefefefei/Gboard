import XCTest
@testable import Gboard

final class GboardBridgeTests: XCTestCase {
    func testEventCommandPreservesLocalTimestampAndNullFields() throws {
        let message: [String: Any] = ["id": "request-1", "command": "saveEvent", "payload": ["event": ["dueAt": "2026-12-04T08:30:00", "remindAt": NSNull(), "note": "\"quoted\"\n备注"]]]
        let json = try GboardBridge.encode(message)
        let decoded = try GboardBridge.decode(JSONSerialization.jsonObject(with: Data(json.utf8)))
        XCTAssertEqual(decoded.id, "request-1")
        XCTAssertEqual(decoded.command, "saveEvent")
        let event = try XCTUnwrap(decoded.payload["event"] as? [String: Any])
        XCTAssertEqual(event["dueAt"] as? String, "2026-12-04T08:30:00")
        XCTAssertTrue(event["remindAt"] is NSNull)
        XCTAssertEqual(event["note"] as? String, "\"quoted\"\n备注")
    }

    func testMalformedRequestsAreRejectedAndBootstrapAllowsOmittedPayload() throws {
        XCTAssertThrowsError(try GboardBridge.decode(["id": 1, "command": "saveEvent"]))
        XCTAssertThrowsError(try GboardBridge.decode(["id": "one", "command": ""]))
        XCTAssertThrowsError(try GboardBridge.decode(["id": "one", "command": "saveEvent", "payload": []]))
        XCTAssertEqual(try GboardBridge.decode(["id": "one", "command": "bootstrap"]).payload.count, 0)
    }

    func testStateEventRoundTripsIndependentlyOfRequestReplies() throws {
        let json = try GboardBridge.encode(["event": "stateDidSync", "payload": ["events": [], "tags": [["id": "default"]]]])
        let message = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any])
        XCTAssertEqual(message["event"] as? String, "stateDidSync")
        XCTAssertNil(message["id"])
        let state = try XCTUnwrap(message["payload"] as? [String: Any])
        XCTAssertEqual((state["tags"] as? [[String: String]])?.first?["id"], "default")
    }
}
