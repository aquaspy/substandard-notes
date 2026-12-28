use std::{
    env, fmt, fs,
    io::{self, Write},
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};
use url::Url;

use crate::security::is_loopback_host;

pub const DEFAULT_SERVER: &str = "https://substandardnotes.com";
const CONFIG_APP_DIR: &str = "substandard-notes-desktop";

/// Raw on-disk config shape. Parsed once at the boundary into an [`Endpoint`].
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ServerConfig {
    #[serde(rename = "serverUrl")]
    pub server_url: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Exposure {
    Loopback,
    Remote,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Endpoint {
    pub url: Url,
    pub exposure: Exposure,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ConfigError {
    UnparseableUrl(String),
    EmptyHost,
    CredentialsInUrl,
    UnsupportedScheme(String),
    InsecureRemoteHttp,
    InvalidArguments(String),
    ConfigFile(String),
    Io(String),
}

impl fmt::Display for ConfigError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::UnparseableUrl(reason) => write!(f, "server URL could not be parsed: {reason}"),
            Self::EmptyHost => write!(f, "server URL has no host"),
            Self::CredentialsInUrl => write!(f, "server URL must not contain credentials"),
            Self::UnsupportedScheme(scheme) => write!(
                f,
                "unsupported server URL scheme {scheme:?}; only http and https are allowed"
            ),
            Self::InsecureRemoteHttp => {
                write!(f, "plain http is only allowed for loopback servers; use https for remote servers")
            }
            Self::InvalidArguments(message) => write!(f, "invalid arguments: {message}"),
            Self::ConfigFile(message) => write!(f, "invalid config file: {message}"),
            Self::Io(message) => write!(f, "config I/O error: {message}"),
        }
    }
}

impl std::error::Error for ConfigError {}

impl Endpoint {
    /// The only constructor. Validates scheme, credentials, host and transport security.
    pub fn parse(input: &str) -> Result<Self, ConfigError> {
        let url = Url::parse(input).map_err(|error| match error {
            url::ParseError::EmptyHost => ConfigError::EmptyHost,
            other => ConfigError::UnparseableUrl(other.to_string()),
        })?;

        match url.scheme() {
            "http" | "https" => {}
            other => return Err(ConfigError::UnsupportedScheme(other.to_owned())),
        }

        if !url.username().is_empty() || url.password().is_some() {
            return Err(ConfigError::CredentialsInUrl);
        }

        if url.host_str().is_none_or(str::is_empty) {
            return Err(ConfigError::EmptyHost);
        }

        let exposure = if is_loopback_host(&url) {
            Exposure::Loopback
        } else {
            Exposure::Remote
        };

        if exposure == Exposure::Remote && url.scheme() == "http" {
            return Err(ConfigError::InsecureRemoteHttp);
        }

        Ok(Self { url, exposure })
    }
}

pub fn config_path() -> Option<PathBuf> {
    dirs::config_dir().map(|dir| dir.join(CONFIG_APP_DIR).join("config.json"))
}

fn server_from_args<I>(args: I) -> Result<Option<String>, ConfigError>
where
    I: IntoIterator<Item = String>,
{
    let mut args = args.into_iter();
    while let Some(arg) = args.next() {
        if arg == "--server" {
            return match args.next() {
                Some(value) => Ok(Some(value)),
                None => Err(ConfigError::InvalidArguments(
                    "--server requires a URL".to_owned(),
                )),
            };
        }
        if let Some(value) = arg.strip_prefix("--server=") {
            return Ok(Some(value.to_owned()));
        }
    }
    Ok(None)
}

/// Resolution order: --server flag, SUBSTANDARD_NOTES_SERVER, config file, default.
pub fn resolve_endpoint() -> Result<Endpoint, ConfigError> {
    if let Some(raw) = server_from_args(env::args().skip(1))? {
        return Endpoint::parse(&raw);
    }

    if let Ok(raw) = env::var("SUBSTANDARD_NOTES_SERVER") {
        if !raw.is_empty() {
            return Endpoint::parse(&raw);
        }
    }

    if let Some(path) = config_path() {
        match read_config(&path)? {
            Some(config) => return Endpoint::parse(&config.server_url),
            None => {
                if let Err(error) = persist_default(&path, DEFAULT_SERVER) {
                    eprintln!(
                        "warning: could not write default config to {}: {error}",
                        path.display()
                    );
                }
            }
        }
    }

    Endpoint::parse(DEFAULT_SERVER)
}

fn read_config(path: &Path) -> Result<Option<ServerConfig>, ConfigError> {
    if !path.exists() {
        return Ok(None);
    }
    let text = fs::read_to_string(path).map_err(|error| ConfigError::Io(error.to_string()))?;
    serde_json::from_str(&text)
        .map(Some)
        .map_err(|error| ConfigError::ConfigFile(error.to_string()))
}

fn persist_default(path: &Path, url: &str) -> Result<(), ConfigError> {
    if path.exists() {
        return Ok(());
    }
    let config = ServerConfig {
        server_url: url.to_owned(),
    };
    let mut body = serde_json::to_string_pretty(&config)
        .map_err(|error| ConfigError::ConfigFile(error.to_string()))?;
    body.push('\n');
    write_atomic(path, &body).map_err(|error| ConfigError::Io(error.to_string()))
}

fn write_atomic(path: &Path, body: &str) -> io::Result<()> {
    let parent = path.parent().ok_or_else(|| {
        io::Error::new(io::ErrorKind::InvalidInput, "config path has no parent directory")
    })?;
    create_private_dir(parent)?;

    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_nanos())
        .unwrap_or(0);
    let temp = parent.join(format!(".config.json.tmp.{}.{nonce}", std::process::id()));

    let result = (|| {
        let mut options = fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = options.open(&temp)?;
        file.write_all(body.as_bytes())?;
        file.sync_all()?;
        fs::rename(&temp, path)?;
        Ok(())
    })();

    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    result
}

fn create_private_dir(dir: &Path) -> io::Result<()> {
    let mut builder = fs::DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.create(dir)?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = fs::metadata(dir)?.permissions().mode() & 0o777;
        if mode != 0o700 {
            fs::set_permissions(dir, fs::Permissions::from_mode(0o700))?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_server_is_an_https_remote_endpoint() {
        let endpoint = Endpoint::parse(DEFAULT_SERVER).unwrap();
        assert_eq!(endpoint.url.as_str(), "https://substandardnotes.com/");
        assert_eq!(endpoint.exposure, Exposure::Remote);
    }

    #[test]
    fn accepts_https_remote() {
        let endpoint = Endpoint::parse("https://notes.example.com").unwrap();
        assert_eq!(endpoint.exposure, Exposure::Remote);
        assert_eq!(endpoint.url.as_str(), "https://notes.example.com/");
    }

    #[test]
    fn accepts_https_remote_with_subpath_query_and_fragment() {
        let endpoint =
            Endpoint::parse("https://notes.example.com/notes/app?view=all#top").unwrap();
        assert_eq!(endpoint.exposure, Exposure::Remote);
        assert_eq!(endpoint.url.path(), "/notes/app");
        assert_eq!(endpoint.url.query(), Some("view=all"));
        assert_eq!(endpoint.url.fragment(), Some("top"));
    }

    #[test]
    fn accepts_http_loopback_names_and_addresses() {
        for input in [
            "http://localhost:8080",
            "http://LOCALHOST:8080",
            "http://app.localhost:8080",
            "http://127.0.0.1:8080",
            "http://127.0.0.2:8080",
            "http://[::1]:8080",
        ] {
            let endpoint = Endpoint::parse(input).unwrap();
            assert_eq!(endpoint.exposure, Exposure::Loopback, "{input}");
        }
    }

    #[test]
    fn accepts_https_loopback() {
        let endpoint = Endpoint::parse("https://localhost:8443/notes").unwrap();
        assert_eq!(endpoint.exposure, Exposure::Loopback);
        assert_eq!(endpoint.url.path(), "/notes");
    }

    #[test]
    fn accepts_http_loopback_with_subpath() {
        let endpoint = Endpoint::parse("http://localhost:8080/sub/path/?x=1#frag").unwrap();
        assert_eq!(endpoint.exposure, Exposure::Loopback);
        assert_eq!(endpoint.url.path(), "/sub/path/");
    }

    #[test]
    fn rejects_http_remote() {
        assert_eq!(
            Endpoint::parse("http://notes.example.com"),
            Err(ConfigError::InsecureRemoteHttp)
        );
        assert_eq!(
            Endpoint::parse("http://192.168.1.20:8080"),
            Err(ConfigError::InsecureRemoteHttp)
        );
    }

    #[test]
    fn rejects_file_and_javascript_schemes() {
        assert_eq!(
            Endpoint::parse("file:///etc/passwd"),
            Err(ConfigError::UnsupportedScheme("file".to_owned()))
        );
        assert_eq!(
            Endpoint::parse("javascript:alert(1)"),
            Err(ConfigError::UnsupportedScheme("javascript".to_owned()))
        );
        assert_eq!(
            Endpoint::parse("tauri://localhost"),
            Err(ConfigError::UnsupportedScheme("tauri".to_owned()))
        );
    }

    #[test]
    fn rejects_credentials_in_url() {
        assert_eq!(
            Endpoint::parse("https://user:pass@notes.example.com"),
            Err(ConfigError::CredentialsInUrl)
        );
        assert_eq!(
            Endpoint::parse("http://user@localhost:8080"),
            Err(ConfigError::CredentialsInUrl)
        );
        assert_eq!(
            Endpoint::parse("https://:pass@notes.example.com"),
            Err(ConfigError::CredentialsInUrl)
        );
    }

    #[test]
    fn rejects_empty_host() {
        assert_eq!(Endpoint::parse("https://"), Err(ConfigError::EmptyHost));
        assert_eq!(Endpoint::parse("http://"), Err(ConfigError::EmptyHost));
        assert_eq!(Endpoint::parse("http://:8080"), Err(ConfigError::EmptyHost));
    }

    #[test]
    fn rejects_unparseable_url() {
        assert!(matches!(
            Endpoint::parse("not a url"),
            Err(ConfigError::UnparseableUrl(_))
        ));
        assert!(matches!(
            Endpoint::parse(""),
            Err(ConfigError::UnparseableUrl(_))
        ));
        assert!(matches!(
            Endpoint::parse("https://exa mple.com"),
            Err(ConfigError::UnparseableUrl(_))
        ));
    }

    #[test]
    fn parses_server_config_raw_json() {
        let config: ServerConfig = serde_json::from_str(r#"{"serverUrl": "https://notes.example.com"}"#).unwrap();
        assert_eq!(config.server_url, "https://notes.example.com");
    }

    #[test]
    fn argument_forms() {
        let args = |list: &[&str]| list.iter().map(|s| (*s).to_owned()).collect::<Vec<_>>();
        assert_eq!(
            server_from_args(args(&["--server", "https://a.example"])).unwrap(),
            Some("https://a.example".to_owned())
        );
        assert_eq!(
            server_from_args(args(&["--server=https://b.example"])).unwrap(),
            Some("https://b.example".to_owned())
        );
        assert_eq!(server_from_args(args(&["--other"])).unwrap(), None);
        assert!(matches!(
            server_from_args(args(&["--server"])),
            Err(ConfigError::InvalidArguments(_))
        ));
    }

    #[cfg(unix)]
    #[test]
    fn atomic_write_creates_private_dir_and_file() {
        use std::os::unix::fs::PermissionsExt;

        let root = env::temp_dir().join(format!(
            "substandard-notes-config-test-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let dir = root.join("substandard-notes-desktop");
        let path = dir.join("config.json");

        persist_default(&path, "http://localhost:8080").unwrap();

        let dir_mode = fs::metadata(&dir).unwrap().permissions().mode() & 0o777;
        let file_mode = fs::metadata(&path).unwrap().permissions().mode() & 0o777;
        assert_eq!(dir_mode, 0o700);
        assert_eq!(file_mode, 0o600);

        let config = read_config(&path).unwrap().unwrap();
        assert_eq!(config.server_url, "http://localhost:8080");

        let entries: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .map(|entry| entry.unwrap().file_name())
            .collect();
        assert_eq!(entries, vec![std::ffi::OsString::from("config.json")]);

        let _ = fs::remove_dir_all(&root);
    }
}
