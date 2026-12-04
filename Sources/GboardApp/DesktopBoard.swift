import AppKit
import WebKit

final class DesktopBoard: NSPanel, NSWindowDelegate, WKNavigationDelegate, BoardUserFrameAdjusting {
    private static let cornerRadius: CGFloat = 28
    private static let resizeBand: CGFloat = 8

    let bridge = GboardBridge()
    private(set) var webView: WKWebView!
    private var lastMouseDown: NSEvent?
    private(set) var isUserAdjustingFrame = false
    private var isFront = false
    private let resourceHandler: BoardResourceHandler

    init() {
        let root = Bundle.main.resourceURL!.appendingPathComponent("WebUI", isDirectory: true)
        resourceHandler = BoardResourceHandler(root: root)
        // .resizable 的原生缩放带只有 2–4pt 且与圆角冲突，外框缩放改由 BoardResizeView 承接
        super.init(contentRect: NSRect(x: 0, y: 0, width: 760, height: 518), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        title = "Gboard"
        minSize = NSSize(width: 520, height: 440)
        isReleasedWhenClosed = false
        isOpaque = false
        backgroundColor = .clear
        hasShadow = false
        hidesOnDeactivate = false
        canHide = false
        isMovable = true
        isMovableByWindowBackground = false
        becomesKeyOnlyIfNeeded = true
        acceptsMouseMovedEvents = true
        collectionBehavior = [.canJoinAllSpaces, .stationary, .ignoresCycle, .fullScreenAuxiliary, .fullScreenDisallowsTiling, .canJoinAllApplications]
        delegate = self
        let configuration = WKWebViewConfiguration()
        configuration.setURLSchemeHandler(resourceHandler, forURLScheme: "gboard")
        configuration.userContentController.add(bridge, name: "GboardBridge")
        webView = BoardWebView(frame: NSRect(origin: .zero, size: frame.size), configuration: configuration)
        webView.navigationDelegate = self
        webView.setValue(false, forKey: "drawsBackground")
        // 桌面层常被遮挡，保持页面可见以避免定时器受隐藏页面节流
        webView.setValue(false, forKey: "windowOcclusionDetectionEnabled")
        webView.autoresizingMask = [.width, .height]
        webView.wantsLayer = true
        webView.layer?.cornerRadius = Self.cornerRadius
        webView.layer?.masksToBounds = true
        let host = NSView(frame: NSRect(origin: .zero, size: frame.size))
        host.addSubview(webView)
        for edge in BoardResizeEdge.allCases {
            let resize = BoardResizeView(edge: edge, band: Self.resizeBand, cornerRadius: Self.cornerRadius)
            resize.frame = edge.placement(in: host.bounds, band: Self.resizeBand, cornerRadius: Self.cornerRadius)
            resize.autoresizingMask = edge.autoresizingMask
            host.addSubview(resize)
        }
        contentView = host
        bridge.webView = webView
        bridge.beginWindowDrag = { [weak self] in self?.beginDrag() }
        center()
        returnToDesktop()
    }

    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { false }

    override func sendEvent(_ event: NSEvent) {
        switch event.type {
        case .leftMouseDown:
            lastMouseDown = event
            isUserAdjustingFrame = false
        case .leftMouseUp where isUserAdjustingFrame:
            // 松开鼠标后 Window Server 可能再补发一帧位置，下一轮 run loop 才结束标记
            DispatchQueue.main.async { [weak self] in self?.isUserAdjustingFrame = false }
        default: break
        }
        super.sendEvent(event)
    }

    func load() {
        webView.load(URLRequest(url: URL(string: "gboard://app/index.html")!))
    }

    func showFront() {
        isFront = true
        level = .floating
        orderFrontRegardless()
        makeKeyAndOrderFront(nil)
        bridge.send(event: "boardVisibilityDidChange", payload: ["visible": true])
    }

    func returnToDesktop() {
        isFront = false
        level = NSWindow.Level(rawValue: Int(CGWindowLevelForKey(.desktopIconWindow)) + 1)
        orderFrontRegardless()
        bridge.send(event: "boardVisibilityDidChange", payload: ["visible": false])
    }

    fileprivate func beginUserFrameAdjustment() { isUserAdjustingFrame = true }

    private func beginDrag() {
        guard NSEvent.pressedMouseButtons & 1 == 1, let event = lastMouseDown else { return }
        // 拖拽由 Window Server 接管，进程内不流经 leftMouseDragged，需显式标记用户调整
        beginUserFrameAdjustment()
        performDrag(with: event)
    }

    func windowDidResignKey(_ notification: Notification) {
        if isFront { returnToDesktop() }
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let url = navigationAction.request.url
        decisionHandler(url?.scheme == "gboard" && url?.host == "app" ? .allow : .cancel)
    }
}

private final class BoardWebView: WKWebView {
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
    override var needsPanelToBecomeKey: Bool { true }
}

private final class BoardResizeView: NSView {
    private let edge: BoardResizeEdge
    private let band: CGFloat
    private let cornerRadius: CGFloat
    private let cursor: NSCursor
    private var trackingArea: NSTrackingArea?
    private var startFrame = CGRect.zero
    private var startLocation = CGPoint.zero

    init(edge: BoardResizeEdge, band: CGFloat, cornerRadius: CGFloat) {
        self.edge = edge
        self.band = band
        self.cornerRadius = cornerRadius
        cursor = edge.cursor
        super.init(frame: .zero)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { nil }

    override var mouseDownCanMoveWindow: Bool { false }

    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        if let trackingArea { removeTrackingArea(trackingArea) }
        let area = NSTrackingArea(rect: .zero, options: [.mouseEnteredAndExited, .mouseMoved, .activeAlways, .inVisibleRect], owner: self, userInfo: nil)
        addTrackingArea(area)
        trackingArea = area
    }

    override func hitTest(_ point: NSPoint) -> NSView? {
        guard edge.isCorner, let host = superview else { return super.hitTest(point) }
        let inset = convert(point, from: host)
        let center = CGPoint(x: edge.horizontal < 0 ? bounds.maxX : bounds.minX, y: edge.vertical < 0 ? bounds.maxY : bounds.minY)
        let distance = hypot(inset.x - center.x, inset.y - center.y)
        return bounds.contains(inset) && distance <= cornerRadius && distance >= cornerRadius - band ? self : nil
    }

    override func mouseEntered(with event: NSEvent) { refreshCursor(for: event) }

    override func mouseExited(with event: NSEvent) { NSCursor.arrow.set() }

    override func mouseMoved(with event: NSEvent) { refreshCursor(for: event) }

    override func mouseDown(with event: NSEvent) {
        startFrame = window?.frame ?? .zero
        startLocation = screenLocation(of: event)
        (window as? DesktopBoard)?.beginUserFrameAdjustment()
        cursor.set()
    }

    override func mouseDragged(with event: NSEvent) {
        let location = screenLocation(of: event)
        let minimum = window?.minSize ?? .zero
        var frame = startFrame
        if edge.horizontal < 0 {
            frame.origin.x = min(startFrame.maxX - minimum.width, location.x - startLocation.x + startFrame.minX)
            frame.size.width = startFrame.maxX - frame.origin.x
        } else if edge.horizontal > 0 {
            frame.size.width = max(minimum.width, startFrame.width + location.x - startLocation.x)
        }
        if edge.vertical < 0 {
            frame.origin.y = min(startFrame.maxY - minimum.height, location.y - startLocation.y + startFrame.minY)
            frame.size.height = startFrame.maxY - frame.origin.y
        } else if edge.vertical > 0 {
            frame.size.height = max(minimum.height, startFrame.height + location.y - startLocation.y)
        }
        window?.setFrame(frame, display: true)
        cursor.set()
    }

    private func refreshCursor(for event: NSEvent) {
        let point = superview.flatMap { $0.convert(event.locationInWindow, from: nil) }
        (point.flatMap { hitTest($0) } === self ? cursor : NSCursor.arrow).set()
    }

    private func screenLocation(of event: NSEvent) -> CGPoint {
        window?.convertPoint(toScreen: event.locationInWindow) ?? .zero
    }
}

private enum BoardResizeEdge: CaseIterable {
    case left, right, bottom, top, bottomLeft, bottomRight, topLeft, topRight

    var horizontal: CGFloat {
        switch self {
        case .left, .bottomLeft, .topLeft: return -1
        case .right, .bottomRight, .topRight: return 1
        default: return 0
        }
    }

    var vertical: CGFloat {
        switch self {
        case .bottom, .bottomLeft, .bottomRight: return -1
        case .top, .topLeft, .topRight: return 1
        default: return 0
        }
    }

    var isCorner: Bool { horizontal != 0 && vertical != 0 }

    var cursor: NSCursor {
        switch self {
        case .left: return NSCursor.frameResize(position: .left, directions: .all)
        case .right: return NSCursor.frameResize(position: .right, directions: .all)
        case .bottom: return NSCursor.frameResize(position: .bottom, directions: .all)
        case .top: return NSCursor.frameResize(position: .top, directions: .all)
        case .bottomLeft: return NSCursor.frameResize(position: .bottomLeft, directions: .all)
        case .bottomRight: return NSCursor.frameResize(position: .bottomRight, directions: .all)
        case .topLeft: return NSCursor.frameResize(position: .topLeft, directions: .all)
        case .topRight: return NSCursor.frameResize(position: .topRight, directions: .all)
        }
    }

    var autoresizingMask: NSView.AutoresizingMask {
        var mask: NSView.AutoresizingMask = []
        mask.insert(horizontal == 0 ? .width : horizontal < 0 ? .maxXMargin : .minXMargin)
        mask.insert(vertical == 0 ? .height : vertical < 0 ? .maxYMargin : .minYMargin)
        return mask
    }

    func placement(in bounds: CGRect, band: CGFloat, cornerRadius: CGFloat) -> CGRect {
        let span = CGSize(width: bounds.width - 2 * cornerRadius, height: bounds.height - 2 * cornerRadius)
        switch self {
        case .left: return CGRect(x: bounds.minX, y: bounds.minY + cornerRadius, width: band, height: span.height)
        case .right: return CGRect(x: bounds.maxX - band, y: bounds.minY + cornerRadius, width: band, height: span.height)
        case .bottom: return CGRect(x: bounds.minX + cornerRadius, y: bounds.minY, width: span.width, height: band)
        case .top: return CGRect(x: bounds.minX + cornerRadius, y: bounds.maxY - band, width: span.width, height: band)
        case .bottomLeft: return CGRect(x: bounds.minX, y: bounds.minY, width: cornerRadius, height: cornerRadius)
        case .bottomRight: return CGRect(x: bounds.maxX - cornerRadius, y: bounds.minY, width: cornerRadius, height: cornerRadius)
        case .topLeft: return CGRect(x: bounds.minX, y: bounds.maxY - cornerRadius, width: cornerRadius, height: cornerRadius)
        case .topRight: return CGRect(x: bounds.maxX - cornerRadius, y: bounds.maxY - cornerRadius, width: cornerRadius, height: cornerRadius)
        }
    }
}
