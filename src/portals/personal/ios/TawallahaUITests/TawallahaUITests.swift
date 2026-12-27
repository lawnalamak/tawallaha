// رحلة على محاكي آيفون أمام خادم محلي: دخول بالبريد ثم حذف الحساب.
// لم تُشغَّل بعد: لا Xcode في بيئة التطوير، ومشغّلات GitHub متوقفة (انظر README).
// يشغّلها ‎.github/workflows/personal-ios-simulator.yml‎.
import XCTest

final class TawallahaUITests: XCTestCase {
  private var server: String {
    ProcessInfo.processInfo.environment["TW_API_ORIGIN"] ?? ""
  }

  @MainActor
  private func keep(_ app: XCUIApplication, _ name: String) {
    let shot = XCTAttachment(screenshot: app.screenshot())
    shot.name = name
    shot.lifetime = .keepAlways
    add(shot)
  }

  private func code(for email: String) async throws -> String {
    let address = URL(string: server + "/__test/code?email=" + email)!
    return String(decoding: try await URLSession.shared.data(from: address).0, as: UTF8.self)
  }

  @MainActor
  func testSignInByEmailAndDeleteAccount() async throws {
    // لا يعمل أمام الخادم المنشور أبدًا.
    try XCTSkipIf(!server.hasPrefix("https://127.0.0.1"), "يلزم خادم محلي في TW_API_ORIGIN")
    let app = XCUIApplication()
    app.launchArguments = ["-AppleLanguages", "(ar)", "-AppleLocale", "ar_SA"]
    app.launchEnvironment["TW_API_ORIGIN"] = server
    app.launch()
    let page = app.webViews.firstMatch

    XCTAssertTrue(page.buttons["الدخول بالبريد"].waitForExistence(timeout: 30))
    keep(app, "welcome")
    page.buttons["الدخول بالبريد"].tap()

    let email = "simulator@example.com"
    let field = page.textFields.firstMatch
    XCTAssertTrue(field.waitForExistence(timeout: 10))
    field.tap()
    field.typeText(email)
    page.buttons["أرسل الرمز"].tap()

    let codeButton = page.buttons["دخول"]
    XCTAssertTrue(codeButton.waitForExistence(timeout: 20))
    let codeField = page.textFields.firstMatch
    codeField.tap()
    codeField.typeText(try await code(for: email))
    codeButton.tap()

    let signedIn = page.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "دخلت بالبريد"))
    XCTAssertTrue(signedIn.firstMatch.waitForExistence(timeout: 30))
    keep(app, "signed-in")

    // الجلسة تبقى بعد إغلاق التطبيق.
    app.terminate()
    app.launch()
    let account = page.links["حسابي"]
    XCTAssertTrue(account.waitForExistence(timeout: 30))
    account.tap()
    let delete = page.buttons["احذف حسابي"]
    XCTAssertTrue(delete.waitForExistence(timeout: 20))
    keep(app, "account")
    delete.tap()
    let confirm = page.buttons.matching(identifier: "احذف حسابي")
    XCTAssertTrue(confirm.element(boundBy: confirm.count - 1).waitForExistence(timeout: 10))
    confirm.element(boundBy: confirm.count - 1).tap()
    XCTAssertTrue(page.buttons["ابدأ الآن"].waitForExistence(timeout: 30))
    keep(app, "deleted")
  }
}
