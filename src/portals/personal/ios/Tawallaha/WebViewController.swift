// غلاف WKWebView: الجسر، وما يُفتح داخل التطبيق أو خارجه، والتنزيل والمشاركة والميكروفون.
import UIKit
import WebKit

@MainActor
final class WebViewController: UIViewController {
  private let client: ApiClient
  private let scheme: SchemeHandler
  private var webView: WKWebView!
  /** وجهة كل تنزيل جارٍ. */
  private var downloads: [ObjectIdentifier: URL] = [:]

  init(client: ApiClient) {
    self.client = client
    scheme = SchemeHandler(client: client)
    super.init(nibName: nil, bundle: nil)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError() }

  override func viewDidLoad() {
    super.viewDidLoad()
    let configuration = WKWebViewConfiguration()
    configuration.setURLSchemeHandler(scheme, forURLScheme: appScheme)
    configuration.allowsInlineMediaPlayback = true
    let content = configuration.userContentController
    content.addScriptMessageHandler(self, contentWorld: .page, name: "tawallahaApi")
    if let file = Bundle.main.url(forResource: "bridge", withExtension: "js"),
      let source = try? String(contentsOf: file, encoding: .utf8)
    {
      content.addUserScript(
        WKUserScript(source: source, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    }

    webView = WKWebView(frame: view.bounds, configuration: configuration)
    webView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    webView.navigationDelegate = self
    webView.uiDelegate = self
    webView.allowsBackForwardNavigationGestures = true
    webView.scrollView.contentInsetAdjustmentBehavior = .never
    #if DEBUG
      if #available(iOS 16.4, *) { webView.isInspectable = true }
    #endif
    view.backgroundColor = .systemBackground
    view.addSubview(webView)
    webView.load(URLRequest(url: startURL))
  }

  private func openOutside(_ url: URL) {
    UIApplication.shared.open(url)
  }

  /** صفحة ثابتة من الحزمة (سياسة الخصوصية) فوق المحادثة، دون جسر. */
  private func showPage(_ url: URL) {
    let page = PageViewController(url: url, scheme: scheme)
    present(UINavigationController(rootViewController: page), animated: true)
  }

  private func temporaryFile(named name: String) -> URL? {
    let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    do {
      try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    } catch {
      return nil
    }
    return folder.appendingPathComponent(name)
  }

  /** لا تبقى نسخة من المرفق في الجهاز بعد إغلاق المشاركة. */
  private func share(_ file: URL) {
    let sheet = UIActivityViewController(activityItems: [file], applicationActivities: nil)
    sheet.completionWithItemsHandler = { _, _, _, _ in
      try? FileManager.default.removeItem(at: file.deletingLastPathComponent())
    }
    sheet.popoverPresentationController?.sourceView = view
    sheet.popoverPresentationController?.sourceRect = CGRect(
      x: view.bounds.midX, y: view.bounds.midY, width: 1, height: 1)
    present(sheet, animated: true)
  }

  /** مرفق محفوظ: يُجلب بجلسة صاحبه ثم يُشارك أو يُحفظ. */
  private func shareAttachment(_ url: URL) {
    Task {
      guard let result = try? await client.respond(to: url, range: nil), result.status == 200,
        let file = temporaryFile(
          named: fileName(
            disposition: result.headers["content-disposition"],
            mime: result.headers["content-type"] ?? "")),
        (try? result.body.write(to: file, options: .completeFileProtection)) != nil
      else { return }
      share(file)
    }
  }
}

extension WebViewController: WKScriptMessageHandlerWithReply {
  func userContentController(
    _ userContentController: WKUserContentController, didReceive message: WKScriptMessage
  ) async -> (Any?, String?) {
    // الإطار الرئيس لصفحة من الحزمة وحده.
    guard message.frameInfo.isMainFrame, let page = message.webView?.url, route(page) == .app else {
      return (nil, "refused")
    }
    let (value, error) = await client.reply(to: message.body)
    return (value, error)
  }
}

extension WebViewController: WKNavigationDelegate {
  func webView(
    _ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction
  ) async -> WKNavigationActionPolicy {
    guard let url = navigationAction.request.url else { return .cancel }
    switch action(for: url, download: navigationAction.shouldPerformDownload) {
    case .allow: return .allow
    case .save: return .download
    case .share: shareAttachment(url)
    case .open: openOutside(url)
    case .cancel: break
    }
    return .cancel
  }

  func webView(
    _ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload
  ) {
    download.delegate = self
  }

  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    webView.load(URLRequest(url: startURL))
  }
}

extension WebViewController: WKDownloadDelegate {
  func download(
    _ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String
  ) async -> URL? {
    let name = (suggestedFilename as NSString).lastPathComponent
    let file = temporaryFile(named: name.isEmpty ? "file" : name)
    downloads[ObjectIdentifier(download)] = file
    return file
  }

  func downloadDidFinish(_ download: WKDownload) {
    if let file = downloads.removeValue(forKey: ObjectIdentifier(download)) { share(file) }
  }

  func download(_ download: WKDownload, didFailWithError error: any Error, resumeData: Data?) {
    downloads.removeValue(forKey: ObjectIdentifier(download))
  }
}

extension WebViewController: WKUIDelegate {
  func webView(
    _ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
    for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures
  ) -> WKWebView? {
    if let url = navigationAction.request.url, route(url) == .app { showPage(url) }
    return nil
  }

  /** إذن النظام للميكروفون يبقى؛ هذا يمنع سؤالًا ثانيًا من الصفحة، ولصفحتنا فقط. */
  func webView(
    _ webView: WKWebView, decideMediaCapturePermissionsFor origin: WKSecurityOrigin,
    initiatedBy frame: WKFrameInfo, type: WKMediaCaptureType
  ) async -> WKPermissionDecision {
    guard frame.isMainFrame, let page = webView.url, route(page) == .app else { return .deny }
    return .grant
  }
}

@MainActor
final class PageViewController: UIViewController, WKNavigationDelegate {
  private let url: URL
  private let scheme: SchemeHandler

  init(url: URL, scheme: SchemeHandler) {
    self.url = url
    self.scheme = scheme
    super.init(nibName: nil, bundle: nil)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError() }

  override func viewDidLoad() {
    super.viewDidLoad()
    let configuration = WKWebViewConfiguration()
    configuration.setURLSchemeHandler(scheme, forURLScheme: appScheme)
    let webView = WKWebView(frame: view.bounds, configuration: configuration)
    webView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    webView.navigationDelegate = self
    view.addSubview(webView)
    webView.load(URLRequest(url: url))
    navigationItem.rightBarButtonItem = UIBarButtonItem(
      systemItem: .done, primaryAction: UIAction { [weak self] _ in self?.close() })
  }

  // دالتان عاديتان: داخل دالة async يختار المترجم نسخة await من dismiss وopen.
  private func close() {
    dismiss(animated: true)
  }

  private func openOutside(_ url: URL) {
    UIApplication.shared.open(url)
  }

  func webView(
    _ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction
  ) async -> WKNavigationActionPolicy {
    guard let target = navigationAction.request.url else { return .cancel }
    switch route(target) {
    case .app:
      if target.path == url.path { return .allow }
      // «العودة إلى التطبيق» أو رابط حذف الحساب: المحادثة تحته.
      close()
    case .external: openOutside(target)
    case .apiFile, .blocked: break
    }
    return .cancel
  }
}
