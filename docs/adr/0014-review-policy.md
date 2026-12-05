# 0014 — Review policy: human, peer, atau self

Status: Diterima (2026-12-04). Merevisi sebagian ADR 0006.

## Konteks

ADR 0006 memutuskan hanya manusia yang menandai `done`, karena akar masalahnya adalah agent yang menilai pekerjaannya sendiri. Dalam pemakaian nyata manusia menjadi titik kemacetan: banyak task kecil (rename, tes tambahan, dokumen) menunggu persetujuan padahal agent lain dapat memeriksanya, dan manusia hanya ingin dilibatkan bila perlu. ADR 0006 sendiri menyebut "agent reviewer yang menyetujui" sebagai alternatif yang ditolak karena mengulang masalah yang sama dengan pelaku berbeda. Yang dikhawatirkan sebenarnya adalah penilai yang sama dengan pelaku, dan pendelegasian yang tidak dipilih manusia.

## Keputusan

Setiap task punya **review policy** yang hanya dapat ditetapkan manusia:

- `human` (default, perilaku 0.1.0): manusia yang memutuskan.
- `peer`: agent lain dapat approve (→ `done`) atau reject (→ `todo`). Manusia tetap boleh memutuskan kapan saja.
- `self`: agent wajib menulis self-review (apa yang diperiksa terhadap tiap acceptance criterion) sebelum `submit`. Self-review dicatat, tetapi **tidak pernah memutuskan**; manusia yang memutuskan.

Aturan keamanan, semuanya ditegakkan engine di dalam transaksi:

1. **Manusia yang memilih pendelegasian.** Agent tidak dapat menetapkan atau mengubah policy (`task.policy` hanya human), termasuk pada draft buatannya. Sub-task mewarisi policy induk bila tidak disebut, supaya satu pilihan pada grup berlaku untuk seluruh isinya.
2. **Penilai bukan pelaku.** Agent tidak dapat me-review task yang ia submit, atau task yang pernah ia pegang (claim mana pun, epoch mana pun). Antrean `agent reviews` hanya menampilkan task yang boleh ia nilai.
3. **Komentar wajib** untuk approve maupun reject: penilai harus menyebut apa yang ia periksa.
4. **Approve peer butuh bukti yang tidak buruk.** Bila evidence `failed` atau `skipped` (submit dengan `--no-verify`), peer hanya dapat reject; hanya manusia yang dapat approve. `passed` dan `none` (task tanpa `verify_cmd`) diizinkan.
5. **Batas ronde.** Setiap reject peer menambah hitungan. Setelah `maxPeerRounds` (3) reject, submit berikutnya ditandai `escalated`: event `task.escalated`, peer ditolak (`E_FORBIDDEN`), hanya manusia yang memutuskan. Manusia yang mengubah policy atau membuka kembali task mengulang hitungan dari nol.
6. **Manusia selalu dapat menimpa.** `opentask review` dan tombol `r` di papan tidak terpengaruh policy.
7. **Semua tercatat.** Tabel `review` menyimpan tiap keputusan (kind `self`/`peer`/`human`, penilai, verdict, komentar, status evidence, ronde, epoch); event `task.reviewed` mencatat `by` dan `round`. `history <id>` menampilkannya.

Permukaan agent bertambah dua perintah: `agent reviews` dan `agent review <id> approve|reject -m` (MCP: `reviews`, `review`), serta opsi `--self-review` pada `submit`.

## Konsekuensi

- Invarian "done hanya oleh human" menjadi "done oleh human, atau oleh agent lain bila manusia memilih `peer` untuk task itu". Test lama diperbarui; tes baru memeriksa semua kasus penyalahgunaan di atas.
- Identitas agent tidak diautentikasi (lihat `docs/PERMISSIONS.md`): dua proses yang berpura-pura menjadi agent berbeda dapat saling menyetujui. `peer` melindungi dari kesalahan dan kemalasan, bukan dari agent yang sengaja curang. Bila itu ancamannya, pakai `human`.
- Migrasi 4 menambah kolom `review_policy`, `review_rounds`, `review_escalated` pada `task` dan tabel `review`. Task lama menjadi `human`, jadi perilaku tidak berubah. **Versi 0.1.0 yang membuka database yang sudah dimigrasi menolak dengan `E_SCHEMA_TOO_NEW`** (disengaja, lihat `dev-add-migration`); semua pemakai satu repo perlu versi yang sama.
- Pemakai yang menjalankan `opentask init` ulang mendapat blok AGENTS.md dan skill baru.

## Alternatif

- **Hanya manusia (status quo).** Aman tetapi kemacetan tetap. Tetap menjadi default.
- **Agent mengakhiri pekerjaannya sendiri (`self` → done).** Ditolak: mengulang masalah inti ADR 0006. Self-review hanya menambah catatan untuk manusia.
- **Policy global di konfigurasi.** Terlalu kasar; risikonya berbeda per task. Pewarisan dari induk memberi kemudahan yang sama tanpa membuat aturan tersembunyi.
- **Quorum (dua peer).** Menambah kompleksitas sebelum ada bukti bahwa satu peer tidak cukup.
