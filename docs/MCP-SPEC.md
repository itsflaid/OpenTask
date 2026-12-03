# Spesifikasi MCP server (V0.2)

Status: **diimplementasikan** (2026-12-03). `src/mcp/index.ts` adalah adapter tipis di atas engine; `opentask mcp` menjalankan server lewat stdio. Konfigurasi di bawah tetap perlu disesuaikan dengan dokumentasi masing-masing agent, karena format konfigurasi MCP berbeda-beda.

## 1. Prinsip

- **Adapter tipis** di atas engine yang sama dengan CLI. Tidak ada logika bisnis di sini.
- **Hanya permukaan agent.** Tool MCP mencerminkan `opentask agent ...` satu-satu. Tidak ada tool untuk approve, review, cancel, reopen, unblock, atau force-release, sehingga agent yang terhubung lewat MCP tidak dapat melakukannya sama sekali. Ini pengerasan nyata dibanding CLI (`docs/PERMISSIONS.md`).
- **Sedikit tool.** Setiap tool memakan konteks di setiap agent. Sepuluh, dengan deskripsi satu kalimat.
- **Transport stdio**, dijalankan oleh agent: `opentask mcp`. Tidak ada server yang harus menyala.
- **Identitas dari konfigurasi server**, bukan dari argumen tool: `OPENTASK_AGENT` diset di entri server milik masing-masing agent. Agent tidak dapat berganti identitas lewat panggilan tool. Server menolak start bila `OPENTASK_AGENT` kosong.
- **DB yang sama dengan CLI:** `locate(process.cwd())` + `openDb`, jadi semua worktree berbagi satu board. `OPENTASK_DB` tetap berlaku untuk database sementara.

## 2. Tool

| Tool | Setara CLI | Masukan | Keluaran |
|---|---|---|---|
| `ready` | `agent ready` | — | daftar task siap, urut prioritas |
| `mine` | `agent mine` | — | task yang dipegang |
| `show` | `agent show` | `id` | task, contract, event terbaru |
| `claim` | `agent claim` | `id`, `files?`, `lease_sec?` | claim, `previous`, `warnings` |
| `note` | `agent note` | `id`, `text` | `contractChanged`, lease baru |
| `handoff` | `agent handoff` | `id`, `done?`, `remaining?`, `decisions?`, `watch_out?`, `files?`, `verify?`, `branch?` | handoff tersimpan |
| `release` | `agent release` | `id`, `message?` | task |
| `block` | `agent block` | `id`, `reason` | task |
| `submit` | `agent submit` | `id`, `summary?`, `with_deps?` | task (status `review`, `evidence`); `E_VERIFY_FAILED` if `verify_cmd` fails |
| `add` | `agent add` | `title`, `parent?`, `after?`, `files?`, `description?`, `accept?` | task draft |

Masukan divalidasi Zod. Kesalahan dikembalikan sebagai hasil tool dengan `isError` dan kode `E_*` yang sama dengan CLI (`docs/COORDINATION.md` bagian 7) sehingga skill yang sama berlaku untuk CLI maupun MCP.

## 3. Konfigurasi (ilustrasi)

Satu entri server per agent, dengan nama berbeda:

```json
{
  "mcpServers": {
    "opentask": {
      "command": "opentask",
      "args": ["mcp"],
      "env": { "OPENTASK_AGENT": "claude" }
    }
  }
}
```

Dua instance agent yang sama (mis. dua OpenCode) membutuhkan dua nama (`opencode#1`, `opencode#2`) dan, sebaiknya, dua worktree.

## 4. Yang tidak dilakukan MCP

MCP bersifat *pull*: server tidak dapat membangunkan agent atau mendorong notifikasi. Agent harus memanggil tool. Karena itu CLI + `AGENTS.md` + skills tetap jalur universal, dan MCP adalah jalur tambahan untuk agent yang mendukungnya.

## 5. Kriteria selesai V0.2

Terpenuhi (dibuktikan `tests/mcp.test.ts`, memakai `Client` + `StdioClientTransport` resmi):

- Sepuluh tool berjalan di atas engine; tes memanggil server lewat SDK resmi.
- Tes bahwa tidak ada tool yang dapat mengubah status ke `done`, `todo` dari `review`, atau `cancelled`.
- Satu tes yang menjalankan alur claim-note-submit lewat MCP dan memeriksa hasil yang sama dengan CLI.
- `submit` menjalankan `verify_cmd` (V0.4) dan mengembalikan `E_VERIFY_FAILED` bila gagal; lihat `docs/COORDINATION.md` 6a.
