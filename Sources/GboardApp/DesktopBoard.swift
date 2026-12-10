import AppKit
import WebKit

final class DesktopBoard: NSPanel, NSWindowDelegate, WKNavigationDelegate, BoardUserFrameAdjusting, BoardPresenting {
    private static let cornerRadius: CGFloat = 28

    let bridge = GboardBridge()
    private(set) var webView: WKWebView!
    private var lastMouseDown: NSEvent?
    private var userAdjustingFrame = false
    var isUserAdjustingFrame: Bool { userAdjustingFrame && !applyingPresentationFrame }
    var isFront: Bool { presentationTransition.isFront }
    private var presentationTransition = BoardPresentationTransition()
    private var presentationDisplayLink: CADisplayLink?
    fileprivate(set) var presentationScale: CGFloat = 1
    private var lastPresentationFrame: (placement: CGRect, window: CGRect)?
    private var applyingPresentationFrame = false
    private var missionControlTimer: Timer?
    private var spaceObserver: NSObjectProtocol?
    private var missionControlActive = false
    private var glassPointerDisplayLink: CADisplayLink?
    private var lastGlassPointer: CGPoint?
    private var themeDisplayLink: CADisplayLink?
    private var themeFallbackWorkItem: DispatchWorkItem?
    private var themeTransition = BoardThemeTransition()
    private(set) var currentBackdropMaterial = BoardGlassMaterial.dark
    private weak var outgoingGlassView: NSView?
    private let reduceMotion: () -> Bool
    private var shell: NSView!
    private let resourceHandler: BoardResourceHandler
    private(set) weak var backdropView: NSView?
    private(set) weak var glassView: NSView?
    var darkGlass = BoardGlassMaterial.dark { didSet { refreshGlassMaterial(animated: false) } }
    var lightGlass = BoardGlassMaterial.light { didSet { refreshGlassMaterial(animated: false) } }
    private var usesDarkGlass: Bool { effectiveAppearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua }
    var activeGlassMaterial: BoardGlassMaterial { usesDarkGlass ? darkGlass : lightGlass }
    var isAnimatingThemeTransition: Bool { themeDisplayLink != nil || outgoingGlassView != nil }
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
        collectionBehavior = Self.desktopBehavior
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
        #if compiler(>=6.2)
        if #available(macOS 26.0, *) {
            // 玻璃的 contentView 会把内容压入材质管线，网页放在自有容器里与玻璃分层合成
            let container = NSView(frame: host.bounds)
            container.wantsLayer = true
            let backdrop = BoardBackdropView(frame: container.bounds)
            backdrop.autoresizingMask = [.width, .height]
            backdrop.layer?.cornerRadius = Self.cornerRadius
            container.addSubview(backdrop)
            backdropView = backdrop
            let glass = NSGlassEffectView(frame: container.bounds)
            glass.cornerRadius = Self.cornerRadius
            glass.style = .clear
            glass.autoresizingMask = [.width, .height]
            container.addSubview(glass)
            glassView = glass
            webView.frame = container.bounds
            container.addSubview(webView)
            shell = container
        } else {
            shell = makeFallbackShell(in: host.bounds)
        }
        #else
        shell = makeFallbackShell(in: host.bounds)
        #endif
        shell.autoresizesSubviews = false
        // NSGlassEffectView 默认不建 layer；外层不裁边以保留玻璃高光
        shell.wantsLayer = true
        host.onEffectiveAppearanceChange = { [weak self] in
            self?.refreshGlassMaterial(animated: true)
            #if DEBUG
            self?.onEffectiveAppearanceChange?()
            #endif
        }
        host.addSubview(shell)
        let resize = BoardResizeView(shell: shell, cornerRadius: Self.cornerRadius, hapticFeedback: hapticFeedback)
        resize.frame = host.bounds
        resize.autoresizingMask = [.width, .height]
        host.addSubview(resize)
        resizeOverlay = resize
        contentView = host
        // AppKit 不保证初次解析外观时回调 viewDidChangeEffectiveAppearance，初始玻璃材质需显式刷新
        refreshGlassMaterial(animated: false)
        bridge.webView = webView
        bridge.beginWindowDrag = { [weak self] in self?.beginDrag() }
        center()
        lowerToDesktop()
        spaceObserver = NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.activeSpaceDidChangeNotification, object: nil, queue: .main) { [weak self] _ in
            self?.spaceDidChange()
        }
        let timer = Timer(timeInterval: 0.1, repeats: true) { [weak self] _ in self?.updateMissionControl() }
        RunLoop.main.add(timer, forMode: .common)
        missionControlTimer = timer
    }

    private static let desktopBehavior: NSWindow.CollectionBehavior = [.canJoinAllSpaces, .stationary, .ignoresCycle, .fullScreenDisallowsTiling, .canJoinAllApplications]
    private static let frontBehavior: NSWindow.CollectionBehavior = [.stationary, .ignoresCycle, .fullScreenAuxiliary, .fullScreenDisallowsTiling, .canJoinAllApplications]
    // 桌面层窗口属于所有 Space；呼出时借 MoveToActiveSpace 把它拉回当前 Space，避免切换 Space 时仍以浮层跟随而闪到全屏应用上方
    private static let pullBehavior: NSWindow.CollectionBehavior = [.moveToActiveSpace, .ignoresCycle, .fullScreenAuxiliary, .fullScreenDisallowsTiling, .canJoinAllApplications]

    private func spaceDidChange() {
        guard isFront || level != Self.desktopLevel || presentationDisplayLink != nil else { return }
        presentationDisplayLink?.invalidate()
        presentationDisplayLink = nil
        presentationTransition = BoardPresentationTransition()
        applyPresentation()
        lowerToDesktop()
        bridge.send(event: "boardVisibilityDidChange", payload: ["visible": false])
        updateMissionControl()
    }

    private func updateMissionControl() {
        let owners = ["com.apple.dock", "com.apple.WindowManager"].reduce(into: [pid_t: String]()) { result, identifier in
            for app in NSRunningApplication.runningApplications(withBundleIdentifier: identifier) {
                result[app.processIdentifier] = identifier
            }
        }
        guard let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] else { return }
        let overlays: [BoardMissionControl.Window] = windows.compactMap { window in
            guard let pid = window[kCGWindowOwnerPID as String] as? pid_t,
                  let owner = owners[pid],
                  let layer = window[kCGWindowLayer as String] as? Int,
                  let bounds = window[kCGWindowBounds as String] as? [String: Any],
                  let rect = CGRect(dictionaryRepresentation: bounds as CFDictionary) else { return nil }
            return BoardMissionControl.Window(owner: owner, layer: layer, bounds: rect)
        }
        let active = BoardMissionControl.isActive(windows: overlays, screens: NSScreen.screens.map(\.frame.size))
        guard active != missionControlActive else { return }
        missionControlActive = active
        updateMissionControlVisibility()
    }

    private func updateMissionControlVisibility() {
        NSAnimationContext.runAnimationGroup { context in
            context.duration = 0.18
            if reduceMotion() { context.timingFunction = CAMediaTimingFunction(controlPoints: 0.2, 0.8, 0.2, 1.0) }
            animator().alphaValue = BoardMissionControl.isVisible(active: missionControlActive, isFront: isFront) ? 1 : 0
        }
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

    private func makeCAFilter(_ type: String, _ params: [String: Any] = [:]) -> AnyObject? {
        guard let filterClass = NSClassFromString("CAFilter") as? NSObject.Type,
              let filter = filterClass.perform(NSSelectorFromString("filterWithType:"), with: type)?.takeUnretainedValue() as? NSObject else {
            return nil
        }
        for (key, value) in params { filter.setValue(value, forKey: key) }
        return filter
    }

    private func applyGlassViewMaterial(_ view: NSView?, material: BoardGlassMaterial) {
        #if compiler(>=6.2)
        if #available(macOS 26.0, *), let glass = view as? NSGlassEffectView {
            glass.style = material.style == "regular" ? .regular : .clear
            glass.tintColor = material.tintOpacity > 0
                ? NSColor(srgbRed: material.tintRed, green: material.tintGreen, blue: material.tintBlue, alpha: material.tintOpacity)
                : nil
            if glass.responds(to: NSSelectorFromString("set_scrimState:")) {
                glass.setValue(min(max(material.scrim, 0), 2), forKey: "_scrimState")
            }
            if glass.responds(to: NSSelectorFromString("set_tintOpacityReduced:")) {
                glass.setValue(material.tintOpacityReduced, forKey: "_tintOpacityReduced")
            }
        }
        #endif
    }

    private func refreshGlassMaterial(animated: Bool) {
        let targetDark = usesDarkGlass
        if !animated || (targetDark == themeTransition.currentDark && outgoingGlassView == nil) {
            cancelThemeTransition()
            return
        }
        guard glassView != nil || backdropView != nil else { return }
        startOrReverseThemeTransition(toDark: targetDark)
    }

    private func cancelThemeTransition() {
        themeFallbackWorkItem?.cancel()
        themeFallbackWorkItem = nil
        themeDisplayLink?.invalidate()
        themeDisplayLink = nil
        outgoingGlassView?.removeFromSuperview()
        outgoingGlassView = nil
        glassView?.alphaValue = 1
        glassView?.appearance = nil
        themeTransition.reset(dark: usesDarkGlass)
        currentBackdropMaterial = activeGlassMaterial
        applyGlassViewMaterial(glassView, material: currentBackdropMaterial)
        refreshBackdropFilters(for: currentBackdropMaterial)
    }

    private func startOrReverseThemeTransition(toDark targetDark: Bool) {
        if themeTransition.retarget(toDark: targetDark, at: CACurrentMediaTime()) {
            #if compiler(>=6.2)
            if #available(macOS 26.0, *), let oldGlass = glassView as? NSGlassEffectView, let container = oldGlass.superview {
                oldGlass.appearance = NSAppearance(named: themeTransition.fromDark ? .darkAqua : .aqua)
                outgoingGlassView = oldGlass
                let newGlass = NSGlassEffectView(frame: container.bounds)
                newGlass.cornerRadius = Self.cornerRadius
                newGlass.autoresizingMask = [.width, .height]
                newGlass.appearance = NSAppearance(named: themeTransition.toDark ? .darkAqua : .aqua)
                newGlass.alphaValue = 0
                applyGlassViewMaterial(newGlass, material: themeTransition.toDark ? darkGlass : lightGlass)
                container.addSubview(newGlass, positioned: .above, relativeTo: oldGlass)
                glassView = newGlass
            }
            #endif
        }
        if themeDisplayLink == nil {
            let link = shell.displayLink(target: self, selector: #selector(stepThemeTransition))
            themeDisplayLink = link
            link.add(to: .main, forMode: .common)
        }
        themeFallbackWorkItem?.cancel()
        let fallback = DispatchWorkItem { [weak self] in
            guard let self, self.isAnimatingThemeTransition else { return }
            self.finishThemeTransition()
        }
        themeFallbackWorkItem = fallback
        DispatchQueue.main.asyncAfter(deadline: .now() + BoardThemeTransition.duration + 0.25, execute: fallback)
    }

    @objc private func stepThemeTransition() {
        themeTransition.step(at: CACurrentMediaTime())
        let eased = themeTransition.fraction
        if let outgoing = outgoingGlassView, let incoming = glassView {
            outgoing.alphaValue = 1 - eased
            incoming.alphaValue = eased
        }
        currentBackdropMaterial = themeTransition.material(dark: darkGlass, light: lightGlass)
        refreshBackdropFilters(for: currentBackdropMaterial)
        if themeTransition.isSettled { finishThemeTransition() }
    }

    private func finishThemeTransition() {
        themeFallbackWorkItem?.cancel()
        themeFallbackWorkItem = nil
        themeDisplayLink?.invalidate()
        themeDisplayLink = nil
        if themeTransition.finish() {
            outgoingGlassView?.removeFromSuperview()
            outgoingGlassView = nil
            glassView?.alphaValue = 1
            glassView?.appearance = nil
        } else {
            glassView?.removeFromSuperview()
            glassView = outgoingGlassView
            outgoingGlassView = nil
            glassView?.alphaValue = 1
            glassView?.appearance = nil
        }
        currentBackdropMaterial = themeTransition.currentDark ? darkGlass : lightGlass
        applyGlassViewMaterial(glassView, material: currentBackdropMaterial)
        refreshBackdropFilters(for: currentBackdropMaterial)
    }

    private func refreshBackdropFilters(for material: BoardGlassMaterial) {
        guard let view = backdropView, let layer = view.layer else { return }
        let active = material.blur > 0
            || abs(material.saturation - 1) > 0.001
            || abs(material.brightness) > 0.001
            || abs(material.contrast - 1) > 0.001
        guard active else {
            layer.filters = []
            view.isHidden = true
            return
        }
        var filters: [AnyObject] = []
        if material.blur > 0, let blur = makeCAFilter("gaussianBlur", ["inputRadius": material.blur, "inputNormalizeEdges": true]) {
            filters.append(blur)
        }
        if abs(material.saturation - 1) > 0.001, let saturation = makeCAFilter("colorSaturate", ["inputAmount": material.saturation]) {
            filters.append(saturation)
        }
        if abs(material.brightness) > 0.001, let brightness = makeCAFilter("colorBrightness", ["inputAmount": material.brightness]) {
            filters.append(brightness)
        }
        if abs(material.contrast - 1) > 0.001, let contrast = makeCAFilter("colorContrast", ["inputAmount": material.contrast]) {
            filters.append(contrast)
        }
        layer.filters = filters
        view.isHidden = false
    }

    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { false }

    // 非 key 面板的玻璃会退成平面材质；私有钩子让材质始终按活跃外观渲染
    @objc func _hasActiveAppearance() -> Bool { true }

    override func sendEvent(_ event: NSEvent) {
        switch event.type {
        case .leftMouseDown:
            lastMouseDown = event
            userAdjustingFrame = false
            #if DEBUG
            if event.modifierFlags.contains(.option) { reportHitChain(at: event.locationInWindow) }
            #endif
        case .leftMouseUp where isUserAdjustingFrame:
            // 松开鼠标后 Window Server 可能再补发一帧位置，下一轮 run loop 才结束标记
            DispatchQueue.main.async { [weak self] in self?.userAdjustingFrame = false }
        default: break
        }
        super.sendEvent(event)
    }

    #if DEBUG
    // ⌥ 点一下打印命中链与热区判定，用来区分按钮被热区抢走还是网页没收到点击
    private func reportHitChain(at point: NSPoint) {
        var names: [String] = []
        var node = contentView?.superview?.hitTest(point)
        while let view = node {
            names.append(String(describing: type(of: view)))
            node = view.superview
        }
        let edge = resizeEdge(atWindowPoint: point).map { String(describing: $0) } ?? "none"
        print("[Gboard hit] edge=\(edge) hit=\(names.first ?? "nil") chain=\(names.joined(separator: "<"))")
    }
    #endif

    func load() {
        webView.load(URLRequest(url: URL(string: "gboard://app/index.html")!))
    }

    func showFront() {
        presentationTransition.setFront(true, at: CACurrentMediaTime())
        collectionBehavior = Self.pullBehavior
        updateMissionControlVisibility()
        level = .floating
        orderFrontRegardless()
        makeKeyAndOrderFront(nil)
        collectionBehavior = Self.frontBehavior
        animatePresentation()
        bridge.send(event: "boardVisibilityDidChange", payload: ["visible": true])
    }

    func returnToDesktop() {
        presentationTransition.setFront(false, at: CACurrentMediaTime())
        animatePresentation()
        bridge.send(event: "boardVisibilityDidChange", payload: ["visible": false])
    }

    // 实测原生 Widgets 的投影与内容分别在 desktopIcon+1 和 +2，看板要压在两者之上
    static let desktopLevel = NSWindow.Level(rawValue: Int(CGWindowLevelForKey(.desktopIconWindow)) + 3)

    private func lowerToDesktop() {
        level = Self.desktopLevel
        collectionBehavior = Self.desktopBehavior
        orderFrontRegardless()
        updateMissionControlVisibility()
    }

    private func animatePresentation() {
        if reduceMotion() || presentationTransition.isSettled {
            stepPresentation()
            return
        }
        guard presentationDisplayLink == nil else { return }
        let link = shell.displayLink(target: self, selector: #selector(stepPresentation))
        presentationDisplayLink = link
        link.add(to: .main, forMode: .common)
    }

    @objc private func stepPresentation() {
        presentationTransition.step(at: CACurrentMediaTime(), reducedMotion: reduceMotion())
        applyPresentation()
        if presentationTransition.shouldLower && level != Self.desktopLevel { lowerToDesktop() }
        if presentationTransition.isSettled {
            presentationDisplayLink?.invalidate()
            presentationDisplayLink = nil
        }
    }

    var placementFrame: CGRect {
        if let last = lastPresentationFrame, frame.size == last.window.size {
            return last.placement.offsetBy(dx: frame.minX - last.window.minX, dy: frame.minY - last.window.minY)
        }
        return scaledFrame(frame, by: 1 / presentationScale)
    }

    func presentedFrame(for placement: CGRect) -> CGRect {
        scaledFrame(placement, by: presentationScale)
    }

    func setPlacementFrame(_ placement: CGRect) {
        applyingPresentationFrame = true
        setFrame(presentedFrame(for: placement), display: false)
        applyingPresentationFrame = false
        lastPresentationFrame = (placement, frame)
        layoutShell(size: placement.size)
        displayIfNeeded()
    }

    private func scaledFrame(_ rect: CGRect, by scale: CGFloat) -> CGRect {
        rect.insetBy(dx: rect.width * (1 - scale) / 2, dy: rect.height * (1 - scale) / 2)
    }

    private func applyPresentation() {
        let scale = presentationTransition.scale
        guard scale != presentationScale else { return }
        let placement = placementFrame
        presentationScale = scale
        setPlacementFrame(placement)
    }

    private func layoutShell(size: CGSize) {
        guard let host = contentView else { return }
        let bounds = CGRect(origin: .zero, size: size)
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        shell.frame = host.bounds
        shell.bounds = bounds
        for view in shell.subviews where view.frame != bounds { view.frame = bounds }
        CATransaction.commit()
    }

    func windowDidResize(_ notification: Notification) {
        guard !applyingPresentationFrame else { return }
        layoutShell(size: placementFrame.size)
    }

    func windowDidChangeOcclusionState(_ notification: Notification) {
        glassPointerDisplayLink?.isPaused = !occlusionState.contains(.visible)
    }

    @objc private func updateGlassPointer() {
        guard !missionControlActive, !reduceMotion() else {
            lastGlassPointer = nil
            return
        }
        let mouse = shell.convert(mouseLocationOutsideOfEventStream, from: nil)
        let point = CGPoint(x: mouse.x, y: shell.bounds.maxY - mouse.y)
        guard point != lastGlassPointer else { return }
        lastGlassPointer = point
        bridge.send(event: "glassPointerDidMove", payload: ["x": point.x, "y": point.y])
    }

    override func close() {
        #if DEBUG
        onClose?()
        #endif
        presentationDisplayLink?.invalidate()
        presentationDisplayLink = nil
        glassPointerDisplayLink?.invalidate()
        glassPointerDisplayLink = nil
        missionControlTimer?.invalidate()
        missionControlTimer = nil
        if let spaceObserver { NSWorkspace.shared.notificationCenter.removeObserver(spaceObserver) }
        spaceObserver = nil
        themeFallbackWorkItem?.cancel()
        themeFallbackWorkItem = nil
        themeDisplayLink?.invalidate()
        themeDisplayLink = nil
        super.close()
    }

    fileprivate func beginUserFrameAdjustment() { userAdjustingFrame = true }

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

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        lastGlassPointer = nil
        guard glassPointerDisplayLink == nil else { return }
        let link = shell.displayLink(target: self, selector: #selector(updateGlassPointer))
        link.isPaused = !occlusionState.contains(.visible)
        glassPointerDisplayLink = link
        link.add(to: .main, forMode: .common)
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
    private weak var shell: NSView?
    private let cornerRadius: CGFloat
    private var drag: BoardResizeDrag?
    private var showsResizeCursor = false
    private var trackingArea: NSTrackingArea?
    private let hapticFeedback: () -> Void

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
        guard let shell else { return nil }
        let visible = convert(shell.bounds, from: shell)
        let radius = cornerRadius * visible.width / shell.bounds.width
        return BoardPlacementCalculator.resizeEdge(at: point, bounds: bounds, visibleFrame: visible, cornerRadius: radius)
    }

    func edge(at pointInHost: NSPoint) -> BoardResizeEdge? { resizeEdge(at: convert(pointInHost, from: superview)) }

    override func mouseEntered(with event: NSEvent) { refreshCursor(for: event) }

    override func mouseExited(with event: NSEvent) {
        if showsResizeCursor { NSCursor.arrow.set(); showsResizeCursor = false }
    }

    override func mouseMoved(with event: NSEvent) { refreshCursor(for: event) }

    override func mouseDown(with event: NSEvent) {
        guard let edge = resizeEdge(at: convert(event.locationInWindow, from: nil)) else {
            #if DEBUG
            print("[Gboard resize] down outside band")
            #endif
            return
        }
        #if DEBUG
        print("[Gboard resize] down edge=\(edge)")
        #endif
        guard let board = window as? DesktopBoard else { return }
        drag = BoardResizeDrag(edge: edge, frame: board.frame, pointer: screenLocation(of: event), minimum: board.minSize, scale: board.presentationScale)
        board.beginUserFrameAdjustment()
        edge.cursor.set()
        showsResizeCursor = true
    }

    override func mouseDragged(with event: NSEvent) {
        guard let edge = drag?.edge else { return }
        let location = screenLocation(of: event)
        guard let result = drag?.update(pointer: location, bypassSnap: event.modifierFlags.contains(.option)) else { return }
        for _ in 0..<result.newSnaps { hapticFeedback() }
        window?.setFrame(result.frame, display: true)
        edge.cursor.set()
    }

    override func mouseUp(with event: NSEvent) {
        drag = nil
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

private extension BoardResizeEdge {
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

}

private final class BoardShellHostView: NSView {
    var onEffectiveAppearanceChange: (() -> Void)?

    override func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        onEffectiveAppearanceChange?()
    }
}

private final class BoardBackdropView: NSView {
    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        wantsLayer = true
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { nil }

    override func makeBackingLayer() -> CALayer {
        guard let backdropClass = NSClassFromString("CABackdropLayer") as? CALayer.Type else { return CALayer() }
        let layer = backdropClass.init()
        if layer.responds(to: NSSelectorFromString("setWindowServerAware:")) {
            layer.setValue(true, forKey: "windowServerAware")
        }
        layer.masksToBounds = true
        return layer
    }
}
