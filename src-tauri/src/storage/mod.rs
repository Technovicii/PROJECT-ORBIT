//! Only path-free commands; a native one-use plan binds each write to the previewed target and configuration revision.
mod config;
mod directory;
mod native;
mod path_policy;

use config::{Config, Store};
use directory::Plan;
use serde::{Deserialize, Serialize};
use std::{
    path::{Path, PathBuf},
    sync::{Mutex, OnceLock},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
#[cfg(windows)]
use tauri::Manager;
use tauri::WebviewWindow;
use uuid::Uuid;

type R<T> = Result<T, &'static str>;
const TTL: Duration = Duration::from_secs(120);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) enum Mode {
    Default,
    Custom,
}
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Volume {
    pub(super) mount_point: String,
    pub(super) total_bytes: u64,
    pub(super) available_bytes: u64,
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Status {
    state: &'static str,
    mode: Option<Mode>,
    path: Option<PathBuf>,
    default_path: Option<PathBuf>,
    volume: Option<Volume>,
    error_code: Option<&'static str>,
    can_restore_previous: bool,
    checked_at: u64,
    write_verified: bool,
    startup_check: Option<StartupCheck>,
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Preview {
    token: String,
    path: PathBuf,
    volume: Option<Volume>,
    reusable: bool,
    mode: Mode,
    current_path: Option<PathBuf>,
}

#[derive(Clone)]
struct Context {
    store: Store,
    default_parent: PathBuf,
    owner: usize,
}
impl Context {
    fn new(window: &WebviewWindow) -> R<Self> {
        if !super::system_info::trusted(
            window.label(),
            &window.url().map_err(|_| "UNTRUSTED_WINDOW")?,
            tauri::is_dev(),
        ) {
            return Err("UNTRUSTED_WINDOW");
        }
        // The Web version never invokes these commands. Non-Windows binaries expose no
        // native storage implementation; tests construct synthetic Context values directly.
        #[cfg(not(windows))]
        {
            return Err("UNSUPPORTED_PLATFORM");
        }
        #[cfg(windows)]
        {
            let owner = window.hwnd().map_err(|_| "UNTRUSTED_WINDOW")?.0 as usize;
            let paths = window.app_handle().path();
            Ok(Self {
                owner,
                store: Store {
                    root: paths
                        .app_config_dir()
                        .map_err(|_| "CONFIG_UNAVAILABLE")?
                        .join("storage"),
                },
                default_parent: paths
                    .app_local_data_dir()
                    .map_err(|_| "CONFIG_UNAVAILABLE")?,
            })
        }
    }
    fn decode(&self, b: &[u8]) -> R<Config> {
        let c = config::parse(b)?;
        if self.inside_config(&c.path) {
            return Err("CONFIG_CORRUPT");
        }
        if c.mode == Mode::Default && !same_path(&c.path, &self.default_parent.join("ORBIT Data")) {
            return Err("CONFIG_CORRUPT");
        }
        Ok(c)
    }
    fn inside_config(&self, p: &Path) -> bool {
        p.ancestors().any(|a| same_path(a, &self.store.root))
    }
    fn base_status(&self) -> Status {
        Status {
            state: "unset",
            mode: None,
            path: None,
            default_path: Some(self.default_parent.join("ORBIT Data")),
            volume: None,
            error_code: None,
            can_restore_previous: self
                .store
                .previous()
                .ok()
                .flatten()
                .is_some_and(|b| self.decode(&b).is_ok()),
            checked_at: time_ms(),
            write_verified: false,
            startup_check: STARTUP.get().cloned(),
        }
    }
    fn status(&self, probe: bool) -> Status {
        let mut s = self.base_status();
        let result = (|| {
            let Some(bytes) = self.store.active()? else {
                return Ok(());
            };
            let c = self.decode(&bytes)?;
            s.path = Some(c.path.clone());
            s.mode = Some(c.mode);
            s.volume = match directory::with_verified(
                &c.path,
                &c.identity,
                &self.default_parent,
                probe,
                |_, v| Ok(v),
            ) {
                Ok(v) => v,
                Err("DISK_FULL") if probe => {
                    // Never invent zero. Re-read only the same authenticated directory/volume
                    // after a failed write; preserve a real capacity reading if still current.
                    if let Ok(v) = directory::with_verified(
                        &c.path,
                        &c.identity,
                        &self.default_parent,
                        false,
                        |_, v| Ok(v),
                    ) {
                        if self.store.active()?.as_deref() == Some(&bytes) {
                            s.volume = v;
                        }
                    }
                    return Err("DISK_FULL");
                }
                Err(e) => return Err(e),
            };
            if self.store.active()?.as_deref() != Some(&bytes) {
                return Err("CONFIG_CHANGED");
            }
            s.state = "ready";
            s.write_verified = probe;
            Ok(())
        })();
        if let Err(e) = result {
            s.state = if s.path.is_some()
                && !matches!(e, "BUSY" | "IDENTITY_UNAVAILABLE" | "CONFIG_CHANGED")
            {
                "unavailable"
            } else {
                "unverified"
            };
            if matches!(
                e,
                "CONFIG_VERSION" | "CONFIG_TOO_LARGE" | "CONFIG_UNAVAILABLE"
            ) {
                s.can_restore_previous = false;
            }
            s.error_code = Some(e);
            if e != "DISK_FULL" {
                s.volume = None;
            }
            s.write_verified = false;
        }
        s.checked_at = time_ms();
        s
    }
    fn preview(&self, source: Source, tokens: &Mutex<Tokens>, generation: u64) -> R<Preview> {
        let old = self.store.active()?;
        let current = match old.as_deref().map(|b| self.decode(b)) {
            Some(Err("CONFIG_CORRUPT")) | None => None,
            Some(c) => Some(c?),
        };
        let mut backup = None;
        let (selected, mode) = match source {
            Source::Default => (self.default_parent.clone(), Mode::Default),
            Source::Custom(p) => (p, Mode::Custom),
            Source::Previous => {
                let b = self.store.previous()?.ok_or("BACKUP_UNAVAILABLE")?;
                let c = self.decode(&b)?;
                // A backup only authorizes the original, already-owned directory.
                let path = c.path.clone();
                let mode = c.mode;
                backup = Some((b, c));
                (path, mode)
            }
        };
        let selected = if mode == Mode::Default {
            &self.default_parent
        } else {
            &selected
        };
        let plan = directory::preview(selected, mode == Mode::Default, &self.default_parent)?;
        if self.inside_config(&plan.target) {
            return Err("PROTECTED_PATH");
        }
        let current_path = current.as_ref().map(|v| v.path.clone());
        // If the current path now means something else (removable disk, replacement), stop.
        // Treating it as a new target would create an empty look-alike at the saved path.
        if current
            .as_ref()
            .filter(|c| same_path(&c.path, &plan.target))
            .is_some_and(|c| !plan.matches_owned(&c.identity))
            || backup
                .as_ref()
                .is_some_and(|(_, c)| !plan.matches_owned(&c.identity))
        {
            return Err("TARGET_CHANGED");
        }
        let candidate = Candidate {
            plan,
            mode,
            old,
            backup,
        };
        let path = candidate.plan.target.clone();
        let volume = candidate.plan.volume.clone();
        let reusable = candidate.plan.reusable;
        let token = tokens.lock().map_err(|_| "BUSY")?.issue(
            self.owner,
            candidate,
            Instant::now(),
            generation,
        )?;
        Ok(Preview {
            token,
            path,
            volume,
            reusable,
            mode,
            current_path,
        })
    }
    fn apply(&self, token: &str, tokens: &Mutex<Tokens>) -> R<Status> {
        let c = tokens
            .lock()
            .map_err(|_| "BUSY")?
            .take(self.owner, token, Instant::now())?;
        let guard = self.store.lock(true)?;
        let old = self.store.active()?;
        if old != c.old {
            return Err("CONFIG_CHANGED");
        }
        if let Some((b, backup)) = &c.backup {
            if self.store.previous()?.as_ref() != Some(b) {
                return Err("CONFIG_CHANGED");
            }
            if !c.plan.matches_owned(&backup.identity) {
                return Err("TARGET_CHANGED");
            }
        }
        let prev = old.as_deref().and_then(|b| self.decode(b).ok());
        let current = prev
            .as_ref()
            .filter(|old| same_path(&old.path, &c.plan.target));
        if current.is_some_and(|old| !c.plan.matches_owned(&old.identity)) {
            return Err("TARGET_CHANGED");
        }
        let owned = directory::prepare(&c.plan, &self.default_parent)?;
        let equal = |a: &directory::Owned, b: &directory::Owned| {
            a.directory_id == b.directory_id && a.volume_id == b.volume_id && a.file_id == b.file_id
        };
        if current.is_some_and(|p| !equal(&owned, &p.identity))
            || c.backup
                .as_ref()
                .is_some_and(|(_, p)| !equal(&owned, &p.identity))
        {
            return Err("TARGET_CHANGED");
        }
        let config = Config::new(c.mode, c.plan.target, owned);
        let vol = directory::with_verified(
            &config.path,
            &config.identity,
            &self.default_parent,
            false,
            |_, volume| {
                if !current.is_some_and(|p| p.mode == config.mode) {
                    self.store
                        .write(&guard, old.as_deref(), &config, |b| self.decode(b))?;
                }
                Ok(volume)
            },
        )?;
        let mut s = self.base_status();
        s.mode = Some(config.mode);
        s.path = Some(config.path);
        s.volume = vol;
        s.state = "ready";
        s.write_verified = true;
        Ok(s)
    }
    fn open(&self) -> R<()> {
        let _guard = self.store.lock(false)?;
        let c = self.decode(&self.store.active()?.ok_or("NOT_CONFIGURED")?)?;
        directory::with_verified(
            &c.path,
            &c.identity,
            &self.default_parent,
            false,
            |verified, _| native::open(verified),
        )
    }
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct StartupCheck {
    checked_at: u64,
    result: &'static str,
}
static STARTUP: OnceLock<StartupCheck> = OnceLock::new();
impl Context {
    #[cfg(any(windows, test))]
    fn check_startup(&self) -> R<&'static str> {
        let Some(raw) = self.store.active()? else {
            return Ok("unset");
        };
        let c = self.decode(&raw)?;
        directory::verify_startup_binding(&c.path, &c.identity, &self.default_parent)?;
        Ok("ready")
    }
}
/// Called once per native launch; no prompts, directory creation, disk-space sampling,
/// business reads, persistent snapshots, logs or UI gating. Only the timestamp and code
/// may be retained in memory; the Settings pane always asks for a fresh current result.
#[cfg(windows)]
pub(super) fn launch_check(app: tauri::AppHandle) {
    tauri::async_runtime::spawn_blocking(move || {
        let result = (|| {
            let p = app.path();
            let c = Context {
                owner: 0,
                store: Store {
                    root: p
                        .app_config_dir()
                        .map_err(|_| "CONFIG_UNAVAILABLE")?
                        .join("storage"),
                },
                default_parent: p.app_local_data_dir().map_err(|_| "CONFIG_UNAVAILABLE")?,
            };
            c.check_startup()
        })()
        .unwrap_or_else(|e| e);
        let _ = STARTUP.set(StartupCheck {
            checked_at: time_ms(),
            result,
        });
    });
}

fn same_path(a: &Path, b: &Path) -> bool {
    #[cfg(windows)]
    {
        a.to_str()
            .zip(b.to_str())
            .is_some_and(|(a, b)| a.eq_ignore_ascii_case(b) || a.to_uppercase() == b.to_uppercase())
    }
    #[cfg(not(windows))]
    {
        a == b
    }
}
fn time_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
        .min(u64::MAX as u128) as u64
}
enum Source {
    Default,
    Custom(PathBuf),
    Previous,
}
struct Candidate {
    plan: Plan,
    mode: Mode,
    old: Option<Vec<u8>>,
    backup: Option<(Vec<u8>, Config)>,
}
struct Ticket<T> {
    id: String,
    owner: usize,
    issued: Instant,
    value: T,
}
#[derive(Default)]
struct Tokens<T = Candidate> {
    slot: Option<Ticket<T>>,
    generation: u64,
}
impl<T> Tokens<T> {
    fn invalidate(&mut self) -> u64 {
        self.slot = None;
        self.generation = self.generation.wrapping_add(1);
        self.generation
    }
    fn issue(&mut self, owner: usize, value: T, now: Instant, gen: u64) -> R<String> {
        if self.generation != gen {
            return Err("TOKEN_EXPIRED");
        }
        let id = Uuid::new_v4().to_string();
        self.slot = Some(Ticket {
            id: id.clone(),
            owner,
            issued: now,
            value,
        });
        Ok(id)
    }
    fn take(&mut self, owner: usize, id: &str, now: Instant) -> R<T> {
        let t = self.slot.as_ref().ok_or("TOKEN_EXPIRED")?;
        if t.id != id || t.owner != owner {
            return Err("TOKEN_EXPIRED");
        }
        let t = self.slot.take().ok_or("TOKEN_EXPIRED")?;
        if now.saturating_duration_since(t.issued) >= TTL {
            return Err("TOKEN_EXPIRED");
        }
        Ok(t.value)
    }
}
fn tokens() -> &'static Mutex<Tokens> {
    static T: OnceLock<Mutex<Tokens>> = OnceLock::new();
    T.get_or_init(|| {
        Mutex::new(Tokens {
            slot: None,
            generation: 0,
        })
    })
}
pub(super) fn window_destroyed(label: &str) {
    if label == "main" {
        if let Ok(mut t) = tokens().lock() {
            t.invalidate();
        }
    }
}
fn run_preview(
    c: Context,
    source: impl FnOnce(&Context) -> R<Option<Source>>,
) -> R<Option<Preview>> {
    static GATE: Mutex<()> = Mutex::new(());
    let _gate = GATE.try_lock().map_err(|_| "BUSY")?;
    let generation = tokens().lock().map_err(|_| "BUSY")?.invalidate();
    let Some(s) = source(&c)? else {
        return Ok(None);
    };
    c.preview(s, tokens(), generation).map(Some)
}
async fn worker<T: Send + 'static>(
    window: WebviewWindow,
    f: impl FnOnce(Context) -> R<T> + Send + 'static,
) -> R<T> {
    let c = Context::new(&window)?;
    tauri::async_runtime::spawn_blocking(move || f(c))
        .await
        .map_err(|_| "READ_FAILED")?
}
#[tauri::command]
pub(crate) async fn get_storage_status(window: WebviewWindow) -> R<Status> {
    worker(window, |c| Ok(c.status(false))).await
}
#[tauri::command]
pub(crate) async fn preview_default_storage(window: WebviewWindow) -> R<Preview> {
    worker(window, |c| {
        run_preview(c, |_| Ok(Some(Source::Default)))?.ok_or("PICK_FAILED")
    })
    .await
}
#[tauri::command]
pub(crate) async fn preview_previous_storage(window: WebviewWindow) -> R<Preview> {
    worker(window, |c| {
        run_preview(c, |_| Ok(Some(Source::Previous)))?.ok_or("PICK_FAILED")
    })
    .await
}
#[tauri::command]
pub(crate) async fn pick_storage_parent(window: WebviewWindow) -> R<Option<Preview>> {
    worker(window, |c| {
        run_preview(c, |ctx| {
            native::pick(ctx.owner).map(|p| p.map(Source::Custom))
        })
    })
    .await
}
#[tauri::command]
pub(crate) async fn apply_storage_location(window: WebviewWindow, token: String) -> R<Status> {
    worker(window, move |c| c.apply(&token, tokens())).await
}
#[tauri::command]
pub(crate) async fn verify_storage_location(window: WebviewWindow) -> R<Status> {
    worker(window, |c| {
        let _guard = c.store.lock(false)?;
        Ok(c.status(true))
    })
    .await
}
#[tauri::command]
pub(crate) async fn open_storage_location(window: WebviewWindow) -> R<()> {
    worker(window, |c| c.open()).await
}

#[tauri::command]
pub(crate) async fn cancel_storage_preview(window: WebviewWindow, token: String) -> R<()> {
    worker(window, move |c| {
        let mut store = tokens().lock().map_err(|_| "BUSY")?;
        if store
            .slot
            .as_ref()
            .is_some_and(|t| t.owner == c.owner && t.id == token)
        {
            store.invalidate();
        }
        Ok(())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    struct Fixture {
        root: PathBuf,
        ctx: Context,
        tokens: Mutex<Tokens>,
    }
    impl Fixture {
        fn new() -> Self {
            let root = std::env::temp_dir().join(format!("orbit-storage-test-{}", Uuid::new_v4()));
            fs::create_dir(&root).unwrap();
            #[cfg(unix)]
            path_policy::set_fixture_root(&root);
            let ctx = Context {
                owner: 7,
                default_parent: root.join("app"),
                store: Store {
                    root: root.join("config"),
                },
            };
            Self {
                root,
                ctx,
                tokens: Mutex::new(Tokens {
                    slot: None,
                    generation: 0,
                }),
            }
        }
        fn preview(&self, s: Source) -> R<Preview> {
            let g = self.tokens.lock().unwrap().invalidate();
            self.ctx.preview(s, &self.tokens, g)
        }
        fn apply(&self, s: Source) -> Status {
            let p = self.preview(s).unwrap();
            self.ctx.apply(&p.token, &self.tokens).unwrap()
        }
        fn select(&self, part: &str) -> Source {
            let dir = self.root.join(part);
            fs::create_dir_all(&dir).unwrap();
            Source::Custom(dir)
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.root);
        }
    }
    #[test]
    fn ticket_is_window_bound_single_use_expiring_and_invalidatable() {
        let now = Instant::now();
        let mut t = Tokens {
            slot: None,
            generation: 0,
        };
        let id = t.issue(1, 1, now, 0).unwrap();
        assert_eq!(t.take(2, &id, now), Err("TOKEN_EXPIRED"));
        assert_eq!(t.take(1, &id, now), Ok(1));
        assert!(t.take(1, &id, now).is_err());
        let id = t.issue(1, 2, now, 0).unwrap();
        assert!(t.take(1, &id, now + TTL).is_err());
        let id = t.issue(1, 3, now, 0).unwrap();
        let next = t.invalidate();
        assert!(t.take(1, &id, now).is_err());
        assert!(t.issue(1, 4, now, 0).is_err());
        let id = t.issue(1, 5, now, next).unwrap();
        assert_eq!(t.take(1, &id, now), Ok(5));
    }
    #[test]
    fn read_only_cancel_default_restart_change_and_explicit_repair() {
        let f = Fixture::new();
        assert_eq!(f.ctx.check_startup(), Ok("unset"));
        assert_eq!(f.ctx.status(false).state, "unset");
        let q = f.preview(Source::Default).unwrap();
        assert!(!q.reusable);
        assert!(!q.path.exists());
        assert!(!f.ctx.store.root.exists());
        f.tokens.lock().unwrap().invalidate();
        assert!(f.ctx.apply(&q.token, &f.tokens).is_err());
        assert!(!f.ctx.store.root.exists());
        let s = f.apply(Source::Default);
        assert_eq!(s.state, "ready");
        assert!(s.write_verified);
        let original = s.path.unwrap();
        fs::write(original.join("library/test-record"), b"synthetic sentinel").unwrap();
        let next = Context {
            owner: 9,
            ..f.ctx.clone()
        };
        let s = next.status(false);
        assert_eq!(s.path.as_deref(), Some(original.as_path()));
        assert!(!s.write_verified);
        let configured = f.ctx.store.active().unwrap().unwrap();
        fs::remove_dir(original.join("cache")).unwrap();
        assert_eq!(next.check_startup(), Err("INCOMPLETE"));
        let unavailable = next.status(false);
        assert_eq!(unavailable.error_code, Some("INCOMPLETE"));
        assert!(!original.join("cache").exists());
        let restored = f.apply(Source::Default);
        assert_eq!(restored.state, "ready");
        assert_eq!(f.ctx.store.active().unwrap().unwrap(), configured);
        let custom = f.apply(f.select("中文 空格"));
        assert_eq!(custom.mode, Some(Mode::Custom));
        let restored = f.apply(Source::Previous);
        assert_eq!(restored.path, Some(original.clone()));
        assert_eq!(
            fs::read(original.join("library/test-record")).unwrap(),
            b"synthetic sentinel"
        );
        assert!(custom.path.unwrap().join("backups").is_dir());
    }
    #[test]
    fn valid_config_offline_keeps_path_and_never_recreates_location() {
        let f = Fixture::new();
        let original = f.apply(f.select("removable")).path.unwrap();
        let bytes = f.ctx.store.active().unwrap().unwrap();
        let moved = f.root.join("offline");
        fs::rename(&original, &moved).unwrap();
        assert!(f.ctx.decode(&bytes).is_ok());
        let s = f.ctx.status(false);
        assert_eq!(s.path.as_ref(), Some(&original));
        assert_eq!(s.mode, Some(Mode::Custom));
        assert_eq!(s.state, "unavailable");
        assert!(f
            .preview(Source::Custom(original.parent().unwrap().into()))
            .is_err());
        assert!(!original.exists());
        assert_eq!(f.ctx.store.active().unwrap().unwrap(), bytes);
    }
    #[test]
    fn damaged_config_requires_confirmation_preserves_original_and_recovers_backup() {
        let f = Fixture::new();
        let default = f.apply(Source::Default).path.unwrap();
        let custom = f.apply(f.select("second")).path.unwrap();
        let old = b"broken synthetic json";
        fs::write(f.ctx.store.root.join("location.json"), old).unwrap();
        let s = f.ctx.status(false);
        assert_eq!(s.error_code, Some("CONFIG_CORRUPT"));
        assert!(s.can_restore_previous);
        let p = f.preview(Source::Previous).unwrap();
        assert_eq!(p.path, default);
        assert_eq!(f.ctx.store.active().unwrap().unwrap(), old);
        let active = f.ctx.apply(&p.token, &f.tokens).unwrap();
        assert_eq!(active.path, Some(default));
        assert!(fs::read_dir(&f.ctx.store.root)
            .unwrap()
            .filter_map(Result::ok)
            .any(|e| e.file_name().to_string_lossy().starts_with("damaged-")
                && fs::read(e.path()).unwrap() == old));
        assert!(custom.join("temp").is_dir());
    }
    #[test]
    #[cfg(unix)]
    fn verified_zero_after_failed_probe_remains_distinct_from_unknown() {
        let f = Fixture::new();
        let path = f.apply(Source::Default).path;
        directory::MOCK_VOLUME.with(|v| {
            let previous = v.replace(Ok(Some((4096, 0))));
            let s = f.ctx.status(true);
            assert_eq!(s.error_code, Some("DISK_FULL"));
            assert_eq!(s.path, path);
            assert!(!s.write_verified);
            assert_eq!(s.volume.unwrap().available_bytes, 0);
            v.set(Err("VOLUME_CHANGED"));
            // Startup checks filesystem identity, never disk-space APIs.
            assert_eq!(f.ctx.check_startup(), Ok("ready"));
            let s = f.ctx.status(false);
            assert!(s.volume.is_none());
            assert_eq!(s.error_code, Some("VOLUME_CHANGED"));
            v.set(previous);
        });
    }
    #[test]
    fn malformed_default_mode_does_not_displace_a_good_backup() {
        let f = Fixture::new();
        let restored = f.apply(Source::Default).path.unwrap();
        f.apply(f.select("alternate"));
        let good = f.ctx.store.previous().unwrap().unwrap();
        let bytes = f.ctx.store.active().unwrap().unwrap();
        let mut doc: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        doc["mode"] = "default".into();
        let corrupt = serde_json::to_vec(&doc).unwrap();
        std::fs::write(f.ctx.store.root.join("location.json"), &corrupt).unwrap();
        assert_eq!(f.ctx.status(false).error_code, Some("CONFIG_CORRUPT"));
        assert_eq!(f.apply(Source::Previous).path, Some(restored));
        assert_eq!(f.ctx.store.previous().unwrap().unwrap(), good);
        assert!(fs::read_dir(&f.ctx.store.root)
            .unwrap()
            .filter_map(Result::ok)
            .any(|e| e.file_name().to_string_lossy().starts_with("damaged-")
                && fs::read(e.path()).unwrap() == corrupt));
    }
    #[test]
    fn two_instances_preview_same_revision_only_one_commits() {
        let f = Fixture::new();
        let f2 = Context {
            owner: 99,
            ..f.ctx.clone()
        };
        let other = Mutex::new(Tokens {
            slot: None,
            generation: 0,
        });
        let a = f.preview(Source::Default).unwrap();
        let src = f.select("second");
        let b = f2.preview(src, &other, 0).unwrap();
        let s = f.ctx.apply(&a.token, &f.tokens).unwrap();
        assert_eq!(f2.apply(&b.token, &other).unwrap_err(), "CONFIG_CHANGED");
        assert_eq!(f.ctx.status(false).path, s.path);
        assert!(!b.path.exists());
        assert_eq!(
            f.ctx.apply(&a.token, &f.tokens).unwrap_err(),
            "TOKEN_EXPIRED"
        );
    }
    #[test]
    fn active_lock_excludes_second_instance_and_future_config_is_not_overwritten() {
        let f = Fixture::new();
        let _guard = f.ctx.store.lock(true).unwrap();
        assert!(matches!(f.ctx.store.lock(true), Err("BUSY")));
        drop(_guard);
        let future = br#"{"schemaVersion":99}"#;
        fs::write(f.ctx.store.root.join("location.json"), future).unwrap();
        assert_eq!(f.ctx.status(false).error_code, Some("CONFIG_VERSION"));
        assert!(matches!(f.preview(Source::Default), Err("CONFIG_VERSION")));
        assert_eq!(f.ctx.store.active().unwrap().unwrap(), future);
        assert!(!f.ctx.default_parent.exists());
    }
}
