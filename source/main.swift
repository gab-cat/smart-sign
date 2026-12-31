// Smart Sign: a small native Mac app around the signing page (Sign.html).
// Documents stay on this Mac: the page is bundled, network navigation is blocked,
// and saved signatures and details live in ~/Library/Application Support/Smart Sign/store.json.
// The only network request is the update check against the app's GitHub releases.

import Cocoa
import CryptoKit
import UniformTypeIdentifiers
import WebKit

/// The name people see: "Smart Sign".
let appName = Bundle.main.object(forInfoDictionaryKey: "CFBundleName") as? String ?? "Smart Sign"

// MARK: Updates
//
// Reads latest.json from the newest GitHub release, downloads a newer Sign.zip in the background,
// checks its Ed25519 signature against the public key built into this app, and swaps the new
// build in when Sign quits or restarts. Builds without SignUpdateRepo in Info.plist never check.

struct UpdateManifest: Decodable {
    let version: String
    let url: String
    let signature: String
}

struct ReadyUpdate {
    let version: String
    let app: URL // the unpacked new Sign.app, in Caches
}

enum UpdateOutcome {
    case upToDate(String)
    case ready(ReadyUpdate)
    case manualOnly(String) // newer version exists, but this copy can't replace itself
}

enum UpdateError: LocalizedError {
    case badFeed, badSignature, badDownload(String)
    var errorDescription: String? {
        switch self {
        case .badFeed: return "The release information couldn’t be read."
        case .badSignature: return "The download didn’t carry \(appName)’s signature, so it was deleted."
        case .badDownload(let why): return why
        }
    }
}

@MainActor
final class Updater {
    let repo: String?
    let feedURL: URL?
    let publicKey: Curve25519.Signing.PublicKey?
    let currentVersion: String
    private(set) var ready: ReadyUpdate?
    private var inFlight: Task<UpdateOutcome, Error>?
    private var timer: Timer?
    private let session: URLSession
    var onChange: (() -> Void)?

    var isEnabled: Bool { feedURL != nil && publicKey != nil }
    var isChecking: Bool { inFlight != nil }
    var releasesPage: URL? { repo.flatMap { URL(string: "https://github.com/\($0)/releases/latest") } }
    var automatic: Bool {
        get { UserDefaults.standard.object(forKey: "UpdateAutomatically") as? Bool ?? true }
        set { UserDefaults.standard.set(newValue, forKey: "UpdateAutomatically"); schedule() }
    }

    static var cacheDir: URL {
        #if SIGN_DEV
        // Test runs keep downloads beside their own store, away from the installed app's.
        if let dir = ProcessInfo.processInfo.environment["SIGN_DEBUG_STORE"] {
            return URL(fileURLWithPath: dir).appendingPathComponent("Updates", isDirectory: true)
        }
        #endif
        return FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("\(Bundle.main.bundleIdentifier ?? "SmartSign")/Updates", isDirectory: true)
    }

    init(env: [String: String]) {
        let info = Bundle.main.infoDictionary ?? [:]
        currentVersion = info["CFBundleShortVersionString"] as? String ?? "0"
        let repo = (info["SignUpdateRepo"] as? String).flatMap { $0.isEmpty ? nil : $0 }
        self.repo = repo
        var feed = repo.flatMap { URL(string: "https://github.com/\($0)/releases/latest/download/latest.json") }
        #if SIGN_DEV
        if let override = env["SIGN_UPDATE_FEED"] { feed = URL(string: override) }
        #endif
        feedURL = feed
        publicKey = (info["SignUpdatePublicKey"] as? String)
            .flatMap { Data(base64Encoded: $0) }
            .flatMap { try? Curve25519.Signing.PublicKey(rawRepresentation: $0) }
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 30
        config.httpAdditionalHeaders = ["User-Agent": "SmartSign/\(currentVersion)"]
        session = URLSession(configuration: config)
    }

    func start() {
        guard isEnabled else { return }
        removeLeftovers()
        schedule()
    }

    private func schedule() {
        timer?.invalidate()
        timer = nil
        guard isEnabled, automatic else { return }
        // Check shortly after launch, then every 6 hours while Sign stays open.
        DispatchQueue.main.asyncAfter(deadline: .now() + 4) { [weak self] in self?.backgroundCheck() }
        timer = Timer.scheduledTimer(withTimeInterval: 6 * 3600, repeats: true) { [weak self] _ in
            Task { @MainActor in self?.backgroundCheck() }
        }
    }

    private func backgroundCheck() {
        guard automatic, ready == nil, inFlight == nil else { return }
        Task { _ = try? await check() }
    }

    func check() async throws -> UpdateOutcome {
        if let ready { return .ready(ready) }
        if let inFlight { return try await inFlight.value }
        let task = Task { try await self.fetchNewer() }
        inFlight = task
        onChange?()
        defer {
            inFlight = nil
            onChange?()
        }
        return try await task.value
    }

    private func fetchNewer() async throws -> UpdateOutcome {
        guard let feedURL, let publicKey else { throw UpdateError.badFeed }
        let (data, response) = try await session.data(from: feedURL)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 200
        if status == 404 { return .upToDate(currentVersion) } // no release published yet
        guard (200..<300).contains(status),
              let manifest = try? JSONDecoder().decode(UpdateManifest.self, from: data)
        else { throw UpdateError.badFeed }
        guard Self.compare(manifest.version, currentVersion) == .orderedDescending else {
            return .upToDate(currentVersion)
        }
        let target = Bundle.main.bundleURL
        guard FileManager.default.isWritableFile(atPath: target.deletingLastPathComponent().path) else {
            return .manualOnly(manifest.version)
        }
        guard let zipURL = URL(string: manifest.url, relativeTo: feedURL)?.absoluteURL,
              zipURL.scheme == "https" || zipURL.scheme == feedURL.scheme
        else { throw UpdateError.badFeed }

        let (downloaded, zipResponse) = try await session.download(from: zipURL)
        let fm = FileManager.default
        defer { try? fm.removeItem(at: downloaded) }
        guard ((zipResponse as? HTTPURLResponse)?.statusCode ?? 200) == 200 else {
            throw UpdateError.badDownload("The new version couldn’t be downloaded.")
        }
        let zip = try Data(contentsOf: downloaded, options: .mappedIfSafe)
        guard let signature = Data(base64Encoded: manifest.signature),
              publicKey.isValidSignature(signature, for: zip)
        else { throw UpdateError.badSignature }

        try? fm.removeItem(at: Self.cacheDir)
        let dir = Self.cacheDir.appendingPathComponent(manifest.version, isDirectory: true)
        try fm.createDirectory(at: dir, withIntermediateDirectories: true)
        try await Self.run("/usr/bin/ditto", ["-x", "-k", downloaded.path, dir.path])
        guard let app = try fm.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil)
            .first(where: { $0.pathExtension == "app" })
        else { throw UpdateError.badDownload("The download has no app in it.") }
        let info = NSDictionary(contentsOf: app.appendingPathComponent("Contents/Info.plist"))
        guard info?["CFBundleIdentifier"] as? String == Bundle.main.bundleIdentifier,
              info?["CFBundleShortVersionString"] as? String == manifest.version
        else { throw UpdateError.badDownload("The download isn’t a \(appName) \(manifest.version) build.") }
        try await Self.run("/usr/bin/codesign", ["--verify", "--deep", "--strict", app.path])

        let update = ReadyUpdate(version: manifest.version, app: app)
        ready = update
        return .ready(update)
    }

    /// Puts the downloaded build where this copy of Sign lives. Runs as Sign quits.
    @discardableResult
    func installReady() -> Bool {
        guard let ready else { return false }
        let fm = FileManager.default
        let target = Bundle.main.bundleURL
        // Skip if a newer build is already in place, for example from the install script.
        let onDisk = NSDictionary(contentsOf: target.appendingPathComponent("Contents/Info.plist"))?["CFBundleShortVersionString"] as? String
        if let onDisk, Self.compare(ready.version, onDisk) != .orderedDescending { return false }
        // Rename the running copy aside (its open files stay valid), then move the new one in.
        let aside = target.deletingLastPathComponent()
            .appendingPathComponent(".SmartSign-replaced-\(UUID().uuidString).app")
        do {
            try fm.moveItem(at: target, to: aside)
            do {
                try fm.moveItem(at: ready.app, to: target)
            } catch {
                try? fm.moveItem(at: aside, to: target)
                throw error
            }
        } catch {
            NSLog("Sign: couldn’t install update %@: %@", ready.version, error.localizedDescription)
            return false
        }
        try? fm.removeItem(at: aside)
        try? fm.removeItem(at: Self.cacheDir)
        self.ready = nil
        return true
    }

    /// Opens the app at `app` once this process has exited.
    static func relaunch(_ app: URL) {
        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/bin/sh")
        p.arguments = ["-c", "while /bin/kill -0 \(getpid()) 2>/dev/null; do /bin/sleep 0.2; done; /usr/bin/open \"$0\"", app.path]
        try? p.run()
    }

    private func removeLeftovers() {
        let parent = Bundle.main.bundleURL.deletingLastPathComponent()
        let items = (try? FileManager.default.contentsOfDirectory(atPath: parent.path)) ?? []
        for name in items where name.hasPrefix(".SmartSign-replaced-") {
            try? FileManager.default.removeItem(at: parent.appendingPathComponent(name))
        }
    }

    nonisolated static func run(_ tool: String, _ args: [String]) async throws {
        try await withCheckedThrowingContinuation { (done: CheckedContinuation<Void, Error>) in
            let p = Process()
            p.executableURL = URL(fileURLWithPath: tool)
            p.arguments = args
            p.standardOutput = FileHandle.nullDevice
            p.standardError = FileHandle.nullDevice
            p.terminationHandler = { p in
                if p.terminationStatus == 0 { done.resume() }
                else { done.resume(throwing: UpdateError.badDownload("The new version didn’t pass its checks.")) }
            }
            do { try p.run() } catch { done.resume(throwing: error) }
        }
    }

    /// Compares versions like 1.2.0 and 1.3.0-beta.1. A pre-release sorts before its release.
    nonisolated static func compare(_ a: String, _ b: String) -> ComparisonResult {
        func split(_ v: String) -> ([Int], Bool) {
            let parts = v.split(separator: "-", maxSplits: 1)
            let nums = (parts.first ?? "").split(separator: ".").map { Int($0) ?? 0 }
            return (nums, parts.count > 1)
        }
        let (x, xPre) = split(a), (y, yPre) = split(b)
        for i in 0..<max(x.count, y.count) {
            let l = i < x.count ? x[i] : 0, r = i < y.count ? y[i] : 0
            if l != r { return l < r ? .orderedAscending : .orderedDescending }
        }
        if xPre != yPre { return xPre ? .orderedAscending : .orderedDescending }
        return .orderedSame
    }
}

final class DropWebView: WKWebView {
    var onDrop: (([URL]) -> Void)?
    /// The click that started a window drag from the page (there is no title bar to drag).
    var lastMouseDown: NSEvent?

    override func mouseDown(with event: NSEvent) {
        lastMouseDown = event
        super.mouseDown(with: event)
    }

    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

    override func performDragOperation(_ sender: NSDraggingInfo) -> Bool {
        let urls = sender.draggingPasteboard.readObjects(
            forClasses: [NSURL.self],
            options: [.urlReadingFileURLsOnly: true]
        ) as? [URL] ?? []
        if !urls.isEmpty { onDrop?(urls) }
        return super.performDragOperation(sender)
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate,
    WKScriptMessageHandlerWithReply, WKUIDelegate, WKNavigationDelegate
{
    var window: NSWindow!
    var webView: DropWebView!
    var pageLoaded = false
    var pendingOpen: [URL] = []
    var droppedPaths: [String: String] = [:]
    var dirty = false
    var store: [String: Any] = [:]
    /** The tabs that were open and where each one was, to open again at the next launch. The page writes it. */
    var session: [String: Any] = [:]
    /** The page stopped by itself (WebKit ran out of memory or crashed) and was loaded again. */
    var recovered = false
    let env = ProcessInfo.processInfo.environment
    lazy var updater = Updater(env: env)
    var updateItem: NSMenuItem?
    var autoUpdateItem: NSMenuItem?
    var defaultPDFItem: NSMenuItem?
    var relaunchAfterUpdate = false
    /** The person answered the save question, so closing goes ahead without asking again. */
    var closeApproved = false
    var termSource: DispatchSourceSignal?
    var shownUpdate: String?
    /** A file panel was built since launch; see warmFilePanels. */
    var panelsWarm = false
    /** A panel built while a button that opens one is held down, and when; see preparePanel. */
    var sparePanel: (panel: NSSavePanel, at: TimeInterval)?
    /** Draws scanned pages for the page view. */
    let pageDrawer = PageDrawer()
    /** When someone last clicked, typed, scrolled or moved the pointer in the app (seconds since startup). */
    var lastInput: TimeInterval = 0

    #if SIGN_DEV
    var debugMode: Bool { env["SIGN_DEBUG_SNAPSHOT"] != nil }
    /** Test runs skip the unsaved-changes questions, unless SIGN_DEBUG_PROMPTS asks for them. */
    var promptsOff: Bool { debugMode && env["SIGN_DEBUG_PROMPTS"] == nil }
    var shownAlert: NSAlert?
    #else
    let debugMode = false
    let promptsOff = false
    #endif

    /** The Mac's clipboard. Test runs have one of their own, so they never replace what someone copied. */
    lazy var clipboard: NSPasteboard = {
        #if SIGN_DEV
        if debugMode { return NSPasteboard(name: NSPasteboard.Name("SmartSignDebug-\(ProcessInfo.processInfo.processIdentifier)")) }
        #endif
        return .general
    }()

    lazy var storeURL: URL = {
        #if SIGN_DEV
        if let dir = env["SIGN_DEBUG_STORE"] { return URL(fileURLWithPath: dir).appendingPathComponent("store.json") }
        #endif
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        let dir = base.appendingPathComponent("Smart Sign", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appendingPathComponent("store.json")
    }()

    // MARK: Launch

    func applicationDidFinishLaunching(_ notification: Notification) {
        loadStore()
        buildMenu()
        updater.onChange = { [weak self] in self?.refreshUpdateUI() }
        updater.start()

        // `kill` quits like ⌘Q (unsaved-changes prompt, pending update installed).
        signal(SIGTERM, SIG_IGN)
        let term = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
        term.setEventHandler { NSApp.terminate(nil) }
        term.resume()
        termSource = term

        let content = WKUserContentController()
        content.addScriptMessageHandler(self, contentWorld: .page, name: "sign")
        for arg in CommandLine.arguments.dropFirst() where !arg.hasPrefix("-") {
            if FileManager.default.fileExists(atPath: arg) { pendingOpen.append(URL(fileURLWithPath: arg)) }
        }
        addBootScript(to: content)

        let config = WKWebViewConfiguration()
        config.userContentController = content
        config.websiteDataStore = .nonPersistent() // WebKit keeps nothing on disk
        // Scanned pages are drawn by Quartz (pages.swift).
        config.setURLSchemeHandler(pageDrawer, forURLScheme: PageDrawer.scheme)

        webView = DropWebView(frame: .zero, configuration: config)
        webView.uiDelegate = self
        webView.navigationDelegate = self
        webView.onDrop = { [weak self] urls in
            for url in urls { self?.droppedPaths[url.lastPathComponent] = url.path }
        }

        applyTheme(store["theme"] as? String ?? "system")
        // No title bar: the page runs to the top edge and keeps the window buttons.
        window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 1240, height: 840),
            styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
            backing: .buffered, defer: false
        )
        window.title = appName
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.isMovableByWindowBackground = false
        window.backgroundColor = NSColor(name: nil) { appearance in
            appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
                ? NSColor(srgbRed: 0.043, green: 0.051, blue: 0.071, alpha: 1) // #0b0d12
                : NSColor(srgbRed: 0.953, green: 0.957, blue: 0.965, alpha: 1) // #f3f4f6
        }
        webView.setValue(false, forKey: "drawsBackground")
        window.minSize = NSSize(width: 860, height: 560)
        window.contentView = webView
        window.delegate = self
        window.tabbingMode = .disallowed
        if debugMode {
            // Test runs all start alike: with room for a whole page, wherever the window was last.
            window.setContentSize(NSSize(width: 1400, height: 1000))
            window.center()
        } else {
            if !window.setFrameUsingName("SignMain") { window.center() }
            window.setFrameAutosaveName("SignMain")
        }
        #if SIGN_DEV
        // Test runs stay behind the windows in use; window captures work there too.
        let background = env["SIGN_DEBUG_BACKGROUND"] != nil
        #else
        let background = false
        #endif
        if background {
            #if SIGN_DEV
            // WebKit stops drawing hidden windows; keep it drawing so test captures are complete.
            let sel = NSSelectorFromString("_setWindowOcclusionDetectionEnabled:")
            if webView.responds(to: sel) {
                typealias Setter = @convention(c) (AnyObject, Selector, Bool) -> Void
                unsafeBitCast(webView.method(for: sel), to: Setter.self)(webView, sel, false)
            }
            #endif
            window.orderBack(nil)
        } else {
            window.makeKeyAndOrderFront(nil)
        }
        keepWindowButtonsPlaced()
        sending.start(self)
        #if SIGN_DEV
        if let path = env["SIGN_DEBUG_HITTEST"] { debugHitTest(to: path) }
        #endif

        loadPage()
        NSEvent.addLocalMonitorForEvents(
            matching: [.leftMouseDown, .rightMouseDown, .keyDown, .scrollWheel, .mouseMoved, .leftMouseDragged]
        ) { [weak self] event in
            self?.lastInput = event.timestamp
            return event
        }
        if !background { NSApp.activate(ignoringOtherApps: true) }
    }

    /// Hands the page what it needs before it draws: the settings, the tabs from last time, whether a file is
    /// about to open (that file shows, not the tab from last time) and whether it is starting over after a crash.
    func addBootScript(to content: WKUserContentController) {
        func json(_ value: [String: Any]) -> String {
            (try? JSONSerialization.data(withJSONObject: value)).flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
        }
        let boot = """
        window.__signStore = \(json(store));
        window.__signSession = \(json(session));
        window.__signLaunch = { files: \(!pendingOpen.isEmpty), recovered: \(recovered) };
        """
        content.addUserScript(WKUserScript(source: boot, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    }

    func loadPage() {
        guard let page = Bundle.main.url(forResource: "Sign", withExtension: "html") else { return }
        webView.loadFileURL(page, allowingReadAccessTo: page.deletingLastPathComponent())
    }

    /// The page's process stopped, which would leave an empty window. Load it again with the settings and tabs
    /// as they were last saved.
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        pageLoaded = false
        dirty = false // whatever wasn't saved went with the page
        shownUpdate = nil
        recovered = true
        let content = webView.configuration.userContentController
        content.removeAllUserScripts()
        addBootScript(to: content)
        loadPage()
    }

    func application(_ application: NSApplication, open urls: [URL]) {
        if pageLoaded { openInPage(urls) } else { pendingOpen.append(contentsOf: urls) }
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard dirty, !promptsOff, !closeApproved else { return .terminateNow }
        // Say no to this request, save on the next turn of the run loop (asking only if that
        // fails), then quit again. Asking from inside this callback, or from inside another
        // dialog's button (the update dialog's Restart Now), can leave the app stuck mid-quit.
        let relaunch = relaunchAfterUpdate
        relaunchAfterUpdate = false
        DispatchQueue.main.async { [self] in
            saveBeforeClosing(quitting: true) { [self] ok in
                guard ok else { return }
                closeApproved = true
                relaunchAfterUpdate = relaunch
                NSApp.terminate(nil)
            }
        }
        return .terminateCancel
    }

    func applicationWillTerminate(_ notification: Notification) {
        // A downloaded update goes in as Sign quits, so the next launch is the new version.
        if updater.installReady(), relaunchAfterUpdate { Updater.relaunch(Bundle.main.bundleURL) }
        sending.cleanUp()
        // Quit in the ordinary way: nothing went wrong while opening the last documents.
        if (session["tries"] as? Int ?? 0) != 0 {
            session["tries"] = 0
            saveSession()
        }
    }

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        guard dirty, !promptsOff, !closeApproved else { return true }
        DispatchQueue.main.async { [self] in
            saveBeforeClosing(quitting: false) { [self] ok in
                guard ok else { return }
                closeApproved = true
                window.close()
            }
        }
        return false
    }

    // MARK: Window buttons and appearance

    /// Centers the close, minimize and zoom buttons in the sidebar's 40 pt top row.
    /// AppKit lays the title bar out again on resize, so this runs after each change.
    var placingButtons = false

    func placeWindowButtons() {
        guard !placingButtons, !window.styleMask.contains(.fullScreen),
              let close = window.standardWindowButton(.closeButton),
              let mini = window.standardWindowButton(.miniaturizeButton),
              let zoom = window.standardWindowButton(.zoomButton),
              let container = close.superview?.superview else { return }
        placingButtons = true
        defer { placingButtons = false }
        let rowHeight: CGFloat = 40
        var frame = container.frame
        frame.size.height = rowHeight
        frame.origin.y = window.frame.height - rowHeight
        if container.frame != frame { container.frame = frame }
        let step: CGFloat = 20 // AppKit's spacing between the three buttons
        for (i, button) in [close, mini, zoom].enumerated() {
            let origin = NSPoint(x: 14 + CGFloat(i) * step, y: ((rowHeight - button.frame.height) / 2).rounded())
            if button.frame.origin != origin { button.setFrameOrigin(origin) }
        }
    }

    /// AppKit moves the buttons back whenever it lays out the title bar, so follow their frames.
    func keepWindowButtonsPlaced() {
        guard let close = window.standardWindowButton(.closeButton),
              let container = close.superview?.superview else { return }
        let views = [container] + [NSWindow.ButtonType.closeButton, .miniaturizeButton, .zoomButton]
            .compactMap { window.standardWindowButton($0) }
        for view in views {
            view.postsFrameChangedNotifications = true
            NotificationCenter.default.addObserver(
                forName: NSView.frameDidChangeNotification, object: view, queue: .main
            ) { [weak self] _ in self?.schedulePlaceWindowButtons() }
        }
        placeWindowButtons()
        schedulePlaceWindowButtons()
    }

    var placeScheduled = false

    /// Places the buttons once AppKit has finished its own layout pass.
    func schedulePlaceWindowButtons() {
        guard !placeScheduled else { return }
        placeScheduled = true
        DispatchQueue.main.async { [weak self] in
            self?.placeScheduled = false
            self?.placeWindowButtons()
        }
    }

    func windowDidResize(_ notification: Notification) { placeWindowButtons() }
    func windowDidEnterFullScreen(_ notification: Notification) { setFullScreenClass(true) }
    func windowDidExitFullScreen(_ notification: Notification) {
        setFullScreenClass(false)
        placeWindowButtons()
    }

    func setFullScreenClass(_ on: Bool) {
        webView.evaluateJavaScript("document.documentElement.classList.toggle('fullscreen', \(on))")
    }

    var theme = "system"
    var themeItems: [NSMenuItem] = []

    func applyTheme(_ value: String) {
        theme = ["light", "dark"].contains(value) ? value : "system"
        NSApp.appearance = theme == "light" ? NSAppearance(named: .aqua)
            : theme == "dark" ? NSAppearance(named: .darkAqua) : nil
        for item in themeItems { item.state = item.representedObject as? String == theme ? .on : .off }
    }

    /// Double-clicking the top of the window does what System Settings says for title bars.
    func titlebarDoubleClick() {
        let action = UserDefaults.standard.string(forKey: "AppleActionOnDoubleClick") ?? "Maximize"
        switch action {
        case "Minimize": window.performMiniaturize(nil)
        case "None": break
        default: window.performZoom(nil)
        }
    }

    /// Changes save as they are made, so closing first saves the last moment's work.
    /// Asks only when that save fails. Calls back with true to go ahead and close.
    func saveBeforeClosing(quitting: Bool, _ done: @escaping (Bool) -> Void) {
        saveAllInPage { [self] ok in
            if ok { return done(true) }
            let alert = NSAlert()
            alert.messageText = quitting ? "Quit without your latest changes?" : "Close without your latest changes?"
            alert.informativeText = "Smart Sign couldn’t save them. If you \(quitting ? "quit" : "close"), they’re lost."
            // Cancel comes first, so Return keeps the work.
            alert.addButton(withTitle: "Cancel")
            let lose = alert.addButton(withTitle: quitting ? "Quit Anyway" : "Close Anyway")
            lose.hasDestructiveAction = true
            alert.alertStyle = .warning
            #if SIGN_DEV
            shownAlert = alert
            #endif
            alert.beginSheetModal(for: window) { [self] response in
                guard response == .alertSecondButtonReturn else { return done(false) }
                dirty = false
                done(true)
            }
        }
    }

    /// Saves every changed tab in the page. The page shows what went wrong if it can't.
    func saveAllInPage(_ done: @escaping (Bool) -> Void) {
        webView.callAsyncJavaScript(
            "return window.signApp ? await window.signApp.saveAll() : true",
            arguments: [:], in: nil, in: .page
        ) { [self] result in
            let ok = (try? result.get()) as? Bool ?? false
            if ok { dirty = false }
            done(ok)
        }
    }

    /// Where the app keeps its copy of a document. Ids are made by the page; anything else is refused.
    func docDir(_ id: Any?) -> URL? {
        guard let id = id as? String, id.range(of: "^[a-z0-9-]{4,64}$", options: .regularExpression) != nil else { return nil }
        return storeURL.deletingLastPathComponent()
            .appendingPathComponent("Documents", isDirectory: true)
            .appendingPathComponent(id, isDirectory: true)
    }

    /// Copies are read, written and deleted one at a time, in the order asked, so a read never
    /// sees half of a write.
    static let docQueue = DispatchQueue(label: "smart-sign.documents", qos: .userInitiated)

    /// Writes a document's copy in one step: both files go into a new folder that then takes the
    /// old folder's place. A write that fails or is cut short leaves the previous complete copy.
    static func writeDoc(_ dir: URL, pdf: Data?, state: String) throws {
        let fm = FileManager.default
        let parent = dir.deletingLastPathComponent()
        try fm.createDirectory(at: parent, withIntermediateDirectories: true)
        // Ids never start with a dot, so this can't be taken for a copy.
        let temp = parent.appendingPathComponent(".\(dir.lastPathComponent)-\(UUID().uuidString)", isDirectory: true)
        try fm.createDirectory(at: temp, withIntermediateDirectories: false)
        defer { try? fm.removeItem(at: temp) }
        let pdfURL = temp.appendingPathComponent("document.pdf")
        if let pdf { try pdf.write(to: pdfURL) }
        // Unchanged pages: a copy of the last ones, which APFS makes without copying the bytes.
        else { try fm.copyItem(at: dir.appendingPathComponent("document.pdf"), to: pdfURL) }
        try Data(state.utf8).write(to: temp.appendingPathComponent("state.json"))
        if fm.fileExists(atPath: dir.path) { _ = try fm.replaceItemAt(dir, withItemAt: temp) }
        else { try fm.moveItem(at: temp, to: dir) }
    }

    // MARK: Pasting onto the page

    /// What is on the clipboard, for pasting onto a page: a picture (as PNG or JPEG bytes) or plain text.
    func readPasteboard() -> [String: Any] {
        let board = clipboard
        let pictureExts: Set<String> = ["png", "jpg", "jpeg", "heic", "heif", "gif", "tif", "tiff", "webp", "bmp"]
        if let urls = board.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL],
           let file = urls.first(where: { pictureExts.contains($0.pathExtension.lowercased()) }),
           let data = try? Data(contentsOf: file) {
            return ["image": data.base64EncodedString(), "name": file.lastPathComponent]
        }
        if let data = board.data(forType: .png) {
            return ["image": data.base64EncodedString(), "name": "Pasted picture.png"]
        }
        if let data = board.data(forType: NSPasteboard.PasteboardType("public.jpeg")) {
            return ["image": data.base64EncodedString(), "name": "Pasted picture.jpg"]
        }
        if board.canReadObject(forClasses: [NSImage.self], options: nil),
           board.types?.contains(where: { $0 == .tiff || $0.rawValue.hasPrefix("public.") && $0.rawValue.contains("image") }) == true,
           let image = NSImage(pasteboard: board), let tiff = image.tiffRepresentation,
           let rep = NSBitmapImageRep(data: tiff), let png = rep.representation(using: .png, properties: [:]) {
            return ["image": png.base64EncodedString(), "name": "Pasted picture.png"]
        }
        if let text = board.string(forType: .string), !text.isEmpty {
            return ["text": text]
        }
        return [:]
    }

    /// Copy and Paste go to the page first: it copies a picked PDF picture, and pastes pictures and
    /// text onto the page. In a text field, or with text selected, they work as usual.
    @objc func menuCopy() { editAction("copyHere", #selector(NSText.copy(_:))) }
    @objc func menuPaste() { editAction("pasteHere", #selector(NSText.paste(_:))) }
    func editAction(_ hook: String, _ fallback: Selector) {
        webView.evaluateJavaScript("!!(window.signApp && window.signApp.\(hook) && window.signApp.\(hook)())") { result, _ in
            if (result as? Bool) == true { return }
            NSApp.sendAction(fallback, to: nil, from: nil)
        }
    }

    // MARK: Default app for PDFs

    func isDefaultPDFApp() -> Bool {
        guard let current = NSWorkspace.shared.urlForApplication(toOpen: .pdf) else { return false }
        return current.standardizedFileURL.resolvingSymlinksInPath() == Bundle.main.bundleURL.standardizedFileURL.resolvingSymlinksInPath()
    }

    /// Asks macOS to open PDFs with this app. macOS may ask the person to confirm.
    func makeDefaultPDFApp(_ done: @escaping (Bool, String?) -> Void) {
        NSWorkspace.shared.setDefaultApplication(at: Bundle.main.bundleURL, toOpen: .pdf) { [weak self] error in
            DispatchQueue.main.async {
                let ok = self?.isDefaultPDFApp() ?? false
                self?.defaultPDFItem?.state = ok ? .on : .off
                done(ok, ok ? nil : (error?.localizedDescription ?? "macOS kept the current app."))
            }
        }
    }

    @objc func menuMakeDefault() {
        if isDefaultPDFApp() { return }
        makeDefaultPDFApp { [weak self] ok, _ in
            if ok { self?.command("pdfDefaultChanged") }
        }
    }

    // MARK: Storage

    func loadStore() {
        // Folders left by a write that was cut short (the app quit or the Mac lost power).
        let docs = storeURL.deletingLastPathComponent().appendingPathComponent("Documents", isDirectory: true)
        Self.docQueue.async {
            let fm = FileManager.default
            for name in (try? fm.contentsOfDirectory(atPath: docs.path)) ?? [] where name.hasPrefix(".") && name.contains("-") {
                var isDir: ObjCBool = false
                let url = docs.appendingPathComponent(name)
                if fm.fileExists(atPath: url.path, isDirectory: &isDir), isDir.boolValue { try? fm.removeItem(at: url) }
            }
        }
        func read(_ url: URL) -> [String: Any]? {
            (try? Data(contentsOf: url)).flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
        }
        store = read(storeURL) ?? [:]
        session = read(sessionURL) ?? [:]
    }

    /// Apart from the settings, which hold the signatures: this is small and is written each time scrolling pauses.
    var sessionURL: URL { storeURL.deletingLastPathComponent().appendingPathComponent("session.json") }

    @discardableResult
    func saveSession() -> Bool {
        guard let data = try? JSONSerialization.data(withJSONObject: session) else { return false }
        return (try? data.write(to: sessionURL, options: .atomic)) != nil
    }

    /// Writes the settings. Returns why it couldn't, so the page can say so.
    @discardableResult
    func saveStore() -> String? {
        do {
            let data = try JSONSerialization.data(withJSONObject: store, options: [.prettyPrinted])
            try data.write(to: storeURL, options: .atomic)
            return nil
        } catch {
            return error.localizedDescription
        }
    }

    // MARK: Messages from the page

    func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage,
        replyHandler: @escaping (Any?, String?) -> Void
    ) {
        guard let body = message.body as? [String: Any], let cmd = body["cmd"] as? String else {
            replyHandler(nil, "Bad message"); return
        }
        switch cmd {
        case "set":
            guard let key = body["key"] as? String else { replyHandler(nil, "Missing key"); return }
            if let value = body["value"], !(value is NSNull) { store[key] = value } else { store.removeValue(forKey: key) }
            if let error = saveStore() { replyHandler(["error": error], nil) } else { replyHandler(true, nil) }

        // The open tabs, for the next launch.
        case "session":
            session = body["value"] as? [String: Any] ?? [:]
            replyHandler(saveSession(), nil)

        case "open":
            mark("received")
            let kinds = body["kinds"] as? [String] ?? ["pdf", "image"]
            let multiple = body["multiple"] as? Bool ?? true
            #if SIGN_DEV
            // Test runs pick these files (paths separated by colons) without a panel.
            if let paths = env["SIGN_DEBUG_PICK"] {
                Self.send(paths.split(separator: ":").map { URL(fileURLWithPath: String($0)) }, to: replyHandler); return
            }
            #endif
            present(NSOpenPanel.self, setUp: { panel in
                panel.allowedContentTypes = (kinds.contains("pdf") ? [UTType.pdf] : []) + (kinds.contains("image") ? [.png, .jpeg] : [])
                    + (kinds.contains("picture") ? [.image] : [])
                panel.allowsMultipleSelection = multiple
            }) { urls in
                guard let urls else { replyHandler(nil, nil); return }
                Self.send(urls, to: replyHandler)
            }

        case "pickSave":
            mark("received")
            pickSave(body, replyHandler)

        case "writeTo":
            writeTo(body, replyHandler)

        case "compress":
            guard let b64 = body["data"] as? String, let data = Data(base64Encoded: b64) else {
                replyHandler(["error": "Nothing to compress."], nil); return
            }
            let level = body["level"] as? String ?? "balanced"
            DispatchQueue.global(qos: .userInitiated).async {
                let reply: [String: Any]
                do {
                    reply = ["data": try PDFTools.compress(data, level: level).base64EncodedString()]
                } catch {
                    reply = ["error": error.localizedDescription]
                }
                DispatchQueue.main.async { replyHandler(reply, nil) }
            }

        // A password-protected PDF, unlocked with the password the person typed. Answers {data} with
        // a copy that has no password, or {error: "wrong"}. Nothing is written to disk here.
        case "unlockPdf":
            guard let b64 = body["data"] as? String, let data = Data(base64Encoded: b64), let password = body["password"] as? String else {
                replyHandler(["error": "Nothing to unlock."], nil); return
            }
            DispatchQueue.global(qos: .userInitiated).async {
                let reply: [String: Any]
                do {
                    reply = ["data": try PDFTools.unlock(data, password: password).base64EncodedString()]
                } catch is PDFTools.WrongPassword {
                    reply = ["error": "wrong"]
                } catch {
                    reply = ["error": error.localizedDescription]
                }
                DispatchQueue.main.async { replyHandler(reply, nil) }
            }

        case "convert":
            mark("received")
            let types = PDFTools.convertTypes(body["types"] as? [String] ?? [])
            #if SIGN_DEV
            if let paths = env["SIGN_DEBUG_PICK"] {
                PDFTools.convert(paths.split(separator: ":").map { URL(fileURLWithPath: String($0)) }) { replyHandler($0, nil) }
                return
            }
            #endif
            present(NSOpenPanel.self, setUp: { panel in
                panel.allowedContentTypes = types
                panel.allowsMultipleSelection = true
                panel.message = "Choose images or documents to turn into PDFs."
                panel.prompt = "Convert"
            }) { urls in
                guard let urls else { replyHandler(nil, nil); return }
                PDFTools.convert(urls) { replyHandler($0, nil) }
            }

        #if SIGN_DEV
        // Timing marks for panel tests; reading them starts the stall meter and clears both.
        case "debugMarks":
            replyHandler(["marks": panelMarks, "stall": worstStall], nil)
            panelMarks = []
            worstStall = 0
            if heartbeat == nil {
                var last = ProcessInfo.processInfo.systemUptime
                let beat = Timer(timeInterval: 0.002, repeats: true) { [weak self] _ in
                    let now = ProcessInfo.processInfo.systemUptime
                    self?.worstStall = max(self?.worstStall ?? 0, (now - last) * 1000)
                    last = now
                }
                RunLoop.main.add(beat, forMode: .common)
                heartbeat = beat
            }
        #endif

        case "warmPanels":
            warmFilePanels()
            replyHandler(true, nil)

        case "preparePanel":
            mark("received")
            // Saving several files asks for a folder, which an open panel does.
            preparePanel(body["kind"] as? String == "save" ? NSSavePanel.self : NSOpenPanel.self)
            replyHandler(true, nil)

        case "closeWindow":
            window.performClose(nil)
            replyHandler(true, nil)

        case "copyImage":
            guard let b64 = body["data"] as? String, let data = Data(base64Encoded: b64) else {
                replyHandler(false, nil); return
            }
            let board = clipboard
            board.clearContents()
            if let image = NSImage(data: data) {
                board.writeObjects([image])
            }
            board.setData(data, forType: .png)
            replyHandler(true, nil)

        case "readPasteboard":
            replyHandler(readPasteboard(), nil)

        // The menu bar from the page's command list: the menus when they change, and enabled states and ticks.
        case "menu":
            if let menus = body["menus"] as? [[String: Any]] { buildPageMenu(menus) }
            if let state = body["state"] as? [String: Any] { applyMenuState(state) }
            replyHandler(true, nil)

        // Plain text for the clipboard, from copying text items on the page.
        case "copyText":
            let board = clipboard
            board.clearContents()
            board.setString(body["text"] as? String ?? "", forType: .string)
            replyHandler(true, nil)

        case "pdfDefault":
            replyHandler(isDefaultPDFApp(), nil)

        case "makePdfDefault":
            makeDefaultPDFApp { ok, error in replyHandler(["ok": ok, "error": error ?? ""], nil) }

        case "reveal":
            // False when the file is gone, so the page can say so instead of doing nothing.
            guard let path = body["path"] as? String, FileManager.default.fileExists(atPath: path) else { replyHandler(false, nil); return }
            NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: path)])
            replyHandler(true, nil)

        case "droppedPath":
            let name = body["name"] as? String ?? ""
            replyHandler(droppedPaths[name], nil)

        case "dirty":
            // Not shown in the close button: changes save within a second, so the dot would only blink.
            dirty = body["value"] as? Bool ?? false
            replyHandler(true, nil)

        case "doc":
            let name = body["name"] as? String ?? ""
            let path = body["path"] as? String ?? ""
            window.title = name.isEmpty ? appName : name
            window.representedURL = path.isEmpty ? nil : URL(fileURLWithPath: path)
            if !path.isEmpty { NSDocumentController.shared.noteNewRecentDocumentURL(URL(fileURLWithPath: path)) }
            replyHandler(true, nil)

        case "dragWindow":
            // Only for the click that is still held down: a stale event would make the window jump.
            if let down = webView.lastMouseDown, NSEvent.pressedMouseButtons & 1 == 1,
               ProcessInfo.processInfo.systemUptime - down.timestamp < 2 {
                window.performDrag(with: down)
            }
            replyHandler(true, nil)

        case "titlebarDoubleClick":
            titlebarDoubleClick()
            replyHandler(true, nil)

        case "theme":
            applyTheme(body["value"] as? String ?? "system")
            replyHandler(true, nil)

        case "appInfo":
            replyHandler(["version": updater.currentVersion, "updates": updater.isEnabled, "autoUpdate": updater.automatic], nil)

        // Settings: download updates in the background, or only when asked.
        case "setAutoUpdate":
            updater.automatic = body["on"] as? Bool ?? true
            refreshUpdateUI()
            replyHandler(updater.automatic, nil)

        case "checkUpdates":
            Task { @MainActor in
                do {
                    switch try await updater.check() {
                    case .upToDate(let v): replyHandler(["status": "upToDate", "version": v], nil)
                    case .ready(let u): replyHandler(["status": "ready", "version": u.version], nil)
                    case .manualOnly(let v): replyHandler(["status": "manual", "version": v], nil)
                    }
                } catch {
                    replyHandler(["status": "error", "error": error.localizedDescription], nil)
                }
            }

        // From the page shown when this Mac's WebKit is too old to draw the app (web/index.html).
        case "softwareUpdate":
            if let url = URL(string: "x-apple.systempreferences:com.apple.preferences.softwareupdate") {
                NSWorkspace.shared.open(url)
            }
            replyHandler(true, nil)

        // Links from the About and Settings dialogs. Only the project's own pages open.
        case "openLink":
            if let s = body["url"] as? String, let url = URL(string: s), url.scheme == "https",
               ["github.com", "gab-cat.github.io"].contains(url.host ?? ""),
               url.host == "gab-cat.github.io" || url.path.hasPrefix("/gab-cat") {
                NSWorkspace.shared.open(url)
                replyHandler(true, nil)
            } else {
                replyHandler(false, nil)
            }

        case "openReleases":
            if let page = updater.releasesPage { NSWorkspace.shared.open(page) }
            replyHandler(true, nil)

        // The app keeps its own copy of each document it opens, with the items placed on it, so a
        // document can be opened again with everything still editable.
        case "docWrite":
            guard let dir = docDir(body["id"]), let state = body["state"] as? String else {
                replyHandler(["error": "Bad document."], nil); return
            }
            let pdf = (body["pdf"] as? String).flatMap { Data(base64Encoded: $0) }
            Self.docQueue.async {
                do {
                    try Self.writeDoc(dir, pdf: pdf, state: state)
                    DispatchQueue.main.async { replyHandler(true, nil) }
                } catch {
                    DispatchQueue.main.async { replyHandler(["error": error.localizedDescription], nil) }
                }
            }

        // Null when there is no copy. A copy that is there but can't be read is an error, so the
        // page keeps it in Files and can try again.
        case "docRead":
            guard let dir = docDir(body["id"]) else { replyHandler(nil, nil); return }
            Self.docQueue.async {
                let pdfURL = dir.appendingPathComponent("document.pdf"), stateURL = dir.appendingPathComponent("state.json")
                let fm = FileManager.default
                guard fm.fileExists(atPath: pdfURL.path) || fm.fileExists(atPath: stateURL.path) else {
                    DispatchQueue.main.async { replyHandler(nil, nil) }
                    return
                }
                do {
                    let pdf = try Data(contentsOf: pdfURL).base64EncodedString()
                    guard let state = String(data: try Data(contentsOf: stateURL), encoding: .utf8) else {
                        throw CocoaError(.fileReadInapplicableStringEncoding)
                    }
                    DispatchQueue.main.async { replyHandler(["pdf": pdf, "state": state], nil) }
                } catch {
                    DispatchQueue.main.async { replyHandler(nil, error.localizedDescription) }
                }
            }

        // A file from Recent. Only PDFs and pictures, the kinds the app opens. A preview (a picture
        // in Files) only looks, so it isn't added to the Mac's recent documents.
        case "readFile":
            let path = body["path"] as? String ?? ""
            let url = URL(fileURLWithPath: path)
            guard !path.isEmpty, ["pdf", "png", "jpg", "jpeg"].contains(url.pathExtension.lowercased()),
                  FileManager.default.isReadableFile(atPath: path) else { replyHandler(nil, nil); return }
            if body["preview"] as? Bool != true { NSDocumentController.shared.noteNewRecentDocumentURL(url) }
            DispatchQueue.global(qos: .userInitiated).async {
                let file = Self.payload(for: url)
                DispatchQueue.main.async { replyHandler(file, nil) }
            }

        case "docDelete":
            // A copy that can't be deleted is reported, so Files can keep it and say so.
            guard let dir = docDir(body["id"]) else { replyHandler(true, nil); return }
            Self.docQueue.async {
                var failure: String?
                if FileManager.default.fileExists(atPath: dir.path) {
                    do { try FileManager.default.removeItem(at: dir) } catch { failure = error.localizedDescription }
                }
                DispatchQueue.main.async { if let failure { replyHandler(nil, failure) } else { replyHandler(true, nil) } }
            }

        case "installUpdate":
            DispatchQueue.main.async { [self] in
                restartToUpdate()
                replyHandler(false, nil) // still running: the person kept their unsaved changes
            }

        // Share, Print, dragging a file out, Import from iPhone or iPad and Export with a password. See Sending.
        case "share", "printPdf", "dragFile", "importDevice", "writeProtected":
            sending.handle(cmd, body, replyHandler)

        #if SIGN_DEV
        case "debugSending", "debugImport", "debugService":
            sending.debug(cmd, body, replyHandler)
        #endif

        #if SIGN_DEV
        // The Mac's recent documents for this app, so a test can tell an open from a preview.
        case "debugRecents":
            replyHandler(NSDocumentController.shared.recentDocumentURLs.map(\.path), nil)

        case "debugWrite":
            if let out = env["SIGN_DEBUG_OUT"], let b64 = body["data"] as? String, let data = Data(base64Encoded: b64) {
                try? data.write(to: URL(fileURLWithPath: out))
            }
            replyHandler(true, nil)

        case "debugCheckUpdate":
            Task { @MainActor in
                do {
                    switch try await updater.check() {
                    case .upToDate(let v): replyHandler("upToDate \(v)", nil)
                    case .ready(let u): replyHandler("ready \(u.version)", nil)
                    case .manualOnly(let v): replyHandler("manualOnly \(v)", nil)
                    }
                } catch {
                    replyHandler("error \(error.localizedDescription)", nil)
                }
            }

        // Saves what the page shows, once it has settled, as <name>.png in the SIGN_DEBUG_SHOTS folder. One launch can
        // take any number of these.
        case "debugSnapshot":
            guard let dir = env["SIGN_DEBUG_SHOTS"], let name = body["name"] as? String else { replyHandler(false, nil); return }
            whenSettled(limit: 1500) { [self] in
                snapshot(to: URL(fileURLWithPath: dir).appendingPathComponent(name + ".png").path) { replyHandler($0, nil) }
            }

        // Resizes the window, no smaller than a person could make it.
        case "debugSize":
            let w = max(body["w"] as? Double ?? 1240, window.minSize.width), h = max(body["h"] as? Double ?? 840, window.minSize.height)
            window.setFrame(NSRect(x: window.frame.minX, y: window.frame.maxY - h, width: w, height: h), display: true)
            whenSettled(limit: 500) { replyHandler([w, h], nil) }

        // Stops the page's own process, as WebKit does when it runs out of memory.
        case "debugKillPage":
            replyHandler(true, nil)
            if let pid = webView.value(forKey: "_webProcessIdentifier") as? Int32, pid > 0 { kill(pid, SIGKILL) }

        // Quitting with unsaved changes, the way ⌘Q does, or from a dialog's button the way the
        // update dialog's Restart Now does.
        case "debugTerminate":
            if body["fromSheet"] as? Bool == true {
                let alert = NSAlert()
                alert.messageText = "Test update dialog"
                alert.addButton(withTitle: "Restart Now")
                alert.addButton(withTitle: "Later")
                shownAlert = alert
                alert.beginSheetModal(for: window) { response in
                    if response == .alertFirstButtonReturn { NSApp.terminate(nil) }
                }
            } else {
                DispatchQueue.main.async { NSApp.terminate(nil) }
            }
            replyHandler(true, nil)

        // A real mouse click on the page at (x, y) in page pixels, through AppKit like a person's.
        // A drag from (x, y) to (x2, y2) with real mouse events, over about 400 ms.
        case "debugDrag":
            func spot(_ x: Double, _ y: Double) -> NSPoint {
                webView.convert(NSPoint(x: x, y: webView.isFlipped ? y : webView.bounds.height - y), to: nil)
            }
            let x = body["x"] as? Double ?? 0, y = body["y"] as? Double ?? 0
            let x2 = body["x2"] as? Double ?? 0, y2 = body["y2"] as? Double ?? 0
            func event(_ type: NSEvent.EventType, _ at: NSPoint) -> NSEvent? {
                NSEvent.mouseEvent(with: type, location: at, modifierFlags: body["shift"] as? Bool == true ? .shift : [], timestamp: ProcessInfo.processInfo.systemUptime,
                                   windowNumber: window.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: type == .leftMouseUp ? 0 : 1)
            }
            if let down = event(.leftMouseDown, spot(x, y)) { webView.mouseDown(with: down) }
            let steps = 12
            for k in 1...steps {
                let t = Double(k) / Double(steps)
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.03 * Double(k)) { [self] in
                    if let e = event(.leftMouseDragged, spot(x + (x2 - x) * t, y + (y2 - y) * t)) { webView.mouseDragged(with: e) }
                }
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.03 * Double(steps) + 0.05) { [self] in
                if let up = event(.leftMouseUp, spot(x2, y2)) { webView.mouseUp(with: up) }
                replyHandler(true, nil)
            }

        case "debugClick":
            let x = body["x"] as? Double ?? 0, y = body["y"] as? Double ?? 0
            let clicks = body["clicks"] as? Int ?? 1
            let local = NSPoint(x: x, y: webView.isFlipped ? y : webView.bounds.height - y)
            let at = webView.convert(local, to: nil)
            func event(_ type: NSEvent.EventType, _ count: Int = 1) -> NSEvent? {
                NSEvent.mouseEvent(with: type, location: at, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                                   windowNumber: window.windowNumber, context: nil, eventNumber: 0, clickCount: count, pressure: type == .leftMouseDown ? 1 : 0)
            }
            if clicks == 2 {
                if let d = event(.leftMouseDown, 1) { webView.mouseDown(with: d) }
                if let u = event(.leftMouseUp, 1) { webView.mouseUp(with: u) }
                if let d = event(.leftMouseDown, 2) { webView.mouseDown(with: d) }
                if let u = event(.leftMouseUp, 2) { webView.mouseUp(with: u) }
                replyHandler(true, nil)
                return
            }
            if let move = NSEvent.mouseEvent(with: .mouseMoved, location: at, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                                             windowNumber: window.windowNumber, context: nil, eventNumber: 0, clickCount: 0, pressure: 0) {
                webView.mouseMoved(with: move)
            }
            // clicks 0 only moves the pointer there.
            if clicks == 0 { replyHandler(true, nil); return }
            // "hover" rests the pointer there first and "hold" keeps the button down, both in ms.
            let hover = (body["hover"] as? Double ?? 0) / 1000, hold = (body["hold"] as? Double ?? 70) / 1000
            DispatchQueue.main.asyncAfter(deadline: .now() + hover) { [self] in
                if let down = event(.leftMouseDown) { webView.mouseDown(with: down) }
                DispatchQueue.main.asyncAfter(deadline: .now() + hold) { [self] in
                    if let up = event(.leftMouseUp) { webView.mouseUp(with: up) }
                    replyHandler(true, nil)
                }
            }

        case "debugSheet":
            if let sheet = window.attachedSheet, let alert = shownAlert, alert.window == sheet {
                replyHandler(["title": alert.messageText, "buttons": alert.buttons.map(\.title)], nil)
            } else {
                replyHandler(window.attachedSheet == nil ? nil : ["title": "(another sheet)"], nil)
            }

        case "debugPress":
            let title = body["title"] as? String ?? ""
            if let sheet = window.attachedSheet, let alert = shownAlert, alert.window == sheet,
               let button = alert.buttons.first(where: { $0.title == title }) {
                button.performClick(nil)
                replyHandler(true, nil)
            } else {
                replyHandler(false, nil)
            }

        // The menu bar as built: titles, key equivalents, enabled states and ticks.
        case "debugMenu":
            func dump(_ menu: NSMenu) -> [[String: Any]] {
                menu.items.map { i in
                    if i.isSeparatorItem { return ["sep": true] }
                    var d: [String: Any] = ["title": i.title, "key": i.keyEquivalent, "state": i.state == .on]
                    var mods: [String] = []
                    if i.keyEquivalentModifierMask.contains(.command) { mods.append("cmd") }
                    if i.keyEquivalentModifierMask.contains(.shift) { mods.append("shift") }
                    if i.keyEquivalentModifierMask.contains(.control) { mods.append("ctrl") }
                    if i.keyEquivalentModifierMask.contains(.option) { mods.append("opt") }
                    d["mods"] = mods.joined(separator: " ")
                    d["enabled"] = i.action == #selector(menuRun(_:)) ? pageItemEnabled(i) : true
                    if let hint = menuKeys.hints[i] { d["hint"] = hint }
                    if let id = i.representedObject as? String { d["id"] = id }
                    if let sub = i.submenu { d["items"] = dump(sub) }
                    return d
                }
            }
            replyHandler(NSApp.mainMenu.map(dump) ?? [], nil)

        // What a menu shows while open: opens it to the delegate as AppKit does, reads it, then closes it.
        case "debugMenuOpen":
            let title = body["title"] as? String ?? ""
            guard let menu = NSApp.mainMenu?.items.first(where: { $0.submenu?.title == title })?.submenu else { replyHandler(nil, "No such menu"); return }
            menu.delegate?.menuWillOpen?(menu)
            let shown = menu.items.filter { !$0.isSeparatorItem }.map { ["title": $0.title, "key": $0.keyEquivalent] }
            menu.delegate?.menuDidClose?(menu)
            DispatchQueue.main.async { replyHandler(["open": shown, "closed": menu.items.filter { !$0.isSeparatorItem }.map { ["title": $0.title, "key": $0.keyEquivalent] }], nil) }

        // A real key press through AppKit, menu bar first, as a person's would go.
        case "debugKey":
            let chars = body["chars"] as? String ?? ""
            let mods = body["mods"] as? String ?? ""
            var flags: NSEvent.ModifierFlags = []
            if mods.contains("cmd") { flags.insert(.command) }
            if mods.contains("shift") { flags.insert(.shift) }
            if mods.contains("ctrl") { flags.insert(.control) }
            if mods.contains("opt") { flags.insert(.option) }
            let code = UInt16(body["code"] as? Int ?? 0)
            for type in [NSEvent.EventType.keyDown, .keyUp] {
                if let e = NSEvent.keyEvent(with: type, location: .zero, modifierFlags: flags, timestamp: ProcessInfo.processInfo.systemUptime,
                                            windowNumber: window.windowNumber, context: nil, characters: chars,
                                            charactersIgnoringModifiers: body["plain"] as? String ?? chars, isARepeat: false, keyCode: code) {
                    NSApp.sendEvent(e)
                }
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) { replyHandler(true, nil) }

        // A real right-click on the page at (x, y) in page pixels.
        case "debugRightClick":
            let x = body["x"] as? Double ?? 0, y = body["y"] as? Double ?? 0
            let at = webView.convert(NSPoint(x: x, y: webView.isFlipped ? y : webView.bounds.height - y), to: nil)
            for type in [NSEvent.EventType.rightMouseDown, .rightMouseUp] {
                if let e = NSEvent.mouseEvent(with: type, location: at, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                                              windowNumber: window.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: type == .rightMouseDown ? 1 : 0) {
                    if type == .rightMouseDown { webView.rightMouseDown(with: e) } else { webView.rightMouseUp(with: e) }
                }
            }
            replyHandler(true, nil)

        // Picks a menu bar item by its path of titles, as a click would.
        case "debugMenuPick":
            let path = body["path"] as? [String] ?? []
            var menu = NSApp.mainMenu
            var found: (NSMenu, Int)?
            for (k, title) in path.enumerated() {
                guard let m = menu else { break }
                let idx = k == 0 ? m.items.firstIndex { $0.submenu?.title == title } : m.indexOfItem(withTitle: title)
                guard let i = idx, i >= 0 else { break }
                if k == path.count - 1 { found = (m, i) } else { menu = m.items[i].submenu }
            }
            if let (m, i) = found {
                m.update()
                let ok = m.items[i].isEnabled
                if ok { m.performActionForItem(at: i) }
                replyHandler(ok, nil)
            } else {
                replyHandler(nil, "No such item")
            }

        case "debugQuit":
            relaunchAfterUpdate = body["relaunch"] as? Bool ?? false
            dirty = false
            replyHandler(true, nil)
            DispatchQueue.main.async { NSApp.terminate(nil) }
        #endif

        default:
            replyHandler(nil, "Unknown command")
        }
    }

    /// Reads the chosen files and hands them to the page. Reading and encoding a large PDF takes a moment, so it
    /// happens off the main thread and the app keeps drawing meanwhile.
    /// Files that cannot be read are named in "failed", so the page can say so instead of looking cancelled.
    nonisolated static func send(_ urls: [URL], to replyHandler: @escaping (Any?, String?) -> Void) {
        DispatchQueue.global(qos: .userInitiated).async {
            var files: [[String: Any]] = []
            var failed: [String] = []
            for url in urls {
                if let file = payload(for: url) { files.append(file) } else { failed.append(url.lastPathComponent) }
            }
            DispatchQueue.main.async { replyHandler(["files": files, "failed": failed], nil) }
        }
    }

    nonisolated static func payload(for url: URL) -> [String: Any]? {
        guard let data = try? Data(contentsOf: url) else { return nil }
        return ["data": data.base64EncodedString(), "name": url.lastPathComponent, "path": url.path]
    }

    /// Opens files in tabs, one tab each.
    func openInPage(_ urls: [URL]) {
        DispatchQueue.global(qos: .userInitiated).async {
            let list = urls.compactMap(Self.payload(for:))
            guard !list.isEmpty, let json = try? JSONSerialization.data(withJSONObject: list),
                  let str = String(data: json, encoding: .utf8) else { return }
            DispatchQueue.main.async { [weak self] in
                self?.webView.evaluateJavaScript("window.signApp && window.signApp.openPayload(\(str))")
            }
        }
    }

    func command(_ name: String) {
        webView.evaluateJavaScript("window.signApp && window.signApp.command('\(name)')")
    }

    // MARK: Web view

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        pageLoaded = true
        if !pendingOpen.isEmpty { openInPage(pendingOpen) }
        pendingOpen.removeAll()
        refreshUpdateUI()
        if debugMode { runDebug() }
    }

    // Local only: the page may load bundled files, never anything from the network.
    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        let scheme = navigationAction.request.url?.scheme ?? ""
        decisionHandler(["file", "about", "blob", "data"].contains(scheme) ? .allow : .cancel)
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptConfirmPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping (Bool) -> Void
    ) {
        let alert = NSAlert()
        alert.messageText = message
        alert.addButton(withTitle: "OK")
        alert.addButton(withTitle: "Cancel")
        completionHandler(alert.runModal() == .alertFirstButtonReturn)
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptAlertPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping () -> Void
    ) {
        let alert = NSAlert()
        alert.messageText = message
        alert.runModal()
        completionHandler()
    }

    func webView(
        _ webView: WKWebView,
        runOpenPanelWith parameters: WKOpenPanelParameters,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping ([URL]?) -> Void
    ) {
        let multiple = parameters.allowsMultipleSelection
        #if SIGN_DEV
        // Test runs pick these files without a panel, as Open does.
        if let paths = env["SIGN_DEBUG_PICK"] {
            completionHandler(paths.split(separator: ":").map { URL(fileURLWithPath: String($0)) }); return
        }
        #endif
        // The page's only file input is Import image, which takes PNG, JPEG and WebP. WebKit keeps the input's
        // accept list to itself, so it is read where present and the image types are the fallback.
        var types: [UTType] = [.png, .jpeg, .webP]
        let accepted = NSSelectorFromString("_acceptedMIMETypes")
        if parameters.responds(to: accepted), let mimes = parameters.perform(accepted)?.takeUnretainedValue() as? [String] {
            let listed = mimes.compactMap { UTType(mimeType: $0) }
            if !listed.isEmpty { types = listed }
        }
        present(NSOpenPanel.self, setUp: { panel in
            panel.allowsMultipleSelection = multiple
            panel.canChooseDirectories = false
            panel.allowedContentTypes = types
        }) { urls in
            completionHandler(urls)
        }
    }

    // MARK: File panels

    /** A file panel is up or about to be; see present. */
    var panelUp = false

    #if SIGN_DEV
    /// Dev builds note when each step of showing a file panel happens, for timing tests. No paths, no content.
    var panelMarks: [[Any]] = []
    /// The longest the main thread went without running a 2 ms timer since the marks were last read, in ms.
    var worstStall: Double = 0
    var heartbeat: Timer?
    #endif

    func mark(_ name: String) {
        #if SIGN_DEV
        panelMarks.append([name, Date().timeIntervalSince1970 * 1000])
        #endif
    }

    // A sheet slides down over about a quarter of a second, and AppKit plays that slide while holding up the whole
    // app. Add the tenth of a second macOS takes to build a panel (a third the first time), and every Open, Picture
    // or Export froze the app for half a second or more. So file panels open as their own window in front of this
    // one, the way Preview's Open does, and are built while the button is held down (preparePanel): letting go
    // shows one within a frame or two. Like a sheet, it holds the app until it is answered.

    /// macOS starts the helper that draws file panels the first time one is built, which made the first panel a
    /// third of a second slower. The page asks for this once nothing is animating; it builds a panel and drops it,
    /// after a second in which nobody clicked, typed, scrolled or moved the pointer, so the short hold-up lands where
    /// nobody sees it. (Doing it while the page loaded held up its first paint.) A panel is never kept for later:
    /// if macOS ends its helper before the panel is shown, showing it crashes the app.
    func warmFilePanels() {
        guard !panelsWarm else { return }
        if ProcessInfo.processInfo.systemUptime - lastInput < 1 || NSApp.modalWindow != nil || window.attachedSheet != nil {
            DispatchQueue.main.asyncAfter(deadline: .now() + 1) { [weak self] in self?.warmFilePanels() }
            return
        }
        panelsWarm = true
        _ = NSOpenPanel()
    }

    /// Building a panel still holds up the app for about a tenth of a second. The page asks for one when a button
    /// that opens a panel is pressed, so it is built while the button is held down, where nothing on screen is
    /// meant to move, and letting go shows it at once. It is used within seconds or dropped: a panel kept longer
    /// could outlive the helper that draws it, and showing it then crashes the app.
    func preparePanel(_ kind: NSSavePanel.Type) {
        let now = ProcessInfo.processInfo.systemUptime
        // One at a time; a panel prepared a moment ago is still good, an older one is swapped for a fresh one.
        guard NSApp.modalWindow == nil, sparePanel.map({ type(of: $0.panel) != kind || now - $0.at > 2.5 }) ?? true else { return }
        // The pressed button reaches the screen first.
        CATransaction.flush()
        let at = ProcessInfo.processInfo.systemUptime
        sparePanel = (kind == NSOpenPanel.self ? NSOpenPanel() : NSSavePanel(), at)
        mark("prepared")
        panelsWarm = true
        DispatchQueue.main.asyncAfter(deadline: .now() + 5) { [weak self] in
            if self?.sparePanel?.at == at { self?.sparePanel = nil }
        }
    }

    /// The panel prepared for this click, or a new one.
    func takePanel<P: NSSavePanel>(_ kind: P.Type) -> P {
        defer { sparePanel = nil }
        if let spare = sparePanel, type(of: spare.panel) == kind, ProcessInfo.processInfo.systemUptime - spare.at < 5,
           let panel = spare.panel as? P {
            return panel
        }
        return (kind == NSOpenPanel.self ? NSOpenPanel() : NSSavePanel()) as! P
    }

    /// Builds a file panel, shows it in front of the window, and answers once it is closed.
    /// Answers with the chosen files or folder, or nil when cancelled. A request that comes while a panel is up
    /// (a second ⌘O, say) is answered as cancelled rather than queued behind it, so two never show in a row.
    func present<P: NSSavePanel>(_ kind: P.Type, setUp: @escaping (P) -> Void, _ done: @escaping ([URL]?) -> Void) {
        guard !panelUp else { done(nil); return }
        panelUp = true
        // From the run loop, not inside the page's message, so the page's other messages keep flowing meanwhile.
        RunLoop.main.perform(inModes: [.default]) { [self] in
            // The pressed button and its spinner reach the screen before building the panel holds up the app.
            CATransaction.flush()
            mark("run loop")
            let panel = takePanel(kind)
            setUp(panel)
            panelsWarm = true
            mark("built")
            #if SIGN_DEV
            // Notes when the panel is ordered on screen.
            let seen = Timer(timeInterval: 0.001, repeats: true) { [weak self, weak panel] t in
                if panel?.isVisible ?? true { self?.mark("shown"); t.invalidate() }
            }
            RunLoop.main.add(seen, forMode: .common)
            // Test runs close the panel by themselves after a moment.
            if let ms = env["SIGN_DEBUG_CANCEL_PANELS"].flatMap(Double.init) {
                let close = Timer(timeInterval: ms / 1000, repeats: false) { _ in panel.cancel(nil) }
                RunLoop.main.add(close, forMode: .common)
            }
            #endif
            let result = panel.runModal()
            mark("answered")
            panelUp = false
            // A save panel's chosen file is its url; an open panel lists its choices in urls.
            done(result != .OK ? nil : (panel as? NSOpenPanel)?.urls ?? panel.url.map { [$0] })
        }
    }

    // MARK: Saving to a place the person picks

    /// Places picked in a save panel, by one-use token. The page asks where first and makes the file after, so
    /// cancelling costs nothing; it can then write only to the place picked here, never a path of its own.
    var picked: [String: (url: URL, folder: Bool)] = [:]

    /// Asks where to save, with a save panel for one file or a folder panel for several, and answers with a token
    /// for writeTo, the file or folder name, and its path (for Show in Finder). Null when cancelled.
    func pickSave(_ body: [String: Any], _ replyHandler: @escaping (Any?, String?) -> Void) {
        let folder = body["folder"] as? Bool ?? false
        let name = body["name"] as? String ?? "signed.pdf"
        let dir = body["dir"] as? String ?? ""
        let count = body["count"] as? Int ?? 0
        let grant = { [self] (url: URL) in
            let token = UUID().uuidString
            picked[token] = (url, folder)
            replyHandler(["token": token, "name": url.lastPathComponent, "path": url.path], nil)
        }
        #if SIGN_DEV
        // Test runs save into a folder instead of asking where.
        if let debugDir = env["SIGN_DEBUG_SAVE_DIR"] {
            let base = URL(fileURLWithPath: debugDir, isDirectory: true)
            grant(folder ? base : base.appendingPathComponent(PDFTools.safeName(name)))
            return
        }
        #endif
        if folder {
            present(NSOpenPanel.self, setUp: { panel in
                panel.canChooseFiles = false
                panel.canChooseDirectories = true
                panel.canCreateDirectories = true
                panel.allowsMultipleSelection = false
                panel.prompt = "Save Here"
                panel.message = count == 1 ? "Choose a folder for the file." : count > 1 ? "Choose a folder for the \(count) files." : "Choose a folder for the files."
                if !dir.isEmpty { panel.directoryURL = URL(fileURLWithPath: dir, isDirectory: true) }
            }) { urls in
                guard let url = urls?.first else { replyHandler(nil, nil); return }
                grant(url)
            }
            return
        }
        let types: [UTType] = switch body["type"] as? String {
        case "png": [.png]
        case "txt": [.plainText]
        default: [.pdf]
        }
        present(NSSavePanel.self, setUp: { panel in
            panel.allowedContentTypes = types
            panel.canCreateDirectories = true
            panel.nameFieldStringValue = name
            if !dir.isEmpty { panel.directoryURL = URL(fileURLWithPath: dir, isDirectory: true) }
        }) { urls in
            guard let url = urls?.first else { replyHandler(nil, nil); return }
            grant(url)
        }
    }

    /// Writes to a picked place: "data" (base64) for one file, or "files" ([{name, data}]) into a folder, or
    /// "cancel" to let the place go. Decoding and writing happen off the main thread; one file replaces whatever
    /// was there in a single step (the panel already asked about replacing it), files in a folder never replace.
    func writeTo(_ body: [String: Any], _ replyHandler: @escaping (Any?, String?) -> Void) {
        guard let token = body["token"] as? String, let place = picked.removeValue(forKey: token) else {
            replyHandler(["error": "Choose where to save it again."], nil); return
        }
        if body["cancel"] as? Bool == true { replyHandler(true, nil); return }
        let data = body["data"] as? String
        let raw = body["files"] as? [[String: Any]]
        DispatchQueue.global(qos: .userInitiated).async {
            var reply: [String: Any]
            do {
                if place.folder {
                    let files = try (raw ?? []).map { f -> (name: String, data: Data) in
                        guard let name = f["name"] as? String, let b64 = f["data"] as? String, let bytes = Data(base64Encoded: b64) else {
                            throw ToolError("A file could not be read.")
                        }
                        return (name, bytes)
                    }
                    guard !files.isEmpty else { throw ToolError("Nothing to save.") }
                    reply = ["dir": place.url.path, "count": try PDFTools.write(files, into: place.url)]
                } else {
                    guard let data, let bytes = Data(base64Encoded: data) else { throw ToolError("Nothing to save.") }
                    try bytes.write(to: place.url, options: .atomic)
                    reply = ["path": place.url.path, "name": place.url.lastPathComponent]
                }
            } catch {
                reply = ["error": error.localizedDescription]
            }
            DispatchQueue.main.async { replyHandler(reply, nil) }
        }
    }

    // MARK: Menu bar

    func buildMenu() {
        let main = NSMenu()

        let appItem = NSMenuItem()
        let appMenu = NSMenu()
        appMenu.addItem(item("About \(appName)", #selector(menuAbout), ""))
        appMenu.addItem(.separator())
        appMenu.addItem(item("Settings…", #selector(menuSettings), ","))
        addAppItems(to: appMenu)
        appItem.submenu = appMenu
        main.addItem(appItem)
        buildStaticMenus(main)
    }

    /// Updates, the default PDF app, Hide and Quit: the Smart Sign menu's own items, after the page's.
    func addAppItems(to appMenu: NSMenu) {
        if updater.isEnabled {
            let check = item("Check for Updates…", #selector(menuCheckUpdates), "")
            let auto = item("Update Automatically", #selector(menuToggleAutoUpdate), "")
            appMenu.addItem(check)
            appMenu.addItem(auto)
            updateItem = check
            autoUpdateItem = auto
            refreshUpdateUI()
        }
        appMenu.addItem(.separator())
        let makeDefault = item("Open PDFs with \(appName)", #selector(menuMakeDefault), "")
        makeDefault.state = isDefaultPDFApp() ? .on : .off
        appMenu.addItem(makeDefault)
        defaultPDFItem = makeDefault
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Hide \(appName)", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        let hideOthers = appMenu.addItem(withTitle: "Hide Others", action: #selector(NSApplication.hideOtherApplications(_:)), keyEquivalent: "h")
        hideOthers.keyEquivalentModifierMask = [.command, .option]
        appMenu.addItem(withTitle: "Show All", action: #selector(NSApplication.unhideAllApplications(_:)), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Quit \(appName)", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
    }

    /// The menu before the page has loaded and sent its own.
    func buildStaticMenus(_ main: NSMenu) {
        let fileItem = NSMenuItem()
        let fileMenu = NSMenu(title: "File")
        fileMenu.addItem(item("New Tab", #selector(menuNewTab), "t"))
        fileMenu.addItem(item("Open…", #selector(menuOpen), "o"))
        fileMenu.addItem(recentMenuItem("Open Recent"))
        fileMenu.addItem(item("Search…", #selector(menuSearch), "k"))
        fileMenu.addItem(.separator())
        fileMenu.addItem(item("Save", #selector(menuSave), "s"))
        fileMenu.addItem(item("Export PDF…", #selector(menuExport), "e"))
        fileMenu.addItem(.separator())
        fileMenu.addItem(item("Close Tab", #selector(menuCloseTab), "w"))
        let closeWindow = fileMenu.addItem(withTitle: "Close Window", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        closeWindow.keyEquivalentModifierMask = [.command, .shift]
        fileItem.submenu = fileMenu
        main.addItem(fileItem)

        let editItem = NSMenuItem()
        let editMenu = NSMenu(title: "Edit")
        editMenu.addItem(item("Undo", #selector(menuUndo), "z"))
        let redo = item("Redo", #selector(menuRedo), "z")
        redo.keyEquivalentModifierMask = [.command, .shift]
        editMenu.addItem(redo)
        editMenu.addItem(.separator())
        editMenu.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(item("Copy", #selector(menuCopy), "c"))
        editMenu.addItem(item("Paste", #selector(menuPaste), "v"))
        editMenu.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editMenu.addItem(.separator())
        editMenu.addItem(item("Smart Fill", #selector(menuAutofill), "f", [.command, .shift]))
        editItem.submenu = editMenu
        main.addItem(editItem)

        let viewItem = NSMenuItem()
        let viewMenu = NSMenu(title: "View")
        viewMenu.addItem(item("Zoom In", #selector(menuZoomIn), "="))
        viewMenu.addItem(item("Zoom Out", #selector(menuZoomOut), "-"))
        viewMenu.addItem(item("Fit Width", #selector(menuZoomFit), "0"))
        viewMenu.addItem(.separator())
        let appearanceItem = NSMenuItem(title: "Appearance", action: nil, keyEquivalent: "")
        let appearanceMenu = NSMenu(title: "Appearance")
        themeItems = [("Match System", "system"), ("Light", "light"), ("Dark", "dark")].map { title, value in
            let i = item(title, #selector(menuTheme(_:)), "")
            i.representedObject = value
            appearanceMenu.addItem(i)
            return i
        }
        appearanceItem.submenu = appearanceMenu
        viewMenu.addItem(appearanceItem)
        viewItem.submenu = viewMenu
        main.addItem(viewItem)

        let windowItem = NSMenuItem()
        let windowMenu = NSMenu(title: "Window")
        addWindowItems(to: windowMenu)
        windowMenu.addItem(item("Show Next Tab", #selector(menuNextTab), "\t", [.control]))
        windowMenu.addItem(item("Show Previous Tab", #selector(menuPrevTab), "\t", [.control, .shift]))
        windowItem.submenu = windowMenu
        main.addItem(windowItem)
        NSApp.windowsMenu = windowMenu

        let helpItem = NSMenuItem()
        let helpMenu = NSMenu(title: "Help")
        helpMenu.addItem(item("Keyboard Shortcuts", #selector(menuShortcuts), "/"))
        helpItem.submenu = helpMenu
        main.addItem(helpItem)
        NSApp.helpMenu = helpMenu

        NSApp.mainMenu = main
    }

    func recentMenuItem(_ title: String) -> NSMenuItem {
        let recentItem = NSMenuItem(title: title, action: nil, keyEquivalent: "")
        let recentMenu = NSMenu(title: title)
        let setName = NSSelectorFromString("_setMenuName:")
        if recentMenu.responds(to: setName) { recentMenu.perform(setName, with: "NSRecentDocumentsMenu") }
        recentMenu.addItem(withTitle: "Clear Menu", action: #selector(NSDocumentController.clearRecentDocuments(_:)), keyEquivalent: "")
        recentItem.submenu = recentMenu
        return recentItem
    }

    func addWindowItems(to windowMenu: NSMenu) {
        windowMenu.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windowMenu.addItem(withTitle: "Zoom", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
        windowMenu.addItem(.separator())
    }

    // The page's menus, built from its command list (web/src/state/commands.ts). Hide, Quit, the
    // Window menu's own items and the text-field Edit items (Cut, Copy, Paste, Select All) stay AppKit's.

    /// Menu items by command id, for enabled states and ticks.
    var pageItems: [String: NSMenuItem] = [:]
    /// [enabled, ticked] by command id, as the page last sent them.
    var menuState: [String: [Bool]] = [:]
    let menuKeys = MenuKeys()

    func buildPageMenu(_ menus: [[String: Any]]) {
        pageItems = [:]
        menuKeys.hints = [:]
        menuKeys.enabled = { [weak self] item in self?.pageItemEnabled(item) ?? true }
        let main = NSMenu()
        var windowMenu: NSMenu?
        var helpMenu: NSMenu?
        for spec in menus {
            guard let kind = spec["menu"] as? String, let items = spec["items"] as? [[String: Any]] else { continue }
            let top = NSMenuItem()
            let menu = NSMenu(title: kind == "App" ? appName : (spec["title"] as? String ?? kind))
            menu.delegate = menuKeys
            if kind == "Window" { addWindowItems(to: menu); windowMenu = menu }
            if kind == "Help" { helpMenu = menu }
            addPageItems(items, to: menu)
            if kind == "App" {
                menu.addItem(.separator())
                addAppItems(to: menu)
            }
            top.submenu = menu
            main.addItem(top)
        }
        NSApp.mainMenu = main
        if let windowMenu { NSApp.windowsMenu = windowMenu }
        if let helpMenu { NSApp.helpMenu = helpMenu }
    }

    func addPageItems(_ items: [[String: Any]], to menu: NSMenu) {
        for spec in items {
            if spec["sep"] as? Bool == true {
                if menu.items.last.map({ !$0.isSeparatorItem }) ?? false { menu.addItem(.separator()) }
                continue
            }
            let title = spec["title"] as? String ?? ""
            if let sub = spec["items"] as? [[String: Any]] {
                let holder = NSMenuItem(title: title, action: nil, keyEquivalent: "")
                let subMenu = NSMenu(title: title)
                subMenu.delegate = menuKeys
                addPageItems(sub, to: subMenu)
                holder.submenu = subMenu
                menu.addItem(holder)
                continue
            }
            let id = spec["id"] as? String ?? ""
            let key = spec["key"] as? String ?? ""
            let mods = spec["mods"] as? String ?? ""
            var mask: NSEvent.ModifierFlags = []
            if mods.contains("cmd") { mask.insert(.command) }
            if mods.contains("shift") { mask.insert(.shift) }
            if mods.contains("ctrl") { mask.insert(.control) }
            if mods.contains("opt") { mask.insert(.option) }
            let made: NSMenuItem
            switch spec["native"] as? String {
            case "cut": made = NSMenuItem(title: title, action: #selector(NSText.cut(_:)), keyEquivalent: key)
            case "copy": made = item(title, #selector(menuCopy), key, mask)
            case "paste": made = item(title, #selector(menuPaste), key, mask)
            case "selectAll": made = item(title, #selector(menuSelectAll), key, mask)
            case "closeWindow": made = NSMenuItem(title: title, action: #selector(NSWindow.performClose(_:)), keyEquivalent: key)
            case "recent":
                menu.addItem(recentMenuItem(title))
                continue
            case "importDevice":
                menu.addItem(Sending.importItem(title))
                continue
            default:
                made = item(title, #selector(menuRun(_:)), key, mask)
                made.representedObject = id
                if let st = menuState[id], st.count == 2 { made.state = st[1] ? .on : .off }
                pageItems[id] = made
            }
            made.keyEquivalentModifierMask = mask
            // A bare key (S, I, T, ⌫…) is only a hint: see MenuKeys. The page handles it, so typing keeps working.
            if !key.isEmpty && !mask.contains(.command) && !mask.contains(.control) {
                menuKeys.hints[made] = key
                made.keyEquivalent = ""
            }
            menu.addItem(made)
        }
    }

    func applyMenuState(_ state: [String: Any]) {
        for (id, value) in state {
            guard let pair = value as? [Bool], pair.count == 2 else { continue }
            menuState[id] = pair
            pageItems[id]?.state = pair[1] ? .on : .off
        }
    }

    func pageItemEnabled(_ item: NSMenuItem) -> Bool {
        guard item.action == #selector(menuRun(_:)), let id = item.representedObject as? String else { return true }
        return menuState[id]?.first ?? true
    }

    /// Runs a page command by its id. The id is passed as JSON, so any name is safe.
    @objc func menuRun(_ sender: Any?) {
        let picked = (sender as? NSMenuItem) ?? menuKeys.lastItem
        guard let id = picked?.representedObject as? String,
              let json = try? JSONSerialization.data(withJSONObject: [id]), let arg = String(data: json, encoding: .utf8) else { return }
        webView.evaluateJavaScript("window.signApp && window.signApp.command(\(arg)[0])")
    }

    @objc func menuSelectAll() { editAction("selectAllHere", #selector(NSText.selectAll(_:))) }

    /**
     * Bare keys (S for Signature, ⌫ for Delete) show in the menu as hints, and must never fire from it:
     * AppKit matches a menu item's key equivalent with no modifier too, and takes the key whenever the
     * page doesn't, even with menuHasKeyEquivalent answering no (tested). So a bare key is set on its
     * item only while the menu is open on screen, and cleared when it closes.
     * menuHasKeyEquivalent matches the ⌘ and ⌃ shortcuts, so AppKit doesn't fill the menus to search them.
     */
    final class MenuKeys: NSObject, NSMenuDelegate {
        var enabled: (NSMenuItem) -> Bool = { _ in true }
        var hints: [NSMenuItem: String] = [:]
        weak var lastItem: NSMenuItem?
        static let mods: NSEvent.ModifierFlags = [.command, .shift, .control, .option]

        func menuWillOpen(_ menu: NSMenu) {
            for item in menu.items { if let key = hints[item] { item.keyEquivalent = key } }
        }

        func menuDidClose(_ menu: NSMenu) {
            let items = menu.items.filter { hints[$0] != nil }
            // After the item picked (if any) has run.
            DispatchQueue.main.async { items.forEach { $0.keyEquivalent = "" } }
        }

        func menuHasKeyEquivalent(_ menu: NSMenu, for event: NSEvent, target: AutoreleasingUnsafeMutablePointer<AnyObject?>,
                                  action: UnsafeMutablePointer<Selector?>) -> Bool {
            var flags = event.modifierFlags.intersection(Self.mods)
            guard flags.contains(.command) || flags.contains(.control) else { return false }
            var key = (event.charactersIgnoringModifiers ?? "").lowercased()
            if key == "\u{19}" { key = "\t" }  // Shift-Tab
            if key == "+" { key = "="; flags.remove(.shift) }  // ⌘+ is ⌘=
            for item in menu.items where item.submenu == nil && !item.keyEquivalent.isEmpty {
                var mask = item.keyEquivalentModifierMask.intersection(Self.mods)
                guard mask.contains(.command) || mask.contains(.control) else { continue }
                if key == "=" { mask.remove(.shift) }
                guard item.keyEquivalent.lowercased() == key, mask == flags else { continue }
                // A greyed-out command lets the key go on, as AppKit does.
                guard enabled(item) else { return false }
                lastItem = item
                target.pointee = item.target
                action.pointee = item.action
                return true
            }
            return false
        }
    }

    func item(_ title: String, _ action: Selector, _ key: String, _ mods: NSEvent.ModifierFlags = [.command]) -> NSMenuItem {
        let i = NSMenuItem(title: title, action: action, keyEquivalent: key)
        i.keyEquivalentModifierMask = mods
        i.target = self
        return i
    }

    @objc func menuNewTab() { command("newTab") }
    @objc func menuOpen() { command("open") }
    @objc func menuSearch() { command("search") }
    @objc func menuCloseTab() { command("closeTab") }
    @objc func menuNextTab() { command("nextTab") }
    @objc func menuPrevTab() { command("prevTab") }
    @objc func menuSave() { command("save") }
    @objc func menuExport() { command("export") }
    @objc func menuSettings() { command("settings") }
    @objc func menuAbout() { command("about") }
    @objc func menuUndo() { command("undo") }
    @objc func menuRedo() { command("redo") }
    @objc func menuAutofill() { command("autofill") }
    @objc func menuZoomIn() { command("zoomIn") }
    @objc func menuZoomOut() { command("zoomOut") }
    @objc func menuZoomFit() { command("zoomFit") }
    @objc func menuShortcuts() { command("shortcuts") }
    @objc func menuTheme(_ sender: NSMenuItem) {
        guard let value = sender.representedObject as? String else { return }
        // The page saves the choice and calls back with "theme".
        webView.evaluateJavaScript("window.signApp && window.signApp.setTheme('\(value)')")
    }

    // MARK: Updates UI

    func refreshUpdateUI() {
        if let ready = updater.ready {
            updateItem?.title = "Restart to Update to \(ready.version)"
        } else {
            updateItem?.title = updater.isChecking ? "Checking for Updates…" : "Check for Updates…"
        }
        autoUpdateItem?.state = updater.automatic ? .on : .off
        // Tell the page once, so it can show its "Restart to update" button.
        if let ready = updater.ready, pageLoaded, shownUpdate != ready.version {
            shownUpdate = ready.version
            webView.evaluateJavaScript("window.signApp && window.signApp.updateReady && window.signApp.updateReady({version: '\(ready.version)'})")
        }
    }

    @objc func validateMenuItem(_ menuItem: NSMenuItem) -> Bool {
        if menuItem.action == #selector(menuCheckUpdates) { return !updater.isChecking }
        if menuItem.action == #selector(menuRun(_:)) { return pageItemEnabled(menuItem) }
        return true
    }

    @objc func menuToggleAutoUpdate() {
        updater.automatic.toggle()
        refreshUpdateUI()
        // Keep an open Settings dialog in step with the menu.
        webView.evaluateJavaScript("window.signApp && window.signApp.setAutoUpdate && window.signApp.setAutoUpdate(\(updater.automatic))")
    }

    @objc func menuCheckUpdates() {
        if updater.ready != nil { restartToUpdate(); return }
        Task { @MainActor in
            do {
                switch try await updater.check() {
                case .upToDate(let version):
                    showAlert("\(appName) is up to date.", "You have version \(version).")
                case .ready(let update):
                    let alert = NSAlert()
                    alert.messageText = "\(appName) \(update.version) is ready."
                    alert.informativeText = "Restart now to start using it. Otherwise it installs the next time you quit \(appName)."
                    alert.addButton(withTitle: "Restart Now")
                    alert.addButton(withTitle: "Later")
                    alert.beginSheetModal(for: window) { [weak self] response in
                        if response == .alertFirstButtonReturn { self?.restartToUpdate() }
                    }
                case .manualOnly(let version):
                    let alert = NSAlert()
                    alert.messageText = "\(appName) \(version) is out."
                    alert.informativeText = "\(appName) can’t replace itself in this folder. Move it to Applications, or download the new version."
                    alert.addButton(withTitle: "Download")
                    alert.addButton(withTitle: "Later")
                    alert.beginSheetModal(for: window) { [weak self] response in
                        if response == .alertFirstButtonReturn, let page = self?.updater.releasesPage {
                            NSWorkspace.shared.open(page)
                        }
                    }
                }
            } catch {
                showAlert("Couldn’t check for updates.", error.localizedDescription)
            }
        }
    }

    func restartToUpdate() {
        guard updater.ready != nil else { return }
        relaunchAfterUpdate = true
        // On the next turn, so a dialog whose button asked for this has closed. Unsaved changes
        // are asked about first; Cancel clears relaunchAfterUpdate.
        DispatchQueue.main.async { NSApp.terminate(nil) }
    }

    func showAlert(_ title: String, _ detail: String) {
        let alert = NSAlert()
        alert.messageText = title
        alert.informativeText = detail
        alert.beginSheetModal(for: window)
    }

    // MARK: Self-test (dev builds, only when SIGN_DEBUG_SNAPSHOT is set)

    #if SIGN_DEV
    /// Writes which view would receive a click at points in the top row, so tests can check
    /// that the hidden title bar leaves the page clickable.
    func debugHitTest(to path: String) {
        DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [self] in
            guard let frame = window.contentView?.superview else { return }
            let h = window.frame.height
            let probes: [(String, CGFloat, CGFloat)] = [
                ("closeButton", 22, h - 20), ("sidebarTop", 150, h - 20), ("openButton", 256, h - 20),
                ("panelTop", 700, h - 14), ("sidebarBelow", 150, h - 80),
            ]
            let lines = probes.map { name, x, y -> String in
                let view = frame.hitTest(NSPoint(x: x, y: y))
                var chain: [String] = []
                var v = view
                while let cur = v, chain.count < 4 { chain.append(String(describing: type(of: cur))); v = cur.superview }
                let inWeb = view.map { $0 === webView || $0.isDescendant(of: webView) } ?? false
                return "\(name) web=\(inWeb) \(chain.joined(separator: " < "))"
            }
            let buttons = [NSWindow.ButtonType.closeButton, .miniaturizeButton, .zoomButton].map { type -> String in
                guard let b = window.standardWindowButton(type) else { return "missing" }
                let r = b.convert(b.bounds, to: nil)
                return "\(Int(r.minX)),\(Int(h - r.maxY)) \(Int(r.width))x\(Int(r.height))"
            }
            try? (lines + ["buttons (x,top) \(buttons.joined(separator: " | ")) windowHeight \(h)"])
                .joined(separator: "\n").write(toFile: path, atomically: true, encoding: .utf8)
        }
    }
    #endif

    #if SIGN_DEV
    /// Waits in the page until it has settled: the commands are installed, the fonts are in and entrances and fades
    /// are over (the stars twinkle for longer, and aren't waited for). With `still` false, things may still move.
    /// Gives up waiting after `limit` ms. A frame that never comes (the screen is asleep) counts as one after 50 ms.
    static let settle = """
    const end = performance.now() + limit
    const frame = () => Promise.race([new Promise(r => requestAnimationFrame(r)), new Promise(r => setTimeout(r, 50))])
    const moving = a => a.playState === "running" && a.effect && a.effect.getComputedTiming().endTime <= 1500
    while (!(window.__sign && window.signApp) && performance.now() < end) await frame()
    await document.fonts.ready
    await frame()
    await frame()
    while (still && document.getAnimations().some(moving) && performance.now() < end) await frame()
    """

    func whenSettled(limit: Double, still: Bool = true, _ then: @escaping () -> Void) {
        webView.callAsyncJavaScript(Self.settle, arguments: ["limit": limit, "still": still], in: nil, in: .page) { _ in then() }
    }

    /// Writes what the page shows now as a PNG.
    func snapshot(to path: String, _ done: @escaping (Bool) -> Void) {
        webView.takeSnapshot(with: nil) { image, _ in
            guard let tiff = image?.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff),
                  let png = rep.representation(using: .png, properties: [:]) else { done(false); return }
            done((try? png.write(to: URL(fileURLWithPath: path))) != nil)
        }
    }
    #endif

    func runDebug() {
        #if SIGN_DEV
        whenSettled(limit: 2500, still: false) { [self] in
            // The script may await promises; its return value is written to SIGN_DEBUG_RESULT.
            let js = env["SIGN_DEBUG_JS"] ?? "return 0"
            webView.callAsyncJavaScript(js, arguments: [:], in: nil, in: .page) { [self] result in
                if let out = env["SIGN_DEBUG_RESULT"] {
                    let text: String
                    switch result {
                    case .success(let value): text = "\(value)"
                    case .failure(let error): text = "error: \(error)"
                    }
                    try? text.write(toFile: out, atomically: true, encoding: .utf8)
                }
                whenSettled(limit: 1500) { [self] in
                    // SIGN_DEBUG_HOLD keeps the window up a little longer, so a test can capture it whole.
                    let hold = Double(env["SIGN_DEBUG_HOLD"] ?? "") ?? 0
                    DispatchQueue.main.asyncAfter(deadline: .now() + hold) { [self] in
                        snapshot(to: env["SIGN_DEBUG_SNAPSHOT"] ?? "/dev/null") { [self] _ in
                            dirty = false
                            NSApp.terminate(nil)
                        }
                    }
                }
            }
        }
        #endif
    }
}

// MARK: Sending

/// Share, Print, dragging a file out, Import from iPhone or iPad (Continuity Camera), the Finder service and Export
/// with a password: the ways a signed PDF leaves the app, or a scan comes in. Test runs (SIGN_DEV) note the share
/// sheet, print dialog, drag or menu they would show, and skip showing it, so nothing appears on screen.
final class Sending: NSObject, NSSharingServicePickerDelegate, NSSharingServiceDelegate, NSDraggingSource {
    weak var app: AppDelegate?
    var webView: DropWebView { app!.webView }
    var debugMode: Bool { app?.debugMode ?? false }

    /// Share from the menu writes the signed PDF here, one folder per share, under the export name. A folder goes
    /// once its share is over, and all of them at quit and at the next launch. Nothing outside it is ever deleted.
    lazy var tempRoot: URL = {
        #if SIGN_DEV
        if let dir = app?.env["SIGN_DEBUG_STORE"] { return URL(fileURLWithPath: dir).appendingPathComponent("Sending", isDirectory: true) }
        #endif
        let id = Bundle.main.bundleIdentifier ?? "io.github.gab-cat.smart-sign"
        return FileManager.default.temporaryDirectory.appendingPathComponent("\(id).sending", isDirectory: true)
    }()

    /// The share sheets that are up, each with the temporary folder it was given (none for a file already
    /// exported). Each share keeps its own, so one share never deletes another's file.
    var pickers: [ObjectIdentifier: (picker: NSSharingServicePicker, temp: URL?)] = [:]

    #if SIGN_DEV
    /// What test runs would have shown, oldest first.
    var shown: [[String: Any]] = []
    #endif

    func start(_ app: AppDelegate) {
        self.app = app
        NSApp.servicesProvider = self
        NSApp.registerServicesMenuSendTypes([], returnTypes: Self.importTypes)
        cleanUp()
    }

    /// At launch and quit: every file Share made.
    func cleanUp() {
        pickers = [:]
        removeTemp(tempRoot)
    }

    /// Deletes a folder only when it is the app's own temporary folder or inside it.
    func removeTemp(_ url: URL) {
        let root = tempRoot.standardizedFileURL.path, path = url.standardizedFileURL.path
        guard path == root || path.hasPrefix(root + "/") else { return }
        try? FileManager.default.removeItem(at: url)
    }

    func handle(_ cmd: String, _ body: [String: Any], _ reply: @escaping (Any?, String?) -> Void) {
        switch cmd {
        case "share": share(body, reply)
        case "printPdf": printPdf(body, reply)
        case "dragFile": reply(dragFile(body), nil)
        case "importDevice": importMenu(body, reply)
        case "writeProtected": writeProtected(body, reply)
        default: reply(nil, "Unknown command")
        }
    }

    /// A rectangle the page gave in CSS pixels from its top left, in the web view's own coordinates.
    func viewRect(_ value: Any?) -> NSRect {
        let r = value as? [String: Any] ?? [:]
        let x = r["x"] as? Double ?? 0, y = r["y"] as? Double ?? 0, w = r["w"] as? Double ?? 0, h = r["h"] as? Double ?? 0
        let b = webView.bounds
        guard w > 0, h > 0 else { return NSRect(x: b.midX, y: b.midY, width: 1, height: 1) }
        return NSRect(x: x, y: webView.isFlipped ? y : b.height - y - h, width: w, height: h)
    }

    // MARK: Share

    /// The share sheet for a file: an exported PDF ({path}), or the signed PDF made now ({data, name}), written to
    /// the temporary folder under its export name. Answers false when the exported file is gone.
    func share(_ body: [String: Any], _ reply: @escaping (Any?, String?) -> Void) {
        let rect = viewRect(body["rect"])
        if let path = body["path"] as? String {
            guard !path.isEmpty, FileManager.default.fileExists(atPath: path) else { reply(false, nil); return }
            showShare(URL(fileURLWithPath: path), temp: nil, rect: rect, reply)
            return
        }
        guard let b64 = body["data"] as? String else { reply(["error": "Nothing to share."], nil); return }
        let name = PDFTools.safeName(body["name"] as? String ?? "signed.pdf")
        let dir = tempRoot.appendingPathComponent(UUID().uuidString, isDirectory: true)
        DispatchQueue.global(qos: .userInitiated).async { [self] in
            var error: String?
            do {
                guard let data = Data(base64Encoded: b64) else { throw ToolError("Nothing to share.") }
                try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
                try data.write(to: dir.appendingPathComponent(name), options: .atomic)
            } catch let e {
                error = e.localizedDescription
            }
            DispatchQueue.main.async { [self] in
                if let error {
                    removeTemp(dir)
                    reply(["error": error], nil)
                } else {
                    showShare(dir.appendingPathComponent(name), temp: dir, rect: rect, reply)
                }
            }
        }
    }

    func showShare(_ url: URL, temp: URL?, rect: NSRect, _ reply: @escaping (Any?, String?) -> Void) {
        let picker = NSSharingServicePicker(items: [url])
        picker.delegate = self
        pickers[ObjectIdentifier(picker)] = (picker, temp)
        #if SIGN_DEV
        if debugMode {
            shown.append(["kind": "share", "path": url.path, "temp": temp != nil, "rect": [rect.minX, rect.minY, rect.width, rect.height]])
            reply(["ok": true], nil)
            return
        }
        #endif
        picker.show(relativeTo: rect, of: webView, preferredEdge: .minY)
        reply(["ok": true], nil)
    }

    /// A share sheet is gone without a service: its file goes now.
    func endShare(_ picker: NSSharingServicePicker) {
        if let temp = pickers.removeValue(forKey: ObjectIdentifier(picker))?.temp { removeTemp(temp) }
    }

    func sharingServicePicker(_ sharingServicePicker: NSSharingServicePicker, delegateFor sharingService: NSSharingService) -> NSSharingServiceDelegate? {
        self
    }

    func sharingServicePicker(_ sharingServicePicker: NSSharingServicePicker, didChoose service: NSSharingService?) {
        guard service != nil else { endShare(sharingServicePicker); return }
        // The service has the file from here on, and says below when it is done with it.
        pickers.removeValue(forKey: ObjectIdentifier(sharingServicePicker))
    }

    func sharingService(_ sharingService: NSSharingService, didShareItems items: [Any]) {
        // Mail and Messages copy the file when they take it; AirDrop has sent it by now. A minute's grace, then it goes.
        for temp in shareFolders(items) {
            DispatchQueue.main.asyncAfter(deadline: .now() + 60) { [weak self] in self?.removeTemp(temp) }
        }
    }

    func sharingService(_ sharingService: NSSharingService, didFailToShareItems items: [Any], error: Error) {
        for temp in shareFolders(items) { removeTemp(temp) }
    }

    /// The temporary folders the shared files sit in: each file names its own share, whichever service took it.
    /// A file that was already exported sits elsewhere and has none.
    func shareFolders(_ items: [Any]) -> [URL] {
        let root = tempRoot.standardizedFileURL.path
        return items.compactMap { ($0 as? URL)?.standardizedFileURL.deletingLastPathComponent() }
            .filter { $0.path.hasPrefix(root + "/") }
    }

    // MARK: Print

    /// The system print dialog, as a sheet on the window, for the signed PDF the page made.
    func printPdf(_ body: [String: Any], _ reply: @escaping (Any?, String?) -> Void) {
        guard let window = app?.window, let b64 = body["data"] as? String, let data = Data(base64Encoded: b64) else {
            reply(["error": "Nothing to print."], nil); return
        }
        let title = (body["name"] as? String ?? "Smart Sign").replacingOccurrences(of: ".pdf", with: "", options: [.caseInsensitive, .anchored, .backwards])
        do {
            let (op, pages) = try PDFTools.printOperation(data, title: title)
            #if SIGN_DEV
            if debugMode {
                shown.append(["kind": "print", "pages": pages, "title": op.jobTitle ?? "", "text": PDFTools.text(data)])
                reply(["ok": true], nil)
                return
            }
            #endif
            _ = pages
            if window.attachedSheet != nil { reply(["error": "Close the open sheet first."], nil); return }
            op.runModal(for: window, delegate: nil, didRun: nil, contextInfo: nil)
            reply(["ok": true], nil)
        } catch {
            reply(["error": error.localizedDescription], nil)
        }
    }

    // MARK: Drag a file out

    /// Starts dragging a file (an exported PDF) out of the window, from the click still held down on the page, as
    /// the window drag does. Mail, Slack and Finder take it as the file. False when the file is gone.
    func dragFile(_ body: [String: Any]) -> Bool {
        guard let path = body["path"] as? String, !path.isEmpty, FileManager.default.fileExists(atPath: path) else { return false }
        let url = URL(fileURLWithPath: path)
        let item = NSDraggingItem(pasteboardWriter: url as NSURL)
        let icon = NSWorkspace.shared.icon(forFile: path)
        icon.size = NSSize(width: 32, height: 32)
        let down = webView.lastMouseDown
        let at = down.map { webView.convert($0.locationInWindow, from: nil) } ?? NSPoint(x: webView.bounds.midX, y: webView.bounds.midY)
        item.setDraggingFrame(NSRect(x: at.x - 16, y: at.y - 16, width: 32, height: 32), contents: icon)
        #if SIGN_DEV
        if debugMode {
            shown.append(["kind": "drag", "path": (item.item as? NSURL)?.path ?? "", "fileURL": (item.item as? NSURL)?.isFileURL ?? false])
            return true
        }
        #endif
        // Only for the click that is still held down: a stale one would start a drag nobody is making.
        guard let down, NSEvent.pressedMouseButtons & 1 == 1, ProcessInfo.processInfo.systemUptime - down.timestamp < 10 else { return false }
        webView.beginDraggingSession(with: [item], event: down, source: self)
        return true
    }

    func draggingSession(_ session: NSDraggingSession, sourceOperationMaskFor context: NSDraggingContext) -> NSDragOperation {
        // Dropped back on this window it would only open the same PDF again.
        context == .outsideApplication ? .copy : []
    }

    func draggingSession(_ session: NSDraggingSession, endedAt screenPoint: NSPoint, operation: NSDragOperation) {
        webView.evaluateJavaScript("window.signApp && window.signApp.endDrag && window.signApp.endDrag()")
    }

    // MARK: Import from iPhone or iPad

    /// What Continuity Camera can hand over: a scan comes as a PDF, a photo as an image.
    static let importTypes: [NSPasteboard.PasteboardType] =
        [.pdf, .png, .tiff, NSPasteboard.PasteboardType(UTType.jpeg.identifier), NSPasteboard.PasteboardType(UTType.heic.identifier)]

    /// The system's Continuity Camera item. AppKit names it, fills it with the iPhones and iPads nearby and their
    /// Take Photo and Scan Documents, and shows it unavailable when there are none.
    static func importItem(_ title: String) -> NSMenuItem {
        let item = ImportItem(title: title, action: nil, keyEquivalent: "")
        item.identifier = NSMenuItem.importFromDeviceIdentifier
        return item
    }

    /// AppKit renames the item when it fills it in. On macOS 27 with no device to offer it names it
    /// "<<Import From Device - unlocalized>>" (seen in a bare test app too), so that name is refused.
    final class ImportItem: NSMenuItem {
        override var title: String {
            get { super.title }
            set { if !(newValue.hasPrefix("<<") && newValue.hasSuffix(">>")) { super.title = newValue } }
        }
    }

    /// From the + menu: the same system item, in a small menu where the page's item was.
    func importMenu(_ body: [String: Any], _ reply: @escaping (Any?, String?) -> Void) {
        let menu = NSMenu()
        menu.addItem(Self.importItem("Import from iPhone or iPad"))
        let rect = viewRect(body["rect"])
        #if SIGN_DEV
        if debugMode {
            menu.update()
            shown.append(["kind": "importMenu", "items": menu.items.map { describe($0) }])
            reply(true, nil)
            return
        }
        #endif
        reply(true, nil)
        // From the run loop, so the page's message is answered first; the menu then tracks on its own.
        DispatchQueue.main.async { [self] in
            menu.popUp(positioning: nil, at: NSPoint(x: rect.minX, y: webView.isFlipped ? rect.minY : rect.maxY), in: webView)
        }
    }

    /// A scan or a photo from Continuity Camera (or a service that returns one). A scan opens in a new tab as it
    /// is; a photo becomes a PDF the way Convert makes one. False when the pasteboard holds neither.
    func importFrom(_ pboard: NSPasteboard) -> Bool {
        let stamp = DateFormatter()
        stamp.dateFormat = "yyyy-MM-dd 'at' HH.mm.ss"
        let when = stamp.string(from: Date())
        if let pdf = pboard.data(forType: .pdf) {
            openInPage([["data": pdf.base64EncodedString(), "name": "Scan \(when).pdf", "path": ""]])
            return true
        }
        var photo: (data: Data, ext: String)?
        for type in Self.importTypes.dropFirst() {
            if let data = pboard.data(forType: type) {
                photo = (data, UTType(type.rawValue)?.preferredFilenameExtension ?? "png")
                break
            }
        }
        if photo == nil, let image = NSImage(pasteboard: pboard), let tiff = image.tiffRepresentation { photo = (tiff, "tiff") }
        guard let photo else { return false }
        let dir = tempRoot.appendingPathComponent("import-\(UUID().uuidString)", isDirectory: true)
        let file = dir.appendingPathComponent("Photo \(when).\(photo.ext)")
        do {
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            try photo.data.write(to: file)
        } catch {
            removeTemp(dir)
            return false
        }
        PDFTools.convert([file]) { [weak self] reply in
            self?.removeTemp(dir)
            if let files = reply["files"] as? [[String: Any]], !files.isEmpty { self?.openInPage(files) }
        }
        return true
    }

    /// Opens files in tabs, as the page's payload ({data, name, path}).
    func openInPage(_ list: [[String: Any]]) {
        guard let json = try? JSONSerialization.data(withJSONObject: list), let str = String(data: json, encoding: .utf8) else { return }
        webView.evaluateJavaScript("window.signApp && window.signApp.openPayload(\(str))")
    }

    // MARK: Finder service

    /// "Sign with Smart Sign" in Finder's Services menu (NSServices in Info.plist): opens the PDFs in tabs, the way
    /// Open With does.
    @objc func signFiles(_ pboard: NSPasteboard, userData: String?, error: AutoreleasingUnsafeMutablePointer<NSString?>) {
        let urls = Self.pdfURLs(on: pboard)
        guard !urls.isEmpty, let app else {
            error.pointee = "Choose PDF files to sign."
            return
        }
        if !debugMode {
            NSApp.activate(ignoringOtherApps: true)
            app.window.makeKeyAndOrderFront(nil)
        }
        app.application(NSApp, open: urls)
    }

    static func pdfURLs(on pboard: NSPasteboard) -> [URL] {
        let urls = pboard.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL] ?? []
        return urls.filter { url in
            let type = (try? url.resourceValues(forKeys: [.contentTypeKey]).contentType) ?? UTType(filenameExtension: url.pathExtension)
            return type?.conforms(to: .pdf) ?? false
        }
    }

    // MARK: Export with a password

    /// Writes the signed PDF to a picked place (see pickSave), protected with the password. Answers {path, name,
    /// data}: the protected file's bytes, so the page can know it when it is opened again. The password is used
    /// here and dropped; it is never stored or logged.
    func writeProtected(_ body: [String: Any], _ reply: @escaping (Any?, String?) -> Void) {
        guard let app, let token = body["token"] as? String, let place = app.picked.removeValue(forKey: token), !place.folder else {
            reply(["error": "Choose where to save it again."], nil); return
        }
        guard let b64 = body["data"] as? String, let password = body["password"] as? String, !password.isEmpty else {
            reply(["error": "Nothing to save."], nil); return
        }
        DispatchQueue.global(qos: .userInitiated).async {
            var result: [String: Any]
            do {
                guard let data = Data(base64Encoded: b64) else { throw ToolError("Nothing to save.") }
                let out = try PDFTools.protect(data, password: password)
                try out.write(to: place.url, options: .atomic)
                result = ["path": place.url.path, "name": place.url.lastPathComponent, "data": out.base64EncodedString()]
            } catch {
                result = ["error": error.localizedDescription]
            }
            DispatchQueue.main.async { reply(result, nil) }
        }
    }

    // MARK: Test hooks

    #if SIGN_DEV
    func describe(_ item: NSMenuItem) -> [String: Any] {
        ["title": item.title, "enabled": item.isEnabled, "hidden": item.isHidden, "submenu": item.submenu?.items.map(\.title) ?? [],
         "identifier": item.identifier?.rawValue ?? ""]
    }

    func debug(_ cmd: String, _ body: [String: Any], _ reply: @escaping (Any?, String?) -> Void) {
        switch cmd {
        // What test runs would have shown, the files Share made, and the menu bar's import item.
        // {finish: true} closes the share sheet first, as a person would.
        case "debugSending":
            if body["finish"] as? Bool == true { for p in pickers.values.map(\.picker) { endShare(p) } }
            let files = (FileManager.default.enumerator(at: tempRoot, includingPropertiesForKeys: nil)?.allObjects as? [URL] ?? [])
                .filter { !$0.hasDirectoryPath }.map(\.path)
            var bar: [String: Any]?
            for top in NSApp.mainMenu?.items ?? [] {
                if let found = top.submenu?.items.first(where: { $0.identifier == NSMenuItem.importFromDeviceIdentifier }) {
                    top.submenu?.update()
                    bar = describe(found)
                    bar?["menu"] = top.submenu?.title ?? ""
                }
            }
            reply(["shown": shown, "temp": tempRoot.path, "tempFiles": files, "barItem": bar ?? NSNull(),
                   "requestor": webView.validRequestor(forSendType: nil, returnType: .pdf) as AnyObject? === webView], nil)

        // A scan ({pdf}) or a photo ({image, type}) as Continuity Camera hands one over, through the web view's
        // readSelection, the method AppKit calls.
        case "debugImport":
            let board = NSPasteboard(name: NSPasteboard.Name("SmartSignDebug-\(UUID().uuidString)"))
            board.clearContents()
            if let b64 = body["pdf"] as? String, let data = Data(base64Encoded: b64) { board.setData(data, forType: .pdf) }
            if let b64 = body["image"] as? String, let data = Data(base64Encoded: b64) {
                board.setData(data, forType: NSPasteboard.PasteboardType(body["type"] as? String ?? UTType.png.identifier))
            }
            let ok = webView.readSelection(from: board)
            board.releaseGlobally()
            reply(ok, nil)

        // The Finder service with a pasteboard of file URLs ({paths}).
        case "debugService":
            let board = NSPasteboard(name: NSPasteboard.Name("SmartSignDebug-\(UUID().uuidString)"))
            board.clearContents()
            board.writeObjects((body["paths"] as? [String] ?? []).map { URL(fileURLWithPath: $0) as NSURL })
            var error: NSString?
            signFiles(board, userData: nil, error: &error)
            board.releaseGlobally()
            reply(["error": error ?? NSNull()], nil)

        default:
            reply(nil, "Unknown command")
        }
    }
    #endif
}

/// Continuity Camera asks the responder chain who takes a photo or a scan; the web view, the window's first
/// responder, says it does. See Sending.importFrom.
extension DropWebView: NSServicesMenuRequestor {
    override func validRequestor(forSendType sendType: NSPasteboard.PasteboardType?, returnType: NSPasteboard.PasteboardType?) -> Any? {
        if sendType == nil || sendType?.rawValue.isEmpty == true, let type = returnType, NSImage.imageTypes.contains(type.rawValue) {
            return self
        }
        return super.validRequestor(forSendType: sendType, returnType: returnType)
    }

    func readSelection(from pboard: NSPasteboard) -> Bool {
        sending.importFrom(pboard)
    }
}

let sending = Sending()

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
