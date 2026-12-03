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

`OPENTASK_ASCII=1` atau `TERM=dumb` memakai ASCII. `NO_COLOR` mematikan warna.

## 4. Sudah ada sekarang (CLI)

`opentask list`, `show`, `log`, `agents`, `ready` memakai tema dan simbol yang sama. Pohon task dengan cabang `├─ └─`, progress bar, dan hitung mundur lease sudah tampil di CLI. Artinya TUI nanti hanya menambah interaksi, bukan gaya baru.

## 5. TUI (V0.5), Ink

Perintah: `opentask board`.

```
╭ OpenTask · myrepo ─────────╮
│ ▰▰▰▰▱▱▱  4/9 selesai       │
╰────────────────────────────╯
╭ Agents ────────────────────╮  ╭ Detail ───────────────────╮
│ ● opencode#1  Auth API  12m│  │ ◐ OT-3 Authentication API │
│ ● claude      Login UI   3m│  │ files  src/api/auth/**    │
│ ○ opencode#2  idle         │  │ ○ refresh token dirotasi  │
╰────────────────────────────╯  ╰───────────────────────────╯
╭ Tasks ─────────────────────╮  ╭ Activity ─────────────────╮
│ ✓ DB schema                │  │ 19:42 ◉ hashing → review  │
│ ◐ Auth API     ▸ opencode  │  │ 19:41 ⇄ handoff schema    │
╰────────────────────────────╯  ╰───────────────────────────╯
 ↑↓ pilih  ⏎ detail  n baru  e edit  a assign  p pause  c cancel  r review  / cari  ? bantuan  q keluar
```

Layar: Overview (progress, ringkasan, agent aktif, blocked), Tasks (pohon, status, prioritas, assignee, dependency), Agents (identitas, task, lease, riwayat), Activity (event log), Task Details (deskripsi, contract, acceptance, dependency, riwayat).

Manusia dapat membuat, mengedit, assign, pause (block), cancel, dan review dari TUI.

**Refresh:** polling ringan `engine.dataVersion()` (`PRAGMA data_version`); render ulang hanya bila nilainya berubah. Tidak ada daemon.

**Lebar sempit:** panel menumpuk menjadi satu kolom di bawah ~100 kolom.

## 6. Aksesibilitas

Status tidak pernah hanya diwakili warna (selalu ada glyph dan kata). `NO_COLOR` dan fallback ASCII didukung sejak awal.
