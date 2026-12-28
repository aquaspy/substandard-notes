use std::{
    env, fs,
    path::PathBuf,
    sync::Once,
    time::Instant,
};

use tauri::{
    webview::{PageLoadEvent, WebviewWindowBuilder},
    WebviewUrl,
};

const DEFAULT_SERVER: &str = "http://localhost:8080";
const CONFIG_APP_DIR: &str = "substandard-notes-desktop";

fn config_path() -> Option<PathBuf> {
    dirs::config_dir().map(|dir| dir.join(CONFIG_APP_DIR).join("config.json"))
}

fn read_config_url() -> Option<String> {
    let path = config_path()?;
    let text = fs::read_to_string(path).ok()?;
    let value: serde_json::Value = serde_json::from_str(&text).ok()?;
    value
        .get("serverUrl")
        .and_then(|url| url.as_str())
        .map(str::to_owned)
}

fn persist_default(url: &str) {
    let Some(path) = config_path() else {
        return;
    };
    if path.exists() {
        return;
    }
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let body = format!("{{\n  \"serverUrl\": \"{url}\"\n}}\n");
    let _ = fs::write(path, body);
}

/// Resolution order: --server flag, SUBSTANDARD_NOTES_SERVER, config file, default.
fn resolve_server_url() -> String {
    let mut args = env::args().skip(1);
    while let Some(arg) = args.next() {
        if arg == "--server" {
            if let Some(value) = args.next() {
                return value;
            }
        }
        if let Some(value) = arg.strip_prefix("--server=") {
            return value.to_owned();
        }
    }
    if let Ok(value) = env::var("SUBSTANDARD_NOTES_SERVER") {
        if !value.is_empty() {
            return value;
        }
    }
    if let Some(value) = read_config_url() {
        return value;
    }
    persist_default(DEFAULT_SERVER);
    DEFAULT_SERVER.to_owned()
}

fn main() {
    let started = Instant::now();
    let server_url = resolve_server_url();
    let measure = env::var("SUBSTANDARD_NOTES_MEASURE").is_ok();
    let reported = Once::new();

    tauri::Builder::default()
        .setup(move |app| {
            let target = match server_url.parse() {
                Ok(url) => url,
                Err(error) => {
                    eprintln!("invalid server URL {server_url}: {error}");
                    return Ok(());
                }
            };

            let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::External(target))
                .title("Substandard Notes")
                .inner_size(1280.0, 800.0)
                .min_inner_size(720.0, 480.0)
                .on_page_load(move |_window, payload| {
                    if payload.event() != PageLoadEvent::Finished {
                        return;
                    }
                    if measure {
                        reported.call_once(|| {
                            println!("READY {} ms", started.elapsed().as_millis());
                        });
                    }
                })
                .build()?;

            window.set_focus().ok();
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("failed to run Substandard Notes desktop");
}
