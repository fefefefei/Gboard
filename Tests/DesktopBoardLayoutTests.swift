import AppKit
import WebKit
import XCTest
@testable import Gboard

@MainActor
final class DesktopBoardLayoutTests: XCTestCase {
    private static let views = ["overview", "plans", "overdue", "archive", "editor", "settings"]

    override func setUp() async throws {
        try await super.setUp()
        NSApp.activate(ignoringOtherApps: true)
        try await Task.sleep(nanoseconds: 100_000_000)
    }

    func testEveryViewHidesScrollbarsAndKeepsInternalScrolling() async throws {
        let board = try await LayoutBoard.loaded(size: BoardSizePreset.default.size)
        defer { board.close() }
        for view in Self.views {
            try await board.open(view)
            let scrollers = try await board.objects(#"""
                const { visible, isScroller, describe } = window.__layout;
                return [...document.querySelectorAll('*')].filter(visible).filter(isScroller).map(el => {
                    const style = getComputedStyle(el);
                    return { name: describe(el), scrollbar: style.scrollbarWidth,
                        reserved: el.offsetWidth - el.clientWidth - parseFloat(style.borderLeftWidth) - parseFloat(style.borderRightWidth) };
                });
                """#)
            XCTAssertFalse(scrollers.isEmpty, "\(view) has no internal scroll container")
            for scroller in scrollers {
                let name = scroller["name"] as? String ?? "?"
                XCTAssertEqual(scroller["scrollbar"] as? String, "none", "\(view): \(name) still styles a visible scrollbar")
                XCTAssertEqual(number(scroller["reserved"]), 0, "\(view): \(name) reserves \(number(scroller["reserved"])) pt for a scrollbar")
            }
            let scrolling = try await board.objects(#"""
                const { visible, isScroller, describe } = window.__layout;
                const results = [];
                for (const el of [...document.querySelectorAll('*')].filter(visible).filter(isScroller)) {
                    if (el.scrollHeight <= el.clientHeight + 1) continue;
                    const start = el.scrollTop;
                    el.scrollTop = start + 24;
                    const moved = el.scrollTop - start;
                    el.scrollTop = start;
                    results.push({ name: describe(el), moved });
                }
                return results;
                """#)
            if view != "editor" { XCTAssertFalse(scrolling.isEmpty, "\(view) should hold overflowing content that scrolls internally") }
            for scroller in scrolling {
                let name = scroller["name"] as? String ?? "?"
                XCTAssertGreaterThanOrEqual(number(scroller["moved"]), 23, "\(view): \(name) no longer scrolls vertically")
            }
        }
    }

    func testEscapeCancelsHotkeyRecordingBeforeLeavingAppSettings() async throws {
        let board = try await LayoutBoard.loaded(size: BoardSizePreset.default.size, hotkeyCapture: true)
        defer { board.close() }
        try await board.open("settings")
        let started = try await board.evaluate("""
            const recorder = document.getElementById('recordHotkey');
            const before = recorder.textContent;
            recorder.click();
            return { before, recording: recorder.classList.contains('key-recording') };
            """) as? [String: Any]
        XCTAssertEqual(started?["recording"] as? Bool, true)
        let frame = board.board.frame
        try await board.pressEscape()
        let cancelled = try await board.settingsState()
        XCTAssertEqual(cancelled["recording"] as? Bool, false, "Escape must cancel the hotkey recording")
        XCTAssertEqual(cancelled["label"] as? String, started?["before"] as? String, "a cancelled recording keeps the previous hotkey")
        XCTAssertEqual(cancelled["module"] as? String, "app-settings", "cancelling the recording stays in App Settings")
        try await board.pressEscape()
        let closed = try await board.settingsState()
        XCTAssertEqual(closed["module"] as? String, "overview", "Escape without a transient state closes App Settings")
        XCTAssertEqual(board.board.frame, frame)
    }

    func testEscapeClosesTransientEditorPanelsBeforeDiscardingTheDraft() async throws {
        let board = try await LayoutBoard.loaded(size: BoardSizePreset.default.size)
        defer { board.close() }
        try await board.open("editor")
        let frame = board.board.frame
        let opened = try await board.editorState("""
            const title = document.getElementById('edTitle');
            title.value = 'Unsaved draft';
            title.dispatchEvent(new Event('input', { bubbles: true }));
            document.getElementById('btnToggleTagCreate').click();
            await window.__layout.waitUntil(() => !document.getElementById('btnExpandColors') || document.getElementById('popColors'));
            document.getElementById('btnExpandColors').click();
            """)
        XCTAssertEqual(opened["title"] as? String, "Unsaved draft")
        XCTAssertEqual(opened["tagBar"] as? Bool, true)
        XCTAssertEqual(opened["colorPopover"] as? Bool, true)
        try await board.pressEscape()
        var state = try await board.editorState()
        XCTAssertEqual(state["colorPopover"] as? Bool, false, "Escape closes the newest transient panel first: \(state)")
        XCTAssertEqual(state["tagBar"] as? Bool, true, "Escape leaves the panel underneath open: \(state)")
        try await board.pressEscape()
        state = try await board.editorState()
        XCTAssertEqual(state["tagBar"] as? Bool, false, "the next Escape closes the next transient panel: \(state)")
        XCTAssertEqual(state["module"] as? String, "event-editor", "transient panels absorb Escape before the editor closes")
        XCTAssertEqual(state["title"] as? String, "Unsaved draft", "cancelling transient panels keeps the draft")

        let card = try await board.editorState("""
            document.getElementById('btnToggleTagCreate').click();
            document.getElementById('scheduleCalendar').click();
            await window.__layout.waitUntil(() => !document.querySelector('[data-schedule-card="due"]').inert);
            document.querySelector('[data-schedule-card="due"]').click();
            """)
        XCTAssertEqual(card["scheduleCard"] as? Bool, true)
        XCTAssertEqual(card["tagBar"] as? Bool, true)
        try await board.pressEscape()
        state = try await board.editorState()
        XCTAssertEqual(state["scheduleCard"] as? Bool, false, "Escape closes the schedule card first: \(state)")
        XCTAssertEqual(state["tagBar"] as? Bool, true, "Escape leaves the Tag bar open: \(state)")
        try await board.pressEscape()
        state = try await board.editorState()
        XCTAssertEqual(state["tagBar"] as? Bool, false)
        XCTAssertEqual(state["module"] as? String, "event-editor")
        XCTAssertEqual(state["title"] as? String, "Unsaved draft")

        try await board.pressEscape()
        state = try await board.editorState()
        XCTAssertEqual(state["module"] as? String, "overview", "Escape without a transient panel closes Event Editor")
        try await board.open("editor")
        state = try await board.editorState()
        XCTAssertEqual(state["title"] as? String, "", "closing with Escape discards the unsaved draft")
        XCTAssertEqual(board.board.frame, frame)
    }

    func testEscapeStillClosesTheTagBarAfterTheEditorRerendersInPlace() async throws {
        let board = try await LayoutBoard.loaded(size: BoardSizePreset.default.size)
        defer { board.close() }
        try await board.open("editor")
        let frame = board.board.frame
        let opened = try await board.editorState("""
            const title = document.getElementById('edTitle');
            title.value = 'Unsaved draft';
            title.dispatchEvent(new Event('input', { bubbles: true }));
            document.getElementById('btnToggleTagCreate').click();
            """)
        XCTAssertEqual(opened["tagBar"] as? Bool, true)
        let rerendered = try await board.editorState("""
            const before = document.getElementById('edTitle');
            document.getElementById('btnToggleOverdueDemo').click();
            await window.__layout.waitUntil(() => !before.isConnected);
            """)
        XCTAssertEqual(rerendered["tagBar"] as? Bool, true, "an in-place rerender keeps the Tag bar open: \(rerendered)")
        XCTAssertEqual(rerendered["title"] as? String, "Unsaved draft")
        try await board.pressEscape()
        let after = try await board.editorState()
        XCTAssertEqual(after["tagBar"] as? Bool, false, "Escape must still close the Tag bar first after a rerender: \(after)")
        XCTAssertEqual(after["module"] as? String, "event-editor", "Escape after a rerender must not close Event Editor: \(after)")
        XCTAssertEqual(after["title"] as? String, "Unsaved draft")
        XCTAssertEqual(board.board.frame, frame)
    }

    func testKeyboardFocusStaysVisibleOnTheSelectedTag() async throws {
        let board = try await LayoutBoard.loaded(size: BoardSizePreset.default.size)
        defer { board.close() }
        try await board.open("editor")
        let focus = try await board.evaluate("""
            const pill = document.querySelector('#edTagZone .tag-icon-pill.selected');
            const selection = getComputedStyle(pill).outlineColor;
            pill.focus({ focusVisible: true });
            const style = getComputedStyle(pill);
            return { focused: document.activeElement === pill, focusVisible: pill.matches(':focus-visible'), selection, outline: style.outlineColor, shadow: style.boxShadow };
            """) as? [String: Any] ?? [:]
        XCTAssertEqual(focus["focused"] as? Bool, true, "the selected Tag must be focusable: \(focus)")
        guard focus["focusVisible"] as? Bool == true else { return XCTFail("keyboard focus must match :focus-visible on the Tag: \(focus)") }
        XCTAssertEqual(focus["outline"] as? String, focus["selection"] as? String, "focus must not replace the Tag's selection ring: \(focus)")
        XCTAssertNotEqual(focus["shadow"] as? String, "none", "a focused selected Tag needs a focus ring of its own: \(focus)")
    }

    func testEscapeClosesSecondaryViewsLikeTheirTopBarTrigger() async throws {
        let board = try await LayoutBoard.loaded(size: BoardSizePreset.default.size)
        defer { board.close() }
        let frame = board.board.frame
        try await board.assertView("overview", afterEscape: true, "Escape leaves a main view untouched")

        try await board.open("overdue")
        try await board.open("editor")
        try await board.assertView("overdue", afterEscape: true, "Escape returns to Overdue Board when overdue events remain")
        try await board.assertView("overview", afterEscape: true, "Escape closes Overdue Board")

        try await board.open("plans")
        try await board.open("settings")
        try await board.assertView("plans", afterEscape: true, "Escape returns to the perspective selected in the Dock")
        try await board.assertView("plans", afterEscape: true, "Escape leaves Plans untouched")

        try await board.open("editor")
        _ = try await board.evaluate("""
            const title = document.getElementById('edTitle');
            title.value = '中文标题';
            title.dispatchEvent(new Event('input', { bubbles: true }));
            title.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, isComposing: true }));
            """)
        try await board.assertView("editor", afterEscape: false, "Escape while an input method is composing must not close the editor")
        let draft = try await board.evaluate("return document.getElementById('edTitle').value;") as? String
        XCTAssertEqual(draft, "中文标题", "Escape during composition keeps the draft")
        XCTAssertEqual(board.board.frame, frame)
    }

    func testEventEditorStacksTitleNoteAndTagsWithoutShellsAtMinimumSize() async throws {
        let board = try await LayoutBoard.loaded(size: BoardSizePreset.default.size)
        defer { board.close() }
        try await board.open("editor")
        let layout = try await board.editorLayout()
        XCTAssertEqual(layout["shells"] as? [String], [], "Event Editor keeps a wrapper shell: \(layout["shells"] ?? "")")
        XCTAssertEqual(layout["scrolls"] as? Bool, false, "the default editor state must fit without internal scrolling")
        for (key, expected) in [("title", [16.0, 332, 32]), ("note", [16.0, 332, 97]), ("tagZone", [16.0, 332, 44])] {
            let box = layout[key] as? [Double] ?? []
            XCTAssertEqual(box.count, 3, "\(key) box: \(box)")
            for (actual, wanted) in zip(box, expected) {
                XCTAssertEqual(actual, wanted, accuracy: 0.5, "\(key) must match the accepted layout A box \(expected): \(box)")
            }
        }
        XCTAssertEqual(layout["aboveFooter"] as? Bool, true, "title, note and Tag Picker must stay visible above the Alert Switch")
        XCTAssertEqual(layout["noteKeepsControlBackground"] as? Bool, true, "the note keeps its control background")

        let preview = try await board.evaluate("""
            const note = document.getElementById('edNote');
            const before = note.getBoundingClientRect().height;
            note.value = '**重点** 备注';
            note.dispatchEvent(new Event('input', { bubbles: true }));
            note.dispatchEvent(new Event('blur'));
            const shown = document.getElementById('edNotePreview');
            return { before, after: shown.getBoundingClientRect().height, rendered: shown.querySelector('strong')?.textContent, hidden: shown.hidden, textareaHidden: note.hidden };
            """) as? [String: Any]
        XCTAssertEqual(preview?["rendered"] as? String, "重点", "the rendered note replaces the source after blur")
        XCTAssertEqual(preview?["hidden"] as? Bool, false)
        XCTAssertEqual(preview?["textareaHidden"] as? Bool, true)
        XCTAssertEqual(number(preview?["before"]), number(preview?["after"]), accuracy: 0.5, "rendered note keeps the same box as the source")
    }

    func testEventEditorScrollsInsideWhenItsTagsOverflowTheMinimumSize() async throws {
        let board = try await LayoutBoard.loaded(size: BoardSizePreset.default.size, extraTags: 12)
        defer { board.close() }
        let frame = board.board.frame
        try await board.open("editor")
        let scroll = try await board.evaluate("""
            const form = document.getElementById('eventForm');
            const box = el => { const r = el.getBoundingClientRect(); return [r.top, r.bottom, r.left, r.right]; };
            const overflowing = form.scrollHeight > form.clientHeight + 1;
            form.scrollTop = form.scrollHeight;
            const port = box(form), foot = box(document.querySelector('.editor-foot')), viewport = box(document.getElementById('windowViewport'));
            const within = (inner, outer) => inner[0] >= outer[0] - 0.5 && inner[1] <= outer[1] + 0.5 && inner[2] >= outer[2] - 0.5 && inner[3] <= outer[3] + 0.5;
            const tags = [...document.querySelectorAll('#edTagZone .tag-icon-pill')];
            return { overflowing, style: getComputedStyle(form).overflowY, scrollTop: form.scrollTop, tags: tags.length,
                tagsWithin: tags.every(tag => within(box(tag), port)), addWithin: within(box(document.getElementById('btnToggleTagCreate')), port),
                footClearOfForm: foot[0] >= port[1] - 0.5, footWithinViewport: within(foot, viewport) };
            """) as? [String: Any] ?? [:]
        XCTAssertEqual(scroll["overflowing"] as? Bool, true, "thirteen Tags must overflow the minimum editor: \(scroll)")
        XCTAssertEqual(scroll["tags"] as? Int, 13, "the default Tag plus the twelve seeded Tags")
        XCTAssertEqual(scroll["style"] as? String, "auto")
        XCTAssertGreaterThan(number(scroll["scrollTop"]), 0, "the editor must scroll inside instead of growing the board: \(scroll)")
        XCTAssertEqual(scroll["tagsWithin"] as? Bool, true, "every Tag scrolls fully into view: \(scroll)")
        XCTAssertEqual(scroll["addWithin"] as? Bool, true, "the Tag add button stays reachable: \(scroll)")
        XCTAssertEqual(scroll["footClearOfForm"] as? Bool, true, "the form must not run under the Alert Switch: \(scroll)")
        XCTAssertEqual(scroll["footWithinViewport"] as? Bool, true, "the Alert Switch stays visible: \(scroll)")
        try assertNoHorizontalOverflow(try await board.overflow(), "editor with overflowing Tags")
        XCTAssertEqual(board.board.frame, frame, "overflowing Tags resized the board")
    }

    func testScheduleCardStaysAboveTheFooterAndInsideTheWidthAtEverySizePreset() async throws {
        for preset in BoardSizePreset.allCases {
            let board = try await LayoutBoard.loaded(size: preset.size)
            defer { board.close() }
            try await board.open("editor")
            let card = try await board.evaluate("""
                document.getElementById('scheduleCalendar').click();
                await window.__layout.waitUntil(() => !document.querySelector('[data-schedule-card="due"]').inert);
                document.querySelector('[data-schedule-card="due"]').click();
                await window.__layout.pause(500);
                const card = document.getElementById('scheduleCard');
                const box = el => { const r = el.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; };
                const time = card.querySelector('.time-panel').getBoundingClientRect();
                const calendar = card.querySelector('.cal-panel').getBoundingClientRect();
                return { card: box(card), viewport: box(document.getElementById('windowViewport')), footerTop: document.querySelector('.editor-foot').getBoundingClientRect().top,
                    hidden: card.hidden, sideBySide: time.left > calendar.right && Math.abs(time.top - calendar.top) < 1, overflowX: card.scrollWidth - card.clientWidth };
                """) as? [String: Any] ?? [:]
            let name = String(describing: preset)
            let box = card["card"] as? [Double] ?? []
            let viewport = card["viewport"] as? [Double] ?? []
            XCTAssertEqual(card["hidden"] as? Bool, false, name)
            XCTAssertEqual(box.count + viewport.count, 8, name)
            if box.count == 4, viewport.count == 4 {
                XCTAssertGreaterThanOrEqual(box[1] + 0.5, viewport[1], "\(name): schedule card rises above the content area \(box)")
                XCTAssertLessThanOrEqual(box[3], number(card["footerTop"]) + 0.5, "\(name): schedule card covers the Alert Switch \(box)")
                XCTAssertGreaterThanOrEqual(box[0] + 0.5, viewport[0], "\(name): schedule card starts left of the content area \(box)")
                XCTAssertLessThanOrEqual(box[2], viewport[2] + 0.5, "\(name): schedule card ends right of the content area \(box)")
                if preset == .default {
                    XCTAssertEqual(box[1], viewport[1], accuracy: 1, "\(name): the tallest schedule card aligns with the content area top \(box)")
                }
            }
            XCTAssertEqual(card["sideBySide"] as? Bool, true, "\(name): calendar and time picker sit side by side")
            XCTAssertLessThanOrEqual(number(card["overflowX"]), 0, "\(name): schedule card overflows horizontally")
        }
    }

    func testAppSettingsStacksRowsWithoutShellsOrHeading() async throws {
        let board = try await LayoutBoard.loaded(size: BoardSizePreset.default.size)
        defer { board.close() }
        try await board.open("settings")
        let settings = try await board.evaluate("""
            const view = document.querySelector('[data-module="app-settings"]');
            const stack = view.querySelector('.settings-stack');
            const alpha = el => { const c = getComputedStyle(el).backgroundColor.match(/[0-9.]+/g)?.map(Number) ?? []; return c.length < 4 || c[3] > 0; };
            const panels = [...view.querySelectorAll('.settings-panel')];
            const rows = [...view.querySelectorAll('.setting-kv')];
            const before = { heading: view.querySelector('.subview-title')?.textContent ?? null,
                painted: [view, ...panels].filter(alpha).length,
                padded: [view, ...panels].filter(el => parseFloat(getComputedStyle(el).paddingLeft) > 0).length,
                groups: [...view.querySelectorAll('.settings-sec-title')].map(el => el.textContent),
                rowMinHeight: Math.min(...rows.map(el => el.getBoundingClientRect().height)),
                segmentsPainted: [...view.querySelectorAll('.seg-pills')].every(alpha),
                scrolls: stack.scrollHeight > stack.clientHeight };
            stack.scrollTop = stack.scrollHeight;
            const last = rows.at(-1).getBoundingClientRect(), frame = stack.getBoundingClientRect();
            const theme = view.querySelector('[data-pref="theme"][data-value="light"]');
            theme.click();
            await window.__layout.waitUntil(() => theme.getAttribute('aria-pressed') === 'true');
            return { ...before, lastRowVisible: last.top >= frame.top - 0.5 && last.bottom <= frame.bottom + 0.5,
                lastRowLabel: rows.at(-1).querySelector('span').textContent, lightPressed: theme.getAttribute('aria-pressed') };
            """) as? [String: Any] ?? [:]
        XCTAssertEqual(settings["heading"] as? String, nil, "App Settings repeats its heading")
        XCTAssertEqual(number(settings["painted"]), 0, "App Settings keeps a wrapper shell")
        XCTAssertEqual(number(settings["padded"]), 0, "App Settings keeps wrapper padding")
        XCTAssertEqual(settings["groups"] as? [String], ["窗口", "系统与数据"], "short group headings stay")
        XCTAssertGreaterThanOrEqual(number(settings["rowMinHeight"]), 31.5, "setting rows stay easy to hit")
        XCTAssertEqual(settings["segmentsPainted"] as? Bool, true, "segmented controls keep their control background")
        XCTAssertEqual(settings["scrolls"] as? Bool, true, "overflowing settings scroll inside the view")
        XCTAssertEqual(settings["lastRowLabel"] as? String, "退出应用")
        XCTAssertEqual(settings["lastRowVisible"] as? Bool, true, "the last setting row can be scrolled fully into view")
        XCTAssertEqual(settings["lightPressed"] as? String, "true", "setting rows stay operable")

        let wide = try await LayoutBoard.loaded(size: BoardSizePreset.extraLarge.size)
        defer { wide.close() }
        try await wide.open("settings")
        let columns = try await wide.evaluate("""
            const panels = [...document.querySelectorAll('[data-module="app-settings"] .settings-panel')].map(el => el.getBoundingClientRect());
            return panels.length === 2 && panels[1].left >= panels[0].right - 0.5;
            """) as? Bool
        XCTAssertEqual(columns, true, "wide size presets show the two setting groups side by side")
    }

    func testSixViewsStayInsideTheFrameAtEverySizePreset() async throws {
        for preset in BoardSizePreset.allCases {
            let board = try await LayoutBoard.loaded(size: preset.size)
            defer { board.close() }
            let frame = board.board.frame
            XCTAssertEqual(frame.size, preset.size)
            for view in Self.views {
                try await board.open(view)
                let name = "\(preset) \(view)"
                try assertNoHorizontalOverflow(try await board.overflow(), name)
                if ["overview", "plans", "overdue", "archive"].contains(view) {
                    _ = try await board.evaluate("return await window.__layout.focusFirstCard();")
                    try assertNoHorizontalOverflow(try await board.overflow(), "\(name) with an expanded Focus Card")
                }
                XCTAssertEqual(board.board.frame, frame, "\(name) moved or resized the board")
            }
        }
    }

    private func assertNoHorizontalOverflow(_ report: [String: Any], _ name: String) throws {
        XCTAssertEqual(report["controls"] as? [String], [], "\(name): controls reach outside the frame")
        XCTAssertEqual(report["clipped"] as? [String], [], "\(name): a scroll container clips content horizontally")
        for key in ["page", "board", "pane"] {
            XCTAssertEqual(number(report[key]), 0, "\(name): \(key) overflows horizontally by \(report[key] ?? "") pt")
        }
    }

    func testOverviewKeepsTwoColumnsAndPlansBreaksAtFiveHundredSeventy() async throws {
        let board = try await LayoutBoard.loaded(size: BoardSizePreset.default.size)
        defer { board.close() }
        try await board.open("overview")
        let columns = try await board.evaluate("""
            const box = el => { const r = el.getBoundingClientRect(); return [r.left, r.width, r.height]; };
            const rail = document.querySelector('.col-pane.compressed');
            return { rail: box(rail), detail: box(document.querySelector('.overview-detail')) };
            """) as? [String: Any] ?? [:]
        XCTAssertEqual(columns["rail"] as? [Double], [16.0, 48, 289], "icon rail: \(columns["rail"] ?? "")")
        XCTAssertEqual(columns["detail"] as? [Double], [76.0, 272, 289], "detail column: \(columns["detail"] ?? "")")

        // The 570 pt breakpoint is a container query on the board content box, which is the frame minus 32 pt of padding.
        for (width, sideBySide) in [(364.0, false), (602.0, false), (604.0, true), (752.0, true)] {
            board.resize(width: width, height: 382)
            try await board.open("plans")
            let sections = try await board.evaluate("""
                return [...window.__layout.shown().querySelectorAll('.record-section')].map(el => { const r = el.getBoundingClientRect(); return [r.left, r.right, r.top]; });
                """) as? [[Double]] ?? []
            XCTAssertEqual(sections.count, 2, "Plans at width \(width)")
            if sections.count == 2 {
                let first = sections[0], second = sections[1]
                let sameRow = abs(first[2] - second[2]) < 1
                let sameColumn = abs(first[0] - second[0]) < 1 && second[2] > first[2]
                XCTAssertEqual(sameRow && second[0] >= first[1] - 0.5, sideBySide, "Plans columns at width \(width): \(sections)")
                XCTAssertEqual(sameColumn, !sideBySide, "Plans columns at width \(width): \(sections)")
            }
            try assertNoHorizontalOverflow(try await board.overflow(), "Plans at width \(width)")
        }
    }

    func testIconRailFadesWholeTagsBeforeItsEdgesAndEndsOnAWholeTag() async throws {
        for preset in BoardSizePreset.allCases {
            let board = try await LayoutBoard.loaded(size: preset.size)
            defer { board.close() }
            try await board.open("overview")
            let name = "\(preset)"
            let sweep = try await board.railSweep()
            let end = sweep["bottom"] as? [String: Any] ?? [:]
            let samples = ((sweep["samples"] as? [[String: Any]] ?? []) + [end]).filter { ($0["tags"] as? [[Double]] ?? []).count == 10 }
            guard samples.count > 10 else {
                XCTFail("\(name): the icon rail does not list ten completed events over an overflow to scroll through: \(sweep)")
                continue
            }
            var fadedWholeAtTopEdge = false
            var fadedWholeAtBottomEdge = false
            var cutTag: [Double]?
            for sample in samples {
                let height = number(sample["height"])
                for tag in sample["tags"] as? [[Double]] ?? [] {
                    let (opacity, top, bottom) = (tag[0], tag[1], tag[2])
                    let whole = top >= -0.5 && bottom <= height + 0.5
                    if !whole, opacity > 0, cutTag == nil {
                        cutTag = [number(sample["scroll"]), opacity, top, bottom, height]
                    } else if whole && opacity > 0.02 && opacity < 0.98 {
                        if top < height / 2 { fadedWholeAtTopEdge = true } else { fadedWholeAtBottomEdge = true }
                    }
                }
            }
            XCTAssertNil(cutTag, "\(name): a Tag reaching a scroll edge is still visible as [scroll, opacity, top, bottom, height]: \(String(describing: cutTag))")
            XCTAssertTrue(fadedWholeAtTopEdge, "\(name): Tags must start fading while still whole, before the top edge")
            XCTAssertTrue(fadedWholeAtBottomEdge, "\(name): Tags must start fading while still whole, before the bottom edge")

            guard let last = (end["tags"] as? [[Double]])?.last, last.count == 3 else {
                XCTFail("\(name): the icon rail does not report its last Tag at the bottom: \(end)")
                continue
            }
            XCTAssertEqual(number(end["scroll"]), number(end["limit"]), accuracy: 0.5, "\(name): the icon rail cannot scroll to its end")
            XCTAssertEqual(last[0], 1, "\(name): the last Tag is not fully visible at the bottom")
            XCTAssertGreaterThanOrEqual(last[1], -0.5, "\(name): the last Tag is cut by the bottom edge")
            XCTAssertLessThanOrEqual(last[2], number(end["height"]) + 0.5, "\(name): the last Tag is cut by the bottom edge")
        }
    }

    private func number(_ value: Any?) -> Double { (value as? NSNumber)?.doubleValue ?? .nan }
}

@MainActor
private final class LayoutBoard {
    let board = DesktopBoard()
    private var engine: BoardEngine?
    private let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
    private let suite = "DesktopBoardLayoutTests.\(UUID().uuidString)"
    private let defaults: UserDefaults

    private var services: GboardSystemServices?

    private init(size: CGSize, hotkeyCapture: Bool, extraTags: Int) throws {
        defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        engine = try BoardEngine(databaseURL: directory.appendingPathComponent("gboard.sqlite"), defaults: defaults)
        try Self.seed(XCTUnwrap(engine), extraTags: extraTags)
        board.setFrame(CGRect(origin: board.frame.origin, size: size), display: false)
        if hotkeyCapture {
            let services = GboardSystemServices(panel: board, dataDirectory: directory, preferences: BoardPreferences(defaults: defaults), notifications: LayoutNotifications(), launch: LayoutLaunch())
            services.onEvent = { [board] event, payload in board.bridge.send(event: event, payload: payload) }
            self.services = services
        }
        board.bridge.bootstrapProvider = { ["state": try XCTUnwrap(self.engine).snapshot(), "appearance": "dark", "reduceMotion": true] }
        board.bridge.commandHandler = { command, payload in
            if try self.services?.handle(command: command, payload: payload) == nil { return try XCTUnwrap(self.engine).execute(command: command, payload: payload) }
            return [:]
        }
    }

    static func loaded(size: CGSize, hotkeyCapture: Bool = false, extraTags: Int = 0) async throws -> LayoutBoard {
        let instance = try LayoutBoard(size: size, hotkeyCapture: hotkeyCapture, extraTags: extraTags)
        instance.board.load()
        instance.board.showFront()
        _ = instance.board.makeFirstResponder(instance.board.webView)
        for _ in 0..<200 {
            let ready = (try? await instance.board.webView.evaluateJavaScript("Boolean(document.querySelector('.overview-detail [data-card-id=\"today11\"]'))")) as? Bool
            if ready == true { break }
            try await Task.sleep(nanoseconds: 50_000_000)
        }
        _ = try await instance.board.webView.callAsyncJavaScript(helpers, arguments: [:], in: nil, contentWorld: .page)
        return instance
    }

    func open(_ view: String) async throws {
        _ = try await evaluate("await window.__layout.open(view);", ["view": view])
    }

    func editorState(_ script: String = "") async throws -> [String: Any] {
        try await evaluate("\(script)\nreturn window.__layout.editorState();") as? [String: Any] ?? [:]
    }

    func resize(width: CGFloat, height: CGFloat) {
        board.setFrame(CGRect(origin: board.frame.origin, size: CGSize(width: width, height: height)), display: false)
    }

    func overflow() async throws -> [String: Any] {
        try await evaluate("return window.__layout.overflow();") as? [String: Any] ?? [:]
    }

    func railSweep() async throws -> [String: Any] {
        try await evaluate("""
            const scroll = document.querySelector('.col-pane.compressed .ex-list-scroll');
            const cards = [...scroll.querySelectorAll('.rail-card')];
            const circles = cards.map(card => card.querySelector('.tag-badge'));
            const opacities = () => cards.map(card => card.style.opacity).join();
            let last = opacities(), still = 0;
            for (let i = 0; i < 200 && still < 4; i++) {
                await window.__layout.pause(50);
                const now = opacities();
                still = now === last ? still + 1 : 0;
                last = now;
            }
            function measure() {
                const port = scroll.getBoundingClientRect();
                return { scroll: scroll.scrollTop, limit: scroll.scrollHeight - scroll.clientHeight, height: port.height,
                    tags: circles.map((circle, index) => { const r = circle.getBoundingClientRect(); return [Number(cards[index].style.opacity), r.top - port.top, r.bottom - port.top]; }) };
            }
            const samples = [];
            for (let top = 0; top < scroll.scrollHeight - scroll.clientHeight; top += 3) {
                scroll.scrollTop = top;
                await window.__layout.pause(40);
                samples.push(measure());
            }
            scroll.scrollTop = scroll.scrollHeight;
            await window.__layout.pause(40);
            return { samples, bottom: measure() };
            """) as? [String: Any] ?? [:]
    }

    func editorLayout() async throws -> [String: Any] {
        try await evaluate("""
            const box = el => { const r = el.getBoundingClientRect(); return [r.left, r.width, r.height]; };
            const alpha = el => { const c = getComputedStyle(el).backgroundColor.match(/[0-9.]+/g)?.map(Number) ?? []; return c.length < 4 || c[3] > 0; };
            const editor = document.querySelector('[data-module="event-editor"]');
            const block = editor.querySelector('.editor-block');
            const stack = document.getElementById('eventForm');
            const foot = editor.querySelector('.editor-foot');
            const shells = [[editor, 'editor'], [block, 'form'], [editor.querySelector('.tag-zone'), 'tag zone']]
                .filter(([el]) => alpha(el)).map(([, name]) => name);
            const boxes = [...stack.querySelectorAll('#edTitle, #edNote, #edTagZone')];
            return { shells, scrolls: stack.scrollHeight > stack.clientHeight + 1, title: box(document.getElementById('edTitle')),
                note: box(document.getElementById('edNote')), tagZone: box(document.getElementById('edTagZone')),
                aboveFooter: boxes.every(el => el.getBoundingClientRect().bottom <= foot.getBoundingClientRect().top + 0.5),
                noteKeepsControlBackground: alpha(document.getElementById('edNote')) };
            """) as? [String: Any] ?? [:]
    }

    func assertView(_ expected: String, afterEscape: Bool, _ message: String) async throws {
        if afterEscape { try await pressEscape() }
        let actual = try await evaluate("return window.__layout.viewName();") as? String
        XCTAssertEqual(actual, expected, message)
    }

    func settingsState() async throws -> [String: Any] {
        try await evaluate("""
            const recorder = document.getElementById('recordHotkey');
            return { module: window.__layout.shown()?.firstElementChild?.dataset.module,
                recording: recorder?.classList.contains('key-recording') ?? null, label: recorder?.textContent ?? null };
            """) as? [String: Any] ?? [:]
    }

    func pressEscape() async throws {
        for type in [NSEvent.EventType.keyDown, .keyUp] {
            let event = try XCTUnwrap(NSEvent.keyEvent(with: type, location: .zero, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: board.windowNumber, context: nil, characters: "\u{1b}", charactersIgnoringModifiers: "\u{1b}", isARepeat: false, keyCode: 53))
            NSApp.sendEvent(event)
        }
        try await Task.sleep(nanoseconds: 450_000_000)
    }

    func evaluate(_ script: String, _ arguments: [String: Any] = [:]) async throws -> Any? {
        try await board.webView.callAsyncJavaScript(script, arguments: arguments, in: nil, contentWorld: .page)
    }

    func objects(_ script: String) async throws -> [[String: Any]] {
        try await evaluate(script) as? [[String: Any]] ?? []
    }

    func close() {
        board.bridge.bootstrapProvider = nil
        board.bridge.commandHandler = nil
        services?.stop()
        board.close()
        engine = nil
        defaults.removePersistentDomain(forName: suite)
        try? FileManager.default.removeItem(at: directory)
    }

    private static func seed(_ engine: BoardEngine, extraTags: Int) throws {
        let formatter = DateFormatter()
        formatter.dateFormat = "yyyy-MM-dd"
        let day = { (offset: Int) in formatter.string(from: Calendar.current.date(byAdding: .day, value: offset, to: Date())!) }
        let palette = ["#7C5CFF", "#FF6B9A", "#3DDC97", "#FFB020"]
        for index in 0..<extraTags {
            _ = try engine.execute(command: "upsertTag", payload: ["tag": ["id": "extra\(index)", "color": palette[index % palette.count], "icon": "circle"]])
        }
        for index in 0..<10 {
            _ = try engine.execute(command: "saveEvent", payload: ["id": "done\(index)", "title": "Done \(index)", "dueAt": day(0)])
            _ = try engine.execute(command: "completeEvent", payload: ["id": "done\(index)"])
        }
        for index in 0..<12 { _ = try engine.execute(command: "saveEvent", payload: ["id": "today\(index)", "title": "Today \(index)", "dueAt": day(0)]) }
        for index in 0..<4 { _ = try engine.execute(command: "saveEvent", payload: ["id": "late\(index)", "title": "Late \(index)", "dueAt": day(-2)]) }
        for index in 0..<4 { _ = try engine.execute(command: "saveEvent", payload: ["id": "future\(index)", "title": "Future \(index)", "dueAt": day(4)]) }
        for index in 0..<3 { _ = try engine.execute(command: "saveRule", payload: ["id": "rule\(index)", "title": "Rule \(index)", "schedule": ["kind": "daily", "time": "08:00"]]) }
        for index in 0..<5 {
            _ = try engine.execute(command: "saveEvent", payload: ["id": "dropped\(index)", "title": "Dropped \(index)"])
            _ = try engine.execute(command: "archiveRecord", payload: ["id": "dropped\(index)", "kind": "event"])
        }
    }

    private static let helpers = #"""
        window.__layout = (() => {
            const MODULES = { overview: 'overview', plans: 'plans', overdue: 'overdue-board', archive: 'archive-box', editor: 'event-editor', settings: 'app-settings' };
            const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
            const shown = () => document.querySelector('.view-pane:not([inert])');
            const visible = el => el.getClientRects().length > 0 && !el.closest('[hidden], [inert]') && getComputedStyle(el).visibility !== 'hidden';
            const isScroller = el => ['auto', 'scroll'].includes(getComputedStyle(el).overflowY) || ['auto', 'scroll'].includes(getComputedStyle(el).overflowX);
            const describe = el => el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + [...el.classList].slice(0, 2).map(name => '.' + name).join('');
            async function waitUntil(check) {
                for (let i = 0; i < 200 && !check(); i++) await pause(25);
                if (!check()) throw new Error(`Timed out: ${check}`);
            }
            function overflow() {
                const pane = shown();
                const frame = document.getElementById('windowViewport').getBoundingClientRect();
                const inside = el => { const r = el.getBoundingClientRect(); return r.left >= frame.left - 0.5 && r.right <= frame.right + 0.5; };
                const controls = [...pane.querySelectorAll('button, input, textarea, [role="button"], [role="tab"], a[href]')]
                    .filter(visible).filter(el => !inside(el))
                    .map(el => describe(el) + ' ' + Math.round(el.getBoundingClientRect().left) + '..' + Math.round(el.getBoundingClientRect().right));
                const clipped = [...document.querySelectorAll('*')].filter(visible).filter(isScroller)
                    .filter(el => el.scrollWidth > el.clientWidth + 1).map(describe);
                const page = document.scrollingElement;
                return { controls, clipped, page: page.scrollWidth - page.clientWidth,
                    board: document.getElementById('boardWindow').scrollWidth - document.getElementById('boardWindow').clientWidth,
                    pane: pane.scrollWidth - pane.clientWidth };
            }
            async function focusFirstCard() {
                const card = [...shown().querySelectorAll('.ex-card:not(.rail-card)')].find(visible);
                card.querySelector('.ex-head').click();
                await waitUntil(() => card.classList.contains('expanded'));
                await pause(450);
                return card.dataset.cardId;
            }
            function editorState() {
                return { module: shown()?.firstElementChild?.dataset.module, title: document.getElementById('edTitle')?.value ?? null,
                    scheduleCard: document.getElementById('scheduleCard')?.hidden === false,
                    tagBar: document.getElementById('tagCreatorCollapse')?.classList.contains('open') ?? false,
                    colorPopover: document.getElementById('popColors')?.classList.contains('open') ?? false };
            }
            async function settle(module) {
                for (let i = 0; i < 200; i++) {
                    const pane = shown();
                    if (document.querySelectorAll('.view-pane').length === 1 && pane?.firstElementChild?.dataset.module === module) return;
                    await pause(25);
                }
                throw new Error(`${module} did not settle; shown: ${shown()?.firstElementChild?.dataset.module}`);
            }
            async function open(name) {
                const dock = document.getElementById('viewDock');
                const label = { overview: '今日', plans: '计划', archive: '归档' }[name];
                const secondary = document.getElementById('btnToolNew').classList.contains('active-tool')
                    || document.getElementById('btnToolSettings').classList.contains('active-tool')
                    || document.getElementById('btnOverdueToggle').classList.contains('active');
                if (label) {
                    if (secondary) { dock.querySelector('[aria-selected="true"]').click(); await pause(80); }
                    if (!dock.classList.contains('expanded')) { dock.querySelector('[aria-selected="true"]').click(); await pause(80); }
                    dock.querySelector(`[aria-label="${label}"]`).click();
                } else if (name === 'overdue') document.getElementById('btnOverdueToggle').click();
                else if (name === 'editor') document.getElementById('btnToolNew').click();
                else document.getElementById('btnToolSettings').click();
                await settle(MODULES[name]);
            }
            const viewName = () => Object.keys(MODULES).find(name => MODULES[name] === shown()?.firstElementChild?.dataset.module);
            return { pause, waitUntil, shown, visible, isScroller, describe, open, overflow, focusFirstCard, editorState, viewName };
        })();
        """#
}

private final class LayoutNotifications: BoardNotificationServicing {
    var onAction: (@Sendable (String, String) -> Void)?
    var onError: (@Sendable (Error) -> Void)?
    func replacePending(_ notifications: [EventNotification]) {}
    func refreshPermission(requestIfNeeded: Bool, completion: @escaping @Sendable (String) -> Void) { completion("notDetermined") }
}

private final class LayoutLaunch: BoardLaunchServicing {
    let isEnabled = false
    func setEnabled(_ enabled: Bool) throws {}
}
