//! Real filesystem checks on the configured Windows TEMP drive, not GUI automation.
//! All commands and mutations use a unique, exclusively created fixture directory.
use super::picker_dos_path;
use crate::storage::directory;
use std::{
    fs,
    path::{Path, PathBuf},
    process::Command,
};
use uuid::Uuid;

struct Fixture(PathBuf);
impl Fixture {
    fn new() -> Self {
        let temp = std::env::temp_dir();
        let p = Path::new(picker_dos_path(temp.to_str().unwrap()).unwrap())
            .join(format!("orbit-picker-{}", Uuid::new_v4()));
        fs::create_dir(&p).unwrap();
        Self(p)
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        // Rust's Windows remove_dir_all removes links themselves, not their targets.
        fs::remove_dir_all(&self.0).expect("clean the isolated picker fixture");
    }
}

#[test]
fn short_and_long_chinese_picker_spellings_resolve_one_owned_directory() {
    let f = Fixture::new();
    let default = f.0.join("isolated-default");
    let short = f.0.join("学期 资料");
    fs::create_dir(&short).unwrap();
    let mut long = short.clone();
    // Count UTF-16, not UTF-8 bytes. Multiple ordinary, bounded components,
    // as in the reported 302-character path.
    while long.to_str().unwrap().encode_utf16().count() < 302 {
        long.push("本地验收 学期资料 2027");
    }
    fs::create_dir_all(&long).unwrap();
    for path in [&short, &long] {
        let dos = path.to_str().unwrap();
        let extended = format!(r"\\?\{dos}");
        let expected = path.join("ORBIT Data");
        let plan = |raw: &str| {
            let picked = Path::new(picker_dos_path(raw).unwrap());
            directory::preview(picked, false, &default).unwrap()
        };
        let plain = plan(dos);
        let prefixed = plan(&extended);
        assert!(plain.target == expected && prefixed.target == expected);
        assert!(plain.volume_id == prefixed.volume_id);
        assert!(!plain.reusable && !prefixed.reusable && !expected.exists());
        let owned = directory::prepare(&prefixed, &default).unwrap();
        assert!(plan(dos).matches_owned(&owned));
        directory::with_verified(&expected, &owned, &default, false, |_, _| Ok(())).unwrap();
        assert!(directory::CHILDREN
            .iter()
            .all(|child| expected.join(child).is_dir()));
        assert!(!expected.join("ORBIT Data").exists());
    }
}

#[test]
fn native_picker_rejects_directory_junction_in_both_spellings_without_writes() {
    let f = Fixture::new();
    let default = f.0.join("isolated-default");
    let target = f.0.join("source");
    let nested = target.join("safe");
    fs::create_dir_all(&nested).unwrap();
    let sentinel = nested.join("sentinel");
    fs::write(&sentinel, b"unchanged").unwrap();
    // mklink /J does not require Developer Mode, elevation or symlink privilege.
    // Both arguments are static fixture-local names; never interpolate a path.
    let cmd = PathBuf::from(std::env::var_os("SystemRoot").unwrap()).join("System32/cmd.exe");
    let made = Command::new(cmd)
        .args(["/D", "/C", "mklink", "/J", "junction", "source"])
        .current_dir(&f.0)
        .output()
        .unwrap();
    assert!(
        made.status.success(),
        "could not create fixture directory junction"
    );
    let junction = f.0.join("junction");
    for selected in [junction.clone(), junction.join("safe")] {
        let dos = selected.to_str().unwrap();
        let extended = format!(r"\\?\{dos}");
        for raw in [dos, extended.as_str()] {
            let picked = Path::new(picker_dos_path(raw).unwrap());
            assert!(matches!(
                directory::preview(picked, false, &default),
                Err("UNSAFE_PATH")
            ));
        }
    }
    assert_eq!(fs::read(&sentinel).unwrap(), b"unchanged");
    assert!(!target.join("ORBIT Data").exists() && !nested.join("ORBIT Data").exists());
    fs::remove_dir(&junction).unwrap(); // unlink the junction itself, never its target
    assert!(sentinel.is_file());
}
