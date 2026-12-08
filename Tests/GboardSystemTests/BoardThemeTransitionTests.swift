import XCTest
@testable import Gboard

final class BoardThemeTransitionTests: XCTestCase {
    func testReversingThemePreservesCurrentBlendAndReturnsToOriginalGlass() {
        var transition = BoardThemeTransition(dark: true)
        XCTAssertTrue(transition.retarget(toDark: false, at: 0))
        transition.step(at: 0.05)
        let before = transition.fraction
        XCTAssertGreaterThan(before, 0)
        XCTAssertLessThan(before, 1)
        XCTAssertFalse(transition.retarget(toDark: true, at: 0.05))
        XCTAssertEqual(transition.fraction, before)
        transition.step(at: 0.10)
        XCTAssertLessThan(transition.fraction, before)
        XCTAssertFalse(transition.finish())
        XCTAssertTrue(transition.currentDark)
        XCTAssertFalse(transition.isActive)
    }

    func testThemeSettlesAtBothMaterialsAndResetCancelsAnInterruptedTransition() {
        var transition = BoardThemeTransition(dark: true)
        var dark = BoardGlassMaterial.dark
        dark.blur = 21
        var light = BoardGlassMaterial.light
        light.blur = 7
        transition.retarget(toDark: false, at: 0)
        for index in 1...120 where !transition.isSettled { transition.step(at: Double(index) / 60) }
        XCTAssertTrue(transition.isSettled)
        XCTAssertEqual(transition.material(dark: dark, light: light).blur, 7)
        XCTAssertTrue(transition.finish())
        XCTAssertFalse(transition.currentDark)
        transition.retarget(toDark: true, at: 3)
        transition.step(at: 3.05)
        transition.reset(dark: false)
        XCTAssertFalse(transition.isActive)
        XCTAssertFalse(transition.currentDark)
        XCTAssertEqual(transition.material(dark: dark, light: light).blur, 7)
        transition.retarget(toDark: true, at: 4)
        XCTAssertTrue(transition.finish())
        XCTAssertEqual(transition.material(dark: dark, light: light).blur, 21)
        XCTAssertTrue(transition.currentDark)
    }

}
