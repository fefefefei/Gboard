import Foundation
import XCTest
@testable import Gboard

final class BoardEngineTests: XCTestCase {
    func testEventAndTagSurviveReopeningDatabase() throws {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString).appendingPathComponent("gboard.sqlite")
        let defaults = UserDefaults(suiteName: UUID().uuidString)!
        let now = ISO8601DateFormatter().date(from: "2026-12-03T10:00:00Z")!
        let engine = try BoardEngine(databaseURL: url, clock: { now }, defaults: defaults)
        _ = try engine.execute(command: "saveEvent", payload: ["id": "one", "title": "Read"])
        let reopened = try BoardEngine(databaseURL: url, clock: { now }, defaults: defaults)
        let state = try reopened.snapshot()
        XCTAssertEqual((state["events"] as? [[String: Any]])?.first?["title"] as? String, "Read")
        XCTAssertEqual((state["tags"] as? [[String: Any]])?.first?["id"] as? String, "default")
    }
    func testDeletingTagMigratesEventToProtectedDefaultTag() throws {
        let engine = try makeEngine()
        _ = try engine.execute(command: "upsertTag", payload: ["id": "reading", "color": "#34C759", "icon": "book"])
        _ = try engine.execute(command: "saveEvent", payload: ["id": "one", "title": "Read", "tagId": "reading"])
        let state = try engine.execute(command: "deleteTag", payload: ["id": "reading"])
        XCTAssertEqual((state["events"] as? [[String: Any]])?.first?["tagId"] as? String, "default")
        XCTAssertThrowsError(try engine.execute(command: "deleteTag", payload: ["id": "default"]))
        XCTAssertEqual((try engine.snapshot()["tags"] as? [[String: Any]])?.count, 1)
    }

    func testRuleCreatesTodayInstanceAndUpdatesOnlyUneditedOpenInstances() throws {
        let engine = try makeEngine()
        _ = try engine.execute(command: "saveRule", payload: ["id": "daily", "title": "Read", "schedule": ["kind": "daily"]])
        let events = try XCTUnwrap(try engine.snapshot()["events"] as? [[String: Any]])
        let id = try XCTUnwrap(events.first?["id"] as? String)
        XCTAssertEqual(events.first?["scheduledAt"] as? String, "2026-12-03")
        _ = try engine.execute(command: "saveEvent", payload: ["id": id, "title": "Read a different book"])
        let state = try engine.execute(command: "saveRule", payload: ["id": "daily", "title": "Read another book", "schedule": ["kind": "daily", "time": "08:00"]])
        let instance = (state["events"] as? [[String: Any]])?.first
        XCTAssertEqual(instance?["title"] as? String, "Read a different book")
        XCTAssertEqual(instance?["instanceEdited"] as? Bool, true)
        XCTAssertEqual(instance?["scheduledAt"] as? String, "2026-12-03")
    }

    func testArchivingInstanceLeavesRuleActiveAndPurgingPreventsRegeneration() throws {
        let engine = try makeEngine()
        let state = try engine.execute(command: "saveRule", payload: ["id": "daily", "title": "Read", "schedule": ["kind": "daily"]])
        let event = try XCTUnwrap((state["events"] as? [[String: Any]])?.first)
        let id = try XCTUnwrap(event["id"] as? String)
        let archived = try engine.execute(command: "archiveRecord", payload: ["id": id, "kind": "event"])
        XCTAssertEqual((archived["rules"] as? [[String: Any]])?.first?["status"] as? String, "active")
        _ = try engine.execute(command: "purgeRecord", payload: ["id": id, "kind": "event"])
        try engine.syncCalendar()
        XCTAssertEqual((try engine.snapshot()["events"] as? [[String: Any]])?.count, 0)
        XCTAssertEqual((try engine.snapshot()["rules"] as? [[String: Any]])?.first?["skippedDays"] as? [String], ["2026-12-03"])
    }

    func testOverviewAndOverdueRespectPreciseAndAllDayDeadlines() throws {
        let engine = try makeEngine()
        _ = try engine.execute(command: "saveEvent", payload: ["id": "all-day", "title": "All day", "dueAt": "2026-12-03"])
        _ = try engine.execute(command: "saveEvent", payload: ["id": "at-boundary", "title": "Boundary", "dueAt": "2026-12-03T10:00:00"])
        _ = try engine.execute(command: "saveEvent", payload: ["id": "past", "title": "Past", "dueAt": "2026-12-03T09:59:59"])
        _ = try engine.execute(command: "saveEvent", payload: ["id": "future", "title": "Future", "dueAt": "2026-12-04"])
        let buckets = try XCTUnwrap(try engine.snapshot()["buckets"] as? [String: Any])
        XCTAssertEqual(Set((buckets["overviewPending"] as? [[String: Any]] ?? []).compactMap { $0["id"] as? String }), ["all-day", "at-boundary"])
        XCTAssertEqual((buckets["overdue"] as? [[String: Any]])?.compactMap { $0["id"] as? String }, ["past"])
        XCTAssertEqual((buckets["plansEvents"] as? [[String: Any]])?.compactMap { $0["id"] as? String }, ["future"])
    }

    func testTagMigrationAndPaletteSurviveEngineReopening() throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let suite = "GboardCoreTests." + UUID().uuidString
        let defaults = UserDefaults(suiteName: suite)!
        defer { defaults.removePersistentDomain(forName: suite); try? FileManager.default.removeItem(at: directory) }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(secondsFromGMT: 0)!
        let now = ISO8601DateFormatter().date(from: "2026-12-03T10:00:00Z")!
        let url = directory.appendingPathComponent("gboard.sqlite")
        do {
            let engine = try BoardEngine(databaseURL: url, clock: { now }, defaults: defaults, calendar: calendar)
            _ = try engine.execute(command: "upsertTag", payload: ["id": "default", "color": "#123456", "icon": "book"])
            _ = try engine.execute(command: "upsertTag", payload: ["id": "reading", "color": "#34C759", "icon": "book"])
            _ = try engine.execute(command: "saveEvent", payload: ["id": "one", "title": "Read", "tagId": "reading"])
            _ = try engine.execute(command: "saveRule", payload: ["id": "daily", "title": "Daily", "tagId": "reading", "schedule": ["kind": "daily"]])
            _ = try engine.execute(command: "upsertTagPaletteColor", payload: ["color": "#123456"])
            _ = try engine.execute(command: "deleteTagPaletteColor", payload: ["color": "#34C759"])
            _ = try engine.execute(command: "deleteTag", payload: ["id": "reading"])
            XCTAssertThrowsError(try engine.execute(command: "deleteTag", payload: ["id": "default"]))
        }
        let reopened = try BoardEngine(databaseURL: url, clock: { now }, defaults: UserDefaults(suiteName: suite)!, calendar: calendar)
        let state = try reopened.snapshot()
        let tags = try XCTUnwrap(state["tags"] as? [[String: Any]])
        XCTAssertEqual(ids(tags), ["default"])
        XCTAssertEqual(tags.first?["color"] as? String, "#123456")
        XCTAssertEqual(tags.first?["icon"] as? String, "circle")
        XCTAssertTrue((state["events"] as? [[String: Any]] ?? []).allSatisfy { $0["tagId"] as? String == "default" })
        XCTAssertEqual((state["rules"] as? [[String: Any]])?.first?["tagId"] as? String, "default")
        XCTAssertTrue((state["tagColors"] as? [String] ?? []).contains("#123456"))
        XCTAssertFalse((state["tagColors"] as? [String] ?? []).contains("#34C759"))
        XCTAssertThrowsError(try reopened.execute(command: "updatePref", payload: ["key": "archivePurgeDays", "value": -1]))
    }

    func testAdhocEventLifecycleAndOverviewOrderingSurviveReopening() throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let suite = "GboardCoreTests." + UUID().uuidString
        let defaults = UserDefaults(suiteName: suite)!
        defer { defaults.removePersistentDomain(forName: suite); try? FileManager.default.removeItem(at: directory) }
        var now = ISO8601DateFormatter().date(from: "2026-12-03T10:00:00Z")!
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(secondsFromGMT: 0)!
        let url = directory.appendingPathComponent("gboard.sqlite")
        let engine = try BoardEngine(databaseURL: url, clock: { now }, defaults: defaults, calendar: calendar)
        _ = try engine.execute(command: "saveEvent", payload: ["id": "older", "title": "Older"])
        now.addTimeInterval(1)
        _ = try engine.execute(command: "saveEvent", payload: ["id": "newer", "title": "Newer", "note": "**note**"])
        _ = try engine.execute(command: "saveEvent", payload: ["id": "late", "title": "Late", "dueAt": "2026-12-03T15:00"])
        _ = try engine.execute(command: "saveEvent", payload: ["id": "early", "title": "Early", "dueAt": "2026-12-03"])
        var buckets = try XCTUnwrap(try engine.snapshot()["buckets"] as? [String: Any])
        XCTAssertEqual(ids(buckets["overviewPending"]), ["early", "late", "newer", "older"])
        _ = try engine.execute(command: "saveEvent", payload: ["id": "newer", "title": "Edited", "dueAt": "2026-12-03T12:00"])
        _ = try engine.execute(command: "completeEvent", payload: ["id": "newer"])
        buckets = try XCTUnwrap(try engine.snapshot()["buckets"] as? [String: Any])
        XCTAssertEqual(ids(buckets["overviewCompleted"]), ["newer"])
        _ = try engine.execute(command: "restoreRecord", payload: ["id": "newer", "kind": "event"])
        _ = try engine.execute(command: "archiveRecord", payload: ["id": "older", "kind": "event"])
        let reopened = try BoardEngine(databaseURL: url, clock: { now }, defaults: UserDefaults(suiteName: suite)!, calendar: calendar)
        let state = try reopened.snapshot()
        buckets = try XCTUnwrap(state["buckets"] as? [String: Any])
        XCTAssertEqual(ids(buckets["overviewPending"]), ["early", "newer", "late"])
        XCTAssertEqual(ids(buckets["overviewCompleted"]), [])
        XCTAssertEqual(ids(buckets["archiveRecords"]), ["older"])
        let edited = try XCTUnwrap((state["events"] as? [[String: Any]])?.first { $0["id"] as? String == "newer" })
        XCTAssertEqual(edited["title"] as? String, "Edited")
        XCTAssertEqual(edited["note"] as? String, "**note**")
        _ = try reopened.execute(command: "purgeRecord", payload: ["id": "older", "kind": "event"])
        XCTAssertFalse(ids(try reopened.snapshot()["events"]).contains("older"))
    }

    private func ids(_ value: Any?) -> [String] {
        (value as? [[String: Any]] ?? []).compactMap { $0["id"] as? String }
    }

    private func makeEngine() throws -> BoardEngine {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString).appendingPathComponent("gboard.sqlite")
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(secondsFromGMT: 0)!
        return try BoardEngine(databaseURL: url, clock: { ISO8601DateFormatter().date(from: "2026-12-03T10:00:00Z")! }, defaults: UserDefaults(suiteName: UUID().uuidString)!, calendar: calendar)
    }

}
