import Foundation
import XCTest
@testable import Gboard

final class BoardEngineTests: XCTestCase {
    func testWeeklyRuleForecastAppearsInOverviewButNotPlans() throws {
        let engine = try makeEngine()
        let state = try engine.execute(command: "saveRule", payload: ["id": "weekly", "title": "Read", "schedule": ["kind": "weekly", "weekdays": [5]]])
        let buckets = try XCTUnwrap(state["buckets"] as? [String: Any])
        XCTAssertEqual(ids(buckets["overviewPending"]), ["event-weekly:2026-12-04"])
        XCTAssertEqual(ids(buckets["plansEvents"]), [])
    }

    func testWeeklyRuleEditingRealignsForecast() throws {
        let engine = try makeEngine()
        _ = try engine.execute(command: "saveRule", payload: ["id": "weekly", "title": "Read", "schedule": ["kind": "weekly", "weekdays": [5]]])
        let state = try engine.execute(command: "saveRule", payload: ["id": "weekly", "title": "Write", "schedule": ["kind": "weekly", "weekdays": [6], "time": "09:00"]])
        let buckets = try XCTUnwrap(state["buckets"] as? [String: Any])
        let events = try XCTUnwrap(buckets["overviewPending"] as? [[String: Any]])
        XCTAssertEqual(ids(events), ["event-weekly:2026-12-05"])
        XCTAssertEqual(events.first?["title"] as? String, "Write")
        XCTAssertEqual(events.first?["scheduledAt"] as? String, "2026-12-05T09:00:00")
    }

    func testCompletedEventsSortByTimeAndIDAscending() throws {
        var now = Self.fixedDate("2026-12-03T10:00:00")
        let engine = try makeEngine(clock: { now })
        for id in ["z", "b", "a"] { _ = try engine.execute(command: "saveEvent", payload: ["id": id, "title": id]) }
        _ = try engine.execute(command: "completeEvent", payload: ["id": "z"])
        now = Self.fixedDate("2026-12-03T11:00:00")
        _ = try engine.execute(command: "completeEvent", payload: ["id": "b"])
        let state = try engine.execute(command: "completeEvent", payload: ["id": "a"])
        let buckets = try XCTUnwrap(state["buckets"] as? [String: Any])
        XCTAssertEqual(ids(buckets["overviewCompleted"]), ["z", "a", "b"])
    }

    func testWeeklyForecastLifecycleAcrossDays() throws {
        var now = Self.fixedDate("2026-12-03T10:00:00")
        let engine = try makeEngine(clock: { now })
        var state = try engine.execute(command: "saveRule", payload: ["id": "weekly", "title": "Read", "schedule": ["kind": "weekly", "weekdays": [4, 5, 6]]])
        var buckets = try XCTUnwrap(state["buckets"] as? [String: Any])
        XCTAssertEqual(ids(buckets["overviewPending"]), ["event-weekly:2026-12-03"])
        _ = try engine.execute(command: "completeEvent", payload: ["id": "event-weekly:2026-12-03"])
        state = try engine.execute(command: "syncCalendar", payload: [:])
        buckets = try XCTUnwrap(state["buckets"] as? [String: Any])
        XCTAssertEqual(ids(buckets["overviewPending"]), [])
        now = Self.fixedDate("2026-12-04T10:00:00")
        _ = try engine.execute(command: "syncCalendar", payload: [:])
        _ = try engine.execute(command: "archiveRecord", payload: ["id": "event-weekly:2026-12-04"])
        now = Self.fixedDate("2026-12-05T10:00:00")
        state = try engine.execute(command: "syncCalendar", payload: [:])
        buckets = try XCTUnwrap(state["buckets"] as? [String: Any])
        XCTAssertEqual(ids(buckets["overviewPending"]), ["event-weekly:2026-12-05"])
        state = try engine.execute(command: "archiveRecord", payload: ["kind": "rule", "id": "weekly"])
        buckets = try XCTUnwrap(state["buckets"] as? [String: Any])
        XCTAssertEqual(ids(buckets["overviewPending"]), [])
    }

    func testEventAndTagSurviveReopeningDatabase() throws {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString).appendingPathComponent("gboard.sqlite")
        let defaults = UserDefaults(suiteName: UUID().uuidString)!
        let now = ISO8601DateFormatter().date(from: "2026-12-03T10:00:00Z")!
        let engine = try BoardEngine(databaseURL: url, clock: { now })
        _ = try engine.execute(command: "saveEvent", payload: ["id": "one", "title": "Read"])
        let reopened = try BoardEngine(databaseURL: url, clock: { now })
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

    func testPurgeArchiveClearsBothSectionsAndPreservesActiveWork() throws {
        let engine = try makeEngine()
        _ = try engine.execute(command: "saveRule", payload: ["id": "daily", "title": "Read", "schedule": ["kind": "daily"]])
        _ = try engine.execute(command: "saveRule", payload: ["id": "old", "title": "Old", "schedule": ["kind": "daily"]])
        _ = try engine.execute(command: "saveEvent", payload: ["id": "future", "title": "Future", "dueAt": "2026-12-06"])
        _ = try engine.execute(command: "saveEvent", payload: ["id": "stale", "title": "Stale", "dueAt": "2026-12-02"])
        _ = try engine.execute(command: "completeEvent", payload: ["id": "stale"])
        _ = try engine.execute(command: "completeEvent", payload: ["id": "event-old:2026-12-03"])
        _ = try engine.execute(command: "saveEvent", payload: ["id": "dropped", "title": "Dropped"])
        _ = try engine.execute(command: "archiveRecord", payload: ["id": "dropped", "kind": "event"])
        _ = try engine.execute(command: "archiveRecord", payload: ["id": "event-daily:2026-12-03", "kind": "event"])
        _ = try engine.execute(command: "archiveRecord", payload: ["id": "old", "kind": "rule"])

        let state = try engine.execute(command: "purgeArchive", payload: [:])
        let buckets = try XCTUnwrap(state["buckets"] as? [String: Any])
        XCTAssertEqual(ids(buckets["archiveRecords"]), [])
        XCTAssertEqual(ids(buckets["archiveCompleted"]), [])
        XCTAssertEqual(ids(buckets["overviewPending"]), ["future"])
        XCTAssertEqual(ids(buckets["overviewCompleted"]), ["event-old:2026-12-03"])
        _ = try engine.execute(command: "syncCalendar", payload: [:])
        let after = try engine.snapshot()
        XCTAssertEqual(Set(ids(after["events"])), ["future", "event-old:2026-12-03"])
        let daily = try XCTUnwrap((after["rules"] as? [[String: Any]])?.first { $0["id"] as? String == "daily" })
        XCTAssertEqual(daily["status"] as? String, "active")
        XCTAssertEqual(daily["skippedDays"] as? [String], ["2026-12-03"])
        let kept = try XCTUnwrap((after["events"] as? [[String: Any]])?.first { $0["id"] as? String == "event-old:2026-12-03" })
        XCTAssertEqual(kept["status"] as? String, "completed")
        XCTAssertNil(kept["ruleId"] as? String)
    }

    func testPurgeArchiveOnEmptyArchiveIsIdempotentSuccess() throws {
        let engine = try makeEngine()
        _ = try engine.execute(command: "saveRule", payload: ["id": "daily", "title": "Read", "schedule": ["kind": "daily"]])
        let state = try engine.execute(command: "purgeArchive", payload: [:])
        let buckets = try XCTUnwrap(state["buckets"] as? [String: Any])
        XCTAssertEqual(ids(buckets["archiveRecords"]), [])
        XCTAssertEqual(ids(buckets["archiveCompleted"]), [])
        XCTAssertEqual(ids(buckets["overviewPending"]), ["event-daily:2026-12-03"])
        XCTAssertEqual(Set(ids(state["events"])), ["event-daily:2026-12-03"])
        let again = try engine.execute(command: "purgeArchive", payload: [:])
        XCTAssertEqual(Set(ids(again["events"])), ["event-daily:2026-12-03"])
        XCTAssertEqual(((again["rules"] as? [[String: Any]])?.first?["status"] as? String), "active")
    }

    func testPurgeArchiveRotatesYesterdayCompletedEventBeforePurgingIt() throws {
        var now = try testDate("2026-12-02T10:00:00")
        let engine = try makeEngine(clock: { now })
        _ = try engine.execute(command: "saveEvent", payload: ["id": "done", "title": "Done", "dueAt": "2026-12-02"])
        _ = try engine.execute(command: "completeEvent", payload: ["id": "done"])
        now = try testDate("2026-12-03T10:00:00")
        let state = try engine.execute(command: "purgeArchive", payload: [:])
        XCTAssertEqual(Set(ids(state["events"])), [])
        let buckets = try XCTUnwrap(state["buckets"] as? [String: Any])
        XCTAssertEqual(ids(buckets["archiveCompleted"]), [])
    }

    func testOverviewAndOverdueRespectPreciseAndAllDayDeadlines() throws {
        let engine = try makeEngine()
        _ = try engine.execute(command: "saveEvent", payload: ["id": "all-day", "title": "All day", "dueAt": "2026-12-03"])
        _ = try engine.execute(command: "saveEvent", payload: ["id": "at-boundary", "title": "Boundary", "dueAt": "2026-12-03T10:00:00"])
        _ = try engine.execute(command: "saveEvent", payload: ["id": "past", "title": "Past", "dueAt": "2026-12-03T09:59:59"])
        _ = try engine.execute(command: "saveEvent", payload: ["id": "future", "title": "Future", "dueAt": "2026-12-04"])
        let buckets = try XCTUnwrap(try engine.snapshot()["buckets"] as? [String: Any])
        XCTAssertEqual((buckets["overviewPending"] as? [[String: Any]])?.compactMap { $0["id"] as? String }, ["all-day", "at-boundary", "future"])
        XCTAssertEqual((buckets["overdue"] as? [[String: Any]])?.compactMap { $0["id"] as? String }, ["past"])
        XCTAssertEqual((buckets["plansEvents"] as? [[String: Any]])?.compactMap { $0["id"] as? String }, ["future"])
    }

    func testTagMigrationSurvivesEngineReopening() throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        let suite = "GboardCoreTests." + UUID().uuidString
        let defaults = UserDefaults(suiteName: suite)!
        defer { defaults.removePersistentDomain(forName: suite); try? FileManager.default.removeItem(at: directory) }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(secondsFromGMT: 0)!
        let now = ISO8601DateFormatter().date(from: "2026-12-03T10:00:00Z")!
        let url = directory.appendingPathComponent("gboard.sqlite")
        do {
            let engine = try BoardEngine(databaseURL: url, clock: { now }, archivePurgeDays: { defaults.integer(forKey: "archivePurgeDays") }, calendar: calendar)
            _ = try engine.execute(command: "upsertTag", payload: ["id": "default", "color": "#123456", "icon": "book"])
            _ = try engine.execute(command: "upsertTag", payload: ["id": "reading", "color": "#34C759", "icon": "book"])
            _ = try engine.execute(command: "saveEvent", payload: ["id": "one", "title": "Read", "tagId": "reading"])
            _ = try engine.execute(command: "saveRule", payload: ["id": "daily", "title": "Daily", "tagId": "reading", "schedule": ["kind": "daily"]])
            _ = try engine.execute(command: "deleteTag", payload: ["id": "reading"])
            XCTAssertThrowsError(try engine.execute(command: "deleteTag", payload: ["id": "default"]))
        }
        let reopened = try BoardEngine(databaseURL: url, clock: { now },  calendar: calendar)
        let state = try reopened.snapshot()
        let tags = try XCTUnwrap(state["tags"] as? [[String: Any]])
        XCTAssertEqual(ids(tags), ["default"])
        XCTAssertEqual(tags.first?["color"] as? String, "#123456")
        XCTAssertEqual(tags.first?["icon"] as? String, "circle")
        let events = try XCTUnwrap(state["events"] as? [[String: Any]])
        for id in ["one", "event-daily:2026-12-03"] {
            let event = try XCTUnwrap(events.first { $0["id"] as? String == id }, "missing Event \(id) after reopening")
            XCTAssertEqual(event["tagId"] as? String, "default", "Tag for Event \(id) after reopening")
        }
        XCTAssertEqual((state["rules"] as? [[String: Any]])?.first?["tagId"] as? String, "default")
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
        let engine = try BoardEngine(databaseURL: url, clock: { now }, archivePurgeDays: { defaults.integer(forKey: "archivePurgeDays") }, calendar: calendar)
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
        let reopened = try BoardEngine(databaseURL: url, clock: { now },  calendar: calendar)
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

    func testOverviewPendingGroupsTodayAnytimeAndFutureTiersInOrder() throws {
        var now = try testDate("2026-12-03T08:30:00")
        let engine = try makeEngine(clock: { now })
        _ = try engine.execute(command: "saveRule", payload: ["id": "daily", "title": "Standup", "schedule": ["kind": "daily", "time": "14:00"]])
        _ = try engine.execute(command: "saveEvent", payload: ["id": "early", "title": "Early", "dueAt": "2026-12-03T09:00:00"])
        _ = try engine.execute(command: "saveEvent", payload: ["id": "older", "title": "Older"])
        now = try testDate("2026-12-03T08:31:00")
        _ = try engine.execute(command: "saveEvent", payload: ["id": "newer", "title": "Newer"])
        _ = try engine.execute(command: "saveEvent", payload: ["id": "in3days", "title": "Later", "dueAt": "2026-12-06"])
        _ = try engine.execute(command: "saveEvent", payload: ["id": "in1day", "title": "Soon", "dueAt": "2026-12-04"])
        _ = try engine.execute(command: "saveEvent", payload: ["id": "reopened", "title": "Reopened", "dueAt": "2026-12-03T15:00:00"])
        _ = try engine.execute(command: "completeEvent", payload: ["id": "reopened"])
        now = try testDate("2026-12-03T16:00:00")
        _ = try engine.execute(command: "restoreRecord", payload: ["id": "reopened", "kind": "event"])
        // 拨回当日早晨，保证 09:00 的到期事件在快照里仍未过期
        now = try testDate("2026-12-03T08:45:00")
        let buckets = try XCTUnwrap(try engine.snapshot()["buckets"] as? [String: Any])
        XCTAssertEqual(ids(buckets["overviewPending"]), ["early", "event-daily:2026-12-03", "reopened", "newer", "older", "in1day", "in3days"])
        XCTAssertEqual(ids(buckets["plansEvents"]), ["in1day", "in3days"])
        XCTAssertEqual(ids(buckets["overviewCompleted"]), [])
        XCTAssertEqual(ids(buckets["overdue"]), [])
    }

    func testCompletingFutureEventLandsInTodayCompletedAndCancelsItsReminder() throws {
        let recorder = NotificationRecorder()
        let engine = try makeEngine(notifications: recorder)
        _ = try engine.execute(command: "saveEvent", payload: ["id": "soon", "title": "Soon", "dueAt": "2026-12-06", "reminderLevel": "alert", "remindAt": "2026-12-06T09:00:00"])
        XCTAssertEqual(recorder.latest.map(\.id), ["gboard.event.soon.2026-12-06T09:00:00"])
        var buckets = try XCTUnwrap(try engine.snapshot()["buckets"] as? [String: Any])
        XCTAssertEqual(ids(buckets["plansEvents"]), ["soon"])
        XCTAssertEqual(ids(buckets["overviewPending"]), ["soon"])
        let state = try engine.execute(command: "completeEvent", payload: ["id": "soon"])
        let event = try XCTUnwrap((state["events"] as? [[String: Any]])?.first { $0["id"] as? String == "soon" })
        XCTAssertEqual(event["status"] as? String, "completed")
        XCTAssertEqual(event["completedAt"] as? String, "2026-12-03T10:00:00")
        buckets = try XCTUnwrap(state["buckets"] as? [String: Any])
        XCTAssertEqual(ids(buckets["overviewCompleted"]), ["soon"])
        XCTAssertEqual(ids(buckets["overviewPending"]), [])
        XCTAssertEqual(ids(buckets["plansEvents"]), [])
        XCTAssertEqual(recorder.latest, [])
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
        XCTAssertEqual(try bucketIds().pending, ["ddl"])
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
        let defaults = UserDefaults(suiteName: UUID().uuidString)!
        defaults.set(14, forKey: "archivePurgeDays")
        let engine = try makeEngine(clock: { now }, defaults: defaults)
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
        XCTAssertEqual(ids(movedBuckets["overviewPending"]), ["old"])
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

    func testOrdinarySyncNeverReissuesTodaysDueReminderWhileWakeCatchUpFlagsIt() throws {
        let recorder = NotificationRecorder()
        var now = try testDate("2026-12-03T09:00:00")
        let engine = try makeEngine(clock: { now }, notifications: recorder)
        _ = try engine.execute(command: "saveEvent", payload: ["id": "one", "title": "Standup", "dueAt": "2026-12-03", "reminderLevel": "alert", "remindAt": "2026-12-03T08:30:00"])
        XCTAssertEqual(recorder.latest.map(\.id), ["gboard.event.one.2026-12-03T08:30:00"])
        XCTAssertEqual(recorder.latest.map(\.eventID), ["one"])
        XCTAssertEqual(recorder.latest.map(\.fireAt), [try testDate("2026-12-03T08:30:00")])
        XCTAssertEqual(recorder.latest.map(\.wakeCatchUp), [false])
        try engine.syncCalendar()
        XCTAssertEqual(recorder.latest.map(\.id), ["gboard.event.one.2026-12-03T08:30:00"])
        XCTAssertEqual(recorder.latest.map(\.wakeCatchUp), [false])
        try engine.catchUpAfterWake()
        XCTAssertEqual(recorder.latest.map(\.id), ["gboard.event.one.2026-12-03T08:30:00"])
        XCTAssertEqual(recorder.latest.map(\.fireAt), [try testDate("2026-12-03T09:00:01")])
        XCTAssertEqual(recorder.latest.map(\.wakeCatchUp), [true])
        now = try testDate("2026-12-03T10:00:00")
        try engine.syncCalendar()
        XCTAssertEqual(recorder.latest.map(\.id), ["gboard.event.one.2026-12-03T08:30:00"])
        XCTAssertEqual(recorder.latest.map(\.wakeCatchUp), [false])
        try engine.catchUpAfterWake()
        XCTAssertEqual(recorder.latest.map(\.id), ["gboard.event.one.2026-12-03T08:30:00"])
        XCTAssertEqual(recorder.latest.map(\.fireAt), [try testDate("2026-12-03T10:00:01")])
        XCTAssertEqual(recorder.latest.map(\.wakeCatchUp), [true])
        now = try testDate("2026-12-04T09:00:00")
        try engine.syncCalendar()
        XCTAssertEqual(recorder.latest, [])
        try engine.catchUpAfterWake()
        XCTAssertEqual(recorder.latest, [])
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

    func testNewRuleDefaultsToSilentReminderWithoutNotification() throws {
        let recorder = NotificationRecorder()
        let engine = try makeEngine(notifications: recorder)
        let state = try engine.execute(command: "saveRule", payload: ["id": "daily", "title": "Read", "schedule": ["kind": "daily"]])
        XCTAssertEqual((state["rules"] as? [[String: Any]])?.first?["reminderLevel"] as? String, "silent")
        XCTAssertEqual((state["events"] as? [[String: Any]])?.first?["reminderLevel"] as? String, "silent")
        XCTAssertEqual(recorder.latest, [])
    }

    private func ids(_ value: Any?) -> [String] {
        (value as? [[String: Any]] ?? []).compactMap { $0["id"] as? String }
    }

    // ADR-0006：相同请求重复送达（回复丢失后的同身份重试）必须只保留一条记录
    func testDuplicateSaveEventDeliveryKeepsOneRecordWithFinalFieldsAndOneReminder() throws {
        let recorder = NotificationRecorder()
        let engine = try makeEngine(notifications: recorder)
        let payload: [String: Any] = ["event": ["id": "one", "title": "Read", "note": "carefully", "tagId": "default", "kind": "adhoc", "dueAt": "2026-12-04T08:30:00", "reminderLevel": "alert", "remindAt": "2026-12-04T08:00:00"]]
        _ = try engine.execute(command: "saveEvent", payload: payload)
        let state = try engine.execute(command: "saveEvent", payload: payload)
        let events = try XCTUnwrap(state["events"] as? [[String: Any]])
        XCTAssertEqual(events.count, 1)
        XCTAssertEqual(events.first?["title"] as? String, "Read")
        XCTAssertEqual(events.first?["note"] as? String, "carefully")
        XCTAssertEqual(events.first?["dueAt"] as? String, "2026-12-04T08:30:00")
        XCTAssertEqual(events.first?["remindAt"] as? String, "2026-12-04T08:00:00")
        let reminders = recorder.latest.filter { $0.eventID == "one" }
        XCTAssertEqual(reminders.map(\.id), ["gboard.event.one.2026-12-04T08:00:00"])
    }

    func testDuplicateSaveRuleDeliveryKeepsOneRuleOneInstanceAndOneReminder() throws {
        let recorder = NotificationRecorder()
        let engine = try makeEngine(notifications: recorder)
        let payload: [String: Any] = ["rule": ["id": "daily", "title": "Read", "tagId": "default", "schedule": ["kind": "daily", "time": "08:00", "remindTime": "07:30"], "reminderLevel": "alert"]]
        _ = try engine.execute(command: "saveRule", payload: payload)
        let state = try engine.execute(command: "saveRule", payload: payload)
        XCTAssertEqual(ids(state["rules"]), ["daily"])
        XCTAssertEqual(ids(state["events"]), ["event-daily:2026-12-03"])
        XCTAssertEqual(recorder.latest.filter { $0.eventID == "event-daily:2026-12-03" }.map(\.id), ["gboard.event.event-daily:2026-12-03.2026-12-03T07:30:00"])
    }

    // ADR-0006：删除的重复送达以终态幂等——已删除即达成目标状态，不得误报失败
    func testDuplicateDeleteTagDeliveryReassignsRulesAndEventsToDefaultAndStaysIdempotent() throws {
        let engine = try makeEngine()
        _ = try engine.execute(command: "upsertTag", payload: ["id": "reading", "color": "#34C759", "icon": "book"])
        _ = try engine.execute(command: "saveRule", payload: ["id": "daily", "title": "Read", "tagId": "reading", "schedule": ["kind": "daily"]])
        _ = try engine.execute(command: "saveEvent", payload: ["id": "one", "title": "Note", "tagId": "reading"])
        let first = try engine.execute(command: "deleteTag", payload: ["id": "reading"])
        XCTAssertEqual(ids(first["tags"]), ["default"])
        XCTAssertEqual((first["rules"] as? [[String: Any]])?.first?["tagId"] as? String, "default")
        XCTAssertEqual((first["events"] as? [[String: Any]])?.first?["tagId"] as? String, "default")
        let duplicate = try engine.execute(command: "deleteTag", payload: ["id": "reading"])
        XCTAssertEqual(ids(duplicate["tags"]), ["default"])
        XCTAssertEqual(ids(duplicate["rules"]), ["daily"])
        let reboundEvents = try XCTUnwrap(duplicate["events"] as? [[String: Any]])
        XCTAssertEqual(reboundEvents.count, 2)
        XCTAssertTrue(reboundEvents.allSatisfy { $0["tagId"] as? String == "default" })
        XCTAssertThrowsError(try engine.execute(command: "deleteTag", payload: ["id": "default"]))
    }

    // ADR-0006：Tag 创建/换色/换图标的重复送达只保留一条且为最终字段
    func testDuplicateUpsertTagDeliveryKeepsOneTagWithFinalColorAndIcon() throws {
        let engine = try makeEngine()
        let payload: [String: Any] = ["tag": ["id": "reading", "color": "#34C759", "icon": "book"]]
        _ = try engine.execute(command: "upsertTag", payload: payload)
        let state = try engine.execute(command: "upsertTag", payload: payload)
        let tags = try XCTUnwrap(state["tags"] as? [[String: Any]])
        XCTAssertEqual(ids(tags), ["default", "reading"])
        let reading = try XCTUnwrap(tags.first { $0["id"] as? String == "reading" })
        XCTAssertEqual(reading["color"] as? String, "#34C759")
        XCTAssertEqual(reading["icon"] as? String, "book")
        let recolored = try engine.execute(command: "upsertTag", payload: ["tag": ["id": "reading", "color": "#FF9500", "icon": "bookmark"]])
        let tagsAfter = try XCTUnwrap(recolored["tags"] as? [[String: Any]])
        XCTAssertEqual(tagsAfter.count, 2)
        let updated = try XCTUnwrap(tagsAfter.first { $0["id"] as? String == "reading" })
        XCTAssertEqual(updated["color"] as? String, "#FF9500")
        XCTAssertEqual(updated["icon"] as? String, "bookmark")
    }

    // ADR-0006：saveRule 重复送达不重复生成 Scheduled Event、不覆盖已单独编辑的实例，未编辑实例的提醒与最新规则一致
    func testDuplicateSaveRuleDeliveryPreservesEditedInstanceAndRealignsUneditedReminder() throws {
        let recorder = NotificationRecorder()
        var now = try testDate("2026-12-03T06:00:00")
        let engine = try makeEngine(clock: { now }, notifications: recorder)
        _ = try engine.execute(command: "saveRule", payload: ["rule": ["id": "daily", "title": "Read", "tagId": "default", "schedule": ["kind": "daily", "remindTime": "06:30"], "reminderLevel": "alert"]])
        let instanceID = "event-daily:2026-12-03"
        _ = try engine.execute(command: "saveEvent", payload: ["event": ["id": instanceID, "title": "Edited by hand"]])
        now = try testDate("2026-12-04T06:00:00")
        let payload: [String: Any] = ["rule": ["id": "daily", "title": "Read again", "tagId": "default", "schedule": ["kind": "daily", "remindTime": "07:00"], "reminderLevel": "alert"]]
        _ = try engine.execute(command: "saveRule", payload: payload)
        let state = try engine.execute(command: "saveRule", payload: payload)
        XCTAssertEqual(ids(state["rules"]), ["daily"])
        let events = try XCTUnwrap(state["events"] as? [[String: Any]])
        XCTAssertEqual(events.count, 2)
        let edited = try XCTUnwrap(events.first { $0["id"] as? String == instanceID })
        XCTAssertEqual(edited["title"] as? String, "Edited by hand")
        XCTAssertEqual(edited["instanceEdited"] as? Bool, true)
        XCTAssertEqual(edited["remindAt"] as? String, "2026-12-03T06:30:00")
        let realigned = try XCTUnwrap(events.first { $0["id"] as? String == "event-daily:2026-12-04" })
        XCTAssertEqual(realigned["title"] as? String, "Read again")
        XCTAssertEqual(realigned["remindAt"] as? String, "2026-12-04T07:00:00")
        // 已编辑实例保留自己的旧提醒时刻（其过去日期的提醒按既有规则移出队列），未编辑实例与最新规则一致
        XCTAssertEqual(recorder.latest.map(\.id), ["gboard.event.event-daily:2026-12-04.2026-12-04T07:00:00"])
    }

    func testDuplicateDeliveryWithConflictingPayloadsKeepsTheLastAuthoritativeWrite() throws {
        let engine = try makeEngine()
        _ = try engine.execute(command: "saveEvent", payload: ["event": ["id": "one", "title": "First"]])
        let state = try engine.execute(command: "saveEvent", payload: ["event": ["id": "one", "title": "Second"]])
        let events = try XCTUnwrap(state["events"] as? [[String: Any]])
        XCTAssertEqual(events.count, 1)
        XCTAssertEqual(events.first?["title"] as? String, "Second")
    }

    // ADR-0006：打卡/清理的重复送达不被原生吞掉——已完成的重复 completeEvent 报显式失败且不改写首次结果，
    // 已删除的重复 purgeRecord 报显式失败且保持删除。WebUI 侧因此必须先核对权威数据再重发。
    func testDuplicateCompleteAndPurgeDeliveriesReportExplicitFailureAndPreserveFirstOutcome() throws {
        let engine = try makeEngine()
        _ = try engine.execute(command: "saveEvent", payload: ["id": "one", "title": "One"])
        let first = try engine.execute(command: "completeEvent", payload: ["id": "one"])
        let completed = try XCTUnwrap((first["events"] as? [[String: Any]])?.first { $0["id"] as? String == "one" })
        XCTAssertEqual(completed["status"] as? String, "completed")
        let firstStamp = try XCTUnwrap(completed["completedAt"] as? String)

        XCTAssertThrowsError(try engine.execute(command: "completeEvent", payload: ["id": "one"]))
        let afterDuplicate = try XCTUnwrap((try engine.snapshot()["events"] as? [[String: Any]])?.first { $0["id"] as? String == "one" })
        XCTAssertEqual(afterDuplicate["status"] as? String, "completed")
        XCTAssertEqual(afterDuplicate["completedAt"] as? String, firstStamp)

        _ = try engine.execute(command: "saveEvent", payload: ["id": "two", "title": "Two"])
        _ = try engine.execute(command: "archiveRecord", payload: ["id": "two", "kind": "event"])
        _ = try engine.execute(command: "purgeRecord", payload: ["id": "two", "kind": "event"])
        XCTAssertThrowsError(try engine.execute(command: "purgeRecord", payload: ["id": "two", "kind": "event"]))
        XCTAssertFalse(ids(try engine.snapshot()["events"]).contains("two"))
    }

    // ADR-0006：恢复/停用的重复送达报显式失败且不改写首次结果——已恢复的记录保持 open 且无 completedAt，
    // 已停用的 Rule 保持 archived 且关联实例级联不变。WebUI 侧因此必须先核对权威数据再重发。
    func testDuplicateRestoreAndArchiveDeliveriesReportExplicitFailureAndPreserveFirstOutcome() throws {
        let engine = try makeEngine()
        _ = try engine.execute(command: "saveEvent", payload: ["id": "one", "title": "One"])
        _ = try engine.execute(command: "completeEvent", payload: ["id": "one"])
        let restored = try engine.execute(command: "restoreRecord", payload: ["id": "one", "kind": "event"])
        XCTAssertEqual(try XCTUnwrap((restored["events"] as? [[String: Any]])?.first { $0["id"] as? String == "one" })["status"] as? String, "open")
        XCTAssertThrowsError(try engine.execute(command: "restoreRecord", payload: ["id": "one", "kind": "event"]))
        let afterDuplicate = try XCTUnwrap((try engine.snapshot()["events"] as? [[String: Any]])?.first { $0["id"] as? String == "one" })
        XCTAssertEqual(afterDuplicate["status"] as? String, "open")
        XCTAssertNil(afterDuplicate["completedAt"] as? String)

        _ = try engine.execute(command: "saveRule", payload: ["id": "daily", "title": "Read", "schedule": ["kind": "daily", "time": "08:00"]])
        let archived = try engine.execute(command: "archiveRecord", payload: ["id": "daily", "kind": "rule"])
        XCTAssertEqual(try XCTUnwrap((archived["rules"] as? [[String: Any]])?.first { $0["id"] as? String == "daily" })["status"] as? String, "archived")
        XCTAssertThrowsError(try engine.execute(command: "archiveRecord", payload: ["id": "daily", "kind": "rule"]))
        let snapshot = try engine.snapshot()
        let daily = try XCTUnwrap((snapshot["rules"] as? [[String: Any]])?.first { $0["id"] as? String == "daily" })
        XCTAssertEqual(daily["status"] as? String, "archived")
        let cascaded = try XCTUnwrap((snapshot["events"] as? [[String: Any]])?.filter { ($0["ruleId"] as? String) == "daily" })
        XCTAssertEqual(cascaded.count, 1)
        XCTAssertTrue(cascaded.allSatisfy { ($0["status"] as? String) == "archived" })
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
        return try BoardEngine(databaseURL: url, clock: clock, archivePurgeDays: { defaults.integer(forKey: "archivePurgeDays") }, calendar: calendar, notificationClient: notifications)
    }

}

private final class NotificationRecorder: NotificationClient {
    private(set) var batches: [[EventNotification]] = []
    var latest: [EventNotification] { batches.last ?? [] }
    func replacePending(_ notifications: [EventNotification]) { batches.append(notifications) }
}
