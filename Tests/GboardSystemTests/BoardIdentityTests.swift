import XCTest
@testable import Gboard

final class BoardIdentityTests: XCTestCase {
    func testReleaseIdentityOwnsTheProductionDataDirectory() {
        XCTAssertEqual(BoardIdentity(bundleIdentifier: "com.fefefefei.Gboard").dataDirectoryName, "Gboard")
    }

    func testDevelopmentIdentityOwnsItsOwnDataDirectory() {
        XCTAssertEqual(BoardIdentity(bundleIdentifier: "com.fefefefei.Gboard.dev").dataDirectoryName, "Gboard-Dev")
    }

    func testUnknownOrMissingIdentityNeverResolvesToTheProductionDataDirectory() {
        let identifiers: [String?] = [nil, "", "com.fefefefei.Gboard.test", "com.fefefefei.Gboard.dev.preview", "com.other.app"]
        for identifier in identifiers {
            XCTAssertNotEqual(BoardIdentity(bundleIdentifier: identifier).dataDirectoryName, "Gboard", "identity \(String(describing: identifier))")
        }
    }

    func testCurrentIdentityComesFromTheRunningBundle() {
        XCTAssertEqual(BoardIdentity(bundleIdentifier: Bundle.main.bundleIdentifier), BoardIdentity.current)
    }

    func testHostRunningTheseTestsIsNeverTheReleaseIdentity() {
        XCTAssertNotEqual(BoardIdentity.current, .release)
    }
}
