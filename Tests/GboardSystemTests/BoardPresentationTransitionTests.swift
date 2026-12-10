import XCTest
@testable import Gboard

final class BoardPresentationTransitionTests: XCTestCase {
    func testSummonAndReturnScaleOnlyWhileMoving() {
        var transition = BoardPresentationTransition()
        XCTAssertEqual(transition.scale, 1)
        XCTAssertTrue(transition.shouldLower)

        transition.setFront(true, at: 0)
        transition.step(at: 1.0 / 60, reducedMotion: false)
        XCTAssertTrue(transition.isFront)
        XCTAssertLessThan(transition.scale, 1)
        XCTAssertFalse(transition.shouldLower)
        transition.step(at: 1, reducedMotion: false)
        XCTAssertTrue(transition.isSettled)
        XCTAssertEqual(transition.scale, 1)

        transition.setFront(false, at: 2)
        transition.step(at: 2 + 1.0 / 60, reducedMotion: false)
        XCTAssertFalse(transition.isFront)
        XCTAssertLessThan(transition.scale, 1)
        XCTAssertFalse(transition.shouldLower)
        transition.step(at: 3, reducedMotion: false)
        XCTAssertTrue(transition.isSettled)
        XCTAssertTrue(transition.shouldLower)
        XCTAssertEqual(transition.scale, 1)
    }

    func testReversingEitherDirectionPreservesScaleAndFinishesAtLatestTarget() {
        var transition = BoardPresentationTransition()
        transition.setFront(true, at: 0)
        transition.step(at: 1.0 / 60, reducedMotion: false)
        let summonScale = transition.scale
        transition.setFront(false, at: 1.0 / 60)
        XCTAssertEqual(transition.scale, summonScale)
        transition.step(at: 1, reducedMotion: false)
        XCTAssertTrue(transition.shouldLower)

        transition.setFront(true, at: 2)
        transition.step(at: 3, reducedMotion: false)
        transition.setFront(false, at: 4)
        transition.step(at: 4 + 1.0 / 60, reducedMotion: false)
        let retreatScale = transition.scale
        transition.setFront(true, at: 4 + 1.0 / 60)
        XCTAssertEqual(transition.scale, retreatScale)
        transition.step(at: 5, reducedMotion: false)
        XCTAssertFalse(transition.shouldLower)
        XCTAssertTrue(transition.isSettled)
        XCTAssertEqual(transition.scale, 1)
    }

    func testReducedMotionSwitchesLayersWithoutScaling() {
        var transition = BoardPresentationTransition()
        transition.setFront(true, at: 0)
        transition.step(at: 0, reducedMotion: true)
        XCTAssertTrue(transition.isSettled)
        XCTAssertFalse(transition.shouldLower)
        XCTAssertEqual(transition.scale, 1)

        transition.setFront(false, at: 1)
        transition.step(at: 1, reducedMotion: true)
        XCTAssertTrue(transition.isSettled)
        XCTAssertTrue(transition.shouldLower)
        XCTAssertEqual(transition.scale, 1)
    }
}
