import XCTest
@testable import Taskdesk

/// New tasks that did not start wait in a list (NewTaskDrafts.swift, like web/newdraft.test.ts): a second failure never
/// replaces the first, and each empty New task takes one back, the project's own first.
final class NewTaskDraftsTests: XCTestCase {
    func testFailedStartsWaitAndComeBackOneByOne() {
        var list = [WaitingDraft(text: "Check the totals", id: "a1", projectId: "reports", error: "Offline"),
                    WaitingDraft(text: "Write the release notes", id: "b2", projectId: nil, error: "Offline")]
        XCTAssertEqual(WaitingDraft.take(&list, project: "docs"), nil)
        XCTAssertEqual(WaitingDraft.take(&list, project: nil)?.id, "a1")
        XCTAssertEqual(list.map(\.id), ["b2"])
        XCTAssertEqual(WaitingDraft.take(&list, project: nil)?.text, "Write the release notes")
        XCTAssertTrue(list.isEmpty)
    }
}
