---
name: voice-foundation
description: Use when working on Codex Voice Studio to keep implementation plans aligned with public Codex plugin, app-server, and voice boundaries.
---

# Codex Voice Studio Foundation

## Purpose

Use this skill when planning, reviewing, or implementing Codex Voice Studio.

## Core rules

- Keep a hard distinction between a native Codex UI feature and a companion-layer voice feature.
- Prefer public Codex surfaces such as plugins, skills, MCP, hooks, and app-server.
- If a feature depends on intercepting the stock Codex desktop reply renderer, mark it as
  unsupported unless official docs say otherwise.
- Optimize for one codebase across Windows and macOS.

## Repository intent

This repository aims to ship:

- an installable Codex plugin package for repo guidance and future marketplace packaging
- a cross-platform desktop companion that captures speech and reads Codex replies aloud
- a bridge layer that manages speech providers and playback policies

## Delivery bias

- Phase early work toward text-first reliability before low-latency voice polish.
- Keep speech providers replaceable.
- Treat official public marketplace publication as a later gate, not a prerequisite for MVP.
