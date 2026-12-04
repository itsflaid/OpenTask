# Desain tampilan: CLI dan TUI

Pratinjau interaktif (tiga palette, task dapat diklik): buka `docs/preview/opentask-tui.html` di browser.

Keputusan: **Catppuccin Mocha**, satu warna aksen. Hangat dan pastel, bukan "hijau di atas hitam".

## 1. Yang membuatnya tidak polos

- **Warna menandakan status**, tidak pernah dekorasi. Satu status = satu warna, konsisten di mana pun.
- **Glyph status** pada setiap task.
- **Panel dengan border rounded dan judul**, teks sekunder redup, item terpilih tebal.
- **Warna per agent**: OpenCode teal, Claude Code peach, lainnya lavender.
- **Progress bar** `▰▰▱▱` dan hitung mundur lease pada task yang berjalan.
- **Bar tombol di bawah** seperti lazygit.
- **Empty state yang ramah** ("Belum ada task. Coba `opentask add`").

## 2. Token tema

Kode tidak pernah memakai warna palet langsung; ia meminta *peran* (`src/theme/index.ts`). Tema kedua adalah objek kedua dengan kunci yang sama.

| Peran | Mocha | Dipakai untuk |
|---|---|---|
| `bg` | `#1e1e2e` base | Latar |
| `deep` | `#181825` mantle | Bilah judul, blok kode |
| `line` | `#45475a` surface1 | Border |
| `selection` | `#313244` surface0 | Baris terpilih |
| `fg` | `#cdd6f4` text | Teks utama |
| `dim` | `#a6adc8` subtext0 | Teks sekunder |
| `muted` | `#7f849c` overlay1 | Id, label, tersier |
| `accent` | `#cba6f7` mauve | Judul panel, task `ready`, brand |
| `info` | `#89b4fa` blue | Sedang berjalan |
| `ok` | `#a6e3a1` green | Selesai |
| `warn` | `#f9e2af` yellow | Review, lease habis |
| `err` | `#f38ba8` red | Blocked, penolakan |
| `agentOpencode` / `agentClaude` / `agentOther` | teal / peach / lavender | Nama agent |

## 3. Status ke simbol dan warna

| Tampilan | Unicode | ASCII | Warna |
|---|---|---|---|
| draft | `◌` | `.` | muted |
| menunggu dependency | `○` | `o` | muted |
| siap diambil | `◇` | `*` | accent |
| berjalan | `◐` | `~` | info |
| berjalan, lease habis | `◐` | `~` | warn |
| blocked | `⊘` | `!` | err |
| review | `◉` | `?` | warn |
| selesai | `✓` | `v` | ok |
| dibatalkan | `✗` | `x` | muted |

`OPENTASK_ASCII=1` atau `TERM=dumb` memakai ASCII (border klasik `+-|`). `NO_COLOR` mematikan warna; baris terpilih memakai inverse dan status tetap punya glyph dan kata.

## 4. Sudah ada sekarang (CLI)

`opentask list`, `show`, `log`, `agents`, `ready` memakai tema dan simbol yang sama. Pohon task dengan cabang `├─ └─`, progress bar, dan hitung mundur lease sudah tampil di CLI. Artinya TUI nanti hanya menambah interaksi, bukan gaya baru.

## 5. TUI (V0.5), Ink

Perintah: `opentask board`. Keputusan teknis di ADR 0013. Papan selalu bertindak sebagai `HUMAN`; ia menolak berjalan di sesi agent (`OPENTASK_AGENT`) atau tanpa terminal.

### Layout

Lebar ≥ 100 kolom: dua kolom. Kiri **Tasks** (pohon) dan **Agents**; kanan **Detail** dan **Activity**. Di atas ada satu baris header (progress, jumlah ready, review, blocked, stale, agent), di bawah bar tombol yang berubah sesuai status task terpilih.

```
 ◆ OpenTask  myrepo                          ▰▰▰▱▱▱ 3/9 done   ◇ 2 ready   ● 2 agents
╭─ Tasks ──────────────── 1/9 ─╮╭─ OT-3 ──────────────────────────╮
│▌ ▾ ◐ OT-1 Checkout       1/3 ││ ◐ OT-3  Cart API                │
│  ├─ ✓ OT-2 Cart schema       ││ in progress · opencode#1        │
│  ├─ ◐ OT-3 Cart API  opencode││ ▸ Waiting on opencode#1.        │
│  └─ ○ OT-4 Cart page  ← OT-3 ││ files  src/api/**               │
╰──────────────────────────────╯╰─────────────────────────────────╯
╭─ Agents ─────────────────────╮╭─ Activity ──── newest first ────╮
│ ● opencode#1  OT-3      12:40││ 19:42 opencode#1 OT-3 note ...  │
╰──────────────────────────────╯╰─────────────────────────────────╯
 r review  p pause  e edit  n new  c cancel  / find  f filter  ? help  q quit
```

Lebar 44-99 kolom: satu panel penuh dengan strip tab `1 Tasks  2 Detail  3 Agents  4 Activity` (tombol `1`-`4`). Di bawah 44 kolom atau 12 baris papan hanya menampilkan pesan ukuran minimum.

### Keymap

| Tombol | Fungsi |
|---|---|
| `↑ ↓` `j k`, `g` `G`, `PgUp` `PgDn` | Pilih task, awal, akhir, per halaman |
| `h` `l` `Space` `Enter` | Lipat atau buka grup; `h` pada anak naik ke induk |
| `Tab` `Shift-Tab`, `1`-`4` | Pindah panel |
| `J` `K`, `Ctrl-d` `Ctrl-u` | Gulir Detail |
| `/` | Cari judul, nomor OT, atau nama agent (`Esc` menghapus) |
| `f` | Putar filter: open, all, ready, running, review, blocked |
| `n` `N` `e` | Task baru, subtask dari yang terpilih, ubah |
| `a` | Setujui proposal agent (rekursif untuk grup) |
| `r` | Review kerja yang di-submit: `a` setuju, `x` kirim balik dengan komentar |
| `p` `u` | Pause dengan alasan wajib, unblock |
| `x` | Ambil task dari agent (dengan konfirmasi) |
| `c` `o` | Batalkan beserta subtask (dengan konfirmasi), buka kembali |
| `d` `D` | Buat task menunggu task lain, berhenti menunggu |
| `@` | Cadangkan task untuk satu agent |
| `R` | Kembalikan task dengan lease habis ke antrean |
| `?` `q` | Bantuan, keluar |

Tombol yang tidak berlaku tidak gagal diam-diam: papan menjelaskan alasannya di toast ("OT-2 has not been submitted for review"). Error engine (misalnya `E_CYCLE`) tampil di dalam dialog tanpa menutupnya.

### Perilaku

- **Refresh:** polling `engine.dataVersion()` (`PRAGMA data_version`) setiap 500 ms; render ulang hanya bila nilainya berubah. Tulisan papan sendiri tidak menaikkan nilai itu, jadi papan memuat ulang setelah tiap aksi. Tidak ada daemon.
- **Next step:** Detail selalu memuat satu kalimat "apa selanjutnya" untuk task terpilih ("Submitted for your review. Press r.").
- **Form:** Title (wajib), About, Files, Check, Done when, Priority (0-3), Reserved for. `Tab` pindah field, `Ctrl-S` simpan, `Esc` batal. Saat mengedit hanya field yang berubah dikirim.
- **Satu frame:** `opentask board --once [--width n --height n]` mencetak satu frame teks polos untuk tes, tangkapan layar dan laporan bug.

## 6. Aksesibilitas

Status tidak pernah hanya diwakili warna (selalu ada glyph dan kata). `NO_COLOR` dan fallback ASCII didukung sejak awal.
