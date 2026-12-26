# Changelog

## 0.3.9 — desktop installers

- Package the local relay CLI helpers as resources and run the isolated packaged smoke using the bundled Node runtime.
- Fix Windows system speech blocking on synchronized standard input and remove unnecessary execution-policy arguments in the speech worker.
- Include Electron and Chromium runtime license notices in distributable builds.
- Distribute slim macOS and Windows packages with the SDK retained and native Codex CLI/voice runtime omitted. Optional developer prompt mode uses a separately installed user-selected CLI.

## 0.3.8 — initial public source release

- Three-line macOS caption overlay with actual word-boundary callbacks, gentle current-word emphasis and smooth row transitions.
- Markdown reading pane, background reading, pause/resume/stop/replay, tray operation and configurable global shortcuts.
- Optional Dot forwarding, live WLED state feedback, adaptive color scenes and on-demand preview.
- Public-source safeguards: generic WLED endpoint, lighting off on fresh installs, loopback-only raw relay with web origins blocked, and explicit LAN relay opt-in. Private configuration, logs, historic builds and local work notes are excluded.
- Includes license and attribution notices for upstream components, and source-development instructions.

Earlier 0.3.x iterations introduced a local-first playback dashboard, WLED integration and floating captions. The separate chat composer was retired in 0.3.6. Speech input and transcription remain unimplemented.
