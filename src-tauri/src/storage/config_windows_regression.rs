//! Issue #84: exercise the real kernel operations with the production lock and ancestor
//! pins held. These are Windows runtime tests, not assertions about a mocked syscall.
use super::*;
use std::os::windows::fs::OpenOptionsExt;
use windows::Win32::Storage::FileSystem::{
    DELETE, FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT, FILE_SHARE_DELETE,
    FILE_SHARE_READ, FILE_SHARE_WRITE,
};

struct Fixture(PathBuf);
impl Fixture {
    fn new() -> Self {
        let p = std::env::temp_dir().join(format!("orbit-save-regression-{}", Uuid::new_v4()));
        fs::create_dir(&p).unwrap();
        Self(p)
    }
    fn store(&self) -> Store {
        Store {
            root: self.0.join("conf"),
        }
    }
    fn config(&self) -> Config {
        Config::new(
            Mode::Custom,
            self.0.join("ORBIT Data"),
            Owned {
                directory_id: Uuid::new_v4().to_string(),
                volume_id: Uuid::new_v4().to_string(),
                file_id: "a".repeat(48),
            },
        )
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        // Only the unique test directory we created. No production cleanup routine.
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn assert_directory_remains_pinned(directory: &Path) {
    // Request DELETE access without mutating anything. Giving other handles full sharing
    // isolates this check to the production directory pin denying delete sharing.
    let err = OpenOptions::new()
        .access_mode(DELETE.0)
        .share_mode(FILE_SHARE_READ.0 | FILE_SHARE_WRITE.0 | FILE_SHARE_DELETE.0)
        .custom_flags(FILE_FLAG_BACKUP_SEMANTICS.0 | FILE_FLAG_OPEN_REPARSE_POINT.0)
        .open(directory)
        .expect_err("configuration directory must remain pinned");
    assert_eq!(err.raw_os_error(), Some(32)); // ERROR_SHARING_VIOLATION
}

#[test]
fn first_create_then_replace_active_and_existing_backup_under_the_same_guard() {
    let f = Fixture::new();
    let s = f.store();
    let g = s.lock(true).unwrap();
    assert_directory_remains_pinned(&s.root);
    // Create active, create backup + replace active, then replace BOTH already-existing files.
    let mut previous: Option<Vec<u8>> = None;
    for _ in 0..3 {
        let next = f.config();
        let expected = serde_json::to_vec_pretty(&next).unwrap();
        s.write(&g, previous.as_deref(), &next, parse).unwrap();
        assert_eq!(last_diagnostic(), None);
        assert_eq!(s.active().unwrap().as_deref(), Some(expected.as_slice()));
        assert_eq!(s.previous().unwrap(), previous);
        assert_directory_remains_pinned(&s.root);
        previous = Some(expected);
    }
    assert!(fs::read_dir(&s.root).unwrap().all(|e| !e
        .unwrap()
        .file_name()
        .to_string_lossy()
        .starts_with(".pending-")));
    drop(g);
    let reopened = f.store();
    let _g = reopened.lock(false).unwrap();
    assert_eq!(reopened.active().unwrap(), previous);
}

#[test]
fn active_open_without_delete_sharing_blocks_publish_not_backup_or_reads() {
    let f = Fixture::new();
    let s = f.store();
    let g = s.lock(true).unwrap();
    let first = f.config();
    s.write(&g, None, &first, parse).unwrap();
    let old = s.active().unwrap().unwrap();
    // A normal external reader holds the destination across the production publish.
    let reader = OpenOptions::new()
        .read(true)
        .share_mode(FILE_SHARE_READ.0 | FILE_SHARE_WRITE.0)
        .open(s.root.join(ACTIVE))
        .unwrap();
    let next = f.config();
    assert_eq!(
        s.write(&g, Some(&old), &next, parse),
        Err("CONFIG_SAVE_FAILED")
    );
    // Different local filesystem drivers may report access denied or sharing violation.
    assert!(
        matches!(last_diagnostic(), Some((Phase::Publish, Some(5 | 32)))),
        "unexpected diagnostic: {:?}",
        last_diagnostic()
    );
    assert_eq!(s.active().unwrap().as_deref(), Some(old.as_slice()));
    assert_eq!(s.previous().unwrap().as_deref(), Some(old.as_slice()));
    drop(reader);
    s.write(&g, Some(&old), &next, parse).unwrap();
    assert_eq!(
        parse(&s.active().unwrap().unwrap()).unwrap().revision,
        next.revision
    );
    assert_eq!(last_diagnostic(), None);
}

#[test]
fn new_destination_after_initial_check_is_preserved_byte_for_byte() {
    let f = Fixture::new();
    let s = f.store();
    let g = s.lock(true).unwrap();
    let inserted = b"unrelated opaque fixture";
    assert_eq!(
        s.write_checked(&g, None, &f.config(), parse, || {
            fs::write(s.root.join(ACTIVE), inserted).unwrap();
            Ok(())
        }),
        Err("CONFIG_CHANGED")
    );
    assert_eq!(last_diagnostic(), Some((Phase::DestinationCheck, None)));
    assert_eq!(s.active().unwrap().as_deref(), Some(inserted.as_slice()));
    assert_eq!(s.previous().unwrap(), None);
}

// Keep the retired Win32 call in tests only. Outcomes of this diagnostic control may
// differ by filesystem; the production publication under active pins MUST succeed.
fn legacy_absolute_probe(dir: &Path, spelling: &str, pinned: bool) {
    use std::{
        mem::{offset_of, size_of},
        os::windows::{ffi::OsStrExt, io::AsRawHandle},
    };
    use windows::Win32::{
        Foundation::{HANDLE, WIN32_ERROR},
        Storage::FileSystem::{FileRenameInfo, SetFileInformationByHandle, FILE_RENAME_INFO},
    };
    let id = Uuid::new_v4();
    let src = dir.join(format!("baseline-{id}.tmp"));
    let dst = dir.join(format!("baseline-{id}.done"));
    let mut file = OpenOptions::new()
        .access_mode(0xc0010000)
        .share_mode(0)
        .create_new(true)
        .open(&src)
        .unwrap();
    file.write_all(b"x").unwrap();
    file.sync_all().unwrap();
    let name: Vec<u16> = dst.as_os_str().encode_wide().collect();
    let size = (offset_of!(FILE_RENAME_INFO, FileName) + 2 * (name.len() + 1))
        .max(size_of::<FILE_RENAME_INFO>());
    let mut info = vec![0usize; size.div_ceil(size_of::<usize>())];
    let p = info.as_mut_ptr().cast::<FILE_RENAME_INFO>();
    // SAFETY: zero-filled, pointer-aligned buffer covers the fixed header and all UTF-16
    // units. RootDirectory=NULL, ReplaceIfExists=false reproduce exactly the old call.
    let result = unsafe {
        (*p).FileNameLength = (name.len() * 2) as u32;
        std::ptr::copy_nonoverlapping(
            name.as_ptr(),
            info.as_mut_ptr()
                .cast::<u8>()
                .add(offset_of!(FILE_RENAME_INFO, FileName))
                .cast::<u16>(),
            name.len(),
        );
        SetFileInformationByHandle(
            HANDLE(file.as_raw_handle()),
            FileRenameInfo,
            p.cast(),
            size as u32,
        )
    };
    drop(file);
    let (output, absent) = match result {
        Ok(()) => {
            eprintln!("legacy_publish spelling={spelling} pinned={pinned} success=true");
            (&dst, &src)
        }
        Err(e) => {
            let code = WIN32_ERROR::from_error(&e).map(|v| v.0);
            eprintln!("legacy_publish spelling={spelling} pinned={pinned} success=false os_error={code:?}");
            (&src, &dst)
        }
    };
    assert_eq!(fs::read(output).unwrap(), b"x");
    assert!(!absent.try_exists().unwrap());
}

#[test]
fn legacy_absolute_control_reports_pinned_and_unpinned_then_production_save_must_succeed() {
    let f = Fixture::new();
    let s = f.store();
    let g = s.lock(true).unwrap();
    let guid = g.dirs.last().unwrap().native.clone();
    let dirs = [(&s.root, "drive"), (&guid, "guid")];
    for (dir, label) in dirs {
        legacy_absolute_probe(dir, label, true);
    }
    drop(g); // Control only, no production lock/handle is released by Store::write.
    for (dir, label) in dirs {
        legacy_absolute_probe(dir, label, false);
    }
    let g = s.lock(true).unwrap();
    let first = f.config();
    s.write(&g, None, &first, parse).unwrap();
    assert_eq!(
        parse(&s.active().unwrap().unwrap()).unwrap().revision,
        first.revision
    );
}
