# 0015 — Aturan git untuk agent

Status: Diterima (2026-12-05).

## Konteks

Agent yang bekerja lewat OpenTask meninggalkan jejak di git. Dalam praktik jejak itu berantakan dan bocor: agent menjalankan `git config user.name "opencode#1"` sehingga identitas pemilik repo tertimpa, commit berjudul `OT-3: fix` atau `oc1 add cart`, dan branch `ot-3` atau `opencode-1/work`. Riwayat git hidup lebih lama daripada database OpenTask (yang berada di luar git, ADR 0001), dan id task atau nama agent tidak berarti apa-apa bagi orang yang membaca repo tanpa OpenTask. Pemilik repo ingin riwayat yang rapi seperti ditulis manusia: identitas git miliknya (konfigurasi global), judul pendek, nama branch yang menjelaskan isinya. Tautan ke task tetap berguna, tetapi tempatnya di badan commit.

## Keputusan

1. **Identitas git bukan urusan agent.** Agent commit dengan konfigurasi git yang ada (global). Ia tidak menjalankan `git config user.*` dan tidak memakai `--author`. OpenTask tidak menulis konfigurasi git apa pun. `opentask doctor` hanya memeriksa dan memperingatkan: identitas kosong, atau repo yang menimpa identitas global.
2. **Subjek commit bersih.** Untuk agent: tidak kosong, paling banyak 72 karakter, tanpa id task (`OT-3`, `OT_3`, `task #3`) dan tanpa nama agent (`opencode`, `claude`, `codex`, `gemini`, `antigravity`, `cursor`, `copilot`, `agent` diikuti `#n`/`@n`/`-n`, `oc1`, atau id agent yang sedang bertugas). Tautan ditaruh di badan: `Task: OT-3`, `Agent: opencode#1`.
3. **Nama branch bersih.** `opentask work` tanpa `--branch` memakai `feat/<slug judul task>`, dengan akhiran `-2`, `-3` bila nama sudah ada. Nama branch yang memuat id task atau nama agent ditolak oleh hook dan diperingatkan oleh `doctor`.
4. **Penegakan lewat hook opsional.** `opentask hook install` menulis `commit-msg` yang menjalankan `opentask hook message <file>`, di samping `pre-commit` (ADR 0008 / V0.4). Penolakan memberi subjek pengganti dan baris badan yang disarankan, supaya agent dapat memperbaiki sendiri. Pemeriksa berupa fungsi murni (`src/cli/gitrules.ts`) yang diuji terpisah dari git.
5. **Human selalu lolos.** Aturan ini untuk agent. Merge, revert, `fixup!`, `squash!`, dan `amend!` dilewati.
6. **Panduan agent.** Blok AGENTS.md dan skill `opentask-worker` menyatakan aturan yang sama, termasuk "jangan push, jangan merge".

## Konsekuensi

- Perilaku berubah: `opentask work` tanpa `--branch` tidak lagi menghasilkan `ot-<id>`. Pemakai yang bergantung pada nama itu memakai `--branch`.
- Hook hanya melindungi dari kelalaian. Agent yang menjalankan `git commit --no-verify` atau menghapus hook tidak tertahan; identitas agent pun tidak diautentikasi (ADR 0009). Ini lapisan kerapian, bukan keamanan.
- Daftar nama agent dalam `gitrules.ts` adalah heuristik. Nama yang tidak dikenal lolos kecuali sama dengan id agent yang sedang bertugas. Daftar itu mudah diperluas.
- Pemilik repo yang memang ingin id task di subjek dapat tidak memasang hook; blok AGENTS.md dapat disunting sesuai kebutuhan.
- `hook install` yang dijalankan ulang menulis hook baru bila belum ada dan tidak menimpa hook milik orang lain (`--force`).

## Alternatif

- **OpenTask menulis konfigurasi git agent (`user.name` lokal).** Ditolak: menimpa identitas pemilik, yang justru ingin dihindari.
- **Hanya instruksi, tanpa hook.** Instruksi saja sering diabaikan saat konteks panjang; hook memberi umpan balik seketika dengan perbaikan yang dapat ditiru. Hook tetap opsional.
- **Menulis ulang pesan commit otomatis.** Ditolak: mengubah apa yang ditulis agent secara diam-diam lebih membingungkan daripada menolak dengan saran.
- **Menambahkan trailer otomatis.** Ditunda: butuh `prepare-commit-msg` dan pengetahuan tentang claim aktif; badan commit yang ditulis agent sudah cukup.
