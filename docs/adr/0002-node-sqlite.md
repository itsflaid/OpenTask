# 0002 — `node:sqlite`, bukan `better-sqlite3`

Status: Diterima, dengan risiko

## Konteks

`better-sqlite3` adalah pilihan umum tetapi membutuhkan build native saat instalasi. Saat diuji untuk proyek ini, pemasangannya gagal di lingkungan pengembangan. Node 22.13+ menyertakan `node:sqlite` tanpa flag.

## Keputusan

Memakai `node:sqlite`. Seluruh impor driver berada di `src/db/sqlite.ts`; peringatan "experimental" disaring di sana agar output CLI bersih. Persyaratan: Node ≥ 22.13.

## Konsekuensi

- Tanpa langkah build native: `npm i -g` bekerja di mesin yang tidak punya toolchain C++.
- Satu dependensi runtime lebih sedikit.
- **Risiko:** modul masih berstatus experimental di Node; API dapat berubah. Mitigasi: satu berkas pembungkus, dan `tx.ts` memakai SQL biasa (`BEGIN IMMEDIATE`, `SAVEPOINT`) sehingga mengganti driver hanya menyentuh dua berkas.
- Pengguna dengan Node lama tidak dapat memakai OpenTask; `engines` mencatat syaratnya.

## Alternatif

- `better-sqlite3`: API sinkron yang matang, tetapi build native.
- `sql.js` (WASM): tanpa native, tetapi tidak berbagi berkas antar proses.
- Evaluasi ulang di V1.0 bila `node:sqlite` sudah stabil.
