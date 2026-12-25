# Codex Voice Studio

**Hear the outcome. Stay focused on the work.**

An independent, local-first desktop companion for reading completed AI replies aloud, controlling playback, following floating captions and optionally synchronizing WLED ambient lighting.

[Website](https://voice.sinusfleen.de5.net/) · [简体中文](./README.md) · [Releases](https://github.com/Sinushanfei/codex-voice-studio/releases) · [Changelog](./CHANGELOG.md) · [MIT license](./LICENSE)

<p align="center"><a href="https://voice.sinusfleen.de5.net/"><img src="./docs/media/product-overview.jpg" width="880" alt="Product illustration, no real user data"></a></p>

## Features

- **Background reading:** Monitors local Codex session logs for completed assistant replies, with independent source switches, duplicate suppression, queueing and replay.
- **Dot:** Receives explicitly forwarded, already-delivered Dot replies from a user-authorized local sender. It does not intercept the stock ChatGPT app or subscribe to its conversations automatically.
- **Playback:** System speech, rate controls, pause/resume, stop, replay, global shortcuts and tray operation.
- **Captions:** macOS native word-boundary callbacks drive a three-line floating caption with gentle current-word emphasis. Reduced motion is respected.
- **Reading:** The active reading pane preserves basic Markdown formatting; it does not execute response HTML or automatically load images.
- **WLED:** Optional local device scenes, adaptive local color rules, real RGB feedback and preview controls. New public-source installations leave lighting disabled.
- **Remote reply forwarding:** Authenticated remote delivery is optional. The public build binds to loopback unless LAN access is deliberately enabled.

This is a separate companion, not an official OpenAI product, native Codex UI extension or replacement chat composer. Microphone capture, speech recognition, push-to-talk and voice activity detection are not implemented.

## Run it

The current [v0.3.8 release](https://github.com/Sinushanfei/codex-voice-studio/releases/tag/v0.3.8) is source-only; no prebuilt macOS installer is published. Build from source using the instructions below.

Version 0.3.8 has been verified on macOS. Windows implementation and packaging targets are included, but the public build has not been end-to-end tested on Windows.

Requirements: Node.js 22.12 or greater, npm, Xcode Command Line Tools for macOS builds, or native Windows x64 for Windows packages. For session monitoring, install and authenticate Codex separately.

```bash
git clone https://github.com/Sinushanfei/codex-voice-studio.git
cd codex-voice-studio
npm ci
npm run electron:install
npm run build
npm run dev
```

Enable the desired sources in Settings → General. The application can read and display content without a WLED device. Configure your own address before enabling optional lighting.

Check Releases for assets that have actually been published. Build packages yourself with `npm run package:mac:arm64 -w @codex-voice-studio/desktop-companion`, `npm run package:mac:x64 -w @codex-voice-studio/desktop-companion`, or `npm run package:win` on native Windows x64. Community or local builds may not be developer-signed or notarized; verify sources, checksums and platform notices.

## Local Dot integration

The helper accepts one JSON object on STDIN. With the application running, use the following synthetic example:

```bash
node apps/desktop-companion/scripts/relay-dot.mjs <<'JSON'
{"messageId":"example-reply-001","roomId":"example","text":"This is a local speech test."}
JSON
```

An authorized production sender must pass the original stable message ID, exact complete delivered text and actual delivery timestamp. The receiver requires a local app-generated token and rejects browser origins, non-local clients, duplicates, stale messages and unfinished replies. The app does not provide the sender's Dot access.

## Privacy and safety

- System speech is local by default; the application does not include compulsory telemetry. The project MIT license does not grant rights to redistribute operating-system voices or publish their recordings; follow the relevant platform license (for example, [Apple software licenses](https://www.apple.com/legal/sla/)).
- Local monitored Codex replies can be retained in the app's own history for 14 days, up to 500 entries; original session logs are untouched. Dot reply text is held for in-process playback and replay, not persisted in that history.
- The local relay is loopback-only and rejects requests from browsers. The Dot endpoint additionally requires the local token.
- Deliberate LAN opt-in: start with `VOICE_STUDIO_ENABLE_LAN_RELAY=1` in a trusted isolated environment only. The authenticated remote HTTP receiver is not encrypted. Protect it with a VPN or tunnel and firewall restrictions, never expose it publicly. Treat relay credentials as private.
- The optional Windows notification setup backs up and edits Codex configuration: inspect it first and avoid overwriting other hooks inadvertently.
- Do not forward content without authorization or publish private replies or credentials in bug reports.

See [SECURITY.md](./SECURITY.md). This release has not undergone an independent security audit.

## Development

```bash
npm run build
npm run typecheck
npm run test
npm run smoke
npm run smoke:tray
npm run smoke:relay
npm run plugin:validate
npm run repo:check
```

See [architecture](./docs/architecture.md) and optional [workflow templates](./docs/workflow-examples/).

Original project code is MIT-licensed. Visual components by Jakub Antalik / Libraries.dev and related third-party projects remain under their own licenses. See [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md) and [licenses](./licenses/).
