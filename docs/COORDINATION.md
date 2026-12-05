# Koordinasi: identitas, claim, lease, scope, handoff

Dokumen ini menjelaskan apa yang sebenarnya dilakukan engine saat beberapa agent bekerja bersamaan, termasuk batasannya.

## 1. Identitas agent

Urutan penentuan nama (`src/cli/identity.ts`):

1. `opentask agent --as <name> ...`
2. `OPENTASK_AGENT`
3. Turunan: `<provider>@<nama folder worktree>`; provider dari `OPENTASK_PROVIDER`, atau awalan nama sebelum `#`, `@`, `:`, atau `agent`.

Aturan praktis:

- Set `OPENTASK_AGENT` **saat meluncurkan** agent (`OPENTASK_AGENT=opencode#1 opencode`). Jangan mengandalkan `export` di dalam session: banyak harness menjalankan tiap perintah di shell baru.
- Dua agent di worktree yang sama **harus** punya nama berbeda, kalau tidak mereka dianggap satu agent.
- Satu agent per worktree adalah pola yang disarankan.
- Identitas bersifat deklaratif, bukan autentikasi (`docs/PERMISSIONS.md`).

## 2. Claim

`claimTask` berjalan dalam satu transaksi `BEGIN IMMEDIATE`. Urutan pemeriksaan:

1. Pulihkan lease yang habis (reap).
2. Task ada (`E_NOT_FOUND`).
3. Tidak ada claim aktif (`E_CLAIMED`, memuat nama pemegang dan kapan lease berakhir).
4. Status `todo` (`E_INVALID_TRANSITION`). Draft, blocked, review, dan done tidak dapat di-claim.
5. Bukan container (`E_CONTAINER`).
6. Semua dependency selesai (`E_NOT_READY`, memuat daftar yang ditunggu).
7. Bila ada `assignee_hint`: agent cocok berdasarkan nama atau provider (`E_NOT_ASSIGNED`).
8. File scope tidak overlap dengan claim aktif lain (`E_SCOPE_CONFLICT`, memuat siapa memegang pola apa).
9. Tulis claim (epoch baru), tulis scope, ubah status ke `in_progress`, catat event.

Hasilnya memuat `previous` (claim sebelumnya pada task itu, bila ada) dan `warnings` (`no_file_scope` bila tidak ada file dideklarasikan).

Karena langkah 3–9 berada dalam satu transaksi yang memegang kunci tulis, dua proses yang berlomba untuk task yang sama menghasilkan tepat satu pemenang. Pemenang tunggal diverifikasi oleh `tests/race.test.ts` dengan delapan proses nyata.

## 3. Lease dan recovery

- Default **30 menit**; dapat diubah per claim (`--lease 2h`), maksimum 24 jam.
- Diperpanjang oleh `agent note` (juga memperbarui `last_seen` agent). Engine punya `touch` tanpa catatan; belum ada command CLI-nya, ia disiapkan untuk MCP. Tidak ada heartbeat terpisah: agent LLM hanya "hidup" saat memanggil tool, jadi catatan progress sekaligus menjadi tanda hidup.
- **Reaper lazy.** Tidak ada proses latar. Lease yang habis dipulihkan di awal `claim`, di `readyTasks()` (dipakai `opentask ready` dan `agent ready`), di `opentask list`, dan oleh `opentask reap`. Task kembali ke `todo`, claim ditutup dengan alasan `expired`, event `claim.expired` dicatat oleh aktor `system`.
- **Worktree hilang.** Claim aktif yang kolom `worktree`-nya sudah tidak ada di filesystem dilepas lebih awal, tanpa menunggu lease habis: task kembali ke `todo` dan event `claim.released` dicatat dengan `reason: worktree_missing`. Pemicunya `opentask reap` (reaper lazy yang sama, juga saat `ready`/`list`); aktor internalnya `system`. Hanya human atau aktor system internal yang boleh memanggil aksi ini — agent mendapat `E_FORBIDDEN`, sama seperti forced release. Claim tanpa `worktree`, atau yang worktree-nya masih ada, tidak disentuh. Karena kolom `release_reason` hanya menerima alasan yang dikenal skema, kolomnya diisi `reassigned`; alasan sebenarnya ada di payload event.
- Akibat desain: **agent yang lambat hanya tergeser bila ada yang menginginkan task-nya.** Sebelum itu, bila ia kembali dan memanggil `note`, lease-nya hidup lagi. Task yang lease-nya habis namun belum di-reap ditandai `stale` di `list` dan `agent mine`.
- Setelah task diambil agent lain, pemegang lama menerima `E_NOT_OWNER` untuk `touch`, `note`, `release`, dan `submit`. Pesan error menjelaskan bila penyebabnya lease yang habis.
- **Epoch** naik tiap claim baru pada task yang sama, sehingga riwayat siapa memegang task kapan selalu terlihat.

## 4. File scope

Setiap claim mendeklarasikan pola file (`--files "src/api/**"`), default dari contract. Dua claim aktif pada task berbeda tidak boleh overlap.

`scopesOverlap` (`src/shared/glob.ts`) bersifat **konservatif**: lebih baik melaporkan overlap yang tidak nyata (false positive) daripada melewatkan yang nyata. Aturannya:

- Pola dinormalisasi: separator `/`, tanpa `./`, akhiran `/` menjadi `/**`.
- Dua pola tidak overlap bila awalan literalnya (segmen sebelum karakter glob pertama) berbeda.
- Pola tanpa `**` dan tanpa `{}` memiliki kedalaman tetap; bila kedalaman minimum yang satu melebihi kedalaman tetap yang lain, tidak overlap.
- Selain itu dianggap overlap. Nama polos tanpa glob (`src/api`) dianggap bisa menutupi isi folder itu.

**Batas yang perlu diketahui:** scope bersifat *advisory*. OpenTask tidak membaca filesystem dan tidak mencegah agent mengedit file lain. Isolasi nyata datang dari satu worktree per agent. Pemeriksaan otomatis (hook git yang menolak commit di luar scope) ada di daftar ide, bukan di MVP.

Mengubah `scope.files` pada task yang sedang di-claim tidak mengubah scope claim; ubah dengan release lalu claim ulang.

## 5. Handoff

Handoff adalah satu-satunya hal yang dibaca agent berikutnya selain repository. Karena itu ia disimpan sebagai bidang, bukan teks bebas yang harus diurai ulang.

- `agent handoff <id>` menulis handoff untuk claim yang sedang dipegang: `--done`, `--remaining`, `--decision` (berulang), `--watch-out`, `--files` (berulang), `--verify`, `--branch`. Menulis ulang hanya mengganti bidang yang diberikan; bidang lain dipertahankan.
- Tool MCP `handoff` melakukan hal yang sama.
- `agent show <id>` menampilkan handoff terakhir; claim berikutnya menampilkannya lebih dulu, sebelum contract.
- `agent release <id> -m "<keadaan pekerjaan>"` tetap melepas claim dan mencatat alasan; handoff terstruktur tidak hilang saat release.
- Claim berikutnya menampilkan `previous` (agent, epoch, alasan rilis) dan peringatan `taken over from ...`.
- `agent block` untuk berhenti karena sesuatu di luar repo: task keluar dari antrean sampai human `unblock`.

Format yang dianjurkan tetap di `skills/opentask-handoff/SKILL.md` (Done / Remaining / Decisions / Watch out / Files / Verify / Branch), tetapi sekarang tiap bidang punya tempatnya sendiri.

Handoff juga ikut pada export markdown (`opentask export`) sebagai bagian `### Handoff`, sehingga rencana dan keadaan pekerjaan bisa dipindahkan bersama.

### 5a. Export/import markdown

`opentask export [id] [-o plan.md]` menulis seluruh board (atau satu task beserta turunannya) sebagai markdown datar. `opentask import <file> [--approve]` membuat task baru dari berkas itu: default draft, `--approve` langsung `todo`. Referensi `OT-<n>` di dalam berkas dipetakan ke id baru; referensi yang tidak ada di berkas dilaporkan sebagai `unresolved` dan tidak menggagalkan import. Status asal tidak dipaksakan; database tetap sumber kebenaran.

## 6. Contract berubah saat dikerjakan

Mengubah contract atau `verify_cmd` menaikkan `contract_version`. Pemegang claim yang berikutnya memanggil `note`/`touch` menerima `contractChanged: true` sekali, lalu diminta membaca ulang dengan `agent show`.

Saat claim dirilis, engine menyimpan snapshot contract ke baris claim. Claim berikutnya membandingkan snapshot itu dengan contract sekarang dan menampilkan `contractDiff` (bidang dan baris `+`/`-`/`~`), jadi perubahan yang dibuat setelah rilis tidak hilang begitu saja. Diff kosong pada claim pertama atau bila contract tidak berubah.

## 6a. Verifikasi dan evidence (V0.4)

`submit` tidak mempercayai kata agent. Bila task punya `verify_cmd`, engine menjalankan perintah itu (shell) di **worktree pemegang** sebelum membuka transaksi apa pun, dengan timeout (default 10 menit). **Transaksi database tidak dipegang saat command berjalan.** Saat command selesai, engine memeriksa ulang bahwa claim yang sama masih dipegang; kalau berubah sementara itu, submit gagal dengan `E_NOT_OWNER`.

Evidence disimpan di `task.evidence` (dan di event `task.submitted`): `status` (`passed`/`failed`/`skipped`/`none`), `ranAt`, dan per command: `cmd`, `cwd`, `exitCode`, `timedOut`, `durationMs`, `sha` (commit git saat itu, bila ada), `tail` (ujung output, maks ~2000 karakter).

- **Gate.** Bila verifikasi gagal, `submit` ditolak dengan `E_VERIFY_FAILED`, task tetap `in_progress`, claim tetap dipegang, tidak ada evidence baru tersimpan. Perbaiki dan submit lagi. Gate bisa dimatikan per pemanggil `--no-verify`/`verify: false`, atau global `verifyGate: false`.
- **Skipped.** `submit --no-verify` mencatat `skipped`. Task tanpa `verify_cmd` mencatat `none`. Keduanya boleh; manusia tetap memutuskan.
- **Integration checkpoint.** `submit --with-deps` menjalankan `verify_cmd` tiap dependency langsung yang sudah `done` lebih dulu, lalu `verify_cmd` task sendiri. Gabungannya satu evidence; gagal satu saja memblokir. MCP tool `submit` menerima `with_deps`.
- **Keputusan akhir tetap human.** Evidence mendukung review; `review approve`/`reject` tidak diblokir evidence. Event `task.reviewed` mencatat `evidence`. Skill `opentask-review` tetap menyuruh memeriksa sendiri.
- **Tidak ada background process.** Command dijalankan sinkron saat submit; tidak ada timer di engine.

## 6a-2. Review

Siapa yang memutuskan task di `review` ditentukan **review policy** (ADR 0014), yang hanya dapat ditetapkan manusia (`add --review`, `edit --review`, form papan) dan diwarisi sub-task dari induknya.

| Policy | Yang memutuskan | Catatan |
|---|---|---|
| `human` (default) | manusia | sama dengan 0.1.0 |
| `peer` | agent lain, atau manusia | antrean: `opentask agent reviews` |
| `self` | manusia | `submit` wajib `--self-review`; dicatat, tidak pernah memutuskan |

Untuk `peer`, engine menolak (`E_FORBIDDEN`) bila: task bukan `peer`; sudah eskalasi; pemanggil yang men-submit atau pernah memegang task itu; atau (hanya untuk approve) evidence `failed`/`skipped`. Komentar wajib (`E_INVALID_INPUT`). Reject mengirim task kembali ke `todo` dan menambah `review_rounds`; setelah 3 reject, submit berikutnya menjadi `escalated` (event `task.escalated`) dan hanya manusia yang boleh memutuskan. Dua penilai yang berebut: yang kedua mendapat `E_INVALID_TRANSITION`.

Setiap keputusan masuk tabel `review` dan event `task.reviewed` (`by`: `human`/`peer`, `round`); `opentask history <id>` menampilkannya. Identitas agent tidak diautentikasi, jadi `peer` melindungi dari kelalaian, bukan dari kecurangan yang disengaja.

## 6b. Hook git opsional

`opentask hook install` menulis `pre-commit` yang menjalankan `opentask hook check`. Untuk **agent**, commit ditolak `E_OUT_OF_SCOPE` bila file yang di-stage tidak ada dalam scope claim yang dipegang di worktree ini, atau bila agent tidak memegang claim apa pun. **Human selalu boleh.** Scope tetap advisory untuk engine; hook ini lapisan tambahan yang bisa dihapus. Refuses menimpa hook yang tidak kami tulis (`--force`). Tidak ada file staged = lolos.

`hook install` juga menulis `commit-msg` yang menjalankan `opentask hook message <file>` (ADR 0015). Untuk **agent**, commit ditolak `E_INVALID_INPUT` bila subjek lebih dari 72 karakter, kosong, memuat id task (`OT-3`, `task #3`) atau nama agent (`opencode#1`, `oc1`, nama agent yang sedang bertugas), atau bila branch saat ini bernama demikian. Pesan galat memberi subjek pengganti dan baris `Task:`/`Agent:` untuk badan commit. Merge, revert, fixup, dan squash dilewati; human selalu boleh. `opentask work` tanpa `--branch` menamai branch dari judul task (`feat/<slug>`, `-2` bila sudah ada), bukan dari id. `opentask doctor` memeriksa identitas git (peringatan bila repo menimpa konfigurasi global atau identitas kosong), hook, dan nama branch.

## 7. Kode error

| Kode | Arti | Respons yang tepat |
|---|---|---|
| `E_NOT_FOUND` | Task tidak ada | Periksa id |
| `E_INVALID_INPUT` | Masukan tidak valid | Perbaiki argumen |
| `E_FORBIDDEN` | Aksi ini bukan untuk pelaku tersebut | Jangan mencari jalan pintas; minta human |
| `E_INVALID_TRANSITION` | Status tidak mengizinkan aksi | Lihat status saat ini |
| `E_NOT_READY` | Dependency belum selesai | Ambil task lain |
| `E_CLAIMED` | Sudah dipegang agent lain | Ambil task lain |
| `E_SCOPE_CONFLICT` | File overlap dengan task berjalan | Persempit scope atau ambil task lain |
| `E_OUT_OF_SCOPE` | File di-stage di luar scope claim (hook git) | Tambahkan ke scope claim atau reset |
| `E_VERIFY_FAILED` | Verifikasi `verify_cmd` gagal saat `submit` | Perbaiki; submit lagi. `--no-verify` hanya bila yakin |
| `E_NOT_OWNER` | Bukan pemegang claim (mungkin lease habis) | Berhenti mengedit; `agent mine` |
| `E_NOT_ASSIGNED` | Task dicadangkan untuk agent lain | Ambil task lain |
| `E_CYCLE` | Dependency membentuk siklus | Ubah dependency |
| `E_CONTAINER` | Task punya subtask | Ambil subtask-nya |
| `E_BUSY` | Database sibuk melebihi 5 detik | Coba lagi |
| `E_SCHEMA_TOO_NEW` | Database ditulis opentask yang lebih baru | Upgrade opentask |
| `E_INTERNAL` | Bug | Laporkan |

Exit code: 0 sukses, 1 kegagalan yang diharapkan (kode di atas), 2 kesalahan internal.

## 8. Skenario kegagalan

| Skenario | Perilaku | Catatan |
|---|---|---|
| Dua agent claim task yang sama bersamaan | Tepat satu menang; lainnya `E_CLAIMED` | Diuji lintas proses |
| Agent crash di tengah task | Lease habis; di-reap saat ada yang claim/`ready`; agent berikutnya melihat `previous` dan catatan | File yang setengah diedit **tidak** dikembalikan; baca `git status`/`diff` |
| Agent lambat tapi hidup (tanpa note > lease) | Task bisa diambil agent lain; pemegang lama mendapat `E_NOT_OWNER` | Risiko dua agent mengedit file yang sama bila satu worktree; gunakan worktree terpisah |
| Laptop sleep lalu bangun | Semua lease tampak habis | Hanya di-reap saat dibutuhkan; pemegang yang kembali lebih dulu mempertahankan task-nya |
| Dua agent bernama sama | Dianggap satu agent | Beri nama berbeda |
| Dependency di-cancel | Dependen tetap menunggu (`waitingOn`) | Human menghapus dependency atau membuka kembali task |
| Review ditolak | Task kembali `todo`, epoch berikutnya naik, catatan tetap ada | |
| Parent dibatalkan | Seluruh subtree dibatalkan, claim aktif ditutup `cancelled` | |
| Agent menambah subtask di bawah task human | Berstatus draft, tidak mengubah induknya sampai disetujui | |
| Database dibuka versi lama | `E_SCHEMA_TOO_NEW` | Tidak menebak |
| Dua proses migrasi bersamaan | Versi dibaca ulang di bawah kunci tulis; hanya satu yang migrasi | |
| Worktree dihapus | `opentask reap` melepas claim lebih awal (event `claim.released`, `reason: worktree_missing`); task kembali `todo` | Reaper lazy juga melakukannya saat `ready`/`list` |
| Database di filesystem jaringan | Tidak didukung | WAL tidak aman di sana |
| Agent mengedit di luar scope | Tidak terdeteksi | Scope advisory; lihat bagian 4 |
