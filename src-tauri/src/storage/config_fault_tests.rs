//! Synthetic I/O failures at production stage boundaries, not native disk/ACL/power tests.
use super::*;

#[test]
fn pre_publish_failures_preserve_old_bytes_post_publish_readback_is_uncertain() {
    let root = std::env::temp_dir().join(format!("orbit-config-fault-{}", Uuid::new_v4()));
    fs::create_dir(&root).unwrap();
    let store = Store {
        root: root.join("conf"),
    };
    let guard = store.lock(true).unwrap();
    let baseline = Config::new(
        Mode::Custom,
        root.join("ORBIT Data"),
        Owned {
            directory_id: Uuid::new_v4().to_string(),
            volume_id: if cfg!(windows) {
                Uuid::new_v4().to_string()
            } else {
                "fixture-local".into()
            },
            file_id: "b".repeat(if cfg!(windows) { 48 } else { 32 }),
        },
    );
    store.write(&guard, None, &baseline, parse).unwrap();
    let old = store.active().unwrap().unwrap();
    // Prepare the compatible backup so faults below target the active-file publication itself.
    store.write(&guard, Some(&old), &baseline, parse).unwrap();
    let mut next = baseline.clone();
    next.revision = Uuid::new_v4().to_string();
    let unrelated = store.root.join(".pending-unrelated");
    fs::write(&unrelated, b"do not inspect or clean").unwrap();
    let (denied, full, interrupted) = if cfg!(windows) {
        (5, 112, 995)
    } else {
        (13, 28, 4)
    };
    for (stage, os, stable) in [
        (Phase::Create, denied, "CONFIG_SAVE_FAILED"),
        (Phase::Write, full, "CONFIG_SAVE_FAILED"),
        (Phase::Flush, interrupted, "CONFIG_SAVE_FAILED"),
        (Phase::DestinationCheck, denied, "CONFIG_UNAVAILABLE"),
        (Phase::Publish, denied, "CONFIG_SAVE_FAILED"),
    ] {
        FAIL_NEXT.with(|f| f.set(Some((stage, os))));
        assert_eq!(store.write(&guard, Some(&old), &next, parse), Err(stable));
        assert_eq!(last_diagnostic(), Some((stage, Some(os))));
        assert_eq!(store.active().unwrap().as_ref(), Some(&old));
        assert_eq!(store.previous().unwrap().as_ref(), Some(&old));
    }
    FAIL_NEXT.with(|f| f.set(Some((Phase::Readback, denied))));
    assert_eq!(
        store.write(&guard, Some(&old), &next, parse),
        Err("CONFIG_READBACK_FAILED")
    );
    assert_eq!(last_diagnostic(), Some((Phase::Readback, Some(denied))));
    assert_eq!(
        store.write(&guard, Some(&old), &next, parse),
        Err("CONFIG_CHANGED")
    );
    drop(guard);
    // A fresh open can recover the complete new configuration, not a blind rollback/replay.
    assert_eq!(
        store.active().unwrap().unwrap(),
        serde_json::to_vec_pretty(&next).unwrap()
    );
    assert_eq!(store.previous().unwrap().as_ref(), Some(&old));
    assert_eq!(fs::read(&unrelated).unwrap(), b"do not inspect or clean");
    fs::remove_dir_all(root).unwrap();
}
