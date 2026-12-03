# Analisis Produk dan Keputusan Arsitektur

Disusun 2026-12-02 dari brief proyek dan survei singkat tools sejenis. Lanskap ini bergerak cepat; periksa ulang sebelum mengambil keputusan besar.

## 1. Apakah idenya sudah ada?

Sebagian besar, ya. Beberapa yang relevan:

| Tool | Yang dilakukan | Catatan |
|---|---|---|
| **Beads** | Issue tracker berbasis Git/Dolt untuk agent; task graph persisten, claim tanpa tabrakan, sinkron ke Linear/Jira/GitHub | Thoughtworks memindahkannya ke *Trial* (Nov 2026) dan mencatat ia kini lebih berat: Dolt satu-satunya backend, HTTP API, work leases |
| **aitk** | State proyek sebagai file di git, task claim, satu worktree + branch per task, task selesai hanya jika diverifikasi mesin | Tanpa server/akun; mendukung banyak agent |
| **dibs** | File claim dengan expiry, hook pencegah, presence agent, handoff notes | Memakai fakta bahwa semua worktree berbagi `git-common-dir` |
| **Forge** | Dekomposisi plan, TUI dashboard, file locking | |
| **Manta, vibe-ensemble, code-factory, agent-claim-mcp** | Orkestrasi/penguncian untuk Claude Code, MCP | Beberapa mengikat ke satu vendor |

Kesimpulan: "task list + claim + MCP" **bukan** pembeda. Dibangun apa adanya, hasilnya adalah Beads versi lain.

## 2. Yang benar-benar membedakan

1. **State netral lintas vendor** (todo bawaan agent terkunci per agent).
2. **Claim terpadu**: task + file scope + lease + worktree dalam satu objek.
3. **Verification gate** yang dijalankan sistem. Agent tidak memverifikasi dirinya sendiri. Ini yang paling kuat dan paling jarang dikerjakan rapi.
4. **Handoff terstruktur** antar agent.

Bukan pembeda: CRUD, label, milestone, dashboard web, prioritas yang rumit.

## 3. Overengineering dan asumsi yang keliru di brief

| Dari brief | Masalah | Keputusan |
|---|---|---|
| 8 status termasuk `Ready` dan `Backlog` | `Ready` adalah turunan dari dependency; status manual bisa tidak sinkron | 7 status tersimpan, `ready` dihitung |
| Heartbeat | Agent LLM tidak "hidup" di antara pemanggilan tool; loop heartbeat tidak realistis | Lease diperpanjang oleh `note`/`touch` |
| Agent registration | Tidak memberi nilai tambah dibanding identitas turunan | `OPENTASK_AGENT` atau `provider@worktree` |
| MCP di V0.5 | Terlambat, dan MCP itu *pull-only*: server tidak bisa membangunkan agent | CLI + AGENTS.md pertama; MCP adapter tipis V0.2 |
| Monorepo `apps/*`, `packages/*` | Terlalu dini untuk satu developer | Satu package |
| Web dashboard | Pekerjaan baru yang besar, bukan pembeda | Dibuang |
| TUI sejak awal | Berguna, tapi mahal bila dibangun sebelum engine stabil | Output CLI memakai tema yang sama dulu; TUI V0.5 |
| "Auto-assign / dispatch" | OpenTask tidak mengendalikan proses agent (poin 12 di brief sendiri) | Di luar lingkup |

## 4. Evaluasi pilihan teknis

**SQLite** — tepat. Transaksi dan `BEGIN IMMEDIATE` memberi claim atomik antar proses. Taruh di `git rev-parse --git-common-dir` agar semua worktree melihat database yang sama. Alternatif (file markdown/JSON) tidak punya atomicity; Dolt (Beads) terlalu berat untuk satu developer.

**`node:sqlite` vs `better-sqlite3`** — dipilih `node:sqlite` (tanpa native build; build `better-sqlite3` gagal saat diuji). Risiko: masih experimental. Mitigasi: hanya diimpor di `src/db/sqlite.ts`.

**MCP** — berguna sebagai jalur tambahan, bukan fondasi. Hanya sebagian agent yang mendukungnya dan konfigurasinya berbeda-beda; yang universal adalah shell + `AGENTS.md` + skills. Jaga jumlah tool kecil (9) karena setiap tool memakan konteks agent.

**TUI (Ink)** — ya, tetapi setelah engine stabil. React untuk terminal cocok untuk layout panel; polling `PRAGMA data_version` murah untuk refresh.

**Monorepo** — tidak. Satu package dengan `core/` yang tidak mengimpor antarmuka sudah memberi pemisahan yang dibutuhkan.

## 5. Risiko utama

- **Agent tidak patuh pada instruksi.** Seluruh sistem bergantung pada agent yang memakai CLI. Mitigasi: instruksi singkat, skills, dan constraint di sisi database untuk hal yang tidak boleh dilanggar.
- **Scope advisory.** Deteksi tabrakan hanya sebaik file yang dideklarasikan agent. Worktree per agent adalah isolasi yang sebenarnya.
- **Kompetisi.** Beads/aitk bergerak cepat. Fokus pada verifikasi dan handoff sebagai pembeda.

## 6. Sumber

- Thoughtworks Technology Radar, Beads: https://www.thoughtworks.com/en-es/radar/tools/beads
- aitk: https://pkg.go.dev/github.com/innaka-tech/ai-toolkit
- dibs: https://pkg.go.dev/github.com/polymatx/dibs
- Forge: https://docs.rs/crate/forge-orchestrator/latest
- Manta: https://github.com/tr00x/Manta
- vibe-ensemble-mcp: https://github.com/siy/vibe-ensemble-mcp
- code-factory: https://github.com/tryemerge/code-factory
- agent-claim-mcp: https://raw.githubusercontent.com/vk0dev/agent-claim-mcp/HEAD/package.json
