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

public extension BoardGlassMaterial {
    static let dark = BoardGlassMaterial(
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
    static let light = BoardGlassMaterial(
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

}
