// يقدّم ملفات الواجهة المضمّنة، ومرفقات صاحب الجلسة للصور والصوت.
import WebKit

@MainActor
final class SchemeHandler: NSObject, WKURLSchemeHandler {
  private let client: ApiClient
  /** الطلبات التي لم تلغها الصفحة؛ لا يُرد على ملغى. */
  private var running: [ObjectIdentifier: Task<Void, Never>] = [:]

  init(client: ApiClient) {
    self.client = client
  }

  func webView(_ webView: WKWebView, start urlSchemeTask: any WKURLSchemeTask) {
    let key = ObjectIdentifier(urlSchemeTask)
    guard let url = urlSchemeTask.request.url else { return }
    let range = urlSchemeTask.request.value(forHTTPHeaderField: "Range")
    running[key] = Task { [client] in
      let result = try? await client.respond(to: url, range: range)
      guard running.removeValue(forKey: key) != nil else { return }
      guard let result,
        let response = HTTPURLResponse(
          url: url, statusCode: result.status, httpVersion: "HTTP/1.1", headerFields: result.headers)
      else {
        urlSchemeTask.didFailWithError(URLError(.notConnectedToInternet))
        return
      }
      urlSchemeTask.didReceive(response)
      urlSchemeTask.didReceive(result.body)
      urlSchemeTask.didFinish()
    }
  }

  func webView(_ webView: WKWebView, stop urlSchemeTask: any WKURLSchemeTask) {
    running.removeValue(forKey: ObjectIdentifier(urlSchemeTask))?.cancel()
  }
}
