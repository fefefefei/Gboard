import AppKit
import WebKit

final class DesktopBoard: NSPanel, NSWindowDelegate, WKNavigationDelegate, BoardUserFrameAdjusting, BoardPresenting {
    private static let cornerRadius: CGFloat = 28

    let bridge = GboardBridge()
    private(set) var webView: WKWebView!
    private var lastMouseDown: NSEvent?
    private(set) var isUserAdjustingFrame = false
    var isFront: Bool { presentationSpring.isFront }
    private var presentationSpring = BoardPresentationSpring()
    private var presentationDisplayLink: CADisplayLink?
    private let reduceMotion: () -> Bool
    private var shell: NSView!
    private let resourceHandler: BoardResourceHandler
    private weak var plate: NSView?
    var frontPlateShade = BoardPresentationSpring.frontShade { didSet { refreshPlateShade() } }
    var desktopPlateShade = BoardPresentationSpring.desktopShade { didSet { refreshPlateShade() } }
    #if DEBUG
    // 调色盘预览呼出态时需压住失焦退回
    var keepsFrontOnResignKey = false
    var onEffectiveAppearanceChange: (() -> Void)?
    var onClose: (() -> Void)?
    #endif
    private weak var resizeOverlay: BoardResizeView?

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
        // stationary 会让看板在 Mission Control 里原地可见，transient 才随桌面一起退场
        collectionBehavior = [.canJoinAllSpaces, .transient, .ignoresCycle, .fullScreenAuxiliary, .fullScreenDisallowsTiling, .canJoinAllApplications]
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
        let host = BoardShellHostView(frame: NSRect(origin: .zero, size: frame.size))
        var plateView: NSView?
        #if compiler(>=6.2)
        if #available(macOS 26.0, *) {
            // 系统在窗口非 key 时丢弃 NSGlassEffectView 的 tintColor，深色底板改垫在玻璃之下
            let backing = NSView(frame: host.bounds)
            backing.wantsLayer = true
            backing.autoresizingMask = [.width, .height]
            backing.layer?.cornerRadius = Self.cornerRadius
            backing.layer?.masksToBounds = true
            plateView = backing
            plate = backing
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
        // 玻璃投影由私有子层画在视图边界外，裁进圆角避免桌面态露边距时被窗口边界切平出硬边
        shell.layer?.cornerRadius = Self.cornerRadius
        shell.layer?.masksToBounds = true
        host.onEffectiveAppearanceChange = { [weak self] in
            self?.refreshPlateShade()
            #if DEBUG
            self?.onEffectiveAppearanceChange?()
            #endif
        }
        host.addSubview(shell)
        if let plateView { host.addSubview(plateView, positioned: .below, relativeTo: shell) }
        let resize = BoardResizeView(shell: shell, cornerRadius: Self.cornerRadius, hapticFeedback: hapticFeedback)
        resize.frame = host.bounds
        resize.autoresizingMask = [.width, .height]
        host.addSubview(resize)
        resizeOverlay = resize
        contentView = host
        // AppKit 不保证初次解析外观时回调 viewDidChangeEffectiveAppearance，初始底板浓淡需显式刷新
        refreshPlateShade()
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
        material.addSubview(webView)
        return material
    }

    private func refreshPlateShade() {
        guard let plateLayer = plate?.layer else { return }
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        applyPlateShade(to: plateLayer)
        CATransaction.commit()
    }

    private func applyPlateShade(to plateLayer: CALayer) {
        let dark = effectiveAppearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua
        let shade = presentationSpring.plateShade(front: frontPlateShade, desktop: desktopPlateShade)
        plateLayer.backgroundColor = CGColor(srgbRed: shade.red, green: shade.green, blue: shade.blue, alpha: 1)
        plateLayer.opacity = dark ? Float(shade.opacity) : 0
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
        presentationSpring.summon(at: CACurrentMediaTime())
        level = .floating
        orderFrontRegardless()
        makeKeyAndOrderFront(nil)
        animatePresentation()
        bridge.send(event: "boardVisibilityDidChange", payload: ["visible": true])
    }

    func returnToDesktop() {
        presentationSpring.returnToDesktop(at: CACurrentMediaTime())
        animatePresentation()
        bridge.send(event: "boardVisibilityDidChange", payload: ["visible": false])
    }

    // 实测原生 Widgets 的投影与内容分别在 desktopIcon+1 和 +2，看板要压在两者之上
    static let desktopLevel = NSWindow.Level(rawValue: Int(CGWindowLevelForKey(.desktopIconWindow)) + 3)

    private func lowerToDesktop() {
        level = Self.desktopLevel
        orderFrontRegardless()
    }

    private func animatePresentation() {
        guard presentationDisplayLink == nil else { return }
        let link = shell.displayLink(target: self, selector: #selector(stepPresentation))
        presentationDisplayLink = link
        link.add(to: .main, forMode: .common)
    }

    @objc private func stepPresentation() {
        let travelPixels = max(shell.bounds.width, shell.bounds.height) * (1 - BoardPresentationSpring.desktopScale) / 2 * backingScaleFactor
        let crossed = presentationSpring.step(at: CACurrentMediaTime(), reducedMotion: reduceMotion(), travelPixels: travelPixels)
        if presentationSpring.isSettled {
            presentationDisplayLink?.invalidate()
            presentationDisplayLink = nil
        }
        applyPresentation()
        // 趁镜头仍在收回时切换材质采样背景，避免静止后再跳变。
        if crossed { lowerToDesktop() }
    }

    private func applyPresentation() {
        let scale = presentationSpring.scale
        let center = CGPoint(x: shell.bounds.midX, y: shell.bounds.midY)
        let transform = CGAffineTransform(a: scale, b: 0, c: 0, d: scale, tx: center.x * (1 - scale), ty: center.y * (1 - scale))
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        shell.layer?.setAffineTransform(transform)
        plate?.layer?.setAffineTransform(transform)
        if let plateLayer = plate?.layer { applyPlateShade(to: plateLayer) }
        CATransaction.commit()
    }

    func windowDidResize(_ notification: Notification) { applyPresentation() }

    override func close() {
        #if DEBUG
        onClose?()
        #endif
        presentationDisplayLink?.invalidate()
        presentationDisplayLink = nil
        super.close()
    }

    fileprivate func beginUserFrameAdjustment() { isUserAdjustingFrame = true }

    fileprivate func resizeEdge(atWindowPoint point: NSPoint) -> BoardResizeEdge? {
        guard let host = contentView else { return nil }
        return resizeOverlay?.edge(at: host.convert(point, from: nil))
    }

    private func beginDrag() {
        guard NSEvent.pressedMouseButtons & 1 == 1, let event = lastMouseDown else { return }
        // 拖拽由 Window Server 接管，进程内不流经 leftMouseDragged，需显式标记用户调整
        beginUserFrameAdjustment()
        performDrag(with: event)
    }

    func windowDidResignKey(_ notification: Notification) {
        #if DEBUG
        if keepsFrontOnResignKey { return }
        #endif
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

    private func isInsideResizeBand(_ event: NSEvent) -> Bool {
        (window as? DesktopBoard)?.resizeEdge(atWindowPoint: event.locationInWindow) != nil
    }

    // tracking area 不理会兄弟视图遮挡，网页悬停与 AppKit 默认光标更新会在缩放热区内抢走光标
    override func cursorUpdate(with event: NSEvent) {
        guard !isInsideResizeBand(event) else { return }
        super.cursorUpdate(with: event)
    }

    override func mouseMoved(with event: NSEvent) {
        guard !isInsideResizeBand(event) else { return }
        super.mouseMoved(with: event)
    }

    override func mouseEntered(with event: NSEvent) {
        guard !isInsideResizeBand(event) else { return }
        super.mouseEntered(with: event)
    }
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

    func edge(at pointInHost: NSPoint) -> BoardResizeEdge? { resizeEdge(at: convert(pointInHost, from: superview)) }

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

private final class BoardShellHostView: NSView {
    var onEffectiveAppearanceChange: (() -> Void)?

    override func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        onEffectiveAppearanceChange?()
    }
}
