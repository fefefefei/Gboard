import Foundation
import CoreGraphics

public struct BoardPresentationTransition {
    private static let duration: TimeInterval = 0.12
    private static let maximumScaleReduction: CGFloat = 0.02
    private var progress: CGFloat = 0
    private var lastFrameTime: TimeInterval = 0
    public private(set) var isFront = false

    private var target: CGFloat { isFront ? 1 : 0 }
    public var isSettled: Bool { progress == target }
    public var shouldLower: Bool { !isFront && progress <= 0.5 }

    public var scale: CGFloat {
        let amount = 4 * progress * (1 - progress)
        return 1 - Self.maximumScaleReduction * amount * amount
    }

    public init() {}

    public mutating func setFront(_ isFront: Bool, at time: TimeInterval) {
        self.isFront = isFront
        lastFrameTime = time
    }

    public mutating func step(at time: TimeInterval, reducedMotion: Bool) {
        let elapsed = max(0, time - lastFrameTime)
        lastFrameTime = time
        if reducedMotion {
            progress = target
            return
        }

        let distance = CGFloat(elapsed / Self.duration)
        progress = isFront ? min(target, progress + distance) : max(target, progress - distance)
    }
}
