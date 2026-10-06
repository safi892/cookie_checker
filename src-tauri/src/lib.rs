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
}

pub struct AppServerState(pub std::sync::Mutex<Option<std::process::Child>>);

fn is_server_alive(port: u16) -> bool {
    std::net::TcpStream::connect(("127.0.0.1", port)).is_ok()
}

fn find_node_executable() -> Option<std::path::PathBuf> {
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let win_node = dir.join("node.exe");
            if win_node.is_file() {
                return Some(win_node);
            }
            let res_win = dir.join("resources").join("node.exe");
            if res_win.is_file() {
                return Some(res_win);
            }
            let unix_node = dir.join("node");
            if unix_node.is_file() {
                return Some(unix_node);
            }
            let res_unix = dir.join("resources").join("node");
            if res_unix.is_file() {
                return Some(res_unix);
            }
        }
    }
    // Check if `node` is accessible via PATH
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
    }
    #[cfg(not(target_os = "windows"))]
    {
        if let Ok(output) = std::process::Command::new("node").arg("--version").output() {
            if output.status.success() {
                return Some(std::path::PathBuf::from("node"));
            }
        }
    }
    None
}

fn find_server_script(app_handle: &tauri::AppHandle) -> Option<std::path::PathBuf> {
    use tauri::Manager;
    // 1. Try resolving through Tauri resource path
    if let Ok(resource_dir) = app_handle.path().resource_dir() {
        let candidate1 = resource_dir.join(".output").join("server").join("index.mjs");
        if candidate1.is_file() {
            return Some(candidate1);
        }
        let candidate2 = resource_dir.join("server").join("index.mjs");
        if candidate2.is_file() {
            return Some(candidate2);
        }
    }
    // 2. Try relative to current executable
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let c1 = dir.join("resources").join(".output").join("server").join("index.mjs");
            if c1.is_file() {
                return Some(c1);
            }
            let c2 = dir.join(".output").join("server").join("index.mjs");
            if c2.is_file() {
                return Some(c2);
            }
        }
    }
    // 3. Try relative to current working directory
    let cwd_script = std::path::PathBuf::from(".output").join("server").join("index.mjs");
    if cwd_script.is_file() {
        return Some(cwd_script);
    }
    None
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(AppServerState(std::sync::Mutex::new(None)))
        .manage(security::NativeLicenseState::default())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .setup(|app| {
            use tauri::Manager;
            let handle = app.handle().clone();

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
                if is_server_alive(3000) {
                    println!("[Server] Backend server is already running on port 3000.");
                    return;
                }

                let node_exe = match find_node_executable() {
                    Some(n) => n,
                    None => {
                        eprintln!("[Server] Node executable not found. Running in standalone UI mode.");
                        return;
                    }
                };

                let server_script = match find_server_script(&handle) {
                    Some(s) => s,
                    None => {
                        eprintln!("[Server] Server script (.output/server/index.mjs) not found.");
                        return;
                    }
                };

                println!("[Server] Launching backend server: {:?} {:?}", node_exe, server_script);
                let mut cmd = std::process::Command::new(&node_exe);
                cmd.arg(&server_script);
                cmd.env("PORT", "3000");
                cmd.env("HOST", "127.0.0.1");

                #[cfg(windows)]
                {
                    use std::os::windows::process::CommandExt;
                    const CREATE_NO_WINDOW: u32 = 0x08000000;
                    cmd.creation_flags(CREATE_NO_WINDOW);
                }

                match cmd.spawn() {
                    Ok(child) => {
                        if let Some(state) = handle.try_state::<AppServerState>() {
                            if let Ok(mut lock) = state.0.lock() {
                                *lock = Some(child);
                            }
                        }
                        println!("[Server] Backend server spawned successfully.");
                    }
                    Err(e) => {
                        eprintln!("[Server] Failed to spawn backend server: {}", e);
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
            commands::clear_native_license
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
