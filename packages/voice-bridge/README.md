# Voice Bridge

This package will normalize the audio layer across Windows and macOS.

Planned responsibilities:

- provider abstraction for speech-to-text and text-to-speech
- playback queue and interruption policy
- device discovery and selection
- optional future MCP wrapper for explicit audio tools

The bridge should remain separate from the desktop shell so that testing, provider swaps, and future
server-side packaging stay manageable.
