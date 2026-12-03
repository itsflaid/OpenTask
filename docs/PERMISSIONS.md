# Permission model

Sumber kebenaran adalah fungsi `can()` di `src/core/permissions.ts`; tabel ini adalah versi yang dapat dibaca. Tes di `tests/lifecycle.test.ts` dan `tests/cli.test.ts` memeriksanya.

## 1. Matriks

| Aksi | Human | Agent | System |
|---|---|---|---|
| `task.read` | ✓ | ✓ | ✓ |
| `task.create` | ✓ (`todo`, atau `draft` dengan `--draft`) | ✓ (selalu `draft`) | |
| `task.edit` | ✓ | hanya draft buatannya sendiri | |
| `dependency.edit` | ✓ | hanya draft buatannya sendiri | |
| `task.approve` (draft → todo) | ✓ | | |
| `task.cancel` | ✓ | | |
| `task.reopen` | ✓ | | |
| `task.claim` | ✓ | ✓ (sesuai `assignee_hint`) | |
| `task.touch`, `task.release`, `task.handoff` | ✓ | hanya pemegang claim | |
| `task.block` | ✓ | hanya pemegang claim | |
| `task.unblock` | ✓ | | |
| `task.submit` | ✓ | hanya pemegang claim; menjalankan `verify_cmd`, gagal → `E_VERIFY_FAILED` | |
| `task.review` (approve/reject) | ✓ | | |
| `claim.force_release` | ✓ | | |
| `claim.reap` | | | ✓ |

Catatan:

- Agent **tidak pernah** dapat membuat task berstatus selain `draft`, menyetujui, menolak, membatalkan, membuka kembali, atau mengambil task dari agent lain.
- Agent yang menambah anak di bawah task milik human tidak mengubah task itu sampai human menyetujui anak tersebut (anak `draft` tidak dihitung terhadap induk yang bukan draft).
- Pemulihan lease (`reap`) dipicu implisit oleh `claim` dan pembacaan antrean; `opentask reap` adalah pemicu manual untuk human.

## 2. Bagaimana pelaku ditentukan

Engine menerima `Actor` dari antarmuka; ia tidak mengautentikasi.

- Command tingkat atas (`opentask add`, `approve`, `review`, ...) berjalan sebagai **human**.
- `opentask agent ...` berjalan sebagai **agent** dengan nama dari `--as`, `OPENTASK_AGENT`, atau turunan worktree.
- Aksi pemulihan memakai pelaku **system**.

## 3. Guard untuk command human

Aksi sensitif (`init`, `approve`, `review`, `cancel`, `reopen`, `unblock`, `release`) memanggil `gateHuman` (`src/cli/guard.ts`) yang menolak dengan `E_FORBIDDEN` bila:

1. `OPENTASK_AGENT` terisi (tampak seperti session agent), atau
2. stdin bukan terminal interaktif, kecuali `OPENTASK_ALLOW_NONINTERACTIVE=1` (untuk skrip, CI, dan tes).

Dua lapis ini saling menutupi: bila harness agent tidak meneruskan variabel env, ia biasanya tidak punya terminal interaktif, sehingga lapis kedua yang bekerja.

## 3a. Apa yang dilindungi dan apa yang tidak

**Dilindungi:** agent yang terlalu rajin atau salah paham, yang mencoba `opentask approve` setelah merasa pekerjaannya selesai; kecelakaan; agent yang mengubah task milik human.

**Tidak dilindungi:** pelaku yang sengaja menghindar. Agent yang berniat buruk bisa menghapus variabel env dan memakai pseudo-terminal, atau menyunting database langsung. Identitas adalah klaim, bukan kredensial; database adalah berkas biasa milik pengguna yang sama.

Ini adalah keputusan sadar untuk MVP lokal (ADR 0009): memasang autentikasi pada tool yang berjalan sebagai pengguna yang sama menambah kompleksitas tanpa menutup lubangnya.

## 4. Pengerasan di kemudian hari

- **Permukaan MCP hanya agent** (V0.2): agent yang terhubung lewat MCP tidak memiliki tool approve/cancel sama sekali.
- Token per-aktor yang disimpan di luar jangkauan agent, bila dibutuhkan.
- Menjalankan agent sebagai pengguna OS lain, dengan database hanya-baca untuk mereka dan akses tulis lewat satu antarmuka.
- Hook git yang memeriksa file yang diubah terhadap scope claim. **Ada (V0.4):** `opentask hook install` + `opentask hook check`; bukan aksi engine, human selalu lolos, agent harus memegang claim dan file staged harus di dalam scope.
