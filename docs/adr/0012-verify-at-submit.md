# 0012 — Verifikasi saat submit, evidence tersimpan, gate

Status: Diterima

## Konteks

ADR 0006 memutuskan hanya manusia yang `done`, tapi `submit` selama ini mempercayai kata agent ("14 tes lulus"). V0.4 menambahkan runner `verify_cmd`. Karena engine tidak punya proses latar dan harus tetap sinkron, `submit` menjalankan command sinkron. Pertanyaan terbuka di ADR 0006: gagal → ditolak atau hanya dicatat?

## Keputusan

1. **`verify_cmd` dijalankan di worktree pemegang saat `submit`.** Shell sinkron, timeout (default 10 menit), `cwd` = `claim.worktree`, kalau tidak ada `process.cwd()`. Tidak ada background process. **Tidak menahan transaksi database** — engine membaca, menjalankan command, lalu membuka `BEGIN IMMEDIATE` dan memeriksa ulang bahwa claim yang sama masih dipegang. Kalau berubah selama verifikasi, submit `E_NOT_OWNER`. Command dijalankan sebagai pengguna OS; ini lapisan verifikasi, bukan sandbox (ADR 0009).
2. **Evidence disimpan.** `task.evidence` + event `task.submitted`. Bentuk: `status` (`passed`/`failed`/`skipped`/`none`), `ranAt`, `runs[]` per command: `cmd`, `cwd`, `exitCode`, `timedOut`, `durationMs`, `sha` (`git rev-parse HEAD`, null di luar git), `tail` (ujung output maks ~2000 karakter). Event `task.reviewed` mencatat `evidence`. Migrasi 3 menambah kolom `task.evidence`. Baris rusak diperlakukan `null`, bukan galat.
3. **Gate default: verifikasi gagal → `E_VERIFY_FAILED`.** Task tetap `in_progress`, claim tetap dipegang, tidak ada evidence baru. `submit --no-verify` (CLI) / `verify: false` mencatat `skipped`; `verifyGate: false` mencatat `failed` tapi tetap submit; `with_deps`/`--with-deps` menambah `verify_cmd` dependency `done`. Tanpa `verify_cmd` = `none`. **Keputusan akhir tetap human** (ADR 0006); evidence mendukung, tidak memblokir `review approve`.
4. **Hook git opsional.** `opentask hook install` menulis pre-commit `opentask hook check`. Agent hanya boleh commit file di dalam scope claim aktif di worktree itu (`E_OUT_OF_SCOPE`); human selalu boleh. Matching glob konservatif. Tidak menimpa hook yang tidak kami tulis. Scope tetap advisory di engine (ADR 0008); ini lapisan pengerasan, bisa dihapus.

## Konsekuensi

- Submit bisa berjalan lama (menunggu test). Tidak memblokir agent lain karena tidak menahan write lock.
- `verify_cmd` adalah perintah shell arbitrer; itu memang fungsinya. Manusia yang menulisnya.
- Pemanggil MCP `submit` juga digerbang; tool `submit` menambah `with_deps` opsional, tool count tetap.
- Hook menambah ketergantungan `opentask` di PATH untuk git.

## Alternatif

- Hanya mencatat tanpa memblokir (dicatat sebagai opsi `verifyGate: false`, bukan default; ADR 0006 menolak).
- Background watcher / antrian verifikasi terpisah: bertentangan dengan "tidak ada proses latar".
