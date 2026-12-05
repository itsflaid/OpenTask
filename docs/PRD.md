# PRD — OpenTask

Versi: 0.1 (draft) · Disusun: 2026-12-03 · Status kode: lihat `docs/ROADMAP.md`

## 1. Ringkasan

OpenTask adalah lapisan koordinasi dan verifikasi yang **local-first** untuk developer yang menjalankan lebih dari satu AI coding agent pada satu repository (OpenCode, Claude Code, Codex, Gemini CLI, Antigravity, dan lainnya) di samping manusia.

Satu kalimat: *OpenTask memastikan beberapa agent tidak mengambil task yang sama, tidak menyentuh file yang sama, tidak kehilangan konteks saat session putus, dan tidak bisa menyatakan pekerjaannya selesai tanpa pemeriksaan manusia.*

Bentuknya satu CLI (`opentask`) yang dipasang lewat npm, dengan satu database SQLite per repository. Tidak ada server, akun, atau daemon.

## 2. Masalah dan jawabannya

Sembilan masalah dari brief awal, dipetakan ke mekanisme yang dipakai.

| # | Masalah | Mekanisme | Status |
|---|---|---|---|
| 1 | Todo terpecah per agent | Satu database di git common dir, dibaca semua agent lewat CLI/MCP | ada |
| 2 | Konteks hilang lintas session | State persisten, `agent mine`, notes, `previous` saat claim | ada |
| 3 | Tabrakan task/file | Claim atomik + file scope + deteksi overlap | ada |
| 4 | Mengerjakan task yang masih menunggu | `ready` dihitung dari dependency; claim ditolak `E_NOT_READY` | ada |
| 5 | Asumsi teknis berbeda antar agent | Task contract + `contract_version` + flag `contractChanged` | ada (dasar) |
| 6 | Kerja ganda | Satu claim aktif per task, dijaga constraint database | ada |
| 7 | Klaim selesai tanpa bukti | Hanya manusia yang bisa `done`; `submit` menjalankan verify dan menyimpan evidence (V0.4) | terpenuhi |
| 8 | Agent crash/timeout | Lease + recovery lazy | ada |
| 9 | Manusia sulit memantau | `list`, `log`, `agents` sekarang; TUI di V0.5 | sebagian |

## 3. Pengguna

**Human.** Developer yang merencanakan, menyetujui, dan memeriksa. Kendali tertinggi: hanya human yang menyetujui draft, menolak/menerima review, membatalkan, membuka kembali, dan mengambil paksa task dari agent.

**Agent.** Coding agent yang bekerja lewat permukaan kecil `opentask agent ...` (nanti MCP). Agent boleh melihat, mengusulkan draft, mengambil task yang siap, mencatat progress, melaporkan blocker, melepas, dan men-submit. Agent tidak boleh mengubah scope atau keputusan yang ditetapkan manusia.

**System.** Pelaku internal yang hanya memulihkan lease yang habis dan mencatatnya.

Detail: `docs/PERMISSIONS.md`.

## 4. Posisi dan diferensiasi

Ruang ini sudah ramai (Beads, aitk, dibs, Forge, dan lainnya; lihat `docs/ANALISIS-PRODUK.md`). Todo list, label, dan dashboard web **bukan** pembeda. Pembeda OpenTask:

1. **State netral lintas vendor.** Todo bawaan tiap agent terkunci pada agent itu.
2. **Claim terpadu.** Task + file scope + lease + worktree dalam satu objek, bukan tiga tool terpisah.
3. **Verifikasi oleh sistem dan manusia.** Agent tidak menilai dirinya sendiri; `submit` menjalankan `verify_cmd` dan menyimpan evidence, tetapi hanya manusia yang `approve`.
4. **Handoff dan recovery sebagai fitur utama**, bukan efek samping.

OpenTask **bukan**: AI agent, model, todo list biasa, Jira clone, atau framework yang menjalankan agent secara otonom.

## 5. Prinsip

- Human and AI collaboration; human memegang kendali akhir.
- Agent-agnostic: kontrak antarmuka adalah shell + `AGENTS.md`; MCP hanya bonus.
- Local-first, tanpa layanan yang harus menyala.
- Core engine independen dari CLI, TUI, dan MCP.
- Kecil dan andal lebih penting daripada lengkap.

## 6. Lingkup MVP

**Masuk:** hierarki task, dependency, status dengan aturan transisi, claim atomik, lease dan recovery, file scope, contract, event log, permission human/agent/system, CLI (human + agent), `init` (AGENTS.md + skills), tema Catppuccin Mocha.

**Menyusul (urutan di roadmap):** TUI.

**Tidak masuk MVP:** web dashboard, cloud sync, auto-dispatch agent, koordinasi lintas mesin, autentikasi, multi-project dalam satu database.

## 7. Kebutuhan fungsional

| ID | Kebutuhan | Status |
|---|---|---|
| F1 | Buat/ubah task, subtask, prioritas 0–3, deskripsi, contract | ada |
| F2 | Dependency antar task, tolak siklus | ada |
| F3 | `ready` dihitung, bukan status manual | ada |
| F4 | Draft dari agent harus disetujui manusia | ada |
| F5 | Claim atomik, satu pemegang aktif | ada, diuji lintas proses |
| F6 | Lease diperpanjang oleh note/touch; task kembali ke antrean saat habis | ada |
| F7 | File scope + deteksi overlap antar claim | ada (advisory) |
| F8 | Release dengan handoff terstruktur; claim berikutnya melihat `previous`, handoff dan contract diff | ada |
| F9 | Blocker dan unblock | ada |
| F10 | Submit → review → approve/reject oleh manusia | ada |
| F11 | Event log untuk setiap perubahan | ada |
| F12 | `agent mine` untuk pulih setelah reset konteks | ada |
| F13 | Output `--json` di semua command | ada |
| F14 | `init`: blok AGENTS.md idempoten + skills ke `.claude/skills` dan `.agents/skills` | ada |
| F15 | MCP server | ada (V0.2) |
| F16 | Handoff terstruktur, export/import markdown | ada (V0.3) |
| F17 | Jalankan verify command, simpan evidence, gate sebelum review | ada (V0.4, ADR 0012) |
| F18 | TUI | ada (V0.5, ADR 0013) |
| F19 | Review policy per task: human, peer (agent lain), self (self-review lalu human) | ada (ADR 0014) |
| F20 | Riwayat: `history <id>` dan filter `log` | ada |

## 8. Alur contoh: Authentication System

Skrip yang dapat dijalankan: `examples/auth-demo.sh`.

1. Human: `opentask add "Implement Authentication System"` lalu subtask Database schema, Authentication API (`--after` schema), Login UI (`--after` API), Integration tests.
2. `opentask list` menampilkan pohon; hanya Database schema yang `ready`.
3. Agent B mencoba mengambil Authentication API → ditolak `E_NOT_READY`.
4. Agent A: `agent claim <schema> --files "db/**"`. Agent B mencoba task yang sama → `E_CLAIMED`.
5. Agent A: `agent note`, lalu `agent submit -m "14 tes lulus"`. Task masuk `review`.
6. Agent mencoba `opentask approve` → `E_FORBIDDEN`.
7. Human: `opentask review <schema> approve`. Authentication API menjadi `ready`.
8. Agent B (di worktree lain) mengambil Authentication API. Setelah konteksnya hilang, `agent mine` menunjukkan apa yang ia pegang.

## 9. Kriteria MVP dan buktinya

Sembilan kriteria dari brief, dengan bukti yang ada sekarang.

| Kriteria | Bukti | Penilaian |
|---|---|---|
| Human mengelola project dan task | CLI `add/edit/dep/list/...`; "project" = repository (lihat keputusan D2) | terpenuhi |
| Agent membaca dan mengambil task | `agent ready/show/claim`; `tests/cli.test.ts` | terpenuhi |
| Dua+ agent mengerjakan task berbeda | `tests/race.test.ts` (8 proses), demo dua worktree | terpenuhi |
| Dependency mencegah task belum siap | `E_NOT_READY` di `tests/lifecycle.test.ts` | terpenuhi |
| State bertahan setelah session berakhir | SQLite + `agent mine` | terpenuhi |
| Agent dapat handoff | `agent handoff` + handoff di claim/`show` + `contractDiff`; `tests/handoff.test.ts` | terpenuhi |
| Human memantau dan mengontrol dari TUI | `list`, `log`, `agents` di CLI | **sebagian**: TUI di V0.5 |
| Sistem mendeteksi task yang ditinggalkan | Lease habis → `stale`, di-reap saat claim/`ready` | terpenuhi (deteksi pasif, tanpa notifikasi) |
| Human memeriksa hasil sebelum done | status `review`, hanya human yang approve; evidence verifikasi tersimpan untuk membantu | terpenuhi |

## 10. Keputusan yang berbeda dari brief

| # | Brief | Keputusan | Alasan | ADR |
|---|---|---|---|---|
| D1 | Monorepo `apps/*` + `packages/*` | Satu package, folder `src/{core,db,cli,...}` | Satu developer; pemisahan paket tidak memberi apa-apa sekarang | 0007 |
| D2 | Entitas Project | Tidak ada. Satu database per repository = satu project | Menghindari konsep yang belum dibutuhkan | 0001 |
| D3 | 8 status termasuk Backlog dan Ready | 7 status tersimpan; `ready` dihitung; `backlog` dilebur ke `draft`/`todo` | `ready` turunan dari dependency, status manual bisa bohong | 0005 |
| D4 | Heartbeat | Lease yang diperpanjang tiap `note`/`touch`, tanpa proses latar | Agent LLM hanya "hidup" saat memanggil tool | 0004 |
| D5 | Agent registration | Identitas turunan: `OPENTASK_AGENT` atau `provider@worktree` | Registry tidak memberi nilai tambah | 0004 |
| D6 | MCP di V0.5 | CLI + AGENTS.md dulu; MCP V0.2 sebagai adapter tipis | Shell dan AGENTS.md dipahami semua agent | 0003 |
| D7 | Web dashboard sebagai antarmuka lanjutan | Dibuang dari rencana | TUI dan CLI cukup; dashboard web = pekerjaan baru yang besar | — |
| D8 | better-sqlite3 (implisit) | `node:sqlite` bawaan Node ≥ 22.13 | Tanpa native build; build `better-sqlite3` gagal di lingkungan uji | 0002 |

## 11. Risiko dan pertanyaan terbuka

- **`node:sqlite` masih berstatus experimental di Node.** Dibatasi ke satu berkas (`src/db/sqlite.ts`) supaya driver mudah diganti.
- **Identitas agent dideklarasikan, bukan diautentikasi.** Guard human-only adalah pagar untuk agent yang terlalu rajin, bukan batas keamanan. Lihat `docs/PERMISSIONS.md`.
- **File scope bersifat advisory.** Agent yang mengabaikannya tetap bisa mengedit file lain. Isolasi sebenarnya datang dari worktree per agent; hook git opsional ada di daftar ide.
- **Agent harus mau memakai tool-nya.** Semua mekanisme bergantung pada instruksi di `AGENTS.md`/skill yang dipatuhi agent. Perlu diukur di pemakaian nyata.
- **Sudah diuji di Windows** (satu mesin: Node 26, git 2.47). macOS dan filesystem jaringan belum; WAL tidak aman di filesystem jaringan.
- Keputusan (ADR 0012): verifikasi gagal memblokir `submit` secara default; bisa dimatikan (`--no-verify`, `verifyGate: false`) dan dicatat sebagai `skipped`. Keputusan akhir tetap human.
