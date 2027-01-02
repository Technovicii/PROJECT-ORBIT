//! Fixed, bounded, versioned settings: no data-directory lookup is needed to recover them.
//! All mutating callers take the same kernel file lock, then compare the previewed revision.
use super::{directory::Owned, Mode};
use serde::{Deserialize, Serialize};
use std::{
    fs::{self, File, OpenOptions},
    io::{self, Read, Write},
    path::{Path, PathBuf},
};
use uuid::Uuid;

type Res<T> = Result<T, &'static str>;
const MAX: u64 = 512 * 1024;
const ACTIVE: &str = "location.json";
const BACKUP: &str = "previous.json";
const LOCK: &str = "location.lock";

// The native diagnostic never includes a path, filename, error string or payload.
// The public IPC continues to expose only its existing stable error codes.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum Phase {
    Create,
    Write,
    Flush,
    DestinationCheck,
    Publish,
    Readback,
}

#[cfg(test)]
thread_local! {
    static LAST_DIAGNOSTIC: std::cell::Cell<Option<(Phase, Option<i32>)>> = const { std::cell::Cell::new(None) };
    // Test-only, one-shot fault at the real operation boundary. Never fill a real disk or alter ACLs.
    static FAIL_NEXT: std::cell::Cell<Option<(Phase, i32)>> = const { std::cell::Cell::new(None) };
}

#[cfg(test)]
fn last_diagnostic() -> Option<(Phase, Option<i32>)> {
    LAST_DIAGNOSTIC.with(std::cell::Cell::get)
}

impl Phase {
    #[inline]
    fn run<T>(self, op: impl FnOnce() -> io::Result<T>) -> io::Result<T> {
        #[cfg(test)]
        if let Some(code) = FAIL_NEXT.with(|f| match f.get() {
            Some((phase, code)) if phase == self => {
                f.set(None);
                Some(code)
            }
            _ => None,
        }) {
            return Err(io::Error::from_raw_os_error(code));
        }
        op()
    }

    fn failure(self, os_code: Option<i32>, stable: &'static str) -> &'static str {
        #[cfg(test)]
        LAST_DIAGNOSTIC.with(|d| d.set(Some((self, os_code))));
        // Diagnostic output must not cause a panic if stderr was closed.
        let _ = writeln!(
            io::stderr().lock(),
            "storage_config phase={self:?} os_error={os_code:?}"
        );
        stable
    }
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Config {
    pub schema_version: u16,
    pub revision: String,
    pub mode: Mode,
    pub path: PathBuf,
    pub identity: Owned,
}
impl Config {
    pub fn new(mode: Mode, path: PathBuf, identity: Owned) -> Self {
        Self {
            schema_version: 1,
            revision: Uuid::new_v4().to_string(),
            mode,
            path,
            identity,
        }
    }
}
pub(super) fn parse(bytes: &[u8]) -> Res<Config> {
    let val: serde_json::Value = serde_json::from_slice(bytes).map_err(|_| "CONFIG_CORRUPT")?;
    match val.get("schemaVersion").and_then(|n| n.as_u64()) {
        Some(1) => {}
        Some(_) => return Err("CONFIG_VERSION"),
        None => return Err("CONFIG_CORRUPT"),
    }
    // Parse the original bytes to reject duplicate struct fields as well as unknown fields.
    let c: Config = serde_json::from_slice(bytes).map_err(|_| "CONFIG_CORRUPT")?;
    let safe_string =
        |s: &str, max: usize| !s.is_empty() && s.len() <= max && !s.chars().any(char::is_control);
    let uuid = |s: &str, v4: bool| {
        Uuid::try_parse(s).is_ok_and(|u| {
            !u.is_nil() && u.hyphenated().to_string() == s && (!v4 || u.get_version_num() == 4)
        })
    };
    let hex = |s: &str, len: usize| {
        s.len() == len
            && s.bytes()
                .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
    };
    #[cfg(windows)]
    let identity_ok = uuid(&c.identity.volume_id, false) && hex(&c.identity.file_id, 48);
    #[cfg(not(windows))]
    let identity_ok = c.identity.volume_id == "fixture-local" && hex(&c.identity.file_id, 32);
    if !c.path.is_absolute()
        || !c.path.to_str().is_some_and(|s| safe_string(s, 32767 * 4))
        || !c
            .path
            .file_name()
            .and_then(|s| s.to_str())
            .is_some_and(|s| s.eq_ignore_ascii_case("ORBIT Data"))
        || c.path
            .components()
            .any(|part| matches!(part, std::path::Component::ParentDir))
        || !uuid(&c.revision, true)
        || !uuid(&c.identity.directory_id, true)
        || !identity_ok
    {
        return Err("CONFIG_CORRUPT");
    }
    super::path_policy::validate(&c.path).map_err(|_| "CONFIG_CORRUPT")?;
    Ok(c)
}

fn reparse(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        meta.file_attributes() & 0x400 != 0
    }
    #[cfg(not(windows))]
    {
        meta.file_type().is_symlink()
    }
}
fn single_link(f: &File) -> io::Result<bool> {
    #[cfg(windows)]
    {
        use std::os::windows::io::AsRawHandle;
        use windows::Win32::{
            Foundation::HANDLE,
            Storage::FileSystem::{GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION},
        };
        let mut i = BY_HANDLE_FILE_INFORMATION::default();
        unsafe { GetFileInformationByHandle(HANDLE(f.as_raw_handle()), &mut i) }
            // This BOOL API's error is HRESULT_FROM_WIN32(GetLastError()).
            .map_err(|e| io::Error::from_raw_os_error(e.code().0 & 0xffff))?;
        Ok(i.nNumberOfLinks == 1)
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        Ok(f.metadata()?.nlink() == 1)
    }
    #[cfg(not(any(windows, unix)))]
    {
        let _ = f;
        Err(io::ErrorKind::Unsupported.into())
    }
}
#[derive(Clone)]
pub(super) struct Store {
    pub root: PathBuf,
}
pub(super) struct Guard {
    dirs: Vec<super::path_policy::Pin>,
    _file: File,
}
impl Store {
    fn dirs(&self, create: bool) -> Res<Option<Vec<super::path_policy::Pin>>> {
        use super::path_policy::{create_child, pin_child, pin_root, validate};
        validate(&self.root).map_err(|_| "CONFIG_UNAVAILABLE")?;
        let root = self.root.ancestors().last().ok_or("CONFIG_UNAVAILABLE")?;
        let mut pins = vec![pin_root(root).map_err(|_| "CONFIG_UNAVAILABLE")?];
        for c in self.root.components() {
            let std::path::Component::Normal(name) = c else {
                continue;
            };
            let name = name.to_str().ok_or("CONFIG_UNAVAILABLE")?;
            let parent = pins.last().ok_or("CONFIG_UNAVAILABLE")?;
            let child = match pin_child(parent, name) {
                Ok(pin) => pin,
                Err("NOT_FOUND") if !create => return Ok(None),
                Err("NOT_FOUND") => create_child(parent, name).map_err(|_| "CONFIG_UNAVAILABLE")?,
                Err(_) => return Err("CONFIG_UNAVAILABLE"),
            };
            pins.push(child)
        }
        Ok(Some(pins))
    }
    pub fn lock(&self, create: bool) -> Res<Guard> {
        let dirs = self.dirs(create)?.ok_or("NOT_CONFIGURED")?;
        let native = &dirs.last().ok_or("CONFIG_UNAVAILABLE")?.native;
        let mut opts = OpenOptions::new();
        opts.read(true).write(create).create(create);
        #[cfg(windows)]
        {
            use std::os::windows::fs::OpenOptionsExt;
            opts.share_mode(3).custom_flags(0x00200000);
        }
        if fs::symlink_metadata(native.join(LOCK)).is_ok_and(|m| reparse(&m) || !m.is_file()) {
            return Err("CONFIG_UNAVAILABLE");
        }
        let file = opts
            .open(native.join(LOCK))
            .map_err(|_| "CONFIG_UNAVAILABLE")?;
        let m = file.metadata().map_err(|_| "CONFIG_UNAVAILABLE")?;
        if reparse(&m) || !m.is_file() || !single_link(&file).map_err(|_| "CONFIG_UNAVAILABLE")? {
            return Err("CONFIG_UNAVAILABLE");
        }
        file.try_lock().map_err(|e| match e {
            std::fs::TryLockError::WouldBlock => "BUSY",
            _ => "CONFIG_UNAVAILABLE",
        })?;
        Ok(Guard { dirs, _file: file })
    }
    fn read(&self, name: &str) -> Res<Option<Vec<u8>>> {
        let Some(pins) = self.dirs(false)? else {
            return Ok(None);
        };
        Self::read_at(&pins.last().ok_or("CONFIG_UNAVAILABLE")?.native, name, None)
    }
    fn read_at(root: &Path, name: &str, phase: Option<Phase>) -> Res<Option<Vec<u8>>> {
        let fail = |stable, code| phase.map_or(stable, |p| p.failure(code, stable));
        let io_fail = |e: io::Error| fail("CONFIG_UNAVAILABLE", e.raw_os_error());
        let path = root.join(name);
        let metadata = || fs::symlink_metadata(&path);
        let m = match phase.map_or_else(metadata, |p| p.run(metadata)) {
            Ok(m) => m,
            Err(e) if e.kind() == io::ErrorKind::NotFound && phase != Some(Phase::Readback) => {
                return Ok(None);
            }
            Err(e) => return Err(io_fail(e)),
        };
        if !m.is_file() || reparse(&m) {
            return Err(fail("CONFIG_UNAVAILABLE", None));
        }
        if m.len() > MAX {
            return Err(fail("CONFIG_TOO_LARGE", None));
        }
        let mut opts = OpenOptions::new();
        opts.read(true);
        #[cfg(windows)]
        {
            use std::os::windows::fs::OpenOptionsExt;
            opts.share_mode(1).custom_flags(0x00200000);
        }
        let file = opts.open(&path).map_err(io_fail)?;
        let m = file.metadata().map_err(io_fail)?;
        if reparse(&m) || !m.is_file() || !single_link(&file).map_err(io_fail)? {
            return Err(fail("CONFIG_UNAVAILABLE", None));
        }
        let mut result = Vec::new();
        file.take(MAX + 1)
            .read_to_end(&mut result)
            .map_err(io_fail)?;
        if result.len() as u64 > MAX {
            return Err(fail("CONFIG_TOO_LARGE", None));
        }
        Ok(Some(result))
    }
    pub fn active(&self) -> Res<Option<Vec<u8>>> {
        self.read(ACTIVE)
    }
    pub fn previous(&self) -> Res<Option<Vec<u8>>> {
        self.read(BACKUP)
    }
    // Guards are scoped to a caller-held OS lock. Never unlink the active file first.
    pub fn write(
        &self,
        guard: &Guard,
        expected: Option<&[u8]>,
        config: &Config,
        validate: impl Fn(&[u8]) -> Res<Config>,
    ) -> Res<()> {
        self.write_checked(guard, expected, config, validate, || Ok(()))
    }
    fn write_checked(
        &self,
        guard: &Guard,
        expected: Option<&[u8]>,
        config: &Config,
        validate: impl Fn(&[u8]) -> Res<Config>,
        before_publish: impl FnOnce() -> Res<()>,
    ) -> Res<()> {
        #[cfg(test)]
        LAST_DIAGNOSTIC.with(|d| d.set(None));
        let root = &guard.dirs.last().ok_or("CONFIG_UNAVAILABLE")?.native;
        let old = Self::read_at(root, ACTIVE, Some(Phase::DestinationCheck))?;
        if old.as_deref() != expected {
            return Err(Phase::DestinationCheck.failure(None, "CONFIG_CHANGED"));
        }
        let bytes = serde_json::to_vec_pretty(config).map_err(|_| "CONFIG_SAVE_FAILED")?;
        if bytes.len() as u64 > MAX {
            return Err("CONFIG_TOO_LARGE");
        }
        validate(&bytes)?;
        if let Some(old) = old.as_deref() {
            match validate(old) {
                Ok(_) => {
                    // Only overwrite our own compatible backup. Preserve malformed/future files.
                    let backup = Self::read_at(root, BACKUP, Some(Phase::DestinationCheck))?;
                    if backup.as_deref().is_some_and(|b| validate(b).is_err()) {
                        return Err("BACKUP_CONFLICT");
                    }
                    if backup.as_deref() != Some(old) {
                        Self::install(root, BACKUP, old, backup.as_deref())?;
                    }
                }
                Err("CONFIG_VERSION") => return Err("CONFIG_VERSION"),
                Err(_) => {
                    // Preserve the complete bounded damaged original under a unique name,
                    // without displacing the last known good backup.
                    Self::install(root, &format!("damaged-{}.json", Uuid::new_v4()), old, None)?;
                }
            }
        }
        before_publish()?;
        Self::install(root, ACTIVE, &bytes, expected)?;
        if Self::read_at(root, ACTIVE, Some(Phase::Readback))
            .map_err(|_| "CONFIG_READBACK_FAILED")?
            .as_ref()
            != Some(&bytes)
        {
            // Publication has already occurred; never roll back or blindly retry on uncertainty.
            return Err(Phase::Readback.failure(None, "CONFIG_READBACK_FAILED"));
        }
        Ok(())
    }
    fn install(root: &Path, name: &str, bytes: &[u8], expected: Option<&[u8]>) -> Res<()> {
        let tmp = root.join(format!(".pending-{}", Uuid::new_v4()));
        let mut opts = OpenOptions::new();
        opts.create_new(true).write(true).read(true);
        #[cfg(windows)]
        {
            use std::os::windows::fs::OpenOptionsExt;
            opts.access_mode(0xc0010000).share_mode(0);
        }
        let fail =
            |phase: Phase, e: io::Error| phase.failure(e.raw_os_error(), "CONFIG_SAVE_FAILED");
        let mut f = Phase::Create
            .run(|| opts.open(&tmp))
            .map_err(|e| fail(Phase::Create, e))?;
        // Inert files may remain on failure or interruption. Never enumerate or clean them by name.
        Phase::Write
            .run(|| f.write_all(bytes))
            .map_err(|e| fail(Phase::Write, e))?;
        Phase::Flush
            .run(|| f.sync_all())
            .map_err(|e| fail(Phase::Flush, e))?;
        // Recheck the exact original bytes under the same lock and chain of pins, after flushing.
        // Includes backups and damaged copies; reject a newly inserted or incompatible entry.
        if Self::read_at(root, name, Some(Phase::DestinationCheck))?.as_deref() != expected {
            return Err(Phase::DestinationCheck.failure(None, "CONFIG_CHANGED"));
        }
        #[cfg(windows)]
        let publish = || rename_in_place(&f, name, expected.is_some());
        #[cfg(not(windows))]
        let publish = || atomic_install_fixture(&tmp, &root.join(name), expected.is_some());
        Phase::Publish
            .run(publish)
            .map_err(|e| fail(Phase::Publish, e))
    }
}
#[cfg(windows)]
fn rename_in_place(file: &File, leaf: &str, replace: bool) -> io::Result<()> {
    use std::{
        mem::{offset_of, size_of},
        os::windows::io::AsRawHandle,
    };
    use windows::{
        Wdk::Storage::FileSystem::{
            FileRenameInformation, NtSetInformationFile, FILE_RENAME_INFORMATION,
        },
        Win32::{
            Foundation::{RtlNtStatusToDosError, HANDLE},
            System::IO::IO_STATUS_BLOCK,
        },
    };
    // Only fixed internal names with simple ASCII spelling. Never accept a path, stream or alias.
    let damaged = leaf
        .strip_prefix("damaged-")
        .and_then(|s| s.strip_suffix(".json"))
        .is_some_and(|s| {
            Uuid::try_parse(s).is_ok_and(|id| id.get_version_num() == 4 && id.to_string() == s)
        });
    if leaf != ACTIVE && leaf != BACKUP && !damaged {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    let name: Vec<u16> = leaf.encode_utf16().collect();
    let name_bytes = name.len() * size_of::<u16>();
    let size = size_of::<FILE_RENAME_INFORMATION>() + name_bytes;
    let mut aligned = vec![0usize; size.div_ceil(size_of::<usize>())];
    let p = aligned.as_mut_ptr().cast::<FILE_RENAME_INFORMATION>();
    let mut iosb = IO_STATUS_BLOCK::default();
    // WDK FILE_RENAME_INFORMATION: NULL RootDirectory + a simple filename renames inside the
    // source file's current directory. The FILE_CREATE temp is still exclusively held for DELETE.
    // Do not pass an absolute or root-relative path: those request a destination lookup and can
    // conflict with our continuously held directory pin. No share relaxation or by-path fallback.
    // OpenOptions here is synchronous (no FILE_FLAG_OVERLAPPED); IOSB and buffer outlive the call.
    let status = unsafe {
        (*p).Anonymous.ReplaceIfExists = replace;
        (*p).FileNameLength = name_bytes as u32;
        std::ptr::copy_nonoverlapping(
            name.as_ptr(),
            aligned
                .as_mut_ptr()
                .cast::<u8>()
                .add(offset_of!(FILE_RENAME_INFORMATION, FileName))
                .cast::<u16>(),
            name.len(),
        );
        NtSetInformationFile(
            HANDLE(file.as_raw_handle()),
            &mut iosb,
            p.cast(),
            size as u32,
            FileRenameInformation,
        )
    };
    if status.is_err() {
        return Err(io::Error::from_raw_os_error(
            unsafe { RtlNtStatusToDosError(status) } as i32,
        ));
    }
    Ok(())
}
#[cfg(not(windows))]
fn atomic_install_fixture(src: &Path, dst: &Path, replace: bool) -> io::Result<()> {
    if replace {
        fs::rename(src, dst)
    } else {
        // Same-volume, no-clobber publication for tests on Unix.
        fs::hard_link(src, dst)?;
        let _ = fs::remove_file(src);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn failed_publish_and_changed_revision_preserve_original() {
        let tmp = std::env::temp_dir().join(format!("orbit-config-test-{}", Uuid::new_v4()));
        let store = Store {
            root: tmp.join("conf"),
        };
        let g = store.lock(true).unwrap();
        let c = Config::new(
            Mode::Custom,
            tmp.join("ORBIT Data"),
            Owned {
                directory_id: Uuid::new_v4().to_string(),
                volume_id: if cfg!(windows) {
                    Uuid::new_v4().to_string()
                } else {
                    "fixture-local".into()
                },
                file_id: "a".repeat(if cfg!(windows) { 48 } else { 32 }),
            },
        );
        store.write(&g, None, &c, parse).unwrap();
        let old = store.active().unwrap().unwrap();
        let mut next = c.clone();
        next.revision = Uuid::new_v4().to_string();
        assert_eq!(
            store.write_checked(&g, Some(&old), &next, parse, || Err("CONFIG_SAVE_FAILED")),
            Err("CONFIG_SAVE_FAILED")
        );
        assert_eq!(store.active().unwrap().unwrap(), old);
        assert_eq!(store.previous().unwrap().unwrap(), old);
        assert_eq!(store.write(&g, None, &next, parse), Err("CONFIG_CHANGED"));
        assert_eq!(store.active().unwrap().unwrap(), old);
        drop(g);
        fs::remove_dir_all(tmp).unwrap();
    }
}

#[cfg(test)]
#[path = "config_fault_tests.rs"]
mod fault_tests;

#[cfg(all(test, windows))]
#[path = "config_windows_regression.rs"]
mod windows_regression;
