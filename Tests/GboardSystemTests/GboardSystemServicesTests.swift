import AppKit
import UserNotifications
import XCTest
@testable import Gboard

@MainActor
final class GboardSystemServicesTests: XCTestCase {
    func testTagGestureActivatesBeforeLockingAndCancelsOnEveryLifecycleExit() async throws {
        let cursor = TagPickerCursorDouble()
        let harness = try Harness(initialPermission: "authorized", requestedPermission: "authorized", tagPickerCursor: cursor)
        defer { harness.tearDown() }
        let services = harness.services
        var events: [String] = []
        services.onEvent = { name, _ in events.append(name) }
        let exits: [(Notification.Name, Any?)] = [
            (NSWindow.didResignKeyNotification, harness.panel),
            (NSApplication.willResignActiveNotification, NSApp),
            (NSApplication.willTerminateNotification, NSApp)
        ]
        for (name, object) in exits {
            events = []
            XCTAssertNotNil(try services.handle(command: "beginTagGesture", payload: [:]))
            XCTAssertEqual(harness.summons, 0, "opening the Tag Picker must not summon the board")
            for _ in 0..<40 where !events.contains("tagGestureDidBegin") { try await Task.sleep(nanoseconds: 25_000_000) }
            XCTAssertTrue(events.contains("tagGestureDidBegin"), "a focused board must acknowledge the lock")
            XCTAssertEqual(cursor.operations.suffix(2), ["activate", "lock"])
            XCTAssertTrue(cursor.isLocked)
            NotificationCenter.default.post(name: name, object: object)
            XCTAssertEqual(events.last, "tagGestureDidCancel")
            XCTAssertFalse(cursor.isLocked)
            XCTAssertEqual(cursor.operations.last, "unlock")
            let cancellations = events.filter { $0 == "tagGestureDidCancel" }.count
            _ = try services.handle(command: "endTagGesture", payload: [:])
            XCTAssertEqual(events.filter { $0 == "tagGestureDidCancel" }.count, cancellations, "release is idempotent")
        }
        harness.defaults.set(["obsolete"], forKey: "tagPaletteColors")
        XCTAssertNil((harness.services.snapshot()["prefs"] as? [String: Any])?["tagPaletteColors"])
    }

    func testTagGestureWaitsForFocusAndRecoversFromFailedLock() throws {
        let cursor = TagPickerCursorDouble()
        cursor.focused = false
        let harness = try Harness(initialPermission: "authorized", requestedPermission: "authorized", tagPickerCursor: cursor)
        defer { harness.tearDown() }
        var events: [String] = []
        var errors: [Error] = []
        harness.services.onEvent = { name, _ in events.append(name) }
        harness.services.onError = { errors.append($0) }
        _ = try harness.services.handle(command: "beginTagGesture", payload: [:])
        XCTAssertEqual(harness.summons, 0, "an unfocused board must be activated without a summon")
        XCTAssertEqual(cursor.operations, ["activate"])
        XCTAssertFalse(cursor.isLocked)
        XCTAssertTrue(events.isEmpty)
        cursor.focused = true
        NotificationCenter.default.post(name: NSWindow.didBecomeKeyNotification, object: harness.panel)
        XCTAssertEqual(cursor.operations, ["activate", "lock"])
        XCTAssertEqual(events.last, "tagGestureDidBegin")
        harness.services.stop()
        XCTAssertFalse(cursor.isLocked)
        XCTAssertEqual(events.last, "tagGestureDidCancel")
        cursor.failsLock = true
        _ = try harness.services.handle(command: "beginTagGesture", payload: [:])
        XCTAssertEqual(harness.summons, 0, "a failed lock must not summon the board")
        XCTAssertFalse(cursor.isLocked)
        XCTAssertEqual(events.last, "tagGestureDidCancel")
        XCTAssertEqual(errors.count, 1)
        XCTAssertEqual(cursor.operations.suffix(3), ["activate", "lock", "unlock"])
    }

    func testHotkeyToggleBringsToFrontFromDesktopAndReturnsToDesktopWhenFront() throws {
        let harness = try Harness(initialPermission: "notDetermined", requestedPermission: "authorized")
        defer { harness.tearDown() }
        harness.panel.level = DesktopBoard.desktopLevel
        harness.services.toggleSummon()
        XCTAssertEqual(harness.summons, 1)
        XCTAssertEqual(harness.returns, 0)
        harness.panel.level = .floating
        harness.services.toggleSummon()
        XCTAssertEqual(harness.summons, 1)
        XCTAssertEqual(harness.returns, 1)
    }

    func testHotkeyToggleUsesPresentationTargetWhileReturnStillHasFloatingLevel() throws {
        let harness = try Harness(initialPermission: "authorized", requestedPermission: "authorized")
        defer { harness.tearDown() }
        harness.panel.setFrame(Harness.draggedFrame, display: false)
        harness.panel.level = .floating
        harness.panel.requestedFront = true
        harness.services.toggleSummon()
        XCTAssertEqual(harness.returns, 1)
        harness.panel.requestedFront = false
        harness.services.toggleSummon()
        XCTAssertEqual(harness.summons, 1, "an in-progress return must allow summon even at floating level")
        XCTAssertEqual(harness.returns, 1)
        XCTAssertEqual(harness.panel.frame, Harness.draggedFrame)
    }

    func testReopenSummonAlwaysBringsToFrontRegardlessOfLevel() throws {
        let harness = try Harness(initialPermission: "notDetermined", requestedPermission: "authorized")
        defer { harness.tearDown() }
        harness.panel.level = .floating
        harness.services.summon()
        XCTAssertEqual(harness.summons, 1)
        XCTAssertEqual(harness.returns, 0)
    }

    func testHotkeySummonKeepsUnrememberedBoardWhereUserDraggedIt() throws {
        let harness = try Harness(initialPermission: "authorized", requestedPermission: "authorized")
        defer { harness.tearDown() }
        harness.panel.setFrame(Harness.draggedFrame, display: false)
        XCTAssertEqual(harness.panel.frame, Harness.draggedFrame)
        harness.services.toggleSummon()
        XCTAssertEqual(harness.summons, 1)
        XCTAssertEqual(harness.panel.frame, Harness.draggedFrame)
    }

    func testHotkeySummonKeepsBoardWhereUserLeftItInsteadOfStalePlacement() throws {
        let harness = try Harness(initialPermission: "authorized", requestedPermission: "authorized")
        defer { harness.tearDown() }
        harness.services.preferences.placement = BoardPlacementMemory(screenID: "gone", relativeOrigin: CGPoint(x: 20, y: 20), size: CGSize(width: 760, height: 518))
        harness.panel.setFrame(Harness.draggedFrame, display: false)
        harness.services.toggleSummon()
        XCTAssertEqual(harness.panel.frame, Harness.draggedFrame)
    }

    func testHotkeySummonRescuesBoardLeftOffEveryScreen() throws {
        let harness = try Harness(initialPermission: "authorized", requestedPermission: "authorized")
        defer { harness.tearDown() }
        let area = Harness.visibleArea
        harness.panel.setFrame(NSRect(x: 100_000, y: 100_000, width: 760, height: 518), display: false)
        harness.services.toggleSummon()
        XCTAssertEqual(harness.summons, 1)
        XCTAssertEqual(harness.panel.frame.size, BoardPlacementCalculator.defaultSize)
        XCTAssertEqual(harness.panel.frame.midX, area.midX, accuracy: 0.5)
        XCTAssertEqual(harness.panel.frame.midY, area.midY, accuracy: 0.5)
    }

    func testCursorScreenSummonKeepsBoardWhileCursorStaysOnItsScreen() throws {
        let harness = try Harness(initialPermission: "authorized", requestedPermission: "authorized")
        defer { harness.tearDown() }
        let cursor = NSEvent.mouseLocation
        let area = try XCTUnwrap(NSScreen.screens.first { $0.frame.contains(cursor) }?.visibleFrame, "cursor is on no screen")
        harness.services.preferences.displayAnchor = .mouse
        let dragged = CGRect(x: area.minX + 200, y: area.minY + 120, width: 760, height: 518)
        harness.panel.setFrame(dragged, display: false)
        harness.services.toggleSummon()
        XCTAssertEqual(harness.panel.frame, dragged)
    }

    func testFrameChangeDuringUserAdjustmentIsRememberedAndSummonKeepsIt() throws {
        let harness = try Harness(initialPermission: "authorized", requestedPermission: "authorized")
        defer { harness.tearDown() }
        harness.panel.isUserAdjustingFrame = true
        harness.panel.setFrame(Harness.draggedFrame, display: false)
        harness.panel.isUserAdjustingFrame = false
        XCTAssertEqual(harness.services.preferences.placement?.relativeOrigin, CGPoint(x: 200, y: 120))
        XCTAssertEqual(harness.services.preferences.placement?.size, CGSize(width: 760, height: 518))
        harness.services.toggleSummon()
        XCTAssertEqual(harness.panel.frame, Harness.draggedFrame)
    }

    func testFrameChangeOutsideUserAdjustmentIsNotRemembered() throws {
        let harness = try Harness(initialPermission: "authorized", requestedPermission: "authorized")
        defer { harness.tearDown() }
        harness.panel.setFrame(Harness.draggedFrame, display: false)
        XCTAssertNil(harness.services.preferences.placement)
    }

    func testResetBoardFrameCentersBoardAndReplacesRememberedPlacement() throws {
        let animator = BoardFrameAnimatorDouble()
        let harness = try Harness(initialPermission: "authorized", requestedPermission: "authorized", boardFrameAnimator: animator)
        defer { harness.tearDown() }
        let resized = CGRect(x: Harness.visibleArea.minX + 30, y: Harness.visibleArea.minY + 30, width: 640, height: 470)
        harness.panel.setFrame(resized, display: false)
        harness.services.preferences.placement = BoardPlacementCalculator.remember(frame: resized, screen: BoardScreen(id: "main", visibleFrame: Harness.visibleArea, isMain: true))
        _ = try harness.services.handle(command: "resetBoardFrame", payload: [:])
        XCTAssertEqual(animator.starts.count, 1, "reset must animate through the frame animator")
        XCTAssertEqual(animator.starts.first?.start, resized, "reset must animate from the frame the board currently has")
        let defaultSize = BoardPlacementCalculator.defaultSize
        let target = CGRect(origin: CGPoint(x: Harness.visibleArea.midX - defaultSize.width / 2, y: Harness.visibleArea.midY - defaultSize.height / 2), size: defaultSize)
        XCTAssertEqual(animator.starts.first?.end, target, "reset must animate to the centered default size")
        XCTAssertEqual(harness.panel.frame, resized, "reset must transition smoothly instead of jumping to the target")
        XCTAssertEqual(harness.services.preferences.placement?.size, target.size, "reset must replace the remembered placement with the default size")
        XCTAssertEqual(harness.services.preferences.placement?.relativeOrigin, CGPoint(x: target.minX - Harness.visibleArea.minX, y: target.minY - Harness.visibleArea.minY), "reset must replace the remembered placement with the centered origin")
        harness.panel.setFrame(target, display: false)
        animator.deliverCompletion()
        XCTAssertEqual(harness.panel.frame.minX, target.minX, accuracy: 0.5, "completion must keep the centered frame")
        XCTAssertEqual(harness.panel.frame.minY, target.minY, accuracy: 0.5, "AppKit snaps a window origin to whole points")
        XCTAssertEqual(harness.panel.frame.size, target.size)
        XCTAssertEqual(harness.services.preferences.placement?.relativeOrigin, CGPoint(x: harness.panel.frame.minX - Harness.visibleArea.minX, y: harness.panel.frame.minY - Harness.visibleArea.minY), "completion must remember the settled panel frame")
        XCTAssertEqual(harness.services.preferences.placement?.size, target.size, "completion must keep the centered size")
    }

    func testManualFrameAdjustmentInterruptsRepeatedResetsAndKeepsTheUserPlacement() throws {
        let animator = BoardFrameAnimatorDouble()
        let harness = try Harness(initialPermission: "authorized", requestedPermission: "authorized", boardFrameAnimator: animator)
        defer { harness.tearDown() }
        harness.panel.setFrame(CGRect(x: 100, y: 100, width: 640, height: 470), display: false)
        _ = try harness.services.handle(command: "resetBoardFrame", payload: [:])
        XCTAssertEqual(animator.starts.count, 1)
        _ = try harness.services.handle(command: "resetBoardFrame", payload: [:])
        XCTAssertEqual(animator.starts.count, 2, "a repeated reset must start a new animation")
        XCTAssertEqual(animator.starts.map(\.isCancelled), [true, false], "a repeated reset must cancel the previous animation")
        harness.panel.isUserAdjustingFrame = true
        harness.panel.setFrame(Harness.draggedFrame, display: false)
        harness.panel.isUserAdjustingFrame = false
        XCTAssertEqual(animator.starts.map(\.isCancelled), [true, true], "a user frame adjustment must cancel the in-flight reset animation")
        XCTAssertEqual(harness.panel.frame, Harness.draggedFrame)
        XCTAssertEqual(harness.services.preferences.placement?.relativeOrigin, CGPoint(x: 200, y: 120))
        XCTAssertEqual(harness.services.preferences.placement?.size, CGSize(width: 760, height: 518))
        animator.deliverCompletion()
        XCTAssertEqual(harness.panel.frame, Harness.draggedFrame, "a cancelled animation's late completion must not move the board")
        XCTAssertEqual(harness.services.preferences.placement?.relativeOrigin, CGPoint(x: 200, y: 120), "a cancelled animation's late completion must not overwrite the user placement")
        XCTAssertEqual(harness.services.preferences.placement?.size, CGSize(width: 760, height: 518), "a cancelled animation's late completion must not overwrite the user placement")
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

    func testSavingAlertEventRequestsAuthorizationWhenUndetermined() async throws {
        let harness = try Harness(initialPermission: "notDetermined", requestedPermission: "authorized")
        defer { harness.tearDown() }
        let emitted = expectation(description: "notificationPermissionDidChange")
        harness.services.onEvent = { event, _ in
            guard event == "notificationPermissionDidChange" else { return }
            emitted.fulfill()
        }
        let result = try harness.services.handle(command: "saveEvent", payload: ["event": ["id": "one", "title": "Standup", "reminderLevel": "alert", "dueAt": "2026-12-03", "remindAt": "2026-12-03T11:00:00"]])
        XCTAssertNil(result)
        await fulfillment(of: [emitted], timeout: 5)
        XCTAssertEqual(harness.notifications.authorizationRequested, true)
    }

    func testSavingSilentEventSkipsAuthorizationRequest() async throws {
        let harness = try Harness(initialPermission: "notDetermined", requestedPermission: "authorized")
        defer { harness.tearDown() }
        XCTAssertNil(try harness.services.handle(command: "saveEvent", payload: ["event": ["id": "quiet", "title": "Quiet", "reminderLevel": "silent"]]))
        try await Task.sleep(nanoseconds: 100_000_000)
        XCTAssertEqual(harness.notifications.authorizationRequested, false)
    }

    func testSavingAlertRuleRequestsAuthorizationOnlyWhenUndetermined() async throws {
        let authorized = try Harness(initialPermission: "authorized", requestedPermission: "authorized")
        defer { authorized.tearDown() }
        XCTAssertNil(try authorized.services.handle(command: "saveRule", payload: ["rule": ["id": "daily", "title": "Read", "schedule": ["kind": "daily", "remindTime": "08:00"], "reminderLevel": "alert"]]))
        try await Task.sleep(nanoseconds: 100_000_000)
        XCTAssertEqual(authorized.notifications.authorizationRequested, false)
        let undetermined = try Harness(initialPermission: "notDetermined", requestedPermission: "authorized")
        defer { undetermined.tearDown() }
        let emitted = expectation(description: "notificationPermissionDidChange")
        undetermined.services.onEvent = { event, _ in
            guard event == "notificationPermissionDidChange" else { return }
            emitted.fulfill()
        }
        XCTAssertNil(try undetermined.services.handle(command: "saveRule", payload: ["rule": ["id": "daily", "title": "Read", "schedule": ["kind": "daily", "remindTime": "08:00"], "reminderLevel": "alert"]]))
        await fulfillment(of: [emitted], timeout: 5)
        XCTAssertEqual(undetermined.notifications.authorizationRequested, true)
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

    func testNotificationCompleteActionWritesCompletionAndSurvivesReopen() throws {
        let suite = "GboardSystemServicesTests." + UUID().uuidString
        let defaults = UserDefaults(suiteName: suite)!
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        defer {
            defaults.removePersistentDomain(forName: suite)
            try? FileManager.default.removeItem(at: directory)
        }
        let databaseURL = directory.appendingPathComponent("gboard.sqlite")
        let now = ISO8601DateFormatter().date(from: "2026-12-03T10:00:00Z")!
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(secondsFromGMT: 0)!
        let notifications = NotificationDouble(initialStatus: "authorized", requestedStatus: "authorized")
        let engine = try BoardEngine(databaseURL: databaseURL, clock: { now }, defaults: defaults, calendar: calendar, notificationClient: notifications)
        let panel = NSPanel(contentRect: NSRect(x: 0, y: 0, width: 760, height: 518), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        let services = GboardSystemServices(panel: panel, dataDirectory: directory, preferences: BoardPreferences(defaults: defaults), notifications: notifications, launch: LaunchDouble(isEnabled: false))
        defer { panel.close() }
        var executionFailure: Error?
        notifications.onAction = { [weak services] eventID, action in
            MainActor.assumeIsolated { services?.onNotificationAction?(eventID, action) }
        }
        services.onNotificationAction = { eventID, _ in
            do { _ = try engine.execute(command: "completeEvent", payload: ["id": eventID]) }
            catch { executionFailure = error }
        }
        _ = try engine.execute(command: "saveEvent", payload: ["id": "one", "title": "Standup", "dueAt": "2026-12-03", "reminderLevel": "alert", "remindAt": "2026-12-03T11:00:00"])
        XCTAssertEqual(notifications.latest.map(\.id), ["gboard.event.one.2026-12-03T11:00:00"])
        notifications.fireAction(eventID: "one", action: "complete")
        XCTAssertNil(executionFailure)
        XCTAssertEqual(notifications.latest, [])
        let completed = try XCTUnwrap((try engine.snapshot()["events"] as? [[String: Any]])?.first { $0["id"] as? String == "one" })
        XCTAssertEqual(completed["status"] as? String, "completed")
        XCTAssertEqual(completed["completedAt"] as? String, "2026-12-03T10:00:00")
        let reopenedNotifications = NotificationDouble(initialStatus: "authorized", requestedStatus: "authorized")
        let reopened = try BoardEngine(databaseURL: databaseURL, clock: { now }, defaults: UserDefaults(suiteName: suite)!, calendar: calendar, notificationClient: reopenedNotifications)
        let reopenedEvent = try XCTUnwrap((try reopened.snapshot()["events"] as? [[String: Any]])?.first { $0["id"] as? String == "one" })
        XCTAssertEqual(reopenedEvent["status"] as? String, "completed")
        XCTAssertEqual(reopenedEvent["completedAt"] as? String, "2026-12-03T10:00:00")
        XCTAssertEqual(reopenedNotifications.latest, [])
        XCTAssertThrowsError(try reopened.execute(command: "completeEvent", payload: ["id": "one"]))
    }

    func testPreferenceValuesAreJudgedIdenticallyByEngineAndServices() throws {
        let harness = try Harness(initialPermission: "authorized", requestedPermission: "authorized")
        defer { harness.tearDown() }
        let suite = "GboardSystemServicesTests.Prefs." + UUID().uuidString
        let defaults = UserDefaults(suiteName: suite)!
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        defer {
            defaults.removePersistentDomain(forName: suite)
            try? FileManager.default.removeItem(at: directory)
        }
        let engine = try BoardEngine(databaseURL: directory.appendingPathComponent("gboard.sqlite"), defaults: defaults)
        let grid: [(key: String, value: Any, valid: Bool)] = [
            ("theme", "dark", true),
            ("theme", "sepia", false),
            ("displayAnchor", "当前光标屏", true),
            ("displayAnchor", "右侧屏幕", false),
            ("archivePurgeDays", 30, true),
            ("archivePurgeDays", 7, false),
            ("launchAtLogin", true, true),
            ("hotkey", "⌘X", false),
            ("unknown", 1, false)
        ]
        for entry in grid {
            let engineAccepted = (try? engine.execute(command: "updatePref", payload: ["key": entry.key, "value": entry.value])) != nil
            let servicesResult = try? harness.services.handle(command: "updatePref", payload: ["key": entry.key, "value": entry.value])
            let composedAccepted = servicesResult != nil ? true : engineAccepted
            XCTAssertEqual(engineAccepted, entry.valid, "engine verdict for \(entry.key)")
            XCTAssertEqual(composedAccepted, entry.valid, "composed verdict for \(entry.key)")
        }
    }
}

@MainActor
private final class Harness {
    let panel: HarnessPanel
    let services: GboardSystemServices
    let notifications: NotificationDouble
    let launch: LaunchDouble
    let defaults: UserDefaults
    private(set) var summons = 0
    private(set) var returns = 0
    private let suite: String
    private let directory: URL
    static var visibleArea: CGRect { NSScreen.screens[0].visibleFrame }
    static var draggedFrame: CGRect { CGRect(x: visibleArea.minX + 200, y: visibleArea.minY + 120, width: 760, height: 518) }

    init(initialPermission: String, requestedPermission: String, launchEnabled: Bool = false, tagPickerCursor: (any TagPickerCursor)? = nil, boardFrameAnimator: (any BoardFrameAnimating)? = nil) throws {
        suite = "GboardSystemServicesTests." + UUID().uuidString
        directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        defaults = UserDefaults(suiteName: suite)!
        notifications = NotificationDouble(initialStatus: initialPermission, requestedStatus: requestedPermission)
        launch = LaunchDouble(isEnabled: launchEnabled)
        panel = HarnessPanel(contentRect: NSRect(x: 0, y: 0, width: 760, height: 518), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        services = GboardSystemServices(panel: panel, dataDirectory: directory, preferences: BoardPreferences(defaults: defaults), notifications: notifications, launch: launch, tagPickerCursor: tagPickerCursor, boardFrameAnimator: boardFrameAnimator)
        services.onSummon = { self.summons += 1 }
        services.onReturnToDesktop = { self.returns += 1 }
    }

    func tearDown() {
        services.stop()
        defaults.removePersistentDomain(forName: suite)
        try? FileManager.default.removeItem(at: directory)
        panel.close()
    }
}

private final class HarnessPanel: NSPanel, BoardUserFrameAdjusting, BoardPresenting {
    var isUserAdjustingFrame = false
    var requestedFront: Bool?
    var isFront: Bool { requestedFront ?? (level == .floating) }
}

private final class NotificationDouble: BoardNotificationServicing {
    var onAction: (@Sendable (String, String) -> Void)?
    var onError: (@Sendable (Error) -> Void)?
    private let initialStatus: String
    private let requestedStatus: String
    private(set) var authorizationRequested = false
    private(set) var batches: [[EventNotification]] = []
    var latest: [EventNotification] { batches.last ?? [] }

    init(initialStatus: String, requestedStatus: String) {
        self.initialStatus = initialStatus
        self.requestedStatus = requestedStatus
    }

    func fireAction(eventID: String, action: String) {
        onAction?(eventID, action)
    }

    func replacePending(_ notifications: [EventNotification]) {
        batches.append(notifications)
    }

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

@MainActor
private final class BoardFrameAnimatorDouble: BoardFrameAnimating {
    struct Start {
        let panel: NSPanel
        let start: CGRect
        let end: CGRect
        var isCancelled: Bool
    }

    private(set) var starts: [Start] = []
    private var completions: [() -> Void] = []

    func animateFrame(of panel: NSPanel, from start: CGRect, to end: CGRect, completion: @escaping () -> Void) {
        starts.append(Start(panel: panel, start: start, end: end, isCancelled: false))
        completions.append(completion)
    }

    func cancelAnimation() {
        if let current = starts.indices.last(where: { !starts[$0].isCancelled }) {
            starts[current].isCancelled = true
        }
    }

    func deliverCompletion() { completions.last?() }
}

final class NativeNotificationSyncPlanTests: XCTestCase {
    private let now = ISO8601DateFormatter().date(from: "2026-12-03T10:00:00Z")!

    private func reminder(fireAt: Date, wakeCatchUp: Bool = false, id: String = "gboard.event.one.2026-12-03T08:30:00") -> EventNotification {
        EventNotification(id: id, eventID: "one", title: "Standup", note: "", fireAt: fireAt, wakeCatchUp: wakeCatchUp)
    }

    func testClearedDeliveredBannerNeverReissuesOnOrdinarySyncOrWake() {
        let issued = NativeNotificationClient.syncPlan(desired: [reminder(fireAt: now.addingTimeInterval(-3600))], validIDs: [reminder(fireAt: now).id], pendingIDs: [], deliveredIDs: [], issuedIDs: [reminder(fireAt: now).id], now: now)
        XCTAssertEqual(issued.add, [])
        XCTAssertEqual(issued.markIssued, [])
        let wake = NativeNotificationClient.syncPlan(desired: [reminder(fireAt: now.addingTimeInterval(1), wakeCatchUp: true)], validIDs: [reminder(fireAt: now).id], pendingIDs: [], deliveredIDs: [], issuedIDs: [reminder(fireAt: now).id], now: now)
        XCTAssertEqual(wake.add, [])
        XCTAssertEqual(wake.markIssued, [])
    }

    func testOrdinarySyncSkipsDueReminderWhileWakeSignalDeliversItOnce() {
        let due = reminder(fireAt: now.addingTimeInterval(-3600))
        let ordinary = NativeNotificationClient.syncPlan(desired: [due], validIDs: [due.id], pendingIDs: [], deliveredIDs: [], issuedIDs: [], now: now)
        XCTAssertEqual(ordinary.add, [])
        let wake = reminder(fireAt: now.addingTimeInterval(1), wakeCatchUp: true)
        let delivered = NativeNotificationClient.syncPlan(desired: [wake], validIDs: [wake.id], pendingIDs: [], deliveredIDs: [], issuedIDs: [], now: now)
        XCTAssertEqual(delivered.add.map(\.id), [wake.id])
        XCTAssertEqual(delivered.markIssued, [wake.id])
        let repeated = NativeNotificationClient.syncPlan(desired: [wake], validIDs: [wake.id], pendingIDs: [], deliveredIDs: [], issuedIDs: [wake.id], now: now)
        XCTAssertEqual(repeated.add, [])
    }

    func testObservedDeliveryIsAdoptedAsIssuedOnce() {
        let due = reminder(fireAt: now.addingTimeInterval(-3600))
        let plan = NativeNotificationClient.syncPlan(desired: [due], validIDs: [due.id], pendingIDs: [], deliveredIDs: [due.id], issuedIDs: [], now: now)
        XCTAssertEqual(plan.add, [])
        XCTAssertEqual(plan.markIssued, [due.id])
    }

    func testFutureReminderSchedulesOnceAndPendingRequestIsNotReadded() {
        let future = reminder(fireAt: now.addingTimeInterval(3600))
        let fresh = NativeNotificationClient.syncPlan(desired: [future], validIDs: [future.id], pendingIDs: [], deliveredIDs: [], issuedIDs: [], now: now)
        XCTAssertEqual(fresh.add.map(\.id), [future.id])
        XCTAssertEqual(fresh.markIssued, [])
        let scheduled = NativeNotificationClient.syncPlan(desired: [future], validIDs: [future.id], pendingIDs: [future.id], deliveredIDs: [], issuedIDs: [], now: now)
        XCTAssertEqual(scheduled.add, [])
    }

    func testStalePendingAndDeliveredRequestsAreRemovedAfterEventLeavesQueue() {
        let staleID = "gboard.event.gone.2026-12-03T08:30:00"
        let foreignID = "com.other.app.notification"
        let plan = NativeNotificationClient.syncPlan(desired: [], validIDs: [], pendingIDs: [staleID, foreignID], deliveredIDs: [staleID, foreignID], issuedIDs: [], now: now)
        XCTAssertEqual(plan.removePending, [staleID])
        XCTAssertEqual(plan.removeDelivered, [staleID])
    }

    func testIssueStorePersistsAndPrunesMarksByDay() throws {
        let suite = "NativeNotificationSyncPlanTests." + UUID().uuidString
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        let store = ReminderIssueStore(defaults: defaults)
        store.markIssued("a", day: "2026-12-02")
        store.markIssued("b", day: "2026-12-03")
        XCTAssertEqual(store.issuedIDs(), ["a", "b"])
        store.pruneIssued(earlierThan: "2026-12-03")
        XCTAssertEqual(store.issuedIDs(), ["b"])
        store.markIssued("b", day: "2026-12-03")
        XCTAssertEqual(store.issuedIDs(), ["b"])
    }
}

final class NativeNotificationActionRouteTests: XCTestCase {
    func testCompleteActionRoutesToEventID() {
        XCTAssertEqual(NativeNotificationClient.route(userInfo: ["eventID": "one"], actionIdentifier: "complete"), "one")
    }

    func testSystemActionIdentifiersNeverRoute() {
        XCTAssertNil(NativeNotificationClient.route(userInfo: ["eventID": "one"], actionIdentifier: UNNotificationDefaultActionIdentifier))
        XCTAssertNil(NativeNotificationClient.route(userInfo: ["eventID": "one"], actionIdentifier: UNNotificationDismissActionIdentifier))
    }

    func testCompleteActionWithoutStringEventIDDoesNotRoute() {
        XCTAssertNil(NativeNotificationClient.route(userInfo: [:], actionIdentifier: "complete"))
        XCTAssertNil(NativeNotificationClient.route(userInfo: ["eventID": 42], actionIdentifier: "complete"))
    }
}
