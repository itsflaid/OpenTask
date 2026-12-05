# Architecture Decision Records

Satu berkas per keputusan yang sulit dibalik atau yang akan ditanyakan orang nanti. Dependensi runtime baru memerlukan ADR. Format: Status, Konteks, Keputusan, Konsekuensi, Alternatif.

| # | Keputusan | Status |
|---|---|---|
| [0001](0001-sqlite-git-common-dir.md) | SQLite di git common dir; tanpa entitas Project | Diterima |
| [0002](0002-node-sqlite.md) | `node:sqlite`, bukan `better-sqlite3` | Diterima, dengan risiko |
| [0003](0003-cli-first-mcp-adapter.md) | CLI dulu; MCP sebagai adapter tipis | Diterima |
| [0004](0004-lazy-lease-no-heartbeat.md) | Lease lazy tanpa heartbeat atau daemon | Diterima |
| [0005](0005-derived-ready-seven-statuses.md) | `ready` dihitung; tujuh status tersimpan | Diterima |
| [0006](0006-human-decides-done.md) | Hanya manusia yang menandai selesai | Diterima |
| [0007](0007-single-package.md) | Satu package, bukan monorepo | Diterima |
| [0008](0008-advisory-file-scope.md) | File scope advisory, isolasi lewat worktree | Diterima |
| [0009](0009-declared-identity.md) | Identitas dideklarasikan; guard bukan keamanan | Diterima |
| [0010](0010-skills-two-folders.md) | Skills dipasang ke dua folder | Diterima |
| [0011](0011-mcp-sdk.md) | MCP server memakai SDK resmi `@modelcontextprotocol/sdk` | Diterima |
| [0012](0012-verify-at-submit.md) | Verifikasi dijalankan saat `submit`; evidence disimpan | Diterima |
| [0013](0013-tui-ink-react.md) | TUI memakai Ink dan React, dimuat dinamis | Diterima |
| [0014](0014-review-policy.md) | Review policy: human, peer, atau self (merevisi sebagian 0006) | Diterima |
| [0015](0015-agent-git-rules.md) | Aturan git untuk agent: identitas global, nama bersih, tautan di badan commit | Diterima |
