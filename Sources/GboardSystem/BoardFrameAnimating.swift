import AppKit

@MainActor
public protocol BoardFrameAnimating: AnyObject {
    func animateFrame(of panel: NSPanel, from startFrame: CGRect, to endFrame: CGRect, completion: @escaping () -> Void)
    func cancelAnimation()
}

@MainActor
public final class NativeBoardFrameAnimating: NSObject, BoardFrameAnimating, NSAnimationDelegate {
    private var animation: NSViewAnimation?
    private var completion: (() -> Void)?

    override public init() {}

    public func animateFrame(of panel: NSPanel, from startFrame: CGRect, to endFrame: CGRect, completion: @escaping () -> Void) {
        cancelAnimation()
        let replacement = NSViewAnimation(viewAnimations: [[.target: panel, .startFrame: NSValue(rect: startFrame), .endFrame: NSValue(rect: endFrame)]])
        replacement.duration = 0.3
        replacement.frameRate = 120
        replacement.animationCurve = .easeInOut
        replacement.animationBlockingMode = .nonblocking
        replacement.delegate = self
        animation = replacement
        self.completion = completion
        replacement.start()
    }

    public func cancelAnimation() {
        let cancelled = animation
        animation = nil
        completion = nil
        cancelled?.stop()
    }

    // stop() 之后 animationDidEnd 仍会补发，只认尚未取消的那一个动画
    nonisolated public func animationDidEnd(_ animation: NSAnimation) {
        MainActor.assumeIsolated {
            guard self.animation === animation else { return }
            self.animation = nil
            let finished = self.completion
            self.completion = nil
            finished?()
        }
    }
}
