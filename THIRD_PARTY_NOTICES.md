# Third-party notices

Original Codex Voice Studio files use the MIT license unless marked otherwise. Third-party code remains under the applicable upstream licenses. The project depends on these runtime packages and includes an adapted upstream Voice Ring JavaScript painter.

## Libraries.dev and related visual components

Thank you to [Jakub Antalik](https://github.com/Jakubantalik) for the following MIT-licensed components:

| Package | Version | Upstream |
| --- | --- | --- |
| voice-ring | 0.2.0 | [Libraries.dev](https://github.com/Jakubantalik/Libraries.dev/tree/main/packages/voice-ring) |
| border-beam | 1.4.1 | [Libraries.dev](https://github.com/Jakubantalik/Libraries.dev/tree/main/packages/border-beam) |
| distortion-waves | 0.1.0 | [Libraries.dev](https://github.com/Jakubantalik/Libraries.dev/tree/main/packages/distortion-waves) |
| liquid-gooey | 0.2.2 | [Libraries.dev](https://github.com/Jakubantalik/Libraries.dev/tree/main/packages/liquid-gooey) |
| metal-fx | 2.0.11 | [metal-fx](https://github.com/Jakubantalik/metal-fx) |
| voice-glow | 0.5.0 | [Libraries.dev](https://github.com/Jakubantalik/Libraries.dev/tree/main/packages/voice-glow) |

The adapted `apps/desktop-companion/src/renderer/vendor/voice-ring-live.js` preserves its upstream MIT copyright, original-bundle hash, four local modifications and [license](./apps/desktop-companion/src/renderer/vendor/voice-ring-live.LICENSE.txt).

**Paper Design, Inc.**: metal-fx includes Paper Shaders components licensed under Apache-2.0, including the liquidMetal fragment shader and a vendored sizing vertex shader. We preserve the upstream [metal-fx NOTICE](./licenses/metal-fx-NOTICE) and the [Apache license](./licenses/Apache-2.0.txt). See [Paper Shaders](https://github.com/paper-design/shaders).

## Other runtime dependencies

- [Electron](https://github.com/electron/electron) (MIT; Chromium and other native components have separate notices in the Electron runtime).
- [React / React DOM / Scheduler](https://github.com/facebook/react) (MIT).
- [OpenAI Codex SDK and Codex CLI](https://github.com/openai/codex) (Apache-2.0). The npm SDK may install platform runtime packages for development; native Codex CLI and voice-runtime packages are not included in the prebuilt desktop distributions. Optional SDK prompts can use a user-selected separately installed official CLI.
- [markdown-it](https://github.com/markdown-it/markdown-it), linkify-it, mdurl, punycode.js and uc.micro (MIT), entities (BSD-2-Clause) and argparse (PSF-2.0).
- [lunar-javascript](https://github.com/6tail/lunar-javascript) (MIT).

The optional integration targets the independently developed [WLED firmware](https://github.com/Aircoookie/WLED); no firmware is redistributed.

See [licenses](./licenses/) for original runtime-license files and relevant notices copied from the pinned packages. The dependency lockfile records versions and upstream license declarations. Runtime distributions must also preserve notices for their bundled platforms and native dependencies. No upstream project affiliation or endorsement is implied.
