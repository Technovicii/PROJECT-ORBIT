//! Narrow native picker and verified-folder opener. No shell command line or renderer path.
use std::path::{Path, PathBuf};

#[cfg(windows)]
mod platform {
    use super::*;
    use std::{
        ffi::OsString,
        os::windows::ffi::{OsStrExt, OsStringExt},
    };
    use windows::{
        core::{w, HRESULT, PCWSTR},
        Win32::{
            Foundation::HWND,
            System::Com::{
                CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize,
                CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED,
            },
            UI::Shell::{
                FileOpenDialog, IFileOpenDialog, SHParseDisplayName, ShellExecuteExW,
                FOS_DONTADDTORECENT, FOS_FORCEFILESYSTEM, FOS_NOCHANGEDIR, FOS_NODEREFERENCELINKS,
                FOS_PATHMUSTEXIST, FOS_PICKFOLDERS, SEE_MASK_FLAG_NO_UI, SEE_MASK_IDLIST,
                SEE_MASK_NOASYNC, SHELLEXECUTEINFOW, SIGDN_FILESYSPATH,
            },
        },
    };
    struct Sta;
    impl Sta {
        fn new() -> windows::core::Result<Self> {
            unsafe {
                CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok()?;
            }
            Ok(Self)
        }
    }
    impl Drop for Sta {
        fn drop(&mut self) {
            unsafe { CoUninitialize() }
        }
    }

    pub(super) fn pick(owner: usize) -> Result<Option<PathBuf>, &'static str> {
        // Use a dedicated apartment; do not change the UI thread or a reused pool thread's COM mode.
        std::thread::Builder::new()
            .name("orbit-folder-picker".into())
            .spawn(move || {
                let _sta = Sta::new().map_err(|_| "PICK_FAILED")?;
                unsafe {
                    let dialog: IFileOpenDialog =
                        CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER)
                            .map_err(|_| "PICK_FAILED")?;
                    let opts = dialog.GetOptions().map_err(|_| "PICK_FAILED")?;
                    dialog
                        .SetOptions(
                            opts | FOS_PICKFOLDERS
                                | FOS_FORCEFILESYSTEM
                                | FOS_PATHMUSTEXIST
                                | FOS_DONTADDTORECENT
                                | FOS_NOCHANGEDIR
                                | FOS_NODEREFERENCELINKS,
                        )
                        .map_err(|_| "PICK_FAILED")?;
                    dialog
                        .SetTitle(w!("选择 ORBIT Data 的父文件夹"))
                        .map_err(|_| "PICK_FAILED")?;
                    if let Err(e) = dialog.Show(Some(HWND(owner as _))) {
                        if e.code() == HRESULT::from_win32(1223) {
                            return Ok(None);
                        }
                        return Err("PICK_FAILED");
                    }
                    let item = dialog.GetResult().map_err(|_| "PICK_FAILED")?;
                    let p = item
                        .GetDisplayName(SIGDN_FILESYSPATH)
                        .map_err(|_| "PICK_FAILED")?;
                    let os = OsString::from_wide(p.as_wide());
                    CoTaskMemFree(Some(p.0.cast()));
                    let raw = os.to_str().ok_or("UNSAFE_PATH")?;
                    Ok(Some(PathBuf::from(
                        super::super::path_policy::picker_dos_path(raw)?,
                    )))
                }
            })
            .map_err(|_| "PICK_FAILED")?
            .join()
            .map_err(|_| "PICK_FAILED")?
    }
    pub(super) fn open(p: &Path) -> Result<(), &'static str> {
        let mut wide = p.as_os_str().encode_wide().collect::<Vec<_>>();
        if wide.is_empty() || wide.contains(&0) || wide.len() > 32766 {
            return Err("OPEN_FAILED");
        }
        wide.push(0);
        std::thread::Builder::new()
            .name("orbit-open-folder".into())
            .spawn(move || {
                let _sta = Sta::new().map_err(|_| "OPEN_FAILED")?;
                unsafe {
                    let mut item = std::ptr::null_mut();
                    use windows::Win32::{
                        System::SystemServices::{SFGAO_FILESYSTEM, SFGAO_FOLDER},
                        UI::WindowsAndMessaging::SW_SHOWNORMAL,
                    };
                    let required = SFGAO_FILESYSTEM.0 | SFGAO_FOLDER.0;
                    let mut attributes = 0;
                    SHParseDisplayName(
                        PCWSTR(wide.as_ptr()),
                        None,
                        &mut item,
                        required,
                        Some(&mut attributes),
                    )
                    .map_err(|_| "OPEN_FAILED")?;
                    if item.is_null() {
                        return Err("OPEN_FAILED");
                    }
                    // Fixed object action only: open this filesystem folder, not its parent
                    // (SHOpenFolderAndSelectItems with zero children would merely select it).
                    // No executable name, command line, parameters, fallback path or elevation.
                    if attributes & required != required {
                        CoTaskMemFree(Some(item.cast()));
                        return Err("OPEN_FAILED");
                    }
                    let mut open = SHELLEXECUTEINFOW {
                        cbSize: std::mem::size_of::<SHELLEXECUTEINFOW>() as u32,
                        fMask: SEE_MASK_IDLIST | SEE_MASK_NOASYNC | SEE_MASK_FLAG_NO_UI,
                        lpIDList: item.cast(),
                        lpVerb: w!("open"),
                        nShow: SW_SHOWNORMAL.0,
                        ..Default::default()
                    };
                    let result = ShellExecuteExW(&mut open);
                    CoTaskMemFree(Some(item.cast()));
                    result.map_err(|_| "OPEN_FAILED")
                }
            })
            .map_err(|_| "OPEN_FAILED")?
            .join()
            .map_err(|_| "OPEN_FAILED")?
    }
}
pub(super) fn pick(_owner: usize) -> Result<Option<PathBuf>, &'static str> {
    #[cfg(windows)]
    {
        platform::pick(_owner)
    }
    #[cfg(not(windows))]
    {
        Err("UNSUPPORTED_PLATFORM")
    }
}
pub(super) fn open(_p: &Path) -> Result<(), &'static str> {
    #[cfg(windows)]
    {
        platform::open(_p)
    }
    #[cfg(not(windows))]
    {
        Err("UNSUPPORTED_PLATFORM")
    }
}
