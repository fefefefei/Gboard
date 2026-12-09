import XCTest
@testable import Gboard

final class BoardPresentationSpringTests: XCTestCase {
    func testDesktopAndSummonedBoardSettleAtOneToOneScale() {
        var spring = BoardPresentationSpring()
        XCTAssertEqual(spring.scale, 1)
        spring.summon(at: 0)
        for index in 1...180 where !spring.isSettled {
            spring.step(at: Double(index) / 60, reducedMotion: false, travelPixels: 100)
        }
        XCTAssertTrue(spring.isSettled)
        XCTAssertEqual(spring.scale, 1)
        spring.returnToDesktop(at: 4)
        for index in 1...180 where !spring.isSettled {
            spring.step(at: 4 + Double(index) / 60, reducedMotion: false, travelPixels: 100)
        }
        XCTAssertTrue(spring.isSettled)
        XCTAssertEqual(spring.scale, 1)
    }
}
