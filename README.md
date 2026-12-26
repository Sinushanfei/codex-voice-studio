<div align="center">
  <img src="./apps/desktop-companion/assets/app-icon.png" width="112" alt="Codex Voice Studio logo">

  # Codex Voice Studio

  **把 AI 的工作结果，变成可以听见的反馈。**

  本地语音伴侣 · 后台答复朗读 · 实时悬浮字幕 · 可选 WLED 氛围灯

  ![Version](https://img.shields.io/badge/version-0.3.9-536dfe)
  ![License](https://img.shields.io/badge/license-MIT-green)
  ![Platform](https://img.shields.io/badge/platform-macOS%20%7C%20Windows-lightgrey)

  [产品官网](https://voice.sinusfleen.de5.net/) · [English](./README.en.md) · [下载安装](#下载安装) · [安装与使用](#快速开始) · [功能](#核心功能) · [安全与隐私](#安全与隐私) · [更新记录](./CHANGELOG.md)
</div>

<p align="center"><a href="https://voice.sinusfleen.de5.net/"><img src="./docs/media/product-overview.jpg" width="880" alt="Voice Studio 产品界面示意，不含实际用户数据"></a></p>


## 为什么做 Codex Voice Studio？

长时间使用 AI 编程工具时，我们常常不需要盯着每一条消息。让 Codex 专注工作，让 Voice Studio 在后台把已完成的答复读出来。听到结果后，你可以暂停、回放、切换会话，或者搭配字幕快速读懂内容。

Voice Studio 是独立运行的桌面伴侣，不是对官方 Codex 或 ChatGPT 界面的注入，也不代表 OpenAI 官方产品。它面向希望降低反复切换窗口成本、保持开发专注的用户。

## 核心功能

| 模块 | 能力 |
| --- | --- |
| 后台朗读 | 监听本机 Codex 会话日志，识别完整的最终答复；支持独立启用朗读来源、重复抑制与队列管理。 |
| Dot 答复 | 通过本机授权转发器接收已交付的完整 Dot 回复；不拦截官方 ChatGPT 界面。 |
| 播放控制 | 暂停、继续、停止、重播、语速调节、全局快捷键、关闭到托盘。 |
| 悬浮字幕 | macOS 原生系统语音词边界回调，三行字幕滚动、当前词动态强调；支持减少动态效果偏好。 |
| 阅读面板 | 保留正在朗读答复的 Markdown 结构，同时使用适合语音阅读的文本；不执行回复中的 HTML 或自动加载图片。 |
| 环境灯光 | 可选连接 WLED 局域网设备，实现状态场景、自适应配色、实时 RGB 灯珠反馈与手动预览。 |
| 跨设备 | 支持显式启用的远程最终答复转发；当前版本的网络接收默认仅监听本机，需要主动开启 LAN 模式。 |

## 下载安装

当前版本 **0.3.9**。下载安装包即可使用，不需要 Node.js/npm 开发环境。

| 操作系统 | 下载 |
| --- | --- |
| macOS Apple 芯片（M 系列） | [DMG 安装镜像](https://github.com/Sinushanfei/codex-voice-studio/releases/download/v0.3.9/Codex-Voice-Studio-0.3.9-mac-arm64.dmg) |
| macOS Intel | [DMG 安装镜像](https://github.com/Sinushanfei/codex-voice-studio/releases/download/v0.3.9/Codex-Voice-Studio-0.3.9-mac-x64.dmg) |
| Windows 64 位 | [EXE 安装程序](https://github.com/Sinushanfei/codex-voice-studio/releases/download/v0.3.9/Codex-Voice-Studio-0.3.9-win-x64-Setup.exe) |

[发布记录](https://github.com/Sinushanfei/codex-voice-studio/releases/tag/v0.3.9) · [SHA-256 校验值](https://github.com/Sinushanfei/codex-voice-studio/releases/download/v0.3.9/SHA256SUMS.txt)

macOS：打开 DMG，将应用拖入 Applications（应用程序）文件夹。Windows：打开 EXE 安装程序并按步骤操作。macOS 安装包采用 Ad-hoc 签名，未获得 Apple Developer ID 签名/公证；Windows 安装包未获得可信开发者签名；请核对发布来源和 SHA-256。若系统安全防护阻止运行，请不要关闭防护，可等待签名版本或自行从源码构建。

macOS 系统朗读与词级悬浮字幕、Windows x64 安装/朗读/核心转发及界面已验证。Intel 版在 Apple Silicon 的 Rosetta 环境测试。Windows 使用系统语音，macOS 原生词级悬浮字幕为平台专属功能。

## 快速开始

### 从源码运行

下方依赖仅用于开发和从源码构建。

- Node.js **22.12+** 与 npm。
- macOS 构建需安装 Xcode Command Line Tools（编译系统语音字幕助手所需）。
- Windows 构建需使用原生 Windows x64 环境；语音输出使用系统语音后端。
- 使用 Codex 会话朗读功能需拥有已安装并正常运行、登录的 Codex；单独运行本地播放不需要第三方语音 API 密钥。

```bash
git clone https://github.com/Sinushanfei/codex-voice-studio.git
cd codex-voice-studio
npm ci
npm run electron:install
npm run build
npm run dev
```

打开应用后，在 **后台设置 → 常规** 中启用所需朗读来源，在主面板查看当前朗读、会话和队列。基础控制和字幕不依赖 WLED 设备。

### 下载和打包

查看 [v0.3.9 Release](https://github.com/Sinushanfei/codex-voice-studio/releases/tag/v0.3.9) 获取安装文件及源码。安装包不捆绑官方 Codex CLI 及其原生语音运行库；如需 Codex 会话监听，请自行安装并登录官方 Codex。可选的开发者 SDK 请求功能可通过 OPENAI_CODEX_BINARY 显式指定已安装的官方 CLI 绝对路径。基础后台朗读与 Dot 转发不依赖该 SDK 配置。

如需自行构建，使用与目标匹配的原生系统：

```bash
# macOS / Apple Silicon
npm run package:mac:arm64 -w @codex-voice-studio/desktop-companion

# macOS / Intel
npm run package:mac:x64 -w @codex-voice-studio/desktop-companion

# Windows / x64，在 Windows 上执行
npm run package:win
```

产物位于 `apps/desktop-companion/release/artifacts/`。自行构建或社区构建未必具备受信任开发者签名与公证；请先核对来源和校验值，不要关闭系统安全保护。

### Dot 答复转发

Dot 回复不会出现在本地 Codex 会话日志中。Voice Studio 不包含原生 Dot 对话订阅功能；需要你明确授权的本机转发程序在回复已经成功交付后传送原文、稳定消息 ID 和真实时间戳。

以下为仅用于本机功能检查的示例，先保持应用运行：

```bash
node apps/desktop-companion/scripts/relay-dot.mjs <<'JSON'
{"messageId":"example-reply-001","roomId":"example","text":"你好，这是一条本机语音测试。"}
JSON
```

真实转发应填写原始交付时间戳，传送完整原文而非摘要。接口拒绝无效令牌、网页来源、非本机来源、过期消息、未完成消息与重复回复。令牌由应用本机生成，不要复制到公开仓库或日志。

### WLED 灯光

灯光联动可以不启用。公开版新安装默认关闭，地址仅为通用示例 `http://wled.local`；请在 **后台设置 → 灯光** 中填写并确认你自己的设备地址，再开启联动。自适应配色由本地规则产生，不意味着额外的云端 AI 请求。实时灯珠反馈取决于设备与固件是否支持相应接口。

## 安全与隐私

- 默认使用系统语音合成，项目不包含强制遥测或第三方语音服务。MIT 许可仅覆盖本项目代码；系统自带语音的录音、公开分享与商用仍受操作系统许可约束（例如 [Apple 软件许可](https://www.apple.com/legal/sla/)）。
- 本机 Codex 已完成答复可能写入应用自己的历史，最多保留 14 天、500 条；不修改原始 Codex 会话日志。Dot 转发文本仅在运行期间保留用于播放与回放，不写入该历史。
- 本机原始文本/Dot 接口仅监听回环地址；Dot 接口另需应用生成的本地令牌。
- 公开版远程接收默认回环监听。只有在可信、隔离且受保护的网络确有需要时，才通过环境变量 `VOICE_STUDIO_ENABLE_LAN_RELAY=1` 主动开放 LAN 接收。远程接口采用 HTTP 与 bearer token，传输本身不加密；不要映射到公网，也不要在不可信网络直接使用。建议采用受保护的隧道或 VPN，并限制防火墙来源。
- Windows 转发安装脚本会备份并修改 Codex 的通知配置。先检查生成的脚本和原有配置，再自行选择运行。不要转发无权分享的对话。
- 不读取保存的浏览器密码，不读取 ChatGPT 私有数据库，不尝试绕过权限。
- 朗读可能涉及敏感对话；请自行控制播放来源、音量和环境。

更多安全说明见 [SECURITY.md](./SECURITY.md)。本版本还未完成独立安全审计。

## 开发与验证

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

测试使用隔离设置和模拟后端（系统语音专项 smoke 除外）。代码架构与开发入口见 [架构说明](./docs/architecture.md)。CI 工作流作为可选模板放在 [docs/workflow-examples](./docs/workflow-examples/)，不在公共仓库自动触发构建。麦克风输入、语音识别、按住说话与 VAD 均**未实现**；本版主界面是后台朗读控制台，不是新的 AI 聊天界面。

## 开源和致谢

项目由 [SinusFlyeen（Sinushanfei）](https://github.com/Sinushanfei) 维护，原创部分采用 [MIT License](./LICENSE)。可视化使用 Jakub Antalik 的 [Libraries.dev](https://libraries.dev/) 组件及相关开源库，包括 Voice Ring、Border Beam、Distortion Waves、Liquid Gooey、Metal Fx 与 Voice Glow。对 Voice Ring 的小范围改动保留了原始版权及许可。Metal Fx 包含 Paper Design 的 Apache-2.0 授权着色器。完整声明参见 [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md) 及 [licenses](./licenses/)。

欢迎在 GitHub 讨论、报告问题与贡献代码。请勿在公开 Issue 中提交个人对话、访问令牌或设备私有信息。
