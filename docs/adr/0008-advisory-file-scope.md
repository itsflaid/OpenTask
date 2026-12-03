# 0008 — File scope advisory, isolasi lewat worktree

Status: Diterima

## Konteks

"Memiliki task" tidak menjamin tidak ada konflik file. Brief meminta pertimbangan file ownership, deteksi overlap, worktree, atau isolasi workspace. OpenTask tidak mengendalikan proses agent.

## Keputusan

- Setiap claim mendeklarasikan pola file; claim aktif pada task berbeda tidak boleh overlap (`E_SCOPE_CONFLICT`).
- Deteksi overlap bersifat konservatif: lebih baik false positive daripada false negative.
- Scope **advisory**: OpenTask tidak membaca filesystem dan tidak mencegah pengeditan di luar scope.
- Isolasi nyata dianjurkan lewat satu git worktree per agent. Basis data dibagi lewat git common dir sehingga worktree terpisah tetap berkoordinasi.
- Hook git opsional untuk menolak commit di luar scope direncanakan di V0.4; diimplementasikan sebagai `opentask hook install` (`opentask hook check`).

## Konsekuensi

- Murah dan bekerja dengan agent apa pun, tetapi hanya sebaik file yang dideklarasikan.
- Agent yang mengabaikan scope tidak terdeteksi sampai ada hook atau review.
- Perubahan `scope.files` pada task berjalan tidak mengubah scope claim; ganti dengan release dan claim ulang.

## Alternatif

Penegakan lewat sandbox filesystem atau hook tulis: membutuhkan kendali atas proses agent, di luar lingkup.
