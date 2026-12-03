# 0007 — Satu package, bukan monorepo

Status: Diterima

## Konteks

Brief mengusulkan `apps/{cli,tui,mcp,web}` dan `packages/{core,database,sdk,adapters,config,shared}`, sambil mencatat bahwa strukturnya tidak boleh dipaksakan.

## Keputusan

Satu package `opentask` dengan folder `src/{core,db,shared,cli,mcp,tui,theme}`. `opentask mcp` dan `opentask board` adalah subcommand, bukan biner terpisah. Pemisahan dijaga dengan aturan impor (engine tidak mengimpor antarmuka), bukan dengan batas package.

## Konsekuensi

- Satu `package.json`, satu build, satu rilis, satu `npx`.
- Engine tetap dapat diekstrak menjadi package sendiri nanti, karena tidak bergantung pada antarmuka.
- Pengguna library (SDK) belum ada; bila muncul, ekstraksi `core` dilakukan saat itu.

## Alternatif

Monorepo pnpm sejak awal: overhead konfigurasi dan versi tanpa manfaat bagi satu developer.
