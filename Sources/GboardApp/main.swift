import AppKit

@MainActor
final class GboardApp: NSObject, NSApplicationDelegate {
    private var board: DesktopBoard?
    private var engine: BoardEngine?
    private var services: GboardSystemServices?

    func applicationDidFinishLaunching(_ notification: Notification) {
        if ProcessInfo.processInfo.environment["XCTestConfigurationFilePath"] != nil || NSClassFromString("XCTestCase") != nil { return }
        let board = DesktopBoard()
        self.board = board
        do {
            let dataDirectory = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true).appendingPathComponent(BoardIdentity.current.dataDirectoryName, isDirectory: true)
            let services = GboardSystemServices(panel: board, dataDirectory: dataDirectory)
            let engine = try BoardEngine(databaseURL: dataDirectory.appendingPathComponent("gboard.sqlite"), notificationClient: services.notifications)
            self.engine = engine
            self.services = services
            board.bridge.bootstrapProvider = { [weak self] in
                guard let self else { return [:] }
                var snapshot = services.snapshot()
                snapshot["state"] = try self.snapshot()
                return snapshot
            }
            board.bridge.commandHandler = { [weak self] command, payload in
                guard let self else { throw selfUnavailable() }
                if try services.handle(command: command, payload: payload) == nil {
                    _ = try engine.execute(command: command, payload: payload)
                }
                let snapshot = try self.snapshot()
                board.bridge.send(event: "stateDidSync", payload: snapshot)
                return snapshot
            }
            services.onSummon = { [weak board] in board?.showFront() }
            services.onReturnToDesktop = { [weak board] in board?.returnToDesktop() }
            services.onCalendarSync = { [weak self] in
                self?.perform {
                    try engine.syncCalendar()
                    board.bridge.send(event: "stateDidSync", payload: try self?.snapshot() ?? [:])
                }
            }
            services.onWake = { [weak self] in
                self?.perform {
                    try engine.catchUpAfterWake()
                    board.bridge.send(event: "stateDidSync", payload: try self?.snapshot() ?? [:])
                }
            }
            services.onEvent = { [weak self, weak board] event, payload in
                board?.bridge.send(event: event, payload: payload)
                if event.hasPrefix("tagGesture") { return }
                self?.perform {
                    board?.bridge.send(event: "stateDidSync", payload: try self?.snapshot() ?? [:])
                }
            }
            services.onNotificationAction = { [weak self] eventID, _ in
                self?.perform {
                    _ = try engine.execute(command: "completeEvent", payload: ["id": eventID])
                    board.bridge.send(event: "stateDidSync", payload: try self?.snapshot() ?? [:])
                }
            }
            services.onError = { [weak self] error in self?.report(error) }
            try services.start()
            board.load()
            if BoardIdentity.current == .development { services.summon() }
        } catch {
            report(error)
            NSApp.terminate(nil)
        }
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        services?.summon()
        return false
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }

    func applicationWillTerminate(_ notification: Notification) { services?.stop() }

    private func snapshot() throws -> [String: Any] {
        guard let engine, let services else { throw selfUnavailable() }
        var state = try engine.snapshot()
        var prefs = state["prefs"] as? [String: Any] ?? [:]
        prefs.merge(services.snapshot()["prefs"] as? [String: Any] ?? [:]) { _, new in new }
        state["prefs"] = prefs
        return state
    }

    private func perform(_ operation: () throws -> Void) {
        do { try operation() }
        catch { report(error) }
    }

    private func report(_ error: Error) {
        NSLog("Gboard: %@", error.localizedDescription)
        board?.bridge.send(event: "operationDidFail", payload: ["message": error.localizedDescription])
    }
}

private func selfUnavailable() -> Error {
    NSError(domain: "Gboard", code: 1, userInfo: [NSLocalizedDescriptionKey: "Gboard is unavailable"])
}

MainActor.assumeIsolated {
    let app = NSApplication.shared
    let delegate = GboardApp()
    app.setActivationPolicy(.accessory)
    app.delegate = delegate
    app.run()
}
