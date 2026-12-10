import XCTest
@testable import Gboard

final class BoardPresentationSpringTests: XCTestCase {
    func testSummonAndReturnScaleOnlyWhileMoving() {
        for reducedMotion in [false, true] {
            var spring = BoardPresentationSpring()
            XCTAssertEqual(spring.scale, 1)
            spring.summon(at: 0)
            let summon = complete(&spring, startingAt: 0, reducedMotion: reducedMotion)
            XCTAssertTrue(spring.isFront)
            XCTAssertTrue(summon.shrank)
            XCTAssertEqual(summon.crossings, 0)
            XCTAssertEqual(spring.scale, 1)

            spring.returnToDesktop(at: 4)
            let retreat = complete(&spring, startingAt: 4, reducedMotion: reducedMotion)
            XCTAssertFalse(spring.isFront)
            XCTAssertTrue(retreat.shrank)
            XCTAssertEqual(retreat.crossings, 1)
            XCTAssertEqual(spring.scale, 1)
        }
    }

    func testReversingEitherDirectionPreservesScaleAndFinishesAtLatestTarget() {
        var spring = BoardPresentationSpring()
        spring.summon(at: 0)
        spring.step(at: 1.0 / 30, reducedMotion: false, travelPixels: 100)
        let summonScale = spring.scale
        spring.returnToDesktop(at: 1.0 / 30)
        XCTAssertEqual(spring.scale, summonScale)
        XCTAssertEqual(complete(&spring, startingAt: 1.0 / 30, reducedMotion: false).crossings, 1)
        XCTAssertFalse(spring.isFront)

        spring.summon(at: 4)
        _ = complete(&spring, startingAt: 4, reducedMotion: false)
        spring.returnToDesktop(at: 8)
        spring.step(at: 8 + 1.0 / 30, reducedMotion: false, travelPixels: 100)
        let retreatScale = spring.scale
        spring.summon(at: 8 + 1.0 / 30)
        XCTAssertEqual(spring.scale, retreatScale)
        XCTAssertEqual(complete(&spring, startingAt: 8 + 1.0 / 30, reducedMotion: false).crossings, 0)
        XCTAssertTrue(spring.isFront)
        XCTAssertEqual(spring.scale, 1)
    }

    private func complete(_ spring: inout BoardPresentationSpring, startingAt time: TimeInterval, reducedMotion: Bool) -> (shrank: Bool, crossings: Int) {
        var shrank = false
        var crossings = 0
        for frame in 1...180 where !spring.isSettled {
            if spring.step(at: time + Double(frame) / 60, reducedMotion: reducedMotion, travelPixels: 100) {
                crossings += 1
            }
            shrank = shrank || spring.scale < 1
        }
        XCTAssertTrue(spring.isSettled)
        return (shrank, crossings)
    }
}
