# 0005 — `ready` dihitung; tujuh status tersimpan

Status: Diterima

## Konteks

Brief menyebut delapan status: Backlog, Todo, Ready, In Progress, Blocked, In Review, Done, Cancelled. `Ready` berarti "todo yang dependency-nya selesai" dan `Backlog` hampir sama dengan `Todo`.

## Keputusan

Status tersimpan: `draft`, `todo`, `in_progress`, `blocked`, `review`, `done`, `cancelled`.

- `draft` menggantikan `Backlog` dan sekaligus menjadi tempat usulan agent yang menunggu persetujuan manusia.
- `ready` **dihitung**: `todo` + bukan container + semua dependency `effectiveDone` + tanpa claim aktif.
- Container (task dengan anak) tidak dapat di-claim; statusnya ditampilkan turunan dari anak-anaknya.

## Konsekuensi

- Tidak ada status yang bisa tidak sinkron dengan dependency.
- Query "siap diambil" membaca graf, bukan satu kolom; pada skala satu repository ini murah.
- Dependency yang di-cancel menahan dependen sampai manusia menghapusnya (eksplisit lebih aman daripada diam-diam membuka).

## Alternatif

Status `ready` tersimpan yang diperbarui saat dependency selesai: butuh pemicu dan rawan basi.
