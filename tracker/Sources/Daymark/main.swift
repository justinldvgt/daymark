import AppKit
import ServiceManagement
import TrackerCore

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuDelegate {
    private let interval = 30.0
    private let api = API()
    private var storage: Storage!
    private var config = Config()
    private var detector = Detector(start: Date().timeIntervalSince1970)
    private var item: NSStatusItem!
    private var status: Status?
    private var problem: String?
    private var syncing = false

    func applicationDidFinishLaunching(_ note: Notification) {
        let folder = ProcessInfo.processInfo.environment["DAYMARK_HOME"].map { URL(fileURLWithPath: $0) }
            ?? FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("Daymark")
        do { storage = try Storage(folder: folder) } catch {
            alert("Daymark can't save its data", error.localizedDescription)
            return NSApp.terminate(nil)
        }
        config = storage.loadConfig()

        item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        item.button?.image = NSImage(systemSymbolName: "clock", accessibilityDescription: "Daymark")
        item.button?.imagePosition = .imageLeading
        let menu = NSMenu()
        menu.delegate = self
        menu.autoenablesItems = false
        item.menu = menu

        // Never visible, but without an Edit menu ⌘V does nothing in text fields.
        let edit = NSMenu(title: "Edit")
        edit.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        edit.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        edit.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        edit.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        let editItem = NSMenuItem()
        editItem.submenu = edit
        NSApp.mainMenu = NSMenu()
        NSApp.mainMenu?.addItem(editItem)

        let timer = Timer(timeInterval: interval, target: self, selector: #selector(tick), userInfo: nil, repeats: true)
        RunLoop.main.add(timer, forMode: .common)
        if config.key.isEmpty { connect() }
        sync()
    }

    /// Only asks macOS how long ago the last input was, never what it was.
    @objc private func tick() {
        let idle = CGEventSource.secondsSinceLastEventType(.hidSystemState, eventType: CGEventType(rawValue: ~0)!)
        if let t = detector.look(now: Date().timeIntervalSince1970, idle: idle) {
            do { try storage.add(Event(t: t, mode: config.mode, project: config.mode == .leisure ? nil : config.project)) }
            catch { problem = "Can't save activity: \(error.localizedDescription)" }
        }
        sync()
    }

    private func sync() {
        guard !syncing, !config.key.isEmpty else { return refreshTitle() }
        syncing = true
        Task {
            defer { syncing = false; refreshTitle() }
            do {
                while !storage.queue.isEmpty {
                    let batch = Array(storage.queue.prefix(1000))
                    try await api.upload(batch, config)
                    try storage.removeFirst(batch.count)
                }
                let latest = try await api.status(config)
                status = latest
                problem = nil
                if config.projects != latest.projects {
                    config.projects = latest.projects
                    if !latest.projects.contains(where: { $0.id == config.project }) { config.project = nil }
                    save()
                }
            } catch APIError.badKey { problem = "The server doesn't accept this key"
            } catch APIError.address { problem = "The server address isn't valid"
            } catch { problem = "Offline, \(storage.queue.count) waiting to send" }
        }
    }

    private func save() {
        do { try storage.save(config) } catch { problem = "Can't save settings: \(error.localizedDescription)" }
    }
    private func text(_ ms: Double) -> String {
        let m = Int(ms / 60000)
        return m < 60 ? "\(m)m" : "\(m / 60)h \(String(format: "%02d", m % 60))m"
    }
    private func refreshTitle() { item.button?.title = status.map { " " + text($0.workMs) } ?? "" }

    func menuNeedsUpdate(_ menu: NSMenu) {
        menu.removeAllItems()
        func add(_ title: String, _ action: Selector? = nil, to target: NSMenu? = nil, on: Bool = false, value: Any? = nil) {
            let i = NSMenuItem(title: title, action: action, keyEquivalent: "")
            i.target = self
            i.isEnabled = action != nil
            i.state = on ? .on : .off
            i.representedObject = value
            (target ?? menu).addItem(i)
        }
        if config.key.isEmpty { add("Not connected") }
        else if let s = status { add("Today: \(text(s.workMs)) work, \(text(s.leisureMs)) leisure") }
        else if problem == nil { add("Connecting…") }
        if let problem { add(problem) }
        menu.addItem(.separator())

        add("Count my time as")
        for (mode, title) in [(Mode.auto, "Automatic (weekdays work, weekends leisure)"), (.work, "Work"), (.leisure, "Leisure")] {
            add(title, #selector(chooseMode), on: config.mode == mode, value: mode.rawValue)
        }
        if !config.projects.isEmpty {
            let sub = NSMenu()
            sub.autoenablesItems = false
            add("No project", #selector(chooseProject), to: sub, on: config.project == nil)
            for p in config.projects { add(p.name, #selector(chooseProject), to: sub, on: config.project == p.id, value: p.id) }
            let current = config.projects.first { $0.id == config.project }?.name ?? "None"
            let parent = NSMenuItem(title: "Project: \(current)", action: nil, keyEquivalent: "")
            parent.isEnabled = config.mode != .leisure
            parent.submenu = sub
            menu.addItem(parent)
        }
        menu.addItem(.separator())
        add("Open dashboard", #selector(openDashboard))
        add("Connection…", #selector(connect))
        add("Start at login", #selector(toggleLogin), on: SMAppService.mainApp.status == .enabled)
        menu.addItem(.separator())
        add("Quit Daymark", #selector(quit))
    }

    @objc private func chooseMode(_ sender: NSMenuItem) {
        config.mode = Mode(rawValue: sender.representedObject as? String ?? "") ?? .auto
        save()
    }
    @objc private func chooseProject(_ sender: NSMenuItem) { config.project = sender.representedObject as? String; save() }
    @objc private func openDashboard() { if let url = serverURL(config.server) { NSWorkspace.shared.open(url) } }
    @objc private func quit() { NSApp.terminate(nil) }
    @objc private func toggleLogin() {
        do {
            if SMAppService.mainApp.status == .enabled { try SMAppService.mainApp.unregister() } else { try SMAppService.mainApp.register() }
        } catch { alert("Couldn't change the login setting", error.localizedDescription) }
    }

    @objc private func connect() {
        let server = NSTextField(string: config.server)
        let key = NSSecureTextField(string: config.key)
        key.placeholderString = "Device key (dm_…)"
        let stack = NSStackView(views: [server, key])
        stack.orientation = .vertical
        stack.frame = NSRect(x: 0, y: 0, width: 320, height: 56)
        for f in [server, key] { f.widthAnchor.constraint(equalToConstant: 320).isActive = true }
        let a = NSAlert()
        a.messageText = "Connect to Daymark"
        a.informativeText = "Create a device key under Settings in the dashboard, then paste it here."
        a.accessoryView = stack
        a.addButton(withTitle: "Connect")
        a.addButton(withTitle: "Cancel")
        a.window.initialFirstResponder = key
        NSApp.activate(ignoringOtherApps: true)
        while a.runModal() == .alertFirstButtonReturn {
            guard serverURL(server.stringValue) != nil else {
                a.informativeText = "Use an https address, or http://localhost for a server on this Mac."
                continue
            }
            config.server = server.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
            config.key = key.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
            status = nil
            problem = nil
            save()
            return sync()
        }
    }

    private func alert(_ title: String, _ message: String) {
        let a = NSAlert()
        a.messageText = title
        a.informativeText = message
        NSApp.activate(ignoringOtherApps: true)
        a.runModal()
    }
}

let app = NSApplication.shared
let delegate = MainActor.assumeIsolated { AppDelegate() }
app.delegate = delegate
app.setActivationPolicy(.accessory)
app.run()
