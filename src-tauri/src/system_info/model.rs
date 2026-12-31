use serde::Serialize;
use std::{collections::BTreeMap, path::Path};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum ReadError {
    Unavailable,
    Denied,
    Changed,
}
impl ReadError {
    fn code(self) -> &'static str {
        match self {
            Self::Unavailable => "UNAVAILABLE",
            Self::Denied => "ACCESS_DENIED",
            Self::Changed => "VOLUME_CHANGED",
        }
    }
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SystemInfo {
    app_version: String,
    runtime: &'static str,
    os_version: Option<String>,
    cpu_arch: Option<String>,
    cpu_arch_kind: Option<&'static str>,
    total_memory_bytes: Option<u64>,
    app_data_dir: Option<String>,
    volume: Option<Volume>,
    field_errors: BTreeMap<&'static str, &'static str>,
}

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(super) struct Volume {
    mount_point: String,
    total_bytes: u64,
    available_bytes: u64,
}

pub(super) struct Readings {
    pub os: Option<String>,
    pub native_arch: Option<String>,
    pub memory: Option<u64>,
    pub volume: Result<Volume, ReadError>,
}
impl Default for Readings {
    fn default() -> Self {
        Self {
            os: None,
            native_arch: None,
            memory: None,
            volume: Err(ReadError::Unavailable),
        }
    }
}

pub(super) fn assemble(
    version: String,
    dev: bool,
    path: Option<&Path>,
    probes: Readings,
) -> SystemInfo {
    let mut errors = BTreeMap::new();
    let path = path
        .filter(|p| p.is_absolute())
        .and_then(Path::to_str)
        .map(str::to_owned);
    if path.is_none() {
        errors.insert("appDataDir", "UNAVAILABLE");
    }
    if probes.os.is_none() {
        errors.insert("osVersion", "UNAVAILABLE");
    }
    let memory = probes.memory.filter(|v| *v > 0);
    if memory.is_none() {
        errors.insert("totalMemoryBytes", "UNAVAILABLE");
    }
    let (arch, kind) = match probes.native_arch {
        Some(value) => (value, "device"),
        None => (std::env::consts::ARCH.to_string(), "process"),
    };
    let volume = if path.is_some() {
        probes.volume
    } else {
        Err(ReadError::Unavailable)
    }
    .map_err(|e| {
        errors.insert("volume", e.code());
    })
    .ok();
    SystemInfo {
        app_version: version,
        runtime: if dev {
            "desktop-dev"
        } else {
            "desktop-release"
        },
        os_version: probes.os,
        cpu_arch: Some(arch),
        cpu_arch_kind: Some(kind),
        total_memory_bytes: memory,
        app_data_dir: path,
        volume,
        field_errors: errors,
    }
}

// Walk only the components of the supplied default path; this is not a scan.
// Missing ancestors are acceptable. Access errors or dangling redirects must
// never silently fall back to a different disk.
#[cfg(any(windows, test))]
pub(super) mod disk {
    use super::*;
    use std::path::{Component, PathBuf};

    pub(crate) enum Node {
        Dir,
        Missing,
        Redirect(PathBuf),
    }
    pub(crate) trait Probe {
        fn local_root(&self, root: &Path) -> Result<(), ReadError>;
        fn node(&self, path: &Path) -> Result<Node, ReadError>;
        fn mount(&self, dir: &Path) -> Result<(String, String), ReadError>; // display path + volume GUID
        fn capacity(&self, guid: &str) -> Result<(u64, u64), ReadError>; // actual total, caller available
    }

    fn nearest(
        p: &impl Probe,
        path: &Path,
        allow_missing: bool,
        depth: u8,
    ) -> Result<PathBuf, ReadError> {
        if !path.is_absolute() || depth > 16 || path.components().any(|c| c == Component::ParentDir)
        {
            return Err(ReadError::Unavailable);
        }
        let mut current = PathBuf::new();
        let mut parts = path.components().peekable();
        while let Some(Component::Prefix(_) | Component::RootDir) = parts.peek() {
            current.push(parts.next().unwrap().as_os_str());
        }
        p.local_root(&current)?;
        for c in parts {
            let Component::Normal(name) = c else {
                return Err(ReadError::Unavailable);
            };
            let next = current.join(name);
            match p.node(&next)? {
                Node::Dir => current = next,
                Node::Missing if allow_missing => return Ok(current),
                Node::Missing => return Err(ReadError::Unavailable),
                Node::Redirect(target) => {
                    current = nearest(p, &current.join(target), false, depth + 1)?;
                }
            }
        }
        Ok(current)
    }
    pub(crate) fn query(p: &impl Probe, path: &Path) -> Result<Volume, ReadError> {
        let dir = nearest(p, path, true, 0)?;
        let (mount_point, guid) = p.mount(&dir)?;
        if mount_point.is_empty() || guid.is_empty() {
            return Err(ReadError::Unavailable);
        }
        let (total_bytes, available_bytes) = p.capacity(&guid)?;
        // Recheck the binding; don't report an old volume for a path that
        // changed (e.g. removable drive or a remounted folder).
        let again = nearest(p, path, true, 0)?;
        let (new_mount, new_id) = p.mount(&again)?;
        if !guid.eq_ignore_ascii_case(&new_id) || !mount_point.eq_ignore_ascii_case(&new_mount) {
            return Err(ReadError::Changed);
        }
        if total_bytes == 0 || available_bytes > total_bytes {
            return Err(ReadError::Unavailable);
        }
        Ok(Volume {
            mount_point,
            total_bytes,
            available_bytes,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::{
        disk::{self, Node, Probe},
        *,
    };
    use std::{
        cell::{Cell, RefCell},
        path::PathBuf,
    };

    fn root() -> PathBuf {
        #[cfg(windows)]
        {
            PathBuf::from(r"X:\")
        }
        #[cfg(not(windows))]
        {
            PathBuf::from("/")
        }
    }

    struct Fake {
        seen: RefCell<Vec<PathBuf>>,
        mount_calls: Cell<u8>,
        second_mount_changed: bool,
        capacity: Result<(u64, u64), ReadError>,
    }
    impl Default for Fake {
        fn default() -> Self {
            Self {
                seen: Default::default(),
                mount_calls: Cell::new(0),
                second_mount_changed: false,
                capacity: Ok((1024, 390)),
            }
        }
    }
    impl Probe for Fake {
        fn local_root(&self, r: &Path) -> Result<(), ReadError> {
            if r == root() {
                Ok(())
            } else {
                Err(ReadError::Unavailable)
            }
        }
        fn node(&self, p: &Path) -> Result<Node, ReadError> {
            self.seen.borrow_mut().push(p.to_owned());
            match p.file_name().and_then(|v| v.to_str()) {
                Some("missing") => Ok(Node::Missing),
                Some("denied") => Err(ReadError::Denied),
                Some("link") => Ok(Node::Redirect(root().join("mounted"))),
                Some("dangling") => Ok(Node::Redirect(root().join("missing"))),
                Some("loop") => Ok(Node::Redirect(root().join("loop"))),
                Some("file") => Err(ReadError::Unavailable),
                _ => Ok(Node::Dir),
            }
        }
        fn mount(&self, p: &Path) -> Result<(String, String), ReadError> {
            let n = self.mount_calls.get();
            self.mount_calls.set(n + 1);
            if self.second_mount_changed && n > 0 {
                return Ok(("synthetic replacement".into(), "test-3".into()));
            }
            let on_secondary = p.starts_with(root().join("mounted"));
            Ok(if on_secondary {
                ("synthetic mounted volume".into(), "test-2".into())
            } else {
                ("synthetic primary volume".into(), "test-1".into())
            })
        }
        fn capacity(&self, guid: &str) -> Result<(u64, u64), ReadError> {
            assert!(matches!(guid, "test-1" | "test-2"));
            self.capacity
        }
    }
    #[test]
    fn normal_snapshot_identifies_device_and_release() {
        let v = disk::query(&Fake::default(), &root().join("mounted/app")).unwrap();
        let snap = assemble(
            "9.8.7".into(),
            false,
            Some(&root().join("mounted/app")),
            Readings {
                os: Some("Windows NT 10.0 (Build 0.1)".into()),
                native_arch: Some("aarch64".into()),
                memory: Some(1 << 33),
                volume: Ok(v),
            },
        );
        assert_eq!(snap.app_version, "9.8.7");
        assert_eq!(
            (snap.runtime, snap.cpu_arch_kind, snap.cpu_arch.as_deref()),
            ("desktop-release", Some("device"), Some("aarch64"))
        );
        assert_eq!(snap.total_memory_bytes, Some(1 << 33));
        assert!(snap.field_errors.is_empty());
        let v = snap.volume.unwrap();
        assert_eq!(
            (v.mount_point.as_str(), v.total_bytes, v.available_bytes),
            ("synthetic mounted volume", 1024, 390)
        );
    }
    #[test]
    fn field_failures_are_independent_sanitized_and_arch_fallback_is_explicit() {
        let snap = assemble(
            "9.8.7".into(),
            true,
            Some(&root().join("app")),
            Readings {
                os: None,
                native_arch: None,
                memory: Some(100),
                volume: Err(ReadError::Denied),
            },
        );
        assert_eq!(
            (snap.runtime, snap.cpu_arch_kind),
            ("desktop-dev", Some("process"))
        );
        assert!(snap.cpu_arch.is_some() && snap.app_data_dir.is_some());
        assert_eq!(snap.total_memory_bytes, Some(100));
        assert_eq!(
            snap.field_errors,
            BTreeMap::from([("osVersion", "UNAVAILABLE"), ("volume", "ACCESS_DENIED")])
        );
        let snap = assemble("9.8.7".into(), true, None, Readings::default());
        assert!(snap.app_data_dir.is_none() && snap.volume.is_none());
        assert_eq!(snap.field_errors["appDataDir"], "UNAVAILABLE");
        assert_eq!(snap.field_errors["totalMemoryBytes"], "UNAVAILABLE");
    }
    #[test]
    fn missing_path_uses_nearest_existing_parent_not_the_system_disk() {
        let fs = Fake::default();
        let result = disk::query(&fs, &root().join("mounted/missing/leaf")).unwrap();
        assert_eq!(result.mount_point, "synthetic mounted volume");
        assert!(fs
            .seen
            .borrow()
            .iter()
            .all(|p| p.file_name().unwrap() != "leaf"));
    }
    #[test]
    fn denies_access_without_falling_back_to_parent() {
        let fs = Fake::default();
        assert_eq!(
            disk::query(&fs, &root().join("mounted/denied/leaf")),
            Err(ReadError::Denied)
        );
        assert_eq!(fs.mount_calls.get(), 0);
    }
    #[test]
    fn valid_redirect_follows_target_but_dangling_file_and_cycle_never_guess() {
        let fs = Fake::default();
        assert_eq!(
            disk::query(&fs, &root().join("link/missing"))
                .unwrap()
                .mount_point,
            "synthetic mounted volume"
        );
        for name in ["dangling", "file", "loop", "missing/../elsewhere"] {
            assert_eq!(
                disk::query(&fs, &root().join(name)),
                Err(ReadError::Unavailable)
            );
        }
        assert_eq!(
            disk::query(&fs, Path::new("relative")),
            Err(ReadError::Unavailable)
        );
    }
    #[test]
    fn changed_volume_or_read_denial_does_not_display_stale_capacity() {
        let fs = Fake {
            second_mount_changed: true,
            ..Default::default()
        };
        assert_eq!(
            disk::query(&fs, &root().join("app")),
            Err(ReadError::Changed)
        );
        let fs = Fake {
            capacity: Err(ReadError::Denied),
            ..Default::default()
        };
        assert_eq!(
            disk::query(&fs, &root().join("app")),
            Err(ReadError::Denied)
        );
    }
    #[test]
    fn zero_available_is_valid_zero_total_and_inconsistent_sizes_are_unknown() {
        for (total, avail, ok) in [(100u64, 0, true), (0, 0, false), (100, 101, false)] {
            let fs = Fake {
                capacity: Ok((total, avail)),
                ..Default::default()
            };
            let v = disk::query(&fs, &root().join("app"));
            if ok {
                assert_eq!(v.unwrap().available_bytes, 0);
            } else {
                assert_eq!(v, Err(ReadError::Unavailable));
            }
        }
    }
}
