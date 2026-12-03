import Foundation
import UserNotifications

public struct SystemReminder: Equatable, Sendable {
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

public final class NativeNotificationClient: NSObject, UNUserNotificationCenterDelegate, @unchecked Sendable, BoardNotificationServicing {
    public var onAction: (@Sendable (String, String) -> Void)?
    public var onError: (@Sendable (Error) -> Void)?
    private let center: UNUserNotificationCenter
    private let queue = DispatchQueue(label: "com.fefefefei.Gboard.notifications")
    private var desired: [SystemReminder] = []
    private var revision = 0
    private var synchronizing = false
    private let categoryID = "gboard.event"

    public init(center: UNUserNotificationCenter = .current()) {
        self.center = center
        super.init()
        center.delegate = self
        let complete = UNNotificationAction(identifier: "complete", title: "完成", options: [])
        let snooze = UNNotificationAction(identifier: "snooze15", title: "延后 15 分钟", options: [])
        center.setNotificationCategories([UNNotificationCategory(identifier: categoryID, actions: [complete, snooze], intentIdentifiers: [], options: [])])
    }

    public func replacePending(_ reminders: [SystemReminder]) {
        queue.async {
            self.desired = reminders.sorted { $0.fireAt < $1.fireAt }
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

    private func synchronize() {
        guard !synchronizing else { return }
        synchronizing = true
        let currentRevision = revision
        let reminders = Array(desired.prefix(64))
        let validIDs = Set(desired.map(\.id))
        center.getPendingNotificationRequests { requests in
            let pendingIDs = requests.map(\.identifier)
            self.center.getDeliveredNotifications { delivered in
                let deliveredIDs = delivered.map(\.request.identifier)
                self.queue.async {
                    let requestedIDs = Set(reminders.map(\.id))
                    let stalePending = pendingIDs.filter { $0.hasPrefix("gboard.event.") && !requestedIDs.contains($0) }
                    let staleDelivered = deliveredIDs.filter { $0.hasPrefix("gboard.event.") && !validIDs.contains($0) }
                    self.center.removePendingNotificationRequests(withIdentifiers: stalePending)
                    self.center.removeDeliveredNotifications(withIdentifiers: staleDelivered)
                    let group = DispatchGroup()
                    for reminder in reminders where !deliveredIDs.contains(reminder.id) {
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

    public func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification, withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner, .list])
    }

    public func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler completionHandler: @escaping () -> Void) {
        if let eventID = response.notification.request.content.userInfo["eventID"] as? String {
            let action = response.actionIdentifier
            if action == "complete" || action == "snooze15" {
                DispatchQueue.main.async { self.onAction?(eventID, action) }
            }
        }
        completionHandler()
    }
}

extension NativeNotificationClient {
    public func replacePending(_ values: [EventNotification]) {
        replacePending(values.map { SystemReminder(id: $0.id, eventID: $0.eventID, title: $0.title, note: $0.note, fireAt: $0.fireAt) })
    }
}
