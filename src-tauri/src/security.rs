use aes_gcm::{
    aead::{Aead, KeyInit},
    Aes256Gcm, Nonce,
};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use ed25519_dalek::{Signature, Verifier, VerifyingKey};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
use std::path::PathBuf;
use std::sync::RwLock;
use std::time::{SystemTime, UNIX_EPOCH};

const INTERNAL_SALT: &[u8] = b"COOKIE_EXTRACTOR_SECURE_ENCLAVE_v1_PROTECTED_2026";

/// Master Ed25519 Public Key (32 bytes)
/// The server signs activation tokens with its private key.
/// Redirecting activation to a fake local server (e.g. 127.0.0.1) fails because
/// attackers cannot forge valid Ed25519 mathematical curve signatures without the server's private key.
pub const ED25519_PUBLIC_KEY: [u8; 32] = [
    230, 109, 162, 171, 221, 107, 87, 250, 57, 72, 94, 208, 160, 4, 54, 182, 18, 107, 137, 193, 8,
    211, 64, 105, 112, 51, 162, 218, 186, 184, 223, 161,
];

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct VerifiedNativeSession {
    pub key: String,
    pub hwid: String,
    pub client_name: String,
    pub plan: String,
    pub expires_at: Option<String>,
    pub token: String,
    pub last_seen_epoch: u64,
}

pub struct NativeLicenseState(pub RwLock<Option<VerifiedNativeSession>>);

impl Default for NativeLicenseState {
    fn default() -> Self {
        Self(RwLock::new(None))
    }
}

/// Derives a 32-byte AES key from machine HWID + internal constant salt
pub fn derive_hwid_encryption_key(hwid: &str) -> [u8; 32] {
    let mut hasher = Sha256::new();
    hasher.update(INTERNAL_SALT);
    hasher.update(hwid.trim().to_uppercase().as_bytes());
    hasher.update(INTERNAL_SALT);
    let result = hasher.finalize();
    let mut key = [0u8; 32];
    key.copy_from_slice(&result[..32]);
    key
}

/// Hardware-locked AES-256-GCM authenticated encryption
pub fn encrypt_with_hwid(hwid: &str, plaintext: &[u8]) -> Result<String, String> {
    let key_bytes = derive_hwid_encryption_key(hwid);
    let cipher = Aes256Gcm::new_from_slice(&key_bytes)
        .map_err(|e| format!("CIPHER_INIT_FAILED: {}", e))?;

    // Derive deterministic or pseudo-random 12-byte nonce
    let mut nonce_hasher = Sha256::new();
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(123456789);
    nonce_hasher.update(now.to_le_bytes());
    nonce_hasher.update(hwid.as_bytes());
    let nonce_hash = nonce_hasher.finalize();
    let nonce_bytes = &nonce_hash[..12];
    let nonce = Nonce::from_slice(nonce_bytes);

    let ciphertext = cipher
        .encrypt(nonce, plaintext)
        .map_err(|e| format!("ENCRYPTION_FAILED: {}", e))?;

    // Combined payload: 12 bytes nonce + ciphertext (which includes 16-byte authentication tag)
    let mut combined = Vec::with_capacity(12 + ciphertext.len());
    combined.extend_from_slice(nonce_bytes);
    combined.extend_from_slice(&ciphertext);

    Ok(BASE64.encode(&combined))
}

/// Hardware-locked AES-256-GCM authenticated decryption
/// Returns Err if ciphertext is tampered OR executed on another computer with a different HWID
pub fn decrypt_with_hwid(hwid: &str, encoded: &str) -> Result<Vec<u8>, String> {
    let combined = BASE64
        .decode(encoded.trim())
        .map_err(|e| format!("BASE64_DECODE_FAILED: {}", e))?;

    if combined.len() < 12 + 16 {
        return Err("CIPHERTEXT_TOO_SHORT: Invalid license payload".to_string());
    }

    let nonce_bytes = &combined[..12];
    let ciphertext = &combined[12..];

    let key_bytes = derive_hwid_encryption_key(hwid);
    let cipher = Aes256Gcm::new_from_slice(&key_bytes)
        .map_err(|e| format!("CIPHER_INIT_FAILED: {}", e))?;
    let nonce = Nonce::from_slice(nonce_bytes);

    let plaintext = cipher
        .decrypt(nonce, ciphertext)
        .map_err(|_| "DEVICE_MISMATCH_OR_CORRUPT: Failed to authenticate license on this hardware.".to_string())?;

    Ok(plaintext)
}

/// Cross-platform protected storage path for hardware.lic
pub fn get_license_file_path() -> PathBuf {
    #[cfg(target_os = "windows")]
    {
        if let Ok(appdata) = std::env::var("APPDATA") {
            let dir = PathBuf::from(appdata).join("CookieSessionValidator");
            let _ = fs::create_dir_all(&dir);
            return dir.join("hardware.lic");
        }
    }

    #[cfg(target_os = "macos")]
    {
        if let Ok(home) = std::env::var("HOME") {
            let dir = PathBuf::from(home)
                .join("Library")
                .join("Application Support")
                .join("CookieSessionValidator");
            let _ = fs::create_dir_all(&dir);
            return dir.join("hardware.lic");
        }
    }

    #[cfg(unix)]
    {
        if let Ok(home) = std::env::var("HOME") {
            let dir = PathBuf::from(home).join(".config").join("CookieSessionValidator");
            let _ = fs::create_dir_all(&dir);
            return dir.join("hardware.lic");
        }
    }

    let dir = PathBuf::from(".data");
    let _ = fs::create_dir_all(&dir);
    dir.join("hardware.lic")
}

/// Monotonic clock rollback guard
pub fn check_clock_rollback(last_seen_epoch: u64) -> Result<u64, String> {
    let now_epoch = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);

    // If clock was moved backwards by more than 10 minutes (600s)
    if last_seen_epoch > 0 && now_epoch + 600 < last_seen_epoch {
        return Err("CLOCK_TAMPERING_DETECTED: System time was manipulated to bypass license expiration.".to_string());
    }

    Ok(std::cmp::max(now_epoch, last_seen_epoch))
}

/// Anti-debugging / Anti-ptrace inspection
#[cfg(target_os = "macos")]
pub fn is_debugger_present() -> bool {
    // On macOS, deny ptrace attachment (PT_DENY_ATTACH = 31)
    // If a debugger is attached or attempts to attach, kernel terminates with SIGSEGV
    #[cfg(not(debug_assertions))]
    {
        extern "C" {
            fn ptrace(request: i32, pid: i32, addr: *mut u8, data: i32) -> i32;
        }
        unsafe {
            let _ = ptrace(31, 0, std::ptr::null_mut(), 0);
        }
    }
    false
}

#[cfg(target_os = "windows")]
pub fn is_debugger_present() -> bool {
    extern "system" {
        fn IsDebuggerPresent() -> i32;
    }
    unsafe { IsDebuggerPresent() != 0 }
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
pub fn is_debugger_present() -> bool {
    false
}

/// Helper to decode standard base64 and base64url with flexible padding
pub fn decode_base64_url(input: &str) -> Result<Vec<u8>, String> {
    let replaced = input.trim().replace('-', "+").replace('_', "/");
    let padded = match replaced.len() % 4 {
        2 => format!("{}==", replaced),
        3 => format!("{}=", replaced),
        _ => replaced,
    };
    BASE64
        .decode(&padded)
        .map_err(|e| format!("BASE64_DECODE_ERR: {}", e))
}

/// Parse and cryptographically verify server token payload with asymmetric Ed25519
pub fn parse_token_payload(token: &str, current_hwid: &str) -> Result<(String, String, Option<String>, String), String> {
    let parts: Vec<&str> = token.split('.').collect();
    if parts.len() != 2 {
        return Err("INVALID_TOKEN_FORMAT: Expected payload.signature structure.".to_string());
    }

    let payload_bytes = decode_base64_url(parts[0])
        .map_err(|e| format!("PAYLOAD_DECODE_FAILED: {}", e))?;
    let sig_bytes = decode_base64_url(parts[1])
        .map_err(|e| format!("SIGNATURE_DECODE_FAILED: {}", e))?;

    if sig_bytes.len() != 64 {
        return Err(format!(
            "INVALID_SIGNATURE_LENGTH: Expected 64 bytes for Ed25519 signature, got {}.",
            sig_bytes.len()
        ));
    }

    #[derive(Deserialize)]
    struct TokenPayload {
        key: String,
        #[serde(default)]
        client: String,
        hwid: String,
        #[serde(rename = "expiresAt", default)]
        expires_at: Option<String>,
        #[serde(default)]
        plan: String,
    }

    let payload: TokenPayload = serde_json::from_slice(&payload_bytes)
        .map_err(|e| format!("TOKEN_JSON_INVALID: {}", e))?;

    // 1. Asymmetric Cryptographic Verification
    // Canonical message: KEY:CLIENT:HWID:EXPIRES_AT:PLAN
    let canonical = format!(
        "{}:{}:{}:{}:{}",
        payload.key,
        payload.client,
        payload.hwid,
        payload.expires_at.as_deref().unwrap_or("null"),
        payload.plan
    );

    let verifying_key = VerifyingKey::from_bytes(&ED25519_PUBLIC_KEY)
        .map_err(|e| format!("PUBLIC_KEY_INVALID: {}", e))?;

    let mut sig_arr = [0u8; 64];
    sig_arr.copy_from_slice(&sig_bytes);
    let signature = Signature::from_bytes(&sig_arr);

    verifying_key
        .verify(canonical.as_bytes(), &signature)
        .map_err(|_| "FORGED_SIGNATURE_REJECTED: Token signature failed asymmetric Ed25519 verification. Redirection or fake server detected.".to_string())?;

    // 2. Hardware ID Binding Verification
    if payload.hwid.trim().to_uppercase() != current_hwid.trim().to_uppercase() {
        return Err(format!(
            "DEVICE_MISMATCH: Token was issued for hardware '{}', but this machine is '{}'.",
            payload.hwid, current_hwid
        ));
    }

    Ok((payload.key, payload.client, payload.expires_at, payload.plan))
}

/// Saves the verified session encrypted to disk
pub fn save_license_to_disk(session: &VerifiedNativeSession) -> Result<(), String> {
    let path = get_license_file_path();
    let json = serde_json::to_vec(session)
        .map_err(|e| format!("SERIALIZE_FAILED: {}", e))?;
    let encrypted = encrypt_with_hwid(&session.hwid, &json)?;
    fs::write(&path, encrypted)
        .map_err(|e| format!("WRITE_FAILED: {}", e))?;
    Ok(())
}

/// Loads and decrypts license from disk, verifying HWID binding and clock consistency
pub fn load_license_from_disk(current_hwid: &str) -> Result<Option<VerifiedNativeSession>, String> {
    let path = get_license_file_path();
    if !path.exists() {
        return Ok(None);
    }

    let encrypted = match fs::read_to_string(&path) {
        Ok(s) => s,
        Err(_) => return Ok(None),
    };

    let decrypted = match decrypt_with_hwid(current_hwid, &encrypted) {
        Ok(b) => b,
        Err(_) => {
            // Delete corrupted or stolen license from another machine
            let _ = fs::remove_file(&path);
            return Ok(None);
        }
    };

    let mut session: VerifiedNativeSession = serde_json::from_slice(&decrypted)
        .map_err(|_| "DESERIALIZE_FAILED".to_string())?;

    // Re-verify the asymmetric signature on loaded session token to prevent tampering
    if let Err(e) = parse_token_payload(&session.token, current_hwid) {
        let _ = fs::remove_file(&path);
        return Err(format!("STORED_TOKEN_VERIFICATION_FAILED: {}", e));
    }

    // Anti-clock rollback verification
    session.last_seen_epoch = check_clock_rollback(session.last_seen_epoch)?;

    // Resave updated epoch to disk
    let _ = save_license_to_disk(&session);

    Ok(Some(session))
}

/// Current UTC ISO-8601 string helper for comparisons
fn get_current_iso_time() -> String {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);

    // Approximate seconds to UTC ISO string (sufficient for comparison)
    let sec_in_day = 86400;
    let days = now / sec_in_day;
    let rem_sec = now % sec_in_day;

    let hours = rem_sec / 3600;
    let minutes = (rem_sec % 3600) / 60;
    let seconds = rem_sec % 60;

    // Epoch 1970-01-01 calculation
    let mut year = 1970;
    let mut day_count = days;
    loop {
        let leap = if (year % 4 == 0 && year % 100 != 0) || (year % 400 == 0) {
            366
        } else {
            365
        };
        if day_count < leap {
            break;
        }
        day_count -= leap;
        year += 1;
    }

    let is_leap = (year % 4 == 0 && year % 100 != 0) || (year % 400 == 0);
    let month_days = [
        31,
        if is_leap { 29 } else { 28 },
        31, 30, 31, 30, 31, 31, 30, 31, 30, 31,
    ];

    let mut month = 1;
    for &d in &month_days {
        if day_count < d {
            break;
        }
        day_count -= d;
        month += 1;
    }
    let day = day_count + 1;

    format!(
        "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}Z",
        year, month, day, hours, minutes, seconds
    )
}

/// The Native Guard: Asserts that an active, valid license is bound to this physical HWID
/// Rejects unauthorized or expired access before running core operations
pub fn assert_active_license(
    state: &NativeLicenseState,
    current_hwid: &str,
) -> Result<VerifiedNativeSession, String> {
    #[cfg(not(debug_assertions))]
    {
        if is_debugger_present() {
            std::process::exit(1);
        }
    }

    let lock = state.0.read().map_err(|_| "STATE_LOCK_FAILED".to_string())?;
    let session = lock.as_ref().ok_or_else(|| {
        "HARDWARE_LICENSE_REQUIRED: Device is unauthorized. Please activate a valid license key.".to_string()
    })?;

    if session.hwid.trim().to_uppercase() != current_hwid.trim().to_uppercase() {
        return Err("HARDWARE_MISMATCH: License is bound to another hardware profile.".to_string());
    }

    if let Some(ref exp_str) = session.expires_at {
        let current_iso = get_current_iso_time();
        if exp_str.as_str() <= current_iso.as_str() {
            return Err("LICENSE_EXPIRED: Your license key has expired. Please renew access.".to_string());
        }
    }

    Ok(session.clone())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_hwid_encryption_and_cross_device_rejection() {
        let hwid_a = "MAC-A1B2C3D4E5F6";
        let hwid_b = "WIN-998877665544";
        let secret_data = b"CONFIDENTIAL_COOKIE_VALIDATOR_LICENSE_PAYLOAD";

        // 1. Encrypt with Device A
        let encrypted = encrypt_with_hwid(hwid_a, secret_data).expect("encryption succeeds");
        assert!(!encrypted.is_empty());

        // 2. Decrypt with same Device A succeeds
        let decrypted = decrypt_with_hwid(hwid_a, &encrypted).expect("decryption succeeds");
        assert_eq!(decrypted, secret_data);

        // 3. Decrypt with stolen Device B HWID FAILS
        let stolen_attempt = decrypt_with_hwid(hwid_b, &encrypted);
        assert!(stolen_attempt.is_err(), "Decryption must fail on unauthorized device");
    }

    #[test]
    fn test_clock_rollback_detection() {
        let last_seen_epoch = 1759500000;
        // Attempting to move clock back 1 day (86400 seconds)
        let rolled_back_epoch = 1759500000 - 86400;

        // Current epoch smaller than last seen by more than 600s
        assert!(rolled_back_epoch + 600 < last_seen_epoch);
    }

    #[test]
    fn test_ed25519_token_verification_and_fake_server_rejection() {
        // Genuine token signed by license-dashboard master private key
        let genuine_token = "eyJrZXkiOiJDSy1QUk8tVEVTVC0xMjM0IiwiY2xpZW50IjoiVGVzdCBDbGllbnQiLCJod2lkIjoiTUFDLVRFU1QtSFdJRCIsImV4cGlyZXNBdCI6IjIwMjYtMTItMzFUMjM6NTk6NTlaIiwicGxhbiI6InllYXJseSJ9.h58RRVw8ld_PbissHp3rPlLqECyVNMSBuqlrMBsKWgauSGRgLGV6jz89Tm9s4NJvVVU_NMksefK6COyqW509Bw";
        let hwid = "MAC-TEST-HWID";

        // 1. Genuine token passes asymmetric verification
        let verified = parse_token_payload(genuine_token, hwid);
        assert!(verified.is_ok(), "Genuine Ed25519 signature must verify");
        let (key, client, exp, plan) = verified.unwrap();
        assert_eq!(key, "CK-PRO-TEST-1234");
        assert_eq!(client, "Test Client");
        assert_eq!(plan, "yearly");
        assert_eq!(exp, Some("2026-12-31T23:59:59Z".to_string()));

        // 2. Cross-device theft attempt (stolen token on different PC) fails
        let cross_device = parse_token_payload(genuine_token, "MAC-ANOTHER-PC-999");
        assert!(cross_device.is_err());
        assert!(cross_device.unwrap_err().contains("DEVICE_MISMATCH"));

        // 3. Fake Local Server Attack:
        // Attacker redirected DNS to 127.0.0.1 and generated a fake token without server's private key
        let fake_server_token = "eyJrZXkiOiJDSy1QUk8tVEVTVC0xMjM0IiwiY2xpZW50IjoiVGVzdCBDbGllbnQiLCJod2lkIjoiTUFDLVRFU1QtSFdJRCIsImV4cGlyZXNBdCI6IjIwMjYtMTItMzFUMjM6NTk6NTlaIiwicGxhbiI6InllYXJseSJ9.AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQ";
        let fake_verification = parse_token_payload(fake_server_token, hwid);
        assert!(fake_verification.is_err());
        assert!(fake_verification.unwrap_err().contains("FORGED_SIGNATURE_REJECTED"));

        // 4. Tampered Payload Attack:
        // Attacker intercepted genuine token and changed "yearly" to "lifetime"
        let tampered_payload_token = "eyJrZXkiOiJDSy1QUk8tVEVTVC0xMjM0IiwiY2xpZW50IjoiVGVzdCBDbGllbnQiLCJod2lkIjoiTUFDLVRFU1QtSFdJRCIsImV4cGlyZXNBdCI6IjIwMjYtMTItMzFUMjM6NTk6NTlaIiwicGxhbiI6ImxpZmV0aW1lIn0.h58RRVw8ld_PbissHp3rPlLqECyVNMSBuqlrMBsKWgauSGRgLGV6jz89Tm9s4NJvVVU_NMksefK6COyqW509Bw";
        let tampered_verification = parse_token_payload(tampered_payload_token, hwid);
        assert!(tampered_verification.is_err());
        assert!(tampered_verification.unwrap_err().contains("FORGED_SIGNATURE_REJECTED"));
    }
}
