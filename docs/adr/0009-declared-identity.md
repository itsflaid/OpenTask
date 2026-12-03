# 0009 — Identitas dideklarasikan; guard bukan keamanan

Status: Diterima

## Konteks

Engine harus tahu siapa pelaku agar menerapkan matriks izin. OpenTask berjalan lokal sebagai pengguna yang sama dengan agent; berkas database dapat dibaca dan ditulis agent.

## Keputusan

- Antarmuka menentukan `Actor` (human/agent/system); engine menerapkan `can()`.
- Nama agent dari `--as`, `OPENTASK_AGENT`, atau turunan worktree. Bukan kredensial.
- Aksi human sensitif dijaga `gateHuman`: ditolak bila `OPENTASK_AGENT` terisi atau stdin bukan terminal interaktif.
- Dokumentasi menyatakan terus terang bahwa ini pagar untuk agent yang terlalu rajin, bukan batas keamanan.

## Konsekuensi

- Nol konfigurasi dan tanpa token yang harus dikelola.
- Pelaku yang sengaja menghindar dapat melewatinya (menghapus env, pseudo-terminal, menyunting database).
- Pengerasan bertahap: permukaan MCP tanpa tool human (V0.2), token per-aktor, atau pengguna OS terpisah bila dibutuhkan.

## Alternatif

Autentikasi sejak awal: menambah kompleksitas besar tanpa menutup lubang saat agent dan pengguna berbagi akun OS.
