import AppKit
import XCTest
@testable import Gboard

@MainActor
final class DesktopBoardResizeTests: XCTestCase {
    private typealias Probe = (name: String, point: (CGRect) -> CGPoint, delta: CGPoint, expected: (CGRect) -> CGRect)

    override func setUp() async throws {
        try await super.setUp()
        NSApp.activate(ignoringOtherApps: true)
        try await Task.sleep(nanoseconds: 100_000_000)
    }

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

    func testDraggingJustInsideVisibleDesktopEdgesResizesEverySizePreset() throws {
        try withBoard { board in
            let shell = try XCTUnwrap(board.contentView?.subviews.first)
            for size in [CGSize(width: 364, height: 382), CGSize(width: 752, height: 382), CGSize(width: 752, height: 518)] {
                for side in [-1, 1] {
                    let start = CGRect(origin: board.frame.origin, size: size)
                    board.setFrame(start, display: false)
                    let layer = try XCTUnwrap(shell.layer)
                    let visible = layer.convert(layer.bounds, to: layer.superlayer)
                    let point = board.convertPoint(toScreen: CGPoint(x: side < 0 ? visible.minX + 4 : visible.maxX - 4, y: visible.midY))
                    drag(board, from: point, to: point.offset(by: CGPoint(x: side * 30, y: 0)), modifiers: .option)
                    XCTAssertEqual(board.frame.width, size.width + 30, "visible side \(side), size \(size)")
                }
            }
        }
    }

    func testSideResizeCanBeGrabbedTwentyTwoPointsInsideVisibleEdge() async throws {
        let board = DesktopBoard(reduceMotion: { true })
        defer { board.close() }
        for front in [false, true] {
            if front {
                board.showFront()
                try await Task.sleep(nanoseconds: 600_000_000)
            }
            for size in [CGSize(width: 364, height: 382), CGSize(width: 752, height: 382), CGSize(width: 752, height: 518)] {
                for side in [-1, 1] {
                    board.setFrame(CGRect(origin: board.frame.origin, size: size), display: false)
                    let visible = visibleFrame(board)
                    let point = CGPoint(x: side < 0 ? visible.minX + 22 : visible.maxX - 22, y: visible.midY)
                    let hit = try XCTUnwrap(board.contentView?.superview?.hitTest(windowPoint(point, board)))
                    hit.mouseMoved(with: mouse(.mouseMoved, at: point, board))
                    XCTAssertTrue(NSCursor.current === NSCursor.frameResize(position: side < 0 ? .left : .right, directions: .all))
                    drag(board, from: point, to: point.offset(by: CGPoint(x: side * 30, y: 0)), modifiers: .option)
                    XCTAssertEqual(board.frame.width, size.width + 30, "front \(front), side \(side), size \(size)")
                }
            }
        }
    }

    func testDesktopResizeCanBeGrabbedOutsideVisibleEdgesAndCurvedCorners() throws {
        try withBoard { board in
            for size in [CGSize(width: 364, height: 382), CGSize(width: 752, height: 382), CGSize(width: 752, height: 518)] {
                for probe in edgeProbes {
                    let start = CGRect(origin: board.frame.origin, size: size)
                    board.setFrame(start, display: false)
                    let visible = visibleFrame(board)
                    let direction = CGPoint(x: probe.delta.x / max(1, abs(probe.delta.x)), y: probe.delta.y / max(1, abs(probe.delta.y)))
                    let radius = 28 * visible.width / size.width
                    let point: CGPoint
                    if direction.x != 0 && direction.y != 0 {
                        let offset = radius - (radius + 8) / sqrt(2)
                        point = CGPoint(x: direction.x < 0 ? visible.minX + offset : visible.maxX - offset, y: direction.y < 0 ? visible.minY + offset : visible.maxY - offset)
                    } else {
                        point = CGPoint(x: direction.x < 0 ? visible.minX - 8 : direction.x > 0 ? visible.maxX + 8 : visible.midX, y: direction.y < 0 ? visible.minY - 8 : direction.y > 0 ? visible.maxY + 8 : visible.midY)
                    }
                    drag(board, from: point, to: point.offset(by: probe.delta), modifiers: .option)
                    XCTAssertEqual(board.frame, probe.expected(start), "outside \(probe.name), size \(size)")
                }
            }
        }
    }

    func testReturnCrossesToDesktopWhileContentIsStillMovingAndCanReverse() async throws {
        let board = DesktopBoard(reduceMotion: { false })
        defer { board.close() }
        let frame = board.frame
        let shell = try XCTUnwrap(board.contentView?.subviews.first)
        let desktopScale = try XCTUnwrap(shell.layer).affineTransform().a
        board.showFront()
        try await Task.sleep(nanoseconds: 800_000_000)
        board.returnToDesktop()
        let started = CACurrentMediaTime()
        while board.level == .floating && CACurrentMediaTime() - started < 1 {
            try await Task.sleep(nanoseconds: 8_000_000)
            XCTAssertEqual(board.frame, frame)
        }
        XCTAssertLessThan(board.level.rawValue, NSWindow.Level.normal.rawValue)
        XCTAssertLessThan(CACurrentMediaTime() - started, 0.3, "desktop crossing belongs to the moving part of the return")
        let crossingScale = try XCTUnwrap(shell.layer).affineTransform().a
        XCTAssertGreaterThan(crossingScale, desktopScale + 0.002, "the lens must keep moving through the level change")
        try await Task.sleep(nanoseconds: 20_000_000)
        let returningScale = try XCTUnwrap(shell.layer).affineTransform().a
        XCTAssertLessThan(returningScale, crossingScale)
        board.showFront()
        XCTAssertEqual(try XCTUnwrap(shell.layer).affineTransform().a, returningScale, "reversing after desktop crossing must preserve position")
        for _ in 0..<60 {
            try await Task.sleep(nanoseconds: 12_000_000)
            XCTAssertEqual(board.level, .floating, "the interrupted return must not lower the board again")
            XCTAssertEqual(board.frame, frame)
        }
        XCTAssertEqual(try XCTUnwrap(shell.layer).affineTransform().a, 1, accuracy: 0.0001)
    }

    func testEarlyReturnKeepsFloatingUntilTheLensActuallyContracts() async throws {
        let board = DesktopBoard(reduceMotion: { false })
        defer { board.close() }
        let shell = try XCTUnwrap(board.contentView?.subviews.first)
        board.showFront()
        try await Task.sleep(nanoseconds: 800_000_000)
        board.returnToDesktop()
        try await Task.sleep(nanoseconds: 500_000_000)
        let desktopScale = try XCTUnwrap(shell.layer).affineTransform().a
        board.showFront()
        let summonStarted = CACurrentMediaTime()
        while try XCTUnwrap(shell.layer).affineTransform().a == desktopScale && CACurrentMediaTime() - summonStarted < 0.5 {
            try await Task.sleep(nanoseconds: 2_000_000)
        }
        var peak = try XCTUnwrap(shell.layer).affineTransform().a
        XCTAssertLessThan(peak, 0.95, "reverse during the start of the summon")
        board.returnToDesktop()
        let started = CACurrentMediaTime()
        while board.level == .floating && CACurrentMediaTime() - started < 1 {
            try await Task.sleep(nanoseconds: 2_000_000)
            let scale = try XCTUnwrap(shell.layer).affineTransform().a
            peak = max(peak, scale)
            if board.level != .floating {
                XCTAssertLessThan(scale - desktopScale, (peak - desktopScale) * 0.3, "an interrupted summon must finish most of its own return before lowering")
            }
        }
        XCTAssertLessThan(board.level.rawValue, NSWindow.Level.normal.rawValue)
    }

    func testReturnDoesNotPauseAfterContentIsVisuallyStill() async throws {
        let board = DesktopBoard(reduceMotion: { false })
        defer { board.close() }
        board.setFrame(CGRect(origin: board.frame.origin, size: CGSize(width: 752, height: 518)), display: false)
        let shell = try XCTUnwrap(board.contentView?.subviews.first)
        board.showFront()
        try await Task.sleep(nanoseconds: 1_000_000_000)
        XCTAssertTrue(board.isFront)
        board.returnToDesktop()
        let started = CACurrentMediaTime()
        var samples: [(time: Double, edge: CGFloat, opacity: CGFloat)] = []
        var visuallyStillAt: Double?
        while board.level == .floating && CACurrentMediaTime() - started < 1.5 {
            try await Task.sleep(nanoseconds: 8_000_000)
            let now = CACurrentMediaTime()
            let layer = try XCTUnwrap(shell.layer)
            let visible = layer.convert(layer.bounds, to: layer.superlayer)
            samples.append((now, visible.minX * board.backingScaleFactor, shell.alphaValue))
            samples.removeAll { now - $0.time > 0.09 }
            if visuallyStillAt == nil, let first = samples.first, now - first.time >= 0.07 {
                let edges = samples.map(\.edge)
                let opacities = samples.map(\.opacity)
                if edges.max()! - edges.min()! < 0.5 && opacities.max()! - opacities.min()! < 1 / 255 {
                    visuallyStillAt = now
                }
            }
        }
        XCTAssertLessThan(board.level.rawValue, NSWindow.Level.normal.rawValue)
        let pause = visuallyStillAt.map { CACurrentMediaTime() - $0 } ?? 0
        XCTAssertLessThan(pause, 0.12, "content stopped visibly changing before desktop lowering: \(pause) seconds")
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
                let visible = visibleFrame(board)
                let point = CGPoint(x: visible.maxX - 11, y: visible.maxY - 11)
                drag(board, from: point, to: point.offset(by: CGPoint(x: requested.width - start.width, y: requested.height - start.height)), modifiers: modifiers)
                XCTAssertEqual(board.frame, CGRect(origin: origin, size: expected), "requested \(requested), modifiers \(modifiers)")
            }
        }
    }

    func testSummonAndInterruptedReturnAnimateOnlyContentWithoutStaleLowering() async throws {
        let board = DesktopBoard()
        defer { board.close() }
        let frame = board.frame
        let shell = try XCTUnwrap(board.contentView?.subviews.first)
        board.showFront()
        try await Task.sleep(nanoseconds: 80_000_000)
        let moving = shell.layer?.affineTransform().a ?? 1
        XCTAssertGreaterThan(moving, 0.94)
        board.returnToDesktop()
        XCTAssertEqual(board.level, .floating, "return must begin moving before lowering")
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
        XCTAssertEqual(try XCTUnwrap(shell.layer).affineTransform().a, 0.94, accuracy: 0.0001)
        XCTAssertLessThan(shell.alphaValue, 1)
    }

    func testReducedMotionHasNoScaleOvershootAndKeepsFrameInBothDirections() async throws {
        let board = DesktopBoard(reduceMotion: { true })
        defer { board.close() }
        let shell = try XCTUnwrap(board.contentView?.subviews.first)
        let frame = board.frame
        for front in [true, false] {
            if front { board.showFront() } else { board.returnToDesktop() }
            var previous: CGFloat = front ? 0.94 : 1
            for _ in 0..<90 {
                try await Task.sleep(nanoseconds: 12_000_000)
                let scale = try XCTUnwrap(shell.layer).affineTransform().a
                XCTAssertGreaterThanOrEqual(scale, 0.94)
                XCTAssertLessThanOrEqual(scale, 1)
                if front { XCTAssertGreaterThanOrEqual(scale, previous) } else { XCTAssertLessThanOrEqual(scale, previous) }
                XCTAssertEqual(board.frame, frame)
                previous = scale
                if scale == (front ? 1 : 0.94) { break }
            }
            XCTAssertEqual(previous, front ? 1 : 0.94, accuracy: 0.0001)
        }
    }

    func testSnapHapticsFireOncePerAxisEntryAndOptionReleasesTheSnap() throws {
        var haptics = 0
        let board = DesktopBoard(hapticFeedback: { haptics += 1 })
        defer { board.close() }
        board.setFrame(CGRect(x: 200, y: 200, width: 700, height: 470), display: false)
        let visible = visibleFrame(board)
        let point = pixelAligned(CGPoint(x: visible.maxX - 11, y: visible.maxY - 11), board)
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
            let visible = visibleFrame(board)
            let points: [CGPoint] = [
                CGPoint(x: visible.minX + 14, y: visible.midY),
                CGPoint(x: visible.maxX - 14, y: visible.midY),
                CGPoint(x: visible.midX, y: visible.minY + 14),
                CGPoint(x: visible.midX, y: visible.maxY - 14),
                CGPoint(x: visible.minX + 15, y: visible.maxY - 15)
            ]
            for point in points {
                board.setFrame(start, display: false)
                drag(board, from: point, to: point.offset(by: CGPoint(x: 40, y: 40)), modifiers: .option)
                XCTAssertNotEqual(board.frame, start, "visible sixteen-point inner band must receive drag")
            }
            board.setFrame(start, display: false)
            for point in [CGPoint(x: start.minX + 1, y: start.maxY - 1), CGPoint(x: visible.minX + 24, y: visible.maxY - 24), CGPoint(x: visible.minX + 20, y: visible.maxY - 36), CGPoint(x: visible.maxX - 20, y: visible.maxY - 36), CGPoint(x: visible.minX + 32, y: visible.maxY - 36), CGPoint(x: visible.maxX - 32, y: visible.maxY - 36)] {
                XCTAssertTrue(board.contentView?.superview?.hitTest(windowPoint(point, board)) === board.webView)
            }
        }
    }

    func testSnappingLeftAndBottomKeepsTheOppositeCornerFixed() throws {
        try withBoard { board in
            let start = CGRect(x: 300, y: 300, width: 700, height: 470)
            board.setFrame(start, display: false)
            let visible = visibleFrame(board)
            let point = CGPoint(x: visible.minX + 11, y: visible.minY + 11)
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

    func testDraggingEachEdgeAndCornerMovesOnlyThatSide() async throws {
        let board = DesktopBoard(reduceMotion: { true })
        defer { board.close() }
        for front in [false, true] {
            if front {
                board.showFront()
                try await Task.sleep(nanoseconds: 600_000_000)
            }
            for size in [CGSize(width: 364, height: 382), CGSize(width: 752, height: 382), CGSize(width: 752, height: 518)] {
                let start = CGRect(origin: board.frame.origin, size: size)
                for probe in edgeProbes {
                    board.setFrame(start, display: false)
                    let point = probe.point(visibleFrame(board))
                    drag(board, from: point, to: point.offset(by: probe.delta), modifiers: .option)
                    XCTAssertEqual(board.frame, probe.expected(start), "front \(front), \(probe.name), size \(size)")
                }
            }
        }
    }

    func testResizeStopsAtTheMinimumSize() throws {
        try withBoard { board in
            board.setFrame(CGRect(origin: board.frame.origin, size: CGSize(width: 500, height: 400)), display: false)
            let start = board.frame
            let visible = visibleFrame(board)
            drag(board, from: CGPoint(x: visible.maxX - 6, y: visible.midY), to: CGPoint(x: visible.maxX - 406, y: visible.midY))
            XCTAssertEqual(board.frame, CGRect(x: start.minX, y: start.minY, width: 364, height: start.height))
        }
    }

    func testDragsInsideTheBandLeaveTheFrameToTheWebView() throws {
        try withBoard { board in
            let start = board.frame
            let visible = visibleFrame(board)
            let interior: [(String, CGPoint)] = [
                ("right", CGPoint(x: visible.maxX - 28, y: visible.midY)),
                ("left", CGPoint(x: visible.minX + 28, y: visible.midY)),
                ("topbar", CGPoint(x: visible.midX, y: visible.maxY - 20)),
                ("bottom", CGPoint(x: visible.midX, y: visible.minY + 18)),
                ("corner", CGPoint(x: visible.minX + 24, y: visible.maxY - 24))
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
            let frame = visibleFrame(board)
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
            corner.mouseMoved(with: mouse(.mouseMoved, at: CGPoint(x: board.frame.minX + 1, y: board.frame.maxY - 1), board))
            XCTAssertTrue(NSCursor.current === NSCursor.arrow, "transparent corner must keep the arrow")
        }
    }

    func testResizeCountsAsUserFrameAdjustmentUntilTheNextRunLoopTurnAfterRelease() async throws {
        let board = DesktopBoard()
        defer { board.close() }
        let visible = visibleFrame(board)
        XCTAssertFalse(board.isUserAdjustingFrame)
        NSApp.sendEvent(mouse(.leftMouseDown, at: CGPoint(x: visible.maxX - 6, y: visible.midY), board))
        XCTAssertTrue(board.isUserAdjustingFrame)
        NSApp.sendEvent(mouse(.leftMouseDragged, at: CGPoint(x: visible.maxX + 20, y: visible.midY), board))
        NSApp.sendEvent(mouse(.leftMouseUp, at: CGPoint(x: visible.maxX + 20, y: visible.midY), board))
        XCTAssertTrue(board.isUserAdjustingFrame, "a late frame update from the Window Server must still count as user-driven")
        try await Task.sleep(nanoseconds: 50_000_000)
        XCTAssertFalse(board.isUserAdjustingFrame)
    }

    private func withBoard(_ body: (DesktopBoard) throws -> Void) throws {
        let board = DesktopBoard()
        defer { board.close() }
        try body(board)
    }

    private func visibleFrame(_ board: DesktopBoard) -> CGRect {
        let layer = board.contentView!.subviews.first!.layer!
        return board.convertToScreen(layer.convert(layer.bounds, to: layer.superlayer))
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

    private func pixelAligned(_ point: CGPoint, _ board: DesktopBoard) -> CGPoint {
        let scale = board.backingScaleFactor
        return CGPoint(x: (point.x * scale).rounded() / scale, y: (point.y * scale).rounded() / scale)
    }

    private func drag(_ board: DesktopBoard, from start: CGPoint, to end: CGPoint, modifiers: NSEvent.ModifierFlags = []) {
        let pixelStart = pixelAligned(start, board)
        let pixelEnd = pixelStart.offset(by: CGPoint(x: end.x - start.x, y: end.y - start.y))
        for step in 0...5 {
            let point = pixelStart.merging(pixelEnd, at: CGFloat(min(step, 4)) / 4)
            let type: NSEvent.EventType = step == 0 ? .leftMouseDown : step == 5 ? .leftMouseUp : .leftMouseDragged
            NSApp.sendEvent(mouse(type, at: point, board, modifiers: modifiers))
        }
    }
}

private extension CGPoint {
    func offset(by delta: CGPoint) -> CGPoint { CGPoint(x: x + delta.x, y: y + delta.y) }

    func merging(_ other: CGPoint, at fraction: CGFloat) -> CGPoint { CGPoint(x: x + (other.x - x) * fraction, y: y + (other.y - y) * fraction) }
}
