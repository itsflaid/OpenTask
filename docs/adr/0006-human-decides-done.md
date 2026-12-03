# 0006 — Hanya manusia yang menandai selesai

Status: Diterima

## Konteks

Salah satu masalah inti: agent mengklaim selesai tanpa bukti. Kepercayaan pada laporan agent sendiri adalah akar masalahnya.

## Keputusan

- Agent hanya dapat `submit`, yang memindahkan task ke `review`.
- Hanya manusia yang dapat `review approve` (→ `done`) atau `reject` (→ `todo`).
- V0.4 menambahkan runner untuk `verify_cmd` dan evidence tersimpan sebagai pendukung keputusan manusia, bukan penggantinya.
- Sekarang `submit` mencatat `evidence: "none"` secara eksplisit.

## Konsekuensi

- Agent tidak dapat menutup pekerjaannya sendiri, dan itu terlihat di log.
- Manusia menjadi titik kemacetan; bukti otomatis (V0.4) dan skill `opentask-review` mengurangi beban memeriksa.
- Pertanyaan terbuka: apakah verifikasi yang gagal harus menolak `submit` secara default.

## Alternatif

Agent reviewer yang menyetujui: mengulang masalah yang sama dengan pelaku berbeda. Skill `opentask-review` hanya menyiapkan laporan; keputusan tetap manusia.
