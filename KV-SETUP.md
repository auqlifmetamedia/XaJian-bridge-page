# Pasang KV supaya artikel XaJian benar-benar tampil

## Masalahnya (8 Des 2026)

Artikel SeIndonesia sudah dibuat lewat API dan dijawab `200 published`,
tapi `GET /api/articles` publik tetap `[]`.

Penyebab: artikel hanya tersimpan di memori satu isolate Cloudflare Worker.
Setiap wilayah (POP) Cloudflare menjalankan isolate sendiri, jadi artikel
yang dibuat di satu isolate tidak terlihat dari isolate lain.

Solusi: simpan artikel di **Cloudflare KV** (binding `XAJIAN_KV`, key
`articles`). Kode di `src/worker.ts` sudah diubah untuk memakai KV kalau
binding ada, dan tetap jalan in-memory kalau binding belum ada.

## Langkah 1 — Buat namespace KV (5 menit, di dashboard Cloudflare)

1. Buka [dash.cloudflare.com](https://dash.cloudflare.com/) > **Workers & Pages**.
2. Di menu kiri, klik **KV**.
3. Klik **Create namespace**, isi nama: `xajian-kv`
4. Klik **Add**. Salin **Namespace ID** yang muncul (untuk jaga-jaga, tapi
   cara dashboard di bawah tidak butuh ID ini).

KV gratis: 100.000 baca/hari, 1.000 tulis/hari — jauh di atas kebutuhan XaJian.

## Langkah 2 — Pasang binding ke Worker (cara dashboard, disarankan)

Cara ini sama seperti saat memasang `ADMIN_PASSCODE`, tidak perlu edit file.

1. Masih di **Workers & Pages**, klik Worker **`xajian-bridge-page`**.
2. Klik tab **Settings** > **Variables**.
3. Di bagian **KV Namespace Bindings**, klik **Add binding**.
4. **Variable name:** `XAJIAN_KV` (persis, huruf besar semua).
5. **KV namespace:** pilih `xajian-kv` dari daftar.
6. Klik **Deploy** (atau **Save**, lalu deploy ulang Worker).

Alternatif lewat file: isi `id` di blok komentar `kv_namespaces` di
`wrangler.jsonc` dengan Namespace ID dari Langkah 1, lalu deploy ulang.
Jangan pakai dua cara sekaligus dengan nama berbeda — nama variabel harus
tetap `XAJIAN_KV`.

## Langkah 3 — Deploy ulang

Deploy ulang Worker seperti biasa (tombol **Deploy** / **Redeploy** di
dashboard). Perubahan kode KV ini sudah ada di GitHub `main` sejak commit
KV ini.

## Langkah 4 — Verifikasi (Muse yang cek)

Setelah deploy:

1. Cek status KV lewat admin (butuh login admin):
   `GET /api/admin/kv-status` harus mengembalikan
   `{"kvConfigured":true, ...}`. Kalau `kvConfigured` masih `false`,
   berarti binding belum aktif di Worker ini — ulangi Langkah 2 dan
   pastikan deploy dilakukan SETELAH binding dipasang.
2. Buka https://xajian.online/api/articles — harus `{"articles":[]}`
   (kosong itu benar: artikel lama hanya ada di memori satu isolate dan
   sudah hilang).
3. Publish ulang artikel SeIndonesia dari Studio UGC
   (`https://xajian.online/?admin=1`) atau minta Muse publish ulang.
   Respons publish harus berisi `"kvPersisted":true`. Kalau
   `"kvPersisted":false`, artikel TIDAK tersimpan di KV — jangan lanjut,
   cek binding dulu.
4. Cek lagi https://xajian.online/api/articles beberapa kali, tunggu
   sampai ~60 detik. Harus ada 1 artikel berjudul
   "SeIndonesia Buy 1 Get 1: Sei Campur + Sei Ayam Reguler, Gratis 2 Es Teh Celoteh"
   dengan status `published`. KV bersifat eventually consistent, jadi jeda
   beberapa detik sampai 1 menit antar wilayah itu normal.
5. Buka https://xajian.online/ dan cek bagian Artikel menampilkan artikel itu.

## Kalau artikel tetap tidak tampil

- Pastikan nama variabel persis `XAJIAN_KV` (bukan `Xajian_KV` / `KV`).
- Pastikan binding terpasang di Worker `xajian-bridge-page`, bukan Worker lain.
- Pastikan deploy ulang dilakukan SETELAH binding dipasang (binding yang
  dipasang setelah deploy terakhir tidak aktif sampai deploy berikutnya).
- Cek `GET /api/articles` dari 2 jaringan berbeda (HP + laptop) — kalau
  tampil di satu tapi tidak di satunya, tunggu 1 menit dan cek lagi (propagasi KV).

## Yang masih in-memory (belum KV)

Kredensial API Shopee, impor CSV, dan hitungan klik website masih
in-memory dan hilang saat restart/redeploy. Artikel sudah aman di KV.
Kalau nanti laporan Shopee juga harus awet, itu pekerjaan terpisah.
