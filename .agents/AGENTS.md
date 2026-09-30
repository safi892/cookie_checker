# Project instructions

Before changing this Nuxt application, read and follow [NUXT-4-BEST-PRACTICES.md](./NUXT-4-BEST-PRACTICES.md).
These rules are mandatory for accessibility, hydration safety, performance, plugins, and future devcontainer work.

For system architecture, recently implemented features (stealth engine, multi-threaded parallel validation, Tauri v2 desktop integration, database fallback), and memory logs, see [.claude/MEMORY.md](../.claude/MEMORY.md).

## Windows & Cross-Platform Rule (Mandatory)
Every feature, file path operation, script, and UI element MUST work seamlessly on Windows (drive letters `C:\`, backslashes, extended prefixes `\\?\`, OS temp directories, and dynamic Windows root protections) as well as macOS/Linux. Never write UNIX-only path assumptions.
