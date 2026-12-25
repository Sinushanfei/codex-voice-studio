# Architecture

Codex Voice Studio is an independent Electron desktop companion. It does not inject code into the stock Codex or ChatGPT user interface.

| Layer | Responsibility |
| --- | --- |
| `packages/core` | Codex runtime probes, SDK adapter, conversation helpers, local session-log parsing and monitoring. |
| `apps/desktop-companion/src/main` | Playback queue, source settings, tray/window life cycle, native system speech, authenticated relays and optional WLED device state. |
| `apps/desktop-companion/src/renderer` | Reading panel, settings, queue and local visual feedback. Vanilla TypeScript plus isolated React visual components. |
| `apps/desktop-companion/src/native` | macOS system speech helper reporting actual UTF-16 word boundaries via standard streams. |
| `plugins/codex-voice-studio` | Repo-local plugin/skill integration guidance. This is not an officially published OpenAI plugin. |

Completed local Codex messages are parsed from available session logs. Authorized remote or Dot senders feed the same playback queue; partial/duplicate or inappropriate messages are filtered. Speech uses the operating system. Optional WLED scene effects consume local workflow and device feedback; no external AI lighting service is needed.

The default raw relay is `127.0.0.1:47641`; the Dot endpoint is authenticated, and raw web origins are blocked. The separate authenticated remote-log receiver defaults to `127.0.0.1:47642`. An explicit `VOICE_STUDIO_ENABLE_LAN_RELAY=1` is required to open the receiver on LAN interfaces. Use only a protected network; HTTP is not encrypted and bearer credentials must remain private.

The desktop UI no longer provides a separate prompt workspace in 0.3.8. SDK/core foundations remain available for developers; they do not imply that microphone input, transcription or an official Dot subscription are implemented.

## Developer workflow

Install with `npm ci` and `npm run electron:install`, build with `npm run build`, launch with `npm run dev`. Use isolated smoke scripts and unit tests before changing core behavior. The workflow examples require explicit maintainer activation if desired.
