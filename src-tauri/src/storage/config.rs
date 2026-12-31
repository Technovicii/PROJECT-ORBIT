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
fn single_link(f: &File) -> Res<bool> {
    #[cfg(windows)]
    {
        use std::os::windows::io::AsRawHandle;
        use windows::Win32::{
            Foundation::HANDLE,
            Storage::FileSystem::{GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION},
        };
        let mut i = BY_HANDLE_FILE_INFORMATION::default();
        unsafe { GetFileInformationByHandle(HANDLE(f.as_raw_handle()), &mut i) }
            .map_err(|_| "CONFIG_UNAVAILABLE")?;
        Ok(i.nNumberOfLinks == 1)
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        Ok(f.metadata().map_err(|_| "CONFIG_UNAVAILABLE")?.nlink() == 1)
    }
    #[cfg(not(any(windows, unix)))]
    {
        let _ = f;
        Err("UNSUPPORTED_PLATFORM")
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
        if reparse(&m) || !m.is_file() || !single_link(&file)? {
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
        Self::read_at(&pins.last().ok_or("CONFIG_UNAVAILABLE")?.native, name)
    }
    fn read_at(root: &Path, name: &str) -> Res<Option<Vec<u8>>> {
        let path = root.join(name);
        let m = match fs::symlink_metadata(&path) {
            Ok(m) => m,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(_) => return Err("CONFIG_UNAVAILABLE"),
        };
        if !m.is_file() || reparse(&m) {
            return Err("CONFIG_UNAVAILABLE");
        }
        if m.len() > MAX {
            return Err("CONFIG_TOO_LARGE");
        }
        let mut opts = OpenOptions::new();
        opts.read(true);
        #[cfg(windows)]
        {
            use std::os::windows::fs::OpenOptionsExt;
            opts.share_mode(1).custom_flags(0x00200000);
        }
        let file = opts.open(&path).map_err(|_| "CONFIG_UNAVAILABLE")?;
        let m = file.metadata().map_err(|_| "CONFIG_UNAVAILABLE")?;
        if reparse(&m) || !m.is_file() || !single_link(&file)? {
            return Err("CONFIG_UNAVAILABLE");
        }
        let mut result = Vec::new();
        file.take(MAX + 1)
            .read_to_end(&mut result)
            .map_err(|_| "CONFIG_UNAVAILABLE")?;
        if result.len() as u64 > MAX {
            return Err("CONFIG_TOO_LARGE");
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
        let root = &guard.dirs.last().ok_or("CONFIG_UNAVAILABLE")?.native;
        let old = Self::read_at(root, ACTIVE)?;
        if old.as_deref() != expected {
            return Err("CONFIG_CHANGED");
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
                    let backup = Self::read_at(root, BACKUP)?;
                    if backup.as_deref().is_some_and(|b| validate(b).is_err()) {
                        return Err("BACKUP_CONFLICT");
                    }
                    if backup.as_deref() != Some(old) {
                        Self::install(root, BACKUP, old, backup.is_some())?;
                    }
                }
                Err("CONFIG_VERSION") => return Err("CONFIG_VERSION"),
                Err(_) => {
                    // Preserve the complete bounded damaged original under a unique name,
                    // without displacing the last known good backup.
                    Self::install(
                        root,
                        &format!("damaged-{}.json", Uuid::new_v4()),
                        old,
                        false,
                    )?;
                }
            }
        }
        before_publish()?;
        // Re-read pinned, no-follow active entry after backup I/O. Never replace a newer
        // valid revision, an unexpected file type, or a newly inserted incompatible file.
        if Self::read_at(root, ACTIVE)?.as_deref() != expected {
            return Err("CONFIG_CHANGED");
        }
        Self::install(root, ACTIVE, &bytes, expected.is_some())?;
        if Self::read_at(root, ACTIVE)
            .map_err(|_| "CONFIG_READBACK_FAILED")?
            .as_ref()
            != Some(&bytes)
        {
            return Err("CONFIG_READBACK_FAILED");
        }
        Ok(())
    }
    fn install(root: &Path, name: &str, bytes: &[u8], replace: bool) -> Res<()> {
        let dest = root.join(name);
        let tmp = root.join(format!(".pending-{}", Uuid::new_v4()));
        let mut opts = OpenOptions::new();
        opts.create_new(true).write(true).read(true);
        #[cfg(windows)]
        {
            use std::os::windows::fs::OpenOptionsExt;
            opts.access_mode(0xc0010000).share_mode(0);
        }
        let mut f = opts.open(&tmp).map_err(|_| "CONFIG_SAVE_FAILED")?;
        // A failed/crashed config write may leave one of these inert files in the private
        // configuration folder. Never enumerate or clean abandoned files by pathname.
        f.write_all(bytes)
            .and_then(|_| f.sync_all())
            .map_err(|_| "CONFIG_SAVE_FAILED")?;
        if !replace && dest.try_exists().map_err(|_| "CONFIG_SAVE_FAILED")? {
            return Err("CONFIG_CHANGED");
        }
        atomic_install(&f, &tmp, &dest, replace).map_err(|_| "CONFIG_SAVE_FAILED")
    }
}
#[cfg(windows)]
fn atomic_install(file: &File, _src: &Path, dst: &Path, replace: bool) -> io::Result<()> {
    use std::{
        mem::{offset_of, size_of},
        os::windows::{ffi::OsStrExt, io::AsRawHandle},
    };
    use windows::Win32::{
        Foundation::HANDLE,
        Storage::FileSystem::{FileRenameInfo, SetFileInformationByHandle, FILE_RENAME_INFO},
    };
    let name = dst.as_os_str().encode_wide().collect::<Vec<_>>();
    if name.contains(&0) || name.len() > 32766 {
        return Err(io::ErrorKind::InvalidData.into());
    }
    // Rename by our still-exclusive handle, not by reopening a replaceable temp name.
    // RootDirectory=NULL; dst was built from a pinned OS-resolved volume GUID directory.
    let offset = offset_of!(FILE_RENAME_INFO, FileName);
    let size = (offset + 2 * (name.len() + 1)).max(size_of::<FILE_RENAME_INFO>());
    let mut aligned = vec![0usize; size.div_ceil(size_of::<usize>())];
    let p = aligned.as_mut_ptr().cast::<FILE_RENAME_INFO>();
    unsafe {
        (*p).Anonymous.ReplaceIfExists = replace;
        (*p).FileNameLength = (name.len() * 2) as u32;
        std::ptr::copy_nonoverlapping(
            name.as_ptr(),
            aligned.as_mut_ptr().cast::<u8>().add(offset).cast::<u16>(),
            name.len(),
        );
        SetFileInformationByHandle(
            HANDLE(file.as_raw_handle()),
            FileRenameInfo,
            p.cast(),
            size as u32,
        )
    }
    .map_err(io::Error::other)
}
#[cfg(not(windows))]
fn atomic_install(_file: &File, src: &Path, dst: &Path, replace: bool) -> io::Result<()> {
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
