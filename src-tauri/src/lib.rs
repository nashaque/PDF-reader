mod access;
mod files;
mod guard;
#[cfg(target_os = "linux")]
mod pinch;
mod search;
mod zotero;

use access::{is_pdf, Access};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{DragDropEvent, Emitter, Manager, State, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_dialog::DialogExt;

/// Files named on the command line, waiting for the webview to ask for them.
struct Pending(Mutex<Vec<String>>);

const MAX_FOLDER_FILES: usize = 5000;

/// Runs disk work off the async threads, so a slow or network drive does not
/// hold up other requests.
async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> std::io::Result<T> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

// Dialog commands are async so that blocking does not happen on the UI thread.
#[tauri::command]
async fn pick_pdfs(app: tauri::AppHandle, multiple: bool) -> Vec<String> {
    let dialog = app.dialog().file().add_filter("PDF documents", &["pdf"]);
    let picked = if multiple {
        dialog.blocking_pick_files().unwrap_or_default()
    } else {
        dialog.blocking_pick_file().into_iter().collect()
    };
    app.state::<Access>()
        .grant(picked.into_iter().filter_map(|p| p.into_path().ok()))
}

fn collect_pdfs(dir: &Path, depth: u8, out: &mut Vec<PathBuf>) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        let Ok(kind) = entry.file_type() else { continue };
        let path = entry.path();
        if out.len() >= MAX_FOLDER_FILES || entry.file_name().to_string_lossy().starts_with('.') {
            continue;
        }
        // Symlinked directories are skipped, which also rules out cycles.
        if kind.is_dir() && depth > 0 {
            collect_pdfs(&path, depth - 1, out);
        } else if is_pdf(&path) && path.is_file() {
            out.push(path);
        }
    }
}

#[tauri::command]
async fn pick_folder(app: tauri::AppHandle) -> Result<Vec<String>, String> {
    let Some(dir) = app.dialog().file().blocking_pick_folder().and_then(|p| p.into_path().ok()) else {
        return Ok(Vec::new());
    };
    let found = blocking(move || {
        let mut found = Vec::new();
        collect_pdfs(&dir, 8, &mut found);
        found.sort();
        Ok(found)
    })
    .await?;
    Ok(app.state::<Access>().grant(found))
}

#[tauri::command]
async fn pick_save_path(app: tauri::AppHandle, default_name: String) -> Option<String> {
    let mut path = app
        .dialog()
        .file()
        .add_filter("PDF documents", &["pdf"])
        .set_file_name(default_name)
        .blocking_save_file()?
        .into_path()
        .ok()?;
    if !is_pdf(&path) {
        path = unused_path(&path, "pdf");
    }
    app.state::<Access>().grant([path]).pop()
}

/// Names for split output in a folder of the user's choice. Existing files are
/// never chosen, so nothing is overwritten without being asked about.
#[tauri::command]
async fn pick_outputs(app: tauri::AppHandle, base_name: String, count: usize) -> Vec<String> {
    let Some(dir) = app.dialog().file().blocking_pick_folder().and_then(|p| p.into_path().ok()) else {
        return Vec::new();
    };
    app.state::<Access>().grant(output_paths(&dir, &base_name, count.min(MAX_FOLDER_FILES)))
}

fn output_paths(dir: &Path, base: &str, count: usize) -> Vec<PathBuf> {
    // The name comes from the webview: keep it a single path component.
    let base: String = base.chars().map(|c| if "/\\:*?\"<>|".contains(c) { '_' } else { c }).collect();
    (1..)
        .map(|i| dir.join(format!("{base}-{i}.pdf")))
        .filter(|p| !p.exists())
        .take(count)
        .collect()
}

/// Writes exported notes. The dialog is opened here, so the webview never
/// chooses where a non-PDF file goes.
#[tauri::command]
async fn export_text(app: tauri::AppHandle, default_name: String, text: String) -> Result<bool, String> {
    let chosen = app
        .dialog()
        .file()
        .add_filter("Text", &["txt", "md"])
        .set_file_name(&default_name)
        .blocking_save_file()
        .and_then(|p| p.into_path().ok());
    let Some(path) = chosen else { return Ok(false) };
    let is_text = path.extension().is_some_and(|e| e.eq_ignore_ascii_case("txt") || e.eq_ignore_ascii_case("md"));
    let path = if is_text { path } else { unused_path(&path, "txt") };
    blocking(move || files::write_atomic(&path, text.as_bytes())).await?;
    Ok(true)
}

/// The chosen name with an extension added, numbered if that file already exists,
/// because the dialog only asked about the name as typed.
fn unused_path(chosen: &Path, extension: &str) -> PathBuf {
    let name = chosen.file_name().unwrap_or_default().to_string_lossy();
    (0..)
        .map(|i| {
            let suffix = if i == 0 { String::new() } else { format!("-{i}") };
            chosen.with_file_name(format!("{name}{suffix}.{extension}"))
        })
        .find(|p| !p.exists())
        .expect("an unused name")
}

#[tauri::command]
async fn read_file(path: String, access: State<'_, Access>) -> Result<Response, String> {
    let path = access.check(&path)?;
    blocking(move || std::fs::read(path)).await.map(Response::new)
}

/// Lets the viewer fetch only the parts of a large file it is about to show.
#[tauri::command]
async fn read_range(path: String, offset: u64, length: usize, access: State<'_, Access>) -> Result<Response, String> {
    let path = access.check(&path)?;
    blocking(move || files::read_range(&path, offset, length)).await.map(Response::new)
}

#[tauri::command]
async fn stat_file(path: String, access: State<'_, Access>) -> Result<Option<files::Stamp>, String> {
    let path = access.check(&path)?;
    blocking(move || Ok(files::stamp(&path))).await
}

/// The PDF bytes travel as the raw request body and the path in a header.
#[tauri::command]
async fn write_file(request: Request<'_>, access: State<'_, Access>) -> Result<files::Stamp, String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected binary data".into());
    };
    let encoded = request
        .headers()
        .get("path")
        .and_then(|v| v.to_str().ok())
        .ok_or("missing path")?;
    let decoded = percent_encoding::percent_decode_str(encoded)
        .decode_utf8()
        .map_err(|e| e.to_string())?;
    let path = access.check(&decoded)?;
    // The bytes are borrowed from the request, so rather than copy a whole PDF to
    // another thread, this one is handed over to blocking work for the duration.
    tokio::task::block_in_place(|| {
        files::write_atomic(&path, bytes).map_err(|e| e.to_string())?;
        files::stamp(&path).ok_or_else(|| "the file disappeared after writing".into())
    })
}

/// `window.print()` does nothing in WebKitGTK, so printing goes through the
/// webview itself.
#[tauri::command]
fn print_page(window: tauri::WebviewWindow) -> Result<(), String> {
    window.print().map_err(|e| e.to_string())
}

/// Opens the user's browser on one of three search sites. Only the site's name
/// and the words come from the webview; the address is made here.
#[tauri::command]
async fn open_search(site: String, text: String) -> Result<(), String> {
    let url = search::address(&site, &text).ok_or("Unknown search site")?;
    tauri_plugin_opener::open_url(url, None::<&str>).map_err(|e| e.to_string())
}

/// What the Zotero app on this computer holds, with access to its PDFs.
#[tauri::command]
async fn zotero_library(access: State<'_, Access>) -> Result<zotero::Library, String> {
    let mut library = tauri::async_runtime::spawn_blocking(|| zotero::read(zotero::ADDRESS))
        .await
        .map_err(|e| e.to_string())??;
    let granted: std::collections::HashSet<String> =
        access.grant(library.items.iter().map(|i| PathBuf::from(&i.path))).into_iter().collect();
    library.items.retain(|i| granted.contains(&i.path));
    Ok(library)
}

#[tauri::command]
fn take_pending_files(pending: State<'_, Pending>) -> Vec<String> {
    std::mem::take(&mut pending.0.lock().unwrap())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Must be the first plugin. Two processes would overwrite each
        // other's file grants.
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            let paths = args.into_iter().skip(1).map(|a| Path::new(&cwd).join(a));
            let granted = app.state::<Access>().grant(paths.filter(|p| p.is_file()));
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
                if !granted.is_empty() {
                    let _ = window.emit("open-files", granted);
                }
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let data = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data)?;
            let access = Access::load(data.join("granted-files.json"));
            let cwd = std::env::current_dir().unwrap_or_default();
            let args = std::env::args_os().skip(1).map(|a| cwd.join(a));
            let pending = access.grant(args.filter(|p| p.is_file()));
            app.manage(access);
            app.manage(Pending(Mutex::new(pending)));
            // Made here rather than from the configuration, to add the refusals.
            let window = WebviewWindowBuilder::from_config(app.handle(), &app.config().app.windows[0])?
                .on_permission_request(|_, kind| guard::answer(kind))
                .on_navigation(guard::may_navigate)
                .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
                .build()?;
            #[cfg(target_os = "linux")]
            {
                guard::without_recording(&window)?;
                pinch::listen(&window)?;
            }
            #[cfg(not(target_os = "linux"))]
            let _ = window;
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::DragDrop(DragDropEvent::Drop { paths, .. }) = event {
                let granted = window.state::<Access>().grant(paths.iter().cloned());
                if !granted.is_empty() {
                    let _ = window.emit("files-dropped", granted);
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            pick_pdfs,
            pick_folder,
            pick_save_path,
            pick_outputs,
            read_file,
            read_range,
            export_text,
            write_file,
            stat_file,
            take_pending_files,
            print_page,
            open_search,
            zotero_library
        ])
        .run(tauri::generate_context!())
        .expect("error while running the application");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn split_outputs_stay_in_the_folder_and_skip_existing_files() {
        let dir = std::env::temp_dir().join(format!("pdfr-split-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join(".._x-1.pdf"), b"keep").unwrap();
        let paths = output_paths(&dir, "../x", 2);
        assert_eq!(paths, [dir.join(".._x-2.pdf"), dir.join(".._x-3.pdf")]);
        // A name typed without ".pdf" never lands on a file nobody was asked about.
        std::fs::write(dir.join("paper.pdf"), b"keep").unwrap();
        assert_eq!(unused_path(&dir.join("paper"), "pdf"), dir.join("paper-1.pdf"));
        std::fs::remove_dir_all(dir).unwrap();
    }
}
