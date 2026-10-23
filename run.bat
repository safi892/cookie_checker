@echo off
setlocal enabledelayedexpansion

title Cookie Session Validator
color 0B

echo ===============================================================================
echo                     COOKIE SESSION VALIDATOR - LAUNCHER
echo ===============================================================================
echo.
echo [*] Working Directory: %~dp0
cd /d "%~dp0"

:: -------------------------------------------------------------------------
:: 1. Sanity Checks
:: -------------------------------------------------------------------------
where node >nul 2>nul
if %ERRORLEVEL% neq 0 (
    color 0C
    echo [ERROR] Node.js not detected in PATH!
    echo         Please run setup.bat first or install Node.js v20+ from https://nodejs.org/
    echo.
    pause
    exit /b 1
)

if not exist "node_modules" (
    color 0E
    echo [NOTICE] Dependencies not found in node_modules!
    echo          Running initial setup automatically...
    echo.
    call setup.bat
    if %ERRORLEVEL% neq 0 exit /b %ERRORLEVEL%
)

:: -------------------------------------------------------------------------
:: 2. Interactive Selection (Auto-selects Web Mode after 5 seconds)
:: -------------------------------------------------------------------------
echo.
echo Select an operational mode:
echo.
echo   [1] Web ^& API Server (Nuxt 4 + Browser at http://localhost:3000) [Default]
echo   [2] Native Windows Desktop App (Tauri v2 + Rust Core)
echo   [3] Run System Health ^& Regression Test Suite
echo   [4] Build Production Windows Installer (.exe / .msi)
echo.
echo Automatically starting Web Mode [1] in 5 seconds...
choice /c 1234 /t 5 /d 1 /m "Select option"
set USER_CHOICE=%ERRORLEVEL%

echo.
if "%USER_CHOICE%"=="1" goto start_web
if "%USER_CHOICE%"=="2" goto start_desktop
if "%USER_CHOICE%"=="3" goto start_tests
if "%USER_CHOICE%"=="4" goto build_desktop

:start_web
echo ===============================================================================
echo [*] Starting Web ^& API Server on http://localhost:3000...
echo [*] Browser will open automatically in a few moments...
echo [*] Press Ctrl+C in this window to stop the server at any time.
echo ===============================================================================
echo.

:: Open the browser in parallel after giving the server 3 seconds to spin up
start "" cmd /c "timeout /t 3 /nobreak >nul & start http://localhost:3000"

call npm run dev
goto end

:start_desktop
echo ===============================================================================
echo [*] Starting Native Desktop Application (Tauri v2 + Rust)...
echo ===============================================================================
echo.
:: NOTE: parentheses inside an IF (...) block must be escaped as ^( and ^), otherwise
:: cmd.exe ends the block at the first ) and reports "and/which was unexpected at
:: this time." instead of running the branch.
where cargo >nul 2>nul
if %ERRORLEVEL% neq 0 (
    color 0C
    echo [ERROR] Rust / Cargo is required to build and run the native desktop shell!
    echo         Install Rust from: https://rustup.rs/
    echo         Alternatively, use Option 1 ^(Web Mode^) which requires only Node.js.
    echo.
    pause
    exit /b 1
)
call npm run tauri:dev
goto end

:start_tests
echo ===============================================================================
echo [*] Running Full Verification Test Suite...
echo ===============================================================================
echo.
call npm test
echo.
pause
goto end

:build_desktop
echo ===============================================================================
echo [*] Building Production Windows Installer (.exe / .msi)...
echo ===============================================================================
echo.
call npm run tauri:build
echo.
pause
goto end

:end
echo.
echo [Application session ended]
