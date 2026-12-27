use crate::files::{self, Snapshot, MAX_BYTES};
use std::{
    ffi::{CStr, OsStr, OsString},
    fs, io,
    os::unix::{ffi::OsStrExt, io::AsRawFd},
    path::{Path, PathBuf},
};

pub const MAX_LIST: usize = 1000;
// Entries looked at before a listing stops, so a huge folder cannot hold the connection.
const MAX_SCAN: usize = 20_000;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Code {
    BadRequest,
    Denied,
    NotFound,
    NotSupported,
    NotText,
    TooLarge,
    TooMany,
    Unwatchable,
    Withheld,
}

impl Code {
    pub fn as_str(self) -> &'static str {
        match self {
            Code::BadRequest => "bad_request",
            Code::Denied => "denied",
            Code::NotFound => "not_found",
            Code::NotSupported => "not_supported",
            Code::NotText => "not_text",
            Code::TooLarge => "too_large",
            Code::TooMany => "too_many",
            Code::Unwatchable => "unwatchable",
            Code::Withheld => "withheld",
        }
    }
}

/// The served folder: its canonical path, and the folder itself, held open from the start so a
/// folder renamed or replaced later cannot move what the host serves.
pub struct Root(PathBuf, fs::File);

#[derive(Debug, PartialEq, Eq)]
pub struct Entry {
    pub name: String,
    pub folder: bool,
}

pub struct Listing {
    pub dir: PathBuf,
    pub entries: Vec<Entry>,
    pub truncated: bool,
}

fn denied(_: io::Error) -> Code {
    Code::Denied
}

impl Root {
    pub fn new(dir: &Path) -> Result<Root, String> {
        let dir = fs::canonicalize(dir).map_err(|_| "the root folder does not exist")?;
        if !dir.is_dir() {
            return Err("the root is not a folder".into());
        }
        // Every path goes out as a JSON string.
        if dir.to_str().is_none() {
            return Err("the root's path is not UTF-8".into());
        }
        // Opened by the path just checked, refusing a link on the way, so a swap in between
        // cannot hold some other folder under this name.
        let handle =
            files::open_canonical(&dir, true).map_err(|_| "the root folder cannot be opened")?;
        Ok(Root(dir, handle))
    }

    pub fn path(&self) -> &Path {
        &self.0
    }

    /// The descriptor the root folder is held open by, which a host in the background keeps.
    pub fn fd(&self) -> std::os::unix::io::RawFd {
        use std::os::unix::io::AsRawFd;
        self.1.as_raw_fd()
    }

    fn inside(&self, path: &Path) -> bool {
        path.starts_with(&self.0)
    }

    /// The canonical form of an existing path, after every link and `..`, when it is inside the
    /// root. Paths that are not UTF-8 cannot be named in the protocol and are not served.
    pub fn resolve(&self, path: &Path) -> Result<PathBuf, Code> {
        if !path.is_absolute() {
            return Err(Code::BadRequest);
        }
        match fs::canonicalize(path) {
            Ok(p) if !self.inside(&p) => Err(Code::Denied),
            Ok(p) if p.to_str().is_none() => Err(Code::NotSupported),
            Ok(p) => Ok(p),
            Err(error) => Err(self.missing(path, &error)),
        }
    }

    // Say a path is missing only when nothing on the way to it is a link and its nearest
    // existing folder is inside the root, so the answer reveals nothing about what exists outside.
    fn missing(&self, path: &Path, error: &io::Error) -> Code {
        if !matches!(
            error.kind(),
            io::ErrorKind::NotFound | io::ErrorKind::NotADirectory
        ) {
            return Code::Denied;
        }
        let mut ancestor = Some(path);
        while let Some(at) = ancestor {
            match fs::symlink_metadata(at) {
                Ok(meta) if meta.file_type().is_symlink() => return Code::Denied,
                Ok(_) => {
                    return match fs::canonicalize(at) {
                        Ok(dir) if self.inside(&dir) => Code::NotFound,
                        _ => Code::Denied,
                    }
                }
                Err(_) => ancestor = at.parent(),
            }
        }
        Code::Denied
    }

    /// Opens a canonical path inside the root one name at a time from the held root, refusing
    /// any link, so a folder swapped for a link after the path was checked cannot lead outside.
    fn open_beneath(&self, path: &Path, folder: bool) -> io::Result<fs::File> {
        let relative = path
            .strip_prefix(&self.0)
            .map_err(|_| io::Error::from(io::ErrorKind::PermissionDenied))?;
        files::open_beneath(&self.1, relative, folder)
    }

    /// The app's own bounded UTF-8 snapshot of a canonical path, read through `open_beneath`,
    /// with any refusal said as a protocol code.
    pub fn snapshot(&self, path: &Path) -> Result<Snapshot, Code> {
        files::snapshot_of(self.bytes(path)?).map_err(|_| Code::NotText)
    }

    // A handoff checks only the header. Each subsequent request reopens the
    // exact path beneath the held root and refuses a changed file mid-read.
    pub fn pdf_chunk(
        &self,
        path: &Path,
        offset: u64,
        header_only: bool,
    ) -> Result<(u64, String, Vec<u8>), Code> {
        use std::os::unix::fs::{FileExt, MetadataExt};
        if !files::pdf(path) || self.document(path, true)? != path {
            return Err(Code::NotSupported);
        }
        let file = self.open_beneath(path, false).map_err(denied)?;
        let meta = file.metadata().map_err(denied)?;
        if !meta.is_file() {
            return Err(Code::NotSupported);
        }
        if meta.len() > files::PDF_LIMIT {
            return Err(Code::TooLarge);
        }
        if offset >= meta.len() || !offset.is_multiple_of(files::PDF_CHUNK as u64) {
            return Err(Code::BadRequest);
        }
        let revision = |m: &fs::Metadata| {
            files::hash(
                format!(
                    "{}:{}:{}:{}:{}:{}:{}",
                    m.dev(),
                    m.ino(),
                    m.len(),
                    m.mtime(),
                    m.mtime_nsec(),
                    m.ctime(),
                    m.ctime_nsec()
                )
                .as_bytes(),
            )
        };
        let before = revision(&meta);
        let mut header = [0; 1024];
        let prefix = &mut header[..1024.min(meta.len() as usize)];
        file.read_exact_at(prefix, 0).map_err(denied)?;
        if !files::pdf_header(prefix) {
            return Err(Code::NotSupported);
        }
        let mut data = Vec::new();
        if !header_only {
            data.resize(files::PDF_CHUNK.min((meta.len() - offset) as usize), 0);
            file.read_exact_at(&mut data, offset).map_err(denied)?;
        }
        if before != revision(&file.metadata().map_err(denied)?) {
            return Err(Code::Denied);
        }
        Ok((meta.len(), before, data))
    }

    fn bytes(&self, path: &Path) -> Result<Vec<u8>, Code> {
        let file = self
            .open_beneath(path, false)
            .map_err(|error| match error.raw_os_error() {
                Some(libc::ENOENT) => Code::NotFound,
                Some(libc::EISDIR) => Code::NotSupported,
                _ => Code::Denied,
            })?;
        let meta = file.metadata().map_err(denied)?;
        if !meta.is_file() {
            return Err(Code::NotSupported);
        }
        if meta.len() > MAX_BYTES {
            return Err(Code::TooLarge);
        }
        files::read_file(&file, MAX_BYTES).map_err(|_| {
            // Grew past the limit while being read, or failed.
            match file.metadata() {
                Ok(meta) if meta.len() > MAX_BYTES => Code::TooLarge,
                _ => Code::Denied,
            }
        })
    }

    /// What a watch compares: the file's hash, or nothing when it cannot be read as a document.
    pub fn fingerprint(&self, path: &Path) -> Option<String> {
        self.bytes(path).ok().map(|bytes| files::hash(&bytes))
    }

    /// A document this version serves: a Markdown file inside the root, and, for a client that takes them (`text`),
    /// a code or other text file there that is not in a secret store. HTML and MDX are not served.
    pub fn document(&self, path: &Path, text: bool) -> Result<PathBuf, Code> {
        let p = self.resolve(path)?;
        if p.is_dir() {
            return Err(Code::NotSupported);
        }
        served(&p, text)?;
        Ok(p)
    }

    /// An image beside a document: its canonical path inside the root, its type by extension, and
    /// its bytes, read through `open_beneath`. The app judges the bytes itself.
    pub fn image(&self, path: &Path) -> Result<(PathBuf, &'static str, Vec<u8>), Code> {
        let p = self.resolve(path)?;
        let kind = image_type(&p).ok_or(Code::NotSupported)?;
        let bytes = self.bytes(&p)?;
        Ok((p, kind, bytes))
    }

    /// A document named by the canonical path `open` returned. A path that now resolves elsewhere,
    /// such as a file replaced by a link, is refused rather than followed.
    pub fn opened(&self, path: &Path, text: bool) -> Result<PathBuf, Code> {
        let p = self.document(path, text)?;
        if p != path {
            return Err(Code::Denied);
        }
        Ok(p)
    }

    /// A Markdown document named by the canonical path `open` returned that is also the very file `read` opens beneath
    /// the root held since startup: not one in a folder that has since taken the root's name. For a path given to
    /// another program, which opens it by name. Never a code or text file: no request is passed on about one.
    pub fn opened_here(&self, path: &Path) -> Result<PathBuf, Code> {
        use std::os::unix::fs::MetadataExt;
        let p = self.opened(path, false)?;
        let held = self
            .open_beneath(&p, false)
            .and_then(|file| file.metadata())
            .map_err(denied)?;
        let named = fs::metadata(&p).map_err(denied)?;
        if held.dev() != named.dev() || held.ino() != named.ino() {
            return Err(Code::Denied);
        }
        Ok(p)
    }

    /// Like `opened`, but the file may be absent, so a deleted document can be watched until it returns.
    pub fn watchable(&self, path: &Path, text: bool) -> Result<PathBuf, Code> {
        if !path.is_absolute() {
            return Err(Code::BadRequest);
        }
        served(path, text)?;
        let (Some(parent), Some(name)) = (path.parent(), path.file_name()) else {
            return Err(Code::BadRequest);
        };
        let parent = self.resolve(parent)?;
        let p = parent.join(name);
        if p != path {
            return Err(Code::Denied);
        }
        match fs::symlink_metadata(&p) {
            Ok(meta) if meta.file_type().is_symlink() => Err(Code::Denied),
            Ok(meta) if !meta.is_file() => Err(Code::NotSupported),
            _ => Ok(p),
        }
    }

    pub fn list(&self, dir: &Path) -> Result<Listing, Code> {
        let dir = self.resolve(dir)?;
        if !dir.is_dir() {
            return Err(Code::NotSupported);
        }
        let handle = self.open_beneath(&dir, true).map_err(denied)?;
        let mut entries = Vec::new();
        let mut truncated = false;
        let read = Folder::open(&handle).map_err(denied)?;
        for (seen, (name, kind)) in read.enumerate() {
            if seen == MAX_SCAN {
                truncated = true;
                break;
            }
            // JSON carries only Unicode names; others are left out.
            let Ok(name) = name.into_string() else {
                continue;
            };
            if name.starts_with('.') {
                continue;
            }
            let folder = if kind == Kind::Link {
                match fs::canonicalize(dir.join(&name)) {
                    Ok(target) if self.inside(&target) && target.is_dir() => true,
                    Ok(target)
                        if self.inside(&target) && target.is_file() && files::markdown(&target) =>
                    {
                        false
                    }
                    _ => continue,
                }
            } else if kind == Kind::Folder {
                true
            } else if kind == Kind::File && files::markdown(Path::new(&name)) {
                false
            } else {
                continue;
            };
            if entries.len() == MAX_LIST {
                truncated = true;
                break;
            }
            entries.push(Entry { name, folder });
        }
        entries.sort_by(|a, b| a.name.cmp(&b.name));
        Ok(Listing {
            dir,
            entries,
            truncated,
        })
    }
}

/// Whether a path is of a kind this host serves: Markdown always; a code or other text file only to a client that
/// takes them, and never from a secret store; HTML and MDX never.
fn served(path: &Path, text: bool) -> Result<(), Code> {
    if files::markdown(path) {
        return Ok(());
    }
    if !text || !files::plain_text(path) {
        return Err(Code::NotSupported);
    }
    if secret(path) {
        return Err(Code::Withheld);
    }
    Ok(())
}

/// Folders that hold keys and credentials: nothing but Markdown is served from one, at any depth.
const SECRET_FOLDERS: [&str; 7] = [
    ".sidelit-inbox",
    ".ssh",
    ".gnupg",
    ".aws",
    ".azure",
    ".kube",
    ".docker",
];
/// Folders that do, named by two parts in a row.
const SECRET_PAIRS: [(&str, &str); 2] = [(".config", "gh"), (".config", "gcloud")];
/// Files that hold them, by their whole name.
const SECRET_NAMES: [&str; 8] = [
    ".netrc",
    ".git-credentials",
    ".env",
    ".envrc",
    ".npmrc",
    ".pypirc",
    ".pgpass",
    ".credentials.json",
];
/// A `.env` written to be shared, which by convention holds no secret.
const ENV_EXAMPLES: [&str; 3] = [".env.example", ".env.sample", ".env.template"];
/// What a copy of a key file is often called: its name, with one of these after it.
const KEY_COPIES: [&str; 6] = ["", ".bak", ".old", ".orig", ".txt", "~"];
/// The private keys `ssh-keygen` names by type, whatever follows the type.
const SSH_KEYS: [&str; 4] = ["id_rsa", "id_dsa", "id_ecdsa", "id_ed25519"];

/// A path into one of the known stores of keys and credentials, judged by its names alone, in any case of ASCII
/// letters:
///
/// - a part `.ssh`, `.gnupg`, `.aws`, `.azure`, `.kube`, or `.docker`, or the parts `.config/gh` or `.config/gcloud`;
/// - `auth.json` directly in a folder `.codex`;
/// - a file named `.netrc`, `.git-credentials`, `.envrc`, `.npmrc`, `.pypirc`, `.pgpass`, or `.credentials.json`;
/// - `.env`, `*.env`, and `.env` followed by `.`, `-`, `_`, or `~` and anything, but not `.env.example`,
///   `.env.sample`, or `.env.template`;
/// - a shell or program history, `.*_history`;
/// - `*.pem` and `*.key`, also with `.bak`, `.old`, `.orig`, `.txt`, or `~` after them;
/// - an SSH private key, `id_*` with no extension or `id_rsa*`, `id_dsa*`, `id_ecdsa*`, `id_ed25519*`, but never
///   `*.pub`.
///
/// A second line, not the boundary: what the app may ask for is the app's rule (invariant 7), and a secret under
/// another name is not known here.
pub fn secret(path: &Path) -> bool {
    let parts: Vec<String> = path
        .components()
        .filter_map(|part| match part {
            std::path::Component::Normal(name) => Some(name.to_string_lossy().to_ascii_lowercase()),
            _ => None,
        })
        .collect();
    let Some((name, folders)) = parts.split_last() else {
        return false;
    };
    let name = name.as_str();
    if parts
        .iter()
        .any(|part| SECRET_FOLDERS.contains(&part.as_str()))
        || parts.windows(2).any(|pair| {
            SECRET_PAIRS
                .iter()
                .any(|(outer, inner)| pair[0] == *outer && pair[1] == *inner)
        })
        || (name == "auth.json" && folders.last().is_some_and(|folder| folder == ".codex"))
    {
        return true;
    }
    if ENV_EXAMPLES.contains(&name) {
        return false;
    }
    let env = name.ends_with(".env")
        || name
            .strip_prefix(".env")
            .is_some_and(|rest| rest.starts_with(['.', '-', '_', '~']));
    let history = name.starts_with('.') && name.ends_with("_history");
    let key_file = KEY_COPIES.iter().any(|tail| {
        name.strip_suffix(tail)
            .is_some_and(|stem| stem.ends_with(".pem") || stem.ends_with(".key"))
    });
    let ssh_key = name.starts_with("id_")
        && !name.ends_with(".pub")
        && (!name.contains('.') || SSH_KEYS.iter().any(|kind| name.starts_with(kind)));
    SECRET_NAMES.contains(&name) || env || history || key_file || ssh_key
}

/// The image types the app draws, by extension: the same list as the app's `image_type`.
pub fn image_type(path: &Path) -> Option<&'static str> {
    let ext = path.extension()?.to_str()?.to_ascii_lowercase();
    Some(match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        _ => return None,
    })
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Kind {
    Folder,
    File,
    Link,
    Other,
}

/// The names in the folder already opened, not whatever its path names by now, on Linux and macOS alike:
/// `fdopendir` on a duplicate of the handle, and a name's kind from its entry or `fstatat` on that same
/// descriptor, never from a path. A read error ends the listing.
struct Folder(*mut libc::DIR);

impl Folder {
    fn open(handle: &fs::File) -> io::Result<Folder> {
        let fd = unsafe { libc::fcntl(handle.as_raw_fd(), libc::F_DUPFD_CLOEXEC, 0) };
        if fd < 0 {
            return Err(io::Error::last_os_error());
        }
        let stream = unsafe { libc::fdopendir(fd) };
        if stream.is_null() {
            let error = io::Error::last_os_error();
            unsafe { libc::close(fd) };
            return Err(error);
        }
        // The duplicate shares the handle's offset; start from the first entry whatever it is.
        unsafe { libc::rewinddir(stream) };
        Ok(Folder(stream))
    }

    fn kind_of(&self, name: &CStr) -> Kind {
        let mut stat: libc::stat = unsafe { std::mem::zeroed() };
        let done = unsafe {
            libc::fstatat(
                libc::dirfd(self.0),
                name.as_ptr(),
                &mut stat,
                libc::AT_SYMLINK_NOFOLLOW,
            )
        };
        if done != 0 {
            return Kind::Other;
        }
        match stat.st_mode & libc::S_IFMT {
            libc::S_IFDIR => Kind::Folder,
            libc::S_IFREG => Kind::File,
            libc::S_IFLNK => Kind::Link,
            _ => Kind::Other,
        }
    }
}

impl Iterator for Folder {
    type Item = (OsString, Kind);

    fn next(&mut self) -> Option<Self::Item> {
        loop {
            let entry = unsafe { libc::readdir(self.0) };
            if entry.is_null() {
                return None;
            }
            let name = unsafe { CStr::from_ptr((*entry).d_name.as_ptr()) };
            if matches!(name.to_bytes(), b"." | b"..") {
                continue;
            }
            let kind = match unsafe { (*entry).d_type } {
                libc::DT_DIR => Kind::Folder,
                libc::DT_REG => Kind::File,
                libc::DT_LNK => Kind::Link,
                libc::DT_UNKNOWN => self.kind_of(name),
                _ => Kind::Other,
            };
            return Some((OsStr::from_bytes(name.to_bytes()).to_os_string(), kind));
        }
    }
}

impl Drop for Folder {
    fn drop(&mut self) {
        unsafe { libc::closedir(self.0) };
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::symlink;

    impl Root {
        /// As a client that does not take code and text files is served.
        fn document_md(&self, path: &Path) -> Result<PathBuf, Code> {
            self.document(path, false)
        }
    }

    #[test]
    fn a_code_or_text_file_is_served_only_to_a_client_that_takes_them() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = fs::canonicalize(tmp.path()).unwrap();
        fs::create_dir(dir.join("src")).unwrap();
        for name in [
            "src/server.rs",
            "Makefile",
            ".gitignore",
            "page.html",
            "page.HTM",
            "app.mdx",
        ] {
            fs::write(dir.join(name), "x").unwrap();
        }
        let root = Root::new(&dir).unwrap();
        for name in ["src/server.rs", "Makefile", ".gitignore"] {
            let path = dir.join(name);
            assert_eq!(root.document(&path, true), Ok(path.clone()), "{name}");
            assert_eq!(root.opened(&path, true), Ok(path.clone()), "{name}");
            assert_eq!(root.watchable(&path, true), Ok(path.clone()), "{name}");
            // Exactly as before for a client that did not ask.
            assert_eq!(
                root.document(&path, false),
                Err(Code::NotSupported),
                "{name}"
            );
            assert_eq!(root.opened(&path, false), Err(Code::NotSupported), "{name}");
            assert_eq!(
                root.watchable(&path, false),
                Err(Code::NotSupported),
                "{name}"
            );
            // And never for a request passed on to Pi.
            assert_eq!(root.opened_here(&path), Err(Code::NotSupported), "{name}");
        }
        // A page is not text: it is not served either way, present or absent.
        for name in ["page.html", "page.HTM", "app.mdx", "absent.html"] {
            let path = dir.join(name);
            for text in [false, true] {
                if name != "absent.html" {
                    assert_eq!(
                        root.document(&path, text),
                        Err(Code::NotSupported),
                        "{name}"
                    );
                }
                assert_eq!(
                    root.watchable(&path, text),
                    Err(Code::NotSupported),
                    "{name}"
                );
            }
        }
        // A text file that is gone can be watched until it returns; a link is never followed to one.
        assert_eq!(
            root.watchable(&dir.join("gone.rs"), true),
            Ok(dir.join("gone.rs"))
        );
        symlink(dir.join("src/server.rs"), dir.join("alias.rs")).unwrap();
        assert_eq!(
            root.document(&dir.join("alias.rs"), true),
            Ok(dir.join("src/server.rs"))
        );
        assert_eq!(root.opened(&dir.join("alias.rs"), true), Err(Code::Denied));
        // A link named as Markdown that leads to code is judged by where it leads.
        symlink(dir.join("src/server.rs"), dir.join("alias.md")).unwrap();
        assert_eq!(
            root.document(&dir.join("alias.md"), false),
            Err(Code::NotSupported)
        );
        // The listing still shows folders and Markdown only.
        fs::write(dir.join("notes.md"), "# N").unwrap();
        let names: Vec<String> = root
            .list(&dir)
            .unwrap()
            .entries
            .into_iter()
            .map(|e| e.name)
            .collect();
        assert_eq!(names, ["notes.md", "src"]);
        assert!(root.list(&dir.join("src")).unwrap().entries.is_empty());
    }

    #[test]
    fn a_listing_reads_the_root_it_holds_not_a_folder_put_in_its_place() {
        let home = tempfile::tempdir().unwrap();
        let dir = home.path().join("served");
        fs::create_dir(&dir).unwrap();
        fs::write(dir.join("kept.md"), "# K").unwrap();
        let root = Root::new(&dir).unwrap();
        fs::rename(&dir, home.path().join("moved")).unwrap();
        fs::create_dir(&dir).unwrap();
        fs::write(dir.join("other.md"), "# O").unwrap();
        let names: Vec<String> = root
            .list(&root.0.clone())
            .unwrap()
            .entries
            .into_iter()
            .map(|e| e.name)
            .collect();
        assert_eq!(names, ["kept.md"]);
    }

    #[test]
    fn secret_stores_are_withheld_by_name() {
        // Every rule of `secret`, each with what it withholds and the names beside it that are served.
        const WITHHELD: bool = true;
        const SERVED: bool = false;
        let table: &[(&str, bool)] = &[
            // Folders, at any depth, in any case of ASCII letters, and the folder itself.
            ("/home/me/.ssh/config", WITHHELD),
            ("/home/me/.ssh/known_hosts", WITHHELD),
            (
                "/home/me/.local/state/sidelit/.sidelit-inbox/index",
                WITHHELD,
            ),
            ("/home/me/.SSH/config", WITHHELD),
            ("/home/me/.ssh", WITHHELD),
            ("/home/me/.gnupg/gpg.conf", WITHHELD),
            ("/home/me/.aws/credentials", WITHHELD),
            ("/home/me/project/.aws/sub/deep/file.txt", WITHHELD),
            ("/home/me/.azure/accessTokens.json", WITHHELD),
            ("/home/me/.kube/config", WITHHELD),
            ("/home/me/.docker/config.json", WITHHELD),
            ("/home/me/project/ssh/config", SERVED),
            ("/home/me/project/aws/readme.txt", SERVED),
            ("/home/me/project/azure/deploy.yml", SERVED),
            ("/home/me/project/docker/compose.yml", SERVED),
            // Two parts in a row.
            ("/home/me/.config/gh/hosts.yml", WITHHELD),
            ("/home/me/.config/gh", WITHHELD),
            ("/home/me/.config/gcloud/credentials.db", WITHHELD),
            ("/home/me/.config/GCloud/legacy/deep.json", WITHHELD),
            ("/home/me/.config/ghostty/config", SERVED),
            ("/home/me/.config/app/gh/hosts.yml", SERVED),
            ("/home/me/config/gh/hosts.yml", SERVED),
            ("/home/me/gh/.config/hosts.yml", SERVED),
            // `auth.json` directly in `.codex`.
            ("/home/me/.codex/auth.json", WITHHELD),
            ("/home/me/.CODEX/Auth.json", WITHHELD),
            ("/home/me/.codex/config.toml", SERVED),
            ("/home/me/.codex/sessions/auth.json", SERVED),
            ("/home/me/project/auth.json", SERVED),
            // Whole names.
            ("/home/me/.netrc", WITHHELD),
            ("/home/me/.git-credentials", WITHHELD),
            ("/home/me/project/.envrc", WITHHELD),
            ("/home/me/.npmrc", WITHHELD),
            ("/home/me/.pypirc", WITHHELD),
            ("/home/me/.pgpass", WITHHELD),
            ("/home/me/.claude/.credentials.json", WITHHELD),
            ("/home/me/.Claude/.Credentials.JSON", WITHHELD),
            ("/home/me/project/netrc", SERVED),
            ("/home/me/project/npmrc", SERVED),
            ("/home/me/project/credentials.json", SERVED),
            ("/home/me/project/.gitignore", SERVED),
            ("/home/me/.claude/settings.json", SERVED),
            // `.env` and what is written beside it.
            ("/srv/app/.env", WITHHELD),
            ("/srv/app/.env.production", WITHHELD),
            ("/srv/app/.ENV.local", WITHHELD),
            ("/srv/app/.env-staging", WITHHELD),
            ("/srv/app/.env_old", WITHHELD),
            ("/srv/app/.env~", WITHHELD),
            ("/srv/app/prod.env", WITHHELD),
            ("/srv/app/Prod.ENV", WITHHELD),
            ("/srv/app/.env.example", SERVED),
            ("/srv/app/.env.sample", SERVED),
            ("/srv/app/.env.template", SERVED),
            ("/srv/app/.ENV.Example", SERVED),
            ("/srv/app/.env.example.local", WITHHELD),
            ("/srv/app/.env.examples", WITHHELD),
            ("/home/me/project/env", SERVED),
            ("/home/me/project/environment.yml", SERVED),
            ("/home/me/project/.environment", SERVED),
            ("/home/me/project/env.ts", SERVED),
            // Histories.
            ("/home/me/.bash_history", WITHHELD),
            ("/home/me/.zsh_history", WITHHELD),
            ("/home/me/.psql_history", WITHHELD),
            ("/home/me/.Python_History", WITHHELD),
            ("/home/me/project/git_history", SERVED),
            ("/home/me/project/.history", SERVED),
            ("/home/me/project/.bash_history.md", SERVED),
            // Key files and their copies.
            ("/srv/app/server.pem", WITHHELD),
            ("/srv/app/server.KEY", WITHHELD),
            ("/srv/app/tls/private.key", WITHHELD),
            ("/srv/app/server.pem.bak", WITHHELD),
            ("/srv/app/server.key.bak", WITHHELD),
            ("/srv/app/server.pem.old", WITHHELD),
            ("/srv/app/server.key.old", WITHHELD),
            ("/srv/app/server.pem.orig", WITHHELD),
            ("/srv/app/server.key.orig", WITHHELD),
            ("/srv/app/server.pem.txt", WITHHELD),
            ("/srv/app/server.key.txt", WITHHELD),
            ("/srv/app/server.pem~", WITHHELD),
            ("/srv/app/server.key~", WITHHELD),
            ("/srv/app/server.KEY.BAK", WITHHELD),
            ("/srv/app/server.pem.sha256", SERVED),
            ("/srv/app/server.crt", SERVED),
            ("/home/me/project/keys.txt", SERVED),
            ("/home/me/project/monkey", SERVED),
            ("/home/me/project/pem.rs", SERVED),
            // SSH private keys, never the public half.
            ("/home/me/keys/id_rsa", WITHHELD),
            ("/home/me/keys/id_dsa", WITHHELD),
            ("/home/me/keys/id_ed25519", WITHHELD),
            ("/home/me/keys/id_ed25519_sk", WITHHELD),
            ("/home/me/keys/id_github", WITHHELD),
            ("/home/me/keys/id_rsa.old", WITHHELD),
            ("/home/me/keys/id_ecdsa-work.bak", WITHHELD),
            ("/home/me/keys/id_rsa.pub", SERVED),
            ("/home/me/keys/id_ed25519.pub", SERVED),
            ("/home/me/project/src/id_token.ts", SERVED),
            ("/home/me/project/src/id_gen.go", SERVED),
            // Anything else.
            ("/home/me/project/src/server.rs", SERVED),
            ("/", SERVED),
        ];
        for (path, withheld) in table {
            assert_eq!(secret(Path::new(path)), *withheld, "{path}");
        }
        // Every name the rules are written from is in the table, so a new one cannot be added without a row.
        let rows = |needle: &str, withheld: bool| {
            table.iter().any(|(path, is)| {
                *is == withheld
                    && path
                        .to_ascii_lowercase()
                        .contains(&needle.to_ascii_lowercase())
            })
        };
        for folder in SECRET_FOLDERS {
            assert!(rows(&format!("/{folder}/"), WITHHELD), "{folder}");
        }
        for (outer, inner) in SECRET_PAIRS {
            assert!(
                rows(&format!("/{outer}/{inner}/"), WITHHELD),
                "{outer}/{inner}"
            );
        }
        for name in SECRET_NAMES {
            assert!(rows(&format!("/{name}"), WITHHELD), "{name}");
        }
        for name in ENV_EXAMPLES {
            assert!(rows(&format!("/{name}"), SERVED), "{name}");
        }
        for tail in KEY_COPIES {
            assert!(rows(&format!(".pem{tail}"), WITHHELD), "pem{tail}");
            assert!(rows(&format!(".key{tail}"), WITHHELD), "key{tail}");
        }
        for kind in SSH_KEYS {
            assert!(rows(&format!("/{kind}"), WITHHELD), "{kind}");
        }
    }

    #[test]
    fn a_secret_store_is_refused_for_text_and_markdown_is_as_before() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = fs::canonicalize(tmp.path()).unwrap();
        for folder in [".ssh", ".config/gh", ".codex", ".claude"] {
            fs::create_dir_all(dir.join(folder)).unwrap();
        }
        let withheld = [
            ".ssh/config",
            ".env",
            "id_rsa",
            "server.pem",
            ".config/gh/hosts.yml",
            ".codex/auth.json",
            ".claude/.credentials.json",
            "prod.env",
            ".env-staging",
            ".bash_history",
            "server.key.bak",
            ".npmrc",
        ];
        let served = [
            "ok.txt",
            ".env.example",
            ".codex/config.toml",
            ".claude/settings.json",
        ];
        for name in withheld.iter().chain(&served).chain(&[".ssh/notes.md"]) {
            fs::write(dir.join(name), "x").unwrap();
        }
        let root = Root::new(&dir).unwrap();
        for name in withheld {
            let path = dir.join(name);
            assert_eq!(root.document(&path, true), Err(Code::Withheld), "{name}");
            assert_eq!(root.opened(&path, true), Err(Code::Withheld), "{name}");
            assert_eq!(root.watchable(&path, true), Err(Code::Withheld), "{name}");
            // A client that did not ask hears what it always heard.
            assert_eq!(
                root.document(&path, false),
                Err(Code::NotSupported),
                "{name}"
            );
        }
        // Absent, it is still withheld: the name is enough.
        assert_eq!(
            root.watchable(&dir.join(".env.local"), true),
            Err(Code::Withheld)
        );
        // A link under a plain name does not lead into one.
        symlink(dir.join(".ssh/config"), dir.join("plain.txt")).unwrap();
        assert_eq!(
            root.document(&dir.join("plain.txt"), true),
            Err(Code::Withheld)
        );
        // Markdown there was served before and still is, to either client.
        let notes = dir.join(".ssh/notes.md");
        assert_eq!(root.document(&notes, false), Ok(notes.clone()));
        assert_eq!(root.document(&notes, true), Ok(notes));
        for name in served {
            let path = dir.join(name);
            assert_eq!(root.document(&path, true), Ok(path.clone()), "{name}");
            assert_eq!(root.watchable(&path, true), Ok(path), "{name}");
        }
    }

    #[test]
    fn paths_resolve_only_inside_the_root() {
        let outer = tempfile::tempdir().unwrap();
        let root_dir = outer.path().join("root");
        fs::create_dir_all(root_dir.join("sub")).unwrap();
        fs::write(root_dir.join("a.md"), "a").unwrap();
        fs::write(outer.path().join("secret.md"), "s").unwrap();
        symlink(outer.path().join("secret.md"), root_dir.join("escape.md")).unwrap();
        symlink(root_dir.join("a.md"), root_dir.join("alias.md")).unwrap();
        let root = Root::new(&root_dir).unwrap();
        let canonical_a = fs::canonicalize(root_dir.join("a.md")).unwrap();

        assert_eq!(
            root.document_md(&root_dir.join("a.md")),
            Ok(canonical_a.clone())
        );
        assert_eq!(
            root.document_md(&root_dir.join("alias.md")),
            Ok(canonical_a)
        );
        assert_eq!(
            root.document_md(&root_dir.join("escape.md")),
            Err(Code::Denied)
        );
        assert_eq!(
            root.document_md(&root_dir.join("sub/../../secret.md")),
            Err(Code::Denied)
        );
        assert_eq!(
            root.document_md(&outer.path().join("absent.md")),
            Err(Code::Denied)
        );
        assert_eq!(
            root.document_md(&root_dir.join("absent.md")),
            Err(Code::NotFound)
        );
        assert_eq!(
            root.document_md(Path::new("relative.md")),
            Err(Code::BadRequest)
        );
        assert_eq!(
            root.document_md(&root_dir.join("sub")),
            Err(Code::NotSupported)
        );
        assert_eq!(
            root.opened(&root_dir.join("alias.md"), false),
            Err(Code::Denied),
            "read needs the canonical path"
        );
    }

    #[test]
    fn snapshots_name_their_refusal() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = fs::canonicalize(tmp.path()).unwrap();
        let root = Root::new(&dir).unwrap();
        let text = dir.join("a.md");
        fs::write(&text, "# Hi").unwrap();
        assert_eq!(root.snapshot(&text).unwrap().text, "# Hi");
        let binary = dir.join("b.md");
        fs::write(&binary, [0xff, 0xfe, 0x00]).unwrap();
        assert_eq!(root.snapshot(&binary), Err(Code::NotText));
        let large = dir.join("c.md");
        fs::File::create(&large)
            .unwrap()
            .set_len(MAX_BYTES + 1)
            .unwrap();
        assert_eq!(root.snapshot(&large), Err(Code::TooLarge));
        assert_eq!(root.snapshot(&dir.join("none.md")), Err(Code::NotFound));
        symlink(&text, dir.join("link.md")).unwrap();
        assert_eq!(root.snapshot(&dir.join("link.md")), Err(Code::Denied));
        fs::create_dir(dir.join("d.md")).unwrap();
        assert_eq!(root.snapshot(&dir.join("d.md")), Err(Code::NotSupported));
        assert_eq!(
            root.fingerprint(&binary),
            Some(files::hash(&[0xff, 0xfe, 0x00]))
        );
        assert_eq!(root.fingerprint(&dir.join("none.md")), None);
    }

    #[test]
    fn a_folder_swapped_for_a_link_after_the_check_is_not_followed() {
        let tmp = tempfile::tempdir().unwrap();
        let outer = fs::canonicalize(tmp.path()).unwrap();
        let root_dir = outer.join("root");
        fs::create_dir_all(root_dir.join("sub")).unwrap();
        fs::create_dir(outer.join("outside")).unwrap();
        fs::write(outer.join("outside/a.md"), "secret").unwrap();
        fs::write(root_dir.join("sub/a.md"), "mine").unwrap();
        let root = Root::new(&root_dir).unwrap();
        let checked = root.opened(&root_dir.join("sub/a.md"), false).unwrap();
        // Between the check and the read, the folder becomes a link to one outside.
        fs::rename(root_dir.join("sub"), root_dir.join("old")).unwrap();
        symlink(outer.join("outside"), root_dir.join("sub")).unwrap();
        assert_eq!(root.snapshot(&checked), Err(Code::Denied));
        assert_eq!(root.fingerprint(&checked), None);
        assert!(root.open_beneath(&root_dir.join("sub"), true).is_err());
        // An image read after its folder became a link is refused the same way.
        fs::write(outer.join("outside/chart.png"), "secret").unwrap();
        assert_eq!(
            root.bytes(&root_dir.join("sub/chart.png")),
            Err(Code::Denied)
        );
        assert_eq!(
            root.image(&root_dir.join("sub/chart.png")),
            Err(Code::Denied),
            "resolved outside the root"
        );
        assert!(root
            .open_beneath(&outer.join("outside/a.md"), false)
            .is_err());
    }

    #[test]
    fn a_link_to_nothing_outside_says_denied() {
        let tmp = tempfile::tempdir().unwrap();
        let outer = fs::canonicalize(tmp.path()).unwrap();
        let root_dir = outer.join("root");
        fs::create_dir(&root_dir).unwrap();
        symlink(outer.join("absent.md"), root_dir.join("dangling.md")).unwrap();
        symlink(outer.join("absent"), root_dir.join("gone")).unwrap();
        let root = Root::new(&root_dir).unwrap();
        assert_eq!(
            root.document_md(&root_dir.join("dangling.md")),
            Err(Code::Denied)
        );
        assert_eq!(
            root.document_md(&root_dir.join("gone/a.md")),
            Err(Code::Denied)
        );
        assert_eq!(
            root.document_md(&root_dir.join("no/a.md")),
            Err(Code::NotFound)
        );
    }
}
