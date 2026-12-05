# Domain Model

## 1. Entitas

```mermaid
erDiagram
  TASK ||--o{ TASK : "parent_id"
  TASK ||--o{ DEPENDENCY : "task_id"
  TASK ||--o{ DEPENDENCY : "depends_on_id"
  TASK ||--o{ CLAIM : "task_id"
  AGENT ||--o{ CLAIM : "agent_id"
  CLAIM ||--o{ CLAIM_SCOPE : "claim_id"
  CLAIM ||--o| HANDOFF : "claim_id"
  TASK ||--o{ EVENT : "task_id"
```

Tidak ada entitas Project: satu database per repository adalah satu project (ADR 0001).

### task

| Kolom | Arti |
|---|---|
| `id` | Integer, ditampilkan sebagai `OT-<id>` |
| `parent_id` | Induk (hierarki); null untuk task teratas |
| `title`, `description` | Teks |
| `status` | `draft`, `todo`, `in_progress`, `blocked`, `review`, `done`, `cancelled` |
| `priority` | 0 urgent, 1 tinggi, 2 normal (default), 3 rendah |
| `assignee_hint` | Nama atau provider agent yang boleh mengambil; null = siapa saja |
| `contract` | JSON, lihat bagian 4 |
| `verify_cmd` | Command yang membuktikan task selesai; dijalankan di worktree pemegang saat `submit` (V0.4) |
| `evidence` | JSON evidence submit terakhir; `status`, `ranAt`, `runs[]` (`cmd`, `cwd`, `exitCode`, `timedOut`, `durationMs`, `sha`, `tail`); lihat `docs/COORDINATION.md` 6a |
| `review_policy` | `human` (default), `peer` atau `self`; hanya human yang menetapkan; diwarisi dari induk saat dibuat (ADR 0014) |
| `review_rounds` | Jumlah reject peer sejak policy ditetapkan atau task dibuka kembali |
| `review_escalated` | 1 bila peer tidak konvergen dan hanya human yang boleh memutuskan |
| `blocked_reason` | Alasan saat `blocked` |
| `contract_version` | Naik tiap contract atau `verify_cmd` diubah |
| `created_by` | `human` atau `agent:<nama>` |
| `created_at`, `updated_at` | Detik sejak epoch |

*Creator* dan *assignee* adalah dua hal berbeda: pembuat tidak otomatis pemegang.

### dependency

`(task_id, depends_on_id)`: `task_id` menunggu `depends_on_id`. Tidak boleh ke diri sendiri; siklus ditolak (`E_CYCLE`).

### claim

Satu baris per kepemilikan task. Aktif selama `released_at IS NULL`.

| Kolom | Arti |
|---|---|
| `agent_id` | Pemegang |
| `epoch` | 1, 2, 3, ... per task; naik tiap claim baru |
| `lease_sec`, `lease_expires_at`, `last_touch_at` | Lease |
| `seen_contract_version` | Versi contract yang terakhir dilihat pemegang |
| `worktree` | Path worktree pemegang |
| `released_at`, `release_reason` | `released`, `expired`, `submitted`, `blocked`, `reassigned`, `cancelled` |
| `contract_snapshot` | JSON contract saat claim dirilis; dipakai untuk diff pada claim berikutnya |

Unique index parsial `one_active_claim_per_task` menjamin paling banyak satu claim aktif per task.

### claim_scope

Pola file (glob) yang dideklarasikan sebuah claim. Disimpan per claim; lepas bersama claim-nya.

### handoff

Satu baris per claim (`claim_id` unik), ditulis pemegang claim lewat `agent handoff` atau tool MCP `handoff`. Kolom: `task_id`, `epoch`, `done`, `remaining`, `decisions` (JSON array), `watch_out`, `files` (JSON array), `verify`, `branch`, `created_by`, `created_at`, `updated_at`. `agent show` dan claim berikutnya menampilkan baris terakhir untuk task itu. Handoff lama tidak dihapus saat claim baru; ia adalah riwayat epoch.

### agent

`id`, `provider`, `worktree`, `first_seen`, `last_seen`. Dibuat otomatis saat claim pertama; bukan registry yang harus didaftarkan.

### event

Log append-only: `ts`, `task_id`, `actor`, `type`, `payload` (JSON). Tipe yang dicatat:

`task.created`, `task.updated`, `task.approved`, `task.cancelled`, `task.reopened`, `task.note`, `task.handoff`, `task.blocked`, `task.unblocked`, `task.submitted`, `task.reviewed`, `task.escalated`, `claim.acquired`, `claim.released`, `claim.expired`, `dependency.added`, `dependency.removed`.

## 2. Siklus status

```mermaid
stateDiagram-v2
  [*] --> draft: agent mengusulkan
  [*] --> todo: human membuat
  draft --> todo: human approve
  draft --> cancelled
  todo --> in_progress: claim
  todo --> blocked: human parkir
  todo --> cancelled
  in_progress --> todo: release / lease habis
  in_progress --> blocked: blocker
  in_progress --> review: submit
  in_progress --> cancelled
  blocked --> todo: human unblock
  blocked --> cancelled
  review --> done: human approve (atau agent lain bila policy peer)
  review --> todo: human reject (atau agent lain bila policy peer)
  review --> cancelled
  done --> todo: human reopen
  cancelled --> todo: human reopen
```

Satu-satunya sumber kebenaran tabel transisi adalah `TRANSITIONS` di `src/core/transitions.ts`. Perubahan status hanya lewat `setStatus`, yang memanggil `assertTransition`.

## 3. Turunan: ready, container, status efektif

**Container.** Task dengan minimal satu anak yang dihitung. Container tidak dapat di-claim (`E_CONTAINER`). Anak berstatus `draft` **tidak dihitung** selama induknya bukan draft, agar agent yang mengusulkan subtask tidak bisa mengubah task milik human sebelum disetujui.

**effectiveDone(t).** Leaf: `status = done`. Container: semua anak yang dihitung `effectiveDone`.

**ready(t)** bernilai benar bila semuanya terpenuhi:

1. `status = todo`
2. bukan container
3. setiap dependency `effectiveDone`
4. tidak ada claim aktif

`ready` **tidak disimpan**. Dependency yang di-cancel tetap membuat dependen menunggu sampai human menghapus dependency itu (muncul di `waitingOn`).

**effectiveStatus** (untuk tampilan): leaf = `status`. Container: `done` bila semua anak done; `in_progress` bila ada anak `in_progress`/`review`; `draft` bila semua anak draft; selain itu status tersimpannya.

**stale.** Claim aktif yang `lease_expires_at` sudah lewat tetapi belum di-reap.

## 4. Task contract

Disimpan sebagai JSON, divalidasi Zod (`src/core/contract.ts`). Semua bidang opsional.

| Bidang | Isi |
|---|---|
| `objective` | Tujuan satu paragraf |
| `scope.files` | Pola file yang akan disentuh; menjadi default scope claim |
| `scope.notes` | Batasan dalam kata-kata |
| `inputs`, `outputs` | Yang dibaca dan yang dihasilkan |
| `constraints` | Batasan teknis |
| `interfaces` | Bentuk API/tipe yang disepakati |
| `acceptance` | Kriteria penerimaan yang dapat dicek |
| `notes` | Catatan implementasi |

`contract_version` naik saat contract atau `verify_cmd` berubah. Pemegang claim mengetahuinya lewat `contractChanged` pada `note`/`touch` berikutnya.

Snapshot contract saat rilis dan diff antar epoch (`contractDiff`) lihat `docs/COORDINATION.md` bagian 6; `evidence` diisi saat `submit` (bagian 6a).

Catatan: mengubah `scope.files` pada task yang sedang di-claim **tidak** mengubah scope claim yang sudah berjalan; scope claim ditetapkan saat claim. Untuk mengubahnya: release lalu claim ulang.

## 5. Invarian

1. Satu claim aktif per task (index + kode).
2. Status hanya berubah lewat transisi yang sah.
3. Setiap perubahan state menulis event.
4. Task berstatus `draft` tidak dapat di-claim.
5. Agent hanya mengubah draft yang ia buat sendiri.
6. `done` hanya dicapai dari `review`, oleh human atau, bila policy task `peer`, oleh agent yang bukan pelaku (ADR 0014).
7. Waktu berasal dari `Clock` yang diinjeksi, bukan `Date.now()`.
