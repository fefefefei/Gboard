import XCTest
@testable import Gboard

final class BoardPresentationTransitionTests: XCTestCase {
    private let frameInterval: TimeInterval = 1.0 / 60

    func testSummonGrowsToLargerRestingSizeAndReturnRestoresOriginalSize() {
        var transition = BoardPresentationTransition()
        XCTAssertEqual(transition.scale, 1)
        XCTAssertTrue(transition.shouldLower)

        transition.setFront(true, at: 0)
        var previousScale = transition.scale
        for frame in 1...60 {
            let outcome = transition.step(at: Double(frame) * frameInterval, reducedMotion: false)
            XCTAssertGreaterThanOrEqual(transition.scale, previousScale)
            previousScale = transition.scale
            if outcome == .completed { break }
        }
        XCTAssertFalse(transition.shouldLower)
        XCTAssertTrue(transition.isSettled)
        XCTAssertEqual(transition.scale, 1.02)

        transition.setFront(false, at: 1)
        previousScale = transition.scale
        for frame in 1...60 {
            let outcome = transition.step(at: 1 + Double(frame) * frameInterval, reducedMotion: false)
            XCTAssertLessThanOrEqual(transition.scale, previousScale)
            previousScale = transition.scale
            if outcome == .completed { break }
        }
        XCTAssertTrue(transition.isSettled)
        XCTAssertTrue(transition.shouldLower)
        XCTAssertEqual(transition.scale, 1)
    }

    func testUninterruptedSummonIsMonotonicWithin120MillisecondBudget() {
        var transition = BoardPresentationTransition()
        transition.setFront(true, at: 0)
        let step: TimeInterval = 1.0 / 120
        var previousScale = transition.scale
        var settledTime: TimeInterval?
        for frame in 1...24 {
            let time = Double(frame) * step
            transition.step(at: time, reducedMotion: false)
            XCTAssertGreaterThanOrEqual(transition.scale, previousScale)
            previousScale = transition.scale
            guard !transition.isSettled else {
                settledTime = time
                break
            }
        }
        XCTAssertEqual(transition.scale, 1.02)
        guard let settledTime else { return XCTFail("未打断放大未收敛") }
        XCTAssertLessThanOrEqual(settledTime, 0.12, "未打断切换须在 120 毫秒预算内完成")
    }

    func testUninterruptedReturnIsMonotonicWithin120MillisecondBudget() {
        var transition = BoardPresentationTransition()
        transition.setFront(true, at: 0)
        for frame in 1...60 where !transition.isSettled {
            transition.step(at: Double(frame) * frameInterval, reducedMotion: false)
        }
        transition.setFront(false, at: 1)

        let step: TimeInterval = 1.0 / 120
        var previousScale = transition.scale
        var settledTime: TimeInterval?
        for frame in 1...24 {
            let time = Double(frame) * step
            transition.step(at: 1 + time, reducedMotion: false)
            XCTAssertLessThanOrEqual(transition.scale, previousScale)
            previousScale = transition.scale
            guard !transition.isSettled else {
                settledTime = time
                break
            }
        }
        XCTAssertEqual(transition.scale, 1)
        guard let settledTime else { return XCTFail("未打断退回未收敛") }
        XCTAssertLessThanOrEqual(settledTime, 0.12, "未打断切换须在 120 毫秒预算内完成")
    }

    func testRetargetMidSummonAtNonzeroVelocityKeepsScaleAndVelocityAndConverges() {
        var transition = BoardPresentationTransition()
        transition.setFront(true, at: 0)
        transition.step(at: frameInterval, reducedMotion: false)
        let scaleAtInterrupt = transition.scale
        let velocityAtInterrupt = transition.velocity
        XCTAssertGreaterThan(velocityAtInterrupt, 0)

        XCTAssertEqual(transition.setFront(false, at: frameInterval), .superseded)
        XCTAssertEqual(transition.scale, scaleAtInterrupt)
        XCTAssertEqual(transition.velocity, velocityAtInterrupt)

        // 速度连续：重定后短暂沿原方向惯性运动
        transition.step(at: frameInterval + frameInterval / 4, reducedMotion: false)
        XCTAssertGreaterThan(transition.scale, scaleAtInterrupt)

        for frame in 2...120 {
            transition.step(at: Double(frame) * frameInterval, reducedMotion: false)
            XCTAssertTrue((1.0...1.02).contains(transition.scale), "缩放不得越出 100%–102%")
        }
        XCTAssertTrue(transition.isSettled)
        XCTAssertEqual(transition.scale, 1)
        XCTAssertTrue(transition.shouldLower)
    }

    func testRetargetMidReturnAtNonzeroVelocityKeepsScaleAndVelocityAndConverges() {
        var transition = BoardPresentationTransition()
        transition.setFront(true, at: 0)
        for frame in 1...60 where !transition.isSettled {
            transition.step(at: Double(frame) * frameInterval, reducedMotion: false)
        }
        transition.setFront(false, at: 1)
        transition.step(at: 1 + frameInterval, reducedMotion: false)
        let scaleAtInterrupt = transition.scale
        let velocityAtInterrupt = transition.velocity
        XCTAssertLessThan(velocityAtInterrupt, 0)

        XCTAssertEqual(transition.setFront(true, at: 1 + frameInterval), .superseded)
        XCTAssertEqual(transition.scale, scaleAtInterrupt)
        XCTAssertEqual(transition.velocity, velocityAtInterrupt)

        // 速度连续：重定后短暂沿原方向惯性运动
        transition.step(at: 1 + frameInterval + frameInterval / 4, reducedMotion: false)
        XCTAssertLessThan(transition.scale, scaleAtInterrupt)

        for frame in 2...120 {
            transition.step(at: 1 + Double(frame) * frameInterval, reducedMotion: false)
            XCTAssertTrue((1.0...1.02).contains(transition.scale), "缩放不得越出 100%–102%")
        }
        XCTAssertTrue(transition.isSettled)
        XCTAssertEqual(transition.scale, 1.02)
        XCTAssertFalse(transition.shouldLower)
    }

    func testRepeatedTargetKeepsMotionWithoutRestart() {
        var plain = BoardPresentationTransition()
        plain.setFront(true, at: 0)
        for frame in 1...2 {
            plain.step(at: Double(frame) * frameInterval, reducedMotion: false)
        }

        var repeated = plain
        XCTAssertEqual(repeated.setFront(true, at: 2 * frameInterval), .none)

        var completedCount = 0
        for frame in 3...60 {
            plain.step(at: Double(frame) * frameInterval, reducedMotion: false)
            let outcome = repeated.step(at: Double(frame) * frameInterval, reducedMotion: false)
            XCTAssertEqual(repeated.scale, plain.scale)
            XCTAssertEqual(repeated.velocity, plain.velocity)
            if outcome == .completed { completedCount += 1 }
        }
        XCTAssertEqual(completedCount, 1)
        XCTAssertTrue(repeated.isSettled)
        XCTAssertEqual(repeated.scale, 1.02)
    }

    func testConsecutiveInterruptionsSettleAtLatestTarget() {
        var transition = BoardPresentationTransition()
        transition.setFront(true, at: 0)
        transition.step(at: frameInterval, reducedMotion: false)
        transition.setFront(false, at: frameInterval)
        transition.step(at: 2 * frameInterval, reducedMotion: false)
        transition.setFront(true, at: 2 * frameInterval)

        var completedCount = 0
        for frame in 3...120 {
            let outcome = transition.step(at: Double(frame) * frameInterval, reducedMotion: false)
            XCTAssertTrue((1.0...1.02).contains(transition.scale), "缩放不得越出 100%–102%")
            if outcome == .completed { completedCount += 1 }
        }
        XCTAssertEqual(completedCount, 1)
        XCTAssertTrue(transition.isSettled)
        XCTAssertEqual(transition.scale, 1.02)
        XCTAssertFalse(transition.shouldLower)
    }

    func testStaleCompletionIsSupersededEvenWhenTargetRepeats() {
        var transition = BoardPresentationTransition()
        transition.setFront(true, at: 0)
        let firstTrip = (1...30).map { frame in
            transition.step(at: Double(frame) * frameInterval, reducedMotion: false)
        }
        XCTAssertEqual(firstTrip.filter { $0 == .completed }.count, 1)
        XCTAssertTrue(transition.isSettled)

        // 已完成的转换开启新目标不算被打断；随后立即折回才取代未完成的新转换
        XCTAssertEqual(transition.setFront(false, at: 0.5), .none)
        XCTAssertEqual(transition.setFront(true, at: 0.5), .superseded)

        let returnTrip = (31...60).map { frame in
            transition.step(at: Double(frame) * frameInterval, reducedMotion: false)
        }
        XCTAssertEqual(returnTrip.filter { $0 == .completed }.count, 1)
        XCTAssertTrue(transition.isSettled)
        XCTAssertEqual(transition.scale, 1.02)
    }

    func testReducedMotionAppliesTargetSizeImmediately() {
        var transition = BoardPresentationTransition()
        transition.setFront(true, at: 0)
        XCTAssertEqual(transition.step(at: 0, reducedMotion: true), .completed)
        XCTAssertTrue(transition.isSettled)
        XCTAssertFalse(transition.shouldLower)
        XCTAssertEqual(transition.scale, 1.02)

        transition.setFront(false, at: 1)
        XCTAssertEqual(transition.step(at: 1, reducedMotion: true), .completed)
        XCTAssertTrue(transition.isSettled)
        XCTAssertTrue(transition.shouldLower)
        XCTAssertEqual(transition.scale, 1)
    }

    func testReducedMotionSnapsMidFlightImmediately() {
        var transition = BoardPresentationTransition()
        transition.setFront(true, at: 0)
        transition.step(at: frameInterval, reducedMotion: false)
        XCTAssertLessThan(transition.scale, 1.02)

        XCTAssertEqual(transition.step(at: 2 * frameInterval, reducedMotion: true), .completed)
        XCTAssertTrue(transition.isSettled)
        XCTAssertFalse(transition.shouldLower)
        XCTAssertEqual(transition.scale, 1.02)
    }
}
