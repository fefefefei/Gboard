import XCTest
@testable import Gboard

final class BoardPlacementCalculatorTests: XCTestCase {
    func testFirstLaunchAndUndersizedMemoryUseDefaultSizePreset() {
        let screen = BoardScreen(id: "main", visibleFrame: CGRect(x: 0, y: 0, width: 1440, height: 900), isMain: true)
        XCTAssertEqual(BoardPlacementCalculator.defaultSize, CGSize(width: 360, height: 360))
        XCTAssertEqual(BoardPlacementCalculator.minimumSize, CGSize(width: 360, height: 360))
        XCTAssertEqual(BoardPlacementCalculator.place(memory: nil, screens: [screen], anchor: .resident, mouseLocation: .zero)?.frame, CGRect(x: 540, y: 270, width: 360, height: 360))
        let memory = BoardPlacementMemory(screenID: "main", relativeOrigin: .zero, size: CGSize(width: 100, height: 100))
        XCTAssertEqual(BoardPlacementCalculator.place(memory: memory, screens: [screen], anchor: .resident, mouseLocation: .zero)?.frame.size, CGSize(width: 360, height: 360))
    }

    func testResizeSnapsToTheNearestGridPointWithinTwelvePointsAndKeepsFreeLengths() {
        let cases: [(length: CGFloat, expected: CGFloat?)] = [
            (360, 360), (372, 360), (373, nil), (437, nil), (438, 450), (450, 450), (462, 450), (463, nil),
            (527, nil), (528, 540), (540, 540), (630, 630), (719, 720), (810, 810), (900, 900), (1080, 1080), (1800, 1800)
        ]
        for (length, expected) in cases {
            XCTAssertEqual(BoardPlacementCalculator.snapLength(length, minimum: BoardPlacementCalculator.minimumSize.width), expected, "length \(length)")
        }
    }

    func testSizePresetsFitAndRestoreIndependently() {
        let screen = BoardScreen(id: "main", visibleFrame: CGRect(x: 0, y: 0, width: 1440, height: 900), isMain: true)
        let sizes = [CGSize(width: 360, height: 360), CGSize(width: 720, height: 360), CGSize(width: 720, height: 540)]
        XCTAssertEqual(BoardSizePreset.allCases.map(\.size), sizes)
        for size in sizes {
            let memory = BoardPlacementMemory(screenID: "main", relativeOrigin: CGPoint(x: 20, y: 30), size: size)
            XCTAssertEqual(BoardPlacementCalculator.place(memory: memory, screens: [screen], anchor: .resident, mouseLocation: .zero)?.frame, CGRect(origin: CGPoint(x: 20, y: 30), size: size))
        }
    }

    func testResidentScreenFollowsUUIDWhenDesktopOriginChanges() {
        let memory = BoardPlacementMemory(screenID: "external", relativeOrigin: CGPoint(x: 120, y: 80), size: CGSize(width: 760, height: 518))
        let screens = [BoardScreen(id: "main", visibleFrame: CGRect(x: 0, y: 0, width: 1440, height: 900), isMain: true), BoardScreen(id: "external", visibleFrame: CGRect(x: -1920, y: 100, width: 1920, height: 1080))]
        let result = BoardPlacementCalculator.place(memory: memory, screens: screens, anchor: .resident, mouseLocation: .zero)
        XCTAssertEqual(result?.frame, CGRect(x: -1800, y: 180, width: 760, height: 518))
        XCTAssertEqual(result?.screenID, "external")
        XCTAssertEqual(result?.isFallback, false)
    }
    func testDisconnectClampsFallbackWithoutDestroyingResidentFrameThenReconnectRestoresIt() {
        let memory = BoardPlacementMemory(screenID: "external", relativeOrigin: CGPoint(x: 1100, y: 400), size: CGSize(width: 1000, height: 700))
        let main = BoardScreen(id: "main", visibleFrame: CGRect(x: 0, y: 25, width: 800, height: 600), isMain: true)
        let fallback = BoardPlacementCalculator.place(memory: memory, screens: [main], anchor: .resident, mouseLocation: .zero)
        XCTAssertEqual(fallback?.frame, CGRect(x: 0, y: 25, width: 800, height: 600))
        XCTAssertEqual(fallback?.isFallback, true)
        let external = BoardScreen(id: "external", visibleFrame: CGRect(x: 800, y: 0, width: 2560, height: 1440))
        let restored = BoardPlacementCalculator.place(memory: memory, screens: [main, external], anchor: .resident, mouseLocation: .zero)
        XCTAssertEqual(restored?.frame, CGRect(x: 1900, y: 400, width: 1000, height: 700))
        XCTAssertEqual(memory.size, CGSize(width: 1000, height: 700))
    }

    func testMainScreenChangeKeepsResidentPlacementAndFallbackFollowsNewMain() {
        let memory = BoardPlacementMemory(screenID: "external", relativeOrigin: CGPoint(x: 120, y: 80), size: CGSize(width: 760, height: 518))
        let laptop = BoardScreen(id: "laptop", visibleFrame: CGRect(x: 0, y: 0, width: 1440, height: 900), isMain: true)
        let external = BoardScreen(id: "external", visibleFrame: CGRect(x: -1920, y: 100, width: 1920, height: 1080))
        let before = BoardPlacementCalculator.place(memory: memory, screens: [laptop, external], anchor: .resident, mouseLocation: .zero)
        XCTAssertEqual(before?.screenID, "external")
        XCTAssertEqual(before?.frame, CGRect(x: -1800, y: 180, width: 760, height: 518))
        let promoted = BoardScreen(id: "external", visibleFrame: CGRect(x: -1920, y: 100, width: 1920, height: 1080), isMain: true)
        let demoted = BoardScreen(id: "laptop", visibleFrame: CGRect(x: 0, y: 0, width: 1440, height: 900))
        let after = BoardPlacementCalculator.place(memory: memory, screens: [demoted, promoted], anchor: .resident, mouseLocation: .zero)
        XCTAssertEqual(after, before)
        let laptopMemory = BoardPlacementMemory(screenID: "laptop", relativeOrigin: CGPoint(x: 50, y: 60), size: BoardPlacementCalculator.defaultSize)
        let fallback = BoardPlacementCalculator.place(memory: laptopMemory, screens: [promoted], anchor: .resident, mouseLocation: .zero)
        XCTAssertEqual(fallback?.screenID, "external")
        XCTAssertEqual(fallback?.isFallback, true)
        XCTAssertEqual(fallback?.frame, CGRect(origin: CGPoint(x: -1870, y: 160), size: BoardPlacementCalculator.defaultSize))
    }

    func testMouseAnchorUsesCursorScreenWithoutChangingResidentMemory() {
        let memory = BoardPlacementMemory(screenID: "main", relativeOrigin: CGPoint(x: 50, y: 70), size: CGSize(width: 760, height: 518))
        let screens = [BoardScreen(id: "main", visibleFrame: CGRect(x: 0, y: 0, width: 1440, height: 900), isMain: true), BoardScreen(id: "upper", visibleFrame: CGRect(x: 0, y: 900, width: 1920, height: 1080))]
        let result = BoardPlacementCalculator.place(memory: memory, screens: screens, anchor: .mouse, mouseLocation: CGPoint(x: 200, y: 1200))
        XCTAssertEqual(result?.screenID, "upper")
        XCTAssertEqual(result?.frame, CGRect(x: 50, y: 970, width: 760, height: 518))
        XCTAssertEqual(memory.screenID, "main")
    }

    func testRememberStoresScreenRelativeOriginAfterManualDragAndResize() {
        let screen = BoardScreen(id: "left", visibleFrame: CGRect(x: -1920, y: 30, width: 1920, height: 1050))
        let memory = BoardPlacementCalculator.remember(frame: CGRect(x: -1820, y: 130, width: 900, height: 600), screen: screen)
        XCTAssertEqual(memory, BoardPlacementMemory(screenID: "left", relativeOrigin: CGPoint(x: 100, y: 100), size: CGSize(width: 900, height: 600)))
    }

    func testTinyScreenKeepsEntireBoardVisibleAndEmptyScreensProduceNoPlacement() {
        let screen = BoardScreen(id: "tiny", visibleFrame: CGRect(x: 100, y: 80, width: 400, height: 300), isMain: true)
        XCTAssertEqual(BoardPlacementCalculator.place(memory: nil, screens: [screen], anchor: .resident, mouseLocation: .zero)?.frame, CGRect(x: 120, y: 80, width: 360, height: 300))
        XCTAssertNil(BoardPlacementCalculator.place(memory: nil, screens: [], anchor: .resident, mouseLocation: .zero))
    }

    func testRevealKeepsBoardUnlessStrandedOrCursorIsOnAnotherScreen() {
        let main = BoardScreen(id: "main", visibleFrame: CGRect(x: 0, y: 0, width: 1440, height: 900), isMain: true)
        let upper = BoardScreen(id: "upper", visibleFrame: CGRect(x: 0, y: 900, width: 1920, height: 1080))
        let onMain = CGRect(x: 300, y: 200, width: 760, height: 518)
        XCTAssertNil(BoardPlacementCalculator.revealAnchor(frame: onMain, screens: [main, upper], anchor: .resident, mouseLocation: CGPoint(x: 900, y: 1400)))
        XCTAssertNil(BoardPlacementCalculator.revealAnchor(frame: onMain, screens: [main, upper], anchor: .mouse, mouseLocation: CGPoint(x: 400, y: 300)))
        XCTAssertEqual(BoardPlacementCalculator.revealAnchor(frame: onMain, screens: [main, upper], anchor: .mouse, mouseLocation: CGPoint(x: 900, y: 1400)), .mouse)
        XCTAssertNil(BoardPlacementCalculator.revealAnchor(frame: CGRect(x: 300, y: 650, width: 760, height: 518), screens: [main, upper], anchor: .resident, mouseLocation: .zero))
        XCTAssertEqual(BoardPlacementCalculator.revealAnchor(frame: CGRect(x: 5000, y: 5000, width: 760, height: 518), screens: [main, upper], anchor: .resident, mouseLocation: .zero), .resident)
    }

}
