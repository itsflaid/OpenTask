# 0011 — MCP server memakai SDK resmi `@modelcontextprotocol/sdk`

Status: Diterima (2026-12-03)

## Konteks

V0.2 membutuhkan MCP server yang mencerminkan sembilan command `opentask agent` satu-satu, lewat transport stdio (`opentask mcp`). Protokol MCP punya handshake, negosiasi kapabilitas, JSON-RPC framing, validasi skema, dan perubahan versi yang cukup sering. Menulis semuanya sendiri berarti memelihara protokol, bukan produk.

Dependency runtime yang sudah ada sengaja sedikit (`commander`, `zod`, `chalk`). Menambah dependency memerlukan persetujuan manusia dan ADR; untuk task OT-2 persetujuan itu sudah diberikan pada 2026-12-03.

## Keputusan

- Memakai `@modelcontextprotocol/sdk` ^1.32 (peer `zod` ^3.25 || ^4, cocok dengan `zod` 4.6.7 yang sudah dipakai; Node >= 18).
- Server tetap **adapter tipis**: hanya memanggil method `Engine` yang sama dengan CLI. Tidak ada logika bisnis, dan tidak ada import dari `src/cli`.
- Transport hanya stdio. `opentask mcp` adalah proses yang dijalankan agent; tidak ada port, server, atau daemon.
- Permukaan tetap sembilan tool agent: `ready`, `mine`, `show`, `claim`, `note`, `release`, `block`, `submit`, `add`. Tidak ada tool human (approve/review/cancel/reopen/unblock/force-release).
- Identitas hanya dari `OPENTASK_AGENT` di konfigurasi server. Tidak ada argumen tool yang dapat menggantinya; `OPENTASK_AGENT` yang kosong adalah error konfigurasi.
- Kesalahan engine dikembalikan sebagai tool result `isError: true` dengan payload `{ error: { code, message, details? } }`, memakai kode `E_*` yang sama dengan CLI.

## Konsekuensi

- Protokol dan kompatibilitas versi dipelihara upstream; kode OpenTask fokus pada pemetaan tool ke engine.
- Tes end-to-end memakai `Client` dan `StdioClientTransport` resmi, sehingga wiring stdio ikut teruji, bukan hanya handler.
- Menambah dependency ini memperbesar `node_modules` dan permukaan supply chain. Versi di-pin dengan caret dan lockfile; pembaruan besar perlu ditinjau.
- Tool MCP tidak dapat menandai `done` atau `cancelled`; keputusan tetap di tangan manusia, sama seperti CLI.

## Alternatif

- **JSON-RPC buatan sendiri di atas stdio.** Tanpa dependency baru, tetapi harus memelihara framing, handshake, skema, dan perubahan protokol. Ditolak karena biaya perawatan lebih besar daripada manfaatnya.
- **SDK MCP di dalam CLI (`src/cli`).** Mencampur dua antarmuka dan membuat CLI bergantung pada SDK. Ditolak; adapter tetap di `src/mcp/`.
- **Transport HTTP.** Menambah server yang harus menyala, bertentangan dengan prinsip local-first tanpa daemon. Ditolak untuk V0.2.
