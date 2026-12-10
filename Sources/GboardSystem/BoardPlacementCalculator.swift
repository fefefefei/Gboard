import Foundation
import CoreGraphics

public enum BoardDisplayAnchor: String, Codable, Sendable {
    case resident = "常驻显示器"
    case mouse = "当前光标屏"
}

public struct BoardScreen: Equatable, Sendable {
    public let id: String
    public let visibleFrame: CGRect
    public let isMain: Bool

    public init(id: String, visibleFrame: CGRect, isMain: Bool = false) {
        self.id = id
        self.visibleFrame = visibleFrame
        self.isMain = isMain
    }
}

public struct BoardPlacementMemory: Codable, Equatable, Sendable {
    public let screenID: String
    public let relativeOrigin: CGPoint
    public let size: CGSize

    public init(screenID: String, relativeOrigin: CGPoint, size: CGSize) {
        self.screenID = screenID
        self.relativeOrigin = relativeOrigin
        self.size = size
    }
}

public struct BoardPlacement: Equatable, Sendable {
    public let frame: CGRect
    public let screenID: String
    public let isFallback: Bool
}

public enum BoardSizePreset: CaseIterable {
    case `default`, extraLarge, board

    private static let step = BoardPlacementCalculator.gridStep

    public var size: CGSize {
        switch self {
        case .default: return CGSize(width: 4 * Self.step, height: 5 * Self.step)
        case .extraLarge: return CGSize(width: 8 * Self.step, height: 4 * Self.step)
        case .board: return CGSize(width: 8 * Self.step, height: 6 * Self.step)
        }
    }
}

public enum BoardPlacementCalculator {
    // 预设尺寸与缩放吸附共用与原生桌面组件对齐的 90pt 栅格
    public static let gridStep: CGFloat = 90
    public static let snapTolerance: CGFloat = 12
    public static let defaultSize = BoardSizePreset.default.size
    public static let minimumSize = CGSize(width: 4 * gridStep, height: 4 * gridStep)

    public static func snapLength(_ length: CGFloat, minimum: CGFloat) -> CGFloat? {
        let target = max(minimum, (length / gridStep).rounded() * gridStep)
        return abs(target - length) <= snapTolerance ? target : nil
    }

    public static func place(memory: BoardPlacementMemory?, screens: [BoardScreen], anchor: BoardDisplayAnchor, mouseLocation: CGPoint) -> BoardPlacement? {
        let available = screens.filter { $0.visibleFrame.width > 0 && $0.visibleFrame.height > 0 }
        guard let main = available.first(where: \.isMain) ?? available.first else { return nil }
        let resident = available.first { $0.id == memory?.screenID }
        let mouse = available.first { $0.visibleFrame.contains(mouseLocation) }
        let target = anchor == .mouse ? mouse ?? main : resident ?? main
        let area = target.visibleFrame
        let requested = memory?.size ?? defaultSize
        let size = CGSize(width: min(area.width, max(minimumSize.width, requested.width)), height: min(area.height, max(minimumSize.height, requested.height)))
        let offset = memory?.relativeOrigin ?? CGPoint(x: (area.width - size.width) / 2, y: (area.height - size.height) / 2)
        let x = max(area.minX, min(area.maxX - size.width, area.minX + offset.x))
        let y = max(area.minY, min(area.maxY - size.height, area.minY + offset.y))
        return BoardPlacement(frame: CGRect(origin: CGPoint(x: x, y: y), size: size), screenID: target.id, isFallback: anchor == .resident && memory != nil && resident == nil)
    }

    public static func revealAnchor(frame: CGRect, screens: [BoardScreen], anchor: BoardDisplayAnchor, mouseLocation: CGPoint) -> BoardDisplayAnchor? {
        let available = screens.filter { $0.visibleFrame.width > 0 && $0.visibleFrame.height > 0 }
        let visibleArea = available.reduce(CGFloat.zero) { $0 + overlap(frame, $1.visibleFrame) }
        guard visibleArea >= frame.width * frame.height / 4 else { return anchor }
        guard anchor == .mouse, let cursor = available.first(where: { $0.visibleFrame.contains(mouseLocation) }) else { return nil }
        return cursor.id == dominantScreen(for: frame, in: available)?.id ? nil : anchor
    }

    public static func dominantScreen(for frame: CGRect, in screens: [BoardScreen]) -> BoardScreen? {
        screens.max { overlap(frame, $0.visibleFrame) < overlap(frame, $1.visibleFrame) }
    }

    public static func remember(frame: CGRect, screen: BoardScreen) -> BoardPlacementMemory {
        BoardPlacementMemory(screenID: screen.id, relativeOrigin: CGPoint(x: frame.minX - screen.visibleFrame.minX, y: frame.minY - screen.visibleFrame.minY), size: frame.size)
    }

    private static func overlap(_ frame: CGRect, _ area: CGRect) -> CGFloat {
        let intersection = frame.intersection(area)
        return intersection.width * intersection.height
    }
}
