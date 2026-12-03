# Arsitektur

## 1. Gambaran

```mermaid
flowchart LR
  H[Human] --> CLI
  H --> TUI["TUI (V0.5)"]
  A1[Agent: shell] --> CLI
  A2[Agent: MCP client] --> MCP["MCP server (V0.2)"]
  CLI --> E[Engine]
  TUI --> E
  MCP --> E
  E --> D[(SQLite, WAL)]
```

Semua antarmuka memanggil **engine** yang sama. Engine tidak tahu apa-apa tentang CLI, MCP, atau TUI. Setiap proses `opentask` membuka database sendiri; koordinasi antar proses dilakukan oleh SQLite, bukan oleh server.

## 2. Lapisan dan aturan impor

| Lapisan | Folder | Boleh mengimpor |
|---|---|---|
| Engine | `src/core` | `src/db`, `src/shared` |
| Database | `src/db` | `src/shared` |
| Shared | `src/shared` | tidak ada |
| Antarmuka | `src/cli`, `src/mcp`, `src/tui` | `src/core`, `src/db`, `src/shared`, `src/theme` |
| Tema | `src/theme` | tidak ada |

`src/core` tidak pernah mengimpor antarmuka. Itu yang membuat engine dapat dites tanpa proses apa pun dan dipakai ulang oleh MCP/TUI.

## 3. Penyimpanan

- **Lokasi:** `<git-common-dir>/opentask/opentask.db`. Semua worktree dari satu repository berbagi common dir, jadi semuanya melihat database yang sama. Di luar git: `./.opentask/opentask.db`. Override: `OPENTASK_DB`.
- **Tidak ikut ter-commit.** State bersifat lokal; mesin lain punya state sendiri (local-first).
- **Pragma:** `journal_mode=WAL`, `busy_timeout=5000`, `foreign_keys=ON`, `synchronous=NORMAL`.
- **Migrasi:** daftar append-only di `src/db/migrations.ts`, versi di `PRAGMA user_version`. Database dari versi yang lebih baru ditolak (`E_SCHEMA_TOO_NEW`).
- **Driver:** `node:sqlite`, hanya diimpor di `src/db/sqlite.ts`. Peringatan experimental disaring di sana.

## 4. Transaksi dan konkurensi

Setiap operasi yang mengubah state berjalan dalam `inTransaction` (`src/db/tx.ts`):

- Transaksi terluar memakai `BEGIN IMMEDIATE`: kunci tulis diambil sebelum membaca apa pun, sehingga urutan *baca → putuskan → tulis* tidak dapat disisipi proses lain.
- Panggilan bersarang menjadi `SAVEPOINT`.
- Bila kunci tidak didapat dalam `busy_timeout`, hasilnya `E_BUSY`.

Dua lapis pengaman untuk "satu pemegang per task": pemeriksaan di kode **dan** unique index parsial `one_active_claim_per_task` di database. Tes balapan (`tests/race.test.ts`) menjalankan delapan proses nyata; tes itu terbukti gagal bila `BEGIN IMMEDIATE` diganti `BEGIN`.

## 5. Tidak ada proses latar

Tidak ada daemon, timer, atau heartbeat. Pemulihan lease berjalan *lazy*: di awal setiap `claim` dan setiap pembacaan antrean `ready`. Akibatnya agent yang lambat hanya tergeser bila agent lain benar-benar menginginkan task-nya. Lihat `docs/adr/0004`.

## 6. Identitas pelaku

Antarmuka yang menentukan `Actor` (`human`, `agent`, `system`); engine hanya menerapkan matriks izin.

- Human: command tingkat atas, dilindungi `gateHuman` untuk aksi sensitif.
- Agent: `opentask agent ...`. Nama dari `OPENTASK_AGENT`, atau `--as <name>`, atau `provider@<folder worktree>`.
- Provider diambil dari awalan nama (`opencode#1` → `opencode`) atau `OPENTASK_PROVIDER`.

## 7. Modul

| Berkas | Tanggung jawab |
|---|---|
| `core/engine.ts` | Seluruh operasi: task, dependency, claim, lease, review, reaper |
| `core/transitions.ts` | Tabel transisi status |
| `core/permissions.ts` | Matriks izin `can()` / `assertCan()` |
| `core/contract.ts` | Skema Zod untuk task contract |
| `core/types.ts` | Tipe tampilan (`TaskView`, `ClaimView`, ...) |
| `db/open.ts`, `migrations.ts`, `tx.ts`, `sqlite.ts` | Pembukaan DB, migrasi, transaksi, driver |
| `shared/glob.ts` | Normalisasi pola dan deteksi overlap (konservatif) |
| `shared/paths.ts` | Menentukan lokasi database |
| `cli/index.ts` | Definisi command (human dan `agent`) |
| `cli/format.ts` | Render pohon, baris task, event, detail |
| `cli/guard.ts` | `gateHuman` |
| `cli/init.ts`, `agents-block.ts` | `init`: blok AGENTS.md dan instalasi skills |
| `theme/*` | Palet Catppuccin Mocha, token semantik, simbol status |

## 8. Dependensi

Runtime: `commander`, `zod`, `chalk`. Dev: `typescript`, `vitest`, `tsx`, `@types/node`. Dependensi baru memerlukan ADR.

## 9. Pengujian

| Tes | Yang dijaga |
|---|---|
| `lifecycle.test.ts` | Aturan engine dengan `FakeClock` (lease, dependency, permission, container) |
| `race.test.ts` | Claim serentak dari proses nyata |
| `migrations.test.ts` | Migrasi dan apa yang dipaksa database sendiri |
| `cli.test.ts` | CLI sungguhan di repo git dengan dua worktree |
| `glob.test.ts` | Deteksi overlap scope |
| `skills.test.ts` | Frontmatter skill, mirror skills dev, dan bahwa skill hanya menyebut command yang ada |

## 10. Rencana antarmuka berikutnya

- **MCP (V0.2):** adapter tipis; sembilan tool yang mencerminkan `opentask agent` satu-satu. Lihat `docs/MCP-SPEC.md`.
- **TUI (V0.5):** Ink, membaca lewat engine, refresh saat `engine.dataVersion()` berubah. Lihat `docs/DESIGN-TUI.md`.
