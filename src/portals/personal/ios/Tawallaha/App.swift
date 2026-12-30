// تطبيق تولاها للآيفون: واجهة المحادثات من داخل الحزمة، وخادم تولاها نفسه من الجانب الأصلي.
import SwiftUI
import UIKit

@main
struct TawallahaApp: App {
  var body: some Scene {
    WindowGroup {
      WebContainer()
        // لوحة المفاتيح تبقى محسوبة؛ حواف الشاشة يتولاها تنسيق الصفحة.
        .ignoresSafeArea(.container)
    }
  }
}

struct WebContainer: UIViewControllerRepresentable {
  func makeUIViewController(context: Context) -> WebViewController {
    WebViewController(client: makeClient())
  }

  func updateUIViewController(_ controller: WebViewController, context: Context) {}
}

/** الخادم المنشور. بناء التجربة وحده يقبل خادمًا محليًا للفحص. */
private func serverURL() -> URL {
  #if DEBUG
    if let text = ProcessInfo.processInfo.environment["TW_API_ORIGIN"], let url = URL(string: text) {
      return url
    }
  #endif
  return URL(string: "https://tawallaha.com")!
}

@MainActor
private func makeClient() -> ApiClient {
  ApiClient(
    server: serverURL(),
    device: UIDevice.current.userInterfaceIdiom == .pad ? "iPad" : "iPhone",
    web: Bundle.main.url(forResource: "web", withExtension: nil))
}

let startURL = URL(string: "\(appScheme)://\(appHost)/index.html")!
