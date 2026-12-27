//! Asking the machine's own `tailscaled` about itself and about who is connecting, over its local Unix socket
//! (the LocalAPI), by hand: HTTP/1.1 with a bounded read, and nothing but `serde_json` to read the answer. Pure rules
//! (which addresses count, who may connect) are apart from the asking, so tests drive every decision. Nothing here
//! logs: a reply holds names and addresses, and none is written anywhere.
use serde_json::Value;
use std::{
    io::{Read, Write},
    net::{IpAddr, Ipv4Addr, Ipv6Addr},
    os::unix::net::UnixStream,
    path::{Path, PathBuf},
    time::Duration,
};

/// Where `tailscaled` listens on Linux. A debug build takes another from `SIDELIT_TEST_TAILSCALED`, so a test runs
/// the real binary against a stand-in that answers as `tailscaled` does; a release build reads only the real one,
/// since a variable a person's shell or another program sets must never point the host at a `tailscaled` of
/// someone else's making.
const SOCKET: &str = "/var/run/tailscale/tailscaled.sock";
#[cfg(debug_assertions)]
const TEST_SOCKET: &str = "SIDELIT_TEST_TAILSCALED";
const WAIT: Duration = Duration::from_secs(2);
/// A reply is read to this and no further. Status is asked without its peers, so it is a few kilobytes.
const MAX_REPLY: u64 = 256 * 1024;
const MAX_HEADERS: usize = 16 * 1024;

pub fn socket() -> PathBuf {
    #[cfg(debug_assertions)]
    if let Some(path) = std::env::var_os(TEST_SOCKET) {
        return PathBuf::from(path);
    }
    PathBuf::from(SOCKET)
}

/// Whether an address is one Tailscale gives a node: 100.64.0.0/10 or fd7a:115c:a1e0::/48. Nothing else is ever
/// bound or accepted as the machine's own: not a wildcard, a LAN address, or a public one.
pub fn in_tailnet(ip: &IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => in_v4(v4),
        IpAddr::V6(v6) => in_v6(v6),
    }
}

fn in_v4(ip: &Ipv4Addr) -> bool {
    let o = ip.octets();
    o[0] == 100 && o[1] & 0xC0 == 0x40
}

fn in_v6(ip: &Ipv6Addr) -> bool {
    let s = ip.segments();
    s[0] == 0xfd7a && s[1] == 0x115c && s[2] == 0xa1e0
}

/// What the host needs from `tailscaled`'s status.
#[derive(Debug, PartialEq, Eq)]
pub struct Own {
    pub user: i64,
    /// The machine's tailnet addresses, and only those.
    pub ips: Vec<IpAddr>,
    /// The machine's name on the tailnet, or its first address when it has none to give.
    pub name: String,
}

/// Why the host cannot listen, in fixed words: they are said on standard error and by doctor, and never hold an
/// address or a name.
pub const NO_TAILSCALED: &str = "Tailscale's local service could not be asked";
pub const NOT_RUNNING: &str = "Tailscale is not running or not signed in";
pub const TAGGED: &str = "this machine is a tagged node, which the listener does not serve";
pub const NO_ADDRESS: &str = "Tailscale lists no tailnet address for this machine";

/// The machine's own user, addresses, and name from `GET /localapi/v0/status`.
#[cfg(test)]
fn own_from_status(status: &Value) -> Result<Own, &'static str> {
    status_for_owner(status, None)
}

fn status_for_owner(status: &Value, owner: Option<i64>) -> Result<Own, &'static str> {
    if status.get("BackendState").and_then(Value::as_str) != Some("Running") {
        return Err(NOT_RUNNING);
    }
    let me = status
        .get("Self")
        .filter(|s| s.is_object())
        .ok_or(NOT_RUNNING)?;
    let tagged = !tags_empty(me.get("Tags"))?;
    let user = me
        .get("UserID")
        .and_then(Value::as_i64)
        .filter(|&u| u != 0)
        .ok_or(NOT_RUNNING)?;
    // A tagged server has no human Self.UserID. Require an explicit local pin.
    // Never let that pin override the actual owner of an untagged host.
    let user = match (tagged, owner) {
        (true, Some(id)) if id > 0 && id != user => id,
        (true, _) => return Err(TAGGED),
        (false, Some(id)) if id != user => return Err(NOT_RUNNING),
        _ => user,
    };
    let mut ips = Vec::new();
    for ip in me
        .get("TailscaleIPs")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .take(8)
    {
        if let Some(ip) = ip.as_str().and_then(|s| s.parse::<IpAddr>().ok()) {
            if in_tailnet(&ip) && !ips.contains(&ip) {
                ips.push(ip);
            }
        }
    }
    let Some(first) = ips.first() else {
        return Err(NO_ADDRESS);
    };
    let name = me
        .get("DNSName")
        .and_then(Value::as_str)
        .map(|n| n.trim_end_matches('.'))
        .filter(|n| {
            !n.is_empty()
                && n.len() <= 253
                && n.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'-')
        })
        .map_or_else(|| first.to_string(), str::to_string);
    Ok(Own { user, ips, name })
}

/// A `Tags` field: absent, null, or an empty list is untagged; a list with anything in it is tagged; any other
/// shape cannot be read, so the answer is an error.
fn tags_empty(tags: Option<&Value>) -> Result<bool, &'static str> {
    match tags {
        None | Some(Value::Null) => Ok(true),
        Some(Value::Array(list)) => Ok(list.is_empty()),
        Some(_) => Err(NOT_RUNNING),
    }
}

/// Whether `GET /localapi/v0/whois` says the peer is a device of the same person as this machine: its user is
/// `own_user`, it is not a tagged node, and it is not a node shared in (a share names the user who shared it, or
/// leaves the node's owner another than this machine's). Anything missing or of another shape is no.
pub fn same_person(whois: &Value, own_user: i64) -> bool {
    if own_user == 0 {
        return false;
    }
    let Some(node) = whois.get("Node").filter(|n| n.is_object()) else {
        return false;
    };
    let profile = whois
        .get("UserProfile")
        .and_then(|p| p.get("ID"))
        .and_then(Value::as_i64);
    if profile != Some(own_user) || node.get("User").and_then(Value::as_i64) != Some(own_user) {
        return false;
    }
    if !matches!(tags_empty(node.get("Tags")), Ok(true)) {
        return false;
    }
    match node.get("Sharer") {
        None | Some(Value::Null) => {}
        Some(sharer) if sharer.as_i64() == Some(0) => {}
        Some(_) => return false,
    }
    // A node shared in is also marked so in its host information (and, in status, on the node itself).
    let sharee = |at: Option<&Value>| {
        matches!(
            at.and_then(|n| n.get("ShareeNode")),
            Some(Value::Bool(true))
        )
    };
    !(sharee(Some(node)) || sharee(node.get("Hostinfo")))
}

/// The node's stable identity from whois: `Node.StableID`, or `Node.ID` when there is none. A credential is kept with
/// it, so a token copied to another device of the same person opens nothing there.
pub fn node_id(whois: &Value) -> Option<String> {
    let node = whois.get("Node")?;
    if let Some(stable) = node.get("StableID").and_then(Value::as_str) {
        let plain = !stable.is_empty()
            && stable.len() <= 64
            && stable
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-');
        return plain.then(|| stable.to_string());
    }
    node.get("ID")
        .and_then(Value::as_i64)
        .filter(|&id| id > 0)
        .map(|id| format!("id{id}"))
}

/// One GET of the LocalAPI, answered with its JSON. Bounded in time and size; any failure is one error.
pub fn get(socket: &Path, target: &str) -> Result<Value, &'static str> {
    let stream = UnixStream::connect(socket).map_err(|_| NO_TAILSCALED)?;
    stream
        .set_read_timeout(Some(WAIT))
        .map_err(|_| NO_TAILSCALED)?;
    stream
        .set_write_timeout(Some(WAIT))
        .map_err(|_| NO_TAILSCALED)?;
    let request = format!(
        "GET {target} HTTP/1.1\r\nHost: local-tailscaled.sock\r\nAccept: application/json\r\nConnection: close\r\n\r\n"
    );
    (&stream)
        .write_all(request.as_bytes())
        .map_err(|_| NO_TAILSCALED)?;
    let mut bytes = Vec::new();
    // One byte past the bound says it was passed.
    (&stream)
        .take(MAX_REPLY + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| NO_TAILSCALED)?;
    if bytes.len() as u64 > MAX_REPLY {
        return Err(NO_TAILSCALED);
    }
    let body = http_body(&bytes).ok_or(NO_TAILSCALED)?;
    serde_json::from_slice(&body).map_err(|_| NO_TAILSCALED)
}

/// The body of a complete HTTP/1.1 reply with status 200, whether it has a length or is chunked or ends with the
/// connection. Anything else is `None`.
pub fn http_body(reply: &[u8]) -> Option<Vec<u8>> {
    let split = reply.windows(4).position(|w| w == b"\r\n\r\n")?;
    if split > MAX_HEADERS {
        return None;
    }
    let head = std::str::from_utf8(&reply[..split]).ok()?;
    let rest = &reply[split + 4..];
    let mut lines = head.split("\r\n");
    let status = lines.next()?;
    let mut parts = status.split(' ');
    if !parts.next()?.starts_with("HTTP/1.") || parts.next()? != "200" {
        return None;
    }
    let mut length = None;
    let mut chunked = false;
    for line in lines {
        let (name, value) = line.split_once(':')?;
        let (name, value) = (name.trim().to_ascii_lowercase(), value.trim());
        match name.as_str() {
            "content-length" => length = Some(value.parse::<usize>().ok()?),
            "transfer-encoding" => chunked = value.eq_ignore_ascii_case("chunked"),
            _ => {}
        }
    }
    if chunked {
        return dechunk(rest);
    }
    match length {
        Some(n) if rest.len() >= n => Some(rest[..n].to_vec()),
        Some(_) => None,
        None => Some(rest.to_vec()),
    }
}

fn dechunk(mut rest: &[u8]) -> Option<Vec<u8>> {
    let mut body = Vec::new();
    loop {
        let end = rest.windows(2).position(|w| w == b"\r\n")?;
        let size = std::str::from_utf8(&rest[..end]).ok()?;
        let size = usize::from_str_radix(size.split(';').next()?.trim(), 16).ok()?;
        rest = &rest[end + 2..];
        if size == 0 {
            return Some(body);
        }
        if rest.len() < size + 2 || &rest[size..size + 2] != b"\r\n" {
            return None;
        }
        body.extend_from_slice(&rest[..size]);
        rest = &rest[size + 2..];
    }
}

/// `GET /localapi/v0/status` without its peers, read as the machine's own details.
pub fn own(owner: Option<i64>) -> Result<Own, &'static str> {
    status_for_owner(&get(&socket(), "/localapi/v0/status?peers=false")?, owner)
}

/// `GET /localapi/v0/whois` for the address a connection came from.
pub fn whois(peer: &std::net::SocketAddr) -> Result<Value, &'static str> {
    let address: String = peer
        .to_string()
        .chars()
        .flat_map(|c| match c {
            ':' => "%3A".chars().collect::<Vec<_>>(),
            '[' => "%5B".chars().collect(),
            ']' => "%5D".chars().collect(),
            c => vec![c],
        })
        .collect();
    get(&socket(), &format!("/localapi/v0/whois?addr={address}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn status() -> Value {
        json!({"BackendState": "Running", "Self": {
            "UserID": 7, "DNSName": "box.example.ts.net.",
            "TailscaleIPs": ["100.64.0.9", "fd7a:115c:a1e0::9"]}})
    }

    fn whois() -> Value {
        json!({"Node": {"ID": 5, "User": 7, "Name": "phone.example.ts.net."},
            "UserProfile": {"ID": 7, "LoginName": "someone@example.com"}})
    }

    #[test]
    fn only_tailnet_addresses_count() {
        for yes in [
            "100.64.0.1",
            "100.127.255.254",
            "fd7a:115c:a1e0::1",
            "fd7a:115c:a1e0:ab12::5",
        ] {
            assert!(in_tailnet(&yes.parse().unwrap()), "{yes}");
        }
        for no in [
            "0.0.0.0",
            "::",
            "127.0.0.1",
            "::1",
            "10.0.0.1",
            "192.168.1.5",
            "100.63.255.255",
            "100.128.0.0",
            "8.8.8.8",
            "fd7a:115c:a1e1::1",
            "fd7b:115c:a1e0::1",
            "fe80::1",
            "::ffff:100.64.0.1",
            "2001:db8::1",
        ] {
            assert!(!in_tailnet(&no.parse().unwrap()), "{no}");
        }
    }

    #[test]
    fn status_gives_the_machine_its_user_addresses_and_name() {
        let own = own_from_status(&status()).unwrap();
        assert_eq!(own.user, 7);
        assert_eq!(own.name, "box.example.ts.net");
        assert_eq!(own.ips.len(), 2);
        // Addresses outside the tailnet's are dropped, even when listed.
        let mut s = status();
        s["Self"]["TailscaleIPs"] = json!(["192.168.1.2", "0.0.0.0", "100.64.0.9", "nonsense", 5]);
        assert_eq!(
            own_from_status(&s).unwrap().ips,
            vec!["100.64.0.9".parse::<IpAddr>().unwrap()]
        );
        // Without a usable name it is the address; an odd name is not repeated.
        s["Self"]["DNSName"] = json!("bad name\n");
        assert_eq!(own_from_status(&s).unwrap().name, "100.64.0.9");
    }

    #[test]
    fn status_that_is_not_plainly_running_untagged_and_addressed_is_refused() {
        let cases = [
            (json!({}), NOT_RUNNING),
            (json!({"BackendState": "Running"}), NOT_RUNNING),
            (
                json!({"BackendState": "NeedsLogin", "Self": status()["Self"]}),
                NOT_RUNNING,
            ),
            (json!({"BackendState": "Running", "Self": []}), NOT_RUNNING),
            (
                json!({"BackendState": "Running", "Self": {"TailscaleIPs": ["100.64.0.9"]}}),
                NOT_RUNNING,
            ),
            (
                json!({"BackendState": "Running", "Self": {"UserID": 0, "TailscaleIPs": ["100.64.0.9"]}}),
                NOT_RUNNING,
            ),
            (
                json!({"BackendState": "Running", "Self": {"UserID": 7, "TailscaleIPs": []}}),
                NO_ADDRESS,
            ),
            (
                json!({"BackendState": "Running", "Self": {"UserID": 7}}),
                NO_ADDRESS,
            ),
            (
                json!({"BackendState": "Running", "Self": {"UserID": 7, "Tags": ["tag:server"], "TailscaleIPs": ["100.64.0.9"]}}),
                TAGGED,
            ),
            (
                json!({"BackendState": "Running", "Self": {"UserID": 7, "Tags": "x", "TailscaleIPs": ["100.64.0.9"]}}),
                NOT_RUNNING,
            ),
        ];
        for (status, why) in cases {
            assert_eq!(own_from_status(&status), Err(why), "{status}");
        }
        // An empty or null Tags is untagged.
        for tags in [json!([]), Value::Null] {
            let mut s = status();
            s["Self"]["Tags"] = tags;
            assert!(own_from_status(&s).is_ok());
        }
    }

    #[test]
    fn tagged_servers_require_a_human_pin_and_still_reject_tagged_peers() {
        let mut s = status();
        assert!(status_for_owner(&s, Some(8)).is_err());
        s["Self"]["Tags"] = json!(["tag:server"]);
        s["Self"]["UserID"] = json!(12);
        for invalid in [None, Some(0), Some(-1), Some(12)] {
            assert!(status_for_owner(&s, invalid).is_err());
        }
        let user = status_for_owner(&s, Some(7)).unwrap().user;
        let mut peer = whois();
        assert!(same_person(&peer, user));
        peer["Node"]["Tags"] = json!(["tag:server"]);
        assert!(!same_person(&peer, user));
    }

    #[test]
    fn a_peer_of_the_same_person_passes() {
        assert!(same_person(&whois(), 7));
        let mut w = whois();
        w["Node"]["Tags"] = json!([]);
        w["Node"]["Sharer"] = json!(0);
        assert!(same_person(&w, 7));
    }

    #[test]
    fn a_node_is_named_by_its_stable_id_or_its_id() {
        let named = |node: Value| node_id(&json!({"Node": node}));
        assert_eq!(
            named(json!({"StableID": "nABC123CNTRL", "ID": 5})),
            Some("nABC123CNTRL".into())
        );
        assert_eq!(named(json!({"ID": 5})), Some("id5".into()));
        for bad in [
            json!({}),
            json!({"ID": 0}),
            json!({"ID": "5"}),
            json!({"StableID": "", "ID": 5}),
            json!({"StableID": "a b", "ID": 5}),
        ] {
            assert_eq!(named(bad.clone()), None, "{bad}");
        }
        // A stable id that is not a string is passed over for the plain one.
        assert_eq!(named(json!({"StableID": 4, "ID": 5})), Some("id5".into()));
        assert_eq!(node_id(&json!({})), None);
        assert_eq!(named(json!({"StableID": "x".repeat(65)})), None);
    }

    #[test]
    fn every_other_peer_is_refused() {
        // Another person's node.
        assert!(!same_person(&whois(), 8));
        let mut w = whois();
        w["UserProfile"]["ID"] = json!(9);
        assert!(!same_person(&w, 7));
        let mut w = whois();
        w["Node"]["User"] = json!(9);
        assert!(!same_person(&w, 7));
        // Tagged, or tags that cannot be read.
        for tags in [json!(["tag:ci"]), json!("tag:ci"), json!(3)] {
            let mut w = whois();
            w["Node"]["Tags"] = tags;
            assert!(!same_person(&w, 7));
        }
        // Shared in.
        for sharer in [json!(7), json!(12), json!("x"), json!(true)] {
            let mut w = whois();
            w["Node"]["Sharer"] = sharer;
            assert!(!same_person(&w, 7));
        }
        let mut w = whois();
        w["Node"]["ShareeNode"] = json!(true);
        assert!(!same_person(&w, 7));
        let mut w = whois();
        w["Node"]["Hostinfo"] = json!({"ShareeNode": true});
        assert!(!same_person(&w, 7));
        let mut w = whois();
        w["Node"]["Hostinfo"] = json!({"ShareeNode": false, "OS": "iOS"});
        assert!(same_person(&w, 7));
        // Missing or malformed.
        for broken in [
            json!({}),
            json!({"Node": {"User": 7}}),
            json!({"UserProfile": {"ID": 7}}),
            json!({"Node": [], "UserProfile": {"ID": 7}}),
            json!({"Node": {"User": "7"}, "UserProfile": {"ID": 7}}),
            json!({"Node": {"User": 7}, "UserProfile": {"ID": "7"}}),
            json!({"Node": {"User": 7}, "UserProfile": null}),
            json!("text"),
            Value::Null,
        ] {
            assert!(!same_person(&broken, 7), "{broken}");
        }
        // No machine user at all.
        assert!(!same_person(
            &json!({"Node": {"User": 0}, "UserProfile": {"ID": 0}}),
            0
        ));
    }

    /// A socket that answers one request with the given bytes and closes.
    fn answering(reply: Vec<u8>) -> (tempfile::TempDir, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("t.sock");
        let listener = std::os::unix::net::UnixListener::bind(&path).unwrap();
        std::thread::spawn(move || {
            if let Ok((mut stream, _)) = listener.accept() {
                let mut seen = [0u8; 512];
                let _ = stream.read(&mut seen);
                let _ = stream.write_all(&reply);
            }
        });
        (dir, path)
    }

    #[test]
    fn asking_is_bounded_and_any_failure_is_one_error() {
        let ok = |body: &str| {
            format!(
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n{body}",
                body.len()
            )
            .into_bytes()
        };
        let (_dir, path) = answering(ok(r#"{"a":1}"#));
        assert_eq!(get(&path, "/x").unwrap(), json!({"a": 1}));
        let (_dir, path) = answering(ok("not json"));
        assert_eq!(get(&path, "/x"), Err(NO_TAILSCALED));
        let (_dir, path) = answering(
            b"HTTP/1.1 500 Internal Server Error\r\nContent-Length: 2\r\n\r\n{}".to_vec(),
        );
        assert_eq!(get(&path, "/x"), Err(NO_TAILSCALED));
        // A reply past the bound is refused, not read to the end.
        let big = format!("[{}]", "1,".repeat(MAX_REPLY as usize / 2));
        let (_dir, path) = answering(ok(&big));
        assert_eq!(get(&path, "/x"), Err(NO_TAILSCALED));
        // Nothing listening.
        assert_eq!(
            get(Path::new("/nonexistent/tailscaled.sock"), "/x"),
            Err(NO_TAILSCALED)
        );
    }

    #[test]
    fn a_reply_is_read_with_a_length_chunks_or_the_end() {
        let ok = b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n";
        let with = |tail: &[u8]| [&ok[..], tail].concat();
        assert_eq!(
            http_body(&with(b"Content-Length: 2\r\n\r\n{}")),
            Some(b"{}".to_vec())
        );
        assert_eq!(
            http_body(&with(b"Content-Length: 2\r\n\r\n{}extra")),
            Some(b"{}".to_vec())
        );
        assert_eq!(http_body(&with(b"\r\n{}")), Some(b"{}".to_vec()));
        assert_eq!(
            http_body(&with(
                b"Transfer-Encoding: chunked\r\n\r\n1\r\n{\r\n1\r\n}\r\n0\r\n\r\n"
            )),
            Some(b"{}".to_vec())
        );
        // Cut short, malformed, or not a 200.
        assert_eq!(http_body(&with(b"Content-Length: 9\r\n\r\n{}")), None);
        assert_eq!(http_body(&with(b"Content-Length: x\r\n\r\n{}")), None);
        assert_eq!(
            http_body(&with(b"Transfer-Encoding: chunked\r\n\r\n5\r\n{}")),
            None
        );
        assert_eq!(
            http_body(&with(b"Transfer-Encoding: chunked\r\n\r\nzz\r\n")),
            None
        );
        assert_eq!(
            http_body(&with(b"Transfer-Encoding: chunked\r\n\r\n1\r\n{}0\r\n\r\n")),
            None
        );
        assert_eq!(
            http_body(b"HTTP/1.1 403 Forbidden\r\nContent-Length: 2\r\n\r\n{}"),
            None
        );
        assert_eq!(http_body(b"garbage"), None);
        assert_eq!(
            http_body(b"HTTP/1.1 200 OK\r\nbroken header\r\n\r\n{}"),
            None
        );
        let mut huge = b"HTTP/1.1 200 OK\r\n".to_vec();
        huge.extend(std::iter::repeat_n(b'a', MAX_HEADERS + 10));
        huge.extend_from_slice(b"\r\n\r\n{}");
        assert_eq!(http_body(&huge), None);
    }
}
