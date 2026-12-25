# Contributing

Thank you for contributing to Codex Voice Studio.

## Before opening a pull request

1. Use Node.js 22 or newer.
2. Run `npm ci`, then `npm run electron:install`.
3. Run `npm run build`.
4. Run `npm run typecheck`.
5. Run `npm run test`.
6. If you touched the desktop shell, also run `npm run smoke:tray`.

## Scope rules

- Keep the project aligned with public Codex extension surfaces.
- Do not add claims of undocumented native Codex UI embedding.
- Prefer cross-platform changes that work on both Windows and macOS.
- Keep Chinese as the default product language unless the change requires otherwise.

## Pull request notes

- Describe the user-facing change.
- List the verification commands you ran.
- Call out any platform-specific behavior or limitations.
