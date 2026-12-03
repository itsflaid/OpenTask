# 0001 — SQLite di git common dir; tanpa entitas Project

Status: Diterima

## Konteks

Beberapa proses (satu per agent) harus melihat dan mengubah state yang sama secara atomik, di beberapa git worktree dari satu repository. Brief awal juga meminta entitas Project.

## Keputusan

- SQLite adalah sumber kebenaran state task.
- Berkas berada di `<git rev-parse --git-common-dir>/opentask/opentask.db`. Semua worktree berbagi common dir, jadi berbagi database.
- Di luar git: `./.opentask/opentask.db`. Override: `OPENTASK_DB`.
- Tidak ada entitas Project: satu database per repository adalah satu project.
- Markdown hanya untuk import/export (V0.3), bukan sumber kebenaran.

## Konsekuensi

- Transaksi dan `BEGIN IMMEDIATE` memberi claim atomik antar proses tanpa server.
- State tidak ikut ter-commit dan bersifat lokal; mesin lain memiliki state sendiri. Koordinasi lintas mesin di luar lingkup.
- Tidak aman di filesystem jaringan (WAL).
- Dua repository berbeda tidak dapat berbagi satu papan sampai multi-project dibangun.

## Alternatif

- File markdown/JSON di repo: tidak atomik, konflik merge, agent saling menimpa.
- Dolt (seperti Beads): kuat tetapi berat untuk satu developer.
- Server lokal: harus menyala terus; menambah titik gagal.
