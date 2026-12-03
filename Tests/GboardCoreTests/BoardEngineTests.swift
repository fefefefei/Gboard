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

    func testAllDayDueDateExpiresOnlyAtNextMidnight() throws {
        var now = try testDate("2026-12-02T23:59:59")
        let engine = try makeEngine(clock: { now })
        _ = try engine.execute(command: "saveEvent", payload: ["id": "ddl", "title": "DDL", "dueAt": "2026-12-03"])
        func bucketIds() throws -> (overdue: [String], pending: [String], future: [String]) {
            let buckets = try XCTUnwrap(try engine.snapshot()["buckets"] as? [String: Any])
            return (ids(buckets["overdue"]), ids(buckets["overviewPending"]), ids(buckets["plansEvents"]))
        }
        XCTAssertEqual(try bucketIds().overdue, [])
        XCTAssertEqual(try bucketIds().pending, [])
        XCTAssertEqual(try bucketIds().future, ["ddl"])
        now = try testDate("2026-12-03T00:00:00")
        XCTAssertEqual(try bucketIds().overdue, [])
        XCTAssertEqual(try bucketIds().pending, ["ddl"])
        now = try testDate("2026-12-03T23:59:59")
        XCTAssertEqual(try bucketIds().pending, ["ddl"])
        now = try testDate("2026-12-04T00:00:00")
        XCTAssertEqual(try bucketIds().overdue, ["ddl"])
        XCTAssertEqual(try bucketIds().pending, [])
    }

    func testScheduledInstanceExpiresAtNextMidnightWhileNewInstanceAppears() throws {
        var now = try testDate("2026-12-03T10:00:00")
        let engine = try makeEngine(clock: { now })
        _ = try engine.execute(command: "saveRule", payload: ["id": "daily", "title": "Read", "schedule": ["kind": "daily", "time": "08:00"]])
        now = try testDate("2026-12-04T00:00:00")
        try engine.syncCalendar()
        let state = try engine.snapshot()
        let buckets = try XCTUnwrap(state["buckets"] as? [String: Any])
        XCTAssertEqual(ids(buckets["overdue"]), ["event-daily:2026-12-03"])
        XCTAssertEqual(ids(buckets["overviewPending"]), ["event-daily:2026-12-04"])
        let events = try XCTUnwrap(state["events"] as? [[String: Any]])
        XCTAssertEqual(events.count, 2)
        XCTAssertEqual(events.first { $0["id"] as? String == "event-daily:2026-12-04" }?["scheduledAt"] as? String, "2026-12-04T08:00:00")
        try engine.syncCalendar()
        XCTAssertEqual(ids(try engine.snapshot()["events"]), ids(events))
    }

    func testOverdueCompletionLandsInHistoryArchive() throws {
        let engine = try makeEngine()
        _ = try engine.execute(command: "saveEvent", payload: ["id": "old", "title": "Old", "dueAt": "2026-12-02"])
        let state = try engine.execute(command: "completeEvent", payload: ["id": "old"])
        let event = try XCTUnwrap((state["events"] as? [[String: Any]])?.first { $0["id"] as? String == "old" })
        XCTAssertEqual(event["status"] as? String, "archived")
        XCTAssertEqual(event["completedAt"] as? String, "2026-12-03T10:00:00")
        XCTAssertEqual(event["archivedAt"] as? String, "2026-12-03T10:00:00")
        let buckets = try XCTUnwrap(state["buckets"] as? [String: Any])
        XCTAssertEqual(ids(buckets["overdue"]), [])
        XCTAssertEqual(ids(buckets["archiveCompleted"]), ["old"])
        XCTAssertEqual(ids(buckets["archiveRecords"]), [])
    }

    func testSyncCalendarAfterSleepDaysCatchesUpIdempotently() throws {
        var now = try testDate("2026-12-01T09:00:00")
        let engine = try makeEngine(clock: { now })
        _ = try engine.execute(command: "saveRule", payload: ["id": "daily", "title": "Read", "schedule": ["kind": "daily", "time": "08:00"]])
        _ = try engine.execute(command: "saveEvent", payload: ["id": "memo", "title": "Memo"])
        _ = try engine.execute(command: "completeEvent", payload: ["id": "event-daily:2026-12-01"])
        now = try testDate("2026-12-04T09:00:00")
        try engine.syncCalendar()
        let state = try engine.snapshot()
        let events = try XCTUnwrap(state["events"] as? [[String: Any]])
        XCTAssertEqual(Set(ids(events)), ["event-daily:2026-12-01", "event-daily:2026-12-02", "event-daily:2026-12-03", "event-daily:2026-12-04", "memo"])
        let rotated = try XCTUnwrap(events.first { $0["id"] as? String == "event-daily:2026-12-01" })
        XCTAssertEqual(rotated["status"] as? String, "archived")
        XCTAssertEqual(rotated["completedAt"] as? String, "2026-12-01T09:00:00")
        XCTAssertNotNil(rotated["archivedAt"] as? String)
        let buckets = try XCTUnwrap(state["buckets"] as? [String: Any])
        XCTAssertEqual(ids(buckets["archiveCompleted"]), ["event-daily:2026-12-01"])
        XCTAssertEqual(ids(buckets["overdue"]), ["event-daily:2026-12-02", "event-daily:2026-12-03"])
        XCTAssertEqual(ids(buckets["overviewPending"]), ["event-daily:2026-12-04", "memo"])
        try engine.syncCalendar()
        XCTAssertEqual(ids(try engine.snapshot()["events"]), ids(events))
    }

    func testPurgeSparesHistoryCompletedAndExpiresInactiveArchive() throws {
        var now = try testDate("2026-12-01T09:00:00")
        let engine = try makeEngine(clock: { now })
        _ = try engine.execute(command: "updatePref", payload: ["key": "archivePurgeDays", "value": 14])
        _ = try engine.execute(command: "saveEvent", payload: ["id": "done", "title": "Done"])
        _ = try engine.execute(command: "completeEvent", payload: ["id": "done"])
        _ = try engine.execute(command: "saveEvent", payload: ["id": "dropped", "title": "Dropped"])
        _ = try engine.execute(command: "archiveRecord", payload: ["id": "dropped", "kind": "event"])
        now = try testDate("2026-12-02T09:00:00")
        try engine.syncCalendar()
        let rotated = try XCTUnwrap((try engine.snapshot()["events"] as? [[String: Any]])?.first { $0["id"] as? String == "done" })
        XCTAssertEqual(rotated["status"] as? String, "archived")
        XCTAssertEqual(rotated["archivedAt"] as? String, "2026-12-02T09:00:00")
        now = try testDate("2026-12-20T09:00:00")
        try engine.syncCalendar()
        let state = try engine.snapshot()
        let events = try XCTUnwrap(state["events"] as? [[String: Any]])
        XCTAssertEqual(Set(ids(events)), ["done"])
        XCTAssertEqual(try XCTUnwrap(events.first { $0["id"] as? String == "done" })["completedAt"] as? String, "2026-12-01T09:00:00")
        let buckets = try XCTUnwrap(state["buckets"] as? [String: Any])
        XCTAssertEqual(ids(buckets["archiveCompleted"]), ["done"])
        XCTAssertEqual(ids(buckets["archiveRecords"]), [])
    }

    func testArchivingRuleCascadesOnlyOpenInstances() throws {
        var now = try testDate("2026-12-01T09:00:00")
        let engine = try makeEngine(clock: { now })
        _ = try engine.execute(command: "saveRule", payload: ["id": "daily", "title": "Read", "schedule": ["kind": "daily", "time": "08:00"]])
        now = try testDate("2026-12-02T09:00:00")
        try engine.syncCalendar()
        _ = try engine.execute(command: "completeEvent", payload: ["id": "event-daily:2026-12-01"])
        let archived = try engine.execute(command: "archiveRecord", payload: ["id": "daily", "kind": "rule"])
        let buckets = try XCTUnwrap(archived["buckets"] as? [String: Any])
        XCTAssertEqual((archived["rules"] as? [[String: Any]])?.first?["status"] as? String, "archived")
        XCTAssertEqual(Set(ids(buckets["archiveRecords"])), ["daily", "event-daily:2026-12-02"])
        XCTAssertEqual(ids(buckets["archiveCompleted"]), ["event-daily:2026-12-01"])
        XCTAssertEqual(ids(buckets["overviewPending"]), [])
        XCTAssertEqual(ids(buckets["overviewCompleted"]), [])
        let cascade = try XCTUnwrap((archived["events"] as? [[String: Any]])?.first { $0["id"] as? String == "event-daily:2026-12-02" })
        XCTAssertEqual(cascade["status"] as? String, "archived")
        XCTAssertEqual(cascade["completedAt"] as? String, nil)
        XCTAssertEqual(cascade["archivedAt"] as? String, "2026-12-02T09:00:00")
    }

    func testRestoringRuleReopensTodayInstanceAndKeepsEarlierDaysArchived() throws {
        var now = try testDate("2026-12-01T09:00:00")
        let engine = try makeEngine(clock: { now })
        _ = try engine.execute(command: "saveRule", payload: ["id": "daily", "title": "Read", "schedule": ["kind": "daily", "time": "08:00"]])
        now = try testDate("2026-12-02T09:00:00")
        try engine.syncCalendar()
        _ = try engine.execute(command: "archiveRecord", payload: ["id": "daily", "kind": "rule"])
        let restored = try engine.execute(command: "restoreRecord", payload: ["id": "daily", "kind": "rule"])
        let buckets = try XCTUnwrap(restored["buckets"] as? [String: Any])
        XCTAssertEqual((restored["rules"] as? [[String: Any]])?.first?["status"] as? String, "active")
        XCTAssertEqual(ids(buckets["overviewPending"]), ["event-daily:2026-12-02"])
        XCTAssertEqual(ids(buckets["archiveRecords"]), ["event-daily:2026-12-01"])
        XCTAssertEqual(try XCTUnwrap((restored["events"] as? [[String: Any]])?.first { $0["id"] as? String == "event-daily:2026-12-02" })["status"] as? String, "open")
        try engine.syncCalendar()
        let events = try XCTUnwrap(try engine.snapshot()["events"] as? [[String: Any]])
        XCTAssertEqual(events.count, 2)
        XCTAssertEqual(try XCTUnwrap(events.first { $0["id"] as? String == "event-daily:2026-12-02" })["status"] as? String, "open")
    }

    func testRestoringRuleReopensIndividuallySkippedTodayInstance() throws {
        var now = try testDate("2026-12-01T09:00:00")
        let engine = try makeEngine(clock: { now })
        _ = try engine.execute(command: "saveRule", payload: ["id": "daily", "title": "Read", "schedule": ["kind": "daily", "time": "08:00"]])
        now = try testDate("2026-12-02T09:00:00")
        try engine.syncCalendar()
        _ = try engine.execute(command: "archiveRecord", payload: ["id": "event-daily:2026-12-02", "kind": "event"])
        _ = try engine.execute(command: "archiveRecord", payload: ["id": "daily", "kind": "rule"])
        let restored = try engine.execute(command: "restoreRecord", payload: ["id": "daily", "kind": "rule"])
        let buckets = try XCTUnwrap(restored["buckets"] as? [String: Any])
        XCTAssertEqual(ids(buckets["overviewPending"]), ["event-daily:2026-12-02"])
        XCTAssertEqual(ids(buckets["archiveRecords"]), ["event-daily:2026-12-01"])
    }

    func testRestoringOverdueEventExemptsItUntilNextMidnight() throws {
        var now = try testDate("2026-12-03T10:00:00")
        let engine = try makeEngine(clock: { now })
        _ = try engine.execute(command: "saveEvent", payload: ["id": "old", "title": "Old", "dueAt": "2026-12-02"])
        _ = try engine.execute(command: "completeEvent", payload: ["id": "old"])
        let restored = try engine.execute(command: "restoreRecord", payload: ["id": "old", "kind": "event"])
        let event = try XCTUnwrap((restored["events"] as? [[String: Any]])?.first { $0["id"] as? String == "old" })
        XCTAssertEqual(event["status"] as? String, "open")
        XCTAssertEqual(event["reopenedOn"] as? String, "2026-12-03")
        XCTAssertEqual(event["completedAt"] as? String, nil)
        let buckets = try XCTUnwrap(restored["buckets"] as? [String: Any])
        XCTAssertEqual(ids(buckets["overviewPending"]), ["old"])
        XCTAssertEqual(ids(buckets["overdue"]), [])
        now = try testDate("2026-12-04T00:00:00")
        try engine.syncCalendar()
        let nextBuckets = try XCTUnwrap(try engine.snapshot()["buckets"] as? [String: Any])
        XCTAssertEqual(ids(nextBuckets["overdue"]), ["old"])
        XCTAssertEqual(ids(nextBuckets["overviewPending"]), [])
    }

    func testEditingRestoredOverdueEventKeepsExemptionUntilScheduleChanges() throws {
        let engine = try makeEngine()
        _ = try engine.execute(command: "saveEvent", payload: ["id": "old", "title": "Old", "dueAt": "2026-12-02"])
        _ = try engine.execute(command: "archiveRecord", payload: ["id": "old", "kind": "event"])
        _ = try engine.execute(command: "restoreRecord", payload: ["id": "old", "kind": "event"])
        let renamed = try engine.execute(command: "saveEvent", payload: ["id": "old", "title": "Renamed", "dueAt": "2026-12-02"])
        let renamedEvent = try XCTUnwrap((renamed["events"] as? [[String: Any]])?.first { $0["id"] as? String == "old" })
        XCTAssertEqual(renamedEvent["reopenedOn"] as? String, "2026-12-03")
        XCTAssertEqual(renamedEvent["title"] as? String, "Renamed")
        XCTAssertEqual(ids(try XCTUnwrap(renamed["buckets"] as? [String: Any])["overviewPending"]), ["old"])
        XCTAssertEqual(ids(try XCTUnwrap(renamed["buckets"] as? [String: Any])["overdue"]), [])
        let moved = try engine.execute(command: "saveEvent", payload: ["id": "old", "title": "Moved", "dueAt": "2026-12-05"])
        let movedEvent = try XCTUnwrap((moved["events"] as? [[String: Any]])?.first { $0["id"] as? String == "old" })
        XCTAssertEqual(movedEvent["reopenedOn"] as? String, nil)
        let movedBuckets = try XCTUnwrap(moved["buckets"] as? [String: Any])
        XCTAssertEqual(ids(movedBuckets["plansEvents"]), ["old"])
        XCTAssertEqual(ids(movedBuckets["overviewPending"]), [])
        XCTAssertEqual(ids(movedBuckets["overdue"]), [])
        let cleared = try engine.execute(command: "saveEvent", payload: ["id": "old", "title": "Anytime", "dueAt": NSNull()])
        let clearedEvent = try XCTUnwrap((cleared["events"] as? [[String: Any]])?.first { $0["id"] as? String == "old" })
        XCTAssertEqual(clearedEvent["reopenedOn"] as? String, nil)
        XCTAssertEqual(ids(try XCTUnwrap(cleared["buckets"] as? [String: Any])["overviewPending"]), ["old"])
    }

    func testNotificationQueueRecomputesIdempotentlyAcrossEditsAndLifecycle() throws {
        let recorder = NotificationRecorder()
        let engine = try makeEngine(notifications: recorder)
        _ = try engine.execute(command: "saveEvent", payload: ["id": "one", "title": "Standup", "dueAt": "2026-12-03", "reminderLevel": "alert", "remindAt": "2026-12-03T11:00:00"])
        XCTAssertEqual(recorder.latest.map(\.id), ["gboard.event.one.2026-12-03T11:00:00"])
        XCTAssertEqual(recorder.latest.map(\.eventID), ["one"])
        XCTAssertEqual(recorder.latest.map(\.fireAt), [try testDate("2026-12-03T11:00:00")])
        _ = try engine.execute(command: "saveEvent", payload: ["id": "one", "title": "Standup", "dueAt": "2026-12-03", "reminderLevel": "alert", "remindAt": "2026-12-03T12:00:00"])
        XCTAssertEqual(recorder.latest.map(\.id), ["gboard.event.one.2026-12-03T12:00:00"])
        XCTAssertEqual(recorder.latest.map(\.fireAt), [try testDate("2026-12-03T12:00:00")])
        _ = try engine.execute(command: "completeEvent", payload: ["id": "one"])
        XCTAssertEqual(recorder.latest, [])
        _ = try engine.execute(command: "restoreRecord", payload: ["id": "one", "kind": "event"])
        XCTAssertEqual(recorder.latest.map(\.id), ["gboard.event.one.2026-12-03T12:00:00"])
        XCTAssertEqual(recorder.latest.map(\.fireAt), [try testDate("2026-12-03T12:00:00")])
        _ = try engine.execute(command: "archiveRecord", payload: ["id": "one", "kind": "event"])
        XCTAssertEqual(recorder.latest, [])
        _ = try engine.execute(command: "restoreRecord", payload: ["id": "one", "kind": "event"])
        XCTAssertEqual(recorder.latest.map(\.id), ["gboard.event.one.2026-12-03T12:00:00"])
    }

    func testWakeCatchUpDeliversTodaysDueAlertOnceWithoutDuplicates() throws {
        let recorder = NotificationRecorder()
        var now = try testDate("2026-12-03T09:00:00")
        let engine = try makeEngine(clock: { now }, notifications: recorder)
        _ = try engine.execute(command: "saveEvent", payload: ["id": "one", "title": "Standup", "dueAt": "2026-12-03", "reminderLevel": "alert", "remindAt": "2026-12-03T08:30:00"])
        XCTAssertEqual(recorder.latest.map(\.id), ["gboard.event.one.2026-12-03T08:30:00"])
        XCTAssertEqual(recorder.latest.map(\.eventID), ["one"])
        XCTAssertEqual(recorder.latest.map(\.fireAt), [try testDate("2026-12-03T09:00:01")])
        try engine.syncCalendar()
        XCTAssertEqual(recorder.latest.map(\.id), ["gboard.event.one.2026-12-03T08:30:00"])
        XCTAssertEqual(recorder.latest.map(\.fireAt), [try testDate("2026-12-03T09:00:01")])
        now = try testDate("2026-12-03T10:00:00")
        try engine.syncCalendar()
        XCTAssertEqual(recorder.latest.map(\.id), ["gboard.event.one.2026-12-03T08:30:00"])
        XCTAssertEqual(recorder.latest.map(\.fireAt), [try testDate("2026-12-03T10:00:01")])
        now = try testDate("2026-12-04T09:00:00")
        try engine.syncCalendar()
        XCTAssertEqual(recorder.latest, [])
    }

    func testSnoozedReminderComingDueAcrossSleepIsCaughtUpAfterWake() throws {
        let recorder = NotificationRecorder()
        var now = try testDate("2026-12-03T23:50:00")
        let engine = try makeEngine(clock: { now }, notifications: recorder)
        _ = try engine.execute(command: "saveEvent", payload: ["id": "one", "title": "Late meal", "dueAt": "2026-12-03", "reminderLevel": "alert", "remindAt": "2026-12-03T23:55:00"])
        XCTAssertEqual(recorder.latest.map(\.fireAt), [try testDate("2026-12-03T23:55:00")])
        now = try testDate("2026-12-03T23:58:00")
        _ = try engine.execute(command: "snoozeEvent", payload: ["id": "one"])
        XCTAssertEqual(recorder.latest.map(\.id), ["gboard.event.one.2026-12-04T00:13:00"])
        XCTAssertEqual(recorder.latest.map(\.fireAt), [try testDate("2026-12-04T00:13:00")])
        now = try testDate("2026-12-04T09:00:00")
        try engine.syncCalendar()
        XCTAssertEqual(recorder.latest.map(\.id), ["gboard.event.one.2026-12-04T00:13:00"])
        XCTAssertEqual(recorder.latest.map(\.fireAt), [try testDate("2026-12-04T09:00:01")])
        try engine.syncCalendar()
        XCTAssertEqual(recorder.latest.map(\.id), ["gboard.event.one.2026-12-04T00:13:00"])
        XCTAssertEqual(recorder.latest.count, 1)
    }

    func testSilentEventsAndPastReminderDaysStayOutOfQueue() throws {
        let recorder = NotificationRecorder()
        let engine = try makeEngine(notifications: recorder)
        _ = try engine.execute(command: "saveEvent", payload: ["id": "quiet", "title": "Quiet", "dueAt": "2026-12-03"])
        XCTAssertEqual(recorder.latest, [])
        let past = try makeEngine(clock: { Self.fixedDate("2026-12-04T09:00:00") }, notifications: recorder)
        _ = try past.execute(command: "saveEvent", payload: ["id": "stale", "title": "Stale", "dueAt": "2026-12-03", "reminderLevel": "alert", "remindAt": "2026-12-03T11:00:00"])
        XCTAssertEqual(recorder.latest, [])
    }

    func testSnoozeActionWritesClickTimePlusFifteenMinutesAndReschedules() throws {
        let recorder = NotificationRecorder()
        let engine = try makeEngine(clock: { Self.fixedDate("2026-12-03T12:00:00") }, notifications: recorder)
        _ = try engine.execute(command: "saveEvent", payload: ["id": "one", "title": "Standup", "dueAt": "2026-12-03", "reminderLevel": "alert", "remindAt": "2026-12-03T11:00:00"])
        XCTAssertEqual(recorder.latest.map(\.id), ["gboard.event.one.2026-12-03T11:00:00"])
        XCTAssertEqual(recorder.latest.map(\.fireAt), [try testDate("2026-12-03T12:00:01")])
        let snoozed = try engine.execute(command: "snoozeEvent", payload: ["id": "one"])
        let event = try XCTUnwrap((snoozed["events"] as? [[String: Any]])?.first { $0["id"] as? String == "one" })
        XCTAssertEqual(event["remindAt"] as? String, "2026-12-03T12:15:00")
        XCTAssertEqual(recorder.latest.map(\.fireAt), [try testDate("2026-12-03T12:15:00")])
        _ = try engine.execute(command: "saveRule", payload: ["id": "daily", "title": "Read", "schedule": ["kind": "daily", "remindTime": "08:00"], "reminderLevel": "alert"])
        let instance = try engine.execute(command: "snoozeEvent", payload: ["id": "event-daily:2026-12-03"])
        let scheduled = try XCTUnwrap((instance["events"] as? [[String: Any]])?.first { $0["id"] as? String == "event-daily:2026-12-03" })
        XCTAssertEqual(scheduled["remindAt"] as? String, "2026-12-03T12:15:00")
        XCTAssertEqual(scheduled["instanceEdited"] as? Bool, true)
        XCTAssertEqual(recorder.latest.map(\.id), ["gboard.event.event-daily:2026-12-03.2026-12-03T12:15:00", "gboard.event.one.2026-12-03T12:15:00"])
        let rewritten = try engine.execute(command: "saveRule", payload: ["id": "daily", "title": "Read two", "schedule": ["kind": "daily", "remindTime": "09:00"], "reminderLevel": "alert"])
        let isolated = try XCTUnwrap((rewritten["events"] as? [[String: Any]])?.first { $0["id"] as? String == "event-daily:2026-12-03" })
        XCTAssertEqual(isolated["title"] as? String, "Read")
        XCTAssertEqual(isolated["remindAt"] as? String, "2026-12-03T12:15:00")
        XCTAssertEqual(recorder.latest.map(\.fireAt), [try testDate("2026-12-03T12:15:00"), try testDate("2026-12-03T12:15:00")])
    }

    func testNewRuleDefaultsToSilentReminderWithoutNotification() throws {
        let recorder = NotificationRecorder()
        let engine = try makeEngine(notifications: recorder)
        let state = try engine.execute(command: "saveRule", payload: ["id": "daily", "title": "Read", "schedule": ["kind": "daily"]])
        XCTAssertEqual((state["rules"] as? [[String: Any]])?.first?["reminderLevel"] as? String, "silent")
        XCTAssertEqual((state["events"] as? [[String: Any]])?.first?["reminderLevel"] as? String, "silent")
        XCTAssertEqual(recorder.latest, [])
    }

    func testUpdatePrefNeverOverwritesNativeHotkeyCaptureValue() throws {
        let suite = "GboardCoreTests." + UUID().uuidString
        let defaults = UserDefaults(suiteName: suite)!
        defer { defaults.removePersistentDomain(forName: suite) }
        defaults.set(["keyCode": 49, "modifiers": 6144, "label": "⌃⌥ Space"], forKey: "hotkey")
        let engine = try makeEngine(defaults: defaults)
        XCTAssertThrowsError(try engine.execute(command: "updatePref", payload: ["key": "hotkey", "value": "⌘X"]))
        XCTAssertEqual(defaults.dictionary(forKey: "hotkey")?["label"] as? String, "⌃⌥ Space")
        let prefs = try XCTUnwrap(try engine.snapshot()["prefs"] as? [String: Any])
        XCTAssertEqual(prefs["hotkey"] as? String, "⌃⌥ Space")
    }

    private func ids(_ value: Any?) -> [String] {
        (value as? [[String: Any]] ?? []).compactMap { $0["id"] as? String }
    }

    private func testDate(_ value: String) throws -> Date {
        try XCTUnwrap(ISO8601DateFormatter().date(from: value + "Z"))
    }

    private static func fixedDate(_ value: String) -> Date {
        ISO8601DateFormatter().date(from: value + "Z")!
    }

    private func makeEngine(clock: @escaping () -> Date = { BoardEngineTests.fixedDate("2026-12-03T10:00:00") }, defaults: UserDefaults = UserDefaults(suiteName: UUID().uuidString)!, notifications: NotificationClient? = nil) throws -> BoardEngine {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString).appendingPathComponent("gboard.sqlite")
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(secondsFromGMT: 0)!
        return try BoardEngine(databaseURL: url, clock: clock, defaults: defaults, calendar: calendar, notificationClient: notifications)
    }

}

private final class NotificationRecorder: NotificationClient {
    private(set) var batches: [[EventNotification]] = []
    var latest: [EventNotification] { batches.last ?? [] }
    func replacePending(_ notifications: [EventNotification]) { batches.append(notifications) }
}
