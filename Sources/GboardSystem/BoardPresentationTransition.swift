import Foundation
import CoreGraphics

public struct BoardPresentationTransition {
    private static let frontScaleIncrease: CGFloat = 0.02
    // ω=64 使未打断全行程在 120 毫秒内单调收敛（ωt≈7.5 → 约 0.117 秒）
    private static let stiffness: CGFloat = 64
    private static let settleDistance = CGFloat(0.0001)
    private static let settleSpeed = CGFloat(0.01)

    public enum Outcome: Equatable {
        case none
        case superseded
        case completed
    }

    public private(set) var isFront = false
    public private(set) var scale: CGFloat = 1
    public private(set) var velocity: CGFloat = 0
    // 静止折回（值从未离开目标）的新转换仍需报告一次 completed
    private var pendingCompletion = false
    private var lastFrameTime: TimeInterval = 0

    private var targetScale: CGFloat { isFront ? 1 + Self.frontScaleIncrease : 1 }

    public var isSettled: Bool { scale == targetScale && velocity == 0 }

    public var shouldLower: Bool { !isFront && scale <= 1 + Self.frontScaleIncrease / 2 }

    public init() {}

    // 重定目标只更新目标；运动中的时间游标保持连续，重复同目标幂等
    @discardableResult
    public mutating func setFront(_ isFront: Bool, at time: TimeInterval) -> Outcome {
        guard isFront != self.isFront else { return .none }
        let superseded = !isSettled
        self.isFront = isFront
        // 静止后起步的新运动从重定目标时刻起算，避免把静止空档算进首步
        if !superseded { lastFrameTime = time }
        // 值已满足新目标时新转换仍需报告一次到达（静止折回）
        pendingCompletion = isSettled
        return superseded ? .superseded : .none
    }

    @discardableResult
    public mutating func step(at time: TimeInterval, reducedMotion: Bool) -> Outcome {
        let elapsed = max(0, time - lastFrameTime)
        lastFrameTime = time
        if pendingCompletion {
            pendingCompletion = false
            return .completed
        }
        guard !isSettled else { return .none }
        if reducedMotion {
            settle(at: targetScale)
            return .completed
        }

        let distance = scale - targetScale
        let impulse = velocity + Self.stiffness * distance
        let decay = CGFloat(exp(-Double(Self.stiffness) * elapsed))
        let advanced = distance + impulse * CGFloat(elapsed)
        var nextScale = targetScale + advanced * decay
        var nextVelocity = (impulse - Self.stiffness * advanced) * decay
        // 仅在触及缩放边界时调整受限方向的速度
        if nextScale < 1 {
            nextScale = 1
            if nextVelocity < 0 { nextVelocity = 0 }
        }
        if nextScale > 1 + Self.frontScaleIncrease {
            nextScale = 1 + Self.frontScaleIncrease
            if nextVelocity > 0 { nextVelocity = 0 }
        }
        scale = nextScale
        velocity = nextVelocity
        if abs(scale - targetScale) <= Self.settleDistance, abs(velocity) <= Self.settleSpeed {
            settle(at: targetScale)
            return .completed
        }
        return .none
    }

    private mutating func settle(at value: CGFloat) {
        scale = value
        velocity = 0
    }
}
