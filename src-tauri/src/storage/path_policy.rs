//! The renderer never supplies a path. Picker/config paths are still untrusted.
//! The Windows backend pins every ancestor without write/delete sharing and
//! works below a volume-GUID handle path, not a mutable drive-letter alias.
use std::{
    ffi::OsString,
    fs::{self, File},
    io,
    path::{Component, Path, PathBuf},
};

pub(super) type Result<T> = std::result::Result<T, &'static str>;

pub(super) fn error(e: io::Error) -> &'static str {
    match e.raw_os_error() {
        #[cfg(windows)]
        Some(19) => "READ_ONLY",
        #[cfg(windows)]
        Some(15 | 21 | 55 | 1005 | 1167) => "VOLUME_UNAVAILABLE",
        #[cfg(windows)]
        Some(39 | 112) => "DISK_FULL",
        #[cfg(windows)]
        Some(32 | 33) => "BUSY",
        _ => match e.kind() {
            io::ErrorKind::PermissionDenied => "ACCESS_DENIED",
            io::ErrorKind::NotFound => "NOT_FOUND",
            io::ErrorKind::AlreadyExists => "TARGET_CHANGED",
            io::ErrorKind::StorageFull => "DISK_FULL",
            io::ErrorKind::ReadOnlyFilesystem => "READ_ONLY",
            _ => "IO_ERROR",
        },
    }
}

fn legal_part(s: &str) -> bool {
    let base = s
        .split('.')
        .next()
        .unwrap_or("")
        .trim_end()
        .to_ascii_uppercase();
    !s.is_empty()
        && s != "."
        && s != ".."
        && !s.ends_with([' ', '.'])
        && !s.chars().any(|c| c < ' ' || r#"<>:"/\|?*"#.contains(c))
        && !matches!(
            base.as_str(),
            "NUL" | "AUX" | "CON" | "PRN" | "CONIN$" | "CONOUT$" | "CLOCK$"
        )
        && !["COM", "LPT"].iter().any(|p| {
            base.strip_prefix(p).is_some_and(|v| {
                matches!(
                    v,
                    "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³"
                )
            })
        })
}

#[cfg(any(windows, test))]
fn dos_spelling(raw: &str) -> bool {
    let b = raw.as_bytes();
    if b.len() < 3
        || !b[0].is_ascii_alphabetic()
        || b[1] != b':'
        || b[2] != b'\\'
        || raw.contains('/')
    {
        return false;
    }
    if b.len() == 3 {
        return true;
    }
    let rest = raw[3..].strip_suffix('\\').unwrap_or(&raw[3..]);
    !rest.is_empty() && rest.split('\\').all(legal_part)
}
/// Adapt only the filesystem display name returned by the native folder picker.
/// The shell may spell a local path as extended DOS. Strip exactly that prefix
/// *before* constructing a Path, but only accept a spelling whose ordinary DOS
/// interpretation is identical (no dot components, devices, ADS, etc.). This
/// does not authorize a directory: volume type, each ancestor, long names and
/// file IDs are still checked by the normal preview/prepare path.
#[cfg(any(windows, test))]
pub(super) fn picker_dos_path(raw: &str) -> Result<&str> {
    let dos = raw.strip_prefix(r"\\?\").unwrap_or(raw);
    if dos.encode_utf16().count() > 32700 || !dos_spelling(dos) {
        return Err("UNSAFE_PATH");
    }
    Ok(dos)
}
#[cfg(all(test, windows))]
#[path = "picker_windows_tests.rs"]
mod picker_windows_tests;

#[cfg(test)]
#[test]
fn native_picker_adapts_only_equivalent_drive_paths() {
    let long = format!(r"d:\{}", [r"学期 资料🚀"; 40].join(r"\"));
    assert!(long.encode_utf16().count() > 260);
    for dos in [r"D:\", r"C:\资料 2026", long.as_str()] {
        let extended = format!(r"\\?\{dos}");
        assert_eq!(picker_dos_path(dos), Ok(dos));
        assert_eq!(picker_dos_path(&extended), Ok(dos));
        // Persisted configs and all non-picker callers still reject this syntax.
        assert!(!dos_spelling(&extended));
    }
    for bad in [
        r"\\server\share",
        r"\\?\UNC\server\share",
        r"\\?\Volume{12345678-1234-5678-9012-123456789abc}\files",
        r"\\?\GLOBALROOT\Device\HarddiskVolume1\data",
        r"\\.\C:\data",
        r"\??\C:\data",
        r"\\?\\\?\C:\data",
        r"\\?\C:relative",
        r"\\?\C:\dir\..\data",
        r"\\?\C:\.\data",
        r"\\?\C:\dir\\data",
        r"\\?\C:\dir.\data",
        r"\\?\C:\dir \data",
        r"\\?\C:\aux.txt",
        r"\\?\C:\data:stream",
        r"\\?\C:\dir/data",
        "C:\\has\0nul",
    ] {
        assert_eq!(picker_dos_path(bad), Err("UNSAFE_PATH"));
    }
    // The bound is UTF-16 units, not Unicode scalar count or UTF-8 bytes.
    let oversized = format!(r"C:\{}", "🚀".repeat(16349));
    assert_eq!(picker_dos_path(&oversized), Err("UNSAFE_PATH"));
}
#[cfg(test)]
#[test]
fn ordinary_drive_spelling_rejects_namespaces_aliases_and_streams() {
    for good in [r"D:\", r"C:\资料 2026", r"d:\Study files\ORBIT Data\"] {
        assert!(dos_spelling(good), "{good}")
    }
    for bad in [
        r"D:relative",
        r"\\server\share",
        r"\\?\C:\Windows",
        r"\\.\Device",
        r"D:\folder\.\nested",
        r"D:\folder\..\nested",
        r"d:\\",
        r"D:\data\\child",
        r"D:\aux.txt",
        r"D:\file:stream",
        r"D:/dir",
        r"D:\a.",
    ] {
        assert!(!dos_spelling(bad), "{bad}")
    }
}
/// Inspect raw text before Path::components can discard '.' / doubled separators.
pub(super) fn validate(path: &Path) -> Result<()> {
    let raw = path.to_str().ok_or("UNSAFE_PATH")?;
    if !path.is_absolute() || raw.encode_utf16().count() > 32700 {
        return Err("UNSAFE_PATH");
    }
    #[cfg(windows)]
    if !dos_spelling(raw) {
        return Err("UNSAFE_PATH");
    }
    #[cfg(not(windows))]
    {
        let rest = raw.trim_start_matches('/').trim_end_matches('/');
        if !rest.is_empty() && !rest.split('/').all(legal_part) {
            return Err("UNSAFE_PATH");
        }
    }
    Ok(())
}
pub(super) fn target(selected: &Path) -> Result<PathBuf> {
    validate(selected)?;
    Ok(if is_target(selected) {
        selected.to_owned()
    } else {
        selected.join("ORBIT Data")
    })
}
pub(super) fn is_target(p: &Path) -> bool {
    p.file_name()
        .and_then(|n| n.to_str())
        .is_some_and(|s| s.eq_ignore_ascii_case("ORBIT Data"))
}
fn known_project(path: &Path) -> Result<bool> {
    // Bounded names only. Never traverse a repository or read a manifest.
    for name in [
        ".git",
        ".hg",
        ".svn",
        "package.json",
        "Cargo.toml",
        "pyproject.toml",
        "go.mod",
    ] {
        match fs::symlink_metadata(path.join(name)) {
            Ok(_) => return Ok(true),
            Err(e) if e.kind() == io::ErrorKind::NotFound => (),
            Err(e) => return Err(error(e)),
        }
    }
    Ok(false)
}
fn forbidden_name(name: &str) -> bool {
    [
        "Windows",
        "Program Files",
        "Program Files (x86)",
        "ProgramData",
        "System Volume Information",
        "$Recycle.Bin",
    ]
    .iter()
    .any(|s| name.eq_ignore_ascii_case(s))
}

pub(super) struct Pin {
    pub(super) native: PathBuf,
    pub(super) id: String,
    pub(super) vol: String,
    // Keep alive through the operation, including native folder-open.
    _handle: File,
}
#[cfg(windows)]
mod native {
    use super::*;
    use std::{
        ffi::OsString,
        fs::OpenOptions,
        os::windows::{
            ffi::{OsStrExt, OsStringExt},
            fs::OpenOptionsExt,
            io::AsRawHandle,
        },
    };
    use windows::{
        core::PCWSTR,
        Win32::{
            Foundation::HANDLE,
            Storage::FileSystem::{
                FileIdInfo, GetDriveTypeW, GetFileInformationByHandle,
                GetFileInformationByHandleEx, GetFinalPathNameByHandleW,
                BY_HANDLE_FILE_INFORMATION, FILE_ADD_FILE, FILE_ATTRIBUTE_DIRECTORY,
                FILE_ATTRIBUTE_REPARSE_POINT, FILE_FLAG_BACKUP_SEMANTICS,
                FILE_FLAG_OPEN_REPARSE_POINT, FILE_ID_INFO, FILE_READ_ATTRIBUTES, FILE_SHARE_READ,
                FILE_TRAVERSE, VOLUME_NAME_GUID,
            },
        },
    };
    pub(super) fn local_root(path: &Path) -> Result<()> {
        let wide = path
            .as_os_str()
            .encode_wide()
            .chain(Some(0))
            .collect::<Vec<_>>();
        match unsafe { GetDriveTypeW(PCWSTR(wide.as_ptr())) } {
            2 | 3 | 6 => Ok(()), // removable, fixed, RAM disk
            4 => Err("REMOTE_VOLUME"),
            5 => Err("READ_ONLY"),
            _ => Err("VOLUME_UNAVAILABLE"),
        }
    }
    pub(super) fn pin_mode(path: &Path, writer: bool) -> Result<Pin> {
        // A traverse right participates in share checks (attributes alone may not).
        // Never follow even the final link; no file contents are read.
        let f = OpenOptions::new()
            .access_mode(
                FILE_READ_ATTRIBUTES.0 | FILE_TRAVERSE.0 | if writer { FILE_ADD_FILE.0 } else { 0 },
            )
            .share_mode(FILE_SHARE_READ.0)
            .custom_flags(FILE_FLAG_BACKUP_SEMANTICS.0 | FILE_FLAG_OPEN_REPARSE_POINT.0)
            .open(path)
            .map_err(error)?;
        describe(f)
    }
    fn describe(f: File) -> Result<Pin> {
        let h = HANDLE(f.as_raw_handle());
        let mut info = BY_HANDLE_FILE_INFORMATION::default();
        unsafe { GetFileInformationByHandle(h, &mut info) }.map_err(|_| "IDENTITY_UNAVAILABLE")?;
        if info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT.0 != 0 {
            return Err("UNSAFE_PATH");
        }
        if info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY.0 == 0 {
            return Err("STRUCTURE_CONFLICT");
        }
        let mut name = vec![0u16; 32768];
        let n = unsafe { GetFinalPathNameByHandleW(h, &mut name, VOLUME_NAME_GUID) } as usize;
        if n == 0 || n >= name.len() {
            return Err("IDENTITY_UNAVAILABLE");
        }
        let native = PathBuf::from(OsString::from_wide(&name[..n]));
        let s = native.to_str().ok_or("IDENTITY_UNAVAILABLE")?;
        // The OS, not a config file, supplied this canonical extended path.
        let suffix = s
            .strip_prefix(r"\\?\Volume{")
            .ok_or("IDENTITY_UNAVAILABLE")?;
        let (guid, rest) = suffix.split_once('}').ok_or("IDENTITY_UNAVAILABLE")?;
        if !rest.is_empty() && !rest.starts_with('\\') {
            return Err("IDENTITY_UNAVAILABLE");
        }
        if uuid::Uuid::try_parse(guid).is_err() || guid.len() != 36 {
            return Err("IDENTITY_UNAVAILABLE");
        }
        let vol = guid.to_ascii_lowercase();
        let native = if rest.is_empty() {
            PathBuf::from(format!("{s}\\"))
        } else {
            native
        };
        let mut fid = FILE_ID_INFO::default();
        unsafe {
            GetFileInformationByHandleEx(
                h,
                FileIdInfo,
                (&mut fid as *mut FILE_ID_INFO).cast(),
                std::mem::size_of::<FILE_ID_INFO>() as u32,
            )
        }
        .map_err(|_| "IDENTITY_UNAVAILABLE")?;
        if fid.FileId.Identifier.iter().all(|b| *b == 0) {
            return Err("IDENTITY_UNAVAILABLE");
        }
        let mut id = format!("{:016x}", fid.VolumeSerialNumber);
        for byte in fid.FileId.Identifier {
            use std::fmt::Write;
            write!(id, "{byte:02x}").expect("String writer");
        }
        Ok(Pin {
            native,
            id,
            vol,
            _handle: f,
        })
    }
    pub(super) fn create(parent: &Pin, name: &str) -> Result<Pin> {
        use std::{mem, os::windows::io::FromRawHandle};
        use windows::{
            core::PWSTR,
            Wdk::{
                Foundation::OBJECT_ATTRIBUTES,
                Storage::FileSystem::{
                    NtCreateFile, FILE_CREATE, FILE_DIRECTORY_FILE, FILE_OPEN_REPARSE_POINT,
                    FILE_SYNCHRONOUS_IO_NONALERT,
                },
            },
            Win32::{
                Foundation::{RtlNtStatusToDosError, OBJ_CASE_INSENSITIVE, UNICODE_STRING},
                Storage::FileSystem::{FILE_ATTRIBUTE_NORMAL, SYNCHRONIZE},
                System::IO::IO_STATUS_BLOCK,
            },
        };
        let mut name: Vec<u16> = name.encode_utf16().collect();
        let bytes = u16::try_from(name.len() * 2).map_err(|_| "UNSAFE_PATH")?;
        let unicode = UNICODE_STRING {
            Length: bytes,
            MaximumLength: bytes,
            Buffer: PWSTR(name.as_mut_ptr()),
        };
        let attr = OBJECT_ATTRIBUTES {
            Length: mem::size_of::<OBJECT_ATTRIBUTES>() as u32,
            RootDirectory: HANDLE(parent._handle.as_raw_handle()),
            ObjectName: &unicode,
            Attributes: OBJ_CASE_INSENSITIVE,
            ..Default::default()
        };
        let mut h = HANDLE::default();
        let mut io = IO_STATUS_BLOCK::default();
        // Kernel creates the single relative component and returns its handle
        // in one operation. No name-reopen gap, FILE_OPEN_IF, or overwrite.
        let st = unsafe {
            NtCreateFile(
                &mut h,
                FILE_READ_ATTRIBUTES | FILE_TRAVERSE | SYNCHRONIZE,
                &attr,
                &mut io,
                None,
                FILE_ATTRIBUTE_NORMAL,
                FILE_SHARE_READ,
                FILE_CREATE,
                FILE_DIRECTORY_FILE | FILE_OPEN_REPARSE_POINT | FILE_SYNCHRONOUS_IO_NONALERT,
                None,
                0,
            )
        };
        if st.is_err() {
            return Err(error(std::io::Error::from_raw_os_error(
                unsafe { RtlNtStatusToDosError(st) } as i32,
            )));
        }
        describe(unsafe { File::from_raw_handle(h.0) })
    }
}
#[cfg(not(windows))]
mod native {
    use super::*;
    // This backend exists for isolated test fixtures only. Non-Windows desktop
    // binaries cannot select, inspect, initialize or verify host directories.
    pub(super) fn local_root(_: &Path) -> Result<()> {
        if cfg!(all(test, unix)) {
            Ok(())
        } else {
            Err("UNSUPPORTED_PLATFORM")
        }
    }
    #[cfg(unix)]
    pub(super) fn pin_mode(path: &Path, _writer: bool) -> Result<Pin> {
        use std::os::unix::fs::MetadataExt;
        let meta = fs::symlink_metadata(path).map_err(error)?;
        if meta.is_symlink() {
            return Err("UNSAFE_PATH");
        }
        if !meta.is_dir() {
            return Err("STRUCTURE_CONFLICT");
        }
        let f = File::open(path).map_err(error)?;
        let m = f.metadata().map_err(error)?;
        if (meta.dev(), meta.ino()) != (m.dev(), m.ino()) {
            return Err("TARGET_CHANGED");
        }
        Ok(Pin {
            native: path.to_owned(),
            id: format!("{:016x}{:016x}", m.dev(), m.ino()),
            vol: "fixture-local".to_string(), // synthetic mount; /tmp may itself be a tmpfs
            _handle: f,
        })
    }
    pub(super) fn create(parent: &Pin, name: &str) -> Result<Pin> {
        let p = parent.native.join(name);
        fs::create_dir(&p).map_err(error)?;
        pin_mode(&p, false)
    }
    #[cfg(not(unix))]
    pub(super) fn pin_mode(_: &Path, _writer: bool) -> Result<Pin> {
        Err("UNSUPPORTED_PLATFORM")
    }
}

fn pin_read(path: &Path) -> Result<Pin> {
    native::pin_mode(path, false)
}
/// Config storage may start only from a verified local volume root.
pub(super) fn pin_root(path: &Path) -> Result<Pin> {
    validate(path)?;
    if path.parent().is_some() {
        return Err("UNSAFE_PATH");
    }
    native::local_root(path)?;
    let pin = pin_read(path)?;
    #[cfg(windows)]
    if pin
        .native
        .components()
        .any(|c| matches!(c, Component::Normal(_)))
    {
        // SUBST/alias rooting inside another tree could hide protected ancestors.
        return Err("UNSAFE_PATH");
    }
    Ok(pin)
}
fn same_location(left: &Path, right: &Path) -> bool {
    #[cfg(windows)]
    {
        left.as_os_str().to_string_lossy().to_lowercase()
            == right.as_os_str().to_string_lossy().to_lowercase()
    }
    #[cfg(not(windows))]
    {
        left == right
    }
}
/// Pins the path that actually exists; missing tail components are *not* created here.
pub(super) struct Chain {
    pub(super) dirs: Vec<Pin>,
    pub(super) missing: Vec<OsString>,
}
impl Chain {
    pub(super) fn last(&self) -> &Pin {
        self.dirs.last().expect("at least the checked root")
    }
    pub(super) fn key(&self) -> Vec<String> {
        self.dirs.iter().map(|x| x.id.clone()).collect()
    }
    pub(super) fn take_writer(&mut self) -> Result<()> {
        let last = self.dirs.pop().ok_or("TARGET_CHANGED")?;
        let (path, key, volume) = (last.native.clone(), last.id.clone(), last.vol.clone());
        drop(last);
        let pin = native::pin_mode(&path, true)?;
        if pin.id != key || pin.vol != volume {
            return Err("TARGET_CHANGED");
        }
        self.dirs.push(pin);
        Ok(())
    }
    pub(super) fn create_next(&mut self) -> Result<()> {
        let name = self.missing.first().ok_or("TARGET_CHANGED")?;
        let pin = create_child(self.last(), name.to_str().ok_or("UNSAFE_PATH")?)?;
        if pin.vol != self.last().vol {
            return Err("VOLUME_CHANGED");
        }
        if known_project(&pin.native)? {
            return Err("PROTECTED_PATH");
        }
        self.dirs.push(pin);
        self.missing.remove(0);
        Ok(())
    }
}
fn protected_locations() -> Vec<PathBuf> {
    // The installation location can be arbitrarily named. Identify actual directories,
    // not just path strings (including DOS short-name aliases). Do not inspect network locations.
    let mut locations = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(p) = exe.parent() {
            locations.push(p.to_owned());
        }
    }
    #[cfg(windows)]
    for k in [
        "SystemRoot",
        "ProgramFiles",
        "ProgramFiles(x86)",
        "ProgramW6432",
        "ProgramData",
    ] {
        if let Some(v) = std::env::var_os(k) {
            locations.push(PathBuf::from(v))
        }
    }
    locations
        .into_iter()
        .filter_map(|p| {
            #[cfg(windows)]
            let p = if let Some(s) = p.to_str().and_then(|s| s.strip_prefix(r"\\?\")) {
                PathBuf::from(s)
            } else {
                p
            };
            validate(&p).ok()?;
            Some(p)
        })
        .collect()
}
fn block_id(path: &Path) -> Option<String> {
    let root = path.ancestors().last()?;
    native::local_root(root).ok()?;
    pin_read(path).ok().map(|p| p.id)
}

#[cfg(all(test, unix))]
thread_local! {static FIXTURE_ROOT:std::cell::RefCell<Option<PathBuf>>=const{std::cell::RefCell::new(None)};}
#[cfg(all(test, unix))]
pub(super) fn set_fixture_root(path: &Path) {
    let temp = std::env::temp_dir();
    assert!(path.is_absolute() && path.starts_with(&temp) && path != temp);
    FIXTURE_ROOT.with(|r| *r.borrow_mut() = Some(path.to_owned()));
}
pub(super) fn chain(path: &Path, default_parent: &Path) -> Result<Chain> {
    validate(path)?;
    validate(default_parent)?;
    if !is_target(path) {
        return Err("UNSAFE_PATH");
    }
    let root = path.ancestors().last().ok_or("UNSAFE_PATH")?;
    #[cfg(all(test, unix))]
    let fixture = FIXTURE_ROOT.with(|r| r.borrow().clone());
    #[cfg(all(test, unix))]
    let root = fixture.as_deref().unwrap_or(root);
    let parts = path.strip_prefix(root).map_err(|_| "UNSAFE_PATH")?;
    #[cfg(all(test, unix))]
    let pin = if fixture.is_some() {
        pin_read(root)?
    } else {
        pin_root(root)?
    };
    #[cfg(not(all(test, unix)))]
    let pin = pin_root(root)?;
    let locations = protected_locations();
    if path
        .ancestors()
        .any(|p| locations.iter().any(|l| same_location(p, l)))
    {
        return Err("PROTECTED_PATH");
    }
    let mut blocked = locations
        .iter()
        .filter_map(|p| block_id(p))
        .collect::<Vec<_>>();
    if !same_location(path, &default_parent.join("ORBIT Data")) {
        if let Some(id) = block_id(default_parent) {
            blocked.push(id);
        }
    }
    if blocked.contains(&pin.id) {
        return Err("PROTECTED_PATH");
    }
    let default_target = default_parent.join("ORBIT Data");
    let allowed_default = same_location(path, &default_target);

    let mut chain = Chain {
        dirs: vec![pin],
        missing: vec![],
    };
    // Reject placing a custom workspace among this app's config/WebView files.
    if !allowed_default && path.ancestors().any(|p| same_location(p, default_parent)) {
        return Err("PROTECTED_PATH");
    }
    for c in parts.components() {
        let Component::Normal(name) = c else { continue };
        let name_str = name.to_str().ok_or("UNSAFE_PATH")?;
        let parent = chain.last();
        if chain.missing.is_empty() && known_project(&parent.native)? {
            return Err("PROTECTED_PATH");
        }

        if forbidden_name(name_str) {
            return Err("PROTECTED_PATH");
        }
        if chain.missing.is_empty() {
            match pin_read(&parent.native.join(name)) {
                Ok(pin) => {
                    if pin.vol != parent.vol {
                        return Err("VOLUME_CHANGED");
                    }
                    if blocked.contains(&pin.id) {
                        return Err("PROTECTED_PATH");
                    }
                    if pin
                        .native
                        .file_name()
                        .and_then(|v| v.to_str())
                        .is_some_and(forbidden_name)
                    {
                        return Err("PROTECTED_PATH");
                    }
                    #[cfg(windows)]
                    if !pin
                        .native
                        .file_name()
                        .and_then(|v| v.to_str())
                        .is_some_and(|actual| {
                            actual == name_str || actual.eq_ignore_ascii_case(name_str)
                        })
                    {
                        // DOS short-name aliases and normalization ambiguities are not authorization.
                        return Err("UNSAFE_PATH");
                    }
                    chain.dirs.push(pin);
                    continue;
                }
                Err("NOT_FOUND") => (),
                Err(e) => return Err(e),
            }
        }
        chain.missing.push(name.to_owned());
    }
    if chain.missing.is_empty() && known_project(&chain.last().native)? {
        return Err("PROTECTED_PATH");
    }
    if chain.missing.len() > if allowed_default { 2 } else { 1 } {
        return Err("NOT_FOUND");
    }
    Ok(chain)
}

pub(super) fn pin_child(parent: &Pin, name: &str) -> Result<Pin> {
    if !legal_part(name) {
        return Err("UNSAFE_PATH");
    }
    let p = pin_read(&parent.native.join(name))?;
    if p.vol != parent.vol {
        return Err("VOLUME_CHANGED");
    }
    #[cfg(windows)]
    if !p
        .native
        .file_name()
        .and_then(|v| v.to_str())
        .is_some_and(|actual| actual == name || actual.eq_ignore_ascii_case(name))
    {
        return Err("UNSAFE_PATH");
    }
    Ok(p)
}

pub(super) fn create_child(parent: &Pin, name: &str) -> Result<Pin> {
    if !legal_part(name) {
        return Err("UNSAFE_PATH");
    }
    let pin = native::create(parent, name)?;
    if pin.vol != parent.vol {
        return Err("VOLUME_CHANGED");
    }
    Ok(pin)
}
