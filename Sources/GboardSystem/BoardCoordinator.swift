import Foundation

@MainActor
public final class BoardCoordinator {
    public enum RefreshReason {
        case calendar, wake
    }

    private let engine: BoardEngine
    private let services: GboardSystemServices

    public init(engine: BoardEngine, services: GboardSystemServices) {
        self.engine = engine
        self.services = services
    }

    public func execute(command: String, payload: [String: Any] = [:]) throws -> [String: Any] {
        switch try services.handle(command: command, payload: payload) {
        case .unhandled:
            return mergingPreferences(into: try engine.execute(command: command, payload: payload))
        case .handled:
            if command == "updatePref", payload["key"] as? String == "archivePurgeDays" { try engine.syncCalendar() }
            return try snapshot()
        }
    }

    public func refresh(reason: RefreshReason) throws -> [String: Any] {
        switch reason {
        case .calendar: try engine.syncCalendar()
        case .wake: try engine.catchUpAfterWake()
        }
        return try snapshot()
    }

    public func snapshot() throws -> [String: Any] {
        mergingPreferences(into: try engine.snapshot())
    }

    private func mergingPreferences(into snapshot: [String: Any]) -> [String: Any] {
        var state = snapshot
        state["prefs"] = services.snapshot()["prefs"]
        return state
    }
}
