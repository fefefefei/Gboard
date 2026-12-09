import CoreGraphics

public enum BoardMissionControl {
    public struct Window {
        public let owner: String
        public let layer: Int
        public let bounds: CGRect

        public init(owner: String, layer: Int, bounds: CGRect) {
            self.owner = owner
            self.layer = layer
            self.bounds = bounds
        }
    }

    public static func isActive(windows: [Window], screens: [CGSize]) -> Bool {
        windows.contains { window in
            let overlay = (window.owner == "com.apple.dock" && window.layer == 18)
                || (window.owner == "com.apple.WindowManager" && window.layer == 19)
            return overlay && screens.contains {
                abs($0.width - window.bounds.width) < 2 && abs($0.height - window.bounds.height) < 2
            }
        }
    }

    public static func isVisible(active: Bool, isFront: Bool) -> Bool {
        !active
    }
}
