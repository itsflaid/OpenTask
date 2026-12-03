# 0004 — Lease lazy tanpa heartbeat atau daemon

Status: Diterima

## Konteks

Task yang ditinggalkan agent yang crash tidak boleh berstatus `in_progress` selamanya. Brief mengusulkan heartbeat dan registrasi agent. Tetapi agent LLM tidak berjalan di antara pemanggilan tool: tidak ada proses yang dapat mengirim denyut.

## Keputusan

- Claim membawa lease (default 30 menit, maksimum 24 jam). Setiap `note` memperpanjangnya.
- Tidak ada proses latar. Lease yang habis dipulihkan *lazy*: di awal `claim`, pada pembacaan antrean `ready`, di `list`, dan lewat `opentask reap`.
- Task yang habis lease-nya kembali ke `todo`; claim ditutup dengan alasan `expired`; pemegang lama menerima `E_NOT_OWNER` bila mencoba bertindak.
- Identitas agent diturunkan (`OPENTASK_AGENT` atau `provider@worktree`); tidak ada registry yang harus didaftarkan.

## Konsekuensi

- Tidak ada daemon yang harus dijaga hidup; nol konfigurasi.
- Agent yang lambat hanya tergeser bila ada yang menginginkan task-nya; bila ia kembali lebih dulu, task tetap miliknya.
- Deteksi bersifat pasif: tidak ada notifikasi saat lease habis. Task ditandai `stale` di tampilan.
- Setelah laptop sleep, semua lease tampak habis, tetapi tidak ada yang langsung dibatalkan.

## Alternatif

Heartbeat dari agent (tidak realistis), daemon pemantau (titik gagal baru), timeout tetap tanpa perpanjangan (memutus kerja panjang yang sah).
