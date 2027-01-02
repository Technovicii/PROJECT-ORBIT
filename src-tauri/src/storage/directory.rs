//! Only native-selected/default candidates; no renderer-supplied paths.
//! A zero-byte marker encodes schema + random ID + owning directory file ID
//! in its filename: exclusive creation publishes the entire marker at once.
use super::{
    path_policy::{self as policy, Chain, Pin, Result},
    Volume,
};
use serde::{Deserialize, Serialize};
use std::{
    fs::{self, OpenOptions},
    io::{Read, Seek, Write},
    path::{Path, PathBuf},
};
use uuid::Uuid;
const READY_PREFIX: &str = ".orbit-ready-";

pub(super) const CHILDREN: [&str; 7] = [
    "database", "library", "canvas", "backups", "cache", "logs", "temp",
];
const MARKER_PREFIX: &str = ".orbit-workspace-";
const MAX_ENTRIES: usize = 4096;
#[derive(Clone, Debug)]
pub(super) struct Plan {
    pub target: PathBuf,
    pub volume_id: String,
    pub volume: Option<Volume>,
    pub reusable: bool,
    keys: Vec<String>,
    missing: usize,
    marker: Option<String>,
    default: bool,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Owned {
    pub directory_id: String,
    pub volume_id: String,
    pub file_id: String,
}
fn volume(target: &Path, dir: &Pin) -> Result<Option<Volume>> {
    #[cfg(windows)]
    {
        let root = target.ancestors().last().ok_or("UNSAFE_PATH")?;
        Ok(crate::system_info::storage_capacity(root, &dir.vol)?.map(
            |(mount_point, total_bytes, available_bytes)| Volume {
                mount_point,
                total_bytes,
                available_bytes,
            },
        ))
    }
    #[cfg(not(windows))]
    {
        let _ = (target, dir);
        #[cfg(test)]
        {
            MOCK_VOLUME.with(|v| match v.get() {
                Ok(Some((total_bytes, available_bytes))) => Ok(Some(Volume {
                    mount_point: "测试卷".into(),
                    total_bytes,
                    available_bytes,
                })),
                Ok(None) => Ok(None),
                Err(e) => Err(e),
            })
        }
        #[cfg(not(test))]
        {
            Err("UNSUPPORTED_PLATFORM")
        }
    }
}
#[cfg(all(not(windows), test))]
type CapacityFixture = Result<Option<(u64, u64)>>;
#[cfg(all(not(windows), test))]
thread_local! {pub(super) static MOCK_VOLUME: std::cell::Cell<CapacityFixture>=const{std::cell::Cell::new(Ok(Some((4096,1024))))};}

fn is_regular_empty(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes()
            & windows::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT.0
            != 0
        {
            return false;
        }
    }
    meta.is_file() && !meta.file_type().is_symlink() && meta.len() == 0
}
fn decode_marker(name: &str, prefix: &str, root: &Pin) -> Result<String> {
    let payload = name.strip_prefix(prefix).ok_or("INVALID_MARKER")?;
    let payload = payload.strip_prefix("v1_").ok_or("UNSUPPORTED_MARKER")?;
    let (id, file_id) = payload.split_once('_').ok_or("INVALID_MARKER")?;
    if file_id != root.id
        || Uuid::try_parse(id)
            .ok()
            .is_none_or(|v| v.get_version_num() != 4 || v.hyphenated().to_string() != id)
    {
        return Err("INVALID_MARKER");
    }
    Ok(id.to_owned())
}
struct Layout {
    marker: Option<String>,
    ready: bool,
    foreign: bool,
    _markers: Vec<fs::File>,
    absent: Vec<&'static str>,
    _children: Vec<Pin>,
}
fn layout(root: &Pin) -> Result<Layout> {
    let mut marker = None;
    let mut ready_marker = None;
    let mut handles = Vec::new();
    let mut foreign = false;
    let mut entries = 0;
    // Bounded direct entry names only. Never recurse or read unrelated content.
    for item in fs::read_dir(&root.native).map_err(policy::error)? {
        let item = item.map_err(policy::error)?;
        entries += 1;
        if entries > MAX_ENTRIES {
            return Err("STRUCTURE_CONFLICT");
        }
        let name = item.file_name();
        let Some(text) = name.to_str() else {
            foreign = true;
            continue;
        };
        let prefix = [MARKER_PREFIX, READY_PREFIX].into_iter().find(|p| {
            text.get(..p.len())
                .is_some_and(|s| s.eq_ignore_ascii_case(p))
        });
        let Some(prefix) = prefix else {
            if !CHILDREN.contains(&text) {
                foreign = true
            }
            continue;
        };
        let id = decode_marker(text, prefix, root)?;
        let dest = if prefix == MARKER_PREFIX {
            &mut marker
        } else {
            &mut ready_marker
        };
        if dest.replace(id).is_some() {
            return Err("INVALID_MARKER");
        }
        if !is_regular_empty(&fs::symlink_metadata(item.path()).map_err(policy::error)?) {
            return Err("INVALID_MARKER");
        }
        let mut opts = OpenOptions::new();
        opts.read(true);
        #[cfg(windows)]
        {
            use std::os::windows::fs::OpenOptionsExt;
            use windows::Win32::Storage::FileSystem::{
                FILE_FLAG_OPEN_REPARSE_POINT, FILE_READ_ATTRIBUTES, FILE_READ_DATA, FILE_SHARE_READ,
            };
            opts.access_mode(FILE_READ_ATTRIBUTES.0 | FILE_READ_DATA.0)
                .share_mode(FILE_SHARE_READ.0)
                .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT.0);
        }
        let handle = opts.open(item.path()).map_err(policy::error)?;
        if !is_regular_empty(&handle.metadata().map_err(policy::error)?) {
            return Err("INVALID_MARKER");
        }
        handles.push(handle);
    }
    if ready_marker.is_some() && ready_marker != marker {
        return Err("INVALID_MARKER");
    }
    if (marker.is_none() && entries != 0) || (ready_marker.is_none() && foreign) {
        return Err("FOREIGN_DIRECTORY");
    }
    let mut children = Vec::new();
    let mut absent = Vec::new();
    for name in CHILDREN {
        match policy::pin_child(root, name) {
            Ok(pin) => children.push(pin),
            Err("NOT_FOUND") => absent.push(name),
            Err(e) => return Err(e),
        }
    }
    if marker.is_none() && absent.len() != CHILDREN.len() {
        return Err("TARGET_CHANGED");
    }
    Ok(Layout {
        marker,
        ready: ready_marker.is_some(),
        foreign,
        _markers: handles,
        absent,
        _children: children,
    })
}
fn plan(target: &Path, default: bool, default_parent: &Path) -> Result<Plan> {
    let chain = policy::chain(target, default_parent)?;
    let marker = if chain.missing.is_empty() {
        layout(chain.last())?.marker
    } else {
        None
    };
    Ok(Plan {
        target: target.to_owned(),
        volume_id: chain.last().vol.clone(),
        volume: volume(target, chain.last())?,
        reusable: marker.is_some(),
        keys: chain.key(),
        missing: chain.missing.len(),
        marker,
        default,
    })
}
pub(super) fn preview(
    selected_parent: &Path,
    mode_default: bool,
    default_parent: &Path,
) -> Result<Plan> {
    if mode_default && selected_parent != default_parent {
        return Err("UNSAFE_PATH");
    }
    let target = if mode_default {
        // The resolved app-local directory is always the *parent* of the
        // dedicated default target, regardless of its own basename.
        policy::validate(default_parent)?;
        default_parent.join("ORBIT Data")
    } else {
        policy::target(selected_parent)?
    };
    let p = plan(&target, mode_default, default_parent)?;
    // Native pickers only authorize an existing folder. Its disappearance is
    // not permission to recreate it, even under a trusted default location.
    if !mode_default && (p.missing > 1 || (selected_parent == target && p.missing != 0)) {
        return Err("TARGET_CHANGED");
    }
    Ok(p)
}

fn probe(root: &Pin) -> Result<()> {
    let id = Uuid::new_v4();
    let p = root.native.join(format!(".orbit-write-check-{id}"));
    let mut opts = OpenOptions::new();
    opts.create_new(true).read(true).write(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        use windows::Win32::Foundation::{GENERIC_READ, GENERIC_WRITE};
        use windows::Win32::Storage::FileSystem::{
            DELETE, FILE_FLAG_DELETE_ON_CLOSE, FILE_FLAG_OPEN_REPARSE_POINT,
        };
        opts.access_mode(GENERIC_READ.0 | GENERIC_WRITE.0 | DELETE.0)
            .share_mode(0)
            .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT.0 | FILE_FLAG_DELETE_ON_CLOSE.0);
    }
    let mut f = opts.open(&p).map_err(policy::error)?;
    let result = (|| {
        f.write_all(id.as_bytes()).map_err(policy::error)?;
        f.sync_all().map_err(policy::error)?;
        f.rewind().map_err(policy::error)?;
        let mut b = [0; 16];
        f.read_exact(&mut b).map_err(policy::error)?;
        if &b != id.as_bytes() {
            return Err("PROBE_FAILED");
        }
        Ok(())
    })();
    #[cfg(unix)] // only reachable with the synthetic unit-test backend
    {
        use std::os::unix::fs::MetadataExt;
        let a = f.metadata().map_err(|_| "PROBE_CLEANUP_FAILED")?;
        let b = fs::symlink_metadata(&p).map_err(|_| "PROBE_CLEANUP_FAILED")?;
        if a.ino() != b.ino() || a.dev() != b.dev() {
            return Err("PROBE_CLEANUP_FAILED");
        }
        fs::remove_file(&p).map_err(|_| "PROBE_CLEANUP_FAILED")?;
    }
    drop(f); // Windows: kernel deletion is attached to our own file handle.
    match fs::symlink_metadata(&p) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => result,
        _ => Err("PROBE_CLEANUP_FAILED"), // don't unlink a replacement by name.
    }
}
fn write_marker(root: &Pin, prefix: &str, id: &str) -> Result<()> {
    let f = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(root.native.join(format!("{prefix}v1_{id}_{}", root.id)))
        .map_err(policy::error)?;
    f.sync_all().map_err(policy::error)
}
fn check_space(v: &Option<Volume>) -> Result<()> {
    if v.as_ref().is_some_and(|v| v.available_bytes == 0) {
        Err("DISK_FULL")
    } else {
        Ok(())
    }
}
pub(super) fn prepare(plan: &Plan, default_parent: &Path) -> Result<Owned> {
    #[cfg(all(test, not(windows)))]
    let _writer = TEST_WRITER.lock().unwrap_or_else(|p| p.into_inner());
    let mut chain = policy::chain(&plan.target, default_parent)?;
    if chain.last().vol != plan.volume_id {
        return Err("VOLUME_CHANGED");
    }
    if chain.key() != plan.keys || chain.missing.len() != plan.missing {
        return Err("TARGET_CHANGED");
    }
    check_space(&volume(&plan.target, chain.last())?)?;
    if !plan.default && chain.missing.len() > 1 {
        return Err("TARGET_CHANGED");
    }
    while !chain.missing.is_empty() {
        chain.create_next()?;
    }
    chain.take_writer()?; // exclusive among compliant initializers, including other instances
    let root = chain.last();
    let before = layout(root)?;
    if plan.marker != before.marker {
        return Err("TARGET_CHANGED");
    }
    let id = if let Some(id) = before.marker.clone() {
        id
    } else {
        let id = Uuid::new_v4().to_string();
        write_marker(root, MARKER_PREFIX, &id)?;
        let claim = layout(root)?;
        if claim.marker.as_deref() != Some(&id) || claim.ready || claim.absent.len() != 7 {
            return Err("TARGET_CHANGED");
        }
        id
    };
    let owned = Owned {
        directory_id: id,
        volume_id: root.vol.clone(),
        file_id: root.id.clone(),
    };
    // A recognized marker is already durable here; interruptions can be retried
    // explicitly by previewing the same directory. Never repair from status.
    let mut created = Vec::new();
    for name in &before.absent {
        created.push(policy::create_child(root, name)?);
    }
    let structure = layout(root)?;
    if structure.marker.as_deref() != Some(&owned.directory_id) || !structure.absent.is_empty() {
        return Err("TARGET_CHANGED");
    }
    probe(root)?;
    if !structure.ready {
        // A second immutable empty file marks completion. Until then, foreign
        // entries make this an unclaimable partial initialization. Existing,
        // already-owned workspaces may keep unrelated user files untouched.
        let check = layout(root)?;
        if check.marker != structure.marker || check.ready || !check.absent.is_empty() {
            return Err("TARGET_CHANGED");
        }
        write_marker(root, READY_PREFIX, &owned.directory_id)?;
    }
    let final_state = layout(root)?;
    if final_state.marker.as_deref() != Some(&owned.directory_id)
        || !final_state.ready
        || (!structure.ready && final_state.foreign)
        || !final_state.absent.is_empty()
    {
        return Err("TARGET_CHANGED");
    }
    Ok(owned)
}
#[cfg(all(test, not(windows)))]
static TEST_WRITER: std::sync::Mutex<()> = std::sync::Mutex::new(());

pub(super) fn with_verified<T>(
    target: &Path,
    owned: &Owned,
    default_parent: &Path,
    write_probe: bool,
    callback: impl FnOnce(&Path, Option<Volume>) -> Result<T>,
) -> Result<T> {
    authenticated(target, owned, default_parent, |root| {
        let v = volume(target, root)?;
        if write_probe {
            check_space(&v)?;
            probe(root)?;
        }
        callback(&root.native, v)
    })
}

/// Startup consumes only a previously configured identity, never enumerates other
/// drives or samples free space and never repairs, initializes, or writes anything.
#[cfg(any(windows, test))]
pub(super) fn verify_startup_binding(
    target: &Path,
    owned: &Owned,
    default_parent: &Path,
) -> Result<()> {
    authenticated(target, owned, default_parent, |_| Ok(()))
}

fn authenticated<T>(
    target: &Path,
    owned: &Owned,
    default_parent: &Path,
    f: impl FnOnce(&Pin) -> Result<T>,
) -> Result<T> {
    let chain: Chain = policy::chain(target, default_parent)?;
    if chain.last().vol != owned.volume_id {
        return Err("VOLUME_CHANGED");
    }
    if !chain.missing.is_empty() {
        return Err("NOT_FOUND");
    }
    let root = chain.last();
    if root.id != owned.file_id {
        return Err("IDENTITY_MISMATCH");
    }
    let layout = layout(root)?;
    if layout.marker.as_deref() != Some(&owned.directory_id) {
        return Err("IDENTITY_MISMATCH");
    }
    if !layout.ready || !layout.absent.is_empty() {
        return Err("INCOMPLETE");
    }
    // Keep the entire trusted chain, marker and child handles live through
    // publication, the fixed Explorer operation, or the startup identity check.
    f(root)
}
impl Plan {
    /// Explicit repair may recreate fixed absent children only after confirming
    /// the current on-disk directory and its marker are the persisted workspace.
    pub(super) fn matches_owned(&self, owned: &Owned) -> bool {
        self.missing == 0
            && self.volume_id == owned.volume_id
            && self.keys.last() == Some(&owned.file_id)
            && self.marker.as_ref() == Some(&owned.directory_id)
    }
}

#[cfg(all(test, unix))]
#[path = "directory_tests.rs"]
mod tests;
