import Foundation
import CoreGraphics

public struct BoardGlassMaterial: Equatable {
    public var blur: CGFloat
    public var saturation: CGFloat
    public var brightness: CGFloat
    public var contrast: CGFloat
    public var style: String
    public var tintRed: CGFloat
    public var tintGreen: CGFloat
    public var tintBlue: CGFloat
    public var tintOpacity: CGFloat
    public var scrim: Int
    public var tintOpacityReduced: Bool

    public init(blur: CGFloat, saturation: CGFloat, brightness: CGFloat, contrast: CGFloat, style: String, tintRed: CGFloat, tintGreen: CGFloat, tintBlue: CGFloat, tintOpacity: CGFloat, scrim: Int, tintOpacityReduced: Bool) {
        self.blur = blur
        self.saturation = saturation
        self.brightness = brightness
        self.contrast = contrast
        self.style = style
        self.tintRed = tintRed
        self.tintGreen = tintGreen
        self.tintBlue = tintBlue
        self.tintOpacity = tintOpacity
        self.scrim = scrim
        self.tintOpacityReduced = tintOpacityReduced
    }

    public func interpolated(to target: BoardGlassMaterial, fraction t: CGFloat) -> BoardGlassMaterial {
        let clamped = min(max(t, 0), 1)
        let mix = { (a: CGFloat, b: CGFloat) in a + (b - a) * clamped }
        return BoardGlassMaterial(
            blur: mix(blur, target.blur),
            saturation: mix(saturation, target.saturation),
            brightness: mix(brightness, target.brightness),
            contrast: mix(contrast, target.contrast),
            style: clamped >= 0.5 ? target.style : style,
            tintRed: mix(tintRed, target.tintRed),
            tintGreen: mix(tintGreen, target.tintGreen),
            tintBlue: mix(tintBlue, target.tintBlue),
            tintOpacity: mix(tintOpacity, target.tintOpacity),
            scrim: clamped >= 0.5 ? target.scrim : scrim,
            tintOpacityReduced: clamped >= 0.5 ? target.tintOpacityReduced : tintOpacityReduced
        )
    }
}

public struct BoardPresentationSpring {
    public static let stiffness: CGFloat = 400
    public static let damping: CGFloat = 36
    public static let desktopScale: CGFloat = 0.94
    public static let desktopCrossingProgress: CGFloat = 0.18
    public static let restPixels: CGFloat = 0.5
    public static let restPixelsPerSecond: CGFloat = 6
    public static let darkGlass = BoardGlassMaterial(
        blur: 3.0,
        saturation: 2.5,
        brightness: 0,
        contrast: 1.5,
        style: "clear",
        tintRed: 10.0 / 255.0,
        tintGreen: 12.0 / 255.0,
        tintBlue: 16.0 / 255.0,
        tintOpacity: 0.8,
        scrim: 2,
        tintOpacityReduced: false
    )
    public static let lightGlass = BoardGlassMaterial(
        blur: 4.0,
        saturation: 1.0,
        brightness: -0.1,
        contrast: 1.0,
        style: "clear",
        tintRed: 0.968,
        tintGreen: 0.964,
        tintBlue: 0.953,
        tintOpacity: 0.0,
        scrim: 0,
        tintOpacityReduced: false
    )

    public private(set) var progress: CGFloat = 0
    public private(set) var velocity: CGFloat = 0
    public private(set) var isFront = false
    public private(set) var isSettled = true
    private var returnPeak: CGFloat = 0
    private var hasCrossed = false
    private var stepTime: TimeInterval?

    public var scale: CGFloat { Self.desktopScale + (1 - Self.desktopScale) * progress }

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
