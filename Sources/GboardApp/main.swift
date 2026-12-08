import AppKit

@MainActor
final class GboardApp: NSObject, NSApplicationDelegate {
    private var coordinator: BoardCoordinator?
    private var board: DesktopBoard?
    private var services: GboardSystemServices?
    #if DEBUG
    private var palette: BoardPaletteController?
    private var paletteMonitor: Any?
    #endif

    func applicationDidFinishLaunching(_ notification: Notification) {
        if ProcessInfo.processInfo.environment["XCTestConfigurationFilePath"] != nil || NSClassFromString("XCTestCase") != nil { return }
        let board = DesktopBoard()
        self.board = board
        do {
            let dataDirectory = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true).appendingPathComponent(BoardIdentity.current.dataDirectoryName, isDirectory: true)
            let services = GboardSystemServices(panel: board, dataDirectory: dataDirectory)
            let engine = try BoardEngine(databaseURL: dataDirectory.appendingPathComponent("gboard.sqlite"), archivePurgeDays: { services.preferences.archivePurgeDays }, notificationClient: services.notifications)
            let coordinator = BoardCoordinator(engine: engine, services: services)
            self.coordinator = coordinator
            self.services = services
            board.bridge.bootstrapProvider = { [weak self] in
                guard let coordinator = self?.coordinator else { throw selfUnavailable() }
                var snapshot = self?.services?.snapshot() ?? [:]
                snapshot["state"] = try coordinator.snapshot()
                #if DEBUG
                snapshot["sourceCommit"] = ProcessInfo.processInfo.environment["GBOARD_DEV_COMMIT"] ?? "debug"
                #endif
                return snapshot
            }
            #if DEBUG
            board.bridge.onWebReady = { payload in
                let commit = payload["commit"] as? String ?? ProcessInfo.processInfo.environment["GBOARD_DEV_COMMIT"] ?? "debug"
                let pid = ProcessInfo.processInfo.processIdentifier
                print("[GBOARD_READY] pid=\(pid) commit=\(commit) app=\(Bundle.main.bundlePath)")
                fflush(stdout)
            }
            board.bridge.onRuntimeError = { payload in
                let kind = payload["kind"] as? String ?? "error"
                let view = payload["view"] as? String ?? "unknown"
                let commit = payload["commit"] as? String ?? "debug"
                let message = payload["message"] as? String ?? "Unknown error"
                fputs("[GBOARD_RUNTIME_ERROR] kind=\(kind) view=\(view) commit=\(commit) message=\(message)\n", stderr)
                fflush(stderr)
            }
            #endif
            board.bridge.commandHandler = { [weak self, weak board] command, payload in
                guard let coordinator = self?.coordinator else { throw selfUnavailable() }
                let snapshot = try coordinator.execute(command: command, payload: payload)
                board?.bridge.send(event: "stateDidSync", payload: snapshot)
                return snapshot
            }
            services.onSummon = { [weak board] in board?.showFront() }
            services.onReturnToDesktop = { [weak board] in board?.returnToDesktop() }
            services.onCalendarSync = { [weak self] in
                guard let coordinator = self?.coordinator else { return }
                self?.perform {
                    board.bridge.send(event: "stateDidSync", payload: try coordinator.refresh(reason: .calendar))
                }
            }
            services.onWake = { [weak self] in
                guard let coordinator = self?.coordinator else { return }
                self?.perform {
                    board.bridge.send(event: "stateDidSync", payload: try coordinator.refresh(reason: .wake))
                }
            }
            services.onEvent = { [weak self, weak board] event, payload in
                board?.bridge.send(event: event, payload: payload)
                if event.hasPrefix("tagGesture") { return }
                guard let coordinator = self?.coordinator else { return }
                self?.perform {
                    board?.bridge.send(event: "stateDidSync", payload: try coordinator.snapshot())
                }
            }
            services.onNotificationAction = { [weak self] eventID, _ in
                guard let coordinator = self?.coordinator else { return }
                self?.perform {
                    board.bridge.send(event: "stateDidSync", payload: try coordinator.execute(command: "completeEvent", payload: ["id": eventID]))
                }
            }
            services.onError = { [weak self] error in self?.report(error) }
            try services.start()
            board.load()
            #if DEBUG
            paletteMonitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self, weak board] event in
                let flags = event.modifierFlags.intersection([.command, .control, .option, .shift])
                guard event.keyCode == 35, flags == [.command, .option], let self, let board,
                      board.isFront || self.palette?.window.isVisible == true else { return event }
                if self.palette == nil { self.palette = BoardPaletteController(board: board) }
                self.palette?.toggle()
                return nil
            }
            #endif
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

    func applicationWillTerminate(_ notification: Notification) {
        #if DEBUG
        if let paletteMonitor { NSEvent.removeMonitor(paletteMonitor) }
        palette?.stop()
        #endif
        services?.stop()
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
