import AppKit
import Darwin
import SwiftUI

enum SingleInstanceGuard {
    private static var lockFD: Int32 = -1
    static var isDuplicate: Bool = false

    /// Atomically acquires a kernel flock so multiple copies (even from different paths
    /// or `open -n`) can never run concurrently or place duplicate icons in the menu bar.
    static func acquireOrExit() -> Bool {
        let supportDir = FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent("Library/Application Support/DoubleSlash")
        try? FileManager.default.createDirectory(
            at: supportDir,
            withIntermediateDirectories: true,
            attributes: [.posixPermissions: 0o700]
        )
        let lockPath = supportDir.appendingPathComponent("instance.lock").path
        let fd = open(lockPath, O_CREAT | O_RDWR, S_IRUSR | S_IWUSR)
        if fd < 0 {
            return true // Fail open only if filesystem denies creating lock dir
        }

        if flock(fd, LOCK_EX | LOCK_NB) != 0 {
            isDuplicate = true
            close(fd)
            activateExistingInstance()
            return false
        }

        lockFD = fd
        // Secondary safety check against another running bundle with identical ID
        if let bundleId = Bundle.main.bundleIdentifier {
            let myPid = ProcessInfo.processInfo.processIdentifier
            let others = NSRunningApplication.runningApplications(withBundleIdentifier: bundleId)
                .filter { $0.processIdentifier != myPid && !$0.isTerminated }
            if let existing = others.first {
                isDuplicate = true
                flock(fd, LOCK_UN)
                close(fd)
                lockFD = -1
                existing.activate(options: [.activateIgnoringOtherApps])
                return false
            }
        }
        return true
    }

    static func release() {
        if lockFD >= 0 {
            flock(lockFD, LOCK_UN)
            close(lockFD)
            lockFD = -1
        }
    }

    private static func activateExistingInstance() {
        guard let bundleId = Bundle.main.bundleIdentifier else { return }
        let myPid = ProcessInfo.processInfo.processIdentifier
        let existing = NSRunningApplication.runningApplications(withBundleIdentifier: bundleId)
            .first { $0.processIdentifier != myPid && !$0.isTerminated }
        existing?.activate(options: [.activateIgnoringOtherApps])
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate {
    weak var manager: RuntimeManager?

    func applicationDidFinishLaunching(_ notification: Notification) {
        if SingleInstanceGuard.isDuplicate {
            NSApp.terminate(nil)
            return
        }
        MainActor.assumeIsolated {
            let mgr = manager ?? RuntimeManager.shared
            manager = mgr
            mgr.startIfNeeded()
        }
    }

    func applicationWillTerminate(_ notification: Notification) {
        guard !SingleInstanceGuard.isDuplicate else { return }
        MainActor.assumeIsolated {
            let mgr = manager ?? RuntimeManager.shared
            mgr.cleanupForQuit()
        }
        SingleInstanceGuard.release()
    }
}

private func makeMenuBarTemplateIcon() -> NSImage {
    let size = NSSize(width: 18, height: 18)
    let img = NSImage(size: size, flipped: false) { rect in
        NSColor.black.setStroke()
        let path = NSBezierPath()
        path.lineWidth = 1.9
        path.lineCapStyle = .round
        // Crisp geometric double-slash mark
        path.move(to: NSPoint(x: rect.minX + 4.3, y: rect.minY + 3.2))
        path.line(to: NSPoint(x: rect.minX + 8.6, y: rect.maxY - 3.2))
        path.move(to: NSPoint(x: rect.minX + 9.4, y: rect.minY + 3.2))
        path.line(to: NSPoint(x: rect.minX + 13.7, y: rect.maxY - 3.2))
        path.stroke()
        return true
    }
    img.isTemplate = true
    return img
}

@main
struct DoubleSlashApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    @ObservedObject private var manager = RuntimeManager.shared
    @StateObject private var settingsDraft = SettingsDraftModel()

    init() {
        // Must execute BEFORE SwiftUI creates MenuBarExtra or starts any child daemon!
        if !SingleInstanceGuard.acquireOrExit() {
            exit(0)
        }
    }

    var body: some Scene {
        MenuBarExtra {
            MenuBarView()
                .environmentObject(manager)
                .onAppear {
                    appDelegate.manager = manager
                    manager.startIfNeeded()
                }
        } label: {
            Image(nsImage: makeMenuBarTemplateIcon())
                .accessibilityLabel("DoubleSlash")
        }
        .menuBarExtraStyle(.window)

        Window("DoubleSlash 设置", id: "settings") {
            SettingsView(formState: settingsDraft)
                .environmentObject(manager)
                .onAppear {
                    appDelegate.manager = manager
                    manager.startIfNeeded()
                }
        }
        .windowResizability(.contentSize)
    }
}
