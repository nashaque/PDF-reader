fn main() {
    // Listing the app's commands makes them subject to the capability file.
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "pick_pdfs",
            "pick_folder",
            "pick_save_path",
            "pick_outputs",
            "read_file",
            "read_range",
            "export_text",
            "write_file",
            "stat_file",
            "take_pending_files",
            "print_page",
            "open_search",
            "zotero_library",
        ]),
    ))
    .expect("tauri build script failed");
}
