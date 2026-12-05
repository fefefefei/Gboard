import AppKit
import WebKit

final class DesktopBoard: NSPanel, NSWindowDelegate, WKNavigationDelegate, BoardUserFrameAdjusting, BoardPresenting {
    private static let cornerRadius: CGFloat = 28
    private static let presentationStiffness: CGFloat = 400
    private static let presentationDamping: CGFloat = 36
    private static let desktopScale: CGFloat = 0.94
    private static let desktopOpacity: CGFloat = 0.92
    private static let desktopCrossingProgress: CGFloat = 0.18
    private static let presentationRestPixels: CGFloat = 0.5
    private static let presentationRestPixelsPerSecond: CGFloat = 6

    let bridge = GboardBridge()
    private(set) var webView: WKWebView!
    private var lastMouseDown: NSEvent?
    private(set) var isUserAdjustingFrame = false
    private(set) var isFront = false
    private var presentationProgress: CGFloat = 0
    private var presentationVelocity: CGFloat = 0
    private var returnPeakProgress: CGFloat = 0
    private var presentationDisplayLink: CADisplayLink?
    private var presentationTime = CACurrentMediaTime()
    private let reduceMotion: () -> Bool
    private var shell: NSView!
    private let resourceHandler: BoardResourceHandler

    init(hapticFeedback: @escaping () -> Void = { NSHapticFeedbackManager.defaultPerformer.perform(.alignment, performanceTime: .now) }, reduceMotion: @escaping () -> Bool = { NSWorkspace.shared.accessibilityDisplayShouldReduceMotion }) {
        self.reduceMotion = reduceMotion
        let root = Bundle.main.resourceURL!.appendingPathComponent("WebUI", isDirectory: true)
        resourceHandler = BoardResourceHandler(root: root)
        // .resizable 的原生缩放带只有 2–4pt 且与圆角冲突，外框缩放改由 BoardResizeView 承接
        super.init(contentRect: NSRect(origin: .zero, size: BoardPlacementCalculator.defaultSize), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        title = "Gboard"
        minSize = BoardPlacementCalculator.minimumSize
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
        #if compiler(>=6.2)
        if #available(macOS 26.0, *) {
            let glass = NSGlassEffectView(frame: host.bounds)
            glass.cornerRadius = Self.cornerRadius
            glass.style = .regular
            glass.contentView = webView
            shell = glass
        } else {
            shell = makeFallbackShell(in: host.bounds)
        }
        #else
        shell = makeFallbackShell(in: host.bounds)
        #endif
        shell.autoresizingMask = [.width, .height]
        shell.wantsLayer = true
        host.addSubview(shell)
        let resize = BoardResizeView(shell: shell, cornerRadius: Self.cornerRadius, hapticFeedback: hapticFeedback)
        resize.frame = host.bounds
        resize.autoresizingMask = [.width, .height]
        host.addSubview(resize)
        contentView = host
        bridge.webView = webView
        bridge.beginWindowDrag = { [weak self] in self?.beginDrag() }
        center()
        applyPresentation()
        lowerToDesktop()
    }

    private func makeFallbackShell(in frame: CGRect) -> NSView {
        let material = NSVisualEffectView(frame: frame)
        material.material = .hudWindow
        material.blendingMode = .behindWindow
        material.state = .active
        material.wantsLayer = true
        material.layer?.cornerRadius = Self.cornerRadius
        material.layer?.masksToBounds = true
        material.addSubview(webView)
        return material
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
        animatePresentation()
        bridge.send(event: "boardVisibilityDidChange", payload: ["visible": true])
    }

    func returnToDesktop() {
        if isFront { returnPeakProgress = max(0, presentationProgress) }
        isFront = false
        animatePresentation()
        bridge.send(event: "boardVisibilityDidChange", payload: ["visible": false])
    }

    private func lowerToDesktop() {
        level = NSWindow.Level(rawValue: Int(CGWindowLevelForKey(.desktopIconWindow)) + 1)
        orderFrontRegardless()
    }

    private func animatePresentation() {
        guard presentationDisplayLink == nil else { return }
        presentationTime = CACurrentMediaTime()
        let link = shell.displayLink(target: self, selector: #selector(stepPresentation))
        presentationDisplayLink = link
        link.add(to: .main, forMode: .common)
    }

    @objc private func stepPresentation() {
        let now = CACurrentMediaTime()
        let step = CGFloat(min(now - presentationTime, 1 / 30)) / 4
        presentationTime = now
        let target: CGFloat = isFront ? 1 : 0
        let reduced = reduceMotion()
        let damping = reduced ? 2 * sqrt(Self.presentationStiffness) : Self.presentationDamping
        for _ in 0..<4 {
            let previous = presentationProgress
            presentationVelocity += (Self.presentationStiffness * (target - presentationProgress) - damping * presentationVelocity) * step
            presentationProgress += presentationVelocity * step
            if reduced && (previous - target) * (presentationProgress - target) <= 0 {
                presentationProgress = target
                presentationVelocity = 0
            }
        }
        if !isFront { returnPeakProgress = max(returnPeakProgress, presentationProgress) }
        let travelPixels = max(shell.bounds.width, shell.bounds.height) * (1 - Self.desktopScale) / 2 * backingScaleFactor
        let distance = abs(presentationProgress - target)
        let settled = distance * travelPixels < Self.presentationRestPixels
            && abs(presentationVelocity) * travelPixels < Self.presentationRestPixelsPerSecond
            && distance * (1 - Self.desktopOpacity) < 1 / 255
        if settled {
            presentationProgress = target
            presentationVelocity = 0
            presentationDisplayLink?.invalidate()
            presentationDisplayLink = nil
        }
        applyPresentation()
        // 趁镜头仍在收回时切换材质采样背景，避免静止后再跳变。
        if !isFront && presentationVelocity <= 0 && presentationProgress <= returnPeakProgress * Self.desktopCrossingProgress && level == .floating { lowerToDesktop() }
    }

    private func applyPresentation() {
        let scale = Self.desktopScale + (1 - Self.desktopScale) * presentationProgress
        let center = CGPoint(x: shell.bounds.midX, y: shell.bounds.midY)
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        shell.layer?.setAffineTransform(CGAffineTransform(a: scale, b: 0, c: 0, d: scale, tx: center.x * (1 - scale), ty: center.y * (1 - scale)))
        shell.alphaValue = Self.desktopOpacity + (1 - Self.desktopOpacity) * min(1, max(0, presentationProgress))
        CATransaction.commit()
    }

    func windowDidResize(_ notification: Notification) { applyPresentation() }

    override func close() {
        presentationDisplayLink?.invalidate()
        presentationDisplayLink = nil
        super.close()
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
    private static let snapTolerance: CGFloat = 12
    private static let sideReach: CGFloat = 24
    private static let controlReach: CGFloat = 16
    private static let outwardReach: CGFloat = 12
    private weak var shell: NSView?
    private let cornerRadius: CGFloat
    private var dragEdge: BoardResizeEdge?
    private var showsResizeCursor = false
    private var trackingArea: NSTrackingArea?
    private let hapticFeedback: () -> Void
    private var snappedWidth: CGFloat?
    private var snappedHeight: CGFloat?
    private var startFrame = CGRect.zero
    private var startLocation = CGPoint.zero

    init(shell: NSView, cornerRadius: CGFloat, hapticFeedback: @escaping () -> Void) {
        self.hapticFeedback = hapticFeedback
        self.shell = shell
        self.cornerRadius = cornerRadius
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
        guard let host = superview else { return nil }
        return resizeEdge(at: convert(point, from: host)) == nil ? nil : self
    }

    private func resizeEdge(at point: CGPoint) -> BoardResizeEdge? {
        guard bounds.contains(point), let layer = shell?.layer, bounds.width > 0 else { return nil }
        guard CGPath(roundedRect: bounds, cornerWidth: cornerRadius, cornerHeight: cornerRadius, transform: nil).contains(point) else { return nil }
        let visible = layer.convert(layer.bounds, to: layer.superlayer)
        let outer = visible.insetBy(dx: -Self.outwardReach, dy: -Self.outwardReach)
        let radius = cornerRadius * visible.width / bounds.width + Self.outwardReach
        for edge in BoardResizeEdge.allCases {
            let nearControls = point.y > visible.maxY - 2 * cornerRadius || point.y < visible.minY + 2 * cornerRadius
            let reach = edge.horizontal != 0 && !edge.isCorner && !nearControls ? Self.sideReach : Self.controlReach
            let band = Self.outwardReach + reach
            let region = edge.placement(in: outer, band: band, cornerRadius: radius)
            guard region.contains(point) else { continue }
            if !edge.isCorner { return edge }
            let center = CGPoint(x: edge.horizontal < 0 ? region.maxX : region.minX, y: edge.vertical < 0 ? region.maxY : region.minY)
            let distance = hypot(point.x - center.x, point.y - center.y)
            if distance <= radius && distance >= radius - band { return edge }
        }
        return nil
    }

    override func mouseEntered(with event: NSEvent) { refreshCursor(for: event) }

    override func mouseExited(with event: NSEvent) {
        if showsResizeCursor { NSCursor.arrow.set(); showsResizeCursor = false }
    }

    override func mouseMoved(with event: NSEvent) { refreshCursor(for: event) }

    override func mouseDown(with event: NSEvent) {
        guard let edge = resizeEdge(at: convert(event.locationInWindow, from: nil)) else { return }
        dragEdge = edge
        snappedWidth = nil
        snappedHeight = nil
        startFrame = window?.frame ?? .zero
        startLocation = screenLocation(of: event)
        (window as? DesktopBoard)?.beginUserFrameAdjustment()
        edge.cursor.set()
        showsResizeCursor = true
    }

    override func mouseDragged(with event: NSEvent) {
        guard let edge = dragEdge else { return }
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
        let bypass = event.modifierFlags.contains(.option)
        if edge.horizontal != 0 {
            let target = bypass ? nil : BoardSizePreset.allCases.map { $0.size.width }.first { $0 >= minimum.width && abs($0 - frame.width) <= Self.snapTolerance }
            if let target {
                if target != snappedWidth { hapticFeedback() }
                frame.size.width = target
                if edge.horizontal < 0 { frame.origin.x = startFrame.maxX - target }
            }
            snappedWidth = target
        }
        if edge.vertical != 0 {
            let target = bypass ? nil : BoardSizePreset.allCases.map { $0.size.height }.first { $0 >= minimum.height && abs($0 - frame.height) <= Self.snapTolerance }
            if let target {
                if target != snappedHeight { hapticFeedback() }
                frame.size.height = target
                if edge.vertical < 0 { frame.origin.y = startFrame.maxY - target }
            }
            snappedHeight = target
        }
        window?.setFrame(frame, display: true)
        edge.cursor.set()
    }

    override func mouseUp(with event: NSEvent) {
        dragEdge = nil
        refreshCursor(for: event)
    }

    private func refreshCursor(for event: NSEvent) {
        if let edge = resizeEdge(at: convert(event.locationInWindow, from: nil)) {
            edge.cursor.set()
            showsResizeCursor = true
        } else if showsResizeCursor {
            NSCursor.arrow.set()
            showsResizeCursor = false
        }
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
