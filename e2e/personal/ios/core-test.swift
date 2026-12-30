// فحص نواة تطبيق آيفون (BridgeCore.swift) بمترجم Swift على لينكس أمام الخادم الحقيقي المحلي.
// التشغيل: e2e/personal/ios/run.sh
import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

nonisolated(unsafe) var failures = 0
nonisolated(unsafe) var checks = 0

func check(_ condition: Bool, _ label: String, _ detail: @autoclosure () -> String = "") {
  checks += 1
  if !condition {
    failures += 1
    print("FAIL \(label) \(detail())")
  }
}

func json(_ data: Data) -> [String: Any] {
  (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
}

func url(_ text: String) -> URL { URL(string: text)! }

@main struct CoreTests {
  static func main() async {
    routes()
    files()
    ranges()
    names()
    let environment = ProcessInfo.processInfo.environment
    let server = url(environment["TW_SERVER"] ?? "http://127.0.0.1:8787")
    requests(server)
    do { try await live(server) } catch { check(false, "live flow threw", "\(error)") }
    print("\(checks) checks, \(failures) failed")
    exit(failures == 0 ? 0 : 1)
  }

  static func routes() {
    check(route(url("tawallaha://app/index.html#/chat")) == .app, "app page stays inside")
    check(route(url("tawallaha://app/api/personal/files/abc")) == .apiFile, "attachment is a file")
    // رابط الملف المحفوظ يحمل خاصية download. تنزيل WebKit لا يمر بمعالج مخططنا، فيُجلب ويُشارك.
    let stored = url("tawallaha://app/api/personal/files/abc")
    check(action(for: stored, download: true) == .share, "stored file with download attribute is shared")
    check(action(for: stored, download: false) == .share, "stored file opened is shared")
    check(action(for: url("blob:tawallaha://app/1234"), download: true) == .save, "local export is saved")
    check(action(for: url("https://wa.me/1"), download: false) == .open, "web link opens outside")
    check(action(for: url("https://example.com/a.pdf"), download: true) == .open, "remote download opens outside")
    check(action(for: url("tawallaha://app/privacy.html"), download: false) == .allow, "bundled page allowed")
    check(action(for: url("tel:123"), download: false) == .cancel, "call links stay blocked")
    check(action(for: url("blob:tawallaha://app/1234"), download: false) == .cancel, "blob is not a page")
    for outside in ["https://wa.me/966500000000", "http://example.com", "mailto:a@b.co"] {
      check(route(url(outside)) == .external, "opens outside", outside)
    }
    for refused in [
      "tel:+966500000000", "facetime:a@b.co", "facetime-audio:a@b.co", "sms:0500000000",
      "tawallaha://evil/index.html", "file:///etc/passwd", "javascript:alert(1)",
    ] {
      check(route(url(refused)) == .blocked, "blocked (no calls, no other origins)", refused)
    }
  }

  static func files() {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent("tw-web-\(getpid())")
    try? FileManager.default.createDirectory(
      at: root.appendingPathComponent("assets"), withIntermediateDirectories: true)
    try? Data("<p>".utf8).write(to: root.appendingPathComponent("index.html"))
    try? Data("1".utf8).write(to: root.appendingPathComponent("assets/a.js"))
    try? Data("secret".utf8).write(
      to: root.deletingLastPathComponent().appendingPathComponent("tw-secret-\(getpid())"))
    check(webFile(root: root, path: "/")?.mime == "text/html; charset=utf-8", "root is index.html")
    check(webFile(root: root, path: "/assets/a.js")?.mime.hasPrefix("text/javascript") == true, "js type")
    for bad in [
      "/../tw-secret-\(getpid())", "/assets/../../tw-secret-\(getpid())", "/%2e%2e/tw-secret-\(getpid())",
      "/nope.js", "/assets",
    ] {
      check(webFile(root: root, path: bad) == nil, "no file outside the bundle", bad)
    }
  }

  static func ranges() {
    let data = Data("0123456789".utf8)
    let full = partial(data, range: nil)
    check(full.status == 200 && full.body == data, "no range is full")
    let head = partial(data, range: "bytes=0-1")
    check(head.status == 206 && head.body == Data("01".utf8), "first bytes")
    check(head.headers["content-range"] == "bytes 0-1/10", "content-range")
    check(partial(data, range: "bytes=8-").body == Data("89".utf8), "open end")
    check(partial(data, range: "bytes=-3").body == Data("789".utf8), "suffix")
    check(partial(data, range: "bytes=20-30").status == 416, "past the end")
  }

  static func names() {
    check(
      fileName(disposition: "attachment; filename*=UTF-8''%D9%81%D8%A7%D8%AA%D9%88%D8%B1%D8%A9.pdf", mime: "application/pdf")
        == "فاتورة.pdf", "server name")
    check(
      fileName(disposition: "inline; filename*=UTF-8''..%2F..%2Fsecret", mime: "image/png") == "secret.png",
      "no directories", fileName(disposition: "inline; filename*=UTF-8''..%2F..%2Fsecret", mime: "image/png"))
    check(fileName(disposition: nil, mime: "audio/mp4") == "file.m4a", "fallback")
    check(fileName(disposition: "inline; filename*=UTF-8''..", mime: "text/plain") == "file.txt", "dots only")
  }

  static func requests(_ server: URL) {
    let client = ApiClient(server: server, device: "iPhone")
    for path in [
      "/index.html", "/api/personal/../admin", "/api/personal/%2e%2e/admin",
      "//evil.example/api/personal/x", "https://evil.example/api/personal/x", "/api/personalx/y",
      "/api/personal/a%2f..%2fb",
    ] {
      check(client.request(BridgeRequest(method: "GET", path: path)) == nil, "refused path", path)
    }
    let made = client.request(
      BridgeRequest(
        method: "POST", path: "/api/personal/commands?x=1",
        headers: [
          "x-tawallaha-client": "personal", "x-tawallaha-account": "a", "Content-Type": "application/json",
          "cookie": "tw_s=stolen", "authorization": "Bearer x", "origin": "https://evil.example",
          "host": "evil.example",
        ], body: Data("{}".utf8)))
    let sent = made?.allHTTPHeaderFields ?? [:]
    let names = Set(sent.keys.map { $0.lowercased() })
    check(made?.url?.host == server.host && made?.url?.port == server.port, "only our server")
    check(made?.url?.path == "/api/personal/commands" && made?.url?.query == "x=1", "path and query")
    check(names.isSuperset(of: ["x-tawallaha-client", "x-tawallaha-account", "content-type"]), "app headers")
    check(names.isDisjoint(with: ["cookie", "authorization", "origin", "host"]), "page cannot set", "\(names)")
    check(sent.first { $0.key.lowercased() == "user-agent" }?.value.contains("iPhone") == true, "device")
  }

  static func live(_ server: URL) async throws {
    let cookies = HTTPCookieStorage.shared
    cookies.cookies?.forEach(cookies.deleteCookie)
    let web = FileManager.default.temporaryDirectory.appendingPathComponent("tw-web-\(UUID().uuidString)", isDirectory: true)
    try FileManager.default.createDirectory(at: web, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: web) }
    let page = Data("<p>public</p>".utf8)
    try page.write(to: web.appendingPathComponent("privacy.html"))
    let state = FileManager.default.temporaryDirectory.appendingPathComponent("tw-state-\(UUID().uuidString)", isDirectory: true)
    defer { try? FileManager.default.removeItem(at: state) }
    let marker = state.appendingPathComponent("departure-unconfirmed")
    var client = ApiClient(server: server, device: "iPhone", web: web, marker: marker)
    let app = ["x-tawallaha-client": "personal", "content-type": "application/json"]

    /** الرسالة كما يرسلها bridge.js، والرد كما يستقبله. */
    func call(
      _ method: String, _ path: String, _ body: Any? = nil, _ headers: [String: String]? = nil,
      raw: Data? = nil, through: ApiClient? = nil
    ) async -> (status: Int, headers: [String: String], body: Data) {
      var message: [String: Any] = ["method": method, "path": "/api/personal" + path, "headers": headers ?? app]
      if let raw { message["body"] = raw.base64EncodedString() }
      if let body { message["body"] = try! JSONSerialization.data(withJSONObject: body).base64EncodedString() }
      let (value, error) = await (through ?? client).reply(to: message)
      guard let value else { return (0, [:], Data((error ?? "").utf8)) }
      return (
        value["status"] as! Int, value["headers"] as! [String: String],
        Data(base64Encoded: value["body"] as! String)!)
    }

    func signIn(_ email: String) async throws -> String {
      let start = await call("POST", "/auth/email/start", ["email": email, "lang": "ar"])
      check(start.status == 200, "email start", "\(start.status) \(String(decoding: start.body, as: UTF8.self))")
      var codeRequest = URLRequest(url: server.appendingPathComponent("__test/code"))
      var parts = URLComponents(url: codeRequest.url!, resolvingAgainstBaseURL: false)!
      parts.queryItems = [URLQueryItem(name: "email", value: email)]
      codeRequest.url = parts.url
      let code = String(decoding: try await URLSession.shared.data(for: codeRequest).0, as: UTF8.self)
      let verified = await call(
        "POST", "/auth/email/verify",
        ["challengeId": json(start.body)["challengeId"] as? String ?? "", "code": code])
      check(verified.status == 200, "email verify", "\(verified.status)")
      check(!verified.headers.keys.contains { $0.lowercased() == "set-cookie" }, "session cookie never reaches the page")
      return (json(verified.body)["account"] as? [String: Any])?["id"] as? String ?? ""
    }

    check(await call("GET", "/health").status == 200, "health")
    check(await call("GET", "/snapshot").status == 401, "signed out at first")
    let account = try await signIn("iphone@example.com")
    var mine = app
    mine["x-tawallaha-account"] = account
    let kept = await call("GET", "/snapshot")
    check(
      kept.status == 200, "cookie kept natively",
      "\(kept.status) \(cookies.cookies?.map { "\($0.name) \($0.domain) \($0.path)" } ?? [])")

    let boundary = "tw-boundary"
    let wave = Data("RIFF\u{24}\0\0\0WAVEfmt ".utf8) + Data(repeating: 0, count: 2000)
    var form = Data()
    form += Data("--\(boundary)\r\nContent-Disposition: form-data; name=\"id\"\r\n\r\nvoice-0001\r\n".utf8)
    form += Data("--\(boundary)\r\nContent-Disposition: form-data; name=\"file\"; filename=\"note\"\r\nContent-Type: audio/wav\r\n\r\n".utf8)
    form += wave
    form += Data("\r\n--\(boundary)--\r\n".utf8)
    var upload = mine
    upload["content-type"] = "multipart/form-data; boundary=\(boundary)"
    let stored = await call("POST", "/attachments", nil, upload, raw: form)
    check(stored.status == 200, "voice upload", "\(stored.status) \(String(decoding: stored.body, as: UTF8.self))")
    let fileURL = json(stored.body)["url"] as? String ?? ""

    let sent = await call(
      "POST", "/commands",
      [
        "id": UUID().uuidString.lowercased(), "type": "message.send", "text": "أبي دهان",
        "attachments": [["id": "voice-0001", "kind": "audio", "name": "تسجيل", "mime": "audio/wav", "size": wave.count, "url": fileURL, "durationSec": 1]],
      ] as [String: Any], mine)
    check(sent.status == 200, "message with voice", "\(sent.status) \(String(decoding: sent.body, as: UTF8.self))")

    let file = await (try? client.respond(to: url("tawallaha://app" + fileURL), range: "bytes=0-3"))
    check(file?.status == 206 && file?.body == Data("RIFF".utf8), "player reads a range", "\(file?.status ?? 0)")
    check(file?.headers["content-type"] == "audio/wav", "type kept")

    let again = ApiClient(server: server, device: "iPhone", marker: marker)
    check(await call("GET", "/snapshot", through: again).status == 200, "session survives a new client")

    var other = app
    other["x-tawallaha-account"] = "00000000-0000-4000-8000-000000000000"
    check(await call("DELETE", "/account", nil, other).status == 409, "cannot delete another account")
    check(await call("DELETE", "/account", nil, mine).status == 204, "delete account")
    check(await call("GET", "/snapshot").status == 401, "cookie cleared after deletion")
    let fresh = try await signIn("iphone2@example.com")
    var second = app
    second["x-tawallaha-account"] = fresh
    check(await call("DELETE", "/session", nil, second).status == 204, "sign out")
    check(await call("GET", "/snapshot").status == 401, "signed out")

    func harness(_ path: String) async throws -> String {
      let target = URL(string: server.absoluteString + "/__test/" + path)!
      return String(decoding: try await URLSession.shared.data(from: target).0, as: UTF8.self)
    }
    func waitUntilHeld(_ count: String = "1") async throws {
      for _ in 0..<100 where try await harness("held") != count { try await Task.sleep(nanoseconds: 50_000_000) }
      check(try await harness("held") == count, "response held")
    }

    // رد دخول تأخر وألغت الصفحة طلبه (مهلتها): لا يصل بعده كوكي يبدّل صاحب الجلسة.
    let start = await call("POST", "/auth/email/start", ["email": "late@example.com", "lang": "ar"])
    let lateCode = try await harness("code?email=late@example.com")
    let verify = try! JSONSerialization.data(
      withJSONObject: ["challengeId": json(start.body)["challengeId"] as? String ?? "", "code": lateCode])
    _ = try await harness("hold?path=/api/personal/auth/email/verify")
    let slow: [String: Any] = [
      "id": "slow-1", "method": "POST", "path": "/api/personal/auth/email/verify", "headers": app,
      "body": verify.base64EncodedString(),
    ]
    let message = try! JSONSerialization.data(withJSONObject: slow)
    let pending = Task {
      await client.reply(to: try! JSONSerialization.jsonObject(with: message)).error
    }
    try await waitUntilHeld()
    _ = await client.reply(to: ["cancel": "slow-1"])
    let next = try await signIn("next@example.com")
    _ = try await harness("release")
    let ended = await pending.value
    try await Task.sleep(nanoseconds: 500_000_000)
    check(ended == "network", "cancelled request ends", "\(String(describing: ended))")
    let after = await call("GET", "/snapshot")
    check(
      (json(after.body)["account"] as? [String: Any])?["id"] as? String == next,
      "late reply does not switch the account")

    // مرفق طُلبت مشاركته ثم تبدل صاحب الجلسة قبل وصوله: لا يُعرض للتالي.
    var owner = upload
    owner["x-tawallaha-account"] = next
    let kept2 = await call("POST", "/attachments", nil, owner, raw: form)
    let keptURL = url("tawallaha://app" + (json(kept2.body)["url"] as? String ?? ""))
    check(await client.attachment(keptURL)?.body == wave, "attachment to share")
    _ = try await harness("hold?path=/api/personal/files/")
    let sharing = Task { await client.attachment(keptURL) != nil }
    try await waitUntilHeld()
    var leaving = app
    leaving["x-tawallaha-account"] = next
    check(await call("DELETE", "/session", nil, leaving).status == 204, "sign out during download")
    _ = try await signIn("third@example.com")
    _ = try await harness("release")
    check(await sharing.value == false, "no share sheet after switching")

    // وصل المرفق بعد طلب الخروج وقبل رد الخادم عليه: لا يُعرض أيضًا.
    let third = json(await call("GET", "/snapshot").body)
    var thirdHeaders = app
    thirdHeaders["x-tawallaha-account"] = (third["account"] as? [String: Any])?["id"] as? String
    var thirdUpload = upload
    thirdUpload["x-tawallaha-account"] = thirdHeaders["x-tawallaha-account"]
    let last = await call("POST", "/attachments", nil, thirdUpload, raw: form)
    let lastURL = url("tawallaha://app" + (json(last.body)["url"] as? String ?? ""))
    _ = try await harness("hold?path=/api/personal/files/")
    let downloading = Task { await client.attachment(lastURL) != nil }
    try await waitUntilHeld()
    _ = try await harness("hold?path=/api/personal/session")
    let headers = try! JSONSerialization.data(withJSONObject: thirdHeaders)
    let signingOut = Task {
      let message: [String: Any] = [
        "method": "DELETE", "path": "/api/personal/session",
        "headers": try! JSONSerialization.jsonObject(with: headers),
      ]
      return await client.reply(to: message).value?["status"] as? Int
    }
    try await waitUntilHeld("2")
    _ = try await harness("release?first=1")
    check(await downloading.value == false, "no share sheet while signing out")
    _ = try await harness("release")
    check(await signingOut.value == 204, "signed out after the download")

    // مرفق يُعرض داخل الصفحة (صورة أو صوت بأجزاء): رده المتأخر لا يصل بعد تبدل صاحب الجلسة.
    /** دخول حساب جديد وله تسجيل محفوظ. */
    func member(_ email: String) async throws -> (headers: [String: String], file: URL) {
      let id = try await signIn(email)
      var headers = app
      headers["x-tawallaha-account"] = id
      var form_ = upload
      form_["x-tawallaha-account"] = id
      // معرّف خاص بكل حساب، فلا يتطابق عنوانا ملفين.
      var mine = form
      mine.replaceSubrange(mine.range(of: Data("voice-0001".utf8))!, with: Data("voice-\(email.prefix { $0 != "@" })".utf8))
      let saved = await call("POST", "/attachments", nil, form_, raw: mine)
      return (headers, url("tawallaha://app" + (json(saved.body)["url"] as? String ?? "")))
    }
    func load(_ file: URL, _ range: String? = nil) async -> (status: Int, body: Data) {
      let result = try? await client.respond(to: file, range: range)
      return (result?.status ?? 0, result?.body ?? Data())
    }
    /** تحميل ينفذه الخادم ثم يُحبس رده حتى ينتهي `meanwhile`. */
    func late(_ file: URL, _ range: String? = nil, _ meanwhile: () async throws -> Void) async throws -> (status: Int, body: Data) {
      _ = try await harness("hold?path=/api/personal/files/")
      let loading = Task { () -> (Int, Data) in
        let result = try? await client.respond(to: file, range: range)
        return (result?.status ?? 0, result?.body ?? Data())
      }
      try await waitUntilHeld()
      try await meanwhile()
      _ = try await harness("release")
      let value = await loading.value
      return (value.0, value.1)
    }
    func gone(_ result: (status: Int, body: Data), _ name: String) {
      check(result.status == 404 && result.body.isEmpty, name, "\(result.status) \(result.body.count) bytes")
    }

    let a = try await member("show-a@example.com")
    let same = try await late(a.file) { _ = await call("GET", "/snapshot") }
    check(same.status == 200 && same.body == wave, "late load for the same session arrives", "\(same.status)")

    var b = a
    let switched = try await late(a.file) {
      check(await call("DELETE", "/session", nil, a.headers).status == 204, "sign out before the image arrives")
      b = try await member("show-b@example.com")
      // الملفات العامة من الحزمة لا تتأثر بالخروج ولا بالتبديل.
      let open = await load(url("tawallaha://app/privacy.html"))
      check(open.status == 200 && open.body == page, "public file after switching")
      let part = await load(url("tawallaha://app/privacy.html"), "bytes=0-2")
      check(part.status == 206 && part.body == Data("<p>".utf8), "public file range")
    }
    gone(switched, "late image never reaches the next account")
    let denied = await load(a.file)
    check(denied.status == 404, "next account cannot ask for it", "\(denied.status)")
    let mineNow = await load(b.file, "bytes=0-3")
    check(mineNow.status == 206 && mineNow.body == Data("RIFF".utf8), "next account plays its own", "\(mineNow.status)")

    // دخول آخر دون خروج: الكوكي تُستبدل، والمشغّل ينتظر جزءًا من صوت السابق.
    var c = b
    let replaced = try await late(b.file, "bytes=0-3") { c = try await member("show-c@example.com") }
    gone(replaced, "late range never reaches the next account")

    let left = try await late(c.file, "bytes=4-") {
      check(await call("DELETE", "/session", nil, c.headers).status == 204, "sign out before the range arrives")
    }
    gone(left, "late range never arrives after sign out")

    // وصل بعد طلب الخروج وقبل رد الخادم عليه.
    let d = try await member("show-d@example.com")
    _ = try await harness("hold?path=/api/personal/files/")
    let playing = Task { [client] () -> Int in (try? await client.respond(to: d.file, range: "bytes=0-"))?.status ?? 0 }
    try await waitUntilHeld()
    _ = try await harness("hold?path=/api/personal/session")
    let dHeaders = try! JSONSerialization.data(withJSONObject: d.headers)
    let quitting = Task { [client] in
      let message: [String: Any] = [
        "method": "DELETE", "path": "/api/personal/session",
        "headers": try! JSONSerialization.jsonObject(with: dHeaders),
      ]
      return await client.reply(to: message).value?["status"] as? Int
    }
    try await waitUntilHeld("2")
    _ = try await harness("release?first=1")
    let during = await playing.value
    check(during == 404, "late audio while signing out", "\(during)")
    _ = try await harness("release")
    check(await quitting.value == 204, "signed out after the audio")

    // بعد طلب الخروج أو الحذف وقبل رد الخادم لا يُبدأ جلب خاص: لا يبلغ الطلب الخادم أصلًا.
    func fetched() async throws -> Int { Int(try await harness("fetched")) ?? -1 }
    /** طلب خروج أو حذف كما ترسله الصفحة، ويعود برمز الرد أو لا شيء إن لم يأت. */
    func leave(_ path: String, _ headers: [String: String], id: String? = nil) -> Task<Int?, Never> {
      var message: [String: Any] = ["method": "DELETE", "path": "/api/personal" + path, "headers": headers]
      if let id { message["id"] = id }
      let data = try! JSONSerialization.data(withJSONObject: message)
      return Task { [client] in await client.reply(to: try! JSONSerialization.jsonObject(with: data)).value?["status"] as? Int }
    }
    /** لا عرض ولا جزء ولا مشاركة، ولا طلب يغادر الجهاز؛ وملفات الحزمة تعمل. */
    func shut(_ file: URL, _ name: String) async throws {
      let before = try await fetched()
      let whole = await load(file)
      let part = await load(file, "bytes=0-3")
      let shared = await client.attachment(file)
      check(whole.status == 404 && whole.body.isEmpty && part.status == 404 && part.body.isEmpty && shared == nil,
        "\(name): no private bytes", "\(whole.status) \(part.status) \(shared?.status ?? 0)")
      // والصفحة لا تجلبه بـ fetch عبر الجسر، ولو رمّزت المسار.
      let path = String(file.path.dropFirst("/api/personal".count))
      for asked in [path, path.replacingOccurrences(of: "/files/", with: "/%66iles/")] {
        let fetch = await call("GET", asked)
        check(fetch.status == 404 && fetch.body.isEmpty, "\(name): page fetch refused", "\(fetch.status)")
      }
      let sent = try await fetched() - before
      check(sent == 0, "\(name): nothing sent to the server", "\(sent) requests")
      let open = await load(url("tawallaha://app/privacy.html"))
      let openPart = await load(url("tawallaha://app/privacy.html"), "bytes=0-2")
      check(open.status == 200 && open.body == page && openPart.status == 206, "\(name): public files stay")
    }
    func open(_ file: URL, _ name: String) async throws {
      let before = try await fetched()
      let whole = await load(file)
      let part = await load(file, "bytes=0-3")
      let shared = await client.attachment(file)
      check(whole.status == 200 && whole.body == wave && part.status == 206 && shared?.body == wave,
        "\(name): private files load", "\(whole.status) \(part.status) \(shared?.status ?? 0)")
      let sent = try await fetched() - before
      check(sent == 3, "\(name): requests reach the server", "\(sent)")
    }
    let stranger = app.merging(["x-tawallaha-account": "00000000-0000-4000-8000-000000000000"]) { $1 }

    // خروج ينتظر رده.
    let e = try await member("gate-e@example.com")
    try await open(e.file, "before sign out")
    _ = try await harness("hold?path=/api/personal/session")
    let going = leave("/session", e.headers)
    try await waitUntilHeld()
    try await shut(e.file, "sign out pending")
    _ = try await harness("release")
    check(await going.value == 204, "signed out")
    check(await load(e.file).body != wave, "nothing after sign out")

    let f = try await member("gate-f@example.com")
    try await open(f.file, "next account")

    // حذف يرفضه الخادم: يعود الجلب لصاحب الجلسة.
    _ = try await harness("hold?path=/api/personal/account")
    let refused = leave("/account", stranger)
    try await waitUntilHeld()
    try await shut(f.file, "delete pending")
    _ = try await harness("release")
    check(await refused.value == 409, "server refuses another account")
    try await open(f.file, "after refusal")

    // طلبان معًا: لا يعود الجلب قبل رد الثاني.
    _ = try await harness("hold?path=/api/personal/account")
    let one = leave("/account", stranger)
    try await waitUntilHeld()
    _ = try await harness("hold?path=/api/personal/account")
    let two = leave("/account", stranger)
    try await waitUntilHeld("2")
    _ = try await harness("release?first=1")
    check(await one.value == 409, "first refused")
    try await shut(f.file, "second still pending")
    _ = try await harness("release")
    check(await two.value == 409, "second refused")
    try await open(f.file, "after both")

    // حذف لم يُرد عليه ردًا يُعتد به: يبقى المنع حتى يؤكد الخادم الجلسة.
    _ = try await harness("hold?path=/api/personal/snapshot")
    let early = Task { [client] in await client.reply(to: ["method": "GET", "path": "/api/personal/snapshot", "headers": app]).value?["status"] as? Int }
    try await waitUntilHeld()
    _ = try await harness("fail?path=/api/personal/account&status=503")
    check(await leave("/account", f.headers).value == 503, "delete gets no answer")
    _ = try await harness("release")
    check(await early.value == 200, "older snapshot arrives late")
    try await shut(f.file, "delete unanswered")
    check(await call("GET", "/snapshot").status == 200, "session confirmed")
    try await open(f.file, "after confirmation")

    // خروج بلا رد: التطبيق يعدّ نفسه خارجًا، ثم يعيد الطلب.
    _ = try await harness("hold?path=/api/personal/session")
    let lost = leave("/session", stranger, id: "leave-1")
    try await waitUntilHeld()
    _ = await client.reply(to: ["cancel": "leave-1"])
    check(await lost.value == nil, "sign out times out")
    _ = try await harness("release")
    check(await call("GET", "/health").status == 200, "unrelated answer")
    try await shut(f.file, "sign out unanswered")
    check(await leave("/session", f.headers).value == 204, "sign out retried")
    check(await load(f.file).body != wave, "nothing after the retry")

    // خروج بلا رد ثم دخول آخر: التبديل لا ينكسر.
    let g = try await member("gate-g@example.com")
    _ = try await harness("fail?path=/api/personal/session&status=503")
    check(await leave("/session", g.headers).value == 503, "sign out fails")
    try await shut(g.file, "sign out failed")
    let h = try await member("gate-h@example.com")
    try await shut(h.file, "new sign in before the server confirms")
    check(await call("GET", "/snapshot").status == 200, "new session confirmed")
    try await open(h.file, "new sign in")

    // إعادة فتح التطبيق: عميل جديد لا يحمل من سابقه إلا ما على الجهاز.
    func reopen() { client = ApiClient(server: server, device: "iPhone", web: web, marker: marker) }
    /** كل ما حُفظ عن الخروج المعلق: أسماء الملفات وأحجامها. */
    func saved() -> [String] {
      let names = (try? FileManager.default.contentsOfDirectory(atPath: state.path)) ?? []
      return names.map { name in
        let file = state.appendingPathComponent(name).path
        let size = (try? FileManager.default.attributesOfItem(atPath: file))?[.size] as? Int
        return "\(name):\(size ?? -1)"
      }
    }
    let flag = ["departure-unconfirmed:0"]
    check(saved() == [], "nothing kept when confirmed", "\(saved())")

    // حذف لم يُرد عليه ثم أُعيد فتح التطبيق.
    let i = try await member("reopen-i@example.com")
    check(await call("GET", "/snapshot").status == 200, "confirmed")
    _ = try await harness("fail?path=/api/personal/account&status=503")
    check(await leave("/account", i.headers).value == 503, "delete gets no answer")
    check(saved() == flag, "only an empty flag is kept", "\(saved())")
    reopen()
    try await shut(i.file, "reopened after unanswered delete")
    check(await call("GET", "/health").status == 200, "unrelated answer")
    _ = try await harness("fail?path=/api/personal/snapshot&status=503")
    check(await call("GET", "/snapshot").status == 503, "server cannot confirm")
    try await shut(i.file, "still unconfirmed")
    reopen()
    try await shut(i.file, "reopened twice")
    check(await call("GET", "/snapshot").status == 200, "session confirmed by the server")
    check(saved() == [], "flag removed", "\(saved())")
    try await open(i.file, "after confirmation")
    reopen()
    try await open(i.file, "reopened after confirmation")

    // أُغلق التطبيق والطلب معلق، فلا رد يصله أبدًا.
    _ = try await harness("hold?path=/api/personal/account")
    let killed = leave("/account", stranger)
    try await waitUntilHeld()
    check(saved() == flag, "flag written before the request leaves")
    reopen()
    try await shut(i.file, "closed while delete pending")
    check(await call("GET", "/snapshot").status == 200, "confirmed after restart")
    try await open(i.file, "after restart confirmation")
    _ = try await harness("release")
    _ = await killed.value

    // طلبان: رُد على أحدهما وأُغلق التطبيق قبل الآخر.
    _ = try await harness("hold?path=/api/personal/account")
    let lagging = leave("/account", stranger)
    try await waitUntilHeld()
    check(await leave("/account", stranger).value == 409, "second answered first")
    check(saved() == flag, "flag stays while one is pending", "\(saved())")
    _ = try await harness("release")
    check(await lagging.value == 409, "first answered")
    check(saved() == [], "flag removed after both", "\(saved())")

    // رفض صريح: لا شك يبقى بعد إعادة الفتح.
    reopen()
    try await open(i.file, "reopened after refusal")

    // نفذ الخادم الخروج وضاع رده.
    _ = try await harness("hold?path=/api/personal/session")
    let unheard = leave("/session", i.headers)
    try await waitUntilHeld()
    reopen()
    try await shut(i.file, "reopened after lost sign out reply")
    check(await call("GET", "/snapshot").status == 401, "server says signed out")
    try await shut(i.file, "a dead session does not reopen")
    _ = try await harness("release")
    _ = await unheard.value

    // خروج دون اتصال ثم إعادة فتح، ثم إعادة الإرسال.
    let j = try await member("reopen-j@example.com")
    check(await call("GET", "/snapshot").status == 200, "confirmed")
    client = ApiClient(server: url("https://127.0.0.1:1"), device: "iPhone", marker: marker)
    check(await leave("/session", j.headers).value == nil, "offline sign out")
    reopen()
    try await shut(j.file, "reopened after offline sign out")
    check(await leave("/session", j.headers).value == 204, "sign out retried after reopening")
    check(saved() == [], "flag removed after sign out", "\(saved())")

    // ودخول جديد بعد إعادة الفتح لا ينكسر.
    let k = try await member("reopen-k@example.com")
    _ = try await harness("fail?path=/api/personal/session&status=503")
    check(await leave("/session", k.headers).value == 503, "sign out fails")
    reopen()
    let l = try await member("reopen-l@example.com")
    check(await call("GET", "/snapshot").status == 200, "new session confirmed")
    try await open(l.file, "new account after reopening")
    reopen()
    try await open(l.file, "and after another reopening")

    // تعذر حفظ العلامة: الخروج يُرسل، والمنع قائم ما دام التطبيق مفتوحًا.
    client = ApiClient(
      server: server, device: "iPhone", web: web,
      marker: web.appendingPathComponent("privacy.html").appendingPathComponent("flag"))
    _ = try await harness("fail?path=/api/personal/session&status=503")
    check(await leave("/session", l.headers).value == 503, "sign out still sent")
    try await shut(l.file, "flag cannot be written")

    let dead = ApiClient(server: url("https://127.0.0.1:1"), device: "iPhone", marker: marker)
    let (value, error) = await dead.reply(to: ["method": "GET", "path": "/api/personal/health", "headers": app])
    check(value == nil && error == "network", "network failure is an error", "\(String(describing: error))")
    let (junk, why) = await client.reply(to: ["method": "GET", "path": "/elsewhere"])
    check(junk == nil && why == "refused", "bad message refused")
  }
}
