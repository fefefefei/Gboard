import Foundation
import UserNotifications

public final class NativeNotificationClient: NSObject, UNUserNotificationCenterDelegate, @unchecked Sendable, BoardNotificationServicing {
    public var onAction: (@Sendable (String, String) -> Void)?
    public var onError: (@Sendable (Error) -> Void)?
    private let center: UNUserNotificationCenter
    private let queue = DispatchQueue(label: "com.fefefefei.Gboard.notifications")
    private var desired: [EventNotification] = []
    private var revision = 0
    private var synchronizing = false
    private let categoryID = "gboard.event"
    private static let requestIDPrefix = "gboard.event."
    private let issues: ReminderIssueStore

    public init(center: UNUserNotificationCenter = .current(), defaults: UserDefaults = .standard) {
        self.center = center
        self.issues = ReminderIssueStore(defaults: defaults)
        super.init()
        center.delegate = self
        let complete = UNNotificationAction(identifier: "complete", title: "完成", options: [])
        center.setNotificationCategories([UNNotificationCategory(identifier: categoryID, actions: [complete], intentIdentifiers: [], options: [])])
    }

    public func replacePending(_ reminders: [EventNotification]) {
        queue.async {
            self.desired = reminders.sorted { $0.fireAt == $1.fireAt ? $0.id < $1.id : $0.fireAt < $1.fireAt }
            self.revision += 1
            self.synchronize()
        }
    }

    public func refreshPermission(requestIfNeeded: Bool = false, completion: @escaping @Sendable (String) -> Void) {
        center.getNotificationSettings { settings in
            if requestIfNeeded && settings.authorizationStatus == .notDetermined {
                self.center.requestAuthorization(options: [.alert]) { _, error in
                    if let error { self.onError?(error) }
                    self.refreshPermission(completion: completion)
                }
                return
            }
            let status: String
            switch settings.authorizationStatus {
            case .authorized: status = "authorized"
            case .denied: status = "denied"
            case .notDetermined: status = "notDetermined"
            case .provisional: status = "provisional"
            case .ephemeral: status = "ephemeral"
            @unknown default: status = "unknown"
            }
            DispatchQueue.main.async { completion(status) }
        }
    }

    struct SyncPlan {
        var add: [EventNotification]
        var markIssued: [String]
        var removePending: [String]
        var removeDelivered: [String]
    }

    static func syncPlan(desired: [EventNotification], validIDs: Set<String>, pendingIDs: Set<String>, deliveredIDs: Set<String>, issuedIDs: Set<String>, now: Date) -> SyncPlan {
        var add: [EventNotification] = []
        var markIssued: [String] = []
        for reminder in desired {
            guard !issuedIDs.contains(reminder.id) else { continue }
            if deliveredIDs.contains(reminder.id) {
                markIssued.append(reminder.id)
                continue
            }
            guard !pendingIDs.contains(reminder.id) else { continue }
            guard reminder.wakeCatchUp || reminder.fireAt > now else { continue }
            add.append(reminder)
            if reminder.wakeCatchUp { markIssued.append(reminder.id) }
        }
        let removePending = pendingIDs.filter { $0.hasPrefix(requestIDPrefix) && !validIDs.contains($0) }.sorted()
        let removeDelivered = deliveredIDs.filter { $0.hasPrefix(requestIDPrefix) && !validIDs.contains($0) }.sorted()
        return SyncPlan(add: add, markIssued: markIssued, removePending: removePending, removeDelivered: removeDelivered)
    }

    private func synchronize() {
        guard !synchronizing else { return }
        synchronizing = true
        let currentRevision = revision
        let reminders = Array(desired.prefix(64))
        let validIDs = Set(desired.map(\.id))
        center.getPendingNotificationRequests { requests in
            let pendingIDs = Set(requests.map(\.identifier))
            self.center.getDeliveredNotifications { delivered in
                let deliveredIDs = Set(delivered.map(\.request.identifier))
                self.queue.async {
                    let today = Self.dayKey(Date())
                    self.issues.pruneIssued(earlierThan: today)
                    let plan = Self.syncPlan(desired: reminders, validIDs: validIDs, pendingIDs: pendingIDs, deliveredIDs: deliveredIDs, issuedIDs: self.issues.issuedIDs(), now: Date())
                    plan.markIssued.forEach { self.issues.markIssued($0, day: today) }
                    self.center.removePendingNotificationRequests(withIdentifiers: plan.removePending)
                    self.center.removeDeliveredNotifications(withIdentifiers: plan.removeDelivered)
                    let group = DispatchGroup()
                    for reminder in plan.add {
                        let components = Calendar.current.dateComponents([.year, .month, .day, .hour, .minute, .second], from: reminder.fireAt)
                        let content = UNMutableNotificationContent()
                        content.title = reminder.title
                        content.body = reminder.note
                        content.categoryIdentifier = self.categoryID
                        content.userInfo = ["eventID": reminder.eventID]
                        let request = UNNotificationRequest(identifier: reminder.id, content: content, trigger: UNCalendarNotificationTrigger(dateMatching: components, repeats: false))
                        group.enter()
                        self.center.add(request) { error in
                            if let error { self.onError?(error) }
                            group.leave()
                        }
                    }
                    group.notify(queue: self.queue) {
                        self.synchronizing = false
                        if self.revision != currentRevision { self.synchronize() }
                    }
                }
            }
        }
    }

    private static func dayKey(_ date: Date) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter.string(from: date)
    }

    public func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification, withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        if notification.request.identifier.hasPrefix(Self.requestIDPrefix) {
            issues.markIssued(notification.request.identifier, day: Self.dayKey(Date()))
        }
        completionHandler([.banner, .list])
    }

    public func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler completionHandler: @escaping () -> Void) {
        if let eventID = Self.route(userInfo: response.notification.request.content.userInfo, actionIdentifier: response.actionIdentifier) {
            DispatchQueue.main.async { self.onAction?(eventID, "complete") }
        }
        completionHandler()
    }

    static func route(userInfo: [AnyHashable: Any], actionIdentifier: String) -> String? {
        guard actionIdentifier == "complete", let eventID = userInfo["eventID"] as? String else { return nil }
        return eventID
    }
}

struct ReminderIssueStore {
    private let defaults: UserDefaults
    private let lock = NSLock()
    private let key = "issuedReminders"

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
    }

    func issuedIDs() -> Set<String> {
        lock.lock()
        defer { lock.unlock() }
        return Set((defaults.dictionary(forKey: key) as? [String: String] ?? [:]).keys)
    }

    func markIssued(_ id: String, day: String) {
        lock.lock()
        defer { lock.unlock() }
        var issues = defaults.dictionary(forKey: key) as? [String: String] ?? [:]
        guard issues[id] == nil else { return }
        issues[id] = day
        defaults.set(issues, forKey: key)
    }

    func pruneIssued(earlierThan day: String) {
        lock.lock()
        defer { lock.unlock() }
        let issues = defaults.dictionary(forKey: key) as? [String: String] ?? [:]
        let kept = issues.filter { $0.value >= day }
        guard kept.count != issues.count else { return }
        defaults.set(kept, forKey: key)
    }
}
