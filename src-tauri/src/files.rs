use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    ffi::{CStr, CString, OsStr},
    fs, io,
    io::{Read, Write},
    os::unix::{
        ffi::OsStrExt,
        io::{AsRawFd, FromRawFd},
    },
    path::{Component, Path, PathBuf},
};

pub const MAX_BYTES: u64 = 16 * 1024 * 1024;
pub const PDF_LIMIT: u64 = 64 * 1024 * 1024;
pub const PDF_CHUNK: usize = 1024 * 1024;
pub const PDF_FILES: &str = "pdfFiles";

pub fn pdf(path: &Path) -> bool {
    path.extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("pdf"))
}

pub fn pdf_header(bytes: &[u8]) -> bool {
    bytes[..bytes.len().min(1024)]
        .windows(5)
        .any(|s| s == b"%PDF-")
}
pub type Result<T> = std::result::Result<T, String>;

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub text: String,
    pub hash: String,
}

// A folder passed through on the way to a name. Linux's `O_PATH` needs only search permission,
// as opening by path does; macOS has no `O_PATH`, and its `openat` takes a folder opened to read.
#[cfg(target_os = "linux")]
const PASS: libc::c_int = libc::O_PATH | libc::O_DIRECTORY;
#[cfg(not(target_os = "linux"))]
const PASS: libc::c_int = libc::O_RDONLY | libc::O_DIRECTORY;

fn c_name(name: &OsStr) -> io::Result<CString> {
    CString::new(name.as_bytes()).map_err(|_| io::ErrorKind::InvalidInput.into())
}

fn open_at(dir: &fs::File, name: &CStr, flags: libc::c_int) -> io::Result<fs::File> {
    let fd = unsafe {
        libc::openat(
            dir.as_raw_fd(),
            name.as_ptr(),
            flags | libc::O_NOFOLLOW | libc::O_CLOEXEC,
        )
    };
    if fd < 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(unsafe { fs::File::from_raw_fd(fd) })
}

/// Opens `relative` beneath the open folder `dir` one name at a time, refusing a link at every
/// step, so a folder swapped for a link after a path was checked cannot lead anywhere else.
/// `folder` asks for a folder, opened to read, at the end; otherwise the end may be anything and
/// is opened to read without blocking (a pipe is refused later, by `read_file`).
pub fn open_beneath(dir: &fs::File, relative: &Path, folder: bool) -> io::Result<fs::File> {
    let names: Vec<_> = relative.components().collect();
    let mut current: Option<fs::File> = None;
    for (i, name) in names.iter().enumerate() {
        let Component::Normal(name) = name else {
            return Err(io::ErrorKind::PermissionDenied.into());
        };
        let flags = if i + 1 < names.len() {
            PASS
        } else if folder {
            libc::O_RDONLY | libc::O_DIRECTORY
        } else {
            libc::O_RDONLY | libc::O_NONBLOCK
        };
        current = Some(open_at(
            current.as_ref().unwrap_or(dir),
            &c_name(name)?,
            flags,
        )?);
    }
    match current {
        Some(file) => Ok(file),
        None => dir.try_clone(),
    }
}

/// Opens a canonical path, as a grant names it, from `/` one name at a time, refusing a link at
/// every step: what is opened is what the path named when it was checked, or nothing. A path
/// that reached its file through a link before it was made canonical is refused here.
pub fn open_canonical(path: &Path, folder: bool) -> io::Result<fs::File> {
    let relative = path
        .strip_prefix("/")
        .map_err(|_| io::Error::from(io::ErrorKind::InvalidInput))?;
    open_beneath(&fs::File::open("/")?, relative, folder)
}

/// Reads a granted file by its canonical path through `open_canonical`. Every read after a grant
/// check goes through here; `read_bytes` is for the app's own files.
pub fn read_canonical(path: &Path, limit: u64) -> Result<Vec<u8>> {
    let file = open_canonical(path, false).map_err(|e| format!("{}: {e}", path.display()))?;
    read_file(&file, limit)
}

/// Opens one of the app's own files, refusing a link as the last name. Not for a path a
/// grant was checked against; use `read_canonical`.
pub fn open_private(path: &Path) -> Result<fs::File> {
    let mut options = fs::OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        // A path can become a pipe or symlink between authorization and open.
        options.custom_flags(libc::O_NONBLOCK | libc::O_NOFOLLOW);
    }
    options
        .open(path)
        .map_err(|e| format!("{}: {e}", path.display()))
}

pub fn read_bytes(path: &Path, limit: u64) -> Result<Vec<u8>> {
    read_file(&open_private(path)?, limit)
}

/// Allow one extra byte so a caller can detect growth beyond the limit.
pub fn bounded_reader(file: &fs::File, limit: u64) -> Result<io::Take<&fs::File>> {
    let meta = file.metadata().map_err(|e| e.to_string())?;
    if !meta.is_file() || meta.len() > limit {
        return Err(format!(
            "Not a regular file, or larger than {} MiB",
            limit / 1024 / 1024
        ));
    }
    Ok(file.take(limit + 1))
}

pub fn read_file(file: &fs::File, limit: u64) -> Result<Vec<u8>> {
    let mut bytes = Vec::new();
    bounded_reader(file, limit)?
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() as u64 > limit {
        return Err("File grew beyond the size limit while reading".into());
    }
    Ok(bytes)
}

pub fn hash(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

/// The version a saved file names in `field`, when it is later than `known`: a newer Sidelit wrote it, and this one
/// leaves it as it is. A file that names none is the first version.
pub fn newer_format(value: &serde_json::Value, field: &str, known: u64) -> Option<u64> {
    value
        .get(field)
        .and_then(serde_json::Value::as_u64)
        .filter(|version| *version > known)
}

/// How much of a saved file is read only to learn its version. Well past this version's own bounds, since a newer
/// version may keep more.
pub const MAX_VERSION_PROBE: u64 = 256 * 1024 * 1024;

/// The version of the saved file at `path`, when a newer Sidelit wrote it, even if it is past this version's bound
/// for reading it. Nothing when it is this version's, damaged, or gone.
pub fn newer_file(path: &Path, field: &str, known: u64) -> Option<u64> {
    let bytes = read_bytes(path, MAX_VERSION_PROBE).ok()?;
    newer_format(&serde_json::from_slice(&bytes).ok()?, field, known)
}

pub fn text_snapshot(text: &str) -> Snapshot {
    Snapshot {
        text: text.into(),
        hash: hash(text.as_bytes()),
    }
}

/// A granted document's snapshot, read by its canonical path.
pub fn snapshot(path: &Path) -> Result<Snapshot> {
    snapshot_of(read_canonical(path, MAX_BYTES)?)
}

pub fn snapshot_of(bytes: Vec<u8>) -> Result<Snapshot> {
    let hash = hash(&bytes);
    let text = String::from_utf8(bytes).map_err(|_| "Only UTF-8 documents are supported")?;
    Ok(Snapshot { text, hash })
}

pub fn markdown(path: &Path) -> bool {
    path.extension()
        .and_then(|s| s.to_str())
        .is_some_and(|s| s.eq_ignore_ascii_case("md") || s.eq_ignore_ascii_case("markdown"))
}

/// A code or other text file: any name that is not Markdown, HTML, or MDX. Shown in Source, read only.
pub fn plain_text(path: &Path) -> bool {
    !supported_document(path)
}

pub fn supported_document(path: &Path) -> bool {
    markdown(path)
        || path
            .extension()
            .and_then(|s| s.to_str())
            .is_some_and(|s| matches!(s.to_ascii_lowercase().as_str(), "html" | "htm" | "mdx"))
}

pub fn canonical(path: &Path) -> Result<PathBuf> {
    fs::canonicalize(path).map_err(|e| format!("{}: {e}", path.display()))
}

// Resolve the parent even when a watched file has been deleted.
pub fn identity(path: &Path) -> Result<PathBuf> {
    // A relative path would resolve against the app's working folder, and a remote identity
    // (`remote://machine/path`) is relative, so neither reaches the disk.
    if !path.is_absolute() {
        return Err("Not an absolute path".into());
    }
    if path.exists() {
        return canonical(path);
    }
    let parent = canonical(path.parent().ok_or("Missing parent directory")?)?;
    Ok(parent.join(path.file_name().ok_or("Missing file name")?))
}

#[derive(Debug, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum SaveResult {
    Saved {
        snapshot: Snapshot,
    },
    Conflict {
        snapshot: Option<Snapshot>,
        error: Option<String>,
    },
}

pub fn save(path: &Path, expected: &str, text: &str) -> Result<SaveResult> {
    if text.len() as u64 > MAX_BYTES {
        return Err("Document exceeds 16 MiB".into());
    }
    // The check, the temporary file, and the replacement all happen in this one folder.
    let read = Place::of(path)
        .map_err(|e| format!("{}: {e}", path.display()))
        .and_then(|place| {
            let (bytes, permissions) = place.read(MAX_BYTES)?;
            Ok((place, snapshot_of(bytes)?, permissions))
        });
    let (place, disk, permissions) = match read {
        Ok(read) => read,
        Err(error) => {
            return Ok(SaveResult::Conflict {
                snapshot: None,
                error: Some(error),
            })
        }
    };
    if disk.hash != expected {
        return Ok(SaveResult::Conflict {
            snapshot: Some(disk),
            error: None,
        });
    }
    if disk.text == text {
        return Ok(SaveResult::Saved { snapshot: disk });
    }
    place
        .replace(text, Some(permissions), false)
        .map_err(|e| e.to_string())?;
    // Return the bytes we wrote, not a later external writer's version.
    Ok(SaveResult::Saved {
        snapshot: text_snapshot(text),
    })
}

/// Writes a granted canonical path through a temporary file in its folder, then replaces it, or
/// with `create_only` takes the name only when nothing has it.
pub fn atomic_write(path: &Path, text: &str, create_only: bool) -> Result<()> {
    if text.len() as u64 > MAX_BYTES {
        return Err("Document exceeds 16 MiB".into());
    }
    let place = Place::of(path).map_err(|e| format!("{}: {e}", path.display()))?;
    let permissions = if create_only {
        None
    } else {
        let file = open_at(&place.dir, &place.name, libc::O_RDONLY | libc::O_NONBLOCK)
            .map_err(|e| e.to_string())?;
        Some(file.metadata().map_err(|e| e.to_string())?.permissions())
    };
    place
        .replace(text, permissions, create_only)
        .map_err(|e| e.to_string())
}

/// A file's folder, held open from its canonical path, and its name there.
pub struct Place {
    dir: fs::File,
    name: CString,
}

impl Place {
    pub fn in_folder(dir: fs::File, name: &CStr) -> Place {
        Place {
            dir,
            name: name.into(),
        }
    }

    pub fn of(path: &Path) -> io::Result<Place> {
        let (Some(parent), Some(name)) = (path.parent(), path.file_name()) else {
            return Err(io::ErrorKind::InvalidInput.into());
        };
        Ok(Place {
            dir: open_canonical(parent, true)?,
            name: c_name(name)?,
        })
    }

    /// The file's bytes, bounded, and its permissions, refusing a link or anything not regular.
    pub fn read(&self, limit: u64) -> Result<(Vec<u8>, fs::Permissions)> {
        let file = open_at(&self.dir, &self.name, libc::O_RDONLY | libc::O_NONBLOCK)
            .map_err(|e| e.to_string())?;
        let bytes = read_file(&file, limit)?;
        Ok((
            bytes,
            file.metadata().map_err(|e| e.to_string())?.permissions(),
        ))
    }

    /// Reads another file in this folder, named by the last name of `path`, bounded, refusing a
    /// link or anything not regular.
    pub fn read_named(&self, path: &Path, limit: u64) -> Result<Vec<u8>> {
        let name =
            c_name(path.file_name().ok_or("Missing file name")?).map_err(|e| e.to_string())?;
        let file = open_at(&self.dir, &name, libc::O_RDONLY | libc::O_NONBLOCK)
            .map_err(|e| format!("{}: {e}", path.display()))?;
        read_file(&file, limit)
    }

    /// Writes and syncs a new temporary file beside the name, renames it over the name (or onto
    /// it only when it is free), and syncs the folder. The temporary file goes if anything fails.
    pub fn replace(
        &self,
        text: &str,
        permissions: Option<fs::Permissions>,
        create_only: bool,
    ) -> io::Result<()> {
        let (temporary, file) = self.temporary()?;
        let written = self.fill(file, &temporary, text, permissions, create_only);
        if written.is_err() {
            unsafe { libc::unlinkat(self.dir.as_raw_fd(), temporary.as_ptr(), 0) };
        }
        written?;
        self.dir.sync_all()
    }

    fn fill(
        &self,
        mut file: fs::File,
        temporary: &CStr,
        text: &str,
        permissions: Option<fs::Permissions>,
        create_only: bool,
    ) -> io::Result<()> {
        if let Some(permissions) = permissions {
            file.set_permissions(permissions)?;
        }
        file.write_all(text.as_bytes())?;
        file.sync_all()?;
        drop(file);
        if create_only {
            rename_new(&self.dir, temporary, &self.name)
        } else {
            let fd = self.dir.as_raw_fd();
            check(unsafe { libc::renameat(fd, temporary.as_ptr(), fd, self.name.as_ptr()) })
        }
    }

    // A new file named as tempfile names one (`.tmp` and six letters or digits), private until
    // its permissions are set.
    fn temporary(&self) -> io::Result<(CString, fs::File)> {
        use std::hash::{BuildHasher, Hasher};
        for _ in 0..64 {
            let mut hasher = std::collections::hash_map::RandomState::new().build_hasher();
            hasher.write_u128(
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .unwrap_or_default()
                    .as_nanos(),
            );
            let mut seed = hasher.finish();
            let mut name = String::from(".tmp");
            for _ in 0..6 {
                const LETTERS: &[u8] =
                    b"abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
                name.push(LETTERS[(seed % LETTERS.len() as u64) as usize] as char);
                seed /= LETTERS.len() as u64;
            }
            let name = CString::new(name).expect("no NUL");
            let fd = unsafe {
                libc::openat(
                    self.dir.as_raw_fd(),
                    name.as_ptr(),
                    libc::O_WRONLY
                        | libc::O_CREAT
                        | libc::O_EXCL
                        | libc::O_NOFOLLOW
                        | libc::O_CLOEXEC,
                    0o600 as libc::c_uint,
                )
            };
            if fd >= 0 {
                return Ok((name, unsafe { fs::File::from_raw_fd(fd) }));
            }
            let error = io::Error::last_os_error();
            if error.kind() != io::ErrorKind::AlreadyExists {
                return Err(error);
            }
        }
        Err(io::ErrorKind::AlreadyExists.into())
    }
}

fn check(result: libc::c_int) -> io::Result<()> {
    if result == 0 {
        Ok(())
    } else {
        Err(io::Error::last_os_error())
    }
}

// Renames within one folder only when the new name is free, as tempfile's `persist_noclobber`
// does: atomically where the system and volume can, otherwise by a hard link and an unlink
// (also where a macOS volume refuses `RENAME_EXCL`, which tempfile did not try).
fn rename_new(dir: &fs::File, from: &CStr, to: &CStr) -> io::Result<()> {
    let fd = dir.as_raw_fd();
    #[cfg(target_os = "linux")]
    let renamed = check(unsafe {
        libc::syscall(
            libc::SYS_renameat2,
            fd,
            from.as_ptr(),
            fd,
            to.as_ptr(),
            libc::RENAME_NOREPLACE,
        ) as libc::c_int
    });
    #[cfg(target_os = "macos")]
    let renamed =
        check(unsafe { libc::renameatx_np(fd, from.as_ptr(), fd, to.as_ptr(), libc::RENAME_EXCL) });
    #[cfg(not(any(target_os = "linux", target_os = "macos")))]
    let renamed: io::Result<()> = Err(io::Error::from_raw_os_error(libc::ENOSYS));
    match renamed {
        Err(e)
            if matches!(
                e.raw_os_error(),
                Some(libc::ENOSYS | libc::EINVAL | libc::ENOTSUP)
            ) =>
        {
            check(unsafe { libc::linkat(fd, from.as_ptr(), fd, to.as_ptr(), 0) })?;
            unsafe { libc::unlinkat(fd, from.as_ptr(), 0) };
            Ok(())
        }
        other => other,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::{symlink, PermissionsExt};

    #[test]
    fn snapshot_digest_matches_standard_sha256_across_backends() {
        let text = "\u{feff}# Document\r\n\0\n🙂";
        let opened = snapshot_of(text.as_bytes().to_vec()).unwrap();
        assert_eq!(opened.text, text);
        assert_eq!(
            opened.hash,
            "a5483372bf463425863353fdc106305369fe77010fa6a170fc7511918c9d34ea"
        );
        assert_eq!(
            hash(&vec![b'a'; 1_000_000]),
            "cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0"
        );
    }

    // A temporary folder by its canonical path, as a grant names it (on macOS the temporary
    // folder is reached through the `/var` link).
    fn folder() -> (tempfile::TempDir, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let root = canonical(dir.path()).unwrap();
        (dir, root)
    }
    #[test]
    fn reads_are_bounded_and_reject_special_files() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("image.png");
        fs::write(&path, b"image").unwrap();
        assert_eq!(read_bytes(&path, 5).unwrap(), b"image");
        assert!(read_bytes(&path, 4).is_err());
        assert!(read_bytes(dir.path(), MAX_BYTES).is_err());
        #[cfg(unix)]
        {
            use std::{ffi::CString, os::unix::ffi::OsStrExt};
            fs::remove_file(&path).unwrap();
            let name = CString::new(path.as_os_str().as_bytes()).unwrap();
            assert_eq!(unsafe { libc::mkfifo(name.as_ptr(), 0o600) }, 0);
            assert!(read_bytes(&path, MAX_BYTES).is_err());
            fs::remove_file(&path).unwrap();
            std::os::unix::fs::symlink("missing", &path).unwrap();
            assert!(read_bytes(&path, MAX_BYTES).is_err());
        }
    }

    #[test]
    fn unchanged_bytes_and_optimistic_save() {
        let (_dir, root) = folder();
        let p = root.join("a.md");
        let original = "---\r\ntitle: Test\r\n---\r\n<custom>\r\n$$x$$\r\n";
        fs::write(&p, original).unwrap();
        let s = snapshot(&p).unwrap();
        let modified = fs::metadata(&p).unwrap().modified().unwrap();
        assert!(matches!(
            save(&p, &s.hash, original).unwrap(),
            SaveResult::Saved { .. }
        ));
        assert_eq!(fs::read(&p).unwrap(), original.as_bytes());
        assert_eq!(fs::metadata(&p).unwrap().modified().unwrap(), modified);
        fs::write(&p, "agent edit").unwrap();
        assert!(matches!(
            save(&p, &s.hash, "draft").unwrap(),
            SaveResult::Conflict { .. }
        ));
        assert_eq!(fs::read_to_string(&p).unwrap(), "agent edit");
    }
    #[test]
    fn directory_watch_observes_chunked_writes_rename_and_recreation() {
        use notify_debouncer_full::{new_debouncer, notify::RecursiveMode, DebounceEventResult};
        use std::{
            sync::mpsc,
            time::{Duration, Instant},
        };
        let (_dir, root) = folder();
        let path = root.join("watched.md");
        fs::write(&path, "original").unwrap();
        let (send, recv) = mpsc::channel();
        let mut watcher = new_debouncer(
            Duration::from_millis(100),
            None,
            move |events: DebounceEventResult| {
                if events.is_ok() {
                    let _ = send.send(());
                }
            },
        )
        .unwrap();
        watcher.watch(&root, RecursiveMode::NonRecursive).unwrap();
        let observed = |expected: Option<&str>| {
            let start = Instant::now();
            loop {
                recv.recv_timeout(Duration::from_secs(5))
                    .expect("directory event");
                if snapshot(&path).ok().as_ref().map(|s| s.text.as_str()) == expected {
                    break;
                }
                assert!(start.elapsed() < Duration::from_secs(5));
            }
        };
        let mut file = fs::File::create(&path).unwrap();
        file.write_all(b"chunk ").unwrap();
        std::thread::sleep(Duration::from_millis(20));
        file.write_all(b"complete").unwrap();
        drop(file);
        observed(Some("chunk complete"));
        atomic_write(&path, "replacement", false).unwrap();
        observed(Some("replacement"));
        fs::remove_file(&path).unwrap();
        observed(None);
        fs::write(&path, "recreated").unwrap();
        observed(Some("recreated"));
    }

    #[test]
    fn atomic_replace_delete_recreate_and_copy() {
        let (_dir, root) = folder();
        let p = root.join("a.md");
        fs::write(&p, "old").unwrap();
        let s = snapshot(&p).unwrap();
        save(&p, &s.hash, "new").unwrap();
        assert_eq!(snapshot(&p).unwrap().text, "new");
        assert!(atomic_write(&p, "do not clobber", true).is_err());
        fs::remove_file(&p).unwrap();
        assert!(matches!(
            save(&p, &s.hash, "draft").unwrap(),
            SaveResult::Conflict { snapshot: None, .. }
        ));
        atomic_write(&p, "recreated", true).unwrap();
        assert_eq!(snapshot(&p).unwrap().text, "recreated");
        assert_eq!(fs::read_dir(&root).unwrap().count(), 1);
    }

    // A folder inside the grant, `sub`, holding `a.md`, and one outside it holding a file of the
    // same name. `swap` renames `sub` away and puts a link to the outside folder in its place.
    struct Swap {
        _dir: tempfile::TempDir,
        root: PathBuf,
        outside: PathBuf,
    }

    impl Swap {
        fn new() -> Swap {
            let (_dir, base) = folder();
            let (root, outside) = (base.join("root"), base.join("outside"));
            fs::create_dir_all(root.join("sub")).unwrap();
            fs::create_dir(&outside).unwrap();
            fs::write(root.join("sub/a.md"), "mine").unwrap();
            fs::write(outside.join("a.md"), "secret").unwrap();
            Swap {
                _dir,
                root,
                outside,
            }
        }

        fn swap(&self) {
            fs::rename(self.root.join("sub"), self.root.join("old")).unwrap();
            symlink(&self.outside, self.root.join("sub")).unwrap();
        }
    }

    #[test]
    fn a_folder_swapped_for_a_link_after_the_check_is_not_read_through() {
        let s = Swap::new();
        let checked = canonical(&s.root.join("sub/a.md")).unwrap();
        assert_eq!(snapshot(&checked).unwrap().text, "mine");
        s.swap();
        // Opening by path would now read the outside file.
        assert_eq!(fs::read_to_string(&checked).unwrap(), "secret");
        assert!(snapshot(&checked).is_err());
        assert!(read_canonical(&checked, MAX_BYTES).is_err());
        assert!(open_canonical(&s.root.join("sub"), true).is_err());
        assert!(Place::of(&checked).is_err());
        // The link at the end is refused too, and so is a path not made canonical.
        symlink(s.root.join("old/a.md"), s.root.join("link.md")).unwrap();
        assert!(read_canonical(&s.root.join("link.md"), MAX_BYTES).is_err());
        assert!(read_canonical(Path::new("relative.md"), MAX_BYTES).is_err());
        assert!(read_canonical(&s.root.join("old/../old/a.md"), MAX_BYTES).is_err());
        assert_eq!(
            read_canonical(&s.root.join("old/a.md"), MAX_BYTES).unwrap(),
            b"mine"
        );
    }

    #[test]
    fn save_never_writes_through_a_folder_swapped_for_a_link() {
        let s = Swap::new();
        let checked = canonical(&s.root.join("sub/a.md")).unwrap();
        let before = snapshot(&checked).unwrap();
        s.swap();
        let result = save(&checked, &before.hash, "draft").unwrap();
        assert!(matches!(
            result,
            SaveResult::Conflict {
                snapshot: None,
                error: Some(_)
            }
        ));
        assert!(atomic_write(&checked, "draft", false).is_err());
        assert!(atomic_write(&s.root.join("sub/new.md"), "draft", true).is_err());
        assert_eq!(
            fs::read_to_string(s.outside.join("a.md")).unwrap(),
            "secret"
        );
        assert_eq!(fs::read_dir(&s.outside).unwrap().count(), 1);
        assert_eq!(fs::read_to_string(s.root.join("old/a.md")).unwrap(), "mine");
    }

    #[test]
    fn a_save_reads_and_replaces_in_the_folder_it_checked() {
        // Swapped after the folder is held, the write still goes to the folder that was checked.
        let s = Swap::new();
        let checked = canonical(&s.root.join("sub/a.md")).unwrap();
        fs::set_permissions(&checked, fs::Permissions::from_mode(0o640)).unwrap();
        let place = Place::of(&checked).unwrap();
        s.swap();
        let (bytes, permissions) = place.read(MAX_BYTES).unwrap();
        assert_eq!(bytes, b"mine");
        place.replace("draft", Some(permissions), false).unwrap();
        assert_eq!(
            fs::read_to_string(s.root.join("old/a.md")).unwrap(),
            "draft"
        );
        assert_eq!(
            fs::metadata(s.root.join("old/a.md"))
                .unwrap()
                .permissions()
                .mode()
                & 0o777,
            0o640
        );
        assert_eq!(
            fs::read_to_string(s.outside.join("a.md")).unwrap(),
            "secret"
        );
        assert_eq!(fs::read_dir(&s.outside).unwrap().count(), 1);
        assert_eq!(fs::read_dir(s.root.join("old")).unwrap().count(), 1);
        // Taking a name only when it is free never replaces, and leaves no temporary file.
        let new = Place::of(&s.root.join("old/new.md")).unwrap();
        new.replace("first", None, true).unwrap();
        assert!(new.replace("second", None, true).is_err());
        assert_eq!(
            fs::read_to_string(s.root.join("old/new.md")).unwrap(),
            "first"
        );
        assert_eq!(
            fs::metadata(s.root.join("old/new.md"))
                .unwrap()
                .permissions()
                .mode()
                & 0o777,
            0o600
        );
        assert_eq!(fs::read_dir(s.root.join("old")).unwrap().count(), 2);
    }
}
