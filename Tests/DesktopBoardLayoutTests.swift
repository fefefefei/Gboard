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
        let board = try await DesktopBoardHarness.loaded(size: BoardSizePreset.default.size)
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
                    // WKWebView 丢弃合成滚轮事件，scrollTop 才能检验滚动边界。
                    el.scrollTop = start + 24;
                    const moved = el.scrollTop - start;
                    el.scrollTop = start;
                    results.push({ name: describe(el), moved, expected: Math.min(24, el.scrollHeight - el.clientHeight - start) });
                }
                return results;
                """#)
            if view != "editor" { XCTAssertFalse(scrolling.isEmpty, "\(view) should hold overflowing content that scrolls internally") }
            for scroller in scrolling {
                let name = scroller["name"] as? String ?? "?"
                XCTAssertGreaterThanOrEqual(number(scroller["moved"]), number(scroller["expected"]) - 1, "\(view): \(name) no longer scrolls vertically inside the view")
            }
        }
    }

    func testEscapeCancelsHotkeyRecordingBeforeLeavingAppSettings() async throws {
        let board = try await DesktopBoardHarness.loaded(size: BoardSizePreset.default.size)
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

    func testEscapeClosesScheduleCardBeforeDiscardingTheDraft() async throws {
        let board = try await DesktopBoardHarness.loaded(size: BoardSizePreset.default.size)
        defer { board.close() }
        try await board.open("editor")
        let frame = board.board.frame
        let opened = try await board.editorState("""
            const title = document.getElementById('edTitle');
            title.value = 'Unsaved draft';
            title.dispatchEvent(new Event('input', { bubbles: true }));
            document.getElementById('scheduleCalendar').click();
            await window.__layout.waitUntil(() => !document.querySelector('[data-schedule-card="due"]').inert);
            document.querySelector('[data-schedule-card="due"]').click();
            """)
        XCTAssertEqual(opened["scheduleCard"] as? Bool, true)
        try await board.pressEscape()
        let after = try await board.editorState()
        XCTAssertEqual(after["scheduleCard"] as? Bool, false)
        XCTAssertEqual(after["module"] as? String, "event-editor")
        XCTAssertEqual(after["title"] as? String, "Unsaved draft")
        try await board.pressEscape()
        try await board.open("editor")
        let reopened = try await board.editorState()
        XCTAssertEqual(reopened["title"] as? String, "")
        XCTAssertEqual(board.board.frame, frame)
    }

    func testKeyboardFocusStaysVisibleOnTheSelectedTag() async throws {
        let board = try await DesktopBoardHarness.loaded(size: BoardSizePreset.default.size)
        defer { board.close() }
        try await board.open("editor")
        let host = try await board.evaluate("""
            const pill = document.querySelector('#edTagZone .tag-icon-pill.selected');
            // WebKit 默认 Tab 只访问带显式 tabindex 的元素和文本框
            pill.tabIndex = 0;
            const el = document.activeElement;
            return { hasFocus: document.hasFocus(), selection: getComputedStyle(pill).outlineColor,
                active: el ? el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') : null };
            """) as? [String: Any] ?? [:]
        XCTAssertEqual(host["hasFocus"] as? Bool, true, "the test host window must hold keyboard focus for real key events; a failure here is not a style regression")
        let probe = """
            const pill = document.querySelector('#edTagZone .tag-icon-pill.selected');
            const style = getComputedStyle(pill);
            const active = document.activeElement;
            return { focused: active === pill, focusVisible: pill.matches(':focus-visible'),
                outline: style.outlineColor, shadow: style.boxShadow,
                active: active ? active.tagName.toLowerCase() + (active.id ? '#' + active.id : '') : null };
            """
        var focus: [String: Any] = [:]
        var reached = false
        var previous = host["active"] as? String
        for _ in 0..<40 where !reached {
            try await board.pressTab()
            for _ in 0..<20 {
                focus = try await board.evaluate(probe) as? [String: Any] ?? [:]
                if focus["focused"] as? Bool == true || focus["active"] as? String != previous { break }
                try await Task.sleep(nanoseconds: 10_000_000)
            }
            previous = focus["active"] as? String
            reached = focus["focused"] as? Bool == true
        }
        guard reached else { return XCTFail("Tab never focused the selected Tag; the active element stayed at \(focus["active"] ?? "nil")") }
        guard focus["focusVisible"] as? Bool == true else { return XCTFail("keyboard focus must match :focus-visible on the Tag: \(focus)") }
        XCTAssertEqual(focus["outline"] as? String, host["selection"] as? String, "focus must not replace the Tag's selection ring: \(focus)")
        XCTAssertNotEqual(focus["shadow"] as? String, "none", "a focused selected Tag needs a focus ring of its own: \(focus)")
    }

    func testEscapeClosesSecondaryViewsLikeTheirTopBarTrigger() async throws {
        let board = try await DesktopBoardHarness.loaded(size: BoardSizePreset.default.size)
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
        let board = try await DesktopBoardHarness.loaded(size: BoardSizePreset.default.size)
        defer { board.close() }
        try await board.open("editor")
        let layout = try await board.editorLayout()
        XCTAssertEqual(layout["shells"] as? [String], ["editor"], "the Event Editor container paints the vessel while the form and Tag Picker stay shell-free: \(layout["shells"] ?? "")")
        XCTAssertEqual(layout["scrolls"] as? Bool, false, "the default editor state must fit without internal scrolling")
        for (key, expected) in [("title", [26.0, 261, 40]), ("note", [26.0, 261, 103]), ("tagZone", [295.0, 42, 151])] {
            let box = layout[key] as? [Double] ?? []
            XCTAssertEqual(box.count, 3, "\(key) box: \(box)")
            // 视角弹簧残留约 0.005 pt 的缩放，几何使用 0.5 pt 容差。
            for (actual, wanted) in zip(box, expected) {
                XCTAssertEqual(actual, wanted, accuracy: 0.5, "\(key) must match the accepted layout A box \(expected): \(box)")
            }
        }
        XCTAssertEqual(layout["aboveFooter"] as? Bool, true, "title, note and Tag Picker must stay visible above the Alert Switch")
        XCTAssertEqual(layout["noteKeepsControlBackground"] as? Bool, true, "the note keeps its control background")

        let titleStyle = try await board.evaluate("""
            const title = document.getElementById('edTitle');
            const note = document.querySelector('.field-textarea');
            const a = getComputedStyle(title), b = getComputedStyle(note);
            const result = { background: a.backgroundColor, radius: a.borderRadius, padding: a.padding,
                noteBackground: b.backgroundColor, noteRadius: b.borderRadius, notePadding: b.padding,
                transition: a.transitionProperty + ' ' + a.transitionDuration, noteTransition: b.transitionProperty + ' ' + b.transitionDuration };
            // 遮挡窗口下 WKWebView 不推进过渡，断言级联时先摘掉过渡。
            title.style.transition = 'none';
            title.focus();
            result.focused = getComputedStyle(title).backgroundColor;
            title.blur();
            result.blurred = getComputedStyle(title).backgroundColor;
            title.style.removeProperty('transition');
            return result;
            """) as? [String: Any] ?? [:]
        XCTAssertEqual(titleStyle["background"] as? String, titleStyle["noteBackground"] as? String, "the title paints the same card block as the note: \(titleStyle)")
        XCTAssertEqual(titleStyle["radius"] as? String, titleStyle["noteRadius"] as? String, "the title uses the note's rounded block radius: \(titleStyle)")
        XCTAssertEqual(titleStyle["padding"] as? String, titleStyle["notePadding"] as? String, "the title uses the note's padding: \(titleStyle)")
        XCTAssertEqual(titleStyle["transition"] as? String, titleStyle["noteTransition"] as? String, "the title background eases both ways like the note: \(titleStyle)")
        XCTAssertEqual(titleStyle["transition"] as? String, "background 0.15s", "the title background eases both ways like the note: \(titleStyle)")
        XCTAssertEqual(titleStyle["focused"] as? String, "rgba(255, 255, 255, 0.15)", "focusing the title lifts its block to --surface: \(titleStyle)")
        XCTAssertEqual(titleStyle["blurred"] as? String, titleStyle["background"] as? String, "blurring the title restores its card background: \(titleStyle)")

        let ring = try await board.evaluate("""
            const zone = document.getElementById('edTagZone');
            const pill = zone.querySelector('.tag-icon-pill.selected');
            const r = pill.getBoundingClientRect();
            const s = getComputedStyle(pill);
            const scale = new DOMMatrixReadOnly(s.transform).a;
            const ringRadius = r.width / 2 + (parseFloat(s.outlineWidth) + parseFloat(s.outlineOffset)) * scale;
            const z = zone.getBoundingClientRect();
            return { scale, ringRadius, within: r.x + r.width / 2 - ringRadius >= z.left - 0.5 && r.x + r.width / 2 + ringRadius <= z.right + 0.5
                && r.y + r.height / 2 - ringRadius >= z.top - 0.5 && r.y + r.height / 2 + ringRadius <= z.bottom + 0.5 };
            """) as? [String: Any] ?? [:]
        XCTAssertEqual(number(ring["scale"]), 0.9, accuracy: 0.01, "the selected orb keeps the enlarged scale: \(ring)")
        XCTAssertEqual(ring["within"] as? Bool, true, "the selection ring stays inside the rail: \(ring)")

        // Swift 普通字符串中的 JavaScript 不能使用反斜杠正则转义。
        let preview = try await board.evaluate("""
            const note = document.getElementById('edNote');
            const before = note.getBoundingClientRect().height;
            note.value = '**重点** 备注';
            note.dispatchEvent(new Event('input', { bubbles: true }));
            note.dispatchEvent(new Event('blur'));
            const shown = document.getElementById('edNotePreview');
            return { before, after: shown.getBoundingClientRect().height, rendered: shown.querySelector('strong')?.textContent, hidden: shown.hidden, textareaHidden: note.hidden };
            """) as? [String: Any]
        // XCTest 自动闭包不支持 await，先绑定异步探针结果。
        XCTAssertEqual(preview?["rendered"] as? String, "重点", "the rendered note replaces the source after blur")
        XCTAssertEqual(preview?["hidden"] as? Bool, false)
        XCTAssertEqual(preview?["textareaHidden"] as? Bool, true)
        XCTAssertEqual(number(preview?["before"]), number(preview?["after"]), accuracy: 0.5, "rendered note keeps the same box as the source")
    }

    func testEditorTagRailScrollsVerticallyWhenItsTagsOverflowTheMinimumSize() async throws {
        let board = try await DesktopBoardHarness.loaded(size: BoardSizePreset.default.size, extraTags: 12)
        defer { board.close() }
        let frame = board.board.frame
        try await board.open("editor")
        let scroll = try await board.evaluate("""
            const zone = document.getElementById('edTagZone');
            const form = document.getElementById('eventForm');
            const cx = el => { const r = el.getBoundingClientRect(); return r.x + r.width / 2; };
            const saveX = cx(document.getElementById('btnEditorSave'));
            const pills = [...zone.querySelectorAll('.tag-icon-pill')];
            const selected = zone.querySelector('.tag-icon-pill.selected');
            const s = getComputedStyle(selected);
            const scale = new DOMMatrixReadOnly(s.transform).a;
            const ringRadius = selected.getBoundingClientRect().width / 2 + (parseFloat(s.outlineWidth) + parseFloat(s.outlineOffset)) * scale;
            const neighbor = pills[1].getBoundingClientRect();
            const overlap = Math.abs(neighbor.y + neighbor.height / 2 - (selected.getBoundingClientRect().y + selected.getBoundingClientRect().height / 2))
                < ringRadius + neighbor.width / 2;
            const box = el => { const r = el.getBoundingClientRect(); return [r.top, r.bottom, r.left, r.right]; };
            const within = (inner, outer) => inner[0] >= outer[0] - 0.5 && inner[1] <= outer[1] + 0.5 && inner[2] >= outer[2] - 0.5 && inner[3] <= outer[3] + 0.5;
            const circular = zone.classList.contains('circular');
            const port = box(zone), foot = box(document.querySelector('.editor-foot')), viewport = box(document.getElementById('windowViewport'));
            const initialFirstTop = box(pills[0])[0];
            // 向上滚过头部时，位于末尾的新建按钮应无缝接回顶部可见区间
            zone.dispatchEvent(new WheelEvent('wheel', { deltaY: -40, bubbles: true, cancelable: true }));
            const add = document.getElementById('btnToggleTagCreate');
            const addAfterUp = box(add);
            zone.dispatchEvent(new WheelEvent('wheel', { deltaY: 40, bubbles: true, cancelable: true }));
            const firstAfterBack = box(pills[0]);
            return { circular, overflowY: getComputedStyle(zone).overflowY, overflowX: getComputedStyle(zone).overflowX,
                zoneScrollsX: zone.scrollWidth > zone.clientWidth + 1, formScrolls: form.scrollHeight > form.clientHeight + 1,
                tags: pills.length, neighborOverlap: overlap, ringScale: scale,
                addWithinAfterWrapUp: within(addAfterUp, port), firstRestoredTop: Math.abs(firstAfterBack[0] - initialFirstTop) < 0.5,
                addAligned: Math.abs(cx(add) - saveX) < 0.5,
                footClearOfForm: foot[0] >= box(form)[1] - 0.5, footWithinViewport: within(foot, viewport) };
            """) as? [String: Any] ?? [:]
        XCTAssertEqual(scroll["tags"] as? Int, 13, "the default Tag plus the twelve seeded Tags")
        XCTAssertEqual(scroll["circular"] as? Bool, true, "thirteen Tags must activate circular infinite scroll: \(scroll)")
        XCTAssertEqual(scroll["overflowY"] as? String, "hidden")
        XCTAssertEqual(scroll["overflowX"] as? String, "hidden")
        XCTAssertEqual(scroll["zoneScrollsX"] as? Bool, false, "the rail must scroll vertically only: \(scroll)")
        XCTAssertEqual(scroll["formScrolls"] as? Bool, false, "Tags overflow inside the rail instead of the form: \(scroll)")
        XCTAssertEqual(scroll["addWithinAfterWrapUp"] as? Bool, true, "scrolling up from top must wrap the '+' button seamlessly from the tail: \(scroll)")
        XCTAssertEqual(scroll["firstRestoredTop"] as? Bool, true, "scrolling back down restores the head item: \(scroll)")
        XCTAssertEqual(number(scroll["ringScale"]), 0.9, accuracy: 0.01, "the selected orb keeps the enlarged scale: \(scroll)")
        XCTAssertEqual(scroll["neighborOverlap"] as? Bool, false, "the selection ring must not overlap a neighbor: \(scroll)")
        XCTAssertEqual(scroll["addAligned"] as? Bool, true, "the Tag add button stays on the anchor axis: \(scroll)")
        XCTAssertEqual(scroll["footClearOfForm"] as? Bool, true, "the form must not run under the Alert Switch: \(scroll)")
        XCTAssertEqual(scroll["footWithinViewport"] as? Bool, true, "the Alert Switch stays visible: \(scroll)")
        try assertNoHorizontalOverflow(try await board.overflow(), "editor with overflowing Tags")
        XCTAssertEqual(board.board.frame, frame, "overflowing Tags resized the board")

        let fourItems = try await DesktopBoardHarness.loaded(size: BoardSizePreset.default.size, extraTags: 2, offscreen: true)
        defer { fourItems.close() }
        try await fourItems.open("editor")
        let boundary = try await fourItems.evaluate("""
            const zone = document.getElementById('edTagZone');
            const compactCircular = zone.classList.contains('circular');
            zone.dispatchEvent(new WheelEvent('wheel', { deltaY: -20, bubbles: true, cancelable: true }));
            const mirror = zone.querySelector('.tag-wrap-mirror');
            const duplicateIds = zone.querySelectorAll('#btnToggleTagCreate').length > 1 || zone.querySelectorAll('.tag-icon-pill').length !== 3;
            return { compactCircular, hasMirror: Boolean(mirror), mirrorInert: mirror?.inert === true, duplicateIds };
            """) as? [String: Any] ?? [:]
        XCTAssertEqual(boundary["compactCircular"] as? Bool, true, "four items (3 Tags + '+') must activate circular scroll at 360x360: \(boundary)")
        XCTAssertEqual(boundary["hasMirror"] as? Bool, true, "four-item straddle across top/bottom fades needs an inert wrap mirror: \(boundary)")
        XCTAssertEqual(boundary["mirrorInert"] as? Bool, true)
        XCTAssertEqual(boundary["duplicateIds"] as? Bool, false, "the mirror must never duplicate interactive buttons or IDs")

        fourItems.resize(width: 720, height: 540)
        let tallLinear = try await fourItems.evaluate("""
            await window.__layout.pause(200);
            const zone = document.getElementById('edTagZone');
            return { circular: zone.classList.contains('circular'), mirrors: zone.querySelectorAll('.tag-wrap-mirror').length };
            """) as? [String: Any] ?? [:]
        XCTAssertEqual(tallLinear["circular"] as? Bool, false, "when 4 items fit in a taller board without overflow, circular mode disables cleanly")
        XCTAssertEqual(tallLinear["mirrors"] as? Int, 0)
    }

    func testTagRailCentersOnTheSaveAndBellAnchorsInEveryBoardWidthAndRecordMode() async throws {
        for preset in [BoardSizePreset.default, .extraLarge] {
            for mode in ["once", "recurring"] {
                let board = try await DesktopBoardHarness.loaded(size: preset.size, offscreen: true)
                defer { board.close() }
                try await board.open("editor")
                let rail = try await board.evaluate("""
                    if ("\(mode)" === "recurring") { document.querySelector('.subview-head .editor-intent').click(); await window.__layout.pause(600); }
                    const cx = el => { const r = el.getBoundingClientRect(); return r.x + r.width / 2; };
                    const row = [...document.querySelectorAll('.editor-foot .schedule-row')].find(window.__layout.visible);
                    const bell = [...row.querySelectorAll('.bell-btn')].find(window.__layout.visible);
                    return { save: cx(document.getElementById('btnEditorSave')), bell: cx(bell),
                        pills: [...document.querySelectorAll('#edTagZone .tag-icon-pill')].map(cx),
                        noteRight: document.querySelector('.editor-note').getBoundingClientRect().right,
                        railLeft: document.getElementById('edTagZone').getBoundingClientRect().left };
                    """) as? [String: Any] ?? [:]
                let name = "\(preset) \(mode)"
                let save = number(rail["save"]), bell = number(rail["bell"])
                XCTAssertEqual(save, bell, accuracy: 0.5, "\(name): the save and bell anchors share the vertical axis: \(rail)")
                for pill in rail["pills"] as? [Double] ?? [] {
                    XCTAssertEqual(pill, save, accuracy: 0.5, "\(name): every Tag centers on the anchor axis: \(rail["pills"] ?? "")")
                }
                XCTAssertLessThanOrEqual(number(rail["noteRight"]), number(rail["railLeft"]) + 0.5, "\(name): the note stays left of the rail: \(rail)")
            }
        }
    }

    func testRecordViewTitlesKeepTheirDistanceFromTheCardEdges() async throws {
        let board = try await DesktopBoardHarness.loaded(size: BoardSizePreset.default.size, offscreen: true)
        defer { board.close() }
        for view in ["overview", "plans", "overdue", "archive"] {
            try await board.open(view)
            let head = try await board.evaluate("""
                await window.__layout.pause(400);
                const card = window.__layout.shown().querySelector('.subview-card');
                const title = card.querySelector('.subview-title');
                const first = [...card.querySelectorAll('.ex-card')].find(window.__layout.visible);
                const c = card.getBoundingClientRect(), t = title.getBoundingClientRect(), f = first.getBoundingClientRect();
                return { top: t.top - c.top, left: t.left - c.left, gap: f.top - t.bottom };
                """) as? [String: Any] ?? [:]
            XCTAssertGreaterThanOrEqual(number(head["top"]), 12, "\(view): the title must clear the card top: \(head)")
            XCTAssertGreaterThanOrEqual(number(head["left"]), 14, "\(view): the title must clear the card's left edge: \(head)")
            XCTAssertGreaterThanOrEqual(number(head["gap"]), 8, "\(view): the first card must clear the title: \(head)")
        }
        try await board.open("editor")
        let editorHead = try await board.evaluate("""
            await window.__layout.pause(400);
            return window.__layout.shown().querySelector('.subview-head').getBoundingClientRect().height;
            """) as? Double ?? 0
        XCTAssertEqual(editorHead, 42, accuracy: 0.5, "the Event Editor head keeps its 42 pt metrics for the Tag rail axis")
    }

    func testScheduleCardStaysAboveTheFooterAndInsideTheWidthAtEverySizePreset() async throws {
        for preset in BoardSizePreset.allCases {
            let board = try await DesktopBoardHarness.loaded(size: preset.size)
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
        let board = try await DesktopBoardHarness.loaded(size: BoardSizePreset.default.size)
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
        XCTAssertEqual(number(settings["painted"]), 1, "the App Settings container paints the vessel while the setting panels stay unpainted: \(settings["painted"] ?? "")")
        XCTAssertEqual(number(settings["padded"]), 1, "the App Settings container holds the standard padding: \(settings["padded"] ?? "")")
        XCTAssertEqual(settings["groups"] as? [String], ["窗口", "系统与数据"], "short group headings stay")
        XCTAssertGreaterThanOrEqual(number(settings["rowMinHeight"]), 31.5, "setting rows stay easy to hit")
        XCTAssertEqual(settings["segmentsPainted"] as? Bool, true, "segmented controls keep their control background")
        XCTAssertEqual(settings["scrolls"] as? Bool, true, "overflowing settings scroll inside the view")
        XCTAssertEqual(settings["lastRowLabel"] as? String, "退出应用")
        XCTAssertEqual(settings["lastRowVisible"] as? Bool, true, "the last setting row can be scrolled fully into view")
        XCTAssertEqual(settings["lightPressed"] as? String, "true", "setting rows stay operable")

        let wide = try await DesktopBoardHarness.loaded(size: BoardSizePreset.extraLarge.size)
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
            let board = try await DesktopBoardHarness.loaded(size: preset.size)
            defer { board.close() }
            let frame = board.board.frame
            XCTAssertEqual(frame.size, preset.size)
            for view in Self.views {
                try await board.open(view)
                let name = "\(preset) \(view)"
                try assertNoHorizontalOverflow(try await board.overflow(), name)
                if ["overview", "plans", "overdue", "archive"].contains(view) {
                    _ = try await board.evaluate("""
                        const card = [...window.__layout.shown().querySelectorAll('.ex-card:not(.rail-card)')].find(window.__layout.visible);
                        card.querySelector('.ex-head').click();
                        await window.__layout.waitUntil(() => card.classList.contains('expanded'));
                        await window.__layout.pause(450);
                        return card.dataset.cardId;
                        """)
                    try assertNoHorizontalOverflow(try await board.overflow(), "\(name) with an expanded Focus Card")
                }
                XCTAssertEqual(board.board.frame, frame, "\(name) moved or resized the board")
            }
        }
    }

    func testHoverScaledControlsStayInsideTheirClippingAncestorsAtDefaultSizePreset() async throws {
        let board = try await DesktopBoardHarness.loaded(size: BoardSizePreset.default.size)
        defer { board.close() }
        for view in Self.views {
            try await board.open(view)
            let controls = try await board.evaluate("""
                const { visible, describe } = window.__layout;
                const opaque = el => {
                    let fade = 1;
                    for (let node = el; node && node.nodeType === 1; node = node.parentElement) fade *= parseFloat(getComputedStyle(node).opacity);
                    return fade > 0.9;
                };
                const clipping = el => {
                    for (let node = el.parentElement; node; node = node.parentElement) {
                        const style = getComputedStyle(node);
                        if (['hidden', 'auto', 'scroll', 'clip'].includes(style.overflowX) || ['hidden', 'auto', 'scroll', 'clip'].includes(style.overflowY)) return node;
                    }
                    return null;
                };
                // 悬停以可见为前提：把滚动折叠下的控件滚入视野，且保留滚动区内边距。
                const fitScroll = el => {
                    for (let node = el.parentElement; node; node = node.parentElement) {
                        const style = getComputedStyle(node);
                        if (!['auto', 'scroll'].includes(style.overflowY)) continue;
                        const port = node.getBoundingClientRect();
                        const box = el.getBoundingClientRect();
                        const pad = parseFloat(style.paddingBottom) || 0;
                        const want = Math.max(0, box.bottom - port.bottom + pad);
                        node.scrollTop = Math.min(node.scrollHeight - node.clientHeight, node.scrollTop + want);
                        const shown = el.getBoundingClientRect();
                        if (shown.top < port.top) node.scrollTop = Math.max(0, node.scrollTop - (port.top - shown.top));
                        break;
                    }
                };
                // Focus Card 操作钮的裁切余量不在本断言范围，见 ADR-0004
                return [...document.querySelectorAll('.sym-btn, .seg-pills.editor-intent')]
                    .filter(el => !el.closest('.ex-card') && visible(el) && !el.disabled && opaque(el))
                    .map(el => {
                        fitScroll(el);
                        const box = el.getBoundingClientRect();
                        // 合成 :hover 在 WKWebView 不可靠，悬停放大盒按 1.06 / 1.04 绕中心推算。
                        const scale = el.classList.contains('editor-intent') ? 1.04 : 1.06;
                        const width = box.width * scale, height = box.height * scale;
                        const cx = box.left + box.width / 2, cy = box.top + box.height / 2;
                        const clip = clipping(el);
                        const frame = clip.getBoundingClientRect();
                        const slack = [cx - width / 2 - frame.left, frame.right - cx - width / 2, cy - height / 2 - frame.top, frame.bottom - cy - height / 2];
                        return { name: describe(el), clip: describe(clip), slack: slack.map(v => Math.round(v * 100) / 100) };
                    });
                """) as? [[String: Any]] ?? []
            XCTAssertFalse(controls.isEmpty, "\(view) exposes no hover-scaled circular control at the Default Size Preset")
            for control in controls {
                let name = control["name"] as? String ?? "?"
                let slacks = control["slack"] as? [Double] ?? []
                XCTAssertEqual(slacks.count, 4, "\(view): \(name) has no ancestor with hidden, auto or scroll overflow")
                for (side, slack) in zip(["left", "right", "top", "bottom"], slacks) {
                    XCTAssertGreaterThanOrEqual(slack, 3, "\(view): \(name) hover scale would clip at its \(side) edge inside \(control["clip"] ?? "") with only \(slack) pt to spare")
                }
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

    // 旧断言锁定已移除的 Plans 双列分段与 364 × 382 时代的固定轨宽，现按新网格规格相对容器测量。
    func testDetailCardsFillTwoColumnsOnWideBoards() async throws {
        for (width, height, columns) in [(540.0, 540.0, 1), (720.0, 360.0, 2), (720.0, 540.0, 2)] {
            let board = try await DesktopBoardHarness.loaded(size: CGSize(width: width, height: height))
            defer { board.close() }
            try await board.open("overview")
            let rail = try await board.evaluate("""
                await window.__layout.pause(600);
                const list = document.querySelector('.col-pane.compressed .ex-list');
                const port = list.getBoundingClientRect();
                return { width: port.width, lefts: [...list.querySelectorAll('.ex-card')].map(card => card.getBoundingClientRect().left - port.left) };
                """) as? [String: Any] ?? [:]
            let railLefts = (rail["lefts"] as? [Double] ?? []).map { CGFloat($0) }
            XCTAssertFalse(railLefts.isEmpty, "overview rail at \(width)×\(height) has no badges")
            for left in railLefts {
                XCTAssertEqual(left, railLefts[0], accuracy: 0.5, "\(width)×\(height): the icon rail must stay one column")
            }
            for view in ["overview", "plans", "overdue", "archive"] {
                try await board.open(view)
                let name = "\(width)×\(height) \(view)"
                if view == "plans" {
                    let stacked = try await board.evaluate("""
                        const sections = [...window.__layout.shown().querySelectorAll('.record-section')].map(el => { const r = el.getBoundingClientRect(); return [r.left, r.top, r.bottom]; });
                        return sections.length === 2 && Math.abs(sections[0][0] - sections[1][0]) < 1 && sections[1][1] >= sections[0][2] - 0.5;
                        """) as? Bool
                    XCTAssertEqual(stacked, true, "\(name): Plans sections must stack vertically")
                }
                    let lists = try await board.objects("""
                    await window.__layout.pause(600);
                    return [...window.__layout.shown().querySelectorAll('.ex-list')].filter(list => list.querySelector('.ex-card:not(.rail-card)')).map(list => {
                        const port = list.getBoundingClientRect();
                        const cards = [...list.querySelectorAll(':scope > .ex-card:not(.rail-card)')].map(card => {
                            const r = card.getBoundingClientRect();
                            return [r.left - port.left, r.top - port.top, r.width, r.height];
                        });
                        const dividers = [...list.querySelectorAll(':scope > .tier-divider')].map(div => {
                            const d = div.getBoundingClientRect();
                            const prev = div.previousElementSibling.getBoundingClientRect();
                            const next = div.nextElementSibling.getBoundingClientRect();
                            return { width: d.width, left: d.left - port.left, rightGap: port.right - d.right,
                                topGap: d.top - prev.bottom, bottomGap: next.top - d.bottom };
                        });
                        return { width: port.width, cards, dividers };
                    });
                    """)
                XCTAssertFalse(lists.isEmpty, "\(name) exposes no detail list")
                for list in lists {
                    let listWidth = CGFloat(number(list["width"]))
                    let cards = (list["cards"] as? [[Double]] ?? []).map { $0.map { CGFloat($0) } }
                    XCTAssertGreaterThanOrEqual(cards.count, 2, "\(name) needs two cards to prove the grid")
                    XCTAssertEqual(listWidth >= 570 ? 2 : 1, columns, "\(name): column count at \(listWidth) pt list width")
                    try assertSpecGrid(cards, listWidth: listWidth, minHeight: nil, name: name)
                    for div in list["dividers"] as? [[String: Any]] ?? [] {
                        XCTAssertEqual(number(div["width"]), Double(listWidth) * 0.7, accuracy: 0.5, "\(name): tier divider must span 70% centered width")
                        XCTAssertEqual(number(div["left"]), Double(listWidth) * 0.15, accuracy: 0.5, "\(name): tier divider left inset")
                        XCTAssertEqual(number(div["rightGap"]), Double(listWidth) * 0.15, accuracy: 0.5, "\(name): tier divider right inset")
                        XCTAssertEqual(number(div["topGap"]), 10, accuracy: 0.5, "\(name): tier divider top gap")
                        XCTAssertEqual(number(div["bottomGap"]), 10, accuracy: 0.5, "\(name): tier divider bottom gap")
                    }
                }
                if view == "overview" {
                    let fade = try await board.evaluate("""
                        const scroller = window.__layout.shown().querySelector('.overview-detail .ex-list-scroll');
                        const read = () => [parseFloat(scroller.style.getPropertyValue('--fade-top')), parseFloat(scroller.style.getPropertyValue('--fade-bottom'))];
                        scroller.scrollTop = 0;
                        scroller.dispatchEvent(new Event('scroll'));
                        const atTop = read();
                        scroller.scrollTop = 24;
                        scroller.dispatchEvent(new Event('scroll'));
                        const mid = read();
                        scroller.scrollTop = scroller.scrollHeight;
                        scroller.dispatchEvent(new Event('scroll'));
                        const atBottom = read();
                        return { hasClass: scroller.classList.contains('scroll-edge-fade'), atTop, mid, atBottom };
                        """) as? [String: Any] ?? [:]
                    XCTAssertEqual(fade["hasClass"] as? Bool, true, "\(name): detail list needs scroll-edge-fade")
                    XCTAssertEqual(fade["atTop"] as? [Double], [0, 16], "\(name): rest at top keeps top crisp and fades bottom")
                    XCTAssertEqual(fade["mid"] as? [Double], [16, 16], "\(name): mid-scroll fades both edges")
                    XCTAssertEqual(fade["atBottom"] as? [Double], [16, 0], "\(name): rest at bottom clears bottom fade")
                }
                try assertNoHorizontalOverflow(try await board.overflow(), name)
            }
        }
    }

    func testDetailCardsKeepOneFixedHeightWithASingleSecondLine() async throws {
        let formatter = DateFormatter()
        formatter.dateFormat = "yyyy-MM-dd"
        let day = { (offset: Int) in formatter.string(from: Calendar.current.date(byAdding: .day, value: offset, to: Date())!) }
        let longNote = String(repeating: "备注摘要句子。", count: 12)
        for (width, height) in [(360.0, 360.0), (720.0, 540.0)] {
            let board = try await DesktopBoardHarness.loaded(size: CGSize(width: width, height: height), fixture: [
                // 23:59 保持当天不逾期，测试窗口不落在午夜前
                ("saveEvent", ["id": "time-note-card", "title": "定时与备注", "dueAt": "\(day(0))T23:59:00", "note": "**重点** 备注摘要"]),
                ("saveEvent", ["id": "title-only-card", "title": "仅标题"]),
                ("saveEvent", ["id": "long-note-card", "title": "超长备注", "note": longNote])
            ])
            defer { board.close() }
            try await board.open("overview")
            let name = "\(width)×\(height)"
            let report = try await board.evaluate("""
                await window.__layout.pause(600);
                const list = window.__layout.shown().querySelector('.overview-detail .ex-list');
                const ids = [...list.querySelectorAll(':scope > .ex-card')].map(el => el.dataset.cardId);
                const probe = id => {
                    const card = list.querySelector(`[data-card-id="${id}"]`);
                    if (!card) return { missing: id };
                    const box = card.getBoundingClientRect();
                    const row = card.querySelector('.card-title-row').getBoundingClientRect();
                    const second = card.querySelector('.card-time');
                    return { height: box.height, headLines: card.querySelector('.ex-head').children.length,
                        titleTop: row.top - box.top, titleHeight: row.height,
                        secondText: second?.textContent ?? null, secondBold: second?.querySelector('strong')?.textContent ?? null,
                        secondHeight: second ? second.getBoundingClientRect().height : null,
                        secondOverflow: second ? second.scrollWidth - second.clientWidth : null,
                        secondEllipsis: second ? getComputedStyle(second).textOverflow : null };
                };
                const report = { ids, timeNote: probe('time-note-card'), titleOnly: probe('title-only-card'), longNote: probe('long-note-card') };
                report.heights = [...list.querySelectorAll('.ex-card:not(.rail-card)')].map(card => card.getBoundingClientRect().height);
                return report;
                """) as? [String: Any] ?? [:]
            XCTAssertEqual((report["timeNote"] as? [String: Any])?["missing"] as? String, nil, "time-note-card must render: \(report["ids"] ?? "")")
            XCTAssertEqual((report["titleOnly"] as? [String: Any])?["missing"] as? String, nil, "title-only-card must render: \(report["ids"] ?? "")")
            XCTAssertEqual((report["longNote"] as? [String: Any])?["missing"] as? String, nil, "long-note-card must render: \(report["ids"] ?? "")")
            let heights = (report["heights"] as? [Double] ?? []).map { CGFloat($0) }
            XCTAssertFalse(heights.isEmpty, "\(name) exposes no detail cards")
            for cardHeight in heights {
                XCTAssertEqual(cardHeight, 60, accuracy: 0.5, "\(name): every detail card stays 60 pt")
            }
            let timeNote = report["timeNote"] as? [String: Any] ?? [:]
            XCTAssertEqual(timeNote["headLines"] as? Int, 2, "\(name): the time + note card holds exactly two lines")
            XCTAssertEqual(timeNote["secondText"] as? String, "23:59 · 重点 备注摘要", "\(name): the second line joins time and note with ' · '")
            XCTAssertEqual(timeNote["secondBold"] as? String, "重点", "\(name): the summary keeps inline Markdown formatting")
            XCTAssertEqual(number(timeNote["secondHeight"]), 16, accuracy: 0.5, "\(name): the second line stays on one row")
            let titleOnly = report["titleOnly"] as? [String: Any] ?? [:]
            XCTAssertEqual(titleOnly["headLines"] as? Int, 1, "\(name): the title-only card has a single line")
            XCTAssertEqual(number(titleOnly["titleTop"]), 20, accuracy: 0.5, "\(name): the title-only card centers its title row")
            XCTAssertEqual(number(titleOnly["titleHeight"]), 20, accuracy: 0.5)
            let longNoteCard = report["longNote"] as? [String: Any] ?? [:]
            XCTAssertEqual(longNoteCard["secondText"] as? String, longNote, "\(name): a note-only card shows the summary alone")
            XCTAssertGreaterThan(number(longNoteCard["secondOverflow"]), 0, "\(name): the long note really overflows its single line")
            XCTAssertEqual(longNoteCard["secondEllipsis"] as? String, "ellipsis")
            XCTAssertEqual(number(longNoteCard["secondHeight"]), 16, accuracy: 0.5, "\(name): the long note never wraps into a third line")
        }
    }

    func testLiveResizeRegridsCardsAndKeepsTheFocusedCardInsideTheScrollPadding() async throws {
        let board = try await DesktopBoardHarness.loaded(size: CGSize(width: 360, height: 360))
        defer { board.close() }
        let measure = """
            const list = window.__layout.shown().querySelector('.overview-detail .ex-list');
            const read = () => {
                const port = list.getBoundingClientRect();
                return [...list.querySelectorAll('.ex-card:not(.rail-card)')].map(card => {
                    const r = card.getBoundingClientRect();
                    const m = getComputedStyle(card).transform.match(/matrix\\(([-0-9.e]+),/);
                    return [r.left - port.left, r.top - port.top, r.width, r.height, m ? +m[1] : -999].map(v => Math.round(v * 1000));
                }).concat([[Math.round(list.getBoundingClientRect().height * 1000)]]);
            };
            // 弹簧落定：读数连续三轮不变才采集
            let last = JSON.stringify(read()), stable = 0;
            for (let i = 0; i < 50 && stable < 3; i++) {
                await window.__layout.pause(120);
                const now = JSON.stringify(read());
                stable = now === last ? stable + 1 : 0;
                last = now;
            }
            const fresh = read();
            const cards = fresh.slice(0, -1).map(v => v.map(n => n / 1000));
            return { width: list.getBoundingClientRect().width,
                height: fresh.at(-1)[0] / 1000, minHeight: parseFloat(list.style.minHeight), cards };
            """
        let singleColumn = try await board.evaluate(measure) as? [String: Any] ?? [:]
        try assertGrid(singleColumn, columns: 1, name: "360×360")
        board.resize(width: 720, height: 360)
        let wide = try await board.evaluate(measure) as? [String: Any] ?? [:]
        try assertGrid(wide, columns: 2, name: "720×360")

        let focus = try await board.evaluate("""
            await window.__layout.pause(200);
            const list = window.__layout.shown().querySelector('.overview-detail .ex-list');
            const port = list.getBoundingClientRect();
            const colW = (list.clientWidth - 8) / 2;
            const card = [...list.querySelectorAll('.ex-card:not(.rail-card)')][1];
            card.querySelector('.ex-head').click();
            await window.__layout.waitUntil(() => card.classList.contains('expanded'));
            let last = null, stable = 0;
            for (let i = 0; i < 50 && stable < 3; i++) {
                await window.__layout.pause(120);
                const box = card.getBoundingClientRect();
                const now = JSON.stringify([box.left, box.width].map(v => Math.round(v * 100)));
                stable = now === last ? stable + 1 : 0;
                last = now;
            }
            const box = card.getBoundingClientRect();
            const scroller = document.querySelector('.overview-detail .ex-list-scroll').getBoundingClientRect();
            card.querySelector('.ex-head').click();
            for (let i = 0; i < 50; i++) {
                await window.__layout.pause(120);
                const m = getComputedStyle(card).transform.match(/matrix\\(([-0-9.e]+),/);
                if (m && Math.abs(+m[1] - 1) < 0.0005) break;
            }
            const m = getComputedStyle(card).transform.match(/matrix\\(([-0-9.e]+),/);
            return { expandedWidth: box.width / card.offsetWidth,
                centerKept: box.left + box.width / 2 - (port.left + colW + 8 + colW / 2),
                insidePadding: box.left >= scroller.left - 0.5 && box.right <= scroller.right + 0.5 && box.top >= scroller.top - 0.5 && box.bottom <= scroller.bottom + 0.5,
                collapsedScale: m ? +m[1] : null };
            """) as? [String: Any] ?? [:]
        XCTAssertEqual(number(focus["expandedWidth"]), 1.018, accuracy: 0.002, "the focused card expands by 1.018: \(focus)")
        XCTAssertEqual(number(focus["centerKept"]), 0, accuracy: 0.5, "the expansion stays centered on the card: \(focus)")
        XCTAssertEqual(focus["insidePadding"] as? Bool, true, "the expanded card stays inside the scroll container's 6 pt padding: \(focus)")
        XCTAssertEqual(number(focus["collapsedScale"]), 1, accuracy: 0.001, "collapsing springs back to scale 1")

        board.resize(width: 540, height: 540)
        let narrow = try await board.evaluate(measure) as? [String: Any] ?? [:]
        try assertGrid(narrow, columns: 1, name: "540×540")
    }

    // 列落点只取规格栅格（570pt 两栏、8pt 栏距、60pt 定高），按行主序单调排列且互不重叠；
    // 不逐坐标镜像产品的落点算式，避免测试复制实现。
    private func assertSpecGrid(_ cards: [[CGFloat]], listWidth: CGFloat, minHeight: CGFloat?, name: String) throws {
        XCTAssertFalse(cards.isEmpty, "\(name) exposes no detail cards")
        let columns: Int = listWidth >= 570 ? 2 : 1
        let columnWidth: CGFloat = columns == 2 ? (listWidth - 8) / 2 : listWidth
        let columnLefts: [CGFloat] = columns == 2 ? [0, columnWidth + 8] : [0]
        var previous: (left: CGFloat, top: CGFloat)?
        var extent: CGFloat = 0
        for (index, card) in cards.enumerated() {
            XCTAssertEqual(card[2], columnWidth, accuracy: 0.5, "\(name): card \(index) width")
            XCTAssertEqual(card[3], 60, accuracy: 0.5, "\(name): card \(index) height")
            XCTAssertTrue(columnLefts.contains { abs(card[0] - $0) <= 0.5 }, "\(name): card \(index) column home \(card[0])")
            if let previous {
                XCTAssertGreaterThanOrEqual(card[1], previous.top - 0.5, "\(name): card \(index) breaks the row-major reading order")
                if abs(card[1] - previous.top) <= 0.5 {
                    XCTAssertGreaterThan(card[0], previous.left + 0.5, "\(name): card \(index) must follow the previous card on its row")
                }
            }
            previous = (card[0], card[1])
            extent = max(extent, card[1] + card[3])
        }
        for (index, card) in cards.enumerated() {
            for other in cards[(index + 1)...] {
                let separated = card[0] + card[2] <= other[0] + 0.5 || other[0] + other[2] <= card[0] + 0.5
                    || card[1] + card[3] <= other[1] + 0.5 || other[1] + other[3] <= card[1] + 0.5
                XCTAssertTrue(separated, "\(name): card \(index) overlaps another card at [\(card[0]), \(card[1])] vs [\(other[0]), \(other[1])]")
            }
        }
        if let minHeight {
            XCTAssertGreaterThanOrEqual(minHeight, extent - 0.5, "\(name): the list must reserve the grid extent")
        }
    }

    private func assertGrid(_ report: [String: Any], columns: Int, name: String) throws {
        let listWidth = CGFloat(number(report["width"]))
        let minHeight = CGFloat(number(report["minHeight"]))
        let cards = (report["cards"] as? [[Double]] ?? []).map { $0.map { CGFloat($0) } }
        XCTAssertEqual(columns, listWidth >= 570 ? 2 : 1, "\(name): column count at \(listWidth) pt list width")
        for card in cards {
            XCTAssertEqual(card[4], 1, accuracy: 0.001, "\(name): card keeps no residual scale")
        }
        try assertSpecGrid(cards, listWidth: listWidth, minHeight: minHeight, name: name)
        XCTAssertEqual(number(report["height"]), Double(minHeight), accuracy: 1, "\(name): the list element fills its computed height")
    }

    func testIconRailFadesWholeTagsBeforeItsEdgesAndEndsOnAWholeTag() async throws {
        for preset in BoardSizePreset.allCases {
            let board = try await DesktopBoardHarness.loaded(size: preset.size)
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
private extension DesktopBoardHarness {
    func pressTab() throws {
        // 真实 Tab 键必须经 NSApp 本地派发进入 key window，合成的 KeyboardEvent 不可信且不会移动焦点。
        for type in [NSEvent.EventType.keyDown, .keyUp] {
            let event = try XCTUnwrap(NSEvent.keyEvent(with: type, location: .zero, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: board.windowNumber, context: nil, characters: "\t", charactersIgnoringModifiers: "\t", isARepeat: false, keyCode: 48))
            NSApp.sendEvent(event)
        }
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

    func settingsState() async throws -> [String: Any] {
        try await evaluate("""
            const recorder = document.getElementById('recordHotkey');
            return { module: window.__layout.shown()?.firstElementChild?.dataset.module,
                recording: recorder?.classList.contains('key-recording') ?? null, label: recorder?.textContent ?? null };
            """) as? [String: Any] ?? [:]
    }

    func editorState(_ script: String = "") async throws -> [String: Any] {
        try await evaluate("""
            \(script)
            return { module: window.__layout.shown()?.firstElementChild?.dataset.module, title: document.getElementById('edTitle')?.value ?? null,
                scheduleCard: document.getElementById('scheduleCard')?.hidden === false,
                tagGesture: Boolean(document.querySelector('[data-tag-gesture]')) };
            """) as? [String: Any] ?? [:]
    }
}
