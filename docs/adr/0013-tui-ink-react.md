# 0013 — TUI memakai Ink dan React

Status: Diterima (2026-12-04)

## Konteks

V0.5 menambah `opentask board`: papan interaktif untuk manusia (pohon task, detail, agent, aktivitas, dan semua aksi human). Papan ini perlu layout bertingkat, modal (form, konfirmasi, review), fokus, dan render ulang saat data berubah. Menulis semua itu langsung di atas escape code berarti memelihara renderer terminal, bukan produk.

`docs/DESIGN-TUI.md` sudah memilih Ink sejak awal. Dependency runtime yang ada sengaja sedikit; menambah dependency memerlukan persetujuan manusia dan ADR.

## Keputusan

- Memakai `ink` ^8 dan `react` ^19.3 sebagai dependency runtime; `@types/react` hanya devDependency. JSX dikompilasi `tsc` (`"jsx": "react-jsx"`).
- Ink dan React **hanya dimuat lewat `import()` dinamis** di dalam command `board`. Perintah lain (`list`, `agent ...`, `mcp`) tidak membayar biaya muat dan tidak berubah.
- Logika dipisah dari tampilan: `model.ts`, `views.ts`, `forms.ts`, `dialogs.ts`, `text.ts`, `input.ts` murni (tanpa React) dan diuji unit. Hanya `App.tsx`, `ui.tsx` dan `index.ts` menyentuh Ink.
- Papan hanya memakai API `Engine` yang sama dengan CLI, selalu sebagai `HUMAN`. Ia menolak berjalan bila `OPENTASK_AGENT` terisi atau tidak ada terminal (`gateHuman`), sehingga agent tidak dapat memakainya untuk melewati izin.
- Tanpa daemon: refresh dengan polling `engine.dataVersion()` setiap 500 ms selama papan terbuka, sesuai ADR 0004.
- `opentask board --once [--width n --height n]` mencetak satu frame teks polos tanpa mode interaktif, untuk tes, tangkapan layar dan laporan bug.
- Warna lewat peran palet Catppuccin Mocha; `NO_COLOR` dan `OPENTASK_ASCII` tetap dihormati. Status tidak pernah hanya diwakili warna.

## Konsekuensi

- `node_modules` dan permukaan supply chain bertambah (Ink, React, reconciler, dan turunannya). Versi di-pin dengan caret dan lockfile; pembaruan besar perlu ditinjau.
- Kode TUI dapat diuji tanpa terminal: harness `tests/helpers/board.tsx` menekan tombol sungguhan pada papan yang dirender ke stream palsu.
- Tes yang menjalankan CLI dari sumber di luar folder proyek perlu `TSX_TSCONFIG_PATH` agar tsx memakai setting JSX; build `dist/` tidak terpengaruh.
- Ink tidak punya judul pada border panel; judul digambar manual di tepi atas (`ui.tsx`).

## Alternatif

- **Escape code dan `readline` buatan sendiri.** Tanpa dependency baru, tetapi harus memelihara layout, input, resize dan diffing render. Ditolak karena biayanya lebih besar daripada manfaatnya.
- **blessed / neo-blessed.** Tidak lagi dipelihara aktif dan tidak berbasis komponen. Ditolak.
- **Web dashboard lokal.** Menambah server yang harus menyala dan keluar dari lingkup MVP. Ditolak.
