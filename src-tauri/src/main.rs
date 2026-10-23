// The window is the whole product: never open a console window on Windows, in release or debug.
// Logs still go to %APPDATA%\com.cookie.extractor\app.log and backend.log.
#![windows_subsystem = "windows"]

fn main() {
  cookie_extractor_lib::run();
}
