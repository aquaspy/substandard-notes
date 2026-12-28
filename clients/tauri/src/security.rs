use std::{
    env,
    path::{Path, PathBuf},
    process::{Command, Stdio},
};

use url::{Host, Url};

pub fn is_loopback_host(url: &Url) -> bool {
    let Some(host) = url.host_str() else {
        return false;
    };
    if host.eq_ignore_ascii_case("localhost") {
        return true;
    }
    if host.to_ascii_lowercase().ends_with(".localhost") {
        return true;
    }
    match url.host() {
        Some(Host::Ipv4(address)) => address.is_loopback(),
        Some(Host::Ipv6(address)) => address.is_loopback(),
        _ => false,
    }
}

pub fn same_origin(a: &Url, b: &Url) -> bool {
    a.scheme() == b.scheme()
        && a.host().is_some()
        && a.host() == b.host()
        && a.port_or_known_default() == b.port_or_known_default()
}

pub fn may_open_externally(url: &Url) -> bool {
    match url.scheme() {
        "https" => url.host().is_some(),
        "http" => url.host().is_some() && is_loopback_host(url),
        "mailto" => true,
        _ => false,
    }
}

pub fn may_download(url: &Url) -> bool {
    matches!(url.scheme(), "http" | "https" | "blob" | "data")
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Sandbox {
    Forced,
    Unavailable(String),
}

pub fn sandbox_decision_for(
    platform: &str,
    appimage: Option<&str>,
    bwrap: Option<&Path>,
    probe: impl Fn() -> bool,
) -> Sandbox {
    if platform != "linux" {
        return Sandbox::Forced;
    }
    if appimage.is_some() {
        return Sandbox::Unavailable("AppImage breaks the WebKit bwrap path".to_owned());
    }
    if bwrap.is_none() {
        return Sandbox::Unavailable("bwrap not found in PATH".to_owned());
    }
    if !probe() {
        return Sandbox::Unavailable("bwrap sandbox probe failed".to_owned());
    }
    Sandbox::Forced
}

pub fn sandbox_decision() -> Sandbox {
    let platform = env::consts::OS;
    if platform != "linux" {
        return Sandbox::Forced;
    }
    let appimage = env::var("APPIMAGE").ok();
    let bwrap = find_in_path("bwrap");
    sandbox_decision_for(platform, appimage.as_deref(), bwrap.as_deref(), || {
        bwrap.as_deref().is_some_and(probe_bwrap)
    })
}

fn find_in_path(program: &str) -> Option<PathBuf> {
    let path = env::var_os("PATH")?;
    env::split_paths(&path)
        .map(|dir| dir.join(program))
        .find(|candidate| candidate.is_file())
}

fn probe_bwrap(path: &Path) -> bool {
    Command::new(path)
        .args([
            "--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "true",
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map(|status| status.success())
        .unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn url(input: &str) -> Url {
        Url::parse(input).unwrap()
    }

    #[test]
    fn same_origin_compares_scheme_host_and_port() {
        assert!(same_origin(
            &url("https://notes.example.com/a"),
            &url("https://notes.example.com:443/b?x=1#y")
        ));
        assert!(same_origin(
            &url("http://localhost:8080/a"),
            &url("http://localhost:8080/sub/b")
        ));
        assert!(!same_origin(
            &url("http://localhost:8080"),
            &url("https://localhost:8080")
        ));
        assert!(!same_origin(
            &url("http://localhost:8080"),
            &url("http://localhost:8081")
        ));
        assert!(!same_origin(
            &url("https://notes.example.com"),
            &url("https://evil.example.com")
        ));
        assert!(!same_origin(
            &url("about:blank"),
            &url("about:blank")
        ));
    }

    #[test]
    fn external_links_allow_https_and_loopback_http_and_mailto() {
        assert!(may_open_externally(&url("https://example.com/path")));
        assert!(may_open_externally(&url("http://localhost:8080")));
        assert!(may_open_externally(&url("http://sub.localhost")));
        assert!(may_open_externally(&url("http://127.0.0.1")));
        assert!(may_open_externally(&url("http://[::1]:8080")));
        assert!(may_open_externally(&url("mailto:help@example.com")));

        assert!(!may_open_externally(&url("http://example.com")));
        assert!(!may_open_externally(&url("http://192.168.1.20")));
        assert!(!may_open_externally(&url("file:///etc/passwd")));
        assert!(!may_open_externally(&url("javascript:alert(1)")));
        assert!(!may_open_externally(&url("tauri://localhost")));
        assert!(!may_open_externally(&url("about:blank")));
        assert!(!may_open_externally(&url("ftp://example.com/file")));
    }

    #[test]
    fn downloads_allow_http_https_blob_and_data_only() {
        assert!(may_download(&url("http://localhost:8080/export")));
        assert!(may_download(&url("https://notes.example.com/export")));
        assert!(may_download(&url("blob:https://notes.example.com/id")));
        assert!(may_download(&url("data:text/plain;base64,SGVsbG8=")));

        assert!(!may_download(&url("file:///etc/passwd")));
        assert!(!may_download(&url("javascript:alert(1)")));
        assert!(!may_download(&url("ftp://example.com/file")));
        assert!(!may_download(&url("tauri://localhost")));
        assert!(!may_download(&url("about:blank")));
    }

    #[test]
    fn sandbox_is_forced_on_non_linux_without_probing() {
        let probed = std::cell::Cell::new(false);
        let decision = sandbox_decision_for(
            "macos",
            Some("/tmp/app.AppImage"),
            None,
            || {
                probed.set(true);
                false
            },
        );
        assert_eq!(decision, Sandbox::Forced);
        assert!(!probed.get());
    }

    #[test]
    fn sandbox_refuses_appimage_on_linux() {
        let decision = sandbox_decision_for(
            "linux",
            Some("/tmp/app.AppImage"),
            Some(Path::new("/usr/bin/bwrap")),
            || true,
        );
        assert_eq!(
            decision,
            Sandbox::Unavailable("AppImage breaks the WebKit bwrap path".to_owned())
        );
    }

    #[test]
    fn sandbox_refuses_missing_bwrap_on_linux() {
        let decision = sandbox_decision_for("linux", None, None, || {
            panic!("probe must not run without bwrap")
        });
        assert!(matches!(decision, Sandbox::Unavailable(reason) if reason.contains("bwrap")));
    }

    #[test]
    fn sandbox_refuses_failed_probe_on_linux() {
        let decision = sandbox_decision_for(
            "linux",
            None,
            Some(Path::new("/usr/bin/bwrap")),
            || false,
        );
        assert!(matches!(decision, Sandbox::Unavailable(reason) if reason.contains("probe")));
    }

    #[test]
    fn sandbox_forces_on_linux_when_bwrap_probe_passes() {
        let decision = sandbox_decision_for(
            "linux",
            None,
            Some(Path::new("/usr/bin/bwrap")),
            || true,
        );
        assert_eq!(decision, Sandbox::Forced);
    }
}
