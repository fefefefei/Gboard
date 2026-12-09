import XCTest
@testable import Gboard

final class BoardMissionControlTests: XCTestCase {
    func testDesktopBoardRemainsStationaryAcrossSpaces() {
        XCTAssertTrue(DesktopBoard.desktopBehavior.contains(.stationary))
        XCTAssertTrue(DesktopBoard.desktopBehavior.contains(.canJoinAllSpaces))
    }

    func testUnrelatedOrSmallWindowsDoNotHideBoard() {
        let screen = CGSize(width: 1440, height: 900)
        let windows = [
            BoardMissionControl.Window(owner: "com.apple.dock", layer: 18, bounds: CGRect(x: 0, y: 0, width: 200, height: 100)),
            BoardMissionControl.Window(owner: "other.app", layer: 18, bounds: CGRect(origin: .zero, size: screen)),
            BoardMissionControl.Window(owner: "com.apple.WindowManager", layer: 20, bounds: CGRect(origin: .zero, size: screen))
        ]
        XCTAssertFalse(BoardMissionControl.isActive(windows: windows, screens: [screen]))
    }

    func testMissionControlOverlaysHideBothBoardStatesAndRestoreOnExit() {
        let screen = CGSize(width: 1440, height: 900)
        let rect = CGRect(origin: .zero, size: screen)
        let dock = BoardMissionControl.Window(owner: "com.apple.dock", layer: 18, bounds: rect)
        let manager = BoardMissionControl.Window(owner: "com.apple.WindowManager", layer: 19, bounds: rect)
        for window in [dock, manager] {
            let active = BoardMissionControl.isActive(windows: [window], screens: [screen])
            XCTAssertTrue(active)
            XCTAssertFalse(BoardMissionControl.isVisible(active: active, isFront: false))
            XCTAssertFalse(BoardMissionControl.isVisible(active: active, isFront: true))
        }
        let inactive = BoardMissionControl.isActive(windows: [], screens: [screen])
        XCTAssertFalse(inactive)
        XCTAssertTrue(BoardMissionControl.isVisible(active: inactive, isFront: false))
        XCTAssertTrue(BoardMissionControl.isVisible(active: inactive, isFront: true))
    }
}
