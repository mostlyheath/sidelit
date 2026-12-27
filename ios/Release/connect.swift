// Run only on the signing Mac. Keep credentials and Apple account details out of output.
import Foundation
import CryptoKit

let home = FileManager.default.homeDirectoryForCurrentUser
let keys = try FileManager.default.contentsOfDirectory(at: home.appendingPathComponent(".private_keys"), includingPropertiesForKeys: nil).filter { $0.lastPathComponent.hasPrefix("AuthKey_") && $0.pathExtension == "p8" }
guard keys.count == 1 else { exit(2) }
let issuer = try String(contentsOf: home.appendingPathComponent("Library/Application Support/hourFour-build/issuer"), encoding: .utf8).trimmingCharacters(in: .whitespacesAndNewlines)
let key = try P256.Signing.PrivateKey(pemRepresentation: String(contentsOf: keys[0], encoding: .utf8))
let kid = String(keys[0].deletingPathExtension().lastPathComponent.dropFirst(8))
func encode(_ data: Data) -> String {
    data.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
}
typealias Object = [String: Any]
let now = Int(Date().timeIntervalSince1970)
let parts: [Object] = [["alg":"ES256","kid":kid,"typ":"JWT"],["iss":issuer,"iat":now,"exp":now+600,"aud":"appstoreconnect-v1"]]
let unsigned = try parts.map { encode(try JSONSerialization.data(withJSONObject:$0)) }.joined(separator:".")
let token = try unsigned + "." + encode(key.signature(for:Data(unsigned.utf8)).rawRepresentation)
let bundle = "com.mostlyheath.sidelit.ios"
func api(_ path: String, body: Object? = nil, method: String = "POST") async throws -> [Object] {
    var request = URLRequest(url: URL(string:"https://api.appstoreconnect.apple.com/v1/"+path)!)
    request.setValue("Bearer "+token, forHTTPHeaderField:"Authorization")
    if let body {
        request.httpMethod = method
        request.setValue("application/json", forHTTPHeaderField:"Content-Type")
        request.httpBody = try JSONSerialization.data(withJSONObject:body)
    }
    let (data, response) = try await URLSession.shared.data(for:request)
    let code = (response as! HTTPURLResponse).statusCode
    if code == 204 { return [] }
    let obj = try JSONSerialization.jsonObject(with:data) as? Object
    guard (200...299).contains(code) else {
        print("Apple HTTP",code,(obj?["errors"] as? [Object] ?? []).compactMap{$0["code"] as? String})
        print(path.components(separatedBy:"/").first ?? "",(obj?["errors"] as? [Object] ?? []).compactMap{ ($0["detail"] as? String)?.replacingOccurrences(of:"[^ ]+@[^ ]+",with:"[account]",options:.regularExpression) })
        exit(1)
    }
    if let single = obj?["data"] as? Object { return [single] }
    return obj?["data"] as? [Object] ?? []
}
func attrs(_ item:Object) -> Object { item["attributes"] as? Object ?? [:] }
let ids = try await api("bundleIds?filter[identifier]="+bundle)
print("Bundle IDs",ids.count)
if ids.isEmpty && CommandLine.arguments.contains("--register") {
    let added = try await api("bundleIds",body:["data":["type":"bundleIds","attributes":["identifier":bundle,"name":"Sidelit Reader iOS","platform":"IOS"]]])
    print("Registered",added.count)
}
let apps = try await api("apps?filter[bundleId]="+bundle)
print("Sidelit iOS apps",apps.count)
guard apps.count == 1, let id = apps.first?["id"] as? String else { exit(2) }
let groupName = "Sidelit Internal"
let setup = CommandLine.arguments.contains("--internal")
let distribute = CommandLine.arguments.contains("--distribute")
let checking = CommandLine.arguments.contains("--verify")
let versionFilter: String
if distribute || checking {
    guard CommandLine.arguments.count == 3,
          ["--distribute","--verify"].contains(CommandLine.arguments[1]),
          CommandLine.arguments[2].range(of: #"^[0-9]+(\.[0-9]+){0,2}$"#, options:.regularExpression) != nil else {
        print("Specify a single numeric build number")
        exit(2)
    }
    versionFilter = "&filter[version]=" + CommandLine.arguments[2]
} else { versionFilter = "" }
let builds = try await api("builds?filter[app]=\(id)&sort=-uploadedDate&limit=3" + versionFilter)
if !versionFilter.isEmpty && builds.count > 1 { print("Ambiguous build number"); exit(2) }
print("App ID",id)
if builds.isEmpty {
    for upload in try await api("apps/\(id)/buildUploads?limit=5") {
        let attributes = attrs(upload)
        print("Upload",attributes["cfBundleVersion"] ?? "",(attributes["state"] as? Object)?["state"] ?? "pending")
    }
}
for build in builds {
    let info = attrs(build)
    print("Build",info["version"] ?? "",info["processingState"] ?? "")
}
var groups = try await api("apps/\(id)/betaGroups").filter {
    attrs($0)["isInternalGroup"] as? Bool == true && attrs($0)["name"] as? String == groupName
}
if setup && groups.isEmpty {
    groups = try await api("betaGroups",body:["data":["type":"betaGroups",
        "attributes":["name":groupName, "isInternalGroup":true],
        "relationships":["app":["data":["type":"apps","id":id]]]]])
}
guard groups.count == 1, let group = groups.first?["id"] as? String,
      attrs(groups[0])["isInternalGroup"] as? Bool == true else { print("No dedicated internal group"); exit(2) }
let holders = try await api("users").filter { (attrs($0)["roles"] as? [String])?.contains("ACCOUNT_HOLDER") == true }
guard holders.count == 1, let login = attrs(holders[0])["username"] as? String, !login.isEmpty else { exit(3) }
print("Internal group automatic distribution",attrs(groups[0])["hasAccessToAllBuilds"] ?? "unspecified")
// The same account can have different tester IDs for different apps.
let members = try await api("betaGroups/\(group)/betaTesters?limit=2")
guard members.count <= 1, members.allSatisfy({ attrs($0)["email"] as? String == login }) else {
    print("Unexpected membership. Check Sidelit Internal before distribution.")
    exit(4)
}
if members.isEmpty { print("Invite the account holder in App Store Connect → TestFlight → Sidelit Internal.") }
else { print("Account holder is the only internal group member") }
if let build = builds.first, let bid = build["id"] as? String {
    let info = attrs(build)
    let state = try await api("builds/\(bid)/buildBetaDetail")
    let internalState = state.first.map {attrs($0)["internalBuildState"] as? String ?? "unknown"} ?? "pending"
    print("Internal state",internalState)
    let buildPath = "betaGroups/\(group)/builds?limit=200"
    func assigned() async throws -> Bool {
        try await api(buildPath).contains { $0["id"] as? String == bid }
    }
    if distribute &&
        info["version"] as? String == CommandLine.arguments[2] && info["processingState"] as? String == "VALID" {
        let overview = "Tap a highlighted passage and choose Remove Highlight. Attached notes stay in Bookmarks & notes. Check that the bars match the page in Dark, Paper and Light. IBM Plex Sans is the new default. Tap Aa → Typeface to change it. Please omit private documents and screenshots from feedback."
        let existing = try await api("builds/\(bid)/betaBuildLocalizations")
        if existing.isEmpty {
            _ = try await api("betaBuildLocalizations",body:["data":["type":"betaBuildLocalizations",
                "attributes":["locale":"en-US","whatsNew":overview],"relationships":["build":["data":["id":bid,"type":"builds"]]]]])
        } else if let english = existing.first(where: { attrs($0)["locale"] as? String == "en-US" }),
                  let lid = english["id"] as? String, (attrs(english)["whatsNew"] as? String ?? "").isEmpty {
            // Apple can create an empty localization during processing. Preserve any authored text.
            _ = try await api("betaBuildLocalizations/\(lid)",body:["data":["type":"betaBuildLocalizations",
                "id":lid,"attributes":["whatsNew":overview]]],method:"PATCH")
        }
        if try await !assigned() {
            _ = try await api("betaGroups/\(group)/relationships/builds",body:["data":[["type":"builds","id":bid]]])
        }
    }
    let inGroup = try await assigned()
    print("Build in group",inGroup)
    let localized = try await api("builds/\(bid)/betaBuildLocalizations")
    print("Test instructions available",localized.contains { !(attrs($0)["whatsNew"] as? String ?? "").isEmpty })
    if members.count == 1 && inGroup && internalState == "IN_BETA_TESTING" && info["processingState"] as? String == "VALID" {
        print("Verified internal availability")
    } else { exit(5) }
} else { print("Awaiting build"); exit(6) }
