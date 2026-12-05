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

    func testDesktopBoardStartsAtDefaultSizePreset() {
        let board = DesktopBoard()
        defer { board.close() }
        XCTAssertEqual(board.frame.size, CGSize(width: 364, height: 382))
        XCTAssertEqual(board.minSize, CGSize(width: 364, height: 382))
    }

    func testResizeSnapsEachAxisWithinTwelvePointsAndOptionKeepsOnePointPrecision() throws {
        try withBoard { board in
            let origin = board.frame.origin
            let start = CGRect(origin: origin, size: CGSize(width: 700, height: 470))
            let cases: [(CGSize, NSEvent.ModifierFlags, CGSize)] = [
                (CGSize(width: 740, height: 506), [], CGSize(width: 752, height: 518)),
                (CGSize(width: 764, height: 530), [], CGSize(width: 752, height: 518)),
                (CGSize(width: 739, height: 505), [], CGSize(width: 739, height: 505)),
                (CGSize(width: 745, height: 495), [], CGSize(width: 752, height: 495)),
                (CGSize(width: 720, height: 510), [], CGSize(width: 720, height: 518)),
                (CGSize(width: 741, height: 507), .option, CGSize(width: 741, height: 507)),
                (CGSize(width: 376, height: 394), [], CGSize(width: 364, height: 382)),
                (CGSize(width: 365, height: 383), .option, CGSize(width: 365, height: 383))
            ]
            for (requested, modifiers, expected) in cases {
                board.setFrame(start, display: false)
                let point = CGPoint(x: start.maxX - 11, y: start.maxY - 11)
                drag(board, from: point, to: point.offset(by: CGPoint(x: requested.width - start.width, y: requested.height - start.height)), modifiers: modifiers)
                XCTAssertEqual(board.frame, CGRect(origin: origin, size: expected), "requested \(requested), modifiers \(modifiers)")
            }
        }
    }

    func testSummonAndInterruptedReturnAnimateOnlyContentAndLowerAfterSettling() async throws {
        let board = DesktopBoard()
        defer { board.close() }
        let frame = board.frame
        let shell = try XCTUnwrap(board.contentView?.subviews.first)
        board.showFront()
        try await Task.sleep(nanoseconds: 80_000_000)
        let moving = shell.layer?.affineTransform().a ?? 1
        XCTAssertGreaterThan(moving, 0.96)
        board.returnToDesktop()
        XCTAssertEqual(board.level, .floating, "return must settle before lowering")
        XCTAssertEqual(shell.layer?.affineTransform().a, moving, "retargeting must preserve current position")
        try await Task.sleep(nanoseconds: 30_000_000)
        board.showFront()
        for _ in 0..<90 {
            try await Task.sleep(nanoseconds: 12_000_000)
            XCTAssertEqual(board.frame, frame)
        }
        XCTAssertEqual(board.level, .floating, "an interrupted return must not lower the board later")
        XCTAssertEqual(try XCTUnwrap(shell.layer).affineTransform().a, 1, accuracy: 0.0001)
        board.returnToDesktop()
        for _ in 0..<90 {
            try await Task.sleep(nanoseconds: 12_000_000)
            XCTAssertEqual(board.frame, frame)
        }
        XCTAssertLessThan(board.level.rawValue, NSWindow.Level.normal.rawValue)
        XCTAssertEqual(try XCTUnwrap(shell.layer).affineTransform().a, 0.96, accuracy: 0.0001)
        XCTAssertLessThan(shell.alphaValue, 1)
    }

    func testReducedMotionHasNoScaleOvershootAndKeepsFrameInBothDirections() async throws {
        let board = DesktopBoard(reduceMotion: { true })
        defer { board.close() }
        let shell = try XCTUnwrap(board.contentView?.subviews.first)
        let frame = board.frame
        for front in [true, false] {
            if front { board.showFront() } else { board.returnToDesktop() }
            var previous: CGFloat = front ? 0.96 : 1
            for _ in 0..<90 {
                try await Task.sleep(nanoseconds: 12_000_000)
                let scale = try XCTUnwrap(shell.layer).affineTransform().a
                XCTAssertGreaterThanOrEqual(scale, 0.96)
                XCTAssertLessThanOrEqual(scale, 1)
                if front { XCTAssertGreaterThanOrEqual(scale, previous) } else { XCTAssertLessThanOrEqual(scale, previous) }
                XCTAssertEqual(board.frame, frame)
                previous = scale
            }
            XCTAssertEqual(previous, front ? 1 : 0.96, accuracy: 0.0001)
        }
    }

    func testSnapHapticsFireOncePerAxisEntryAndOptionReleasesTheSnap() throws {
        var haptics = 0
        let board = DesktopBoard(hapticFeedback: { haptics += 1 })
        defer { board.close() }
        board.setFrame(CGRect(x: 200, y: 200, width: 700, height: 470), display: false)
        let point = CGPoint(x: board.frame.maxX - 11, y: board.frame.maxY - 11)
        NSApp.sendEvent(mouse(.leftMouseDown, at: point, board))
        for width in [741, 745, 750] {
            NSApp.sendEvent(mouse(.leftMouseDragged, at: point.offset(by: CGPoint(x: width - 700, y: 0)), board))
        }
        XCTAssertEqual(haptics, 1)
        XCTAssertEqual(board.frame.size, CGSize(width: 752, height: 470))
        NSApp.sendEvent(mouse(.leftMouseDragged, at: point.offset(by: CGPoint(x: 50, y: 40)), board))
        XCTAssertEqual(haptics, 2, "height enters independently")
        NSApp.sendEvent(mouse(.leftMouseDragged, at: point.offset(by: CGPoint(x: 51, y: 41)), board, modifiers: .option))
        XCTAssertEqual(board.frame.size, CGSize(width: 751, height: 511))
        XCTAssertEqual(haptics, 2)
        NSApp.sendEvent(mouse(.leftMouseDragged, at: point.offset(by: CGPoint(x: 51, y: 41)), board))
        XCTAssertEqual(haptics, 4, "releasing Option re-enters both axes")
        NSApp.sendEvent(mouse(.leftMouseUp, at: point.offset(by: CGPoint(x: 51, y: 41)), board))
    }

    func testWidenedBandsAndCurvedCornersKeepTopbarAndTransparentCornersClickable() throws {
        try withBoard { board in
            board.setFrame(CGRect(origin: board.frame.origin, size: CGSize(width: 700, height: 470)), display: false)
            let start = board.frame
            let points: [CGPoint] = [
                CGPoint(x: start.minX + 10, y: start.midY),
                CGPoint(x: start.maxX - 10, y: start.midY),
                CGPoint(x: start.midX, y: start.minY + 10),
                CGPoint(x: start.midX, y: start.maxY - 10),
                CGPoint(x: start.minX + 15, y: start.maxY - 15)
            ]
            for point in points {
                board.setFrame(start, display: false)
                drag(board, from: point, to: point.offset(by: CGPoint(x: 40, y: 40)), modifiers: .option)
                XCTAssertNotEqual(board.frame, start, "eleven-point band must receive drag")
            }
            board.setFrame(start, display: false)
            for point in [CGPoint(x: start.minX + 3, y: start.maxY - 3), CGPoint(x: start.minX + 24, y: start.maxY - 24), CGPoint(x: start.minX + 32, y: start.maxY - 36), CGPoint(x: start.maxX - 32, y: start.maxY - 36)] {
                XCTAssertTrue(board.contentView?.superview?.hitTest(windowPoint(point, board)) === board.webView)
            }
        }
    }

    func testSnappingLeftAndBottomKeepsTheOppositeCornerFixed() throws {
        try withBoard { board in
            let start = CGRect(x: 300, y: 300, width: 700, height: 470)
            board.setFrame(start, display: false)
            let point = CGPoint(x: start.minX + 11, y: start.minY + 11)
            drag(board, from: point, to: point.offset(by: CGPoint(x: -45, y: -40)))
            XCTAssertEqual(board.frame, CGRect(x: 248, y: 252, width: 752, height: 518))
        }
    }

    func testContentScalePreservesVisibleCenterAtEachSizePreset() throws {
        try withBoard { board in
            let shell = try XCTUnwrap(board.contentView?.subviews.first)
            for size in [CGSize(width: 364, height: 382), CGSize(width: 752, height: 382), CGSize(width: 752, height: 518)] {
                board.setFrame(CGRect(origin: board.frame.origin, size: size), display: false)
                board.contentView?.layoutSubtreeIfNeeded()
                let layer = try XCTUnwrap(shell.layer)
                let center = layer.convert(CGPoint(x: layer.bounds.midX, y: layer.bounds.midY), to: layer.superlayer)
                XCTAssertEqual(center.x, size.width / 2, accuracy: 0.001, "anchor \(layer.anchorPoint), position \(layer.position)")
                XCTAssertEqual(center.y, size.height / 2, accuracy: 0.001, "anchor \(layer.anchorPoint), position \(layer.position)")
            }
        }
    }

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
            XCTAssertEqual(board.frame, CGRect(x: start.minX, y: start.minY, width: 364, height: start.height))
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

    private func mouse(_ type: NSEvent.EventType, at screenPoint: CGPoint, _ board: DesktopBoard, modifiers: NSEvent.ModifierFlags = []) -> NSEvent {
        NSEvent.mouseEvent(with: type, location: windowPoint(screenPoint, board), modifierFlags: modifiers, timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: board.windowNumber, context: nil, eventNumber: 1, clickCount: 1, pressure: type == .leftMouseUp ? 0 : 1)!
    }

    private func enterExit(_ type: NSEvent.EventType, at screenPoint: CGPoint, _ board: DesktopBoard) -> NSEvent {
        NSEvent.enterExitEvent(with: type, location: windowPoint(screenPoint, board), modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: board.windowNumber, context: nil, eventNumber: 1, trackingNumber: 0, userData: nil)!
    }

    private func drag(_ board: DesktopBoard, from start: CGPoint, to end: CGPoint, modifiers: NSEvent.ModifierFlags = []) {
        for step in 0...5 {
            let point = start.merging(end, at: CGFloat(min(step, 4)) / 4)
            let type: NSEvent.EventType = step == 0 ? .leftMouseDown : step == 5 ? .leftMouseUp : .leftMouseDragged
            NSApp.sendEvent(mouse(type, at: point, board, modifiers: modifiers))
        }
    }
}

private extension CGPoint {
    func offset(by delta: CGPoint) -> CGPoint { CGPoint(x: x + delta.x, y: y + delta.y) }

    func merging(_ other: CGPoint, at fraction: CGFloat) -> CGPoint { CGPoint(x: x + (other.x - x) * fraction, y: y + (other.y - y) * fraction) }
}
