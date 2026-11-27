# Scrollback

A local, private year-in-review of your own Instagram data export, built with Vite + React (JavaScript).
Everything runs on your machine. There are no network calls and no API.

> Work in progress. Setup, export instructions, config, share-safe mode and commands will be documented here as they're built.

## Privacy first

Your export holds other people's messages and usernames plus your own contact details. None of it belongs in git.

- `data/raw/`, `data/cache/`, `src/generated/`, `public/data/`, ZIPs, export folders and `config/*.local.json` are all gitignored.
- Tests and demos use small synthetic fixtures in `fixtures/` (fake accounts such as `@moonbase_renovations`).

### Pre-commit privacy guard

After cloning, enable the hook once:

```sh
git config core.hooksPath .githooks
```

It needs Node 18+. `.githooks/pre-commit` scans the **staged** version of every file and blocks the commit if:

- a path matches the ignored data paths, a local config, an env file, or a ZIP;
- a `.json` / `.html` file outside `fixtures/` looks like an Instagram export file (export JSON keys, DM thread shape, export page markup);
- any file (except lockfiles) contains an email address, phone-number-like string, IPv4 address, a Bearer token, or an access-token query value. Fake fixture handles and `example.com` addresses are allowed;
- any file contains a handle from `config/denylist.local.json` (gitignored, generated from your own export).

Matched values are never printed, only the file and the reason.

## Config

Copy `config/themes.example.json` to `config/themes.local.json` (gitignored) to group accounts into circles and set milestone keywords. Without it, circle stats are skipped.
