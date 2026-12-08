import CoreGraphics
import XCTest
@testable import Gboard

final class BoardResizeTests: XCTestCase {
    func testResizeHitRegionsFollowVisibleGlassAndExcludeTransparentCornersAndControls() {
        let bounds = CGRect(x: 0, y: 0, width: 400, height: 400)
        let cases: [(CGPoint, BoardResizeEdge)] = [
            (CGPoint(x: 5, y: 200), .left), (CGPoint(x: 395, y: 200), .right),
            (CGPoint(x: 200, y: 5), .bottom), (CGPoint(x: 200, y: 395), .top),
            (CGPoint(x: 10, y: 10), .bottomLeft), (CGPoint(x: 390, y: 10), .bottomRight),
            (CGPoint(x: 10, y: 390), .topLeft), (CGPoint(x: 390, y: 390), .topRight)
        ]
        for (point, edge) in cases {
            XCTAssertEqual(BoardPlacementCalculator.resizeEdge(at: point, bounds: bounds, visibleFrame: bounds, cornerRadius: 28), edge)
        }
        XCTAssertNil(BoardPlacementCalculator.resizeEdge(at: CGPoint(x: 1, y: 1), bounds: bounds, visibleFrame: bounds, cornerRadius: 28))
        XCTAssertNil(BoardPlacementCalculator.resizeEdge(at: CGPoint(x: 200, y: 200), bounds: bounds, visibleFrame: bounds, cornerRadius: 28))
        XCTAssertNil(BoardPlacementCalculator.resizeEdge(at: CGPoint(x: 20, y: 350), bounds: bounds, visibleFrame: bounds, cornerRadius: 28))
        let scaled = bounds.insetBy(dx: 12, dy: 12)
        XCTAssertEqual(BoardPlacementCalculator.resizeEdge(at: CGPoint(x: 30, y: 200), bounds: bounds, visibleFrame: scaled, cornerRadius: 28), .left)
        XCTAssertNil(BoardPlacementCalculator.resizeEdge(at: CGPoint(x: 30, y: 200), bounds: bounds, visibleFrame: bounds, cornerRadius: 28))
    }

    func testEveryResizeDirectionPreservesItsOppositeEdges() {
        let initial = CGRect(x: 100, y: 100, width: 400, height: 400)
        let cases: [(BoardResizeEdge, CGRect)] = [
            (.left, CGRect(x: 130, y: 100, width: 370, height: 400)),
            (.right, CGRect(x: 100, y: 100, width: 430, height: 400)),
            (.bottom, CGRect(x: 100, y: 140, width: 400, height: 360)),
            (.top, CGRect(x: 100, y: 100, width: 400, height: 440)),
            (.bottomLeft, CGRect(x: 130, y: 140, width: 370, height: 360)),
            (.bottomRight, CGRect(x: 100, y: 140, width: 430, height: 360)),
            (.topLeft, CGRect(x: 130, y: 100, width: 370, height: 440)),
            (.topRight, CGRect(x: 100, y: 100, width: 430, height: 440))
        ]
        for (edge, expected) in cases {
            var drag = BoardResizeDrag(edge: edge, frame: initial, pointer: .zero, minimum: CGSize(width: 100, height: 100))
            XCTAssertEqual(drag.update(pointer: CGPoint(x: 30, y: 40), bypassSnap: true).frame, expected)
        }
    }

    func testResizeDragKeepsOppositeCornerAndReportsOnlyNewSnaps() {
        var drag = BoardResizeDrag(edge: .bottomLeft, frame: CGRect(x: 100, y: 100, width: 400, height: 400), pointer: .zero, minimum: CGSize(width: 360, height: 360))
        let snapped = drag.update(pointer: CGPoint(x: -45, y: -45), bypassSnap: false)
        XCTAssertEqual(snapped.frame, CGRect(x: 50, y: 50, width: 450, height: 450))
        XCTAssertEqual(snapped.newSnaps, 2)
        XCTAssertEqual(drag.update(pointer: CGPoint(x: -46, y: -46), bypassSnap: false).newSnaps, 0)
        let free = drag.update(pointer: CGPoint(x: -46, y: -46), bypassSnap: true)
        XCTAssertEqual(free.frame, CGRect(x: 54, y: 54, width: 446, height: 446))
        XCTAssertEqual(drag.update(pointer: CGPoint(x: -46, y: -46), bypassSnap: false).newSnaps, 2)
        XCTAssertEqual(drag.update(pointer: CGPoint(x: 500, y: 500), bypassSnap: true).frame, CGRect(x: 140, y: 140, width: 360, height: 360))
    }
}
