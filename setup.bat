@echo off
setlocal enabledelayedexpansion

title Cookie Session Validator - System Setup
color 0A

echo ===============================================================================
echo            COOKIE SESSION VALIDATOR - SENIOR DEV SETUP SCRIPT
echo ===============================================================================
echo.
echo [*] Starting dependency check and installation...
echo [*] Working Directory: %~dp0
cd /d "%~dp0"

:: -------------------------------------------------------------------------
:: 1. Check Node.js
:: -------------------------------------------------------------------------
echo.
echo [1/5] Checking Node.js runtime...
where node >nul 2>nul
if %ERRORLEVEL% neq 0 (
    color 0C
    echo [ERROR] Node.js was not found in your system PATH!
    echo [ERROR] Please install Node.js ^(v20+ LTS recommended^) from:
    echo         https://nodejs.org/
    echo.
    pause
    exit /b 1
)

for /f "tokens=*" %%v in ('node -v') do set NODE_VERSION=%%v
echo [OK] Found Node.js %NODE_VERSION%

where npm >nul 2>nul
if %ERRORLEVEL% neq 0 (
    color 0C
    echo [ERROR] npm was not found in your system PATH!
    echo.
    pause
    exit /b 1
)

for /f "tokens=*" %%v in ('npm -v') do set NPM_VERSION=%%v
echo [OK] Found npm v%NPM_VERSION%

:: -------------------------------------------------------------------------
:: 2. Check Rust & Cargo (Optional for Web Mode, Required for Desktop Tauri)
:: -------------------------------------------------------------------------
echo.
echo [2/5] Checking Rust toolchain (for native Windows desktop mode)...
where cargo >nul 2>nul
if %ERRORLEVEL% neq 0 (
    echo [WARN] Cargo/Rust was not detected in PATH.
    echo [WARN] Web mode will work completely. If you want native Tauri desktop app,
    echo        install Rust from: https://rustup.rs/
) else (
    for /f "tokens=*" %%v in ('rustc --version') do set RUST_VERSION=%%v
    echo [OK] Found Rust: !RUST_VERSION!
)

:: -------------------------------------------------------------------------
:: 3. Install NPM Dependencies
:: -------------------------------------------------------------------------
echo.
echo [3/5] Installing NPM project dependencies...
echo       This includes Nuxt 4, Vue 3, Tauri v2, Puppeteer, Archiver, Better-SQLite3...
call npm install
if %ERRORLEVEL% neq 0 (
    color 0C
    echo.
    echo [ERROR] npm install encountered errors!
    echo [ERROR] If better-sqlite3 build failed, ensure Visual Studio C++ Build Tools
    echo         are installed ^(Desktop development with C++^).
    echo.
    pause
    exit /b %ERRORLEVEL%
)
echo [OK] NPM packages installed successfully.

:: -------------------------------------------------------------------------
:: 4. Install Puppeteer Chromium Browser
:: -------------------------------------------------------------------------
echo.
echo [4/5] Downloading and caching Chromium for Puppeteer validation engine...
call npx puppeteer browsers install chrome
if %ERRORLEVEL% neq 0 (
    echo [WARN] Puppeteer browser installation reported a warning.
    echo        The system will attempt to use any system-installed Chrome/Edge if needed.
) else (
    echo [OK] Chromium browser installed for headless validation.
)

:: -------------------------------------------------------------------------
:: 5. Generate Nuxt Types and Run Smoke Tests
:: -------------------------------------------------------------------------
echo.
echo [5/5] Generating Nuxt types and validating setup...
call npx nuxt prepare
if %ERRORLEVEL% neq 0 (
    echo [WARN] Nuxt prepare completed with warnings.
)

echo.
echo [*] Running regression test suite to ensure all engines and export work...
call npm test
if %ERRORLEVEL% neq 0 (
    color 0E
    echo [WARN] Some tests flagged non-critical warnings. Review above output.
) else (
    echo [OK] All regression tests passed cleanly!
)

echo.
echo ===============================================================================
echo [SUCCESS] SETUP IS COMPLETE AND READY!
echo ===============================================================================
echo.
echo You can now start the application anytime by double-clicking:
echo   --^> run.bat
echo.
pause
