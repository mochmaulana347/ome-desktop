fn main() {
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(
            tauri_build::AppManifest::new()
                .commands(&["set_always_on_top", "save_screenshot", "reset_session", "minimize_window"]),
        ),
    )
    .expect("gagal build tauri");
}
