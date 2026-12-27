// يشغّل نواة التطبيق الحقيقية خلف سطر أوامر، ليقوم مقام الجانب الأصلي أمام WebKit في الاختبار.
// سطر JSON داخل وسطر خارج. `fetch` رسالة من bridge.js، و`load` طلب مورد من WebKit.
import Foundation

@main struct Host {
  static func main() async {
    let environment = ProcessInfo.processInfo.environment
    let server = URL(string: environment["TW_SERVER"]!)!
    let web = URL(fileURLWithPath: environment["TW_WEB"]!, isDirectory: true)
    let client = ApiClient(server: server, device: "iPhone", web: web)
    while let line = readLine() {
      let input = try! JSONSerialization.jsonObject(with: Data(line.utf8)) as! [String: Any]
      var output: [String: Any] = ["id": input["id"]!]
      if input["op"] as? String == "fetch" {
        let (value, error) = await client.reply(to: input["message"]!)
        output["value"] = value
        output["error"] = error
      } else if let result = try? await client.respond(
        to: URL(string: input["url"] as! String)!, range: input["range"] as? String)
      {
        output["value"] = [
          "status": result.status, "headers": result.headers, "body": result.body.base64EncodedString(),
        ] as [String: Any]
      } else {
        output["error"] = "network"
      }
      print(String(decoding: try! JSONSerialization.data(withJSONObject: output), as: UTF8.self))
      fflush(nil)
    }
  }
}
