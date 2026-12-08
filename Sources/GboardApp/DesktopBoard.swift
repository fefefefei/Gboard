import AppKit
import WebKit

final class DesktopBoard: NSPanel, NSWindowDelegate, WKNavigationDelegate, BoardUserFrameAdjusting, BoardPresenting {
    private static let cornerRadius: CGFloat = 28
    private static let themeTransitionDuration: TimeInterval = 0.42

    let bridge = GboardBridge()
    private(set) var webView: WKWebView!
    private var lastMouseDown: NSEvent?
    private(set) var isUserAdjustingFrame = false
    var isFront: Bool { presentationSpring.isFront }
    private var presentationSpring = BoardPresentationSpring()
    private var presentationDisplayLink: CADisplayLink?
    private var missionControlTimer: Timer?
    private var spaceObserver: NSObjectProtocol?
    private var missionControlActive = false
    private var glassPointerDisplayLink: CADisplayLink?
    private var lastGlassPointer: CGPoint?
    private var themeDisplayLink: CADisplayLink?
    private var themeFallbackWorkItem: DispatchWorkItem?
    private var themeFromDark = true
    private var themeToDark = true
    private var themeProgress: CGFloat = 1
    private var themeTargetProgress: CGFloat = 1
    private var themeLastStepTime: TimeInterval?
    private var renderedDarkGlass = true
    private(set) var currentBackdropMaterial = BoardPresentationSpring.darkGlass
    private weak var outgoingGlassView: NSView?
    private let reduceMotion: () -> Bool
    private var shell: NSView!
    private let resourceHandler: BoardResourceHandler
    private(set) weak var backdropView: NSView?
    private(set) weak var glassView: NSView?
    var darkGlass = BoardPresentationSpring.darkGlass { didSet { refreshGlassMaterial(animated: false) } }
    var lightGlass = BoardPresentationSpring.lightGlass { didSet { refreshGlassMaterial(animated: false) } }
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
        shell.autoresizingMask = [.width, .height]
        // NSGlassEffectView 默认不建 layer；容器缩放依赖它，外层不裁边以保留玻璃高光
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
        applyPresentation()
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

    private func spaceDidChange() {
        guard isFront || level != Self.desktopLevel else { return }
        presentationDisplayLink?.invalidate()
        presentationDisplayLink = nil
        presentationSpring = BoardPresentationSpring()
        applyPresentation()
        lowerToDesktop()
        bridge.send(event: "boardVisibilityDidChange", payload: ["visible": false])
        updateMissionControl()
    }

    private func updateMissionControl() {
        let dockPID = NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.dock").first?.processIdentifier
        guard let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] else { return }
        let screens = NSScreen.screens.map(\.frame.size)
        let active = windows.contains { window in
            guard let pid = window[kCGWindowOwnerPID as String] as? pid_t,
                  let layer = window[kCGWindowLayer as String] as? Int,
                  pid == dockPID, layer == 18,
                  let bounds = window[kCGWindowBounds as String] as? [String: Any],
                  let rect = CGRect(dictionaryRepresentation: bounds as CFDictionary) else { return false }
            return screens.contains { abs($0.width - rect.width) < 2 && abs($0.height - rect.height) < 2 }
        }
        guard active != missionControlActive else { return }
        missionControlActive = active
        updateMissionControlVisibility()
    }

    private func updateMissionControlVisibility() {
        NSAnimationContext.runAnimationGroup { context in
            context.duration = 0.18
            if reduceMotion() { context.timingFunction = CAMediaTimingFunction(controlPoints: 0.2, 0.8, 0.2, 1.0) }
            animator().alphaValue = missionControlActive && !isFront ? 0 : 1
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
        if !animated || (targetDark == renderedDarkGlass && outgoingGlassView == nil) {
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
        themeLastStepTime = nil
        outgoingGlassView?.removeFromSuperview()
        outgoingGlassView = nil
        glassView?.alphaValue = 1
        glassView?.appearance = nil
        renderedDarkGlass = usesDarkGlass
        themeFromDark = renderedDarkGlass
        themeToDark = renderedDarkGlass
        themeProgress = 1
        themeTargetProgress = 1
        currentBackdropMaterial = activeGlassMaterial
        applyGlassViewMaterial(glassView, material: currentBackdropMaterial)
        refreshBackdropFilters(for: currentBackdropMaterial)
    }

    private func startOrReverseThemeTransition(toDark targetDark: Bool) {
        if outgoingGlassView == nil && themeDisplayLink == nil {
            themeFromDark = renderedDarkGlass
            themeToDark = targetDark
            themeProgress = 0
            themeTargetProgress = 1
            #if compiler(>=6.2)
            if #available(macOS 26.0, *), let oldGlass = glassView as? NSGlassEffectView, let container = oldGlass.superview {
                oldGlass.appearance = NSAppearance(named: themeFromDark ? .darkAqua : .aqua)
                outgoingGlassView = oldGlass
                let newGlass = NSGlassEffectView(frame: container.bounds)
                newGlass.cornerRadius = Self.cornerRadius
                newGlass.autoresizingMask = [.width, .height]
                newGlass.appearance = NSAppearance(named: themeToDark ? .darkAqua : .aqua)
                newGlass.alphaValue = 0
                applyGlassViewMaterial(newGlass, material: themeToDark ? darkGlass : lightGlass)
                container.addSubview(newGlass, positioned: .above, relativeTo: oldGlass)
                glassView = newGlass
            }
            #endif
        } else {
            themeTargetProgress = targetDark == themeToDark ? 1 : 0
        }
        themeLastStepTime = CACurrentMediaTime()
        if themeDisplayLink == nil {
            let link = shell.displayLink(target: self, selector: #selector(stepThemeTransition))
            themeDisplayLink = link
            link.add(to: .main, forMode: .common)
        }
        themeFallbackWorkItem?.cancel()
        let fallback = DispatchWorkItem { [weak self] in
            guard let self, self.isAnimatingThemeTransition else { return }
            self.finishThemeTransition(atEnd: self.themeTargetProgress == 1)
        }
        themeFallbackWorkItem = fallback
        DispatchQueue.main.asyncAfter(deadline: .now() + Self.themeTransitionDuration + 0.25, execute: fallback)
    }

    @objc private func stepThemeTransition() {
        let now = CACurrentMediaTime()
        let dt = min(max(now - (themeLastStepTime ?? now), 0), 1.0 / 15.0)
        themeLastStepTime = now
        let delta = CGFloat(dt / Self.themeTransitionDuration)
        themeProgress = themeTargetProgress > themeProgress
            ? min(1, themeProgress + delta)
            : max(0, themeProgress - delta)
        let p = themeProgress
        let eased = p < 0.5 ? 4 * p * p * p : 1 - pow(-2 * p + 2, 3) / 2
        if let outgoing = outgoingGlassView, let incoming = glassView {
            outgoing.alphaValue = 1 - eased
            incoming.alphaValue = eased
        }
        let fromMaterial = themeFromDark ? darkGlass : lightGlass
        let toMaterial = themeToDark ? darkGlass : lightGlass
        currentBackdropMaterial = fromMaterial.interpolated(to: toMaterial, fraction: eased)
        refreshBackdropFilters(for: currentBackdropMaterial)
        if themeProgress == themeTargetProgress {
            finishThemeTransition(atEnd: themeTargetProgress == 1)
        }
    }

    private func finishThemeTransition(atEnd: Bool) {
        themeFallbackWorkItem?.cancel()
        themeFallbackWorkItem = nil
        themeDisplayLink?.invalidate()
        themeDisplayLink = nil
        themeLastStepTime = nil
        if atEnd {
            outgoingGlassView?.removeFromSuperview()
            outgoingGlassView = nil
            glassView?.alphaValue = 1
            glassView?.appearance = nil
            renderedDarkGlass = themeToDark
        } else {
            glassView?.removeFromSuperview()
            glassView = outgoingGlassView
            outgoingGlassView = nil
            glassView?.alphaValue = 1
            glassView?.appearance = nil
            renderedDarkGlass = themeFromDark
        }
        themeProgress = 1
        themeTargetProgress = 1
        currentBackdropMaterial = renderedDarkGlass ? darkGlass : lightGlass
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
            isUserAdjustingFrame = false
            #if DEBUG
            if event.modifierFlags.contains(.option) { reportHitChain(at: event.locationInWindow) }
            #endif
        case .leftMouseUp where isUserAdjustingFrame:
            // 松开鼠标后 Window Server 可能再补发一帧位置，下一轮 run loop 才结束标记
            DispatchQueue.main.async { [weak self] in self?.isUserAdjustingFrame = false }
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
        presentationSpring.summon(at: CACurrentMediaTime())
        collectionBehavior = Self.frontBehavior
        updateMissionControlVisibility()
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
        collectionBehavior = Self.desktopBehavior
        orderFrontRegardless()
        updateMissionControlVisibility()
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
        CATransaction.commit()
    }

    func windowDidResize(_ notification: Notification) { applyPresentation() }

    func windowDidChangeOcclusionState(_ notification: Notification) {
        glassPointerDisplayLink?.isPaused = !occlusionState.contains(.visible)
    }

    @objc private func updateGlassPointer() {
        guard !(missionControlActive && !isFront), !reduceMotion(), let layer = shell.layer else {
            lastGlassPointer = nil
            return
        }
        let bounds = layer.convert(layer.bounds, to: layer.superlayer)
        let mouse = mouseLocationOutsideOfEventStream
        let scale = presentationSpring.scale
        let point = CGPoint(x: (mouse.x - bounds.minX) / scale, y: (bounds.maxY - mouse.y) / scale)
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
        guard let edge = resizeEdge(at: convert(event.locationInWindow, from: nil)) else {
            #if DEBUG
            print("[Gboard resize] down outside band")
            #endif
            return
        }
        #if DEBUG
        print("[Gboard resize] down edge=\(edge)")
        #endif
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
            let target = bypass ? nil : BoardPlacementCalculator.snapLength(frame.width, minimum: minimum.width)
            if let target {
                if target != snappedWidth { hapticFeedback() }
                frame.size.width = target
                if edge.horizontal < 0 { frame.origin.x = startFrame.maxX - target }
            }
            snappedWidth = target
        }
        if edge.vertical != 0 {
            let target = bypass ? nil : BoardPlacementCalculator.snapLength(frame.height, minimum: minimum.height)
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
