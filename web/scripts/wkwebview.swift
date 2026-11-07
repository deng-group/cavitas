// Run a page script inside a WKWebView: the engine the Mac app draws with,
// without the app around it.
//
//   swiftc -O scripts/wkwebview.swift -o /tmp/wkwebview
//   /tmp/wkwebview PAGE.html SCRIPT.js [WIDTH HEIGHT]
//
// SCRIPT.js is the body of an async function; what it returns is printed, and
// a result containing "FAIL" exits 1. The page gets `window.__resize(height)`,
// which resizes the view and resolves once it has. Used by
// `panel-scrollbar.page.js`.
import Cocoa
import WebKit

let args = CommandLine.arguments
guard args.count >= 3 else {
  FileHandle.standardError.write("usage: wkwebview PAGE.html SCRIPT.js [WIDTH HEIGHT]\n".data(using: .utf8)!)
  exit(2)
}
let page = URL(fileURLWithPath: args[1]).standardizedFileURL
let script = try String(contentsOfFile: args[2], encoding: .utf8)
let width = args.count > 3 ? Double(args[3])! : 1200
let height = args.count > 4 ? Double(args[4])! : 1600

let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
let window = NSWindow(
  contentRect: NSRect(x: 0, y: 0, width: width, height: height),
  styleMask: [.borderless], backing: .buffered, defer: false)

final class Runner: NSObject, WKNavigationDelegate, WKScriptMessageHandlerWithReply {
  var view: WKWebView!

  func userContentController(
    _ controller: WKUserContentController, didReceive message: WKScriptMessage,
    replyHandler: @escaping (Any?, String?) -> Void
  ) {
    let tall = (message.body as? NSNumber)?.doubleValue ?? height
    window.setContentSize(NSSize(width: width, height: tall))
    view.frame = NSRect(x: 0, y: 0, width: width, height: tall)
    replyHandler(true, nil)
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    // The scene and its panel arrive after the document does.
    DispatchQueue.main.asyncAfter(deadline: .now() + 3) {
      webView.callAsyncJavaScript(script, arguments: [:], in: nil, in: .page) { result in
        switch result {
        case .success(let value):
          let text = "\(value)"
          print(text)
          exit(text.contains("FAIL") ? 1 : 0)
        case .failure(let error):
          print("error: \(error)")
          exit(1)
        }
      }
    }
  }
}

let runner = Runner()
let configuration = WKWebViewConfiguration()
configuration.userContentController.addScriptMessageHandler(runner, contentWorld: .page, name: "resize")
configuration.userContentController.addUserScript(WKUserScript(
  source: "window.__resize = (height) => window.webkit.messageHandlers.resize.postMessage(height);",
  injectionTime: .atDocumentStart, forMainFrameOnly: true))
let view = WKWebView(frame: NSRect(x: 0, y: 0, width: width, height: height), configuration: configuration)
runner.view = view
view.navigationDelegate = runner
window.contentView!.addSubview(view)
window.orderBack(nil)
view.loadFileURL(page, allowingReadAccessTo: page.deletingLastPathComponent())
DispatchQueue.main.asyncAfter(deadline: .now() + 240) {
  print("timed out")
  exit(1)
}
app.run()
