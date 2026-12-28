// نواة تطبيق آيفون: ملفات الواجهة المضمّنة، والاتصال بخادم تولاها، وحدود ما تفتحه الصفحة.
// Foundation فقط عمدًا: تُترجم وتُختبر على لينكس أمام الخادم الحقيقي (e2e/personal/ios/run.sh).
import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

let appScheme = "tawallaha"
let appHost = "app"
let apiPrefix = "/api/personal/"

/** تسمح لملفات الحزمة وحدها؛ لا تتصل الصفحة بأي مكان إلا عبر الجسر. */
let pagePolicy = [
  "default-src 'self' tawallaha:",
  "script-src 'self' tawallaha:",
  "style-src 'self' tawallaha: 'unsafe-inline'",
  "img-src 'self' tawallaha: data: blob:",
  "font-src 'self' tawallaha: data:",
  "media-src 'self' tawallaha: blob:",
  "connect-src 'self' tawallaha: blob: data:",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
].joined(separator: "; ")

enum Route: Equatable {
  /** صفحة من الحزمة. */
  case app
  /** مرفق محفوظ على الخادم: ينزل ويُشارك، لا يُفتح كصفحة. */
  case apiFile
  /** يُفتح خارج التطبيق. */
  case external
  /** ومنه الاتصال الهاتفي: التطبيق محادثات فقط. */
  case blocked
}

func route(_ url: URL) -> Route {
  switch url.scheme?.lowercased() {
  case appScheme:
    guard url.host == appHost else { return .blocked }
    if url.path.hasPrefix(apiPrefix + "files/") { return .apiFile }
    return url.path.hasPrefix("/api/") ? .blocked : .app
  case "http", "https", "mailto": return .external
  default: return .blocked
  }
}

enum NavigationAction: Equatable { case allow, share, save, open, cancel }

/** ماذا يفعل التطبيق برابط ضُغط. `download`: الرابط بخاصية download. */
func action(for url: URL, download: Bool) -> NavigationAction {
  // تنزيل WebKit للبيانات المحلية وحدها (تصدير البيانات، ملف الموعد). الملف المحفوظ على الخادم
  // لا يمر تنزيله بمعالج مخططنا ولا بجلسة التطبيق، فيُجلب ويُشارك.
  if download, ["blob", "data"].contains(url.scheme?.lowercased() ?? "") { return .save }
  switch route(url) {
  case .app: return .allow
  case .apiFile: return .share
  case .external: return .open
  case .blocked: return .cancel
  }
}

struct NativeResponse {
  var status: Int
  /** مفاتيح صغيرة. */
  var headers: [String: String]
  var body: Data
}

/** المسار بعد فك الترميز، أو لا شيء إن حاول الخروج. */
private func safePath(_ raw: String) -> String? {
  guard let path = raw.removingPercentEncoding, path.hasPrefix("/"), !path.contains("//"),
    !path.contains("\\"), !path.contains("\0")
  else { return nil }
  let parts = path.split(separator: "/", omittingEmptySubsequences: false)
  return parts.contains { $0 == ".." || $0 == "." } ? nil : path
}

private let mimeTypes = [
  "html": "text/html; charset=utf-8",
  "js": "text/javascript; charset=utf-8",
  "css": "text/css; charset=utf-8",
  "json": "application/json",
  "webmanifest": "application/manifest+json",
  "svg": "image/svg+xml",
  "png": "image/png",
  "jpg": "image/jpeg",
  "webp": "image/webp",
  "ico": "image/x-icon",
  "woff": "font/woff",
  "woff2": "font/woff2",
  "txt": "text/plain; charset=utf-8",
]

struct WebFile {
  let data: Data
  let mime: String
}

func webFile(root: URL, path: String) -> WebFile? {
  guard var clean = safePath(path) else { return nil }
  if clean == "/" { clean = "/index.html" }
  let file = root.appendingPathComponent(String(clean.dropFirst()))
  var directory: ObjCBool = false
  guard FileManager.default.fileExists(atPath: file.path, isDirectory: &directory), !directory.boolValue,
    let data = try? Data(contentsOf: file)
  else { return nil }
  return WebFile(data: data, mime: mimeTypes[file.pathExtension.lowercased()] ?? "application/octet-stream")
}

/** مشغّل الوسائط يطلب أجزاء، والخادم يرد بالملف كاملًا. */
func partial(_ data: Data, range: String?, headers: [String: String] = [:]) -> NativeResponse {
  var out = headers
  out["accept-ranges"] = "bytes"
  func full() -> NativeResponse {
    out["content-length"] = String(data.count)
    return NativeResponse(status: 200, headers: out, body: data)
  }
  guard let range, range.hasPrefix("bytes="), !range.contains(",") else { return full() }
  let ends = range.dropFirst(6).split(separator: "-", omittingEmptySubsequences: false)
  guard ends.count == 2 else { return full() }
  let from = Int(ends[0]), to = Int(ends[1])
  let start: Int, end: Int
  if let from {
    start = from
    end = min(to ?? data.count - 1, data.count - 1)
  } else if let to, to > 0 {
    start = max(data.count - to, 0)
    end = data.count - 1
  } else {
    return full()
  }
  guard start >= 0, start < data.count, start <= end else {
    out["content-range"] = "bytes */\(data.count)"
    out["content-length"] = "0"
    return NativeResponse(status: 416, headers: out, body: Data())
  }
  let base = data.startIndex
  let body = data.subdata(in: (base + start)..<(base + end + 1))
  out["content-range"] = "bytes \(start)-\(end)/\(data.count)"
  out["content-length"] = String(body.count)
  return NativeResponse(status: 206, headers: out, body: body)
}

private let extensions = [
  "application/pdf": "pdf", "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp",
  "audio/mp4": "m4a", "audio/webm": "webm", "audio/wav": "wav", "audio/mpeg": "mp3",
  "text/plain": "txt",
]

/** اسم ملف للمشاركة من ترويسة الخادم، بلا مجلدات ولا ملفات مخفية. */
func fileName(disposition: String?, mime: String) -> String {
  let ending = extensions[mime.lowercased()]
  var name = ""
  if let disposition, let mark = disposition.range(of: "filename*=UTF-8''") {
    let encoded = String(disposition[mark.upperBound...].prefix { $0 != ";" })
    name = encoded.removingPercentEncoding ?? ""
  }
  name = name.split(whereSeparator: { $0 == "/" || $0 == "\\" }).last.map(String.init) ?? ""
  while name.hasPrefix(".") { name.removeFirst() }
  if name.isEmpty { name = "file" }
  name = String(name.suffix(100))
  if let ending, !name.contains(".") { name += "." + ending }
  return name
}

struct BridgeRequest {
  var method: String
  /** مسار تحت ‎/api/personal/‎ مع استعلامه. */
  var path: String
  var headers: [String: String] = [:]
  var body: Data?
}

private let pageHeaders: Set<String> = ["content-type", "accept", "x-tawallaha-client", "x-tawallaha-account"]
private let droppedHeaders: Set<String> = ["set-cookie", "content-encoding", "content-length", "transfer-encoding"]

/** لا تحويل: كوكي الجلسة ونص الرسالة لا يتبعان عنوانًا آخر. */
private final class NoRedirects: NSObject, URLSessionTaskDelegate {
  func urlSession(
    _ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
    newRequest request: URLRequest, completionHandler: @escaping @Sendable (URLRequest?) -> Void
  ) {
    completionHandler(nil)
  }
}

/**
 * يرسل طلبات الصفحة من الجانب الأصلي. كوكي الجلسة (HttpOnly) تبقى في مخزن النظام
 * ولا تصل إلى جافاسكربت، ولا تضيف الصفحة كوكي أو أصلًا أو تصريحًا من عندها.
 */
final class ApiClient: @unchecked Sendable {
  let server: URL
  private let agent: String
  private let web: URL?
  private let session: URLSession
  private let lock = NSLock()
  /** طلبات الصفحة الجارية برقمها، ليلغيها من ترك انتظارها. */
  private var running: [String: Task<NativeResponse, Error>] = [:]
  /** يزيد عند إرسال كل طلب خروج أو حذف وعند انتهائه. */
  private var turn = 0
  /** طلبات خروج أو حذف تنتظر رد الخادم. */
  private var leaving = 0
  /** انتهى طلب خروج أو حذف دون رد يُعتد به، ولم يؤكد الخادم الجلسة بعده. */
  private var unconfirmed: Bool
  /** إلغاء سبق تسجيل طلبه. */
  private var cancelled: Set<String> = []

  /** ملف فارغ: وجوده وحده يعني خروجًا أو حذفًا لم يتأكد. لا كوكي فيه ولا هوية. */
  static var departureMarker: URL {
    FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
      .appendingPathComponent("tawallaha-departure-unconfirmed")
  }
  private let marker: URL

  /** `device` يظهر في «أجهزتي»: ‏iPhone أو iPad. */
  init(server: URL, device: String, web: URL? = nil, marker: URL = ApiClient.departureMarker) {
    self.server = server
    self.marker = marker
    // من تشغيل سابق: طلب لم يُرد عليه، أو أُغلق التطبيق وهو معلق.
    unconfirmed = FileManager.default.fileExists(atPath: marker.path)
    self.web = web
    agent = "Tawallaha-iOS/1.0 (\(device))"
    let configuration = URLSessionConfiguration.default
    configuration.httpCookieStorage = HTTPCookieStorage.shared
    configuration.urlCache = nil
    configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
    session = URLSession(configuration: configuration, delegate: NoRedirects(), delegateQueue: nil)
  }

  func request(_ wanted: BridgeRequest) -> URLRequest? {
    let method = wanted.method.uppercased()
    guard ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"].contains(method),
      wanted.path.hasPrefix(apiPrefix), !wanted.path.contains("#")
    else { return nil }
    let path = String(wanted.path.prefix { $0 != "?" })
    guard safePath(path)?.hasPrefix(apiPrefix) == true else { return nil }
    var base = server.absoluteString
    while base.hasSuffix("/") { base.removeLast() }
    guard let url = URL(string: base + wanted.path), url.host == server.host, url.port == server.port else {
      return nil
    }
    var request = URLRequest(url: url, timeoutInterval: 20)
    request.httpMethod = method
    for (name, value) in wanted.headers where pageHeaders.contains(name.lowercased()) {
      if value.contains(where: \.isNewline) { return nil }
      request.setValue(value, forHTTPHeaderField: name)
    }
    request.setValue(agent, forHTTPHeaderField: "User-Agent")
    if method != "GET" && method != "HEAD" { request.httpBody = wanted.body }
    return request
  }

  func send(_ request: URLRequest) async throws -> NativeResponse {
    let (data, response) = try await session.data(for: request)
    guard let http = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
    var headers: [String: String] = [:]
    for (name, value) in http.allHeaderFields {
      let key = String(describing: name).lowercased()
      if !droppedHeaders.contains(key) { headers[key] = String(describing: value) }
    }
    headers["content-length"] = String(data.count)
    return NativeResponse(status: http.statusCode, headers: headers, body: data)
  }

  private func track(_ id: String, _ task: Task<NativeResponse, Error>) {
    lock.withLock {
      if cancelled.remove(id) != nil { task.cancel() }
      running[id] = task
    }
  }

  private func cancel(_ id: String) {
    lock.withLock {
      if let task = running[id] { task.cancel() } else { cancelled.insert(id) }
    }
  }

  private func untrack(_ id: String) {
    lock.withLock {
      running[id] = nil
      cancelled.remove(id)
    }
  }

  /**
   * رسالة bridge.js: ‏{id, method, path, headers, body بترميز base64}، أو {cancel: id}.
   * الإلغاء يوقف الطلب نفسه، فلا يغيّر ردٌّ متأخر كوكي الجلسة بعد أن تركته الصفحة.
   */
  func reply(to message: Any) async -> (value: [String: Any]?, error: String?) {
    guard let fields = message as? [String: Any] else { return (nil, "refused") }
    if let id = fields["cancel"] as? String {
      cancel(id)
      return (nil, nil)
    }
    guard let method = fields["method"] as? String, let path = fields["path"] as? String
    else { return (nil, "refused") }
    var wanted = BridgeRequest(method: method, path: path)
    wanted.headers = fields["headers"] as? [String: String] ?? [:]
    if let encoded = fields["body"] as? String {
      guard let body = Data(base64Encoded: encoded) else { return (nil, "refused") }
      wanted.body = body
    }
    guard let request = request(wanted) else { return (nil, "refused") }
    if isPrivateFile(request), closed() {
      return (["status": 404, "headers": ["content-length": "0"], "body": ""], nil)
    }
    if request.httpMethod == "DELETE" {
      lock.withLock {
        turn += 1
        leaving += 1
        // تُكتب قبل أن يغادر الطلب، فتبقى ولو أُغلق التطبيق قبل الرد.
        remember()
      }
    }
    let asked = lock.withLock { turn }
    let task = Task { try await send(request) }
    let id = fields["id"] as? String
    if let id { track(id, task) }
    defer { if let id { untrack(id) } }
    do {
      let response = try await task.value
      finished(request, status: response.status, asked: asked)
      return (
        ["status": response.status, "headers": response.headers, "body": response.body.base64EncodedString()],
        nil)
    } catch {
      finished(request, status: nil, asked: asked)
      return (nil, "network")
    }
  }

  private func cookies() -> [String] {
    let stored = HTTPCookieStorage.shared.cookies(for: server.appendingPathComponent("api/personal/session"))
    return stored?.filter { $0.name == "tw_s" }.map(\.value) ?? []
  }

  /** ما يقوله انتهاء طلب من الصفحة عن جلستها. */
  private func finished(_ request: URLRequest, status: Int?, asked: Int) {
    lock.withLock {
      if request.httpMethod == "DELETE" {
        turn += 1
        leaving -= 1
        // انقطاع أو مهلة أو خطأ خادم: لا يُعرف هل نُفّذ الطلب.
        unconfirmed = (status ?? 500) >= 500
        remember()
      } else if status == 200, asked == turn, leaving == 0, request.url?.path.hasSuffix("/snapshot") == true {
        // طلب بدأ بعد آخر خروج أو حذف، وأجاب الخادم بأن الجلسة قائمة.
        unconfirmed = false
        remember()
      }
    }
  }

  /** يطابق ما على الجهاز الحالة. يُستدعى والقفل ممسوك. */
  private func remember() {
    let files = FileManager.default
    if leaving > 0 || unconfirmed {
      // إن تعذرت الكتابة بقي المنع في الذاكرة وحدها.
      try? files.createDirectory(at: marker.deletingLastPathComponent(), withIntermediateDirectories: true)
      _ = files.createFile(atPath: marker.path, contents: nil)
    } else {
      try? files.removeItem(at: marker)
    }
  }

  /**
   * لا يبدأ جلب خاص ما دام خروج أو حذف ينتظر رد الخادم، ولا بعد طلب لم يُرد عليه
   * (ولو أُعيد فتح التطبيق) حتى يؤكد الخادم الجلسة.
   */
  private func closed() -> Bool {
    lock.withLock { leaving > 0 || unconfirmed }
  }

  private func isPrivateFile(_ request: URLRequest) -> Bool {
    guard let url = request.url, let parts = URLComponents(url: url, resolvingAgainstBaseURL: false)
    else { return false }
    return safePath(parts.percentEncodedPath)?.contains(apiPrefix + "files/") == true
  }

  /** صاحب الجلسة كما يراه الجانب الأصلي: يتغير بتبدل الكوكي أو بطلب خروج أو حذف ولو لم يُرد عليه. */
  private func holder() -> [String] {
    [String(lock.withLock { turn })] + cookies()
  }

  /** مرفق محفوظ للمشاركة خارج الصفحة. لا شيء إن لم يصل كاملًا. */
  func attachment(_ url: URL) async -> NativeResponse? {
    guard let result = try? await respond(to: url, range: nil), result.status == 200 else { return nil }
    return result
  }

  /**
   * طلب مورد من الصفحة: ملف من الحزمة، أو مرفق خاص يُجلب بجلسة صاحبه.
   * المرفق الخاص لا يُطلب أثناء خروج أو حذف معلق (`closed`)، وكاملًا أو جزءًا لا يُسلَّم
   * إن خرج صاحب الجلسة أو تبدّل أثناء جلبه. ملفات الحزمة عامة.
   */
  func respond(to url: URL, range: String?) async throws -> NativeResponse {
    let missing = NativeResponse(status: 404, headers: ["content-length": "0"], body: Data())
    guard url.scheme == appScheme, url.host == appHost,
      let parts = URLComponents(url: url, resolvingAgainstBaseURL: false)
    else { return missing }
    let raw = parts.percentEncodedPath
    if raw.hasPrefix(apiPrefix) {
      let path = raw + (parts.percentEncodedQuery.map { "?" + $0 } ?? "")
      guard let request = request(BridgeRequest(method: "GET", path: path)) else { return missing }
      let asked = holder()
      guard !closed() else { return missing }
      let response = try await send(request)
      guard holder() == asked else { return missing }
      guard response.status == 200 else { return response }
      return partial(response.body, range: range, headers: response.headers)
    }
    guard let web, let file = webFile(root: web, path: raw.isEmpty ? "/" : raw) else { return missing }
    var headers = ["content-type": file.mime, "x-content-type-options": "nosniff"]
    if file.mime.hasPrefix("text/html") { headers["content-security-policy"] = pagePolicy }
    return partial(file.data, range: range, headers: headers)
  }
}
