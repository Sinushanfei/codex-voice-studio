# Security policy

This is an early independent open-source companion. Report vulnerabilities affecting the latest public release privately to the maintainer via GitHub; do not publish access tokens, real conversation content or raw personal logs.

## Local and remote trust boundaries

- The raw-text relay is loopback-only and rejects web origins. Dot delivery also needs a generated local token.
- The authenticated remote receiver is loopback-only by default. Optional LAN mode uses bearer tokens over HTTP (not TLS). Restrict access to trusted networks and use a protected tunnel or VPN. Never publish the receiver on the internet.
- The app does not retrieve stored browser passwords or read private ChatGPT databases. Only forward messages that you have permission to share.
- The optional PowerShell notification setup edits Codex configuration and saves a backup. Review it before execution. Do not publish the token-bearing setup command.
- WLED is opt-in on fresh installations; enable it only after confirming your device and network.
- Please protect local settings, app history and logs. Dot reply text is in-process only; local Codex reply history is retained for up to 14 days, with a 500-entry cap.

This project has not undergone an independent security audit. Use at your own risk.
