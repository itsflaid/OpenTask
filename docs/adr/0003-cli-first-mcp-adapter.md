# 0003 — CLI dulu; MCP sebagai adapter tipis

Status: Diterima

## Konteks

Brief menempatkan MCP di V0.5. Namun MCP bersifat pull-only (server tidak dapat membangunkan agent), konfigurasinya berbeda di tiap agent, dan setiap tool memakan konteks. Yang dipahami semua agent coding: menjalankan shell dan membaca `AGENTS.md`/skills.

## Keputusan

- CLI (`opentask agent ...`) adalah antarmuka agent utama dari V0.1, dengan instruksi di `AGENTS.md` dan skills.
- MCP datang di V0.2 sebagai adapter tipis di atas engine yang sama, mencerminkan `opentask agent` satu-satu (sembilan tool).
- Permukaan MCP hanya agent: tidak ada tool approve/cancel.

## Konsekuensi

- Dapat dipakai sehari-hari sejak V0.1 dengan agent mana pun yang punya shell.
- Permukaan agent sengaja kecil; menambah command berarti menambah beban konteks di setiap agent.
- MCP memberi pengerasan (tidak ada tool human), tetapi bukan prasyarat.

## Alternatif

MCP sebagai fondasi: mengecualikan agent tanpa dukungan MCP, dan memaksa engine dibentuk oleh protokol.
