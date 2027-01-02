use super::*;
use std::os::unix::fs::symlink;
struct Fixture(PathBuf);
impl Fixture {
    fn new() -> Self {
        let p = std::env::temp_dir().join(format!("orbit-storage-fixture-{}", Uuid::new_v4()));
        fs::create_dir(&p).unwrap();
        policy::set_fixture_root(&p);
        Self(p)
    }
    fn def(&self) -> PathBuf {
        self.0.join("默认应用")
    }
    fn custom(&self) -> PathBuf {
        let p = self.0.join("团队 资料");
        fs::create_dir_all(&p).unwrap();
        p
    }
    fn create(&self) -> (PathBuf, Owned) {
        let p = preview(&self.custom(), false, &self.def()).unwrap();
        let o = prepare(&p, &self.def()).unwrap();
        (p.target, o)
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        fs::remove_dir_all(&self.0).unwrap();
    }
}
fn names(p: &Path) -> Vec<OsString> {
    let mut v = fs::read_dir(p)
        .unwrap()
        .map(|i| i.unwrap().file_name())
        .collect::<Vec<_>>();
    v.sort();
    v
}
use std::ffi::OsString;
#[test]
fn previews_and_status_do_not_create_or_probe() {
    let f = Fixture::new();
    let def = f.def();
    let p = preview(&def, true, &def).unwrap();
    assert_eq!(p.target, def.join("ORBIT Data"));
    assert!(!p.reusable && !def.exists());
    let (t, o) = f.create();
    let original = names(&t);
    with_verified(&t, &o, &def, false, |path, v| {
        assert!(path.is_dir());
        assert_eq!(v.unwrap().available_bytes, 1024);
        Ok(())
    })
    .unwrap();
    assert_eq!(original, names(&t));
    assert_eq!(original.len(), 9);
    for child in CHILDREN {
        assert!(t.join(child).is_dir());
    }
    assert_eq!(preview(&t, false, &def).unwrap().target, t);
}
#[test]
fn default_missing_parent_initializes_and_repeat_confirm_preserves_user_bytes() {
    let f = Fixture::new();
    let d = f.def();
    let p = preview(&d, true, &d).unwrap();
    let first = prepare(&p, &d).unwrap();
    let sentinel = p.target.join("原文件 1.txt");
    fs::write(&sentinel, b"untouched").unwrap();
    let fresh = preview(&d, true, &d).unwrap();
    assert!(fresh.reusable && fresh.matches_owned(&first));
    assert_eq!(prepare(&fresh, &d).unwrap(), first);
    assert_eq!(fs::read(sentinel).unwrap(), b"untouched");
}
#[test]
fn invalid_foreign_or_ambiguous_structure_is_never_claimed() {
    let f = Fixture::new();
    let par = f.custom();
    let t = par.join("ORBIT Data");
    let d = f.def();
    fs::write(&t, b"file contents").unwrap();
    assert_eq!(preview(&par, false, &d).unwrap_err(), "STRUCTURE_CONFLICT");
    assert_eq!(fs::read(&t).unwrap(), b"file contents");
    fs::remove_file(&t).unwrap();
    fs::create_dir(&t).unwrap();
    let user = t.join("资料");
    fs::write(&user, b"original").unwrap();
    assert_eq!(preview(&par, false, &d).unwrap_err(), "FOREIGN_DIRECTORY");
    assert_eq!(fs::read(&user).unwrap(), b"original");
    fs::write(t.join(".orbit-workspace-v8_fixture"), []).unwrap();
    assert_eq!(preview(&par, false, &d).unwrap_err(), "UNSUPPORTED_MARKER");
    assert_eq!(fs::read(&user).unwrap(), b"original");
}
#[test]
fn incomplete_owned_target_requires_confirmed_repair_and_does_not_adopt_extra() {
    let f = Fixture::new();
    let d = f.def();
    let (t, o) = f.create();
    let ready = t.join(format!("{READY_PREFIX}v1_{}_{}", o.directory_id, o.file_id));
    fs::remove_file(&ready).unwrap();
    fs::remove_dir(t.join("cache")).unwrap();
    assert_eq!(
        with_verified(&t, &o, &d, false, |_, _| Ok(())).unwrap_err(),
        "INCOMPLETE"
    );
    assert!(!t.join("cache").exists());
    let user = t.join("unknown");
    fs::write(&user, b"preserved").unwrap();
    assert_eq!(preview(&t, false, &d).unwrap_err(), "FOREIGN_DIRECTORY");
    assert_eq!(fs::read(&user).unwrap(), b"preserved");
    fs::remove_file(user).unwrap();
    let p = preview(&t, false, &d).unwrap();
    assert!(p.matches_owned(&o));
    assert_eq!(prepare(&p, &d).unwrap(), o);
    assert!(ready.exists() && t.join("cache").is_dir());
    fs::remove_dir(t.join("cache")).unwrap();
    fs::write(t.join("cache"), b"not a dir").unwrap();
    assert_eq!(preview(&t, false, &d).unwrap_err(), "STRUCTURE_CONFLICT");
    assert_eq!(fs::read(t.join("cache")).unwrap(), b"not a dir");
}
#[test]
fn copied_marker_changed_volume_and_replaced_parent_never_redirect_writes() {
    let f = Fixture::new();
    let d = f.def();
    let (t, o) = f.create();
    let other = f.0.join("secondary");
    fs::create_dir(&other).unwrap();
    let other_t = other.join("ORBIT Data");
    fs::create_dir(&other_t).unwrap();
    for entry in names(&t) {
        if !t.join(&entry).is_dir() {
            fs::copy(t.join(&entry), other_t.join(entry)).unwrap();
        }
    }
    assert_eq!(preview(&other, false, &d).unwrap_err(), "INVALID_MARKER");
    let mut changed = o.clone();
    changed.volume_id = "different".into();
    assert_eq!(
        with_verified(&t, &changed, &d, true, |_, _| Ok(())).unwrap_err(),
        "VOLUME_CHANGED"
    );
    let new = f.0.join("empty");
    fs::create_dir(&new).unwrap();
    let p = preview(&new, false, &d).unwrap();
    fs::rename(&new, f.0.join("old-parent")).unwrap();
    fs::create_dir(&new).unwrap();
    let user = new.join("notes");
    fs::write(&user, b"stays here").unwrap();
    assert_eq!(prepare(&p, &d).unwrap_err(), "TARGET_CHANGED");
    assert_eq!(fs::read(&user).unwrap(), b"stays here");
    assert!(!new.join("ORBIT Data").exists());
}
#[test]
fn stale_preview_and_unknown_target_are_rejected_before_commit() {
    let f = Fixture::new();
    let d = f.def();
    let par = f.custom();
    let p = preview(&par, false, &d).unwrap();
    fs::create_dir(&p.target).unwrap();
    let user = p.target.join("user.txt");
    fs::write(&user, b"abc").unwrap();
    assert_eq!(prepare(&p, &d).unwrap_err(), "TARGET_CHANGED");
    assert_eq!(fs::read(&user).unwrap(), b"abc");
    assert_eq!(names(&p.target).len(), 1);
}
#[test]
fn symlinks_or_project_and_protected_locations_are_rejected_without_mutation() {
    let f = Fixture::new();
    let d = f.def();
    let real = f.custom();
    let alias = f.0.join("alias");
    symlink(&real, &alias).unwrap();
    assert_eq!(preview(&alias, false, &d).unwrap_err(), "UNSAFE_PATH");
    let project = f.0.join("school-work");
    fs::create_dir(&project).unwrap();
    fs::write(project.join("package.json"), b"{}").unwrap();
    assert_eq!(preview(&project, false, &d).unwrap_err(), "PROTECTED_PATH");
    let program = f.0.join("Program Files");
    fs::create_dir(&program).unwrap();
    assert_eq!(preview(&program, false, &d).unwrap_err(), "PROTECTED_PATH");
    let private = d.join("WebView2");
    fs::create_dir_all(&private).unwrap();
    assert_eq!(preview(&private, false, &d).unwrap_err(), "PROTECTED_PATH");
    let (t, o) = f.create();
    fs::remove_dir(t.join("canvas")).unwrap();
    symlink(&real, t.join("canvas")).unwrap();
    assert_eq!(
        with_verified(&t, &o, &d, true, |_, _| Ok(())).unwrap_err(),
        "UNSAFE_PATH"
    );
}
#[test]
fn zero_space_and_denied_readings_are_not_directory_authorization() {
    let f = Fixture::new();
    let d = f.def();
    let c = f.custom();
    MOCK_VOLUME.with(|v| v.set(Ok(Some((4096, 0)))));
    let p = preview(&c, false, &d).unwrap();
    assert_eq!(p.volume.as_ref().unwrap().available_bytes, 0);
    assert_eq!(prepare(&p, &d).unwrap_err(), "DISK_FULL");
    assert!(!p.target.exists());
    MOCK_VOLUME.with(|v| v.set(Err("ACCESS_DENIED")));
    assert_eq!(preview(&c, false, &d).unwrap_err(), "ACCESS_DENIED");
    assert!(!p.target.exists());
    MOCK_VOLUME.with(|v| v.set(Ok(None)));
    assert!(preview(&c, false, &d).unwrap().volume.is_none());
    MOCK_VOLUME.with(|v| v.set(Ok(Some((4096, 1024)))));
}
#[test]
fn permit_long_unicode_target_but_reject_relative_alias_or_dot_components() {
    let f = Fixture::new();
    let d = f.def();
    let mut par = f.0.clone();
    for _ in 0..8 {
        par.push("学期资料 可选存放文件夹 2026");
    }
    fs::create_dir_all(&par).unwrap();
    let p = preview(&par, false, &d).unwrap();
    assert!(p.target.to_string_lossy().len() > 260);
    let owned = prepare(&p, &d).unwrap();
    with_verified(&p.target, &owned, &d, false, |_, _| Ok(())).unwrap();
    for bad in [
        "../x",
        "a/../b",
        "NUL.txt",
        "aux",
        "COM¹",
        "report. ",
        "x:alternate",
        "a/./b",
        "a//b",
        "bad?",
    ] {
        assert_eq!(
            preview(&f.0.join(bad), false, &d).unwrap_err(),
            "UNSAFE_PATH",
            "{bad}"
        );
    }
    assert_eq!(
        preview(Path::new("relative"), false, &d).unwrap_err(),
        "UNSAFE_PATH"
    );
}
