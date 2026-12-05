import Foundation
import CoreGraphics

public struct BoardVeilShade: Equatable {
    public let red: CGFloat
    public let green: CGFloat
    public let blue: CGFloat
    public let opacity: CGFloat

    public init(red: CGFloat, green: CGFloat, blue: CGFloat, opacity: CGFloat) {
        self.red = red
        self.green = green
        self.blue = blue
        self.opacity = opacity
    }
}

public struct BoardPresentationSpring {
    public static let stiffness: CGFloat = 400
    public static let damping: CGFloat = 36
    public static let desktopScale: CGFloat = 0.94
    public static let desktopCrossingProgress: CGFloat = 0.18
    public static let restPixels: CGFloat = 0.5
    public static let restPixelsPerSecond: CGFloat = 6
    // 黑纱画在玻璃之上，alpha 决定玻璃透出多少；两组值拉开，聚焦接近实色，停留明显透
    public static let frontShade = BoardVeilShade(red: 0.02, green: 0.022, blue: 0.03, opacity: 0.92)
    public static let desktopShade = BoardVeilShade(red: 0.02, green: 0.022, blue: 0.03, opacity: 0.4)

    public private(set) var progress: CGFloat = 0
    public private(set) var velocity: CGFloat = 0
    public private(set) var isFront = false
    public private(set) var isSettled = true
    private var returnPeak: CGFloat = 0
    private var hasCrossed = false
    private var stepTime: TimeInterval?

    public var scale: CGFloat { Self.desktopScale + (1 - Self.desktopScale) * progress }
    public func veilShade(front: BoardVeilShade = Self.frontShade, desktop: BoardVeilShade = Self.desktopShade) -> BoardVeilShade {
        let amount = min(1, max(0, progress))
        func channel(_ summoned: CGFloat, _ resting: CGFloat) -> CGFloat { resting + (summoned - resting) * amount }
        return BoardVeilShade(
            red: channel(front.red, desktop.red),
            green: channel(front.green, desktop.green),
            blue: channel(front.blue, desktop.blue),
            opacity: channel(front.opacity, desktop.opacity)
        )
    }

    public init() {}

    public mutating func summon(at time: TimeInterval) {
        isFront = true
        hasCrossed = false
        isSettled = false
        stepTime = time
    }

    public mutating func returnToDesktop(at time: TimeInterval) {
        if isFront { returnPeak = max(0, progress) }
        isFront = false
        isSettled = false
        stepTime = time
    }

    @discardableResult
    public mutating func step(at time: TimeInterval, reducedMotion: Bool, travelPixels: CGFloat) -> Bool {
        // display link 在系统卡顿后会补发大间隔回调，dt 封顶防止弹簧跳变
        let substep = CGFloat(min(time - (stepTime ?? time), 1 / 30)) / 4
        stepTime = time
        let target: CGFloat = isFront ? 1 : 0
        let damping = reducedMotion ? 2 * sqrt(Self.stiffness) : Self.damping
        for _ in 0..<4 {
            let previous = progress
            velocity += (Self.stiffness * (target - progress) - damping * velocity) * substep
            progress += velocity * substep
            if reducedMotion && (previous - target) * (progress - target) <= 0 {
                progress = target
                velocity = 0
            }
        }
        if !isFront { returnPeak = max(returnPeak, progress) }
        let distance = abs(progress - target)
        let settled = distance * travelPixels < Self.restPixels
            && abs(velocity) * travelPixels < Self.restPixelsPerSecond
        if settled {
            progress = target
            velocity = 0
        }
        isSettled = settled
        if !isFront && velocity <= 0 && progress <= returnPeak * Self.desktopCrossingProgress && !hasCrossed {
            hasCrossed = true
            return true
        }
        return false
    }
}
