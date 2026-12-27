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
let builds = try await api("builds?filter[app]=\(id)&sort=-uploadedDate&limit=3")
print("App ID",id)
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
guard holders.count == 1, let login = attrs(holders[0])["username"] as? String else { exit(3) }
let testers = try await api("betaTesters?limit=200").filter { attrs($0)["email"] as? String == login }
guard testers.count == 1, let tester = testers.first?["id"] as? String else { exit(3) }
let memberPath = "betaGroups/\(group)/betaTesters"
let members = try await api(memberPath)
if setup && members.isEmpty {
    _ = try await api("betaGroups/\(group)/relationships/betaTesters",body:["data":[["type":"betaTesters","id":tester]]])
}
let verified = try await api(memberPath)
guard verified.count == 1, verified[0]["id"] as? String == tester else { print("Check group membership"); exit(4) }
print("Only the account holder is in the internal group")
if let build = builds.first, let bid = build["id"] as? String {
    let state = try await api("builds/\(bid)/buildBetaDetail")
    print("Internal state", state.first.map {attrs($0)["internalBuildState"] ?? "unknown"} ?? "pending")
    let assigned = try await api("betaGroups/\(group)/builds?limit=200")
    print("Newest build in group", assigned.contains { $0["id"] as? String == bid })
}
