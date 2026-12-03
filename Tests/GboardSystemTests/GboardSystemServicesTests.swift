import AppKit
import XCTest
@testable import Gboard

@MainActor
final class GboardSystemServicesTests: XCTestCase {
    func testHotkeyToggleBringsToFrontFromDesktopAndReturnsToDesktopWhenFront() throws {
        let harness = try Harness(initialPermission: "notDetermined", requestedPermission: "authorized")
        defer { harness.tearDown() }
        harness.panel.level = NSWindow.Level(rawValue: Int(CGWindowLevelForKey(.desktopIconWindow)) + 1)
        harness.services.toggleSummon()
        XCTAssertEqual(harness.summons, 1)
        XCTAssertEqual(harness.returns, 0)
        harness.panel.level = .floating
        harness.services.toggleSummon()
        XCTAssertEqual(harness.summons, 1)
        XCTAssertEqual(harness.returns, 1)
    }

    func testReopenSummonAlwaysBringsToFrontRegardlessOfLevel() throws {
        let harness = try Harness(initialPermission: "notDetermined", requestedPermission: "authorized")
        defer { harness.tearDown() }
        harness.panel.level = .floating
        harness.services.summon()
        XCTAssertEqual(harness.summons, 1)
        XCTAssertEqual(harness.returns, 0)
    }

    func testPermissionRequestFromNotDeterminedAsksSystemAndEmitsChange() async throws {
        let harness = try Harness(initialPermission: "notDetermined", requestedPermission: "authorized")
        defer { harness.tearDown() }
        let emitted = expectation(description: "notificationPermissionDidChange")
        var payload: [String: Any] = [:]
        harness.services.onEvent = { event, value in
            guard event == "notificationPermissionDidChange" else { return }
            payload = value
            emitted.fulfill()
        }
        let result = try XCTUnwrap(try harness.services.handle(command: "requestNotificationPermission", payload: [:]) as? [String: Any])
        XCTAssertEqual(result["notificationPermission"] as? String, "notDetermined")
        await fulfillment(of: [emitted], timeout: 5)
        XCTAssertEqual(harness.notifications.authorizationRequested, true)
        XCTAssertEqual(payload["notificationPermission"] as? String, "authorized")
        XCTAssertEqual(harness.services.snapshot()["notificationPermission"] as? String, "authorized")
    }

    func testPermissionRefreshWhenAuthorizedSkipsSystemPrompt() async throws {
        let harness = try Harness(initialPermission: "authorized", requestedPermission: "authorized")
        defer { harness.tearDown() }
        let emitted = expectation(description: "notificationPermissionDidChange")
        harness.services.onEvent = { event, _ in
            guard event == "notificationPermissionDidChange" else { return }
            emitted.fulfill()
        }
        let result = try XCTUnwrap(try harness.services.handle(command: "requestNotificationPermission", payload: [:]) as? [String: Any])
        XCTAssertEqual(result["notificationPermission"] as? String, "notDetermined")
        await fulfillment(of: [emitted], timeout: 5)
        XCTAssertEqual(harness.notifications.authorizationRequested, false)
        XCTAssertEqual(harness.services.snapshot()["notificationPermission"] as? String, "authorized")
    }

    func testLaunchAtLoginPreferenceRoutesThroughLaunchService() throws {
        let harness = try Harness(initialPermission: "authorized", requestedPermission: "authorized", launchEnabled: false)
        defer { harness.tearDown() }
        _ = try harness.services.handle(command: "updatePref", payload: ["key": "launchAtLogin", "value": true])
        XCTAssertEqual(harness.launch.enabledWrite, true)
        XCTAssertEqual(harness.defaults.bool(forKey: "launchAtLogin"), true)
        XCTAssertEqual((harness.services.snapshot()["prefs"] as? [String: Any])?["launchAtLogin"] as? Bool, false)
    }

    func testSnapshotReportsLaunchStatusThroughService() throws {
        let harness = try Harness(initialPermission: "authorized", requestedPermission: "authorized", launchEnabled: true)
        defer { harness.tearDown() }
        XCTAssertEqual((harness.services.snapshot()["prefs"] as? [String: Any])?["launchAtLogin"] as? Bool, true)
    }
}

@MainActor
private final class Harness {
    let panel: NSPanel
    let services: GboardSystemServices
    let notifications: NotificationDouble
    let launch: LaunchDouble
    let defaults: UserDefaults
    private(set) var summons = 0
    private(set) var returns = 0
    private let suite: String
    private let directory: URL

    init(initialPermission: String, requestedPermission: String, launchEnabled: Bool = false) throws {
        suite = "GboardSystemServicesTests." + UUID().uuidString
        directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        defaults = UserDefaults(suiteName: suite)!
        notifications = NotificationDouble(initialStatus: initialPermission, requestedStatus: requestedPermission)
        launch = LaunchDouble(isEnabled: launchEnabled)
        panel = NSPanel(contentRect: NSRect(x: 0, y: 0, width: 760, height: 518), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        services = GboardSystemServices(panel: panel, dataDirectory: directory, preferences: BoardPreferences(defaults: defaults), notifications: notifications, launch: launch)
        services.onSummon = { self.summons += 1 }
        services.onReturnToDesktop = { self.returns += 1 }
    }

    func tearDown() {
        defaults.removePersistentDomain(forName: suite)
        try? FileManager.default.removeItem(at: directory)
        panel.close()
    }
}

private final class NotificationDouble: BoardNotificationServicing {
    var onAction: (@Sendable (String, String) -> Void)?
    var onError: (@Sendable (Error) -> Void)?
    private let initialStatus: String
    private let requestedStatus: String
    private(set) var authorizationRequested = false

    init(initialStatus: String, requestedStatus: String) {
        self.initialStatus = initialStatus
        self.requestedStatus = requestedStatus
    }

    func replacePending(_ notifications: [EventNotification]) {}

    func refreshPermission(requestIfNeeded: Bool, completion: @escaping @Sendable (String) -> Void) {
        if requestIfNeeded && initialStatus == "notDetermined" {
            authorizationRequested = true
            DispatchQueue.main.async { completion(self.requestedStatus) }
        } else {
            DispatchQueue.main.async { completion(self.initialStatus) }
        }
    }
}

private final class LaunchDouble: BoardLaunchServicing {
    let isEnabled: Bool
    private(set) var enabledWrite: Bool?

    init(isEnabled: Bool) {
        self.isEnabled = isEnabled
    }

    func setEnabled(_ enabled: Bool) throws {
        enabledWrite = enabled
    }
}
