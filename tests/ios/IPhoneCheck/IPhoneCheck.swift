// SANPO LOG — iPhone check: real iOS Safari in the iPhone simulator (GitHub's Mac, .github/workflows/iphone.yml).
// Like a person: open the site, いまいる町を、ぬる (location: allow), さんぽ with a simulated walk,
// pinch and drag the map, then ホーム画面に追加 and open it from the home screen (the notch and the home bar).
// Each step leaves a photo (SHOTS) and a line in notes.txt; a few things are checked outright.
import XCTest
import CoreLocation

final class IPhoneCheck: XCTestCase {
    let env = ProcessInfo.processInfo.environment
    lazy var site = env["SITE"] ?? "https://bakanori.github.io/sanpo-log/"
    lazy var shots = env["SHOTS"] ?? NSTemporaryDirectory()
    @MainActor var safari: XCUIApplication { XCUIApplication(bundleIdentifier: "com.apple.mobilesafari") }
    @MainActor var springboard: XCUIApplication { XCUIApplication(bundleIdentifier: "com.apple.springboard") }
    var notes: [String] = []
    var n = 0

    // 吾妻橋三丁目 → 本所吾妻橋 → 押上 (about 600 m, east along 浅草通り)
    let start = (35.7105, 139.8075)
    let route: [(Double, Double)] = (0...12).map { (i: Int) -> (Double, Double) in
        let k = Double(i)
        let lat: Double = 35.7105 - 0.00005 * k
        let lng: Double = 139.8075 + 0.0005 * k
        return (lat, lng)
    }

    // v2.38.3: two tests on the same iPhone, in order — 1 Safari (the site, the walk, fingers), 2 the home screen.
    // Safari's Share sheet sometimes drops the test (no reason written, then a fresh iPhone from the start);
    // now only test 2 is run again (xcodebuild -retry-tests-on-failure), on the same iPhone, and its notes say so.
    override func setUp() {
        continueAfterFailure = true
        if let t = try? String(contentsOfFile: shots + "/notes.txt", encoding: .utf8), !t.isEmpty { notes = t.components(separatedBy: "\n") }
        n = ((try? FileManager.default.contentsOfDirectory(atPath: shots)) ?? []).filter { $0.hasSuffix(".png") }.count
    }
    override func tearDown() { save() }

    func note(_ s: String) { print("CHECK " + s); notes.append(s); save() }
    func save() {
        try? FileManager.default.createDirectory(atPath: shots, withIntermediateDirectories: true)
        try? notes.joined(separator: "\n").write(toFile: shots + "/notes.txt", atomically: true, encoding: .utf8)
    }
    @MainActor func shot(_ name: String) {
        n += 1
        let s = XCUIScreen.main.screenshot(), file = String(format: "%02d_%@", n, name)
        let a = XCTAttachment(screenshot: s); a.name = file; a.lifetime = .keepAlways; add(a)
        try? FileManager.default.createDirectory(atPath: shots, withIntermediateDirectories: true)
        try? s.pngRepresentation.write(to: URL(fileURLWithPath: shots).appendingPathComponent(file + ".png"))
    }
    @MainActor func dump(_ app: XCUIApplication, _ name: String) {   // what was on the screen, for when a step could not find its button
        try? app.debugDescription.write(toFile: shots + "/" + name + ".txt", atomically: true, encoding: .utf8)
    }
    @MainActor func put(_ p: (Double, Double)) { XCUIDevice.shared.location = XCUILocation(location: CLLocation(latitude: p.0, longitude: p.1)) }

    /// System and site questions (location): allow. Safari's own first-run sheets: close.
    @MainActor @discardableResult func answer(_ apps: [XCUIApplication], for seconds: Double = 3) -> Bool {
        let end = Date().addingTimeInterval(seconds); var did = false
        while Date() < end {
            for app in apps where app.state == .runningForeground || app.state == .runningBackground {
                let al = app.alerts.firstMatch
                if al.exists {
                    let yes = al.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Allow' OR label == 'OK' OR label == 'Continue'")).firstMatch
                    if yes.exists { note("asked: \"\(al.label)\" → \(yes.label)"); yes.tap(); did = true; continue }
                }
                if app.webViews.count == 0 {   // Safari's own first-run sheets (before any page)
                    for l in ["Continue", "Not Now", "Close", "Dismiss"] {
                        let b = app.buttons[l]
                        if b.exists && b.isHittable { note("closed \(l)"); b.tap(); did = true }
                    }
                }
            }
            Thread.sleep(forTimeInterval: 0.5)
        }
        return did
    }
    /// Safari's own tip balloons ("View Bookmarks, Share Menu, and Open Tabs") sit over the page's buttons: close them.
    @MainActor func closeTips() {
        for _ in 0..<3 {
            let x = safari.popovers.buttons["Close"], y = safari.buttons["xmark.circle.fill"]
            if x.exists && x.isHittable { x.tap() } else if y.exists && y.isHittable { y.tap() } else { return }
            note("closed a Safari tip"); Thread.sleep(forTimeInterval: 0.8)
        }
    }
    /// The first of these that can be pressed now (a page keeps hidden copies of some buttons).
    @MainActor func ready(_ web: XCUIElement, _ pred: String, timeout: Double) -> XCUIElement? {
        let q = web.descendants(matching: .any).matching(NSPredicate(format: pred)), end = Date().addingTimeInterval(timeout)
        repeat {
            for e in q.allElementsBoundByIndex where e.exists && e.isHittable { return e }
            Thread.sleep(forTimeInterval: 0.5)
        } while Date() < end
        return nil
    }
    @MainActor func label(_ web: XCUIElement, _ pred: String) -> XCUIElement {
        web.descendants(matching: .any).matching(NSPredicate(format: pred)).firstMatch
    }
    @MainActor func frame(_ e: XCUIElement) -> CGRect? { e.exists ? e.frame : nil }
    @MainActor func scale(_ web: XCUIElement) -> String {
        let t = web.staticTexts.matching(NSPredicate(format: "label MATCHES %@", "^[0-9.]+ k?m$")).firstMatch
        return t.exists ? t.label : "?"
    }

    @MainActor func test1_Safari() throws {
        let screen = XCUIScreen.main.screenshot().image.size
        note("screen \(Int(screen.width))×\(Int(screen.height)) pt, site \(site)")
        put(start)

        // 1. open the site in Safari
        safari.launch()
        answer([safari, springboard], for: 3)
        XCUIDevice.shared.system.open(URL(string: site)!)
        let web = safari.webViews.firstMatch
        let go = web.buttons["いまいる町を、ぬる"]
        if !go.waitForExistence(timeout: 40) { answer([safari, springboard], for: 3) }
        guard go.waitForExistence(timeout: 20) else { shot("open_failed"); dump(safari, "safari_open"); XCTFail("the first screen did not come"); return }
        Thread.sleep(forTimeInterval: 2); shot("safari_first")
        closeTips()
        note("Safari: the first screen (いまいる町を、ぬる)")

        // 2. いまいる町を、ぬる → location → the town's city opens, いま ここ
        Thread.sleep(forTimeInterval: 2); closeTips()   // Safari's tip balloon can come a moment late (a large iPhone)
        go.tap()
        answer([safari, springboard], for: 6)
        // the town's own page opens (its name, 行った): a photo, then × — the map with いま ここ
        var town = ready(web, "label == '閉じる'", timeout: 15)
        if town == nil {   // the press went to a late tip: close it, press once more
            closeTips()
            if go.exists && go.isHittable { note("いまいる町を、ぬる: once more"); go.tap(); answer([safari, springboard], for: 6); town = ready(web, "label == '閉じる'", timeout: 20) }
        }
        if let x = town {
            Thread.sleep(forTimeInterval: 2); shot("safari_town"); note("Safari: the town's page opened")
            // two fingers on the town's page: the whole screen must not zoom (v2.31.2 — only the map zooms)
            let st = label(web, "label BEGINSWITH '設定'"), g0 = frame(st)
            web.pinch(withScale: 2.2, velocity: 1.2); Thread.sleep(forTimeInterval: 1.5)
            let g1 = frame(st); shot("town_pinch")
            note("pinch on the town's page: the screen stayed: \(g0 == g1)")
            XCTAssertEqual(g0, g1, "two fingers on a page zoomed the whole screen")
            if let x2 = ready(web, "label == '閉じる'", timeout: 3) { x2.tap() } else { x.tap() }
            Thread.sleep(forTimeInterval: 1.5)
        } else { shot("town_not_open"); dump(safari, "safari_town"); XCTFail("the town's page did not open") }
        let setting = label(web, "label BEGINSWITH '設定'")
        let rec = ready(web, "label == 'さんぽの道のりを記録する'", timeout: 20)
        closeTips(); Thread.sleep(forTimeInterval: 1); shot("safari_here")
        if let card = ready(web, "label == 'あとで'", timeout: 1) { note("Safari: a card is out (あとで)"); card.tap(); Thread.sleep(forTimeInterval: 1) }

        // 3. さんぽ: a walk of about 600 m — いま ここ and the line follow
        if let rec = rec {
            rec.tap(); Thread.sleep(forTimeInterval: 1)
            if let go = ready(web, "label == 'はじめる'", timeout: 6) {   // the first time: what さんぽ does, はじめる / やめておく
                shot("walk_explain"); go.tap(); note("さんぽ: はじめる")
            }
            answer([safari, springboard], for: 3)
            for (i, p) in route.enumerated() {
                put(p); Thread.sleep(forTimeInterval: 1.6)
                if i == 0 || i == route.count / 2 || i == route.count - 1 { shot("walk_\(i)") }
            }
            note("さんぽ: walked \(route.count) points")
        } else { note("さんぽ button not found"); dump(safari, "safari_walk"); XCTFail("no さんぽ button on the map") }

        // 4. fingers: pinch the map in, then drag it — the map moves, the page itself must not zoom or scroll
        let f0 = frame(setting), s0 = scale(web)
        web.pinch(withScale: 2.2, velocity: 1.2); Thread.sleep(forTimeInterval: 1.5)
        let f1 = frame(setting), s1 = scale(web); shot("pinch")
        note("pinch: scale \(s0) → \(s1); 設定 stayed: \(f0 == f1)")
        if s0 != "?" { XCTAssertNotEqual(s0, s1, "pinching did not zoom the map") }
        XCTAssertEqual(f0, f1, "pinching zoomed or moved the page itself")
        let a = web.coordinate(withNormalizedOffset: CGVector(dx: 0.55, dy: 0.42)), b = web.coordinate(withNormalizedOffset: CGVector(dx: 0.3, dy: 0.55))
        a.press(forDuration: 0.05, thenDragTo: b); Thread.sleep(forTimeInterval: 1)
        let f2 = frame(setting); shot("drag")
        note("drag: 設定 stayed: \(f1 == f2)")
        XCTAssertEqual(f1, f2, "dragging the map scrolled the page itself")
        try? "1".write(toFile: shots + "/safari-done.txt", atomically: true, encoding: .utf8)
    }

    @MainActor func test2_HomeScreen() throws {
        let screen = XCUIScreen.main.screenshot().image.size
        let tf = shots + "/home-tries.txt", k = (Int((try? String(contentsOfFile: tf, encoding: .utf8)) ?? "0") ?? 0) + 1
        try? String(k).write(toFile: tf, atomically: true, encoding: .utf8)
        guard FileManager.default.fileExists(atPath: shots + "/safari-done.txt") else { XCTFail("test 1 did not reach the end"); return }
        if k > 1 {   // the last go stopped partway: clear what it left open
            note("home screen: once more (go \(k))")
            safari.activate(); Thread.sleep(forTimeInterval: 2)
            _ = tapFirst([safari.buttons["Cancel"], safari.buttons["Close"], safari.buttons["Done"]], wait: 2)
        }
        Thread.sleep(forTimeInterval: 2)

        // 5. ホーム画面に追加 → open it from the home screen
        guard addToHomeScreen() else { shot("add_failed"); XCTFail("could not add to the home screen"); return }
        XCUIDevice.shared.press(.home); Thread.sleep(forTimeInterval: 1.5)
        let icon = springboard.icons["SANPO LOG"]
        // a busy simulator can take a while to put the icon on the home screen
        guard icon.waitForExistence(timeout: 40) else { shot("no_icon"); dump(springboard, "springboard"); XCTFail("no SANPO LOG icon"); return }
        Thread.sleep(forTimeInterval: 2)
        for _ in 0..<4 where !icon.isHittable { springboard.swipeLeft(); Thread.sleep(forTimeInterval: 1) }
        shot("home_screen")
        icon.tap(); Thread.sleep(forTimeInterval: 3)
        var opened = webApp()
        if opened == nil && icon.exists && icon.isHittable { note("the icon once more"); icon.tap(); Thread.sleep(forTimeInterval: 3); opened = webApp() }
        guard let found = opened else { shot("app_not_found"); dump(springboard, "springboard_app"); XCTFail("the home-screen app was not found"); return }
        let (wa, wid) = found
        note("home-screen app runs as: \(wid)")
        let wweb = wa.webViews.firstMatch
        if let wgo = ready(wweb, "label == 'いまいる町を、ぬる'", timeout: 30) {
            Thread.sleep(forTimeInterval: 1.5); shot("app_first")
            wgo.tap(); answer([wa, springboard], for: 6)
            var x = ready(wweb, "label == '閉じる'", timeout: 25)
            if x == nil { note("app: the town's page is slow — waiting more"); answer([wa, springboard], for: 4); x = ready(wweb, "label == '閉じる'", timeout: 30) }   // v2.38.3: a cold home-screen app can be slow to find where it is
            if let x = x { Thread.sleep(forTimeInterval: 2); shot("app_town"); x.tap(); Thread.sleep(forTimeInterval: 1.5) }
        } else { note("app: its first screen did not come"); dump(wa, "webapp_first") }
        // v2.38.3: whatever is still over the map (a late page, a card): close it, like a person would
        for _ in 0..<2 {
            if let c = ready(wweb, "label == 'あとで'", timeout: 1) { note("app: a card is out (あとで)"); c.tap(); Thread.sleep(forTimeInterval: 1) }
            if let x = ready(wweb, "label == '閉じる'", timeout: 1) { note("app: a page was still open — closed it"); x.tap(); Thread.sleep(forTimeInterval: 1.5) }
        }
        let ws = ready(wweb, "label BEGINSWITH '設定'", timeout: 15), walk = ready(wweb, "label == 'さんぽの道のりを記録する'", timeout: 10)
        Thread.sleep(forTimeInterval: 1); shot("app_here")
        // the safe areas: the status bar (Dynamic Island 59 pt, notch 47, none 20) and the home bar (34 pt on a phone without a home button)
        let island = screen.height >= 852, notch = screen.height >= 812
        let top: CGFloat = island ? 59 : (notch ? 47 : 20), bottom: CGFloat = notch ? 34 : 0
        if let ws = ws, let walk = walk {
            note("app: 設定 top \(Int(ws.frame.minY)) (status bar ends ≈ \(Int(top))), さんぽ bottom \(Int(walk.frame.maxY)) of \(Int(screen.height)) (home bar ≈ \(Int(bottom)))")
            XCTAssertGreaterThanOrEqual(ws.frame.minY, top, "設定 is under the status bar / notch")
            XCTAssertLessThanOrEqual(walk.frame.maxY, screen.height - bottom, "さんぽ is under the home bar")
        } else { note("app: 設定 / さんぽ not found on the map"); dump(wa, "webapp"); XCTFail("the home-screen app's map did not come") }
    }

    @MainActor func webApp() -> (XCUIApplication, String)? {
        let ids = ["com.apple.webapp", "com.apple.WebSheet", "com.apple.mobilesafari.webapp"]
        for _ in 0..<30 {
            for id in ids {
                let a = XCUIApplication(bundleIdentifier: id)
                if a.state == .runningForeground && a.webViews.firstMatch.waitForExistence(timeout: 2) { return (a, id) }
            }
            Thread.sleep(forTimeInterval: 1)
        }
        note("apps: " + ids.map { "\($0)=\(XCUIApplication(bundleIdentifier: $0).state.rawValue)" }.joined(separator: " "))
        return nil
    }

    @MainActor @discardableResult func tapFirst(_ es: [XCUIElement], wait: Double = 2) -> String? {
        let end = Date().addingTimeInterval(wait)
        repeat {
            for e in es where e.exists && e.isHittable { let l = e.label; e.tap(); return l }
            Thread.sleep(forTimeInterval: 0.3)
        } while Date() < end
        return nil
    }

    @MainActor func addToHomeScreen() -> Bool {
        for attempt in 1...2 {   // the simulator is sometimes slow to give the sheet the page's icon: then once more
            if addOnce() { return true }
            note("「Add」 did not come (try \(attempt))")
            _ = tapFirst([safari.buttons["Cancel"], safari.buttons["Close"], safari.navigationBars.buttons.firstMatch], wait: 3)
            Thread.sleep(forTimeInterval: 2)
        }
        return false
    }

    @MainActor func addOnce() -> Bool {
        // v2.38.3: start each go from the page freshly opened — Safari's bar is then full (Share is on it), and nothing
        // a last go left open (a menu, a sheet) is in the way. The records stay; only the page is opened again.
        safari.activate(); Thread.sleep(forTimeInterval: 1)
        XCUIDevice.shared.system.open(URL(string: site)!); Thread.sleep(forTimeInterval: 4)
        answer([safari, springboard], for: 2); closeTips()
        note("Safari: the page opened again, looking for Share")
        let share = NSPredicate(format: "label == 'Share' OR identifier == 'ShareButton'")
        let add = safari.descendants(matching: .any).matching(NSPredicate(format: "label == 'Add to Home Screen'")).firstMatch
        var got = tapFirst([safari.buttons.matching(share).firstMatch])
        if got == nil {   // newer Safari: the ⋯ menu first — 「Add to Home Screen」 may be in it, else Share
            if let m = tapFirst([safari.buttons.matching(NSPredicate(format: "label IN {'More', 'Page Menu', 'Show Page Menu', 'Options'} OR identifier IN {'PageFormatMenuButton', 'MoreMenuButton'}")).firstMatch]) {
                note("Safari menu: \(m)"); Thread.sleep(forTimeInterval: 1.5)
                if add.exists && add.isHittable { note("Safari menu has Add to Home Screen"); got = "menu" }
                else { got = tapFirst([safari.descendants(matching: .any).matching(share).firstMatch], wait: 3) }
            }
        }
        guard got != nil else { note("no Share button"); dump(safari, "safari_share"); return false }
        _ = add.waitForExistence(timeout: 10); Thread.sleep(forTimeInterval: 1)
        for _ in 0..<4 where !(add.exists && add.isHittable) {
            let sheet = safari.otherElements["ShareSheet.RemoteContainerView"]
            (sheet.exists ? sheet : safari).swipeUp(); Thread.sleep(forTimeInterval: 1.5)
        }
        guard add.exists && add.isHittable else { note("no Add to Home Screen"); dump(safari, "safari_sharesheet"); return false }
        add.tap(); Thread.sleep(forTimeInterval: 2)
        shot("add_sheet")
        // 「Add」 is grey until the sheet has the page's icon: wait until it can be pressed, then press where it is
        let addBtn = safari.buttons["Add"], end = Date().addingTimeInterval(30)
        while Date() < end && !(addBtn.exists && addBtn.isEnabled) { Thread.sleep(forTimeInterval: 0.5) }
        guard addBtn.exists && addBtn.isEnabled else { note("「Add」 stayed grey"); dump(safari, "safari_add"); return false }
        Thread.sleep(forTimeInterval: 1)
        let f = addBtn.frame
        safari.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0)).withOffset(CGVector(dx: f.midX, dy: f.midY)).tap()
        // the sheet goes away once it is added; if it stays, press 「Add」 once more
        let gone = Date().addingTimeInterval(8)
        while Date() < gone && addBtn.exists { Thread.sleep(forTimeInterval: 0.5) }
        if addBtn.exists && addBtn.isEnabled { addBtn.tap(); Thread.sleep(forTimeInterval: 3) }
        if addBtn.exists { note("the add sheet stayed"); return false }
        note("added to the home screen"); Thread.sleep(forTimeInterval: 2)
        return true
    }
}
