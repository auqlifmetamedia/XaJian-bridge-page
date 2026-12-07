// Validasi tautan & konten sesuai Syarat & Ketentuan Program Afiliasi Shopee
// untuk Individu (artikel 71217). Dipakai bersama oleh client (admin UI),
// src/worker.ts (Cloudflare Workers) dan server.ts (dev server Express).
// Murni TypeScript tanpa dependensi DOM/Node sehingga aman di ketiganya.

export const SHOPEE_AFFILIATE_HOSTS = [
  'shopee.co.id',
  'www.shopee.co.id',
  'shope.ee',
  // Domain resmi tautan berbagi ShopeeFood — semua tautan makanan yang
  // disalin dari aplikasi Shopee memakai host ini (mis. spf.shopee.co.id/xxx).
  'spf.shopee.co.id',
] as const;

// Platform e-commerce lain selain Shopee (Pasal 7.2(e)): tautan ke domain ini
// tidak boleh ada di konten maupun sebagai tautan artikel.
export const OTHER_ECOMMERCE_HOSTS = [
  'tokopedia.com',
  'www.tokopedia.com',
  'tokopedia.link',
  'lazada.co.id',
  'www.lazada.co.id',
  'lazada.com',
  'blibli.com',
  'www.blibli.com',
  'bukalapak.com',
  'www.bukalapak.com',
  'jd.id',
  'www.jd.id',
  'zalora.co.id',
  'www.zalora.co.id',
  'orami.co.id',
  'www.orami.co.id',
] as const;

// Kata/nama yang tidak boleh muncul di teks yang terlihat pengguna (Pasal 2.7
// + aturan Anes yang lebih ketat): nama/merek ShopeeFood dan kata "Affiliate".
// Kata "Shopee" sendiri tetap boleh dipakai pada konteks netral yang diizinkan
// (mis. "Cek promo hari ini di Shopee", disclosure footer), bukan sebagai merek.
export const FORBIDDEN_TEXT_PATTERNS: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /shopee\s*food/i, label: 'nama "ShopeeFood"' },
  { pattern: /affiliate/i, label: 'kata "Affiliate"' },
];

export function getUrlHost(raw: string): string | null {
  try {
    return new URL(raw.trim()).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Normalisasi Sub-ID untuk pencocokan laporan: huruf kecil, hanya huruf,
 * angka, "_" dan "-", maksimal 50 karakter. Sub-ID HANYA label pencocokan —
 * tidak pernah dipakai untuk mengubah tautan yang ditempel admin (S&K
 * melarang mengubah tautan). Sub-ID yang dipakai di laporan harus sama
 * dengan yang dipakai saat membuat tautan di aplikasi Shopee.
 */
export function cleanSubId(raw: string): string {
  return (raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[_-]+|[_-]+$/g, '')
    .slice(0, 50);
}

/** True bila URL memakai http(s) dan host-nya domain Shopee yang sah untuk tautan dari aplikasi Shopee. */
export function isShopeeAffiliateUrl(raw: string): boolean {
  const trimmed = (raw || '').trim();
  if (!trimmed) return false;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return false;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  return (SHOPEE_AFFILIATE_HOSTS as readonly string[]).includes(url.hostname.toLowerCase());
}

export function validateAffiliateUrl(raw: string): { ok: boolean; error?: string } {
  const trimmed = (raw || '').trim();
  if (!trimmed) {
    return { ok: false, error: 'Tempel tautan dari aplikasi Shopee terlebih dahulu.' };
  }
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Tautan tidak valid. Salin tautan utuh dari aplikasi Shopee.' };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { ok: false, error: 'Tautan harus memakai http(s).' };
  }
  const host = url.hostname.toLowerCase();
  if ((OTHER_ECOMMERCE_HOSTS as readonly string[]).includes(host)) {
    return {
      ok: false,
      error: `Tautan ke ${host} tidak diizinkan — konten hanya boleh menaut ke Shopee (Pasal 7.2(e)).`,
    };
  }
  if (!(SHOPEE_AFFILIATE_HOSTS as readonly string[]).includes(host)) {
    return {
      ok: false,
      error:
        'Tautan harus berasal dari Shopee (shopee.co.id, spf.shopee.co.id, atau shope.ee) dan disalin dari aplikasi Shopee. Tautan ke platform lain tidak diizinkan.',
    };
  }
  return { ok: true };
}

/** Ambil semua URL http(s) yang tertulis di dalam teks bebas (judul/isi artikel). */
export function findUrlsInText(text: string): string[] {
  const matches = (text || '').match(/https?:\/\/[^\s"'<>]+/gi);
  return matches ? Array.from(new Set(matches)) : [];
}

function findForbiddenText(text: string): string[] {
  const found: string[] = [];
  for (const { pattern, label } of FORBIDDEN_TEXT_PATTERNS) {
    if (pattern.test(text || '')) found.push(label);
  }
  return found;
}

export interface ArticleContentInput {
  title: string;
  body: string;
  affiliateUrl: string;
}

/**
 * Validasi isi artikel sebelum disimpan/dipublish. Mengembalikan daftar pesan
 * kesalahan (kosong = lolos). Dipakai di client untuk umpan balik langsung dan
 * di server/worker sebagai penegakan akhir — client tidak bisa dipercaya sendiri.
 */
export function validateArticleContent(input: ArticleContentInput): string[] {
  const errors: string[] = [];
  const title = (input.title || '').trim();
  const body = (input.body || '').trim();

  if (title.length < 5) errors.push('Judul artikel minimal 5 karakter.');
  if (title.length > 160) errors.push('Judul artikel maksimal 160 karakter.');
  if (body.length < 30) errors.push('Isi artikel minimal 30 karakter.');
  if (body.length > 20000) errors.push('Isi artikel maksimal 20.000 karakter.');

  const forbiddenInTitle = findForbiddenText(title);
  if (forbiddenInTitle.length > 0) {
    errors.push(
      `Judul tidak boleh mengandung ${forbiddenInTitle.join(' dan ')} (S&K Pasal 2.7).`
    );
  }
  const forbiddenInBody = findForbiddenText(body);
  if (forbiddenInBody.length > 0) {
    errors.push(
      `Isi artikel tidak boleh mengandung ${forbiddenInBody.join(' dan ')} (S&K Pasal 2.7).`
    );
  }

  const urlCheck = validateAffiliateUrl(input.affiliateUrl);
  if (!urlCheck.ok && urlCheck.error) errors.push(urlCheck.error);

  // Tautan lain yang tertulis di isi artikel: hanya Shopee atau non-e-commerce.
  for (const foundUrl of findUrlsInText(body)) {
    const host = getUrlHost(foundUrl);
    if (!host) continue;
    if ((OTHER_ECOMMERCE_HOSTS as readonly string[]).includes(host)) {
      errors.push(
        `Isi artikel menaut ke ${host} — tautan ke platform e-commerce lain selain Shopee tidak diizinkan (Pasal 7.2(e)).`
      );
    }
  }

  return errors;
}

export interface ComplianceChecklistItem {
  id: string;
  label: string;
  hint: string;
}

/** Checklist kepatuhan yang harus dicentang semua sebelum publish (S&K 71217). */
export const COMPLIANCE_CHECKLIST: ComplianceChecklistItem[] = [
  {
    id: 'noTrademark',
    label: 'Tidak ada merek dagang, nama, atau logo Shopee di judul/isi',
    hint: 'Pasal 2.7 — jangan tulis "ShopeeFood" dan jangan pasang logo Shopee.',
  },
  {
    id: 'noFabricated',
    label: 'Tidak ada harga, diskon, kode voucher, atau jumlah terjual karangan',
    hint: 'Hanya tulis yang benar-benar kamu ketahui; harga & promo dicek di aplikasi Shopee.',
  },
  {
    id: 'noOtherEcommerce',
    label: 'Tidak ada tautan ke platform e-commerce lain selain Shopee',
    hint: 'Pasal 7.2(e) — semua tautan di artikel harus mengarah ke Shopee.',
  },
  {
    id: 'realLink',
    label: 'Tautan adalah tautan asli yang disalin dari aplikasi Shopee',
    hint: 'Pasal 6.4 — tautan hanya bekerja saat pengunjung mengkliknya secara sukarela.',
  },
  {
    id: 'originalContent',
    label: 'Konten orisinal, bukan hasil salin dari konten lain',
    hint: 'Pasal 6.3(g) — jangan membagikan tautan tanpa konten atau mengulang konten yang sama.',
  },
];

export function isChecklistComplete(checked: Record<string, boolean>): boolean {
  return COMPLIANCE_CHECKLIST.every((item) => checked[item.id] === true);
}
