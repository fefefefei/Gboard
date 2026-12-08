import Foundation

public struct BoardHotkey: Codable, Equatable, Sendable {
    public let keyCode: UInt32
    public let modifiers: UInt32
    public let label: String

    public init(keyCode: UInt32, modifiers: UInt32, label: String) {
        self.keyCode = keyCode
        self.modifiers = modifiers
        self.label = label
    }

    public static let initial = BoardHotkey(keyCode: 49, modifiers: 6144, label: "⌃⌥ Space")
}

public enum BoardTheme: String, Codable, Sendable {
    case system
    case dark
    case light
}

public extension BoardPreferences {
    static let allowedArchivePurgeDays = [0, 14, 30]
}

public final class BoardPreferences {
    public let defaults: UserDefaults

    public init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
    }

    public var hotkey: BoardHotkey {
        get {
            guard let value = defaults.dictionary(forKey: "hotkey"),
                  let keyCode = value["keyCode"] as? UInt32,
                  let modifiers = value["modifiers"] as? UInt32,
                  let label = value["label"] as? String else { return .initial }
            return BoardHotkey(keyCode: keyCode, modifiers: modifiers, label: label)
        }
        set { defaults.set(["keyCode": newValue.keyCode, "modifiers": newValue.modifiers, "label": newValue.label], forKey: "hotkey") }
    }

    public var placement: BoardPlacementMemory? {
        get { decode(BoardPlacementMemory.self, key: "boardPlacement") }
        set {
            if let newValue { encode(newValue, key: "boardPlacement") }
            else { defaults.removeObject(forKey: "boardPlacement") }
        }
    }

    public var displayAnchor: BoardDisplayAnchor {
        get { BoardDisplayAnchor(rawValue: defaults.string(forKey: "displayAnchor") ?? "") ?? .resident }
        set { defaults.set(newValue.rawValue, forKey: "displayAnchor") }
    }

    public var theme: BoardTheme {
        get { BoardTheme(rawValue: defaults.string(forKey: "theme") ?? "") ?? .system }
        set { defaults.set(newValue.rawValue, forKey: "theme") }
    }

    public var archivePurgeDays: Int {
        get { defaults.integer(forKey: "archivePurgeDays") }
        set { defaults.set(newValue, forKey: "archivePurgeDays") }
    }

    private func decode<T: Decodable>(_ type: T.Type, key: String) -> T? {
        guard let data = defaults.data(forKey: key) else { return nil }
        return try? JSONDecoder().decode(type, from: data)
    }

    private func encode<T: Encodable>(_ value: T, key: String) {
        if let data = try? JSONEncoder().encode(value) { defaults.set(data, forKey: key) }
    }
}

public extension BoardPreferences {
    static func validateUpdate(key: String, value: Any?) throws {
        let valid: Bool
        switch key {
        case "theme": valid = (value as? String).flatMap(BoardTheme.init(rawValue:)) != nil
        case "displayAnchor": valid = (value as? String).flatMap(BoardDisplayAnchor.init(rawValue:)) != nil
        case "archivePurgeDays": valid = (value as? Int).map(allowedArchivePurgeDays.contains) ?? false
        case "launchAtLogin": valid = value is Bool
        default: valid = false
        }
        guard valid else { throw NSError(domain: "Gboard.Preferences", code: 1, userInfo: [NSLocalizedDescriptionKey: "Invalid preference"]) }
    }
}
