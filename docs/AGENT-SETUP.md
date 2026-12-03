# Memasang OpenTask untuk tiap agent

Diverifikasi dari dokumentasi resmi pada 2026-12-02. Kolom "dicek" menandai apa yang benar-benar dibaca dari dokumentasi; sisanya dari pengetahuan umum dan perlu dicek bila gagal.

## 1. Tabel

| Agent | Instruksi proyek | Folder skills proyek | Dicek |
|---|---|---|---|
| **OpenCode** | `AGENTS.md` | `.opencode/skills`, `.claude/skills`, `.agents/skills` | skills ✓; AGENTS.md belum dicek |
| **Claude Code** | `CLAUDE.md` (impor `@AGENTS.md`) | `.claude/skills` | skills ✓; impor `@AGENTS.md` belum dicek |
| **Codex CLI** | `AGENTS.md` | `.agents/skills` | skills ✓ (butuh `name` + `description`); AGENTS.md belum dicek |
| **Gemini CLI** | `GEMINI.md`; atur `context.fileName` agar membaca `AGENTS.md` | `.gemini/skills` atau `.agents/skills` | keduanya ✓ |
| **Antigravity** | `AGENTS.md` atau `GEMINI.md` di root proyek (selalu aktif) | `.agents/skills` | keduanya ✓ |

Kesimpulan: **`.agents/skills`** dibaca OpenCode, Codex, Gemini CLI, dan Antigravity; **`.claude/skills`** dibaca Claude Code dan OpenCode. Karena itu `opentask init` memasang skills ke **keduanya** secara default (`--skills-target claude|agents|both`).

Bila satu agent membaca kedua folder (OpenCode), skill yang sama muncul dari dua sumber dengan isi identik. Perilaku persisnya untuk nama ganda belum dicek; bila mengganggu, pilih satu folder dengan `--skills-target`.

## 2. Langkah dasar (semua agent)

```bash
# 1. pasang dari source (belum dipublikasikan ke npm)
pnpm install && pnpm build && npm link      # menyediakan perintah `opentask`

# 2. di repo proyekmu
cd ~/code/myrepo
opentask init            # database, blok di AGENTS.md, skills di .claude/skills dan .agents/skills

# 3. satu worktree per agent
git worktree add ../myrepo-oc1 -b oc1
git worktree add ../myrepo-cl   -b cl

# atau biarkan opentask menyiapkan worktree, branch dan claim sekaligus
opentask work 12 --as opencode#1
```

Semua worktree berbagi **satu** database (di git common dir), jadi tidak perlu menyalin apa pun.

## 3. Identitas: set saat meluncurkan

Nama agent berasal dari `OPENTASK_AGENT`. Set **saat meluncurkan** agent supaya seluruh proses turunannya mewarisinya:

```bash
cd ../myrepo-oc1 && OPENTASK_AGENT=opencode#1 opencode
cd ../myrepo-cl  && OPENTASK_AGENT=claude claude
```

Jangan mengandalkan `export` di dalam session; banyak harness menjalankan tiap perintah di shell baru. Bila agent diluncurkan dari IDE (Antigravity) sehingga env tidak mudah diset, katakan namanya pada agent dan ia akan memakai `opentask agent --as <name> ...`, atau biarkan identitas turunan `agent@<folder worktree>`, yang stabil selama satu agent per worktree.

Periksa: `opentask agent whoami`.

Bila agent harus tetap di dalam scope claim, `opentask hook install` memasang pre-commit `opentask hook check` (human selalu boleh; hapus berkas hook untuk menonaktifkan).

## 4. Resep

### A. Dua OpenCode (OpenCode + OpenCode)

```bash
git worktree add ../myrepo-a -b a
git worktree add ../myrepo-b -b b
(cd ../myrepo-a && OPENTASK_AGENT=opencode#1 opencode)   # terminal 1
(cd ../myrepo-b && OPENTASK_AGENT=opencode#2 opencode)   # terminal 2
```

### B. OpenCode + Claude Code

```bash
(cd ../myrepo-a  && OPENTASK_AGENT=opencode#1 opencode)
(cd ../myrepo-cl && OPENTASK_AGENT=claude claude)
```

Untuk Claude Code, buat `CLAUDE.md` di repo yang berisi satu baris `@AGENTS.md` agar blok OpenTask terbaca (repo ini melakukannya sendiri).

### C. Menambah Antigravity

Antigravity membaca `AGENTS.md` di root workspace dan skills dari `.agents/skills`, keduanya sudah dipasang `opentask init`. Buka worktree ketiga sebagai workspace Antigravity. Bila nama tidak dapat diset lewat env, minta agent-nya memakai `--as antigravity` (tercantum di blok `AGENTS.md`).

### D. Gemini CLI

Tambahkan ke `settings.json` agar `AGENTS.md` terbaca:

```json
{ "context": { "fileName": ["AGENTS.md", "GEMINI.md"] } }
```

## 5. Yang dilakukan manusia

Di terminal biasa (bukan di dalam agent):

```bash
opentask list                      # papan task
opentask approve <id> -r           # setujui draft rencana dari agent
opentask review <id> approve       # atau: reject -m "alasan"
opentask release <id>              # ambil paksa task dari agent
opentask log                       # aktivitas terbaru
opentask doctor                    # diagnosis bila papan tidak terlihat benar
```

## 6. Memecahkan masalah

Mulai dari `opentask doctor` (tambahkan `--json` untuk skrip):

```bash
opentask doctor
```

Satu baris per pemeriksaan: versi Node, lokasi dan mode database, git common dir, schema database vs versi CLI, skills di `.claude/skills` dan `.agents/skills`, identitas efektif (`OPENTASK_AGENT`, `--as`, atau nama turunan), dan claim yang sedang aktif. Exit 0 bila tidak ada kegagalan, exit 1 bila ada; tiap kegagalan disertai baris `fix:`. Perintah ini hanya membaca: tidak memigrasi, tidak membuat task, tidak melepas claim.

| Gejala | Penyebab umum |
|---|---|
| Agent tidak tahu OpenTask | Blok di `AGENTS.md` tidak terbaca agent itu (lihat tabel); atau agent tidak membaca skills dari folder yang dipasang |
| `E_FORBIDDEN` pada command human | Dijalankan dari dalam session agent atau tanpa terminal; jalankan dari terminalmu |
| Dua agent dianggap satu | Nama sama atau keduanya tanpa nama di worktree yang sama |
| Task "hilang" setelah clone ulang | State lokal per mesin; clone baru punya database baru |
| `E_SCHEMA_TOO_NEW` | Database dibuat opentask yang lebih baru; upgrade |

## Sumber

- OpenCode skills: https://opencode.ai/docs/skills.md
- Claude Code skills: https://code.claude.com/docs/en/skills.md
- Codex skills: https://learn.chatgpt.com/docs/build-skills.md
- Gemini CLI skills: https://geminicli.com/docs/cli/skills/
- Gemini CLI GEMINI.md: https://geminicli.com/docs/cli/gemini-md.md
- Antigravity skills: https://antigravity.google/docs/skills.md
- Antigravity rules: https://antigravity.google/docs/rules.md
