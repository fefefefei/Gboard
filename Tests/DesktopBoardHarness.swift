import AppKit
import WebKit
import XCTest
@testable import Gboard

@MainActor
final class DesktopBoardHarness {
    let board = DesktopBoard()
    private var engine: BoardEngine?
    private let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
    private let suite = "DesktopBoardHarness.\(UUID().uuidString)"
    private let defaults: UserDefaults

    private let offscreen: Bool
    private var services: GboardSystemServices?
    let cursor = TagPickerCursorDouble()

    private init(size: CGSize, extraTags: Int, offscreen: Bool, fixture: [(String, [String: Any])]) throws {
        self.offscreen = offscreen
        defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        engine = try BoardEngine(databaseURL: directory.appendingPathComponent("gboard.sqlite"), defaults: defaults)
        try Self.seed(XCTUnwrap(engine), extraTags: extraTags, fixture: fixture)
        board.setFrame(CGRect(origin: board.frame.origin, size: size), display: false)
        do {
            let services = GboardSystemServices(panel: board, dataDirectory: directory, preferences: BoardPreferences(defaults: defaults), notifications: LayoutNotifications(), launch: LayoutLaunch(), tagPickerCursor: cursor)
            if !offscreen { services.onSummon = { [board] in board.showFront() } }
            services.onEvent = { [board] event, payload in board.bridge.send(event: event, payload: payload) }
            self.services = services
        }
        board.bridge.bootstrapProvider = { ["state": try XCTUnwrap(self.engine).snapshot(), "appearance": "dark", "reduceMotion": true] }
        board.bridge.commandHandler = { command, payload in
            if try self.services?.handle(command: command, payload: payload) == nil { return try XCTUnwrap(self.engine).execute(command: command, payload: payload) }
            var state = try XCTUnwrap(self.engine).snapshot()
            var prefs = state["prefs"] as? [String: Any] ?? [:]
            prefs.merge(self.services?.snapshot()["prefs"] as? [String: Any] ?? [:]) { _, new in new }
            state["prefs"] = prefs
            return state
        }
    }

    static func loaded(size: CGSize, extraTags: Int = 0, offscreen: Bool = false, fixture: [(String, [String: Any])] = []) async throws -> DesktopBoardHarness {
        let instance = try DesktopBoardHarness(size: size, extraTags: extraTags, offscreen: offscreen, fixture: fixture)
        // 光标替身不分离真实鼠标，离屏窗口隔离用户的实体输入。
        if offscreen { instance.board.setFrameOrigin(CGPoint(x: (NSScreen.screens.map { $0.frame.maxX }.max() ?? 0) + 1_000, y: 0)) }
        instance.board.load()
        if !offscreen {
            instance.board.showFront()
            _ = instance.board.makeFirstResponder(instance.board.webView)
        }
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

    func resize(width: CGFloat, height: CGFloat) {
        board.setFrame(CGRect(origin: board.frame.origin, size: CGSize(width: width, height: height)), display: false)
    }

    func overflow() async throws -> [String: Any] {
        try await evaluate("return window.__layout.overflow();") as? [String: Any] ?? [:]
    }

    func assertView(_ expected: String, afterEscape: Bool, _ message: String) async throws {
        if afterEscape { try await pressEscape() }
        let actual = try await evaluate("return window.__layout.viewName();") as? String
        XCTAssertEqual(actual, expected, message)
    }

    func pressEscape() async throws {
        // 原生本地监听只接收 key window 的 first responder 路径。
        if !offscreen {
            board.showFront()
            _ = board.makeFirstResponder(board.webView)
        }
        // keyCode 53 经 NSApp 覆盖原生 Escape 消费路径。
        for type in [NSEvent.EventType.keyDown, .keyUp] {
            let event = try XCTUnwrap(NSEvent.keyEvent(with: type, location: .zero, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: board.windowNumber, context: nil, characters: "\u{1b}", charactersIgnoringModifiers: "\u{1b}", isARepeat: false, keyCode: 53))
            NSApp.sendEvent(event)
        }
        // 折叠弹簧稳定前 hidden 仍是旧值。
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

    private static func seed(_ engine: BoardEngine, extraTags: Int, fixture: [(String, [String: Any])] = []) throws {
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
        for (command, payload) in fixture { _ = try engine.execute(command: command, payload: payload) }
    }

    private static let helpers = #"""
        window.__layout = (() => {
            // 视角名与 DOM 模块名并非一一同名。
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
            // 退场淡出期间两个 pane 并存，会读到旧几何。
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
                    // 次级视角第一次点 Dock 仅返回且保持收拢。
                    if (secondary) { dock.querySelector('[aria-selected="true"]').click(); await pause(80); }
                    if (!dock.classList.contains('expanded')) { dock.querySelector('[aria-selected="true"]').click(); await pause(80); }
                    dock.querySelector(`[aria-label="${label}"]`).click();
                } else if (name === 'overdue') document.getElementById('btnOverdueToggle').click();
                else if (name === 'editor') document.getElementById('btnToolNew').click();
                else document.getElementById('btnToolSettings').click();
                await settle(MODULES[name]);
            }
            // 规格镜像：60pt 定高卡、8pt 行列距，分隔线取实测高度加两侧各 10pt 严格居中，每层从左列另起一行。
            function gridHomes(list) {
                const card = 60, gap = 8, divGap = 10;
                const cols = list.getBoundingClientRect().width >= 570 ? 2 : 1;
                const colW = cols === 2 ? (list.clientWidth - gap) / 2 : list.clientWidth;
                const homes = [];
                let accY = 0, colIdx = 0;
                for (const child of list.children) {
                    if (child.classList.contains('tier-divider')) {
                        if (colIdx) { accY += card; colIdx = 0; }
                        else if (accY > 0) accY -= gap;
                        accY += divGap * 2 + child.offsetHeight;
                        continue;
                    }
                    if (!child.classList.contains('ex-card') || child.classList.contains('rail-card')) continue;
                    homes.push([colIdx ? colW + gap : 0, accY]);
                    colIdx++;
                    if (colIdx >= cols) { accY += card + gap; colIdx = 0; }
                }
                return { cols, colW, homes, height: accY + (colIdx ? card + gap : 0) };
            }
            const viewName = () => Object.keys(MODULES).find(name => MODULES[name] === shown()?.firstElementChild?.dataset.module);
            return { pause, waitUntil, shown, visible, isScroller, describe, open, overflow, viewName, gridHomes };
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

@MainActor
final class TagPickerCursorDouble: TagPickerCursor {
    var focused = true
    var failsLock = false
    private(set) var isLocked = false
    private(set) var operations: [String] = []

    func activate(_ panel: NSPanel) { operations.append("activate") }
    func isFocused(_ panel: NSPanel) -> Bool { focused }
    func lock() throws {
        operations.append("lock")
        if failsLock { throw NSError(domain: "TagPickerCursorDouble", code: 1) }
        isLocked = true
    }
    func unlock() { operations.append("unlock"); isLocked = false }
}
