# Roadmap

Status per 2026-12-03. Scaffold saat ini sudah melewati rencana V0.1 karena claim, lease, dan scope murah dibangun bersama engine dan merupakan inti produk.

## Sudah ada (scaffold, "V0.1+")

- Engine: task, hierarki, dependency, siklus status, permission, contract, event log
- Claim atomik, lease, recovery lazy, epoch, deteksi overlap scope
- SQLite di git common dir (dibagi semua worktree), migrasi
- CLI human + `opentask agent`, `--json`, `--as`, tema Mocha, `NO_COLOR`/ASCII
- `init`: blok AGENTS.md idempoten + skills ke `.claude/skills` dan `.agents/skills`
- Skills agent (worker, planner, handoff, review, recovery) dan skills dev
- `opentask mcp`: sepuluh tool agent di atas engine yang sama (V0.2)
- `opentask doctor`: diagnosis read-only database, schema, skills, identitas, dan claim aktif
- `reap` melepas claim yang worktree-nya sudah dihapus (`reason: worktree_missing`)
- `opentask work <id>`: worktree + branch + claim dalam satu langkah (V0.2)
- Handoff terstruktur (done, remaining, decisions, watch-out, files, verify, branch) dan snapshot contract saat rilis dengan diff antar epoch (V0.3)
- Export/import markdown untuk rencana yang terbaca manusia (V0.3)
- Re-parent task dengan `edit --parent` (V0.3)
- `verify_cmd` dijalankan di worktree pemegang saat `submit`; evidence (exit code, ujung output, commit sha) disimpan (V0.4)
- Gate verifikasi: `submit` ditolak bila verifikasi gagal (`E_VERIFY_FAILED`, bisa dimatikan `--no-verify` / `verifyGate`); keputusan akhir tetap human (V0.4)
- `opentask hook install` + `hook check`: pre-commit opsional menolak commit di luar scope claim (V0.4)
- Tes: 151, termasuk balapan claim lintas proses
- `examples/auth-demo.sh`

## V0.2 — MCP dan alur worktree

- ~~MCP server: sembilan tool saat V0.2, `handoff` ditambahkan di V0.3, hanya permukaan agent (`docs/MCP-SPEC.md`)~~ (selesai, lihat ADR 0011)
- ~~`opentask work <id>`: buat worktree + branch, claim, jalankan di sana~~ (selesai)
- ~~`opentask doctor`: periksa lokasi database, skills terpasang, versi Node, identitas~~ (selesai)
- ~~Pembersihan claim milik worktree yang sudah dihapus~~ (selesai; `opentask reap`)
- **Selesai bila:** agent MCP dan agent CLI mengerjakan task berbeda di worktree berbeda tanpa konflik.

## V0.3 — Handoff terstruktur (selesai)

- ~~Bidang handoff tersendiri (done, remaining, decisions, watch-out, files, verify, branch) yang disimpan dan ditampilkan saat claim~~ (selesai; `agent handoff`, tool MCP `handoff`)
- ~~Snapshot contract saat rilis; diff contract antar epoch~~ (selesai)
- ~~Export/import markdown (rencana yang terbaca manusia)~~ (selesai; `opentask export`, `opentask import`)
- ~~Re-parent dan pemindahan task (`edit --parent`)~~ (selesai)
- **Selesai bila:** agent kedua dapat melanjutkan pekerjaan agent pertama hanya dari handoff, diuji dengan skenario yang dituliskan.

## V0.4 — Verifikasi (selesai)

- ~~Jalankan `verify_cmd` di worktree pemegang saat `submit`; simpan evidence (exit code, ujung output, commit sha)~~ (selesai, lihat ADR 0012)
- ~~Gate: `submit` ditolak bila verifikasi gagal (dapat dikonfigurasi); keputusan akhir tetap human~~ (selesai)
- ~~Integration checkpoint: task yang menunggu beberapa task lain dapat meminta verifikasi gabungan~~ (selesai; `--with-deps`)
- ~~Hook git opsional: tolak commit yang menyentuh file di luar scope claim~~ (selesai; `opentask hook install`)
- **Selesai bila:** agent tidak dapat membawa task ke `review` dengan tes yang gagal.

## V0.5 — TUI (selesai)

- ~~`opentask board` (Ink), tema Mocha, panel dan keybinding di `docs/DESIGN-TUI.md`~~ (selesai, lihat ADR 0013)
- ~~Aksi human: buat, edit, assign, pause, cancel, review~~ (selesai; juga unblock, release, reopen, dependency, reap)
- ~~Refresh via `dataVersion`~~ (selesai; polling 500 ms)
- ~~`board --once` untuk satu frame teks polos~~ (selesai)
- **Selesai bila:** semua aksi human di CLI dapat dilakukan dari TUI.

## V1.0 — Stabilisasi

- Dokumentasi pengguna, panduan per agent yang sudah diuji nyata
- Uji di macOS, Linux, Windows; WSL
- Publikasi npm, versi semver, kebijakan kompatibilitas skema
- Evaluasi apakah `node:sqlite` sudah stabil; bila belum, siapkan driver cadangan

## Ide yang belum dijadwalkan

- Multi-project dalam satu database
- Sinkronisasi dua arah dengan GitHub Issues
- Adapter agent khusus (hook untuk menyalakan agent), bila ada kebutuhan nyata
- Notifikasi lease habis
- Web dashboard (hanya bila TUI terbukti tidak cukup)

## Dibuang

Web dashboard di MVP, auto-dispatch, cloud sync, autentikasi.
