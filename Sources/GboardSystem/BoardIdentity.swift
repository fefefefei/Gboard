import Foundation

public enum BoardIdentity: String {
    case release = "com.fefefefei.Gboard"
    case development = "com.fefefefei.Gboard.dev"

    public static var current: BoardIdentity { BoardIdentity(bundleIdentifier: Bundle.main.bundleIdentifier) }

    public init(bundleIdentifier: String?) {
        // 正式数据目录只属于正式身份，其余身份一律按开发版隔离
        self = BoardIdentity(rawValue: bundleIdentifier ?? "") ?? .development
    }

    public var dataDirectoryName: String {
        self == .release ? "Gboard" : "Gboard-Dev"
    }
}
