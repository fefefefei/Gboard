import XCTest
@testable import Gboard

final class BoardPresentationSpringTests: XCTestCase {
    private let travelPixels: CGFloat = 22.92

    func testReturnCrossesToDesktopWithinAThirdOfASecondWhileStillMovingAndReversalNeverLowersAgain() {
        for fps in [120.0, 60.0] {
            let dt = 1 / fps
            var time = 0.0
            var spring = BoardPresentationSpring()
            spring.summon(at: time)
            while !spring.isSettled && time < 5 {
                time += dt
                spring.step(at: time, reducedMotion: false, travelPixels: travelPixels)
            }
            XCTAssertTrue(spring.isSettled, "summon must settle at \(fps) Hz")
            XCTAssertEqual(spring.progress, 1, accuracy: 0.0001, "summon must reach the front at \(fps) Hz")
            XCTAssertEqual(spring.scale, 1, accuracy: 0.0001, "summon must reach full scale at \(fps) Hz")
            spring.returnToDesktop(at: time)
            let returnStarted = time
            var crossed = false
            var progressBeforeCrossingStep = spring.progress
            while time - returnStarted < 1 {
                time += dt
                progressBeforeCrossingStep = spring.progress
                if spring.step(at: time, reducedMotion: false, travelPixels: travelPixels) {
                    crossed = true
                    break
                }
            }
            XCTAssertTrue(crossed, "the return must cross to the desktop at \(fps) Hz")
            XCTAssertLessThan(time - returnStarted, 0.3, "desktop crossing belongs to the moving part of the return at \(fps) Hz")
            XCTAssertGreaterThan(spring.scale, 0.94 + 0.002, "the lens must keep moving through the level change at \(fps) Hz")
            XCTAssertLessThan(spring.progress, progressBeforeCrossingStep, "the lens must be contracting in the crossing step at \(fps) Hz")
            let reversingProgress = spring.progress
            spring.summon(at: time)
            XCTAssertEqual(spring.progress, reversingProgress, "reversing after the crossing must preserve position at \(fps) Hz")
            var loweredAgain = false
            while !spring.isSettled && time < 5 {
                time += dt
                if spring.step(at: time, reducedMotion: false, travelPixels: travelPixels) { loweredAgain = true }
            }
            XCTAssertFalse(loweredAgain, "the interrupted return must not lower the board again at \(fps) Hz")
            XCTAssertTrue(spring.isSettled, "the reversal must settle at the front at \(fps) Hz")
            XCTAssertEqual(spring.progress, 1, accuracy: 0.0001, "the reversal must reach the front at \(fps) Hz")
            XCTAssertEqual(spring.scale, 1, accuracy: 0.0001, "the reversal must reach full scale at \(fps) Hz")
        }
    }

    func testEarlyReturnFinishesMostOfItsOwnReturnBeforeLoweringBelowThirtyPercentOfPeak() {
        for fps in [120.0, 60.0] {
            let dt = 1 / fps
            var time = 0.0
            var spring = BoardPresentationSpring()
            spring.summon(at: time)
            for _ in 0..<2 {
                time += dt
                spring.step(at: time, reducedMotion: false, travelPixels: travelPixels)
            }
            let briefProgress = spring.progress
            XCTAssertGreaterThan(briefProgress, 0, "a brief summon must have started moving at \(fps) Hz")
            XCTAssertLessThan(briefProgress, 1, "a brief summon must not have finished at \(fps) Hz")
            spring.returnToDesktop(at: time)
            var peak = briefProgress
            var crossed = false
            var crossingProgress: CGFloat = 0
            while time < 5 {
                time += dt
                if spring.step(at: time, reducedMotion: false, travelPixels: travelPixels) {
                    crossingProgress = spring.progress
                    crossed = true
                    break
                }
                peak = max(peak, spring.progress)
            }
            XCTAssertTrue(crossed, "the early return must still cross to the desktop at \(fps) Hz")
            XCTAssertLessThan(crossingProgress, peak * 0.3, "an interrupted summon must finish most of its own return before lowering at \(fps) Hz")
            while !spring.isSettled && time < 5 {
                time += dt
                spring.step(at: time, reducedMotion: false, travelPixels: travelPixels)
            }
            XCTAssertTrue(spring.isSettled, "the early return must settle at the desktop at \(fps) Hz")
            XCTAssertEqual(spring.progress, 0, accuracy: 0.0001, "the early return must reach the desktop at \(fps) Hz")
            XCTAssertEqual(spring.scale, 0.94, accuracy: 0.0001, "the early return must settle at the desktop scale at \(fps) Hz")
        }
    }

    func testDesktopCrossingHappensDuringMotionWhileTheLensIsStillClearlyAboveTheDesktopState() {
        for fps in [120.0, 60.0] {
            let dt = 1 / fps
            var time = 0.0
            var spring = BoardPresentationSpring()
            spring.summon(at: time)
            while !spring.isSettled && time < 5 {
                time += dt
                spring.step(at: time, reducedMotion: false, travelPixels: travelPixels)
            }
            XCTAssertTrue(spring.isSettled, "summon must settle at \(fps) Hz")
            spring.returnToDesktop(at: time)
            var crossed = false
            while time < 5 {
                time += dt
                if spring.step(at: time, reducedMotion: false, travelPixels: travelPixels) {
                    crossed = true
                    break
                }
            }
            XCTAssertTrue(crossed, "the return must cross to the desktop at \(fps) Hz")
            XCTAssertGreaterThan(spring.progress, 0.05, "lowering must not wait until the content has visually stopped at the desktop state at \(fps) Hz")
            XCTAssertFalse(spring.isSettled, "lowering must happen before the spring settles at \(fps) Hz")
            while !spring.isSettled && time < 5 {
                time += dt
                spring.step(at: time, reducedMotion: false, travelPixels: travelPixels)
            }
            XCTAssertTrue(spring.isSettled, "the return must settle after the crossing at \(fps) Hz")
            XCTAssertEqual(spring.progress, 0, accuracy: 0.0001, "the return must reach the desktop at \(fps) Hz")
            XCTAssertEqual(spring.scale, 0.94, accuracy: 0.0001, "the return must settle at the desktop scale at \(fps) Hz")
        }
    }

    func testInterruptedReturnPreservesPositionAndNeverLowersBeforeMotionOrAfterResummon() {
        for fps in [120.0, 60.0] {
            let dt = 1 / fps
            var time = 0.0
            var spring = BoardPresentationSpring()
            spring.summon(at: time)
            for _ in 0..<10 {
                time += dt
                spring.step(at: time, reducedMotion: false, travelPixels: travelPixels)
            }
            let movingProgress = spring.progress
            XCTAssertGreaterThan(movingProgress, 0, "the summon must be in motion at \(fps) Hz")
            XCTAssertLessThan(movingProgress, 1, "the summon must still be in motion at \(fps) Hz")
            spring.returnToDesktop(at: time)
            XCTAssertEqual(spring.progress, movingProgress, "retargeting must preserve the current position at \(fps) Hz")
            XCTAssertFalse(spring.isFront, "the return must retarget to the desktop at \(fps) Hz")
            var loweredBeforeMotion = false
            while spring.progress >= movingProgress && time < 5 {
                time += dt
                if spring.step(at: time, reducedMotion: false, travelPixels: travelPixels) { loweredBeforeMotion = true }
            }
            XCTAssertFalse(loweredBeforeMotion, "the return must not lower before it moves down at \(fps) Hz")
            let returnProgress = spring.progress
            spring.summon(at: time)
            XCTAssertEqual(spring.progress, returnProgress, "retargeting must preserve the current position at \(fps) Hz")
            XCTAssertTrue(spring.isFront, "the resummon must retarget to the front at \(fps) Hz")
            var loweredAfterResummon = false
            while !spring.isSettled && time < 5 {
                time += dt
                if spring.step(at: time, reducedMotion: false, travelPixels: travelPixels) { loweredAfterResummon = true }
            }
            XCTAssertFalse(loweredAfterResummon, "a re-summoned board must not lower later at \(fps) Hz")
            XCTAssertTrue(spring.isSettled, "the resummon must settle at the front at \(fps) Hz")
            XCTAssertEqual(spring.progress, 1, accuracy: 0.0001, "the resummon must reach the front at \(fps) Hz")
            spring.returnToDesktop(at: time)
            var crossed = false
            while time < 5 {
                time += dt
                if spring.step(at: time, reducedMotion: false, travelPixels: travelPixels) {
                    crossed = true
                    break
                }
            }
            XCTAssertTrue(crossed, "a fresh return after the resummon must still lower at \(fps) Hz")
            while !spring.isSettled && time < 5 {
                time += dt
                spring.step(at: time, reducedMotion: false, travelPixels: travelPixels)
            }
            XCTAssertTrue(spring.isSettled, "the fresh return must settle at the desktop at \(fps) Hz")
            XCTAssertEqual(spring.progress, 0, accuracy: 0.0001, "the fresh return must reach the desktop at \(fps) Hz")
            XCTAssertEqual(spring.scale, 0.94, accuracy: 0.0001, "the fresh return must settle at the desktop scale at \(fps) Hz")
        }
    }

    func testSummonSettlesExactlyAtTheFrontShade() {
        for fps in [120.0, 60.0] {
            let dt = 1 / fps
            var time = 0.0
            var spring = BoardPresentationSpring()
            spring.summon(at: time)
            while !spring.isSettled && time < 5 {
                time += dt
                spring.step(at: time, reducedMotion: false, travelPixels: travelPixels)
            }
            XCTAssertTrue(spring.isSettled, "summon must settle at \(fps) Hz")
            XCTAssertEqual(spring.plateShade(), BoardPresentationSpring.frontShade, "the summoned plate must settle exactly at the front shade at \(fps) Hz")
        }
    }

    func testReturnSettlesExactlyAtTheDesktopShade() {
        for fps in [120.0, 60.0] {
            let dt = 1 / fps
            var time = 0.0
            var spring = BoardPresentationSpring()
            spring.summon(at: time)
            while !spring.isSettled && time < 5 {
                time += dt
                spring.step(at: time, reducedMotion: false, travelPixels: travelPixels)
            }
            spring.returnToDesktop(at: time)
            while !spring.isSettled && time < 5 {
                time += dt
                spring.step(at: time, reducedMotion: false, travelPixels: travelPixels)
            }
            XCTAssertTrue(spring.isSettled, "the return must settle at \(fps) Hz")
            XCTAssertEqual(spring.plateShade(), BoardPresentationSpring.desktopShade, "the returned plate must settle exactly at the desktop shade at \(fps) Hz")
        }
    }

    func testCustomShadePairInterpolatesBetweenItsOwnEnds() {
        let summoned = BoardPlateShade(red: 0.2, green: 0.2, blue: 0.2, opacity: 0.5)
        let resting = BoardPlateShade(red: 0.1, green: 0.1, blue: 0.1, opacity: 1)
        for fps in [120.0, 60.0] {
            let dt = 1 / fps
            var time = 0.0
            var spring = BoardPresentationSpring()
            spring.summon(at: time)
            while !spring.isSettled && time < 5 {
                time += dt
                spring.step(at: time, reducedMotion: false, travelPixels: travelPixels)
            }
            XCTAssertEqual(spring.plateShade(front: summoned, desktop: resting), summoned, "the custom pair must settle exactly at its own front shade at \(fps) Hz")
            spring.returnToDesktop(at: time)
            while !spring.isSettled && time < 5 {
                time += dt
                spring.step(at: time, reducedMotion: false, travelPixels: travelPixels)
                let shade = spring.plateShade(front: summoned, desktop: resting)
                XCTAssertLessThanOrEqual(shade.red, summoned.red, "custom pair interpolation must stay within its own front red at \(fps) Hz")
                XCTAssertGreaterThanOrEqual(shade.red, resting.red, "custom pair interpolation must stay within its own desktop red at \(fps) Hz")
                XCTAssertGreaterThanOrEqual(shade.opacity, summoned.opacity, "custom pair interpolation must stay within its own front opacity at \(fps) Hz")
                XCTAssertLessThanOrEqual(shade.opacity, resting.opacity, "custom pair interpolation must stay within its own desktop opacity at \(fps) Hz")
            }
            XCTAssertEqual(spring.plateShade(front: summoned, desktop: resting), resting, "the custom pair must settle exactly at its own desktop shade at \(fps) Hz")
        }
    }

    func testFrontShadeIsDarkerAndMoreOpaqueThanTheDesktopShade() {
        XCTAssertEqual(BoardPresentationSpring.frontShade, BoardPlateShade(red: 0.045, green: 0.05, blue: 0.065, opacity: 1))
        XCTAssertEqual(BoardPresentationSpring.desktopShade, BoardPlateShade(red: 0.07, green: 0.08, blue: 0.10, opacity: 0.96))
        let front = BoardPresentationSpring.frontShade
        let desktop = BoardPresentationSpring.desktopShade
        XCTAssertGreaterThanOrEqual(desktop.red, front.red, "the desktop plate must not be darker in red")
        XCTAssertGreaterThanOrEqual(desktop.green, front.green, "the desktop plate must not be darker in green")
        XCTAssertGreaterThanOrEqual(desktop.blue, front.blue, "the desktop plate must not be darker in blue")
        XCTAssertLessThanOrEqual(desktop.opacity, front.opacity, "the desktop plate must not be more opaque")
    }

    func testReturnLightensThePlateShadeMonotonicallyPerStep() {
        for fps in [120.0, 60.0] {
            let dt = 1 / fps
            var time = 0.0
            var spring = BoardPresentationSpring()
            spring.summon(at: time)
            while !spring.isSettled && time < 5 {
                time += dt
                spring.step(at: time, reducedMotion: false, travelPixels: travelPixels)
            }
            spring.returnToDesktop(at: time)
            var previous = spring.plateShade()
            while !spring.isSettled && time < 5 {
                time += dt
                spring.step(at: time, reducedMotion: false, travelPixels: travelPixels)
                let shade = spring.plateShade()
                XCTAssertGreaterThanOrEqual(shade.red, previous.red, "the plate must not darken in red while returning at \(fps) Hz")
                XCTAssertGreaterThanOrEqual(shade.green, previous.green, "the plate must not darken in green while returning at \(fps) Hz")
                XCTAssertGreaterThanOrEqual(shade.blue, previous.blue, "the plate must not darken in blue while returning at \(fps) Hz")
                XCTAssertLessThanOrEqual(shade.opacity, previous.opacity, "the plate must not turn opaque while returning at \(fps) Hz")
                previous = shade
            }
            XCTAssertTrue(spring.isSettled, "the return must settle at \(fps) Hz")
            XCTAssertEqual(spring.plateShade(), BoardPresentationSpring.desktopShade, "the returned plate must settle exactly at the desktop shade at \(fps) Hz")
        }
    }

    func testReducedMotionIsMonotonicWithinTheUnitRangeAndReachesBothTargets() {
        for fps in [120.0, 60.0] {
            let dt = 1 / fps
            var time = 0.0
            var spring = BoardPresentationSpring()
            spring.summon(at: time)
            var previous = spring.progress
            while time < 5 {
                time += dt
                spring.step(at: time, reducedMotion: true, travelPixels: travelPixels)
                XCTAssertGreaterThanOrEqual(spring.progress, 0, "reduced motion must not overshoot the desktop state at \(fps) Hz")
                XCTAssertLessThanOrEqual(spring.progress, 1, "reduced motion must not overshoot the front at \(fps) Hz")
                XCTAssertGreaterThanOrEqual(spring.progress, previous, "reduced motion must stay monotonic while summoning at \(fps) Hz")
                previous = spring.progress
                if spring.isSettled { break }
            }
            XCTAssertTrue(spring.isSettled, "reduced motion must settle at the front at \(fps) Hz")
            XCTAssertEqual(spring.progress, 1, accuracy: 0.0001, "reduced motion must reach the front at \(fps) Hz")
            XCTAssertEqual(spring.scale, 1, accuracy: 0.0001, "reduced motion must reach full scale at \(fps) Hz")
            spring.returnToDesktop(at: time)
            previous = spring.progress
            while time < 5 {
                time += dt
                spring.step(at: time, reducedMotion: true, travelPixels: travelPixels)
                XCTAssertGreaterThanOrEqual(spring.progress, 0, "reduced motion must not overshoot the desktop state at \(fps) Hz")
                XCTAssertLessThanOrEqual(spring.progress, 1, "reduced motion must not overshoot the front at \(fps) Hz")
                XCTAssertLessThanOrEqual(spring.progress, previous, "reduced motion must stay monotonic while returning at \(fps) Hz")
                previous = spring.progress
                if spring.isSettled { break }
            }
            XCTAssertTrue(spring.isSettled, "reduced motion must settle at the desktop at \(fps) Hz")
            XCTAssertEqual(spring.progress, 0, accuracy: 0.0001, "reduced motion must reach the desktop at \(fps) Hz")
            XCTAssertEqual(spring.scale, 0.94, accuracy: 0.0001, "reduced motion must settle at the desktop scale at \(fps) Hz")
        }
    }
}
