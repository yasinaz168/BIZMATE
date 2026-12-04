# KNOWN_LIMITATIONS.md — Keterbatasan & Utang Teknis Bizmate One

Keterbatasan yang **diverifikasi dari kode** — bukan spekulasi.
Dikelompokkan per domain.

## Fitur yang Belum Ada

| Fitur | Status | Dampak |
|---|---|---|
| Laporan/Reports | ✅ | Ada; dibatasi 5000 baris (`REPORT_MAX_ROWS`) — di atas itu `truncated` + peringatan |
| AI Receipt Scanner UI | ◐ | `/assistant/nota` kini halaman scanner nyata; struktur OCR provider nyata masih unread |
| Struktur OCR provider nyata | ◐ | `llm-vision` menyusun draft; Google Vision masih rawText saja. Nota disimpan sebagai 1 transaksi (item tidak masuk `transaction_items`); belum diuji dengan foto nyata di produksi |
| AI Business Insights (LLM) | ◐ | Hanya rule-based `insight.ts`; belum ada insight LLM |
| Order Intelligence | ◐ | Pesan ditempel manual → draft order → konfirmasi; parser simulasi konservatif (item ambigu dilewati); belum ada integrasi WhatsApp API |
| Inventory management | ❌ | Tidak ada stok masuk/keluar, histori, notifikasi menipis |
| Edit/hapus transaksi via UI | ❌ | Data bisa diubah via API (non-POS) tetapi tidak ada UI |
| Void transaksi | ✅ | Ada di detail transaksi via RPC `void_sale` (00010), stok dikembalikan atomik |
| Refund parsial | ❌ | Void hanya penuh (seluruh transaksi); tidak ada pengembalian sebagian item |
| Kategori transaksi | ❌ | `transactions` tanpa kolom kategori — tidak ada pengelompokan pemasukan/pengeluaran |
| Pemisahan uang pribadi/usaha | ❌ | Tidak ada jenis transaksi "prive"; keluhan 3/6 responden survei |
| Export data (CSV/PDF) | ◐ | CSV laporan saja (`/api/reports/export`); belum ada export PDF/produknya |
| Multi-user/role per bisnis | ❌ | 1 user = 1 bisnis, owner-only |
| WhatsApp Business API | ❌ | — |

## Keterbatasan Desain yang Disengaja

- **Mode Simulasi AI/OCR**: tanpa `LLM_API_KEY`/kredensial OCR, fitur
  berjalan dengan parser/mock rule-based — **bukan AI sungguhan**.
  Selalu berlabel, tetapi akurasi terbatas pada pola yang dikenal.
- **Konteks AI terbatas 14 pesan** — percakapan panjang kehilangan
  konteks awal.
- **Rate limit nonaktif tanpa Upstash**: tanpa env Upstash, tidak ada
  pembatasan AI — bisa boros biaya LLM bila `LLM_API_KEY` diisi tapi
  Redis tidak. (Bila Upstash dikonfigurasi tapi error saat runtime,
  scope AI fail-closed.)
- **1 user = 1 bisnis** (`owner_id UNIQUE`) — tidak bisa punya dua
  usaha dalam satu akun.
- **Stok hanya berkurang via POS** — transaksi manual/AI tidak
  memotong stok (mungkin disengaja; integrasi katalog↔transaksi belum ada).
- **`stock NULL` = tak dilacak** — produk tanpa stok tidak pernah
  kehabisan di kasir.
- **`total` disimpan, bukan dihitung DB** — integritas bergantung pada
  semua penulis menghitung dengan benar (sudah divalidasi server/RPC,
  tetapi tidak ada DB constraint `total = qty×price`).
- **Transaksi non-POS bisa diubah/dihapus** lewat API (tidak ada UI) —
  tidak ada audit trail siapa-mengubah-apa.
- **Transaksi POS terkunci** (`source='pos'` tidak bisa UPDATE/DELETE
  via PostgREST) — koreksi hanya lewat RPC `void_sale` (void penuh,
  stok dikembalikan), bukan edit.

## Keterbatasan Teknis

- **Timezone**: semua logika tanggal memakai Asia/Jakarta — benar untuk
  target user, tetapi bukan configurable.
- **Pagination transaksi** 10/halaman; summary dibatasi 2000 baris
  (`SUMMARY_MAX_ROWS`) — di atas itu ringkasan disembunyikan (bukan
  dihitung parsial yang menyesatkan).
- **Pencarian transaksi** ILIKE pada title+notes — tidak ada full-text
  search, tidak mencari di `transaction_items.product_name`.
- **Dashboard** mengambil data bulan berjalan penuh untuk agregasi —
  belum dioptimasi untuk dataset besar (index membantu, tetapi belum
  ada materialized view).
- **`getOrigin()`** di auth actions mengandalkan header `origin`/`host`
  — di balik proxy non-Vercel perlu `NEXT_PUBLIC_APP_URL`.
- **OCR**: tidak ada image resizing/kompresi server-side (file ≤10MB
  diteruskan mentah); HEIC tidak didukung.
- **AI chat** tidak menyimpan `transaction` intent yang gagal simpan
  sebagai draft tersendiri — hanya `structured_data` di pesan assistant.
- **Testing**: hanya unit test Vitest — belum ada E2E (Playwright)
  atau integration test dengan Supabase nyata.
- **i18n**: hardcoded Bahasa Indonesia — tidak ada sistem lokalisasi.
- **Aksesibilitas**: komponen UI custom, belum ada audit a11y formal.
- **Security headers**: `next.config.ts` minimal — belum ada CSP,
  X-Frame-Options, dll.

## Utang Teknis / Risiko

- Tidak ada tabel `audit_log` untuk jejak perubahan data finansial.
- Tidak ada soft-delete untuk produk (hanya `is_active`) — histori
  aman, tetapi tidak ada "sampah" produk.
- `transaction_items.product_id` SET NULL saat produk dihapus — item
  lama kehilangan tautan produk (by design, product_name snapshot tetap).
- Belum ada monitoring/error tracking eksternal (Sentry dsb) — hanya
  `console.error` terstruktur.
- Belum ada feature flag / environment per-tenant.

## Catatan Verifikasi

Semua poin di atas diverifikasi dari source code per dokumen ini.
Item yang memerlukan konfirmasi produk/manusia ditandai di dokumen
masing-masing (mis. UNKNOWN di `BUSINESS_LOGIC.md`).
