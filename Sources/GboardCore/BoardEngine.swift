import Foundation
import GRDB

public struct EventNotification: Equatable {
    public let id: String
    public let eventID: String
    public let title: String
    public let note: String
    public let fireAt: Date

    public init(id: String, eventID: String, title: String, note: String, fireAt: Date) {
        self.id = id
        self.eventID = eventID
        self.title = title
        self.note = note
        self.fireAt = fireAt
    }
}

public protocol NotificationClient: AnyObject {
    func replacePending(_ notifications: [EventNotification])
}

public final class BoardEngine {
    private let database: DatabaseQueue
    private let clock: () -> Date
    private let defaults: UserDefaults
    private let calendar: Calendar
    private let notificationClient: NotificationClient?
    private let lock = NSRecursiveLock()
    private static let palette = ["#34C759", "#3898FF", "#E5A910", "#FF5A5F", "#BF5AF2", "#FF9F0A", "#30B0C7", "#FF375F", "#64D2FF", "#5E5CE6", "#8E8E93"]
    private static let columns: [String: [(String, String)]] = [
        "tags": [("id", "id"), ("color", "color"), ("icon", "icon")],
        "rules": [("id", "id"), ("title", "title"), ("tagId", "tag_id"), ("defaultNote", "default_note"), ("reminderLevel", "reminder_level"), ("status", "status"), ("skippedDays", "skipped_days"), ("createdAt", "created_at"), ("archivedAt", "archived_at")],
        "events": [("id", "id"), ("kind", "kind"), ("ruleId", "rule_id"), ("title", "title"), ("tagId", "tag_id"), ("note", "note"), ("dueAt", "due_at"), ("scheduledAt", "scheduled_at"), ("remindAt", "remind_at"), ("reminderLevel", "reminder_level"), ("status", "status"), ("instanceEdited", "instance_edited"), ("reopenedOn", "reopened_on"), ("completedAt", "completed_at"), ("archivedAt", "archived_at"), ("createdAt", "created_at")]
    ]

    public init(databaseURL: URL, clock: @escaping () -> Date = Date.init, defaults: UserDefaults = .standard, calendar: Calendar = .current, notificationClient: NotificationClient? = nil) throws {
        self.clock = clock
        self.defaults = defaults
        self.calendar = calendar
        self.notificationClient = notificationClient
        try FileManager.default.createDirectory(at: databaseURL.deletingLastPathComponent(), withIntermediateDirectories: true)
        var configuration = Configuration()
        configuration.prepareDatabase { db in
            try db.execute(sql: "PRAGMA foreign_keys = ON")
            try db.execute(sql: "PRAGMA journal_mode = WAL")
        }
        database = try DatabaseQueue(path: databaseURL.path, configuration: configuration)
        var migrator = DatabaseMigrator()
        migrator.registerMigration("board-v1") { db in
            try db.execute(sql: """
                CREATE TABLE tags (
                    id TEXT PRIMARY KEY NOT NULL,
                    color TEXT NOT NULL,
                    icon TEXT NOT NULL,
                    sort_order INTEGER NOT NULL,
                    created_at TEXT NOT NULL
                );
                CREATE TABLE rules (
                    id TEXT PRIMARY KEY NOT NULL,
                    title TEXT NOT NULL CHECK(length(trim(title)) > 0),
                    tag_id TEXT NOT NULL REFERENCES tags(id),
                    default_note TEXT NOT NULL DEFAULT '',
                    schedule_kind TEXT NOT NULL CHECK(schedule_kind IN ('daily','weekly')),
                    schedule_weekdays TEXT NOT NULL DEFAULT '[]',
                    schedule_time TEXT,
                    remind_time TEXT,
                    reminder_level TEXT NOT NULL CHECK(reminder_level IN ('silent','alert')),
                    skipped_days TEXT NOT NULL DEFAULT '[]',
                    status TEXT NOT NULL CHECK(status IN ('active','archived')),
                    created_at TEXT NOT NULL,
                    archived_at TEXT
                );
                CREATE TABLE events (
                    id TEXT PRIMARY KEY NOT NULL,
                    kind TEXT NOT NULL CHECK(kind IN ('scheduled','adhoc')),
                    rule_id TEXT REFERENCES rules(id) ON DELETE SET NULL,
                    title TEXT NOT NULL CHECK(length(trim(title)) > 0),
                    tag_id TEXT NOT NULL REFERENCES tags(id),
                    note TEXT NOT NULL DEFAULT '',
                    due_at TEXT,
                    scheduled_at TEXT,
                    remind_at TEXT,
                    reminder_level TEXT NOT NULL CHECK(reminder_level IN ('silent','alert')),
                    status TEXT NOT NULL CHECK(status IN ('open','completed','archived')),
                    instance_edited INTEGER NOT NULL DEFAULT 0,
                    reopened_on TEXT,
                    completed_at TEXT,
                    archived_at TEXT,
                    created_at TEXT NOT NULL
                );
                CREATE UNIQUE INDEX events_rule_day ON events(rule_id, substr(scheduled_at,1,10)) WHERE rule_id IS NOT NULL;
                CREATE INDEX events_status ON events(status);
                CREATE TRIGGER protect_default_tag BEFORE DELETE ON tags WHEN OLD.id = 'default' BEGIN SELECT RAISE(ABORT, 'default tag is protected'); END;
                """)
            try db.execute(sql: "INSERT INTO tags (id,color,icon,sort_order,created_at) VALUES ('default','#8E8E93','circle',0,?)", arguments: ["1970-01-01T00:00:00"])
        }
        migrator.registerMigration("calendar-v1") { db in
            try db.execute(sql: "CREATE TABLE board_state (id INTEGER PRIMARY KEY CHECK(id=1), last_sync_day TEXT NOT NULL)")
        }
        try migrator.migrate(database)
        defaults.register(defaults: ["hotkey": "⌃⌥ Space", "displayAnchor": "常驻显示器", "archivePurgeDays": 0, "theme": "system", "launchAtLogin": false, "tagPaletteColors": Self.palette])
        try syncCalendar()
    }

    public func execute(command: String, payload: [String: Any] = [:]) throws -> [String: Any] {
        lock.lock()
        defer { lock.unlock() }
        switch command {
        case "bootstrap": try syncCalendar()
        case "upsertTag":
            try database.write { db in
                let input = payload["tag"] as? [String: Any] ?? payload
                let id = input["id"] as? String ?? UUID().uuidString
                guard !id.isEmpty else { throw failure("A Tag ID is required") }
                let old = try record(db, table: "tags", id: id)
                let color = try color(input["color"] ?? old?["color"])
                let icon = id == "default" ? "circle" : input["icon"] as? String ?? old?["icon"] as? String ?? "circle"
                guard !icon.isEmpty else { throw failure("A Tag icon is required") }
                let sortOrder = try Int.fetchOne(db, sql: "SELECT COALESCE(MAX(sort_order),0)+1 FROM tags") ?? 1
                try db.execute(sql: "INSERT INTO tags (id,color,icon,sort_order,created_at) VALUES (?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET color=excluded.color,icon=excluded.icon", arguments: [id, color, icon, id == "default" ? 0 : sortOrder, timestamp(clock())])
            }
        case "deleteTag":
            try database.write { db in
                let id = try identifier(payload)
                guard id != "default" else { throw failure("The default Tag is protected") }
                guard try record(db, table: "tags", id: id) != nil else { throw failure("Tag not found") }
                try db.execute(sql: "UPDATE rules SET tag_id='default' WHERE tag_id=?", arguments: [id])
                try db.execute(sql: "UPDATE events SET tag_id='default' WHERE tag_id=?", arguments: [id])
                try db.execute(sql: "DELETE FROM tags WHERE id=?", arguments: [id])
            }
        case "saveRule":
            try database.write { db in
                let input = payload["rule"] as? [String: Any] ?? payload
                let id = input["id"] as? String ?? UUID().uuidString
                guard !id.isEmpty else { throw failure("A Rule ID is required") }
                var rule = try record(db, table: "rules", id: id) ?? ["id": id, "status": "active", "createdAt": timestamp(clock()), "skippedDays": [String]()]
                rule["title"] = try title(input["title"] ?? rule["title"])
                rule["tagId"] = input["tagId"] as? String ?? rule["tagId"] as? String ?? "default"
                try validateTag(db, id: rule["tagId"] as! String)
                rule["defaultNote"] = input["defaultNote"] as? String ?? input["note"] as? String ?? rule["defaultNote"] as? String ?? ""
                let schedule = try validateSchedule(input["schedule"] as? [String: Any] ?? rule["schedule"] as? [String: Any] ?? ["kind": "daily"])
                rule["schedule"] = schedule
                rule["reminderLevel"] = try reminderLevel(input["reminderLevel"] ?? rule["reminderLevel"])
                if rule["reminderLevel"] as? String == "alert", schedule["remindTime"] as? String == nil, schedule["time"] as? String == nil { throw failure("An alert Rule requires a reminder time") }
                try persist(db, table: "rules", record: rule)
                for var event in try records(db, table: "events") where event["ruleId"] as? String == id && event["status"] as? String == "open" && event["instanceEdited"] as? Bool != true {
                    guard let scheduled = event["scheduledAt"] as? String else { continue }
                    event = applying(rule: rule, to: event, day: String(scheduled.prefix(10)))
                    try persist(db, table: "events", record: event)
                }
                try syncCalendar(db, now: clock())
            }
        case "saveEvent":
            try database.write { db in
                let input = payload["event"] as? [String: Any] ?? payload
                let id = input["id"] as? String ?? UUID().uuidString
                guard !id.isEmpty else { throw failure("An Event ID is required") }
                let old = try record(db, table: "events", id: id)
                var event = old ?? ["id": id, "kind": "adhoc", "status": "open", "createdAt": timestamp(clock()), "instanceEdited": false]
                if let kind = input["kind"] as? String, kind != event["kind"] as? String { throw failure("An Event kind cannot be changed") }
                if let ruleID = input["ruleId"] as? String, ruleID != event["ruleId"] as? String { throw failure("An Event Rule cannot be changed") }
                event["title"] = try title(input["title"] ?? event["title"])
                event["tagId"] = input["tagId"] as? String ?? event["tagId"] as? String ?? "default"
                try validateTag(db, id: event["tagId"] as! String)
                event["note"] = input["note"] as? String ?? event["note"] as? String ?? ""
                event["reminderLevel"] = try reminderLevel(input["reminderLevel"] ?? event["reminderLevel"])
                if event["kind"] as? String == "scheduled" {
                    if let proposed = input["scheduledAt"] {
                        let scheduled = try dateString(proposed, allowDay: true)
                        guard String(scheduled.prefix(10)) == (event["scheduledAt"] as? String).map({ String($0.prefix(10)) }) else { throw failure("A Scheduled Event must retain its original day") }
                        event["scheduledAt"] = scheduled
                    }
                    event["instanceEdited"] = true
                } else {
                    if let due = input["dueAt"] {
                        let schedule: Any = due is NSNull || (due as? String)?.isEmpty == true ? NSNull() : try dateString(due, allowDay: true)
                        if (event["dueAt"] as? String) != (schedule as? String) || (event["dueAt"] is NSNull) != (schedule is NSNull) { event["reopenedOn"] = NSNull() }
                        event["dueAt"] = schedule
                    }
                }
                if let remind = input["remindAt"] { event["remindAt"] = remind is NSNull || (remind as? String)?.isEmpty == true ? NSNull() : try dateString(remind, allowDay: false) as Any }
                if event["reminderLevel"] as? String == "alert" {
                    guard event["dueAt"] as? String != nil || event["scheduledAt"] as? String != nil else { throw failure("An alert Event requires a schedule") }
                    guard event["remindAt"] as? String != nil else { throw failure("An alert Event requires a reminder time") }
                } else { event["remindAt"] = NSNull() }
                try persist(db, table: "events", record: event)
            }
        case "completeEvent":
            try database.write { db in
                let id = try identifier(payload)
                guard var event = try record(db, table: "events", id: id) else { throw failure("Event not found") }
                guard event["status"] as? String == "open" else { throw failure("Only an open Event can be completed") }
                let now = clock()
                let overdue = isOverdue(event, now: now)
                event["status"] = overdue ? "archived" : "completed"
                event["completedAt"] = timestamp(now)
                event["archivedAt"] = overdue ? timestamp(now) as Any : NSNull()
                try persist(db, table: "events", record: event)
            }
        case "archiveRecord", "restoreRecord", "purgeRecord":
            try database.write { db in
                try syncCalendar(db, now: clock())
                let id = try identifier(payload)
                let kind = payload["kind"] as? String ?? payload["type"] as? String ?? "event"
                guard ["rule", "event", "scheduled", "adhoc"].contains(kind) else { throw failure("Invalid record kind") }
                let table = kind == "rule" ? "rules" : "events"
                guard var item = try record(db, table: table, id: id) else { throw failure("Record not found") }
                let now = clock()
                let stamp = timestamp(now)
                if command == "archiveRecord" {
                    guard item["status"] as? String == (table == "rules" ? "active" : "open") else { throw failure("Only an active Rule or open Event can be archived") }
                    item["status"] = "archived"
                    item["archivedAt"] = stamp
                    try persist(db, table: table, record: item)
                    if table == "rules" { try db.execute(sql: "UPDATE events SET status='archived',archived_at=? WHERE rule_id=? AND status='open'", arguments: [stamp, id]) }
                } else if command == "restoreRecord" {
                    guard item["status"] as? String == "archived" || (table == "events" && item["status"] as? String == "completed") else { throw failure("Only an archived or completed record can be restored") }
                    if table == "rules" {
                        item["status"] = "active"
                        try db.execute(sql: "UPDATE events SET status='open', archived_at=NULL WHERE rule_id=? AND status='archived' AND completed_at IS NULL AND substr(scheduled_at,1,10)=?", arguments: [id, day(now)])
                    } else {
                        item["status"] = "open"
                        item["completedAt"] = NSNull()
                        item["reopenedOn"] = NSNull()
                        if isOverdue(item, now: now) { item["reopenedOn"] = day(now) }
                    }
                    item["archivedAt"] = NSNull()
                    try persist(db, table: table, record: item)
                    if table == "rules" { try syncCalendar(db, now: now) }
                } else {
                    guard item["status"] as? String == "archived" else { throw failure("Only an archived record can be purged") }
                    if table == "events" { try purgeEvent(db, event: item) }
                    else { try db.execute(sql: "DELETE FROM rules WHERE id=?", arguments: [id]) }
                }
            }
        case "updatePref":
            guard let key = payload["key"] as? String, let value = payload["value"] else { throw failure("A preference key and value are required") }
            try updatePreference(key, value: value)
            if key == "archivePurgeDays" { try syncCalendar() }
        case "upsertTagPaletteColor", "deleteTagPaletteColor":
            let color = try color(payload["color"])
            var colors = defaults.stringArray(forKey: "tagPaletteColors") ?? Self.palette
            if command == "upsertTagPaletteColor" {
                if !colors.contains(color) { colors.append(color) }
            } else { colors.removeAll { $0 == color } }
            defaults.set(colors, forKey: "tagPaletteColors")
        case "snoozeEvent": try snoozeEvent(id: identifier(payload), minutes: payload["minutes"] as? Int ?? 15)
        case "syncCalendar": try syncCalendar()
        default: throw failure("Unknown command: \(command)")
        }
        try reconcileNotifications()
        return try snapshot()
    }

    public func snapshot() throws -> [String: Any] {
        lock.lock()
        defer { lock.unlock() }
        return try database.read { db in
            let tags = try records(db, table: "tags")
            let rules = try records(db, table: "rules")
            let events = try records(db, table: "events")
            return ["tags": tags, "rules": rules, "events": events, "prefs": preferences(), "tagColors": defaults.stringArray(forKey: "tagPaletteColors") ?? Self.palette, "buckets": buckets(rules: rules, events: events, now: clock())]
        }
    }

    public func syncCalendar() throws {
        lock.lock()
        defer { lock.unlock() }
        try database.write { db in try syncCalendar(db, now: clock()) }
        try reconcileNotifications()
    }

    private func syncCalendar(_ db: Database, now: Date) throws {
        let today = day(now)
        let stamp = timestamp(now)
        try db.execute(sql: "UPDATE events SET status='archived', archived_at=? WHERE status='completed' AND substr(completed_at,1,10) < ?", arguments: [stamp, today])
        let lastSync = try String.fetchOne(db, sql: "SELECT last_sync_day FROM board_state WHERE id=1") ?? today
        let firstDay = min(lastSync, today)
        var usedDays = Set(try records(db, table: "events").compactMap { event -> String? in
            guard let ruleID = event["ruleId"] as? String, let scheduled = event["scheduledAt"] as? String else { return nil }
            return ruleID + ":" + String(scheduled.prefix(10))
        })
        for rule in try records(db, table: "rules") where rule["status"] as? String == "active" {
            guard let id = rule["id"] as? String, let created = rule["createdAt"] as? String, let schedule = rule["schedule"] as? [String: Any], var cursor = date(max(String(created.prefix(10)), firstDay)) else { continue }
            let skippedDays = Set(rule["skippedDays"] as? [String] ?? [])
            while day(cursor) <= today {
                let currentDay = day(cursor)
                let key = id + ":" + currentDay
                let weekday = calendar.component(.weekday, from: cursor) - 1
                let matches = schedule["kind"] as? String == "daily" || (schedule["weekdays"] as? [Int] ?? []).contains(weekday)
                if matches && !skippedDays.contains(currentDay) && !usedDays.contains(key) {
                    let event: [String: Any] = ["id": "event-" + key, "kind": "scheduled", "ruleId": id, "status": "open", "instanceEdited": false, "createdAt": stamp]
                    try persist(db, table: "events", record: applying(rule: rule, to: event, day: currentDay))
                    usedDays.insert(key)
                }
                guard let next = calendar.date(byAdding: .day, value: 1, to: cursor) else { break }
                cursor = next
            }
        }
        try db.execute(sql: "INSERT INTO board_state (id,last_sync_day) VALUES (1,?) ON CONFLICT(id) DO UPDATE SET last_sync_day=excluded.last_sync_day", arguments: [today])
        let purgeDays = defaults.integer(forKey: "archivePurgeDays")
        if purgeDays > 0, let cutoff = calendar.date(byAdding: .day, value: -purgeDays, to: now) {
            let expires = timestamp(cutoff)
            for event in try records(db, table: "events") where event["status"] as? String == "archived" && event["completedAt"] as? String == nil {
                if let archivedAt = event["archivedAt"] as? String, archivedAt <= expires { try purgeEvent(db, event: event) }
            }
            try db.execute(sql: "DELETE FROM rules WHERE status='archived' AND archived_at<=?", arguments: [expires])
        }
    }

    public func snoozeEvent(id: String, minutes: Int = 15) throws {
        lock.lock()
        defer { lock.unlock() }
        guard (1...1440).contains(minutes) else { throw failure("Invalid snooze duration") }
        try database.write { db in
            guard var event = try record(db, table: "events", id: id) else { throw failure("Event not found") }
            guard event["status"] as? String == "open", event["reminderLevel"] as? String == "alert" else { throw failure("Only an open alert Event can be snoozed") }
            event["remindAt"] = timestamp(clock().addingTimeInterval(Double(minutes) * 60))
            if event["kind"] as? String == "scheduled" { event["instanceEdited"] = true }
            try persist(db, table: "events", record: event)
        }
        try reconcileNotifications()
    }

    private func purgeEvent(_ db: Database, event: [String: Any]) throws {
        if let ruleID = event["ruleId"] as? String, let scheduledAt = event["scheduledAt"] as? String, var rule = try record(db, table: "rules", id: ruleID) {
            var skipped = Set(rule["skippedDays"] as? [String] ?? [])
            skipped.insert(String(scheduledAt.prefix(10)))
            rule["skippedDays"] = skipped.sorted()
            try persist(db, table: "rules", record: rule)
        }
        try db.execute(sql: "DELETE FROM events WHERE id=?", arguments: [event["id"] as? String ?? ""])
    }

    public func isOverdue(_ event: [String: Any], now: Date? = nil) -> Bool {
        guard event["status"] as? String == "open" else { return false }
        let now = now ?? clock()
        let today = day(now)
        if let reopenedOn = event["reopenedOn"] as? String { return reopenedOn < today }
        if let scheduledAt = event["scheduledAt"] as? String { return String(scheduledAt.prefix(10)) < today }
        guard let dueAt = event["dueAt"] as? String else { return false }
        if dueAt.count == 10 { return dueAt < today }
        return date(dueAt).map { $0 < now } ?? false
    }

    private func applying(rule: [String: Any], to original: [String: Any], day: String) -> [String: Any] {
        var event = original
        let schedule = rule["schedule"] as? [String: Any] ?? [:]
        event["title"] = rule["title"]
        event["tagId"] = rule["tagId"]
        event["note"] = rule["defaultNote"]
        event["reminderLevel"] = rule["reminderLevel"]
        event["scheduledAt"] = (schedule["time"] as? String).map { day + "T" + $0 + ":00" } ?? day
        let remindTime = schedule["remindTime"] as? String ?? schedule["time"] as? String
        event["remindAt"] = rule["reminderLevel"] as? String == "alert" ? remindTime.map { day + "T" + $0 + ":00" } as Any? ?? NSNull() : NSNull()
        return event
    }

    private func reconcileNotifications() throws {
        guard let notificationClient else { return }
        let now = clock()
        let today = day(now)
        let notifications: [EventNotification] = try database.read { db in
            try records(db, table: "events").compactMap { event -> EventNotification? in
                guard event["status"] as? String == "open", event["reminderLevel"] as? String == "alert", let remind = event["remindAt"] as? String, let scheduled = date(remind), let id = event["id"] as? String else { return nil }
                let fireAt: Date
                if scheduled > now { fireAt = scheduled }
                else if day(scheduled) == today { fireAt = now.addingTimeInterval(1) }
                else { return nil }
                return EventNotification(id: "gboard.event." + id + "." + remind, eventID: id, title: event["title"] as? String ?? "", note: event["note"] as? String ?? "", fireAt: fireAt)
            }.sorted { $0.fireAt == $1.fireAt ? $0.id < $1.id : $0.fireAt < $1.fireAt }
        }
        notificationClient.replacePending(notifications)
    }

    private func validateTag(_ db: Database, id: String) throws {
        guard try record(db, table: "tags", id: id) != nil else { throw failure("Tag not found") }
    }

    private func reminderLevel(_ value: Any?) throws -> String {
        let level = value as? String ?? "silent"
        guard ["silent", "alert"].contains(level) else { throw failure("Invalid reminder level") }
        return level
    }

    private func validateSchedule(_ input: [String: Any]) throws -> [String: Any] {
        guard let kind = input["kind"] as? String, ["daily", "weekly"].contains(kind) else { throw failure("Invalid Rule frequency") }
        var schedule: [String: Any] = ["kind": kind, "weekdays": [Int]()]
        if kind == "weekly" {
            guard let weekdays = input["weekdays"] as? [Int], !weekdays.isEmpty, weekdays.allSatisfy({ (0...6).contains($0) }) else { throw failure("A weekly Rule requires at least one valid weekday") }
            schedule["weekdays"] = Array(Set(weekdays)).sorted()
        }
        for key in ["time", "remindTime"] {
            if let time = input[key] as? String, !time.isEmpty {
                guard time.range(of: "^([01][0-9]|2[0-3]):[0-5][0-9]$", options: .regularExpression) != nil else { throw failure("Invalid Rule time") }
                schedule[key] = time
            }
        }
        return schedule
    }

    private func dateString(_ object: Any, allowDay: Bool) throws -> String {
        guard let string = object as? String else { throw failure("Invalid date") }
        let pattern = allowDay ? "^\\d{4}-\\d{2}-\\d{2}(T\\d{2}:\\d{2}(:\\d{2})?)?$" : "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}(:\\d{2})?$"
        guard string.range(of: pattern, options: .regularExpression) != nil, date(string) != nil else { throw failure("Invalid local date or time") }
        return string.count == 16 ? string + ":00" : string
    }

    private func date(_ string: String) -> Date? {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.calendar = calendar
        formatter.timeZone = calendar.timeZone
        formatter.isLenient = false
        formatter.dateFormat = string.count == 10 ? "yyyy-MM-dd" : string.count == 16 ? "yyyy-MM-dd'T'HH:mm" : "yyyy-MM-dd'T'HH:mm:ss"
        guard let result = formatter.date(from: string), formatter.string(from: result) == string else { return nil }
        return result
    }

    private func day(_ date: Date) -> String { String(timestamp(date).prefix(10)) }

    private func buckets(rules: [[String: Any]], events: [[String: Any]], now: Date) -> [String: Any] {
        let today = day(now)
        let open = events.filter { $0["status"] as? String == "open" }
        let overdue = open.filter { isOverdue($0, now: now) }.sorted(by: eventTimeAscending)
        let pending = open.filter { event in
            guard !isOverdue(event, now: now) else { return false }
            let time = eventTime(event)
            return time.isEmpty || (event["reopenedOn"] as? String ?? String(time.prefix(10))) == today
        }.sorted { left, right in
            let leftTime = eventTime(left)
            let rightTime = eventTime(right)
            if leftTime.isEmpty && rightTime.isEmpty {
                let leftCreated = left["createdAt"] as? String ?? ""
                let rightCreated = right["createdAt"] as? String ?? ""
                return leftCreated == rightCreated ? recordID(left) < recordID(right) : leftCreated > rightCreated
            }
            if leftTime.isEmpty != rightTime.isEmpty { return !leftTime.isEmpty }
            return eventTimeAscending(left, right)
        }
        let completed = events.filter { $0["status"] as? String == "completed" && ($0["completedAt"] as? String).map { String($0.prefix(10)) } == today }.sorted { ($0["completedAt"] as? String ?? "", recordID($0)) > ($1["completedAt"] as? String ?? "", recordID($1)) }
        let future = open.filter { $0["kind"] as? String == "adhoc" && !isOverdue($0, now: now) && String(eventTime($0).prefix(10)) > today && $0["reopenedOn"] as? String != today }.sorted(by: eventTimeAscending)
        let archivedEvents = events.filter { $0["status"] as? String == "archived" }
        let archivedRules = rules.filter { $0["status"] as? String == "archived" }
        let archived = (archivedRules + archivedEvents.filter { $0["completedAt"] as? String == nil }).sorted { ($0["archivedAt"] as? String ?? "", recordID($0)) > ($1["archivedAt"] as? String ?? "", recordID($1)) }
        let history = archivedEvents.filter { $0["completedAt"] as? String != nil }.sorted { ($0["completedAt"] as? String ?? "", recordID($0)) > ($1["completedAt"] as? String ?? "", recordID($1)) }
        return ["overviewPending": pending, "overviewCompleted": completed, "overdue": overdue, "plansRules": rules.filter { $0["status"] as? String == "active" }, "plansEvents": future, "archiveRecords": archived, "archiveCompleted": history]
    }

    private func eventTime(_ event: [String: Any]) -> String { event["scheduledAt"] as? String ?? event["dueAt"] as? String ?? "" }

    private func recordID(_ record: [String: Any]) -> String { record["id"] as? String ?? "" }

    private func eventTimeAscending(_ left: [String: Any], _ right: [String: Any]) -> Bool {
        let leftTime = eventTime(left)
        let rightTime = eventTime(right)
        return leftTime == rightTime ? recordID(left) < recordID(right) : leftTime < rightTime
    }

    private func updatePreference(_ key: String, value: Any) throws {
        switch key {
        case "theme":
            guard let theme = value as? String, ["system", "dark", "light"].contains(theme) else { throw failure("Invalid theme") }
        case "displayAnchor":
            guard let anchor = value as? String, ["常驻显示器", "当前光标屏"].contains(anchor) else { throw failure("Invalid display anchor") }
        case "archivePurgeDays":
            guard let days = value as? Int, [0, 14, 30].contains(days) else { throw failure("Invalid archive purge interval") }
        case "launchAtLogin":
            guard value is Bool else { throw failure("Invalid launch at login value") }
        default: throw failure("Unknown preference")
        }
        defaults.set(value, forKey: key)
    }

    private func preferences() -> [String: Any] {
        var prefs = Dictionary(uniqueKeysWithValues: ["hotkey", "displayAnchor", "archivePurgeDays", "theme", "launchAtLogin"].compactMap { key in defaults.object(forKey: key).map { (key, $0) } })
        if let hotkey = defaults.dictionary(forKey: "hotkey"), let label = hotkey["label"] as? String { prefs["hotkey"] = label }
        return prefs
    }

    private func records(_ db: Database, table: String) throws -> [[String: Any]] {
        try Row.fetchAll(db, sql: "SELECT * FROM \(table) ORDER BY \(table == "tags" ? "sort_order, id" : "created_at, id")").map { decode($0, table: table) }
    }

    private func record(_ db: Database, table: String, id: String) throws -> [String: Any]? {
        try Row.fetchOne(db, sql: "SELECT * FROM \(table) WHERE id = ?", arguments: [id]).map { decode($0, table: table) }
    }

    private func decode(_ row: Row, table: String) -> [String: Any] {
        var result: [String: Any] = [:]
        for (key, column) in Self.columns[table]! {
            if key == "instanceEdited" {
                result[key] = (row[column] as Int? ?? 0) != 0
            } else if key == "skippedDays" {
                result[key] = (row[column] as String?).flatMap { $0.data(using: .utf8) }.flatMap { try? JSONSerialization.jsonObject(with: $0) } ?? []
            } else {
                result[key] = row[column] as String? ?? NSNull() as Any
            }
        }
        if table == "rules" {
            var schedule: [String: Any] = ["kind": row["schedule_kind"] as String, "weekdays": (row["schedule_weekdays"] as String?).flatMap { $0.data(using: .utf8) }.flatMap { try? JSONSerialization.jsonObject(with: $0) } ?? []]
            schedule["time"] = row["schedule_time"] as String? ?? NSNull() as Any
            schedule["remindTime"] = row["remind_time"] as String? ?? NSNull() as Any
            result["schedule"] = schedule
        }
        return result
    }

    private func persist(_ db: Database, table: String, record: [String: Any]) throws {
        var columns = Self.columns[table]!
        var values = columns.map { value(record[$0.0]) }
        if table == "rules", let schedule = record["schedule"] as? [String: Any] {
            columns += [("", "schedule_kind"), ("", "schedule_weekdays"), ("", "schedule_time"), ("", "remind_time")]
            values += [value(schedule["kind"]), value(schedule["weekdays"] ?? []), value(schedule["time"]), value(schedule["remindTime"])]
        }
        let names = columns.map(\.1)
        let sql = "INSERT INTO \(table) (\(names.joined(separator: ","))) VALUES (\(names.map { _ in "?" }.joined(separator: ","))) ON CONFLICT(id) DO UPDATE SET \(names.filter { $0 != "id" }.map { "\($0)=excluded.\($0)" }.joined(separator: ","))"
        try db.execute(sql: sql, arguments: StatementArguments(values))
    }

    private func value(_ object: Any?) -> DatabaseValue {
        if let string = object as? String { return string.databaseValue }
        if let number = object as? NSNumber { return number.int64Value.databaseValue }
        if let array = object as? [Any], let data = try? JSONSerialization.data(withJSONObject: array), let json = String(data: data, encoding: .utf8) { return json.databaseValue }
        return .null
    }

    private func identifier(_ payload: [String: Any]) throws -> String {
        guard let id = payload["id"] as? String, !id.isEmpty else { throw failure("An ID is required") }
        return id
    }

    private func color(_ value: Any?) throws -> String {
        guard let color = value as? String, color.range(of: "^#[0-9a-fA-F]{6}$", options: .regularExpression) != nil else { throw failure("A six-digit Hex color is required") }
        return color.uppercased()
    }

    private func title(_ value: Any?) throws -> String {
        guard let title = value as? String, !title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { throw failure("A title is required") }
        return title.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private func timestamp(_ date: Date) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.calendar = calendar
        formatter.timeZone = calendar.timeZone
        formatter.dateFormat = "yyyy-MM-dd'T'HH:mm:ss"
        return formatter.string(from: date)
    }

    private func failure(_ message: String) -> NSError {
        NSError(domain: "Gboard.BoardEngine", code: 1, userInfo: [NSLocalizedDescriptionKey: message])
    }
}
