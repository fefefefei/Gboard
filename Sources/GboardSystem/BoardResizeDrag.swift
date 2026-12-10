import Foundation
import CoreGraphics

public enum BoardResizeEdge: CaseIterable {
    case left, right, bottom, top, bottomLeft, bottomRight, topLeft, topRight

    var horizontal: CGFloat {
        switch self {
        case .left, .bottomLeft, .topLeft: return -1
        case .right, .bottomRight, .topRight: return 1
        default: return 0
        }
    }

    var vertical: CGFloat {
        switch self {
        case .bottom, .bottomLeft, .bottomRight: return -1
        case .top, .topLeft, .topRight: return 1
        default: return 0
        }
    }

    var isCorner: Bool { horizontal != 0 && vertical != 0 }

    func placement(in bounds: CGRect, band: CGFloat, cornerRadius: CGFloat) -> CGRect {
        let span = CGSize(width: bounds.width - 2 * cornerRadius, height: bounds.height - 2 * cornerRadius)
        switch self {
        case .left: return CGRect(x: bounds.minX, y: bounds.minY + cornerRadius, width: band, height: span.height)
        case .right: return CGRect(x: bounds.maxX - band, y: bounds.minY + cornerRadius, width: band, height: span.height)
        case .bottom: return CGRect(x: bounds.minX + cornerRadius, y: bounds.minY, width: span.width, height: band)
        case .top: return CGRect(x: bounds.minX + cornerRadius, y: bounds.maxY - band, width: span.width, height: band)
        case .bottomLeft: return CGRect(x: bounds.minX, y: bounds.minY, width: cornerRadius, height: cornerRadius)
        case .bottomRight: return CGRect(x: bounds.maxX - cornerRadius, y: bounds.minY, width: cornerRadius, height: cornerRadius)
        case .topLeft: return CGRect(x: bounds.minX, y: bounds.maxY - cornerRadius, width: cornerRadius, height: cornerRadius)
        case .topRight: return CGRect(x: bounds.maxX - cornerRadius, y: bounds.maxY - cornerRadius, width: cornerRadius, height: cornerRadius)
        }
    }
}


public extension BoardPlacementCalculator {
    static func resizeEdge(at point: CGPoint, bounds: CGRect, visibleFrame visible: CGRect, cornerRadius: CGFloat) -> BoardResizeEdge? {
        guard bounds.contains(point), bounds.width > 0 else { return nil }
        guard CGPath(roundedRect: bounds, cornerWidth: cornerRadius, cornerHeight: cornerRadius, transform: nil).contains(point) else { return nil }
        let sideReach: CGFloat = 24
        let controlReach: CGFloat = 16
        let outwardReach: CGFloat = 12
        let outer = visible.insetBy(dx: -outwardReach, dy: -outwardReach)
        let radius = cornerRadius * visible.width / bounds.width + outwardReach
        for edge in BoardResizeEdge.allCases {
            let nearControls = point.y > visible.maxY - 2 * cornerRadius || point.y < visible.minY + 2 * cornerRadius
            let reach = edge.horizontal != 0 && !edge.isCorner && !nearControls ? sideReach : controlReach
            let band = outwardReach + reach
            let region = edge.placement(in: outer, band: band, cornerRadius: radius)
            guard region.contains(point) else { continue }
            if !edge.isCorner { return edge }
            let center = CGPoint(x: edge.horizontal < 0 ? region.maxX : region.minX, y: edge.vertical < 0 ? region.maxY : region.minY)
            let distance = hypot(point.x - center.x, point.y - center.y)
            if distance <= radius && distance >= radius - band { return edge }
        }
        return nil
    }
}

public struct BoardResizeDrag {
    public let edge: BoardResizeEdge
    private let startFrame: CGRect
    private let startLocation: CGPoint
    private let minimum: CGSize
    private let scale: CGFloat
    private var snappedWidth: CGFloat?
    private var snappedHeight: CGFloat?

    public struct Result {
        public let frame: CGRect
        public let newSnaps: Int
    }

    public init(edge: BoardResizeEdge, frame: CGRect, pointer: CGPoint, minimum: CGSize, scale: CGFloat = 1) {
        self.edge = edge
        self.startFrame = frame
        self.startLocation = pointer
        self.minimum = CGSize(width: minimum.width * scale, height: minimum.height * scale)
        self.scale = scale
    }

    public mutating func update(pointer location: CGPoint, bypassSnap: Bool) -> Result {
        var newSnaps = 0
        var frame = startFrame
        if edge.horizontal < 0 {
            frame.origin.x = min(startFrame.maxX - minimum.width, location.x - startLocation.x + startFrame.minX)
            frame.size.width = startFrame.maxX - frame.origin.x
        } else if edge.horizontal > 0 {
            frame.size.width = max(minimum.width, startFrame.width + location.x - startLocation.x)
        }
        if edge.vertical < 0 {
            frame.origin.y = min(startFrame.maxY - minimum.height, location.y - startLocation.y + startFrame.minY)
            frame.size.height = startFrame.maxY - frame.origin.y
        } else if edge.vertical > 0 {
            frame.size.height = max(minimum.height, startFrame.height + location.y - startLocation.y)
        }
        if edge.horizontal != 0 {
            let target = bypassSnap ? nil : snapLength(frame.width, minimum: minimum.width)
            if let target {
                if target != snappedWidth { newSnaps += 1 }
                frame.size.width = target
                if edge.horizontal < 0 { frame.origin.x = startFrame.maxX - target }
            }
            snappedWidth = target
        }
        if edge.vertical != 0 {
            let target = bypassSnap ? nil : snapLength(frame.height, minimum: minimum.height)
            if let target {
                if target != snappedHeight { newSnaps += 1 }
                frame.size.height = target
                if edge.vertical < 0 { frame.origin.y = startFrame.maxY - target }
            }
            snappedHeight = target
        }
        return Result(frame: frame, newSnaps: newSnaps)
    }

    private func snapLength(_ length: CGFloat, minimum: CGFloat) -> CGFloat? {
        BoardPlacementCalculator.snapLength(length / scale, minimum: minimum / scale).map { $0 * scale }
    }
}
