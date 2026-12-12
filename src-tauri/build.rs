fn main() {
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(
            tauri_build::AppManifest::new().commands(&[
                "set_always_on_top",
                "save_screenshot",
                "reset_session",
                "minimize_window",
                "get_identity",
                "get_settings",
                "save_settings",
                "rotate_fingerprint",
                "new_identity",
                "identity_patch",
                "set_proxy",
                "proxy_rotate",
                "wipe_data",
                "restart_app",
                "runtime_info",
            ]),
        ),
    )
    .expect("gagal build tauri");
}
