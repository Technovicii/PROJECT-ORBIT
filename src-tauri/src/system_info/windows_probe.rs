//! No shell, registry crawl, drive enumeration, identifier scan or filesystem writes.
use super::model::{
    disk::{self, Node, Probe},
    ReadError, Readings,
};
use std::{
    ffi::OsString,
    fs, io, mem,
    os::windows::{
        ffi::{OsStrExt, OsStringExt},
        fs::MetadataExt,
    },
    path::{Component, Path, Prefix},
};
use windows::{
    core::{s, w, HRESULT, PCWSTR},
    Wdk::System::SystemServices::RtlGetVersion,
    Win32::{
        Storage::FileSystem::{
            GetDriveTypeW, GetVolumeNameForVolumeMountPointW, GetVolumePathNameW,
            DISK_SPACE_INFORMATION, FILE_ATTRIBUTE_REPARSE_POINT,
        },
        System::{
            LibraryLoader::{GetModuleHandleW, GetProcAddress},
            SystemInformation::{
                GlobalMemoryStatusEx, IMAGE_FILE_MACHINE, IMAGE_FILE_MACHINE_AMD64,
                IMAGE_FILE_MACHINE_ARM64, IMAGE_FILE_MACHINE_ARMNT, IMAGE_FILE_MACHINE_I386,
                MEMORYSTATUSEX, OSVERSIONINFOW,
            },
            Threading::{GetCurrentProcess, IsWow64Process2},
        },
    },
};

fn os_version() -> Option<String> {
    // The windows-rs WDK namespace exposes the documented *user-mode* ntdll
    // call. No driver, MSIX package identity, manifest version lie or registry query.
    let mut v = OSVERSIONINFOW {
        dwOSVersionInfoSize: mem::size_of::<OSVERSIONINFOW>() as u32,
        ..Default::default()
    };
    unsafe {
        RtlGetVersion(&mut v).ok().ok()?;
    }
    if v.dwMajorVersion == 0 || v.dwBuildNumber == 0 {
        return None;
    }
    Some(format!(
        "Windows NT {}.{} (Build {})",
        v.dwMajorVersion, v.dwMinorVersion, v.dwBuildNumber
    ))
}
fn native_arch() -> Option<String> {
    let (mut process, mut native) = (IMAGE_FILE_MACHINE::default(), IMAGE_FILE_MACHINE::default());
    // Both are valid out-pointers; GetCurrentProcess() is a borrowed pseudo-handle.
    unsafe {
        IsWow64Process2(GetCurrentProcess(), &mut process, Some(&mut native)).ok()?;
    }
    Some(
        match native {
            IMAGE_FILE_MACHINE_AMD64 => "x86_64",
            IMAGE_FILE_MACHINE_I386 => "x86",
            IMAGE_FILE_MACHINE_ARM64 => "aarch64",
            IMAGE_FILE_MACHINE_ARMNT => "arm",
            _ => return None,
        }
        .to_owned(),
    )
}
fn memory() -> Option<u64> {
    let mut m = MEMORYSTATUSEX {
        dwLength: mem::size_of::<MEMORYSTATUSEX>() as u32,
        ..Default::default()
    };
    // OS-visible total physical RAM, not installed DIMM capacity or process usage.
    unsafe {
        GlobalMemoryStatusEx(&mut m).ok()?;
    }
    Some(m.ullTotalPhys)
}
fn wide(path: &Path) -> Result<Vec<u16>, ReadError> {
    let mut v: Vec<u16> = path.as_os_str().encode_wide().collect();
    if v.is_empty() || v.contains(&0) || v.len() > 32766 {
        return Err(ReadError::Unavailable);
    }
    v.push(0);
    Ok(v)
}
fn output(buf: &[u16]) -> Result<String, ReadError> {
    let n = buf
        .iter()
        .position(|v| *v == 0)
        .filter(|n| *n > 0)
        .ok_or(ReadError::Unavailable)?;
    OsString::from_wide(&buf[..n])
        .into_string()
        .map_err(|_| ReadError::Unavailable)
}
fn win_error(e: windows::core::Error) -> ReadError {
    if e.code() == HRESULT::from_win32(5) {
        ReadError::Denied
    } else {
        ReadError::Unavailable
    }
}
fn is_volume_guid_name(s: &str) -> bool {
    let Some(id) = s.get(7..43) else { return false };
    s.len() == 44
        && s.get(..7)
            .is_some_and(|v| v.eq_ignore_ascii_case("Volume{"))
        && s.ends_with('}')
        && id.bytes().enumerate().all(|(i, b)| {
            if [8, 13, 18, 23].contains(&i) {
                b == b'-'
            } else {
                b.is_ascii_hexdigit()
            }
        })
}

/// Don't expose a network server or device namespace as part of the displayed directory.
pub(super) fn local_namespace(path: &Path) -> bool {
    if !path.is_absolute() {
        return false;
    }
    match path.components().next() {
        Some(Component::Prefix(prefix)) => match prefix.kind() {
            Prefix::Disk(_) | Prefix::VerbatimDisk(_) => true,
            Prefix::Verbatim(name) => name.to_str().is_some_and(is_volume_guid_name),
            _ => false,
        },
        _ => false,
    }
}

struct WindowsDisk;
impl Probe for WindowsDisk {
    fn local_root(&self, root: &Path) -> Result<(), ReadError> {
        // Refuse UNC/device namespaces before doing I/O, and mapped network
        // drives before checking a component. A volume GUID from a local mount
        // point is also valid. Never follow arbitrary namespace strings.
        if !local_namespace(root) {
            return Err(ReadError::Unavailable);
        }
        let mut buf = wide(root)?;
        // Win32 requires a trailing separator, including volume-GUID roots.
        if buf.get(buf.len() - 2) != Some(&u16::from(b'\\')) {
            let nul = buf.len() - 1;
            buf.insert(nul, u16::from(b'\\'));
        }
        // DRIVE_REMOVABLE, DRIVE_FIXED, DRIVE_CDROM, DRIVE_RAMDISK. Unknown and
        // remote mappings cannot establish a local volume.
        if matches!(
            unsafe { GetDriveTypeW(PCWSTR(buf.as_ptr())) },
            2 | 3 | 5 | 6
        ) {
            Ok(())
        } else {
            Err(ReadError::Unavailable)
        }
    }
    fn node(&self, path: &Path) -> Result<Node, ReadError> {
        match fs::symlink_metadata(path) {
            Ok(m) if m.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT.0 != 0 => {
                fs::read_link(path)
                    .map(Node::Redirect)
                    .map_err(|_| ReadError::Unavailable)
            }
            Ok(m) if m.is_dir() => Ok(Node::Dir),
            Ok(_) => Err(ReadError::Unavailable),
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(Node::Missing),
            Err(e) if e.kind() == io::ErrorKind::PermissionDenied => Err(ReadError::Denied),
            Err(_) => Err(ReadError::Unavailable),
        }
    }
    fn mount(&self, dir: &Path) -> Result<(String, String), ReadError> {
        let input = wide(dir)?;
        let mut mount = vec![0u16; 32768];
        let mut guid = [0u16; 64];
        // Each output buffer is writable, bounded by the binding's slice length;
        // only the API-returned mount root is used to resolve its volume GUID.
        unsafe {
            GetVolumePathNameW(PCWSTR(input.as_ptr()), &mut mount).map_err(win_error)?;
        }
        let display = output(&mount)?;
        unsafe {
            GetVolumeNameForVolumeMountPointW(PCWSTR(mount.as_ptr()), &mut guid)
                .map_err(win_error)?;
        }
        Ok((display, output(&guid)?))
    }
    fn capacity(&self, guid: &str) -> Result<(u64, u64), ReadError> {
        let root = wide(Path::new(guid))?;
        let mut info = DISK_SPACE_INFORMATION::default();
        // Exists since Windows 10 build 17763. Optional lookup avoids preventing
        // startup on older systems. Fixed DLL is already loaded; no external code
        // is loaded, no paths or symbol names ever come from the frontend.
        unsafe {
            let module = GetModuleHandleW(w!("kernel32.dll")).map_err(win_error)?;
            let entry = GetProcAddress(module, s!("GetDiskSpaceInformationW"))
                .ok_or(ReadError::Unavailable)?;
            // Exact ABI from windows-rs 0.62.2 / fileapi.h.
            type GetInfo =
                unsafe extern "system" fn(PCWSTR, *mut DISK_SPACE_INFORMATION) -> HRESULT;
            let get_info: GetInfo = mem::transmute(entry);
            get_info(PCWSTR(root.as_ptr()), &mut info)
                .ok()
                .map_err(win_error)?;
        }
        let unit = u64::from(info.SectorsPerAllocationUnit) * u64::from(info.BytesPerSector);
        let bytes = |units: u64| units.checked_mul(unit).ok_or(ReadError::Unavailable);
        Ok((
            bytes(info.ActualTotalAllocationUnits)?,
            bytes(info.CallerAvailableAllocationUnits)?,
        ))
    }
}

pub(super) fn read(path: Option<&Path>) -> Readings {
    Readings {
        os: os_version(),
        native_arch: native_arch(),
        memory: memory(),
        volume: path
            .ok_or(ReadError::Unavailable)
            .and_then(|p| disk::query(&WindowsDisk, p)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn accept_only_local_filesystem_namespace_without_touching_disk() {
        for p in [
            r"X:\Test",
            r"\\?\X:\Test",
            r"\\?\Volume{12345678-1234-5678-9012-123456789abc}\Test",
        ] {
            assert!(local_namespace(Path::new(p)), "{p}");
        }
        for p in [
            r"X:relative",
            r"\\example.invalid\share\Test",
            r"\\?\UNC\example.invalid\share\Test",
            r"\\.\PIPE\synthetic",
            r"\\?\GLOBALROOT\Device\synthetic",
        ] {
            assert!(!local_namespace(Path::new(p)), "{p}");
        }
    }
}

// P4.2 has already pinned every ancestor, rejected reparse points and identified
// the volume by handle. Reuse the P4.1 mount + capacity calls on the short
// drive root only; don't enumerate volumes or guess a substitute disk.
pub(crate) fn storage_capacity(
    root: &Path,
    expected_id: &str,
) -> Result<Option<(String, u64, u64)>, &'static str> {
    let p = WindowsDisk;
    p.local_root(root).map_err(|_| "VOLUME_UNAVAILABLE")?;
    let (display, guid) = p.mount(root).map_err(|_| "VOLUME_UNAVAILABLE")?;
    let expected = format!(r"\\?\Volume{{{expected_id}}}\");
    if !guid.eq_ignore_ascii_case(&expected) {
        return Err("VOLUME_CHANGED");
    }
    let result = p
        .capacity(&guid)
        .ok()
        .filter(|(total, available)| *total > 0 && available <= total);
    let (_, again) = p.mount(root).map_err(|_| "VOLUME_UNAVAILABLE")?;
    if !guid.eq_ignore_ascii_case(&again) {
        return Err("VOLUME_CHANGED");
    }
    Ok(result.map(|(t, a)| (display, t, a)))
}
