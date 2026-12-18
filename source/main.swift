// Smart Sign: a small native Mac app around the signing page (Sign.html).
// Documents stay on this Mac: the page is bundled, network navigation is blocked,
// and saved signatures and details live in ~/Library/Application Support/Smart Sign/store.json.
// The only network request is the update check against the app's GitHub releases.

import Cocoa
import CryptoKit
import UniformTypeIdentifiers
import WebKit
#if canImport(FoundationModels)
import FoundationModels
#endif

// MARK: Apple Intelligence (on-device model, macOS 26+)

#if canImport(FoundationModels)
@available(macOS 26.0, *)
enum FieldFinder {
    static var status: String {
        switch SystemLanguageModel.default.availability {
        case .available: return "available"
        case .unavailable(let reason): return "\(reason)"
        }
    }

    static let instructions = """
    You find the places in a document where the person signing it must fill in their own details. \
    You get the document's short lines, each with an id. A line of underscores is a blank to write on. \
    Return one field for each label that asks the signer for one of the listed kinds. \
    Use the kind signatureOverName only for captions that mention a name, such as "Signature over printed name". \
    A label that just says "Signature" or "Signed" is the kind signature. \
    Labels may be short forms, such as "Emp. No." or "Employee #" for an employee number, or "Dept." for department. \
    Use blank "above" when the label is a caption under a blank line, and "right" when the blank follows the label. \
    Skip labels meant for someone else, such as a witness, a notary or the other party. \
    Only use line ids that appear in the document. If nothing matches, return an empty list.
    """

    /// lines: (id, text) pairs. Returns [lineId, label, kind, blank] dictionaries.
    static func find(lines: [(String, String)], kinds: [String], signer: String) async throws -> [[String: String]] {
        let field = DynamicGenerationSchema(
            name: "Field",
            description: "A place where the signer writes something",
            properties: [
                .init(name: "lineId", description: "Id of the line that holds the label, such as L12",
                      schema: DynamicGenerationSchema(type: String.self)),
                .init(name: "label", description: "The label words, copied exactly from that line",
                      schema: DynamicGenerationSchema(type: String.self)),
                .init(name: "kind", description: "What the signer should put there",
                      schema: DynamicGenerationSchema(name: "Kind", anyOf: kinds)),
                .init(name: "blank", description: "right: the blank follows the label. above: the label is a caption under a blank line.",
                      schema: DynamicGenerationSchema(name: "Blank", anyOf: ["right", "above"])),
            ]
        )
        let root = DynamicGenerationSchema(name: "Fields", properties: [
            .init(name: "fields", schema: DynamicGenerationSchema(arrayOf: DynamicGenerationSchema(referenceTo: "Field"), maximumElements: 40)),
        ])
        let schema = try GenerationSchema(root: root, dependencies: [field])
        let session = LanguageModelSession(instructions: instructions)
        let doc = lines.map { "\($0.0): \($0.1)" }.joined(separator: "\n")
        let prompt = (signer.isEmpty ? "" : "The signer is \(signer).\n")
            + "Kinds: \(kinds.joined(separator: ", "))\n\nDocument lines:\n\(doc)"
        let response = try await session.respond(
            to: prompt, schema: schema,
            options: GenerationOptions(sampling: .greedy)
        )
        guard case .structure(let props, _) = response.content.kind,
              let list = props["fields"], case .array(let items) = list.kind else { return [] }
        return items.compactMap { item -> [String: String]? in
            guard case .structure(let p, _) = item.kind else { return nil }
            func text(_ key: String) -> String? {
                if case .string(let s)? = p[key]?.kind { return s }
                return nil
            }
            guard let id = text("lineId"), let label = text("label"), let kind = text("kind") else { return nil }
            return ["lineId": id, "label": label, "kind": kind, "blank": text("blank") ?? "right"]
        }
    }
}
#endif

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
        let json = (try? JSONSerialization.data(withJSONObject: store)) ?? Data("{}".utf8)
        let boot = "window.__signStore = \(String(data: json, encoding: .utf8) ?? "{}");"
        content.addUserScript(WKUserScript(source: boot, injectionTime: .atDocumentStart, forMainFrameOnly: true))

        let config = WKWebViewConfiguration()
        config.userContentController = content
        config.websiteDataStore = .nonPersistent() // WebKit keeps nothing on disk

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
        if !window.setFrameUsingName("SignMain") { window.center() }
        window.setFrameAutosaveName("SignMain")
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
        #if SIGN_DEV
        if let path = env["SIGN_DEBUG_HITTEST"] { debugHitTest(to: path) }
        #endif

        for arg in CommandLine.arguments.dropFirst() where !arg.hasPrefix("-") {
            if FileManager.default.fileExists(atPath: arg) { pendingOpen.append(URL(fileURLWithPath: arg)) }
        }

        if let page = Bundle.main.url(forResource: "Sign", withExtension: "html") {
            webView.loadFileURL(page, allowingReadAccessTo: page.deletingLastPathComponent())
        }
        NSEvent.addLocalMonitorForEvents(
            matching: [.leftMouseDown, .rightMouseDown, .keyDown, .scrollWheel, .mouseMoved, .leftMouseDragged]
        ) { [weak self] event in
            self?.lastInput = event.timestamp
            return event
        }
        if !background { NSApp.activate(ignoringOtherApps: true) }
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

    // MARK: Pasting onto the page

    /// What is on the clipboard, for pasting onto a page: a picture (as PNG or JPEG bytes) or plain text.
    func readPasteboard() -> [String: Any] {
        let board = NSPasteboard.general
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
        guard let data = try? Data(contentsOf: storeURL),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
        store = obj
    }

    func saveStore() {
        guard let data = try? JSONSerialization.data(withJSONObject: store, options: [.prettyPrinted]) else { return }
        try? data.write(to: storeURL, options: .atomic)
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
            saveStore()
            replyHandler(true, nil)

        case "open":
            let kinds = body["kinds"] as? [String] ?? ["pdf", "image"]
            let multiple = body["multiple"] as? Bool ?? true
            #if SIGN_DEV
            // Test runs pick this file without a panel.
            if let path = env["SIGN_DEBUG_PICK"] { Self.send([URL(fileURLWithPath: path)], to: replyHandler); return }
            #endif
            present(NSOpenPanel.self, setUp: { panel in
                panel.allowedContentTypes = (kinds.contains("pdf") ? [UTType.pdf] : []) + (kinds.contains("image") ? [.png, .jpeg] : [])
                    + (kinds.contains("picture") ? [.image] : [])
                panel.allowsMultipleSelection = multiple
            }) { panel, result in
                guard result == .OK else { replyHandler(nil, nil); return }
                Self.send(panel.urls, to: replyHandler)
            }

        case "saveFiles":
            let raw = body["files"] as? [[String: Any]] ?? []
            let files = raw.compactMap { f -> (name: String, data: Data)? in
                guard let name = f["name"] as? String, let b64 = f["data"] as? String,
                      let data = Data(base64Encoded: b64) else { return nil }
                return (name, data)
            }
            guard !files.isEmpty else { replyHandler(["error": "Nothing to save."], nil); return }
            let dir = body["dir"] as? String ?? ""
            present(NSOpenPanel.self, setUp: { panel in
                panel.canChooseFiles = false
                panel.canChooseDirectories = true
                panel.canCreateDirectories = true
                panel.prompt = "Save Here"
                panel.message = files.count == 1 ? "Choose a folder for the file." : "Choose a folder for the \(files.count) files."
                if !dir.isEmpty { panel.directoryURL = URL(fileURLWithPath: dir, isDirectory: true) }
            }) { panel, result in
                guard result == .OK, let dir = panel.url else { replyHandler(nil, nil); return }
                do {
                    let count = try PDFTools.write(files, into: dir)
                    replyHandler(["dir": dir.path, "count": count], nil)
                } catch {
                    replyHandler(["error": error.localizedDescription], nil)
                }
            }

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

        case "convert":
            present(NSOpenPanel.self, setUp: { panel in
                panel.allowedContentTypes = PDFTools.imageTypes + PDFTools.documentTypes
                panel.allowsMultipleSelection = true
                panel.message = "Choose images or documents to turn into PDFs."
                panel.prompt = "Convert"
            }) { panel, result in
                guard result == .OK else { replyHandler(nil, nil); return }
                // Documents use AppKit's text layout, so this stays on the main thread.
                DispatchQueue.main.async {
                    var files: [[String: Any]] = []
                    var failed: [String] = []
                    for url in panel.urls {
                        do {
                            let pdf = try PDFTools.convert(url)
                            let name = url.deletingPathExtension().lastPathComponent + ".pdf"
                            files.append(["data": pdf.base64EncodedString(), "name": name, "path": ""])
                        } catch {
                            failed.append(url.lastPathComponent)
                        }
                    }
                    replyHandler(["files": files, "failed": failed], nil)
                }
            }

        case "warmPanels":
            warmFilePanels()
            replyHandler(true, nil)

        case "preparePanel":
            preparePanel(body["kind"] as? String == "save" ? NSSavePanel.self : NSOpenPanel.self)
            replyHandler(true, nil)

        case "closeWindow":
            window.performClose(nil)
            replyHandler(true, nil)

        case "save":
            guard let b64 = body["data"] as? String, let data = Data(base64Encoded: b64) else {
                replyHandler(["error": "Nothing to save."], nil); return
            }
            #if SIGN_DEV
            // Test runs write into a folder instead of asking where.
            if let dir = env["SIGN_DEBUG_SAVE_DIR"] {
                let url = URL(fileURLWithPath: dir).appendingPathComponent(body["name"] as? String ?? "signed.pdf")
                do {
                    try data.write(to: url, options: .atomic)
                    replyHandler(["path": url.path, "name": url.lastPathComponent], nil)
                } catch {
                    replyHandler(["error": error.localizedDescription], nil)
                }
                return
            }
            #endif
            let png = body["type"] as? String == "png"
            let name = body["name"] as? String ?? "signed.pdf"
            let dir = body["dir"] as? String ?? ""
            present(NSSavePanel.self, setUp: { panel in
                panel.allowedContentTypes = png ? [.png] : [.pdf]
                panel.canCreateDirectories = true
                panel.nameFieldStringValue = name
                if !dir.isEmpty { panel.directoryURL = URL(fileURLWithPath: dir, isDirectory: true) }
            }) { panel, result in
                guard result == .OK, let url = panel.url else { replyHandler(nil, nil); return }
                do {
                    try data.write(to: url, options: .atomic)
                    replyHandler(["path": url.path, "name": url.lastPathComponent], nil)
                } catch {
                    replyHandler(["error": error.localizedDescription], nil)
                }
            }

        case "copyImage":
            guard let b64 = body["data"] as? String, let data = Data(base64Encoded: b64) else {
                replyHandler(false, nil); return
            }
            let board = NSPasteboard.general
            board.clearContents()
            if let image = NSImage(data: data) {
                board.writeObjects([image])
            }
            board.setData(data, forType: .png)
            replyHandler(true, nil)

        case "readPasteboard":
            replyHandler(readPasteboard(), nil)

        case "pdfDefault":
            replyHandler(isDefaultPDFApp(), nil)

        case "makePdfDefault":
            makeDefaultPDFApp { ok, error in replyHandler(["ok": ok, "error": error ?? ""], nil) }

        case "reveal":
            if let path = body["path"] as? String {
                NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: path)])
            }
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

        case "aiStatus":
            #if canImport(FoundationModels)
            if #available(macOS 26.0, *) { replyHandler(FieldFinder.status, nil); return }
            #endif
            replyHandler("unsupported", nil)

        case "aiFields":
            #if canImport(FoundationModels)
            if #available(macOS 26.0, *) {
                let raw = body["lines"] as? [[String: Any]] ?? []
                let lines = raw.compactMap { l -> (String, String)? in
                    guard let id = l["id"] as? String, let text = l["text"] as? String else { return nil }
                    return (id, text)
                }
                let kinds = body["kinds"] as? [String] ?? []
                let signer = body["signer"] as? String ?? ""
                Task { @MainActor in
                    do {
                        let fields = try await FieldFinder.find(lines: lines, kinds: kinds, signer: signer)
                        replyHandler(["fields": fields], nil)
                    } catch {
                        replyHandler(["error": error.localizedDescription], nil)
                    }
                }
                return
            }
            #endif
            replyHandler(["error": "Apple Intelligence isn’t available on this Mac."], nil)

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
            DispatchQueue.global(qos: .userInitiated).async {
                do {
                    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
                    if let pdf { try pdf.write(to: dir.appendingPathComponent("document.pdf"), options: .atomic) }
                    try Data(state.utf8).write(to: dir.appendingPathComponent("state.json"), options: .atomic)
                    DispatchQueue.main.async { replyHandler(true, nil) }
                } catch {
                    DispatchQueue.main.async { replyHandler(["error": error.localizedDescription], nil) }
                }
            }

        case "docRead":
            guard let dir = docDir(body["id"]) else { replyHandler(nil, nil); return }
            DispatchQueue.global(qos: .userInitiated).async {
                let pdf = (try? Data(contentsOf: dir.appendingPathComponent("document.pdf")))?.base64EncodedString()
                let state = (try? Data(contentsOf: dir.appendingPathComponent("state.json"))).flatMap { String(data: $0, encoding: .utf8) }
                DispatchQueue.main.async {
                    guard let pdf, let state else { replyHandler(nil, nil); return }
                    replyHandler(["pdf": pdf, "state": state], nil)
                }
            }

        // A file from Recent. Only PDFs and pictures, the kinds the app opens.
        case "readFile":
            let path = body["path"] as? String ?? ""
            let url = URL(fileURLWithPath: path)
            guard !path.isEmpty, ["pdf", "png", "jpg", "jpeg"].contains(url.pathExtension.lowercased()),
                  FileManager.default.isReadableFile(atPath: path) else { replyHandler(nil, nil); return }
            NSDocumentController.shared.noteNewRecentDocumentURL(url)
            DispatchQueue.global(qos: .userInitiated).async {
                let file = Self.payload(for: url)
                DispatchQueue.main.async { replyHandler(file, nil) }
            }

        case "docDelete":
            if let dir = docDir(body["id"]) { try? FileManager.default.removeItem(at: dir) }
            replyHandler(true, nil)

        case "installUpdate":
            DispatchQueue.main.async { [self] in
                restartToUpdate()
                replyHandler(false, nil) // still running: the person kept their unsaved changes
            }

        #if SIGN_DEV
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
                NSEvent.mouseEvent(with: type, location: at, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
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
            if let down = event(.leftMouseDown) { webView.mouseDown(with: down) }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.07) { [self] in
                if let up = event(.leftMouseUp) { webView.mouseUp(with: up) }
                replyHandler(true, nil)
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
    nonisolated static func send(_ urls: [URL], to replyHandler: @escaping (Any?, String?) -> Void) {
        DispatchQueue.global(qos: .userInitiated).async {
            let files = urls.compactMap(payload(for:))
            DispatchQueue.main.async { replyHandler(["files": files], nil) }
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
        present(NSOpenPanel.self, setUp: { panel in
            panel.allowsMultipleSelection = multiple
            panel.canChooseDirectories = false
            panel.allowedContentTypes = [.png, .jpeg, .webP, .pdf]
        }) { panel, result in
            completionHandler(result == .OK ? panel.urls : nil)
        }
    }

    // MARK: File panels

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
        guard NSApp.modalWindow == nil, sparePanel.map({ type(of: $0.panel) != kind }) ?? true else { return }
        // The pressed button reaches the screen first.
        CATransaction.flush()
        let at = ProcessInfo.processInfo.systemUptime
        sparePanel = (kind == NSOpenPanel.self ? NSOpenPanel() : NSSavePanel(), at)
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
    func present<P: NSSavePanel>(
        _ kind: P.Type, setUp: @escaping (P) -> Void, _ done: @escaping (P, NSApplication.ModalResponse) -> Void
    ) {
        // From the run loop, not inside the page's message, so the page's other messages keep flowing meanwhile.
        RunLoop.main.perform(inModes: [.default]) { [self] in
            // The pressed button and its spinner reach the screen before building the panel holds up the app.
            CATransaction.flush()
            let panel = takePanel(kind)
            setUp(panel)
            panelsWarm = true
            #if SIGN_DEV
            // Test runs close the panel by themselves after a moment.
            if let ms = env["SIGN_DEBUG_CANCEL_PANELS"].flatMap(Double.init) {
                let close = Timer(timeInterval: ms / 1000, repeats: false) { _ in panel.cancel(nil) }
                RunLoop.main.add(close, forMode: .common)
            }
            #endif
            done(panel, panel.runModal())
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
        appItem.submenu = appMenu
        main.addItem(appItem)

        let fileItem = NSMenuItem()
        let fileMenu = NSMenu(title: "File")
        fileMenu.addItem(item("New Tab", #selector(menuNewTab), "t"))
        fileMenu.addItem(item("Open…", #selector(menuOpen), "o"))
        let recentItem = NSMenuItem(title: "Open Recent", action: nil, keyEquivalent: "")
        let recentMenu = NSMenu(title: "Open Recent")
        let setName = NSSelectorFromString("_setMenuName:")
        if recentMenu.responds(to: setName) { recentMenu.perform(setName, with: "NSRecentDocumentsMenu") }
        recentMenu.addItem(withTitle: "Clear Menu", action: #selector(NSDocumentController.clearRecentDocuments(_:)), keyEquivalent: "")
        recentItem.submenu = recentMenu
        fileMenu.addItem(recentItem)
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
        windowMenu.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windowMenu.addItem(withTitle: "Zoom", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
        windowMenu.addItem(.separator())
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

    func runDebug() {
        #if SIGN_DEV
        DispatchQueue.main.asyncAfter(deadline: .now() + 2.5) { [self] in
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
                // SIGN_DEBUG_HOLD keeps the window up a little longer, so a test can capture it whole.
                let hold = Double(env["SIGN_DEBUG_HOLD"] ?? "") ?? 0
                DispatchQueue.main.asyncAfter(deadline: .now() + 1.5 + hold) { [self] in
                    webView.takeSnapshot(with: nil) { [self] image, _ in
                        if let image, let tiff = image.tiffRepresentation,
                           let rep = NSBitmapImageRep(data: tiff),
                           let png = rep.representation(using: .png, properties: [:]),
                           let out = env["SIGN_DEBUG_SNAPSHOT"] {
                            try? png.write(to: URL(fileURLWithPath: out))
                        }
                        dirty = false
                        NSApp.terminate(nil)
                    }
                }
            }
        }
        #endif
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
