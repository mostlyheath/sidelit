use crate::files::{self, Snapshot, MAX_BYTES};
use std::{
    fs, io,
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

    /// A document this version serves: a Markdown file inside the root.
    pub fn document(&self, path: &Path) -> Result<PathBuf, Code> {
        let p = self.resolve(path)?;
        if p.is_dir() || !files::markdown(&p) {
            return Err(Code::NotSupported);
        }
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
    pub fn opened(&self, path: &Path) -> Result<PathBuf, Code> {
        let p = self.document(path)?;
        if p != path {
            return Err(Code::Denied);
        }
        Ok(p)
    }

    /// A document named by the canonical path `open` returned that is also the very file `read` opens beneath the
    /// root held since startup: not one in a folder that has since taken the root's name. For a path given to another
    /// program, which opens it by name.
    pub fn opened_here(&self, path: &Path) -> Result<PathBuf, Code> {
        use std::os::unix::fs::MetadataExt;
        let p = self.opened(path)?;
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
    pub fn watchable(&self, path: &Path) -> Result<PathBuf, Code> {
        if !path.is_absolute() {
            return Err(Code::BadRequest);
        }
        if !files::markdown(path) {
            return Err(Code::NotSupported);
        }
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
        let read = read_folder(&handle, &dir).map_err(denied)?;
        for (seen, entry) in read.enumerate() {
            if seen == MAX_SCAN {
                truncated = true;
                break;
            }
            let Ok(entry) = entry else { continue };
            // JSON carries only Unicode names; others are left out.
            let Ok(name) = entry.file_name().into_string() else {
                continue;
            };
            if name.starts_with('.') {
                continue;
            }
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            let folder = if kind.is_symlink() {
                match fs::canonicalize(dir.join(&name)) {
                    Ok(target) if self.inside(&target) && target.is_dir() => true,
                    Ok(target)
                        if self.inside(&target) && target.is_file() && files::markdown(&target) =>
                    {
                        false
                    }
                    _ => continue,
                }
            } else if kind.is_dir() {
                true
            } else if kind.is_file() && files::markdown(Path::new(&name)) {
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

// Lists the folder already opened, not whatever its path names by now.
#[cfg(target_os = "linux")]
fn read_folder(handle: &fs::File, _: &Path) -> io::Result<fs::ReadDir> {
    use std::os::unix::io::AsRawFd;
    fs::read_dir(format!("/proc/self/fd/{}", handle.as_raw_fd()))
}

// Elsewhere the path is listed after `open_beneath` has checked it; only names can race.
#[cfg(not(target_os = "linux"))]
fn read_folder(_: &fs::File, dir: &Path) -> io::Result<fs::ReadDir> {
    fs::read_dir(dir)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::symlink;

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
            root.document(&root_dir.join("a.md")),
            Ok(canonical_a.clone())
        );
        assert_eq!(root.document(&root_dir.join("alias.md")), Ok(canonical_a));
        assert_eq!(
            root.document(&root_dir.join("escape.md")),
            Err(Code::Denied)
        );
        assert_eq!(
            root.document(&root_dir.join("sub/../../secret.md")),
            Err(Code::Denied)
        );
        assert_eq!(
            root.document(&outer.path().join("absent.md")),
            Err(Code::Denied)
        );
        assert_eq!(
            root.document(&root_dir.join("absent.md")),
            Err(Code::NotFound)
        );
        assert_eq!(
            root.document(Path::new("relative.md")),
            Err(Code::BadRequest)
        );
        assert_eq!(
            root.document(&root_dir.join("sub")),
            Err(Code::NotSupported)
        );
        assert_eq!(
            root.opened(&root_dir.join("alias.md")),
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
        let checked = root.opened(&root_dir.join("sub/a.md")).unwrap();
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
            root.document(&root_dir.join("dangling.md")),
            Err(Code::Denied)
        );
        assert_eq!(
            root.document(&root_dir.join("gone/a.md")),
            Err(Code::Denied)
        );
        assert_eq!(
            root.document(&root_dir.join("no/a.md")),
            Err(Code::NotFound)
        );
    }
}
