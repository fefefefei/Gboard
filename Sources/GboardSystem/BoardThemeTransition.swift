import Foundation
import CoreGraphics

public struct BoardThemeTransition {
    public static let duration: TimeInterval = DesignTokens.themeFadeDuration
    public private(set) var fromDark: Bool
    public private(set) var toDark: Bool
    public private(set) var currentDark: Bool
    public private(set) var isActive = false
    private var progress: CGFloat = 1
    private var target: CGFloat = 1
    private var stepTime: TimeInterval?

    public init(dark: Bool = true) {
        fromDark = dark
        toDark = dark
        currentDark = dark
    }

    public var fraction: CGFloat {
        progress < 0.5 ? 4 * progress * progress * progress : 1 - pow(-2 * progress + 2, 3) / 2
    }

    public var isSettled: Bool { progress == target }

    @discardableResult
    public mutating func retarget(toDark dark: Bool, at time: TimeInterval) -> Bool {
        let startsPair = !isActive
        if startsPair {
            fromDark = currentDark
            toDark = dark
            progress = 0
            target = 1
            isActive = true
        } else {
            target = dark == toDark ? 1 : 0
        }
        stepTime = time
        return startsPair
    }

    public mutating func step(at time: TimeInterval) {
        guard isActive else { return }
        // 系统卡顿后的大间隔回调不能让材质跳到端点
        let dt = min(max(time - (stepTime ?? time), 0), 1.0 / 15.0)
        stepTime = time
        let delta = CGFloat(dt / Self.duration)
        progress = target > progress ? min(1, progress + delta) : max(0, progress - delta)
    }

    public func material(dark: BoardGlassMaterial, light: BoardGlassMaterial) -> BoardGlassMaterial {
        (fromDark ? dark : light).interpolated(to: toDark ? dark : light, fraction: fraction)
    }

    @discardableResult
    public mutating func finish() -> Bool {
        progress = target
        currentDark = target == 1 ? toDark : fromDark
        isActive = false
        stepTime = nil
        return target == 1
    }

    public mutating func reset(dark: Bool) {
        self = BoardThemeTransition(dark: dark)
    }
}
