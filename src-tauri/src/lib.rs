pub mod security;

use rayon::prelude::*;
use serde::Serialize;
use std::path::Path;
use walkdir::WalkDir;

#[derive(Serialize)]
pub struct FastFileEntry {
    pub name: String,
    pub text: String,
    pub size: usize,
}

#[derive(Serialize)]
pub struct ScanDiagnostic {
    pub name: String,
    pub code: String,
    pub message: String,
}

#[derive(Serialize)]
pub struct FastScanResult {
    pub files: Vec<FastFileEntry>,
    pub diagnostics: Vec<ScanDiagnostic>,
}

pub const MAX_FILES_LIMIT: usize = 2000;
pub const MAX_FILE_SIZE: u64 = 10 * 1024 * 1024; // 10 MB
pub const MAX_TOTAL_BYTES: usize = 50 * 1024 * 1024; // 50 MB
pub const MAX_SCAN_DEPTH: usize = 20;

pub fn validate_safe_directory(path: &Path) -> Result<std::path::PathBuf, String> {
    let canonical = path
        .canonicalize()
        .map_err(|e| format!("Invalid path '{}': {}", path.display(), e))?;

    if !canonical.is_dir() {
        return Err(format!("Path '{}' is not a directory.", canonical.display()));
    }

    let p_str = canonical.to_string_lossy();
    let p_lower = p_str.to_lowercase();
    let p_norm = p_lower.strip_prefix(r"\\?\").unwrap_or(&p_lower);

    // Deny root filesystem access (both Unix / and Windows C:\ or any drive root)
    if canonical.parent().is_none()
        || p_norm == "/"
        || p_norm == "c:\\"
        || (p_norm.len() <= 3 && p_norm.contains(':'))
    {
        return Err("Access to system root directory is forbidden for security.".to_string());
    }

    #[cfg(unix)]
    {
        // Allow user temp directory on macOS even if canonicalized to /private/var/folders or /private/tmp
        let is_temp = p_norm.starts_with("/tmp")
            || p_norm.starts_with("/private/tmp")
            || p_norm.starts_with("/var/folders")
            || p_norm.starts_with("/private/var/folders");

        if !is_temp {
            let blocked = [
                "/etc", "/private/etc", "/var/root", "/private/var/root", "/private/var/db",
                "/proc", "/sys", "/dev", "/bin", "/sbin", "/usr/bin", "/usr/sbin",
                "/System", "/Library",
            ];
            for b in &blocked {
                if p_norm == *b || p_norm.starts_with(&format!("{}/", b)) {
                    return Err(format!("Access to sensitive system path '{}' is denied.", b));
                }
            }
        }
    }

    #[cfg(windows)]
    {
        let blocked = ["c:\\windows", "c:\\program files", "c:\\program files (x86)", "\\\\."];
        for b in &blocked {
            if p_norm == *b || p_norm.starts_with(&format!("{}\\", b)) {
                return Err(format!("Access to sensitive system path '{}' is denied.", b));
            }
        }
    }

    Ok(canonical)
}

pub fn scan_folder_internal(dir_path: &str) -> Result<FastScanResult, String> {
    let trimmed = dir_path.trim().trim_matches('"').trim_matches('\'').trim();
        if trimmed.is_empty() {
            return Err("Folder path cannot be empty.".to_string());
        }

        let root = Path::new(trimmed);
        if !root.exists() {
            return Err(format!("Path '{}' does not exist.", trimmed));
        }

        let canonical = validate_safe_directory(root)?;

        let mut walk_diagnostics = Vec::new();
        let mut paths: Vec<(String, String)> = Vec::new();

        let walker = WalkDir::new(&canonical)
            .max_depth(MAX_SCAN_DEPTH)
            .into_iter()
            .filter_entry(|e| {
                let name = e.file_name().to_string_lossy();
                // Skip hidden folders and common massive dependencies
                if name.starts_with('.') && name != "." {
                    return false;
                }
                if name.eq_ignore_ascii_case("node_modules") {
                    return false;
                }
                true
            });

        for entry in walker {
            match entry {
                Ok(e) => {
                    if e.file_type().is_file() {
                        let is_cookie_file = e.path().extension().map_or(false, |ext| {
                            let s = ext.to_string_lossy();
                            s.eq_ignore_ascii_case("txt") || s.eq_ignore_ascii_case("json")
                        });

                        if is_cookie_file {
                            if paths.len() >= MAX_FILES_LIMIT {
                                walk_diagnostics.push(ScanDiagnostic {
                                    name: String::new(),
                                    code: "MAX_FILES_EXCEEDED".to_string(),
                                    message: format!(
                                        "Scan reached file limit of {} cookie files. Additional files skipped.",
                                        MAX_FILES_LIMIT
                                    ),
                                });
                                break;
                            }

                            let full_path = e.path().to_string_lossy().to_string();
                            let rel_name = e
                                .path()
                                .strip_prefix(&canonical)
                                .unwrap_or_else(|_| e.path())
                                .to_string_lossy()
                                .replace('\\', "/");

                            paths.push((full_path, rel_name));
                        }
                    }
                }
                Err(_) => {
                    walk_diagnostics.push(ScanDiagnostic {
                        name: String::new(),
                        code: "FOLDER_READ_FAILED".to_string(),
                        message: "Could not read part of the selected folder.".to_string(),
                    });
                }
            }
        }

        let outcomes: Vec<Result<FastFileEntry, ScanDiagnostic>> = paths
            .par_iter()
            .map(|(full_path, rel_name)| {
                let meta = match std::fs::metadata(full_path) {
                    Ok(m) => m,
                    Err(_) => {
                        return Err(ScanDiagnostic {
                            name: rel_name.clone(),
                            code: "FILE_READ_FAILED".to_string(),
                            message: "The file could not be accessed.".to_string(),
                        });
                    }
                };

                if meta.len() > MAX_FILE_SIZE {
                    return Err(ScanDiagnostic {
                        name: rel_name.clone(),
                        code: "FILE_TOO_LARGE".to_string(),
                        message: format!(
                            "File size ({:.1} MB) exceeds maximum allowed limit ({} MB).",
                            meta.len() as f64 / (1024.0 * 1024.0),
                            MAX_FILE_SIZE / (1024 * 1024)
                        ),
                    });
                }

                match std::fs::read_to_string(full_path) {
                    Ok(text) => {
                        let len = text.len();
                        Ok(FastFileEntry {
                            name: rel_name.clone(),
                            text,
                            size: len,
                        })
                    }
                    Err(_) => Err(ScanDiagnostic {
                        name: rel_name.clone(),
                        code: "FILE_READ_FAILED".to_string(),
                        message: "The file could not be read as valid UTF-8 text.".to_string(),
                    }),
                }
            })
            .collect();

        let mut files = Vec::with_capacity(outcomes.len());
        let mut diagnostics = walk_diagnostics;
        let mut total_bytes: usize = 0;

        for outcome in outcomes {
            match outcome {
                Ok(file) => {
                    if total_bytes + file.size > MAX_TOTAL_BYTES {
                        diagnostics.push(ScanDiagnostic {
                            name: file.name,
                            code: "TOTAL_SIZE_EXCEEDED".to_string(),
                            message: format!(
                                "Total scan size exceeded memory limit ({} MB). File omitted.",
                                MAX_TOTAL_BYTES / (1024 * 1024)
                            ),
                        });
                    } else {
                        total_bytes += file.size;
                        files.push(file);
                    }
                }
                Err(diagnostic) => diagnostics.push(diagnostic),
            }
        }

        Ok(FastScanResult { files, diagnostics })
    }

pub fn read_cookie_files_internal(file_paths: Vec<String>) -> Result<FastScanResult, String> {
        let mut files = Vec::new();
        let mut diagnostics = Vec::new();
        let mut total_bytes = 0;

        for raw_path in file_paths {
            let trimmed = raw_path.trim().trim_matches('"').trim_matches('\'').trim();
            if trimmed.is_empty() {
                continue;
            }
            let path = Path::new(trimmed);
            if !path.exists() || !path.is_file() {
                diagnostics.push(ScanDiagnostic {
                    name: trimmed.to_string(),
                    code: "FILE_NOT_FOUND".to_string(),
                    message: "The selected file does not exist or is not a regular file.".to_string(),
                });
                continue;
            }

            let meta = match std::fs::metadata(path) {
                Ok(m) => m,
                Err(_) => {
                    diagnostics.push(ScanDiagnostic {
                        name: trimmed.to_string(),
                        code: "FILE_READ_FAILED".to_string(),
                        message: "The file could not be accessed.".to_string(),
                    });
                    continue;
                }
            };

            if meta.len() > MAX_FILE_SIZE {
                diagnostics.push(ScanDiagnostic {
                    name: trimmed.to_string(),
                    code: "FILE_TOO_LARGE".to_string(),
                    message: format!(
                        "File size ({:.1} MB) exceeds maximum allowed limit ({} MB).",
                        meta.len() as f64 / (1024.0 * 1024.0),
                        MAX_FILE_SIZE / (1024 * 1024)
                    ),
                });
                continue;
            }

            let name = path
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_else(|| "cookies.txt".to_string());

            match std::fs::read_to_string(path) {
                Ok(text) => {
                    let size = text.len();
                    if total_bytes + size > MAX_TOTAL_BYTES {
                        diagnostics.push(ScanDiagnostic {
                            name: name.clone(),
                            code: "TOTAL_SIZE_EXCEEDED".to_string(),
                            message: format!(
                                "Total scan size exceeded memory limit ({} MB). File omitted.",
                                MAX_TOTAL_BYTES / (1024 * 1024)
                            ),
                        });
                        break;
                    }
                    total_bytes += size;
                    files.push(FastFileEntry { name, text, size });
                }
                Err(_) => {
                    diagnostics.push(ScanDiagnostic {
                        name,
                        code: "FILE_READ_FAILED".to_string(),
                        message: "The file could not be read as valid UTF-8 text.".to_string(),
                    });
                }
            }
        }

        Ok(FastScanResult { files, diagnostics })
    }

pub mod commands {
    use super::*;

    #[tauri::command]
    pub fn fast_scan_folder(
        dir_path: String,
        license_state: tauri::State<'_, security::NativeLicenseState>,
    ) -> Result<FastScanResult, String> {
        let current_hwid = get_device_hwid()?;
        security::assert_active_license(&license_state, &current_hwid)?;
        scan_folder_internal(&dir_path)
    }

    #[tauri::command]
    pub fn read_cookie_files(
        file_paths: Vec<String>,
        license_state: tauri::State<'_, security::NativeLicenseState>,
    ) -> Result<FastScanResult, String> {
        let current_hwid = get_device_hwid()?;
        security::assert_active_license(&license_state, &current_hwid)?;
        read_cookie_files_internal(file_paths)
    }

    #[tauri::command]
    pub fn set_native_license(
        key: String,
        token: String,
        license_state: tauri::State<'_, security::NativeLicenseState>,
    ) -> Result<security::VerifiedNativeSession, String> {
        let current_hwid = get_device_hwid()?;
        let (verified_key, client, expires_at, plan) = security::parse_token_payload(&token, &current_hwid)?;

        let now_epoch = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);

        let session = security::VerifiedNativeSession {
            key: if !verified_key.is_empty() { verified_key } else { key },
            hwid: current_hwid,
            client_name: client,
            plan,
            expires_at,
            token,
            last_seen_epoch: now_epoch,
        };

        security::save_license_to_disk(&session)?;

        if let Ok(mut lock) = license_state.0.write() {
            *lock = Some(session.clone());
        }

        Ok(session)
    }

    #[tauri::command]
    pub fn get_native_license_status(
        license_state: tauri::State<'_, security::NativeLicenseState>,
    ) -> Result<Option<security::VerifiedNativeSession>, String> {
        let current_hwid = get_device_hwid()?;

        if let Ok(lock) = license_state.0.read() {
            if let Some(ref session) = *lock {
                if security::assert_active_license(&license_state, &current_hwid).is_ok() {
                    return Ok(Some(session.clone()));
                }
            }
        }

        if let Ok(Some(session)) = security::load_license_from_disk(&current_hwid) {
            if let Ok(mut lock) = license_state.0.write() {
                *lock = Some(session.clone());
            }
            if security::assert_active_license(&license_state, &current_hwid).is_ok() {
                return Ok(Some(session));
            }
        }

        Ok(None)
    }

    #[tauri::command]
    pub fn clear_native_license(
        license_state: tauri::State<'_, security::NativeLicenseState>,
    ) -> Result<(), String> {
        if let Ok(mut lock) = license_state.0.write() {
            *lock = None;
        }
        let lic_file = security::get_license_file_path();
        if lic_file.exists() {
            let _ = std::fs::remove_file(lic_file);
        }
        Ok(())
    }

    #[tauri::command]
    pub fn get_device_hwid() -> Result<String, String> {
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x08000000;

            // Direct registry query via reg.exe with CREATE_NO_WINDOW avoids flashing a PowerShell console window
            let mut cmd = std::process::Command::new("reg");
            cmd.args(["query", "HKLM\\SOFTWARE\\Microsoft\\Cryptography", "/v", "MachineGuid"]);
            cmd.creation_flags(CREATE_NO_WINDOW);
            let output = cmd.output();

            if let Ok(out) = output {
                let text = String::from_utf8_lossy(&out.stdout);
                for line in text.lines() {
                    if line.contains("MachineGuid") {
                        let parts: Vec<&str> = line.split_whitespace().collect();
                        if let Some(guid) = parts.last() {
                            if !guid.is_empty() {
                                let mut hasher = std::collections::hash_map::DefaultHasher::new();
                                use std::hash::{Hash, Hasher};
                                guid.hash(&mut hasher);
                                let h = hasher.finish();
                                return Ok(format!("WIN-{:04X}-{:04X}-{:04X}", (h >> 32) & 0xFFFF, (h >> 16) & 0xFFFF, h & 0xFFFF));
                            }
                        }
                    }
                }
            }
            Ok("WIN-GENERIC-DEVICE".to_string())
        }
        #[cfg(target_os = "macos")]
        {
            let output = std::process::Command::new("ioreg")
                .args(["-rd1", "-c", "IOPlatformExpertDevice"])
                .output();

            if let Ok(out) = output {
                let text = String::from_utf8_lossy(&out.stdout);
                for line in text.lines() {
                    if line.contains("IOPlatformUUID") {
                        let parts: Vec<&str> = line.split('"').collect();
                        if parts.len() >= 4 {
                            let uuid = parts[3].replace('-', "");
                            let clean = if uuid.len() >= 12 { &uuid[..12] } else { &uuid };
                            return Ok(format!("MAC-{}", clean.to_uppercase()));
                        }
                    }
                }
            }
            Ok("MAC-GENERIC-DEVICE".to_string())
        }
        #[cfg(not(any(target_os = "windows", target_os = "macos")))]
        {
            if let Ok(id) = std::fs::read_to_string("/etc/machine-id") {
                let clean = id.trim();
                let slice = if clean.len() >= 12 { &clean[..12] } else { clean };
                return Ok(format!("LIN-{}", slice.to_uppercase()));
            }
            Ok("LIN-GENERIC-DEVICE".to_string())
        }
    }

    #[tauri::command]
    pub fn get_backend_status(
        diagnostics: tauri::State<'_, ServerDiagnostics>,
    ) -> Result<BackendStatus, String> {
        let lock = diagnostics.0.read().map_err(|e| e.to_string())?;
        Ok(lock.clone())
    }
}

#[derive(Serialize, Clone, Debug)]
pub struct BackendStatus {
    pub is_running: bool,
    pub is_alive: bool,
    pub port: u16,
    pub node_path: Option<String>,
    pub server_script: Option<String>,
    pub app_data_dir: String,
    pub pid: Option<u32>,
    pub exit_code: Option<i32>,
    pub error_message: Option<String>,
    pub logs: Vec<String>,
}

impl Default for BackendStatus {
    fn default() -> Self {
        Self {
            is_running: false,
            is_alive: false,
            port: 3000,
            node_path: None,
            server_script: None,
            app_data_dir: String::new(),
            pid: None,
            exit_code: None,
            error_message: None,
            logs: Vec::new(),
        }
    }
}

#[derive(Clone)]
pub struct ServerDiagnostics(pub std::sync::Arc<std::sync::RwLock<BackendStatus>>);

impl Default for ServerDiagnostics {
    fn default() -> Self {
        Self(std::sync::Arc::new(std::sync::RwLock::new(BackendStatus::default())))
    }
}

fn log_server_event(diag: &ServerDiagnostics, app_data_dir: &std::path::Path, msg: &str) {
    // A GUI-subsystem process may have no stdout handle, and println! panics on a failed write,
    // which would kill this startup thread without a window ever appearing.
    use std::io::Write;
    let _ = writeln!(std::io::stdout(), "[Server] {}", msg);
    let log_file = app_data_dir.join("app.log");
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let line = format!("[{}] {}\n", now, msg);
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(log_file) {
        let _ = f.write_all(line.as_bytes());
    }
    if let Ok(mut lock) = diag.0.write() {
        if lock.logs.len() >= 50 {
            lock.logs.remove(0);
        }
        lock.logs.push(msg.to_string());
    }
}

pub struct AppServerState(pub std::sync::Mutex<Option<std::process::Child>>);

fn is_server_alive(port: u16) -> bool {
    // On Windows a refused connect can block for seconds, and this runs inside startup loops, so an
    // unbounded probe turns the 30s timeouts below into minutes.
    std::net::TcpStream::connect_timeout(
        &std::net::SocketAddr::from(([127, 0, 0, 1], port)),
        std::time::Duration::from_millis(250),
    )
    .is_ok()
}

fn find_file_recursive(roots: &[std::path::PathBuf], target_filename: &str, max_depth: usize) -> Option<std::path::PathBuf> {
    for root in roots {
        if !root.exists() {
            continue;
        }
        for entry in WalkDir::new(root).max_depth(max_depth).into_iter().filter_map(|e| e.ok()) {
            if entry.file_type().is_file() {
                if let Some(file_name) = entry.path().file_name() {
                    if file_name.to_string_lossy().eq_ignore_ascii_case(target_filename) {
                        return Some(entry.path().to_path_buf());
                    }
                }
            }
        }
    }
    None
}

fn find_node_executable(app_handle: &tauri::AppHandle) -> Option<std::path::PathBuf> {
    use tauri::Manager;
    let mut candidate_roots = Vec::new();

    if let Ok(resource_dir) = app_handle.path().resource_dir() {
        candidate_roots.push(resource_dir.clone());
        candidate_roots.push(resource_dir.join("resources"));
    }

    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidate_roots.push(dir.to_path_buf());
            candidate_roots.push(dir.join("resources"));
        }
    }

    let is_windows = cfg!(target_os = "windows");
    let node_name = if is_windows { "node.exe" } else { "node" };

    // 1. Direct check in candidate roots (and the bundled `node/` subfolder)
    for root in &candidate_roots {
        for p in [root.join(node_name), root.join("node").join(node_name)] {
            if p.is_file() {
                return Some(p);
            }
        }
    }

    // 2. Recursive search up to depth 5 in candidate roots
    if let Some(found) = find_file_recursive(&candidate_roots, node_name, 5) {
        return Some(found);
    }

    // 3. System PATH check
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        let mut check_node = std::process::Command::new("node");
        check_node.arg("--version");
        check_node.creation_flags(0x08000000);
        if let Ok(output) = check_node.output() {
            if output.status.success() {
                return Some(std::path::PathBuf::from("node"));
            }
        }

        // 4. Common Windows Node.js installation paths
        let common_win_paths = [
            r"C:\Program Files\nodejs\node.exe",
            r"C:\Program Files (x86)\nodejs\node.exe",
        ];
        for p in &common_win_paths {
            let path = std::path::PathBuf::from(p);
            if path.is_file() {
                return Some(path);
            }
        }
        if let Ok(local_appdata) = std::env::var("LOCALAPPDATA") {
            let p = std::path::PathBuf::from(local_appdata).join("Programs").join("node").join("node.exe");
            if p.is_file() {
                return Some(p);
            }
        }
        if let Ok(appdata) = std::env::var("APPDATA") {
            let p = std::path::PathBuf::from(appdata).join("npm").join("node.exe");
            if p.is_file() {
                return Some(p);
            }
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        if let Ok(output) = std::process::Command::new("node").arg("--version").output() {
            if output.status.success() {
                return Some(std::path::PathBuf::from("node"));
            }
        }
        let common_unix_paths = [
            "/usr/local/bin/node",
            "/usr/bin/node",
            "/opt/homebrew/bin/node",
        ];
        for p in &common_unix_paths {
            let path = std::path::PathBuf::from(p);
            if path.is_file() {
                return Some(path);
            }
        }
    }

    None
}

fn find_server_script(app_handle: &tauri::AppHandle) -> Option<std::path::PathBuf> {
    use tauri::Manager;
    let mut candidate_roots = Vec::new();

    if let Ok(resource_dir) = app_handle.path().resource_dir() {
        candidate_roots.push(resource_dir.clone());
        candidate_roots.push(resource_dir.join("resources"));
    }

    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidate_roots.push(dir.to_path_buf());
            candidate_roots.push(dir.join("resources"));
        }
    }

    if let Ok(cwd) = std::env::current_dir() {
        candidate_roots.push(cwd);
    }

    // 1. Direct candidate checks
    let direct_subpaths = [
        "server/index.mjs",
        "resources/server/index.mjs",
        ".output/server/index.mjs",
        "resources/.output/server/index.mjs",
        "_up_/.output/server/index.mjs",
        "resources/_up_/.output/server/index.mjs",
        "index.mjs",
    ];

    for root in &candidate_roots {
        for sub in &direct_subpaths {
            let p = root.join(sub);
            if p.is_file() {
                return Some(p);
            }
        }
    }

    // 2. Recursive search for index.mjs up to depth 6
    for root in &candidate_roots {
        if !root.exists() {
            continue;
        }
        for entry in WalkDir::new(root).max_depth(6).into_iter().filter_map(|e| e.ok()) {
            if entry.file_type().is_file() {
                if let Some(file_name) = entry.path().file_name() {
                    if file_name.to_string_lossy().eq_ignore_ascii_case("index.mjs") {
                        let path = entry.path().to_path_buf();
                        let path_str = path.to_string_lossy().to_lowercase();
                        if path_str.contains("server") || path_str.contains("nitro") || path.parent().map_or(false, |p| p.join("chunks").is_dir()) {
                            return Some(path);
                        }
                    }
                }
            }
        }
    }

    None
}

fn find_bundled_chromium(app_handle: &tauri::AppHandle) -> Option<std::path::PathBuf> {
    use tauri::Manager;
    let mut candidate_roots = Vec::new();

    if let Ok(resource_dir) = app_handle.path().resource_dir() {
        candidate_roots.push(resource_dir.join("chromium"));
        candidate_roots.push(resource_dir.join("resources").join("chromium"));
    }

    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidate_roots.push(dir.join("chromium"));
            candidate_roots.push(dir.join("resources").join("chromium"));
        }
    }

    #[cfg(target_os = "windows")]
    let targets = ["chrome.exe", "chromium.exe", "msedge.exe", "chrome-headless-shell.exe"];
    #[cfg(target_os = "macos")]
    let targets = ["Google Chrome", "Chromium", "Google Chrome for Testing", "chrome"];
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    let targets = ["chrome", "chromium", "chrome-headless-shell"];

    for root in &candidate_roots {
        if !root.exists() {
            continue;
        }
        for entry in WalkDir::new(root).max_depth(6).into_iter().filter_map(|e| e.ok()) {
            if entry.file_type().is_file() {
                if let Some(file_name) = entry.path().file_name() {
                    let name_lower = file_name.to_string_lossy().to_lowercase();
                    for t in &targets {
                        if name_lower == t.to_lowercase() {
                            return Some(entry.path().to_path_buf());
                        }
                    }
                }
            }
        }
    }

    None
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(AppServerState(std::sync::Mutex::new(None)))
        .manage(security::NativeLicenseState::default())
        .manage(ServerDiagnostics::default())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .setup(|app| {
            use tauri::Manager;
            let handle = app.handle().clone();
            let diag_state = app.state::<ServerDiagnostics>().inner().clone();

            // Load persisted encrypted license into native memory
            let current_hwid = commands::get_device_hwid().unwrap_or_default();
            if let Ok(Some(session)) = security::load_license_from_disk(&current_hwid) {
                if let Some(state) = app.try_state::<security::NativeLicenseState>() {
                    if let Ok(mut lock) = state.0.write() {
                        *lock = Some(session);
                    }
                }
            }

            std::thread::spawn(move || {
                let app_data_dir = handle
                    .path()
                    .app_data_dir()
                    .unwrap_or_else(|_| {
                        #[cfg(windows)]
                        {
                            if let Ok(appdata) = std::env::var("APPDATA") {
                                return std::path::PathBuf::from(appdata).join("CookieSessionValidator");
                            }
                        }
                        std::env::temp_dir().join("CookieSessionValidator")
                    });
                let _ = std::fs::create_dir_all(&app_data_dir);

                if let Ok(mut lock) = diag_state.0.write() {
                    lock.app_data_dir = app_data_dir.to_string_lossy().to_string();
                }

                // In `tauri dev` the Nuxt dev server owns port 3000 and serves the live UI.
                // Racing it here spawns a second backend and can load a stale bundle into the window.
                // Bounded to ~5s: the Tauri CLI has already waited for devUrl before we get here.
                if tauri::is_dev() {
                    for _ in 0..20 {
                        if is_server_alive(3000) {
                            break;
                        }
                        std::thread::sleep(std::time::Duration::from_millis(250));
                    }
                }

                if is_server_alive(3000) {
                    log_server_event(&diag_state, &app_data_dir, "Backend server is already running on port 3000.");
                    if let Ok(mut lock) = diag_state.0.write() {
                        lock.is_running = true;
                        lock.is_alive = true;
                    }
                    // The window already shows the bundled UI. It reaches the API over
                    // http://127.0.0.1:3000 (see app/utils/api.ts), so do not navigate:
                    // a spawned server can die or answer late, and navigating to its port
                    // replaces the whole app with WebView2's "can't reach this page".
                    return;
                }

                let node_exe = match find_node_executable(&handle) {
                    Some(n) => {
                        let path_str = n.to_string_lossy().to_string();
                        log_server_event(&diag_state, &app_data_dir, &format!("Discovered node executable: {}", path_str));
                        if let Ok(mut lock) = diag_state.0.write() {
                            lock.node_path = Some(path_str);
                        }
                        n
                    }
                    None => {
                        let err = "Node executable not found in bundle or system PATH.";
                        log_server_event(&diag_state, &app_data_dir, err);
                        if let Ok(mut lock) = diag_state.0.write() {
                            lock.error_message = Some(err.to_string());
                        }
                        return;
                    }
                };

                let server_script = match find_server_script(&handle) {
                    Some(s) => {
                        let path_str = s.to_string_lossy().to_string();
                        log_server_event(&diag_state, &app_data_dir, &format!("Discovered server script: {}", path_str));
                        if let Ok(mut lock) = diag_state.0.write() {
                            lock.server_script = Some(path_str);
                        }
                        s
                    }
                    None => {
                        let err = "Server script (.output/server/index.mjs) not found in bundle.";
                        log_server_event(&diag_state, &app_data_dir, err);
                        if let Ok(mut lock) = diag_state.0.write() {
                            lock.error_message = Some(err.to_string());
                        }
                        return;
                    }
                };

                log_server_event(&diag_state, &app_data_dir, &format!("Launching backend server: {:?} {:?}", node_exe, server_script));
                let mut cmd = std::process::Command::new(&node_exe);

                // Run from the server directory and pass a relative script name. On Windows,
                // passing an absolute Windows PathBuf to Node can be reduced to the drive token by
                // command-line parsing, causing Node to stat the drive root and fail with EISDIR.
                if let Some(parent) = server_script.parent() {
                    cmd.current_dir(parent);
                    let script_name = server_script
                        .file_name()
                        .and_then(|name| name.to_str())
                        .unwrap_or("index.mjs");
                    cmd.arg(script_name);
                    let node_modules = parent.join("node_modules");
                    if node_modules.is_dir() {
                        cmd.env("NODE_PATH", node_modules.to_string_lossy().to_string());
                    }
                } else {
                    // A discovered server script should always have a parent, but keep
                    // the fallback explicit for unusual resource paths.
                    cmd.arg(&server_script);
                }

                cmd.env("PORT", "3000");
                cmd.env("HOST", "127.0.0.1");
                cmd.env("NITRO_PORT", "3000");
                cmd.env("NITRO_HOST", "127.0.0.1");
                cmd.env("NODE_ENV", "production");
                cmd.env("COOKIE_VALIDATOR_DESKTOP", "true");

                // Check and pass bundled Chromium path if available
                if let Some(chromium_exe) = find_bundled_chromium(&handle) {
                    log_server_event(&diag_state, &app_data_dir, &format!("Found bundled Chromium binary: {:?}", chromium_exe));
                    cmd.env("PUPPETEER_EXECUTABLE_PATH", chromium_exe.to_string_lossy().to_string());
                }

                // Explicitly configure writable AppData directory for SQLite database
                let db_path = app_data_dir.join("cookie-validator.sqlite");
                cmd.env("COOKIE_VALIDATOR_DB_PATH", db_path.to_string_lossy().to_string());

                // Redirect stdout & stderr to log file for transparent troubleshooting
                let log_path = app_data_dir.join("backend.log");
                let _ = std::fs::write(&log_path, format!("[Server] Starting backend at {:?}\n", std::time::SystemTime::now()));
                if let Ok(log_file) = std::fs::OpenOptions::new()
                    .create(true)
                    .append(true)
                    .open(&log_path)
                {
                    if let Ok(err_file) = log_file.try_clone() {
                        cmd.stdout(log_file);
                        cmd.stderr(err_file);
                    }
                }

                #[cfg(windows)]
                {
                    use std::os::windows::process::CommandExt;
                    const CREATE_NO_WINDOW: u32 = 0x08000000;
                    cmd.creation_flags(CREATE_NO_WINDOW);
                }

                match cmd.spawn() {
                    Ok(child) => {
                        let pid = child.id();
                        log_server_event(&diag_state, &app_data_dir, &format!("Backend server spawned successfully (PID {}). Monitoring port 3000...", pid));

                        if let Ok(mut lock) = diag_state.0.write() {
                            lock.is_running = true;
                            lock.pid = Some(pid);
                        }

                        if let Some(state) = handle.try_state::<AppServerState>() {
                            if let Ok(mut lock) = state.0.lock() {
                                *lock = Some(child);
                            }
                        }

                        // Verify that port 3000 becomes alive (up to 30 seconds: 60 * 500ms)
                        for i in 0..60 {
                            std::thread::sleep(std::time::Duration::from_millis(500));

                            // 1. Check if child process has terminated unexpectedly
                            let mut exited_status = None;
                            if let Some(state) = handle.try_state::<AppServerState>() {
                                if let Ok(mut lock) = state.0.lock() {
                                    if let Some(ref mut c) = *lock {
                                        if let Ok(Some(s)) = c.try_wait() {
                                            exited_status = Some(s);
                                        }
                                    }
                                }
                            }

                            if let Some(status) = exited_status {
                                let code = status.code().unwrap_or(-1);
                                let mut err_details = format!("Process exited with status {}", code);
                                if let Ok(content) = std::fs::read_to_string(&log_path) {
                                    let lines: Vec<&str> = content.lines().collect();
                                    let tail = lines[lines.len().saturating_sub(10)..].join("\n");
                                    if !tail.is_empty() {
                                        err_details = format!("Process exited (code {}):\n{}", code, tail);
                                    }
                                }
                                log_server_event(&diag_state, &app_data_dir, &format!("Backend process failed: {}", err_details));
                                if let Ok(mut lock) = diag_state.0.write() {
                                    lock.is_running = false;
                                    lock.exit_code = Some(code);
                                    lock.error_message = Some(err_details);
                                }
                                break;
                            }

                            // 2. Check if server port 3000 is accepting connections
                            if is_server_alive(3000) {
                                log_server_event(&diag_state, &app_data_dir, &format!("Backend server verified healthy on port 3000 after {}ms.", (i + 1) * 500));
                                if let Ok(mut lock) = diag_state.0.write() {
                                    lock.is_alive = true;
                                }
                                break;
                            }
                        }

                        // Timeout reached without the server answering. Keep the bundled UI
                        // visible; it shows the engine error when the user starts a scan.
                        if !is_server_alive(3000) {
                            log_server_event(&diag_state, &app_data_dir, "Backend server did not become healthy within 30s. Keeping bundled UI.");
                        }
                    }
                    Err(e) => {
                        let err = format!("Failed to spawn backend server: {}", e);
                        log_server_event(&diag_state, &app_data_dir, &err);
                        if let Ok(mut lock) = diag_state.0.write() {
                            lock.error_message = Some(err);
                        }
                        // Stay on the bundled UI; navigating to the dead port would hide
                        // the real error behind WebView2's connection-refused page.
                    }
                }
            });

            Ok(())
        })
        .on_window_event(|window, event| {
            use tauri::Manager;
            if let tauri::WindowEvent::Destroyed = event {
                if let Some(state) = window.try_state::<AppServerState>() {
                    if let Ok(mut lock) = state.0.lock() {
                        if let Some(mut child) = lock.take() {
                            println!("[Server] Terminating backend child process on window exit.");
                            let _ = child.kill();
                        }
                    }
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::fast_scan_folder,
            commands::read_cookie_files,
            commands::get_device_hwid,
            commands::set_native_license,
            commands::get_native_license_status,
            commands::clear_native_license,
            commands::get_backend_status
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::scan_folder_internal;
    use super::read_cookie_files_internal;
    use super::validate_safe_directory;
    use super::security;
    use std::fs;
    use std::path::Path;

    #[test]
    fn scan_returns_files_and_read_diagnostics() {
        let root = std::env::temp_dir().join(format!("cookie-extractor-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).expect("create temp scan folder");
        fs::write(root.join("valid.txt"), "example.com\tFALSE\t/\tFALSE\t0\tsid\tdemo").expect("write valid file");
        fs::write(root.join("invalid.txt"), [0xff, 0xfe]).expect("write invalid file");

        let result = scan_folder_internal(&root.to_string_lossy()).expect("scan folder");

        assert_eq!(result.files.len(), 1);
        assert_eq!(result.diagnostics.len(), 1);
        assert_eq!(result.diagnostics[0].code, "FILE_READ_FAILED");
        fs::remove_dir_all(root).expect("remove temp scan folder");
    }

    #[test]
    fn rejects_root_and_system_directories() {
        assert!(validate_safe_directory(Path::new("/")).is_err());
        #[cfg(unix)]
        {
            if Path::new("/etc").exists() {
                assert!(validate_safe_directory(Path::new("/etc")).is_err());
            }
        }
    }

    #[test]
    fn flags_file_too_large() {
        let root = std::env::temp_dir().join(format!("cookie-extractor-test-large-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).expect("create temp scan folder");
        
        let large_path = root.join("large.txt");
        let file = fs::File::create(&large_path).expect("create file");
        file.set_len(11 * 1024 * 1024).expect("set file length to 11MB");

        let result = scan_folder_internal(&root.to_string_lossy()).expect("scan folder");
        assert_eq!(result.files.len(), 0);
        assert!(result.diagnostics.iter().any(|d| d.code == "FILE_TOO_LARGE"));

        fs::remove_dir_all(root).expect("remove temp scan folder");
    }

    #[test]
    fn test_read_cookie_files() {
        let root = std::env::temp_dir().join(format!("cookie-read-files-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).expect("create temp folder");

        let file1 = root.join("file1.txt");
        fs::write(&file1, "domain.com\tTRUE\t/\tFALSE\t0\tsess\tval").expect("write file1");

        let res = read_cookie_files_internal(vec![file1.to_string_lossy().to_string()]).expect("read cookie files");
        assert_eq!(res.files.len(), 1);
        assert_eq!(res.files[0].name, "file1.txt");
        assert_eq!(res.files[0].text, "domain.com\tTRUE\t/\tFALSE\t0\tsess\tval");

        fs::remove_dir_all(root).expect("remove temp folder");
    }

    #[test]
    fn test_get_device_hwid() {
        use super::commands::get_device_hwid;
        let hwid = get_device_hwid().expect("get device hwid");
        assert!(!hwid.is_empty(), "HWID should not be empty");
        assert!(hwid.starts_with("MAC-") || hwid.starts_with("WIN-") || hwid.starts_with("LIN-"));
    }

    #[test]
    fn test_native_license_guard_enforcement() {
        let state = security::NativeLicenseState::default();
        let hwid = "MAC-112233445566";

        // 1. Unlicensed state is strictly rejected
        let res_unlicensed = security::assert_active_license(&state, hwid);
        assert!(res_unlicensed.is_err());
        assert!(res_unlicensed.unwrap_err().contains("HARDWARE_LICENSE_REQUIRED"));

        // 2. Mismatched HWID is strictly rejected
        {
            let mut lock = state.0.write().unwrap();
            *lock = Some(security::VerifiedNativeSession {
                key: "CK-PRO-TEST-KEY-1234".to_string(),
                hwid: "WIN-998877665544".to_string(),
                client_name: "Attacker".to_string(),
                plan: "30d".to_string(),
                expires_at: Some("2099-01-01T00:00:00Z".to_string()),
                token: "token.sig".to_string(),
                last_seen_epoch: 1700000000,
            });
        }
        let res_mismatch = security::assert_active_license(&state, hwid);
        assert!(res_mismatch.is_err());
        assert!(res_mismatch.unwrap_err().contains("HARDWARE_MISMATCH"));

        // 3. Valid matching HWID and non-expired session is allowed
        {
            let mut lock = state.0.write().unwrap();
            *lock = Some(security::VerifiedNativeSession {
                key: "CK-PRO-TEST-KEY-1234".to_string(),
                hwid: hwid.to_string(),
                client_name: "Authorized User".to_string(),
                plan: "30d".to_string(),
                expires_at: Some("2099-01-01T00:00:00Z".to_string()),
                token: "token.sig".to_string(),
                last_seen_epoch: 1700000000,
            });
        }
        let res_valid = security::assert_active_license(&state, hwid);
        assert!(res_valid.is_ok());
        assert_eq!(res_valid.unwrap().client_name, "Authorized User");

        // 4. Expired session is strictly rejected
        {
            let mut lock = state.0.write().unwrap();
            *lock = Some(security::VerifiedNativeSession {
                key: "CK-PRO-TEST-KEY-1234".to_string(),
                hwid: hwid.to_string(),
                client_name: "Expired User".to_string(),
                plan: "1h".to_string(),
                expires_at: Some("2020-01-01T00:00:00Z".to_string()),
                token: "token.sig".to_string(),
                last_seen_epoch: 1700000000,
            });
        }
        let res_expired = security::assert_active_license(&state, hwid);
        assert!(res_expired.is_err());
        assert!(res_expired.unwrap_err().contains("LICENSE_EXPIRED"));
    }
}
