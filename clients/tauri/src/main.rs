mod config;
mod security;

use std::{
    env,
    path::{Path, PathBuf},
    sync::Once,
    time::Instant,
};

use tauri::{
    webview::{DownloadEvent, NewWindowResponse, PageLoadEvent, WebviewWindowBuilder},
    WebviewUrl,
};
use url::Url;

use config::Endpoint;
use security::Sandbox;

enum Navigation {
    Allow,
    External,
    Deny,
}

fn classify_navigation(url: &Url, origin: &Url) -> Navigation {
    if url.as_str() == "about:blank" || security::same_origin(url, origin) {
        Navigation::Allow
    } else if security::may_open_externally(url) {
        Navigation::External
    } else {
        Navigation::Deny
    }
}

fn sanitize_file_name(raw: &str) -> Option<String> {
    let name = raw.rsplit(['/', '\\']).next().unwrap_or(raw);
    if name.is_empty() || name == "." || name == ".." {
        return None;
    }
    // A colon makes the name drive-relative on Windows, so `join` would drop the downloads dir.
    if name
        .chars()
        .any(|character| character.is_control() || character == ':')
    {
        return None;
    }
    Some(name.to_owned())
}

fn download_destination(url: &Url, current: &Path) -> Option<PathBuf> {
    let downloads = dirs::download_dir()?;
    download_destination_in(url, current, &downloads)
}

fn download_destination_in(url: &Url, current: &Path, downloads: &Path) -> Option<PathBuf> {
    if !security::may_download(url) {
        return None;
    }
    // Prefer the engine's name: it carries `a.download` and Content-Disposition, so exports keep their name.
    let from_current = current
        .file_name()
        .and_then(|name| name.to_str())
        .and_then(sanitize_file_name);
    let from_url = url
        .path_segments()
        .and_then(|mut segments| segments.next_back())
        .and_then(sanitize_file_name);
    let name = from_current.or(from_url)?;
    Some(downloads.join(name))
}

fn main() {
    let started = Instant::now();
    let measure = env::var_os("SUBSTANDARD_NOTES_MEASURE").is_some();
    let reported = Once::new();

    let Endpoint { url: server_url, .. } = match config::resolve_endpoint() {
        Ok(endpoint) => endpoint,
        Err(error) => {
            eprintln!("configuration error: {error}");
            std::process::exit(2);
        }
    };

    match security::sandbox_decision() {
        Sandbox::Forced => {
            env::set_var("WEBKIT_FORCE_SANDBOX", "1");
        }
        Sandbox::Unavailable(reason) => {
            let allow_unsandboxed =
                env::var("SUBSTANDARD_NOTES_ALLOW_UNSANDBOXED").as_deref() == Ok("1");
            if !allow_unsandboxed {
                eprintln!("refusing to start: WebKit sandbox unavailable: {reason}");
                eprintln!(
                    "set SUBSTANDARD_NOTES_ALLOW_UNSANDBOXED=1 to run without the WebKit sandbox"
                );
                std::process::exit(1);
            }
            env::remove_var("WEBKIT_FORCE_SANDBOX");
            eprintln!("WARNING: running WITHOUT the WebKit sandbox: {reason}");
            eprintln!("WARNING: untrusted web content is not isolated by bwrap");
        }
    }

    let origin_nav = server_url.clone();
    let origin_new = server_url.clone();

    tauri::Builder::default()
        .setup(move |app| {
            let window = WebviewWindowBuilder::new(
                app,
                "main",
                WebviewUrl::External(server_url.clone()),
            )
            .title("Substandard Notes")
            .inner_size(1280.0, 800.0)
            .min_inner_size(720.0, 480.0)
            .on_navigation(move |url| match classify_navigation(url, &origin_nav) {
                Navigation::Allow => true,
                Navigation::External => {
                    let _ = open::that(url.as_str());
                    false
                }
                Navigation::Deny => false,
            })
            .on_new_window(move |url, _features| {
                if matches!(
                    classify_navigation(&url, &origin_new),
                    Navigation::External
                ) {
                    let _ = open::that(url.as_str());
                }
                NewWindowResponse::Deny
            })
            .on_download(|_webview, event| match event {
                DownloadEvent::Requested { url, destination } => {
                    match download_destination(&url, destination) {
                        Some(target) => {
                            *destination = target;
                            true
                        }
                        None => false,
                    }
                }
                _ => true,
            })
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn navigation_allows_origin_and_about_blank() {
        let origin = Url::parse("https://notes.example.com/app").unwrap();
        assert!(matches!(
            classify_navigation(&Url::parse("https://notes.example.com/other").unwrap(), &origin),
            Navigation::Allow
        ));
        assert!(matches!(
            classify_navigation(&Url::parse("about:blank").unwrap(), &origin),
            Navigation::Allow
        ));
    }

    #[test]
    fn navigation_opens_allowed_external_links_only() {
        let origin = Url::parse("https://notes.example.com").unwrap();
        assert!(matches!(
            classify_navigation(&Url::parse("https://example.org").unwrap(), &origin),
            Navigation::External
        ));
        assert!(matches!(
            classify_navigation(&Url::parse("mailto:help@example.com").unwrap(), &origin),
            Navigation::External
        ));
        assert!(matches!(
            classify_navigation(&Url::parse("http://example.org").unwrap(), &origin),
            Navigation::Deny
        ));
        assert!(matches!(
            classify_navigation(&Url::parse("file:///etc/passwd").unwrap(), &origin),
            Navigation::Deny
        ));
        assert!(matches!(
            classify_navigation(&Url::parse("javascript:alert(1)").unwrap(), &origin),
            Navigation::Deny
        ));
        assert!(matches!(
            classify_navigation(&Url::parse("tauri://localhost").unwrap(), &origin),
            Navigation::Deny
        ));
    }

    #[test]
    fn file_names_strip_directories_and_reject_dangerous_names() {
        assert_eq!(sanitize_file_name("export.zip").as_deref(), Some("export.zip"));
        assert_eq!(
            sanitize_file_name("../../etc/passwd").as_deref(),
            Some("passwd")
        );
        assert_eq!(
            sanitize_file_name("C:\\Users\\me\\notes.json").as_deref(),
            Some("notes.json")
        );
        assert_eq!(sanitize_file_name(""), None);
        assert_eq!(sanitize_file_name("dir/"), None);
        assert_eq!(sanitize_file_name(".."), None);
        assert_eq!(sanitize_file_name("."), None);
        assert_eq!(sanitize_file_name("C:evil.zip"), None);
        assert_eq!(sanitize_file_name("notes\u{0}.json"), None);
    }

    #[test]
    fn download_destination_prefers_the_engine_name_and_falls_back_to_the_url() {
        let downloads = Path::new("/tmp/downloads");
        let url = Url::parse("https://notes.example.com/files/../../export.zip").unwrap();
        let target = download_destination_in(&url, Path::new("/tmp/suggested.bin"), downloads).unwrap();
        assert_eq!(target.file_name().and_then(|n| n.to_str()), Some("suggested.bin"));
        assert_eq!(target.parent(), Some(downloads));

        let url = Url::parse("https://notes.example.com/files/../../export.zip").unwrap();
        let target = download_destination_in(&url, Path::new("/"), downloads).unwrap();
        assert_eq!(target.file_name().and_then(|n| n.to_str()), Some("export.zip"));

        let url = Url::parse("javascript:alert(1)").unwrap();
        assert_eq!(download_destination_in(&url, Path::new("/tmp/suggested.bin"), downloads), None);
    }
}
