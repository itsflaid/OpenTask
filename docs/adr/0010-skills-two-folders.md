# 0010 — Skills dipasang ke dua folder

Status: Diterima

## Konteks

Agent membaca skills dari folder berbeda. Diverifikasi dari dokumentasi resmi (2026-12-02): Claude Code membaca `.claude/skills`; OpenCode membaca `.opencode/skills`, `.claude/skills`, dan `.agents/skills`; Codex, Gemini CLI, dan Antigravity membaca `.agents/skills`.

## Keputusan

`opentask init` memasang skills ke `.claude/skills` **dan** `.agents/skills` secara default; `--skills-target claude|agents|both` memilih. Skills yang sudah ada tidak ditimpa tanpa `--force`. Skills pengembangan repo ini (`dev-*`) disimpan di `.claude/skills` dan dicerminkan ke `.agents/skills`; `tests/skills.test.ts` gagal bila keduanya berbeda, dan `pnpm sync-skills` menyalinnya.

## Konsekuensi

- Satu `init` melayani kombinasi agent yang umum, termasuk Claude Code + OpenCode + Antigravity.
- OpenCode melihat skill yang sama dari dua sumber; perilaku untuk nama ganda belum dicek. Gunakan `--skills-target` bila mengganggu.
- Frontmatter dibatasi ke `name` dan `description`, yang diterima semua agent di atas.

## Alternatif

Symlink `.agents/skills` → `.claude/skills`: rapuh di Windows dan di arsip ZIP.
