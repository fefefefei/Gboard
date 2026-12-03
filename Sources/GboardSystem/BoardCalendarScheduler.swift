import AppKit

@MainActor
public final class BoardCalendarScheduler: NSObject {
    public var onSync: (() -> Void)?
    public var onWake: (() -> Void)?
    private var timer: DispatchSourceTimer?
    private var running = false

    public override init() { super.init() }

    public func start() {
        guard !running else { return }
        running = true
        let workspace = NSWorkspace.shared.notificationCenter
        workspace.addObserver(self, selector: #selector(systemWake), name: NSWorkspace.didWakeNotification, object: nil)
        workspace.addObserver(self, selector: #selector(refresh), name: NSWorkspace.screensDidWakeNotification, object: nil)
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(refresh), name: .NSCalendarDayChanged, object: nil)
        center.addObserver(self, selector: #selector(refresh), name: .NSSystemClockDidChange, object: nil)
        center.addObserver(self, selector: #selector(refresh), name: .NSSystemTimeZoneDidChange, object: nil)
        refresh()
    }

    @objc public func refresh() {
        guard running else { return }
        onSync?()
        reschedule()
    }

    @objc public func systemWake() {
        guard running else { return }
        onWake?()
        reschedule()
    }

    private func reschedule() {
        timer?.cancel()
        let now = Date()
        guard let next = Calendar.current.date(byAdding: .day, value: 1, to: Calendar.current.startOfDay(for: now)) else { return }
        let interval = next.timeIntervalSince1970
        let wallTime = timespec(tv_sec: Int(interval), tv_nsec: Int((interval - floor(interval)) * 1_000_000_000))
        let timer = DispatchSource.makeTimerSource(queue: .main)
        timer.schedule(wallDeadline: DispatchWallTime(timespec: wallTime), leeway: .milliseconds(100))
        timer.setEventHandler { [weak self] in MainActor.assumeIsolated { self?.refresh() } }
        self.timer = timer
        timer.resume()
    }

    public func stop() {
        running = false
        timer?.cancel()
        timer = nil
        NotificationCenter.default.removeObserver(self)
        NSWorkspace.shared.notificationCenter.removeObserver(self)
    }
}
