import AppKit
import XCTest
@testable import Gboard

@MainActor
final class BoardCoordinatorTests: XCTestCase {
    func testLegacyPalettePreferencesCannotLeakIntoBoardStateOrBeEdited() throws {
        let harness = try Harness()
        defer { harness.tearDown() }
        harness.defaults.set(["obsolete", "#123456"], forKey: "tagPaletteColors")
        let state = try harness.coordinator.snapshot()
        XCTAssertNil(state["tagColors"])
        XCTAssertNil((state["prefs"] as? [String: Any])?["tagPaletteColors"])
        XCTAssertThrowsError(try harness.coordinator.execute(command: "upsertTagPaletteColor", payload: ["color": "#ABCDEF"]))
        XCTAssertThrowsError(try harness.coordinator.execute(command: "deleteTagPaletteColor", payload: ["color": "#123456"]))
        XCTAssertEqual(harness.defaults.stringArray(forKey: "tagPaletteColors"), ["obsolete", "#123456"])
    }

    func testEventWorkflowReturnsDomainStateAndSystemPreferences() throws {
        let harness = try Harness()
        defer { harness.tearDown() }
        let saved = try harness.coordinator.execute(command: "saveEvent", payload: ["id": "read", "title": "Read"])
        XCTAssertEqual((saved["events"] as? [[String: Any]])?.first?["title"] as? String, "Read")
        let updated = try harness.coordinator.execute(command: "updatePref", payload: ["key": "archivePurgeDays", "value": 14])
        XCTAssertEqual((updated["prefs"] as? [String: Any])?["archivePurgeDays"] as? Int, 14)
        XCTAssertEqual((updated["events"] as? [[String: Any]])?.first?["status"] as? String, "open")
        let completed = try harness.coordinator.execute(command: "completeEvent", payload: ["id": "read"])
        XCTAssertEqual((completed["events"] as? [[String: Any]])?.first?["status"] as? String, "completed")
        XCTAssertNotNil(completed["buckets"])
        XCTAssertThrowsError(try harness.coordinator.execute(command: "unknown", payload: [:]))
        XCTAssertEqual((try harness.coordinator.snapshot()["events"] as? [[String: Any]])?.count, 1)
    }

    func testArchivePolicyUpdatePurgesInactiveRecordsAndKeepsCompletedHistory() throws {
        let harness = try Harness()
        defer { harness.tearDown() }
        _ = try harness.coordinator.execute(command: "saveEvent", payload: ["id": "drop", "title": "Drop"])
        _ = try harness.coordinator.execute(command: "archiveRecord", payload: ["id": "drop"])
        _ = try harness.coordinator.execute(command: "saveEvent", payload: ["id": "keep", "title": "Keep"])
        _ = try harness.coordinator.execute(command: "completeEvent", payload: ["id": "keep"])
        harness.clock.now = ISO8601DateFormatter().date(from: "2026-12-20T10:00:00Z")!
        let state = try harness.coordinator.execute(command: "updatePref", payload: ["key": "archivePurgeDays", "value": 14])
        XCTAssertEqual((state["events"] as? [[String: Any]])?.compactMap { $0["id"] as? String }, ["keep"])
        XCTAssertThrowsError(try harness.coordinator.execute(command: "updatePref", payload: ["key": "archivePurgeDays", "value": 7]))
        XCTAssertEqual((try harness.coordinator.snapshot()["prefs"] as? [String: Any])?["archivePurgeDays"] as? Int, 14)
        XCTAssertThrowsError(try harness.coordinator.execute(command: "updatePref", payload: ["key": "hotkey", "value": "⌘X"]))
        XCTAssertEqual((try harness.coordinator.snapshot()["prefs"] as? [String: Any])?["hotkey"] as? String, "⌃⌥ Space")
    }

    func testCalendarAndWakeRefreshGenerateMissedRuleInstances() throws {
        let harness = try Harness()
        defer { harness.tearDown() }
        _ = try harness.coordinator.execute(command: "saveRule", payload: ["id": "daily", "title": "Read", "schedule": ["kind": "daily"]])
        harness.clock.now = ISO8601DateFormatter().date(from: "2026-12-04T10:00:00Z")!
        let calendarState = try harness.coordinator.refresh(reason: .calendar)
        XCTAssertEqual((calendarState["events"] as? [[String: Any]])?.compactMap { $0["scheduledAt"] as? String }.sorted(), ["2026-12-03", "2026-12-04"])
        harness.clock.now = ISO8601DateFormatter().date(from: "2026-12-05T10:00:00Z")!
        let wakeState = try harness.coordinator.refresh(reason: .wake)
        XCTAssertEqual((wakeState["events"] as? [[String: Any]])?.compactMap { $0["scheduledAt"] as? String }.sorted(), ["2026-12-03", "2026-12-04", "2026-12-05"])
        XCTAssertEqual((wakeState["prefs"] as? [String: Any])?["hotkey"] as? String, "⌃⌥ Space")
    }

}

@MainActor
private final class Harness {
    let clock = CoordinatorClock()
    let suite = "BoardCoordinatorTests." + UUID().uuidString
    let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    let defaults: UserDefaults
    let panel: NSPanel
    let services: GboardSystemServices
    let coordinator: BoardCoordinator

    init() throws {
        defaults = UserDefaults(suiteName: suite)!
        panel = NSPanel(contentRect: .zero, styleMask: [.borderless], backing: .buffered, defer: false)
        services = GboardSystemServices(panel: panel, dataDirectory: directory, preferences: BoardPreferences(defaults: defaults), notifications: CoordinatorNotifications(), launch: CoordinatorLaunch())
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(secondsFromGMT: 0)!
        let clock = self.clock
        let engine = try BoardEngine(databaseURL: directory.appendingPathComponent("gboard.sqlite"), clock: { clock.now }, archivePurgeDays: { [defaults] in defaults.integer(forKey: "archivePurgeDays") }, calendar: calendar)
        coordinator = BoardCoordinator(engine: engine, services: services)
    }

    func tearDown() {
        services.stop()
        panel.close()
        defaults.removePersistentDomain(forName: suite)
        try? FileManager.default.removeItem(at: directory)
    }
}

private final class CoordinatorNotifications: BoardNotificationServicing {
    var onAction: (@Sendable (String, String) -> Void)?
    var onError: (@Sendable (Error) -> Void)?
    func replacePending(_ notifications: [EventNotification]) {}
    func refreshPermission(requestIfNeeded: Bool, completion: @escaping @Sendable (String) -> Void) { completion("authorized") }
}

private final class CoordinatorLaunch: BoardLaunchServicing {
    var isEnabled = false
    func setEnabled(_ enabled: Bool) throws { isEnabled = enabled }
}

private final class CoordinatorClock {
    var now = ISO8601DateFormatter().date(from: "2026-12-03T10:00:00Z")!
}
