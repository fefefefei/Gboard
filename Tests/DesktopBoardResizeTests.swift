import AppKit
import XCTest
@testable import Gboard

@MainActor
final class DesktopBoardResizeTests: XCTestCase {
    private typealias Probe = (name: String, point: (CGRect) -> CGPoint, delta: CGPoint, expected: (CGRect) -> CGRect)

    private let edgeProbes: [Probe] = [
        ("right", { CGPoint(x: $0.maxX - 6, y: $0.midY) }, CGPoint(x: 30, y: 0), { CGRect(x: $0.minX, y: $0.minY, width: $0.width + 30, height: $0.height) }),
        ("left", { CGPoint(x: $0.minX + 6, y: $0.midY) }, CGPoint(x: -30, y: 0), { CGRect(x: $0.minX - 30, y: $0.minY, width: $0.width + 30, height: $0.height) }),
        ("top", { CGPoint(x: $0.midX, y: $0.maxY - 6) }, CGPoint(x: 0, y: 30), { CGRect(x: $0.minX, y: $0.minY, width: $0.width, height: $0.height + 30) }),
        ("bottom", { CGPoint(x: $0.midX, y: $0.minY + 6) }, CGPoint(x: 0, y: -30), { CGRect(x: $0.minX, y: $0.minY - 30, width: $0.width, height: $0.height + 30) }),
        ("topLeft", { CGPoint(x: $0.minX + 11, y: $0.maxY - 11) }, CGPoint(x: -20, y: 20), { CGRect(x: $0.minX - 20, y: $0.minY, width: $0.width + 20, height: $0.height + 20) }),
        ("topRight", { CGPoint(x: $0.maxX - 11, y: $0.maxY - 11) }, CGPoint(x: 20, y: 20), { CGRect(x: $0.minX, y: $0.minY, width: $0.width + 20, height: $0.height + 20) }),
        ("bottomLeft", { CGPoint(x: $0.minX + 11, y: $0.minY + 11) }, CGPoint(x: -20, y: -20), { CGRect(x: $0.minX - 20, y: $0.minY - 20, width: $0.width + 20, height: $0.height + 20) }),
        ("bottomRight", { CGPoint(x: $0.maxX - 11, y: $0.minY + 11) }, CGPoint(x: 20, y: -20), { CGRect(x: $0.minX, y: $0.minY - 20, width: $0.width + 20, height: $0.height + 20) })
    ]

    private let cursorProbes: [(point: (CGRect) -> CGPoint, position: NSCursor.FrameResizePosition)] = [
        ({ CGPoint(x: $0.maxX - 6, y: $0.midY) }, .right),
        ({ CGPoint(x: $0.minX + 6, y: $0.midY) }, .left),
        ({ CGPoint(x: $0.midX, y: $0.maxY - 6) }, .top),
        ({ CGPoint(x: $0.midX, y: $0.minY + 6) }, .bottom),
        ({ CGPoint(x: $0.minX + 11, y: $0.maxY - 11) }, .topLeft),
        ({ CGPoint(x: $0.maxX - 11, y: $0.maxY - 11) }, .topRight),
        ({ CGPoint(x: $0.minX + 11, y: $0.minY + 11) }, .bottomLeft),
        ({ CGPoint(x: $0.maxX - 11, y: $0.minY + 11) }, .bottomRight)
    ]

    func testDraggingEachEdgeAndCornerMovesOnlyThatSide() throws {
        try withBoard { board in
            let start = board.frame
            for probe in edgeProbes {
                board.setFrame(start, display: false)
                drag(board, from: probe.point(start), to: probe.point(start).offset(by: probe.delta))
                XCTAssertEqual(board.frame, probe.expected(start), probe.name)
            }
        }
    }

    func testResizeStopsAtTheMinimumSize() throws {
        try withBoard { board in
            let start = board.frame
            drag(board, from: CGPoint(x: start.maxX - 6, y: start.midY), to: CGPoint(x: start.maxX - 406, y: start.midY))
            XCTAssertEqual(board.frame, CGRect(x: start.minX, y: start.minY, width: 520, height: start.height))
        }
    }

    func testDragsInsideTheBandLeaveTheFrameToTheWebView() throws {
        try withBoard { board in
            let start = board.frame
            let interior: [(String, CGPoint)] = [
                ("right", CGPoint(x: start.maxX - 12, y: start.midY)),
                ("left", CGPoint(x: start.minX + 12, y: start.midY)),
                ("topbar", CGPoint(x: start.midX, y: start.maxY - 20)),
                ("bottom", CGPoint(x: start.midX, y: start.minY + 12)),
                ("corner", CGPoint(x: start.minX + 24, y: start.maxY - 24))
            ]
            for (name, point) in interior {
                XCTAssertTrue(board.contentView?.superview?.hitTest(windowPoint(point, board)) === board.webView, "\(name) must stay clickable for the page")
                drag(board, from: point, to: point.offset(by: CGPoint(x: 30, y: 30)))
                XCTAssertEqual(board.frame, start, "\(name) drag must not resize")
            }
        }
    }

    func testHoveringTheResizeBandShowsTheMatchingResizeCursor() throws {
        try withBoard { board in
            let frame = board.frame
            for probe in cursorProbes {
                let point = probe.point(frame)
                let hit = try XCTUnwrap(board.contentView?.superview?.hitTest(windowPoint(point, board)))
                NSCursor.arrow.set()
                hit.mouseEntered(with: enterExit(.mouseEntered, at: point, board))
                XCTAssertTrue(NSCursor.current === NSCursor.frameResize(position: probe.position, directions: .all), "\(probe.position) cursor expected")
                hit.mouseExited(with: enterExit(.mouseExited, at: point, board))
                XCTAssertTrue(NSCursor.current === NSCursor.arrow, "\(probe.position) must release the cursor on exit")
            }
            let corner = try XCTUnwrap(board.contentView?.superview?.hitTest(windowPoint(CGPoint(x: frame.minX + 11, y: frame.maxY - 11), board)))
            NSCursor.arrow.set()
            corner.mouseMoved(with: mouse(.mouseMoved, at: CGPoint(x: frame.minX + 3, y: frame.maxY - 3), board))
            XCTAssertTrue(NSCursor.current === NSCursor.arrow, "transparent corner must keep the arrow")
        }
    }

    func testResizeCountsAsUserFrameAdjustmentUntilTheNextRunLoopTurnAfterRelease() async throws {
        let board = DesktopBoard()
        defer { board.close() }
        let start = board.frame
        XCTAssertFalse(board.isUserAdjustingFrame)
        NSApp.sendEvent(mouse(.leftMouseDown, at: CGPoint(x: start.maxX - 6, y: start.midY), board))
        XCTAssertTrue(board.isUserAdjustingFrame)
        NSApp.sendEvent(mouse(.leftMouseDragged, at: CGPoint(x: start.maxX + 20, y: start.midY), board))
        NSApp.sendEvent(mouse(.leftMouseUp, at: CGPoint(x: start.maxX + 20, y: start.midY), board))
        XCTAssertTrue(board.isUserAdjustingFrame, "a late frame update from the Window Server must still count as user-driven")
        try await Task.sleep(nanoseconds: 50_000_000)
        XCTAssertFalse(board.isUserAdjustingFrame)
    }

    private func withBoard(_ body: (DesktopBoard) throws -> Void) throws {
        let board = DesktopBoard()
        defer { board.close() }
        try body(board)
    }

    private func windowPoint(_ screenPoint: CGPoint, _ board: DesktopBoard) -> CGPoint {
        CGPoint(x: screenPoint.x - board.frame.minX, y: screenPoint.y - board.frame.minY)
    }

    private func mouse(_ type: NSEvent.EventType, at screenPoint: CGPoint, _ board: DesktopBoard) -> NSEvent {
        NSEvent.mouseEvent(with: type, location: windowPoint(screenPoint, board), modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: board.windowNumber, context: nil, eventNumber: 1, clickCount: 1, pressure: type == .leftMouseUp ? 0 : 1)!
    }

    private func enterExit(_ type: NSEvent.EventType, at screenPoint: CGPoint, _ board: DesktopBoard) -> NSEvent {
        NSEvent.enterExitEvent(with: type, location: windowPoint(screenPoint, board), modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: board.windowNumber, context: nil, eventNumber: 1, trackingNumber: 0, userData: nil)!
    }

    private func drag(_ board: DesktopBoard, from start: CGPoint, to end: CGPoint) {
        for step in 0...5 {
            let point = start.merging(end, at: CGFloat(min(step, 4)) / 4)
            let type: NSEvent.EventType = step == 0 ? .leftMouseDown : step == 5 ? .leftMouseUp : .leftMouseDragged
            NSApp.sendEvent(mouse(type, at: point, board))
        }
    }
}

private extension CGPoint {
    func offset(by delta: CGPoint) -> CGPoint { CGPoint(x: x + delta.x, y: y + delta.y) }

    func merging(_ other: CGPoint, at fraction: CGFloat) -> CGPoint { CGPoint(x: x + (other.x - x) * fraction, y: y + (other.y - y) * fraction) }
}
