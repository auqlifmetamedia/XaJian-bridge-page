import { DEFAULT_GA4_MEASUREMENT_ID } from './data/catalog.ts';
import { AW_BEARY_MEALS_JPG_BASE64, BURGER_KING_BOSS_WHOPPER_JPG_BASE64, CHATIME_CHOCOLATE_JPG_BASE64, DOMINOS_BELI_1_GRATIS_1_JPG_BASE64, DUNKIN_DONAT_GLAZE_JPG_BASE64, ES_TEH_JASMINE_MILK_TEA_JPG_BASE64, FORE_CHEESY_BLAST_JPG_BASE64, GEPREK_BENSU_AYAM_GEPREK_JPG_BASE64, HOKBEN_IRODORI_BENTO_JPG_BASE64, JANJI_JIWA_BLOOMING_JPG_BASE64, KFC_DOOM_MENU_JPG_BASE64, KOPI_KENANGAN_CHEESECAKE_JPG_BASE64, MARUGAME_BEEF_MALA_UDON_JPG_BASE64, MCDONALDS_PANAS_JPG_BASE64, MIE_GACOAN_JPG_BASE64, MIXUE_SUNDAE_JPG_BASE64, PIZZA_HUT_RAMEAN_JPG_BASE64, RICHEESE_SPICY_HONEY_BUTTER_JPG_BASE64, SEINDONESIA_B1G1_JPG_BASE64, SOLARIA_NASI_AYAM_KATSU_JPG_BASE64, YOSHINOYA_BEEF_YAKINIKU_JPG_BASE64 } from './data/articleImages.ts';
import type {
  AdCampaign,
  AdPlatform,
  AiBidRecommendation,
  AppStatePayload,
  ArticleInput,
  ClickEvent,
  CrmLead,
  GeneratedTrendContent,
  OptimizedLink,
  PromoMenu,
  PublishedArticle,
  RealtimeNotification,
  Recommendation,
  RecommendationCategory,
  RecommendationInput,
  ReportPeriod,
} from './types.ts';
import {
  FORBIDDEN_TEXT_PATTERNS,
  findUrlsInText,
  isShopeeAffiliateUrl,
  validateAffiliateUrl,
  validateArticleContent,
  cleanSubId,
} from './utils/affiliateLink.ts';
import { articleUrl, slugify } from './utils/slug.ts';
import {
  countWebsiteClick,
  createShopeeAdminState,
  deleteShopeeImport,
  getShopeeReport,
  getShopeeStatus,
  importShopeeCsvData,
  listShopeeImports,
  saveShopeeCredentials,
  testShopeeConnection,
} from './utils/shopeeReport.ts';

interface AssetsFetcher {
  fetch(request: Request): Promise<Response>;
}

// Minimal KVNamespace agar tidak butuh @cloudflare/workers-types.
// Binding dibuat di Cloudflare Dashboard (Workers > xajian-bridge-page >
// Settings > Variables > KV Namespace Bindings, nama variabel XAJIAN_KV)
// atau lewat wrangler.jsonc — lihat KV-SETUP.md. Kalau binding belum ada,
// kode tetap jalan dengan fallback in-memory (dev server / sebelum KV dipasang).
interface KVNamespace {
  get(key: string, type: 'json'): Promise<unknown>;
  get(key: string, type: 'text'): Promise<string | null>;
  get(key: string): Promise<string | null>;
  put(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
}

interface WorkerEnv {
  ASSETS?: AssetsFetcher;
  XAJIAN_KV?: KVNamespace;
  ADMIN_PASSCODE?: string;
  SESSION_SECRET?: string;
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
  GA4_MEASUREMENT_ID?: string;
}

const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;

let fallbackSecretHex: string | null = null;
let claimedAdminHash: string | null = null;
let claimedAdminEmail = 'admin@xajian.online';
const revokedTokenIds = new Set<string>();
const loginRateMap = new Map<string, { count: number; resetAt: number }>();

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function getFallbackSecret(): string {
  if (!fallbackSecretHex) {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    fallbackSecretHex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  return fallbackSecretHex;
}

function getSigningSecret(env: WorkerEnv): string {
  if (env.SESSION_SECRET && env.SESSION_SECRET.trim().length >= 16) {
    return env.SESSION_SECRET.trim();
  }
  if (env.ADMIN_PASSCODE && env.ADMIN_PASSCODE.trim().length > 0 && env.ADMIN_PASSCODE !== 'MY_ADMIN_PASSCODE') {
    return `xajian-hmac:${env.ADMIN_PASSCODE.trim()}`;
  }
  return getFallbackSecret();
}

function isEnvPasscodeConfigured(env: WorkerEnv): boolean {
  const raw = env.ADMIN_PASSCODE;
  return Boolean(raw && raw.trim().length > 0 && raw !== 'MY_ADMIN_PASSCODE');
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(b64url: string): Uint8Array<ArrayBuffer> {
  const padded = b64url.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64url.length + 3) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function fromHex(hex: string): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(new ArrayBuffer(hex.length / 2));
  for (let i = 0; i < hex.length; i += 2) {
    out[i / 2] = parseInt(hex.slice(i, i + 2), 16);
  }
  return out;
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function sha256(value: string): Promise<Uint8Array> {
  const buf = await crypto.subtle.digest('SHA-256', textEncoder.encode(value));
  return new Uint8Array(buf);
}

async function derivePbkdf2(password: string, saltHex: string): Promise<Uint8Array> {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    textEncoder.encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: fromHex(saltHex),
      iterations: 100000,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );
  return new Uint8Array(bits);
}

async function verifyAdminPassword(candidate: string, env: WorkerEnv): Promise<boolean> {
  if (!candidate) return false;
  if (isEnvPasscodeConfigured(env)) {
    const [a, b] = await Promise.all([sha256(candidate), sha256(env.ADMIN_PASSCODE as string)]);
    return constantTimeEqual(a, b);
  }
  if (!claimedAdminHash) return false;
  const parts = claimedAdminHash.split(':');
  if (parts.length !== 2) return false;
  const [saltHex, storedHex] = parts;
  const derived = await derivePbkdf2(candidate, saltHex);
  const stored = fromHex(storedHex);
  return constantTimeEqual(derived, stored);
}

async function signPayload(payloadB64: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    textEncoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sigBuf = await crypto.subtle.sign('HMAC', key, textEncoder.encode(payloadB64));
  return toBase64Url(new Uint8Array(sigBuf));
}

async function createAdminToken(subject: string, env: WorkerEnv): Promise<string> {
  const jtiBytes = crypto.getRandomValues(new Uint8Array(16));
  const jti = toHex(jtiBytes);
  const payload = {
    sub: subject,
    role: 'admin',
    jti,
    exp: Date.now() + TOKEN_TTL_MS,
  };
  const payloadB64 = toBase64Url(textEncoder.encode(JSON.stringify(payload)));
  const sig = await signPayload(payloadB64, getSigningSecret(env));
  return `${payloadB64}.${sig}`;
}

async function verifyAdminToken(
  authHeader: string | null,
  env: WorkerEnv
): Promise<{ sub: string; jti: string } | null> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) return null;
  const payloadB64 = token.slice(0, dotIdx);
  const sigB64 = token.slice(dotIdx + 1);

  const expectedSig = await signPayload(payloadB64, getSigningSecret(env));
  if (!constantTimeEqual(textEncoder.encode(sigB64), textEncoder.encode(expectedSig))) {
    return null;
  }

  try {
    const parsed = JSON.parse(textDecoder.decode(fromBase64Url(payloadB64))) as {
      sub?: string;
      role?: string;
      jti?: string;
      exp?: number;
    };
    if (
      parsed.role !== 'admin' ||
      !parsed.jti ||
      !parsed.sub ||
      !parsed.exp ||
      parsed.exp <= Date.now() ||
      revokedTokenIds.has(parsed.jti)
    ) {
      return null;
    }
    return { sub: parsed.sub, jti: parsed.jti };
  } catch {
    return null;
  }
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function jsonResponse(data: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  });
}

// Worker Runtime State (consistent with Express server seed data)
const initialCampaigns: AdCampaign[] = [
  {
    id: 'cmp-tiktok-01',
    name: 'TikTok UGC — Makan Siang Hemat',
    platform: 'tiktok_ads',
    status: 'Aktif',
    dailyBudget: 850000,
    spend: 5420000,
    impressions: 612400,
    clicks: 24890,
    conversions: 2145,
    revenue: 118400000,
    commission: 10064000,
    currentBidCpc: 218,
    targetRoas: 1.85,
    aiAutoBid: true,
    lastAiAction: 'Naikkan bid +14% pada jam 11.00-13.30 WIB (ROAS 1.86x)',
    optimizedUrl: '/api/r/tiktok-lunch-45?utm_source=tiktok_ads&sub_id=tt_ugc_lunch',
  },
  {
    id: 'cmp-meta-02',
    name: 'Facebook & IG Reels — Kopi Gula Aren',
    platform: 'facebook_ads',
    status: 'Aktif',
    dailyBudget: 650000,
    spend: 4180000,
    impressions: 425100,
    clicks: 16420,
    conversions: 1412,
    revenue: 82600000,
    commission: 7434000,
    currentBidCpc: 254,
    targetRoas: 1.75,
    aiAutoBid: true,
    lastAiAction: 'Fokus penempatan IG Reels Jabodetabek & Bandung',
    optimizedUrl: '/api/r/meta-kopi-aren?utm_source=facebook_ads&sub_id=fb_reels_kopi',
  },
  {
    id: 'cmp-google-03',
    name: 'Google Search — Promo Kuliner Hari Ini',
    platform: 'google_ads',
    status: 'Aktif',
    dailyBudget: 500000,
    spend: 3150000,
    impressions: 148200,
    clicks: 11840,
    conversions: 1186,
    revenue: 67900000,
    commission: 5771500,
    currentBidCpc: 266,
    targetRoas: 1.8,
    aiAutoBid: true,
    lastAiAction: 'Exact match "promo kuliner hari ini" konversi 10.02%',
    optimizedUrl: '/api/r/gads-voucher-sf?utm_source=google_ads&sub_id=gs_voucher_intent',
  },
];

const initialClicks: ClickEvent[] = [];
// Log klik demo dihapus bersama katalog demo — klik asli tercatat
// otomatis saat pengunjung mengklik tautan rekomendasi.

const initialOptimizedLinks: OptimizedLink[] = [];
// Tautan teroptimasi hanya dibuat admin dari tautan Shopee asli (lihat /api/links/optimize).


const initialCrmLeads: CrmLead[] = [
  {
    id: 'crm-101',
    name: 'Nadia Kusuma',
    phoneMasked: '+62 812-****-4821',
    city: 'Jakarta Selatan',
    sourcePlatform: 'tiktok_ads',
    segment: 'High-Value Foodie',
    cookieActive: true,
    cookieDaysLeft: 6,
    ordersCount: 9,
    totalSpent: 612000,
    favoriteCategory: 'Kopi & Minuman',
    syncedAt: new Date(Date.now() - 18 * 60 * 1000).toISOString(),
    crmStatus: 'Tersinkronisasi',
  },
  {
    id: 'crm-102',
    name: 'Raka Pratama',
    phoneMasked: '+62 857-****-1190',
    city: 'Bandung',
    sourcePlatform: 'google_ads',
    segment: 'Pelanggan Harian',
    cookieActive: true,
    cookieDaysLeft: 5,
    ordersCount: 6,
    totalSpent: 348000,
    favoriteCategory: 'Makanan Berat',
    syncedAt: new Date(Date.now() - 45 * 60 * 1000).toISOString(),
    crmStatus: 'Tersinkronisasi',
  },
  {
    id: 'crm-103',
    name: 'Sinta Dewi',
    phoneMasked: '+62 813-****-7732',
    city: 'Surabaya',
    sourcePlatform: 'facebook_ads',
    segment: 'Pemburu Diskon',
    cookieActive: true,
    cookieDaysLeft: 7,
    ordersCount: 4,
    totalSpent: 215000,
    favoriteCategory: 'Camilan Viral',
    syncedAt: new Date(Date.now() - 2 * 3600 * 1000).toISOString(),
    crmStatus: 'Perlu Retargeting',
  },
];

const state: AppStatePayload = {
  promos: [],
  articles: [],
  recommendations: [],
  clicks: initialClicks,
  campaigns: initialCampaigns,
  optimizedLinks: initialOptimizedLinks,
  crmLeads: initialCrmLeads,
  notifications: [],
  reports: {
    harian: [
      { label: '08.00', clicks: 410, conversions: 38, adSpend: 92000, grossSales: 1920000, commission: 163200 },
      { label: '10.00', clicks: 680, conversions: 64, adSpend: 145000, grossSales: 3180000, commission: 270300 },
      { label: '12.00', clicks: 1520, conversions: 162, adSpend: 310000, grossSales: 8240000, commission: 700400 },
      { label: '14.00', clicks: 940, conversions: 89, adSpend: 198000, grossSales: 4510000, commission: 383350 },
      { label: '16.00', clicks: 1180, conversions: 112, adSpend: 242000, grossSales: 5620000, commission: 477700 },
      { label: '18.00', clicks: 1640, conversions: 174, adSpend: 336000, grossSales: 9120000, commission: 775200 },
      { label: '20.00', clicks: 1290, conversions: 128, adSpend: 265000, grossSales: 6840000, commission: 581400 },
    ],
    mingguan: [
      { label: 'Senin', clicks: 6420, conversions: 580, adSpend: 1480000, grossSales: 31200000, commission: 2652000 },
      { label: 'Selasa', clicks: 6890, conversions: 615, adSpend: 1560000, grossSales: 33400000, commission: 2839000 },
      { label: 'Rabu', clicks: 7210, conversions: 658, adSpend: 1640000, grossSales: 36100000, commission: 3068500 },
      { label: 'Kamis', clicks: 7540, conversions: 692, adSpend: 1710000, grossSales: 38200000, commission: 3247000 },
      { label: 'Jumat', clicks: 8920, conversions: 845, adSpend: 1980000, grossSales: 46800000, commission: 3978000 },
      { label: 'Sabtu', clicks: 9640, conversions: 924, adSpend: 2150000, grossSales: 52400000, commission: 4454000 },
      { label: 'Minggu', clicks: 8530, conversions: 812, adSpend: 1890000, grossSales: 45900000, commission: 3901500 },
    ],
    bulanan: [
      { label: 'Minggu 1', clicks: 46200, conversions: 4120, adSpend: 10400000, grossSales: 228000000, commission: 19380000 },
      { label: 'Minggu 2', clicks: 49800, conversions: 4490, adSpend: 11200000, grossSales: 249000000, commission: 21165000 },
      { label: 'Minggu 3', clicks: 52400, conversions: 4860, adSpend: 11900000, grossSales: 271000000, commission: 23035000 },
      { label: 'Minggu 4 (Gajian)', clicks: 61900, conversions: 5890, adSpend: 13800000, grossSales: 334000000, commission: 28390000 },
    ],
  } satisfies Record<ReportPeriod, AppStatePayload['reports']['harian']>,
  ga4MeasurementId: DEFAULT_GA4_MEASUREMENT_ID,
};

// State laporan Shopee — TERPISAH dari `state` di atas supaya kredensial API
// tidak pernah ikut terkirim lewat /api/admin/state. In-memory: kredensial,
// impor CSV, dan hitungan klik website hilang saat Worker restart/redeploy.
// Artikel TIDAK lagi di sini — artikel disimpan di KV (lihat
// loadArticlesFromKV/persistArticlesToKV) supaya tampil di semua POP.
const shopeeState = createShopeeAdminState();

/**
 * Pencatatan klik ANONIM saja (S&K Pasal 6.4). Tidak menanam cookie atribusi,
 * tidak mensimulasikan konversi/komisi, dan tidak mengarang nilai order.
 * Atribusi ditangani oleh Shopee saat pengunjung mengklik tautan asli.
 */
async function recordAnonymousClick(
  params: {
    menuId: string;
    platform: AdPlatform;
    subId?: string;
    campaignName?: string;
    city?: string;
  },
  env: WorkerEnv
) {
  await Promise.all([loadClicksFromKV(env), loadWebsiteClicksFromKV(env)]);
  // Katalog demo dihapus: cari menu di rekomendasi asli; kalau tidak ada,
  // catat klik dengan id yang dikirim (tanpa mengarang merchant/menu).
  const found =
    state.promos.find((p) => p.id === params.menuId) ??
    state.recommendations.find((r) => r.id === params.menuId);
  const promo = found
    ? {
        id: found.id,
        menuName: found.menuName,
        merchant: found.merchant,
        subIdDefault: 'subIdDefault' in found ? found.subIdDefault : found.subId,
        city: found.city || '',
      }
    : { id: params.menuId, menuName: '', merchant: '', subIdDefault: undefined as string | undefined, city: '' };
  const now = new Date();

  const clickEvent: ClickEvent = {
    id: `clk-${Date.now().toString().slice(-5)}`,
    timestamp: now.toISOString(),
    menuId: promo.id,
    menuName: promo.menuName,
    merchant: promo.merchant,
    platform: params.platform,
    campaignName:
      params.campaignName ||
      (params.platform === 'organic'
        ? 'Etalase Organik XaJian'
        : `Kampanye ${params.platform.replace('_ads', '').toUpperCase()} Ads`),
    subId: params.subId || promo.subIdDefault || '',
    city: params.city || promo.city,
    converted: false,
    orderValue: 0,
    commissionEarned: 0,
  };

  state.clicks.unshift(clickEvent);
  if (state.clicks.length > 50) state.clicks.pop();

  // Hitungan klik website per (tanggal, Sub-ID) untuk kolom "Klik website" di
  // laporan Shopee — terpisah dari log 50 klik terakhir di atas.
  countWebsiteClick(shopeeState, clickEvent.subId, now);

  const matchedCamp = state.campaigns.find((c) => c.platform === params.platform);
  if (matchedCamp) {
    matchedCamp.clicks += 1;
  }

  await Promise.all([persistClicksToKV(env), persistWebsiteClicksToKV(env)]);

  return { clickEvent, promo };
}

/** Validasi + normalisasi input artikel; dipakai semua endpoint admin artikel. */
function validateArticleInput(body: unknown): { article: ArticleInput | null; errors: string[] } {
  const raw = (body || {}) as Partial<ArticleInput>;
  const article: ArticleInput = {
    id: typeof raw.id === 'string' ? raw.id.trim() : undefined,
    title: typeof raw.title === 'string' ? raw.title : '',
    excerpt: typeof raw.excerpt === 'string' ? raw.excerpt.slice(0, 500) : '',
    body: typeof raw.body === 'string' ? raw.body : '',
    affiliateUrl: typeof raw.affiliateUrl === 'string' ? raw.affiliateUrl.trim() : '',
    merchant: typeof raw.merchant === 'string' ? raw.merchant.slice(0, 120) : '',
    // Sub-ID hanya label pencocokan laporan — tidak mengubah tautan.
    subId: cleanSubId(typeof raw.subId === 'string' ? raw.subId : ''),
    // Gambar sampul opsional. Hanya path relatif situs (mis. "/images/...").
    // undefined (tidak dikirim) = jangan ubah gambar yang sudah ada saat edit.
    imageUrl:
      typeof raw.imageUrl === 'string' && raw.imageUrl.trim()
        ? raw.imageUrl.trim().slice(0, 200)
        : undefined,
    // Kategori + slug URL SEO. Kosong = kategori "promo", slug dari judul.
    category:
      typeof raw.category === 'string' && raw.category.trim()
        ? slugify(raw.category, 40)
        : undefined,
    slug:
      typeof raw.slug === 'string' && raw.slug.trim()
        ? slugify(raw.slug)
        : undefined,
    status: raw.status === 'published' ? 'published' : 'draft',
    complianceConfirmed: raw.complianceConfirmed === true,
  };
  const errors = validateArticleContent(article);
  if (article.imageUrl !== undefined && !article.imageUrl.startsWith('/')) {
    errors.push('URL gambar harus berupa path situs, mis. "/images/seindonesia-b1g1.jpg".');
  }
  if (article.status === 'published' && !article.complianceConfirmed) {
    errors.push('Checklist kepatuhan harus dicentang semua sebelum publish.');
  }
  return { article, errors };
}

/** Slug URL harus unik per kategori. Judul sama -> tambah "-2", "-3", dst. */
function ensureUniqueSlug(category: string, baseSlug: string, excludeId?: string): string {
  let slug = baseSlug;
  let n = 2;
  while (
    state.articles.some(
      (a) => a.id !== excludeId && (a.category || 'promo') === category && (a.slug || slugify(a.title)) === slug
    )
  ) {
    slug = `${baseSlug}-${n}`;
    n += 1;
  }
  return slug;
}

function saveArticle(input: ArticleInput): PublishedArticle {
  const now = new Date().toISOString();
  if (input.id) {
    const existing = state.articles.find((a) => a.id === input.id);
    if (existing) {
      existing.title = input.title;
      existing.excerpt = input.excerpt;
      existing.body = input.body;
      existing.affiliateUrl = input.affiliateUrl;
      existing.merchant = input.merchant;
      existing.subId = input.subId || '';
      // imageUrl undefined = form edit tidak mengirim gambar -> pertahankan
      // gambar yang sudah ada, jangan dihapus.
      if (input.imageUrl !== undefined) existing.imageUrl = input.imageUrl;
      // Kategori/slug: ubah hanya bila dikirim; slug lama dipertahankan
      // supaya URL yang sudah terindeks Google tidak berubah.
      if (input.category !== undefined) existing.category = input.category;
      if (input.slug !== undefined) {
        existing.slug = ensureUniqueSlug(existing.category || 'promo', input.slug, existing.id);
      }
      existing.status = input.status;
      existing.updatedAt = now;
      return existing;
    }
  }
  const category = input.category || 'promo';
  const created: PublishedArticle = {
    id: `art-${Date.now().toString(36)}`,
    title: input.title,
    excerpt: input.excerpt,
    body: input.body,
    affiliateUrl: input.affiliateUrl,
    merchant: input.merchant,
    subId: input.subId || '',
    imageUrl: input.imageUrl || '',
    category,
    slug: ensureUniqueSlug(category, input.slug || slugify(input.title)),
    status: input.status,
    clicks: 0,
    createdAt: now,
    updatedAt: now,
  };
  state.articles.unshift(created);
  return created;
}

function publicArticles(): PublishedArticle[] {
  return [...state.articles]
    .filter((a) => a.status === 'published')
    .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
}

const RECOMMENDATION_CATEGORIES: RecommendationCategory[] = [
  'Makanan Berat',
  'Kopi & Minuman',
  'Camilan Viral',
  'Hemat Tanggal Tua',
];

const MEAL_SLOTS = ['Sarapan', 'Makan Siang', 'Ngopi Sore', 'Makan Malam'] as const;

/** Validasi + normalisasi input rekomendasi; dipakai semua endpoint admin rekomendasi. */
function validateRecommendationInput(body: unknown): {
  recommendation: RecommendationInput | null;
  errors: string[];
} {
  const raw = (body || {}) as Partial<RecommendationInput>;
  const category = RECOMMENDATION_CATEGORIES.includes(raw.category as RecommendationCategory)
    ? (raw.category as RecommendationCategory)
    : 'Makanan Berat';
  const mealSlot =
    typeof raw.mealSlot === 'string' && (MEAL_SLOTS as readonly string[]).includes(raw.mealSlot)
      ? raw.mealSlot
      : undefined;
  const recommendation: RecommendationInput = {
    id: typeof raw.id === 'string' ? raw.id.trim() : undefined,
    merchant: typeof raw.merchant === 'string' ? raw.merchant.trim().slice(0, 120) : '',
    branch: typeof raw.branch === 'string' ? raw.branch.trim().slice(0, 80) : undefined,
    menuName: typeof raw.menuName === 'string' ? raw.menuName.trim().slice(0, 160) : '',
    info: typeof raw.info === 'string' ? raw.info.trim().slice(0, 200) : undefined,
    category,
    city: typeof raw.city === 'string' ? raw.city.trim().slice(0, 80) : '',
    mealSlot,
    affiliateUrl: typeof raw.affiliateUrl === 'string' ? raw.affiliateUrl.trim() : '',
    subId: cleanSubId(typeof raw.subId === 'string' ? raw.subId : ''),
    imageUrl:
      typeof raw.imageUrl === 'string' && raw.imageUrl.trim()
        ? raw.imageUrl.trim().slice(0, 200)
        : undefined,
    status: raw.status === 'published' ? 'published' : 'draft',
    complianceConfirmed: raw.complianceConfirmed === true,
  };
  const errors: string[] = [];
  if (recommendation.merchant.length < 2) errors.push('Nama merchant minimal 2 karakter.');
  if (recommendation.menuName.length < 3) errors.push('Nama menu/promo minimal 3 karakter.');
  // Kota BOLEH kosong: resto di sini berskala nasional, kartu tidak
  // menampilkan kota/cabang — aplikasi Shopee yang menunjukkan cabang
  // terdekat saat tautan diklik.
  // Larangan merek + tautan e-commerce lain (S&K Pasal 2.7 & 7.2(e)) berlaku
  // juga untuk teks rekomendasi — bukan hanya artikel.
  for (const text of [recommendation.merchant, recommendation.menuName, recommendation.info || '']) {
    for (const { pattern, label } of FORBIDDEN_TEXT_PATTERNS) {
      if (pattern.test(text)) errors.push(`Teks rekomendasi tidak boleh mengandung ${label} (S&K Pasal 2.7).`);
    }
  }
  for (const foundUrl of findUrlsInText(recommendation.info || '')) {
    if (!isShopeeAffiliateUrl(foundUrl)) {
      errors.push('Info rekomendasi hanya boleh menaut ke Shopee, bukan platform lain (Pasal 7.2(e)).');
    }
  }
  const urlCheck = validateAffiliateUrl(recommendation.affiliateUrl);
  if (!urlCheck.ok && urlCheck.error) errors.push(urlCheck.error);
  if (recommendation.imageUrl !== undefined && !recommendation.imageUrl.startsWith('/')) {
    errors.push('URL gambar harus berupa path situs, mis. "/images/nama-gambar.jpg".');
  }
  if (recommendation.status === 'published' && !recommendation.complianceConfirmed) {
    errors.push('Checklist kepatuhan harus dicentang semua sebelum publish.');
  }
  return { recommendation, errors };
}

function saveRecommendation(input: RecommendationInput): Recommendation {
  const now = new Date().toISOString();
  if (input.id) {
    const existing = state.recommendations.find((r) => r.id === input.id);
    if (existing) {
      existing.merchant = input.merchant;
      existing.branch = input.branch || '';
      existing.menuName = input.menuName;
      existing.info = input.info || '';
      existing.category = input.category || 'Makanan Berat';
      existing.city = input.city;
      existing.mealSlot = input.mealSlot;
      existing.affiliateUrl = input.affiliateUrl;
      existing.subId = input.subId || '';
      if (input.imageUrl !== undefined) existing.imageUrl = input.imageUrl;
      existing.status = input.status;
      existing.updatedAt = now;
      return existing;
    }
  }
  const created: Recommendation = {
    id: `rec-${Date.now().toString(36)}`,
    merchant: input.merchant,
    branch: input.branch || '',
    menuName: input.menuName,
    info: input.info || '',
    category: input.category || 'Makanan Berat',
    city: input.city,
    mealSlot: input.mealSlot,
    affiliateUrl: input.affiliateUrl,
    subId: input.subId || '',
    imageUrl: input.imageUrl || '',
    status: input.status,
    clicks: 0,
    createdAt: now,
    updatedAt: now,
  };
  state.recommendations.unshift(created);
  return created;
}

// --- Persistensi artikel di Cloudflare KV ---
// Masalah yang diperbaiki (8 Des 2026): artikel hanya tersimpan di variabel
// `state` in-memory. Setiap POP Cloudflare menjalankan isolate Worker
// sendiri-sendiri, jadi artikel yang dibuat di satu isolate tidak terlihat
// dari isolate lain — GET /api/articles publik selalu []. KV adalah
// penyimpanan yang dibagikan semua isolate, jadi artikel tetap tampil dan
// tidak hilang saat restart/redeploy.
// Satu key "articles" berisi JSON array PublishedArticle[]. KV bersifat
// eventually consistent (biasanya <60 detik antar POP), jadi setelah publish
// publik bisa butuh beberapa detik sebelum tampil di semua wilayah — itu
// normal, bukan hilang.
// Tanpa binding XAJIAN_KV, semua fungsi di bawah ini no-op dan perilaku
// kembali ke in-memory seperti sebelumnya (dipakai dev server lokal).
const ARTICLES_KV_KEY = 'articles';

function isValidArticleArray(value: unknown): value is PublishedArticle[] {
  if (!Array.isArray(value)) return false;
  return value.every(
    (a) =>
      a &&
      typeof a === 'object' &&
      typeof (a as PublishedArticle).id === 'string' &&
      typeof (a as PublishedArticle).title === 'string' &&
      typeof (a as PublishedArticle).body === 'string' &&
      typeof (a as PublishedArticle).affiliateUrl === 'string'
  );
}

async function loadArticlesFromKV(env: WorkerEnv): Promise<void> {
  if (!env.XAJIAN_KV) return;
  try {
    const stored = await env.XAJIAN_KV.get(ARTICLES_KV_KEY, 'json');
    if (isValidArticleArray(stored)) {
      state.articles = stored;
    } else if (stored === null) {
      state.articles = [];
    }
    // Bentuk data tidak dikenal: biarkan state in-memory apa adanya, jangan
    // menimpa dengan data rusak.
  } catch {
    // KV gagal dibaca (mis. gangguan jaringan): jangan gagalkan request,
    // pakai cache in-memory isolate ini.
  }
}

async function persistArticlesToKV(env: WorkerEnv): Promise<boolean> {
  // Mengembalikan true hanya bila artikel benar-benar tertulis ke KV.
  // False = tidak ada binding XAJIAN_KV, atau tulis KV gagal — artikel
  // hanya ada di memori isolate ini dan TIDAK dijamin tampil publik.
  // Pemanggil wajib menampilkan nilai ini di respons (kvPersisted) supaya
  // kegagalan persist tidak tersembunyi di balik status 200.
  if (!env.XAJIAN_KV) return false;
  try {
    await env.XAJIAN_KV.put(ARTICLES_KV_KEY, JSON.stringify(state.articles));
    return true;
  } catch {
    return false;
  }
}

// --- Persistensi rekomendasi di KV (pola yang sama dengan artikel) ---
// Key "recommendations" berisi JSON array Recommendation[].
const RECOMMENDATIONS_KV_KEY = 'recommendations';

function isValidRecommendationArray(value: unknown): value is Recommendation[] {
  if (!Array.isArray(value)) return false;
  return value.every(
    (r) =>
      r &&
      typeof r === 'object' &&
      typeof (r as Recommendation).id === 'string' &&
      typeof (r as Recommendation).merchant === 'string' &&
      typeof (r as Recommendation).menuName === 'string' &&
      typeof (r as Recommendation).affiliateUrl === 'string'
  );
}

async function loadRecommendationsFromKV(env: WorkerEnv): Promise<void> {
  if (!env.XAJIAN_KV) return;
  try {
    const stored = await env.XAJIAN_KV.get(RECOMMENDATIONS_KV_KEY, 'json');
    if (isValidRecommendationArray(stored)) {
      state.recommendations = stored;
    } else if (stored === null) {
      state.recommendations = [];
    }
  } catch {
    // KV gagal dibaca: pakai cache in-memory isolate ini.
  }
}

async function persistRecommendationsToKV(env: WorkerEnv): Promise<boolean> {
  if (!env.XAJIAN_KV) return false;
  try {
    await env.XAJIAN_KV.put(RECOMMENDATIONS_KV_KEY, JSON.stringify(state.recommendations));
    return true;
  } catch {
    return false;
  }
}

function publicRecommendations(): Recommendation[] {
  return [...state.recommendations]
    .filter((r) => r.status === 'published')
    .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
}

// --- Persistensi tautan promo showcase di KV ---
// Katalog demo sudah dihapus (Des 2026). KV key "promos" lama dibersihkan
// sekali saat pertama dibaca setelah deploy ini; setelah itu promos selalu
// kosong dan tidak lagi dipakai di beranda.
const PROMOS_KV_KEY = 'promos';

async function loadPromosFromKV(env: WorkerEnv): Promise<void> {
  if (!env.XAJIAN_KV) return;
  try {
    const stored = await env.XAJIAN_KV.get(PROMOS_KV_KEY, 'json');
    if (stored !== null) {
      await env.XAJIAN_KV.delete(PROMOS_KV_KEY);
    }
  } catch {
    // KV gagal dibaca/dihapus: abaikan, promos tetap kosong.
  }
  state.promos = [];
}

async function persistPromosToKV(env: WorkerEnv): Promise<boolean> {
  if (!env.XAJIAN_KV) return false;
  try {
    await env.XAJIAN_KV.put(PROMOS_KV_KEY, JSON.stringify(state.promos));
    return true;
  } catch {
    return false;
  }
}

async function callGeminiRest(env: WorkerEnv, prompt: string, useSearch = false) {
  const apiKey = env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY belum dikonfigurasi pada Cloudflare Worker Secrets.');
  }
  const model = env.GEMINI_MODEL || 'gemini-2.5-flash';
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const body: Record<string, unknown> = {
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
  };
  if (useSearch) {
    body.tools = [{ googleSearch: {} }];
  }
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const payload = (await res.json()) as {
    candidates?: Array<{
      content?: { parts?: Array<{ text?: string }> };
      groundingMetadata?: { groundingChunks?: Array<{ web?: { uri?: string; title?: string } }> };
    }>;
    error?: { message?: string };
  };
  if (!res.ok) {
    throw new Error(payload.error?.message || 'Gagal menghubungi Gemini API.');
  }
  const text = payload.candidates?.[0]?.content?.parts?.[0]?.text || '';
  return { text, candidate: payload.candidates?.[0] };
}

// --- Persistensi log klik & tautan teroptimasi di KV (pola sama dengan artikel) ---
// Sebelumnya `state.clicks` dan `state.optimizedLinks` murni in-memory, jadi
// kena bug cross-isolate yang sama dengan insiden artikel 8 Des 2026: data
// berbeda tergantung POP Cloudflare mana yang melayani request, dan hilang
// total tiap restart/redeploy.
const CLICKS_KV_KEY = 'clicks';
const OPTIMIZED_LINKS_KV_KEY = 'optimized_links';

function isValidClickArray(value: unknown): value is ClickEvent[] {
  if (!Array.isArray(value)) return false;
  return value.every(
    (c) => c && typeof c === 'object' && typeof (c as ClickEvent).id === 'string' && typeof (c as ClickEvent).timestamp === 'string'
  );
}

async function loadClicksFromKV(env: WorkerEnv): Promise<void> {
  if (!env.XAJIAN_KV) return;
  try {
    const stored = await env.XAJIAN_KV.get(CLICKS_KV_KEY, 'json');
    if (isValidClickArray(stored)) {
      state.clicks = stored;
    } else if (stored === null) {
      state.clicks = [];
    }
  } catch {
    // KV gagal dibaca: pakai cache in-memory isolate ini.
  }
}

async function persistClicksToKV(env: WorkerEnv): Promise<boolean> {
  if (!env.XAJIAN_KV) return false;
  try {
    await env.XAJIAN_KV.put(CLICKS_KV_KEY, JSON.stringify(state.clicks));
    return true;
  } catch {
    return false;
  }
}

function isValidOptimizedLinkArray(value: unknown): value is OptimizedLink[] {
  if (!Array.isArray(value)) return false;
  return value.every(
    (l) => l && typeof l === 'object' && typeof (l as OptimizedLink).slug === 'string' && typeof (l as OptimizedLink).destinationUrl === 'string'
  );
}

async function loadOptimizedLinksFromKV(env: WorkerEnv): Promise<void> {
  if (!env.XAJIAN_KV) return;
  try {
    const stored = await env.XAJIAN_KV.get(OPTIMIZED_LINKS_KV_KEY, 'json');
    if (isValidOptimizedLinkArray(stored)) {
      state.optimizedLinks = stored;
    } else if (stored === null) {
      state.optimizedLinks = [];
    }
  } catch {
    // KV gagal dibaca: pakai cache in-memory isolate ini.
  }
}

async function persistOptimizedLinksToKV(env: WorkerEnv): Promise<boolean> {
  if (!env.XAJIAN_KV) return false;
  try {
    await env.XAJIAN_KV.put(OPTIMIZED_LINKS_KV_KEY, JSON.stringify(state.optimizedLinks));
    return true;
  } catch {
    return false;
  }
}

// --- Persistensi hitungan klik website Shopee (per tanggal+Sub-ID) di KV ---
// Ini angka kolom "Klik website" di Laporan Shopee — dasar perbandingan
// performa antar Sub-ID/angle konten. Sebelumnya hidup di `shopeeState`
// in-memory saja, kena bug cross-isolate yang sama.
const WEBSITE_CLICKS_KV_KEY = 'shopee_website_clicks';

function isValidWebsiteClicksMap(value: unknown): value is Record<string, number> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return Object.values(value as Record<string, unknown>).every((v) => typeof v === 'number');
}

async function loadWebsiteClicksFromKV(env: WorkerEnv): Promise<void> {
  if (!env.XAJIAN_KV) return;
  try {
    const stored = await env.XAJIAN_KV.get(WEBSITE_CLICKS_KV_KEY, 'json');
    if (isValidWebsiteClicksMap(stored)) {
      shopeeState.websiteClicks = stored;
    } else if (stored === null) {
      shopeeState.websiteClicks = {};
    }
  } catch {
    // KV gagal dibaca: pakai cache in-memory isolate ini.
  }
}

async function persistWebsiteClicksToKV(env: WorkerEnv): Promise<boolean> {
  if (!env.XAJIAN_KV) return false;
  try {
    await env.XAJIAN_KV.put(WEBSITE_CLICKS_KV_KEY, JSON.stringify(shopeeState.websiteClicks));
    return true;
  } catch {
    return false;
  }
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;

    // Gambar sampul artikel (disematkan base64 di src/data/articleImages.ts).
    // Disajikan langsung Worker sebelum ASSETS, karena file ini bukan aset
    // statis di dist/. Dua belas gambar saat ini: promo SeIndonesia B1G1,
    // rekomendasi Mie Gacoan, KFC Doom Menu, McDonald's PaNas, Kopi Kenangan
    // Cheesecake Berrylicious, HokBen Irodori Bento, Mixue Sundae, Pizza Hut
    // Ramean, Richeese Factory Spicy Honey Butter, Chatime Wrapped in
    // Chocolate, Janji Jiwa Blooming Holiday, dan Domino's Beli 1 Gratis 1
    // (semuanya hasil crop kiriman Anes, strip QR/listing aplikasi dipotong).
    if (pathname === '/images/seindonesia-b1g1.jpg' && request.method === 'GET') {
      const bytes = Uint8Array.from(atob(SEINDONESIA_B1G1_JPG_BASE64), (c) => c.charCodeAt(0));
      return new Response(bytes, {
        status: 200,
        headers: {
          'Content-Type': 'image/jpeg',
          'Cache-Control': 'public, max-age=86400',
        },
      });
    }
    if (pathname === '/images/mie-gacoan.jpg' && request.method === 'GET') {
      const bytes = Uint8Array.from(atob(MIE_GACOAN_JPG_BASE64), (c) => c.charCodeAt(0));
      return new Response(bytes, {
        status: 200,
        headers: {
          'Content-Type': 'image/jpeg',
          'Cache-Control': 'public, max-age=86400',
        },
      });
    }
    if (pathname === '/images/kfc-doom-menu.jpg' && request.method === 'GET') {
      const bytes = Uint8Array.from(atob(KFC_DOOM_MENU_JPG_BASE64), (c) => c.charCodeAt(0));
      return new Response(bytes, {
        status: 200,
        headers: {
          'Content-Type': 'image/jpeg',
          'Cache-Control': 'public, max-age=86400',
        },
      });
    }
    if (pathname === '/images/mcdonalds-panas.jpg' && request.method === 'GET') {
      const bytes = Uint8Array.from(atob(MCDONALDS_PANAS_JPG_BASE64), (c) => c.charCodeAt(0));
      return new Response(bytes, {
        status: 200,
        headers: {
          'Content-Type': 'image/jpeg',
          'Cache-Control': 'public, max-age=86400',
        },
      });
    }
    if (pathname === '/images/kopi-kenangan-cheesecake.jpg' && request.method === 'GET') {
      const bytes = Uint8Array.from(atob(KOPI_KENANGAN_CHEESECAKE_JPG_BASE64), (c) => c.charCodeAt(0));
      return new Response(bytes, {
        status: 200,
        headers: {
          'Content-Type': 'image/jpeg',
          'Cache-Control': 'public, max-age=86400',
        },
      });
    }
    if (pathname === '/images/hokben-irodori-bento.jpg' && request.method === 'GET') {
      const bytes = Uint8Array.from(atob(HOKBEN_IRODORI_BENTO_JPG_BASE64), (c) => c.charCodeAt(0));
      return new Response(bytes, {
        status: 200,
        headers: {
          'Content-Type': 'image/jpeg',
          'Cache-Control': 'public, max-age=86400',
        },
      });
    }
    if (pathname === '/images/mixue-sundae.jpg' && request.method === 'GET') {
      const bytes = Uint8Array.from(atob(MIXUE_SUNDAE_JPG_BASE64), (c) => c.charCodeAt(0));
      return new Response(bytes, {
        status: 200,
        headers: {
          'Content-Type': 'image/jpeg',
          'Cache-Control': 'public, max-age=86400',
        },
      });
    }
    if (pathname === '/images/pizza-hut-ramean.jpg' && request.method === 'GET') {
      const bytes = Uint8Array.from(atob(PIZZA_HUT_RAMEAN_JPG_BASE64), (c) => c.charCodeAt(0));
      return new Response(bytes, {
        status: 200,
        headers: {
          'Content-Type': 'image/jpeg',
          'Cache-Control': 'public, max-age=86400',
        },
      });
    }
    if (pathname === '/images/richeese-spicy-honey-butter.jpg' && request.method === 'GET') {
      const bytes = Uint8Array.from(atob(RICHEESE_SPICY_HONEY_BUTTER_JPG_BASE64), (c) => c.charCodeAt(0));
      return new Response(bytes, {
        status: 200,
        headers: {
          'Content-Type': 'image/jpeg',
          'Cache-Control': 'public, max-age=86400',
        },
      });
    }
    if (pathname === '/images/chatime-chocolate.jpg' && request.method === 'GET') {
      const bytes = Uint8Array.from(atob(CHATIME_CHOCOLATE_JPG_BASE64), (c) => c.charCodeAt(0));
      return new Response(bytes, {
        status: 200,
        headers: {
          'Content-Type': 'image/jpeg',
          'Cache-Control': 'public, max-age=86400',
        },
      });
    }
    if (pathname === '/images/janji-jiwa-blooming.jpg' && request.method === 'GET') {
      const bytes = Uint8Array.from(atob(JANJI_JIWA_BLOOMING_JPG_BASE64), (c) => c.charCodeAt(0));
      return new Response(bytes, {
        status: 200,
        headers: {
          'Content-Type': 'image/jpeg',
          'Cache-Control': 'public, max-age=86400',
        },
      });
    }
    if (pathname === '/images/dominos-beli-1-gratis-1.jpg' && request.method === 'GET') {
      const bytes = Uint8Array.from(atob(DOMINOS_BELI_1_GRATIS_1_JPG_BASE64), (c) => c.charCodeAt(0));
      return new Response(bytes, {
        status: 200,
        headers: {
          'Content-Type': 'image/jpeg',
          'Cache-Control': 'public, max-age=86400',
        },
      });
    }
    if (pathname === '/images/burger-king-boss-whopper.jpg' && request.method === 'GET') {
      const bytes = Uint8Array.from(atob(BURGER_KING_BOSS_WHOPPER_JPG_BASE64), (c) => c.charCodeAt(0));
      return new Response(bytes, {
        status: 200,
        headers: {
          'Content-Type': 'image/jpeg',
          'Cache-Control': 'public, max-age=86400',
        },
      });
    }
    if (pathname === '/images/geprek-bensu-ayam-geprek.jpg' && request.method === 'GET') {
      const bytes = Uint8Array.from(atob(GEPREK_BENSU_AYAM_GEPREK_JPG_BASE64), (c) => c.charCodeAt(0));
      return new Response(bytes, {
        status: 200,
        headers: {
          'Content-Type': 'image/jpeg',
          'Cache-Control': 'public, max-age=86400',
        },
      });
    }
    if (pathname === '/images/solaria-nasi-ayam-katsu.jpg' && request.method === 'GET') {
      const bytes = Uint8Array.from(atob(SOLARIA_NASI_AYAM_KATSU_JPG_BASE64), (c) => c.charCodeAt(0));
      return new Response(bytes, {
        status: 200,
        headers: {
          'Content-Type': 'image/jpeg',
          'Cache-Control': 'public, max-age=86400',
        },
      });
    }
    if (pathname === '/images/yoshinoya-beef-yakiniku.jpg' && request.method === 'GET') {
      const bytes = Uint8Array.from(atob(YOSHINOYA_BEEF_YAKINIKU_JPG_BASE64), (c) => c.charCodeAt(0));
      return new Response(bytes, {
        status: 200,
        headers: {
          'Content-Type': 'image/jpeg',
          'Cache-Control': 'public, max-age=86400',
        },
      });
    }
    if (pathname === '/images/marugame-beef-mala-udon.jpg' && request.method === 'GET') {
      const bytes = Uint8Array.from(atob(MARUGAME_BEEF_MALA_UDON_JPG_BASE64), (c) => c.charCodeAt(0));
      return new Response(bytes, {
        status: 200,
        headers: {
          'Content-Type': 'image/jpeg',
          'Cache-Control': 'public, max-age=86400',
        },
      });
    }
    if (pathname === '/images/fore-cheesy-blast.jpg' && request.method === 'GET') {
      const bytes = Uint8Array.from(atob(FORE_CHEESY_BLAST_JPG_BASE64), (c) => c.charCodeAt(0));
      return new Response(bytes, {
        status: 200,
        headers: {
          'Content-Type': 'image/jpeg',
          'Cache-Control': 'public, max-age=86400',
        },
      });
    }
    if (pathname === '/images/es-teh-jasmine-milk-tea.jpg' && request.method === 'GET') {
      const bytes = Uint8Array.from(atob(ES_TEH_JASMINE_MILK_TEA_JPG_BASE64), (c) => c.charCodeAt(0));
      return new Response(bytes, {
        status: 200,
        headers: {
          'Content-Type': 'image/jpeg',
          'Cache-Control': 'public, max-age=86400',
        },
      });
    }
    if (pathname === '/images/dunkin-donat-glaze.jpg' && request.method === 'GET') {
      const bytes = Uint8Array.from(atob(DUNKIN_DONAT_GLAZE_JPG_BASE64), (c) => c.charCodeAt(0));
      return new Response(bytes, {
        status: 200,
        headers: {
          'Content-Type': 'image/jpeg',
          'Cache-Control': 'public, max-age=86400',
        },
      });
    }
    if (pathname === '/images/aw-beary-meals.jpg' && request.method === 'GET') {
      const bytes = Uint8Array.from(atob(AW_BEARY_MEALS_JPG_BASE64), (c) => c.charCodeAt(0));
      return new Response(bytes, {
        status: 200,
        headers: {
          'Content-Type': 'image/jpeg',
          'Cache-Control': 'public, max-age=86400',
        },
      });
    }

    // Sitemap + robots untuk Google: daftar semua artikel published dengan
    // URL SEO-nya (/{category}/{slug}). Disajikan Worker sebelum ASSETS.
    if (pathname === '/sitemap.xml' && request.method === 'GET') {
      await loadArticlesFromKV(env);
      const urls = publicArticles()
        .map((a) => {
          const lastmod = new Date(a.updatedAt).toISOString().slice(0, 10);
          return `  <url><loc>https://xajian.online${articleUrl(a)}</loc><lastmod>${lastmod}</lastmod></url>`;
        })
        .join('\n');
      const xml =
        `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
        `  <url><loc>https://xajian.online/</loc></url>\n${urls}\n</urlset>`;
      return new Response(xml, {
        status: 200,
        headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=3600' },
      });
    }

    if (pathname === '/robots.txt' && request.method === 'GET') {
      return new Response('User-agent: *\nAllow: /\nSitemap: https://xajian.online/sitemap.xml\n', {
        status: 200,
        headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=3600' },
      });
    }

    if (!pathname.startsWith('/api/')) {
      if (env.ASSETS) {
        return env.ASSETS.fetch(request);
      }
      return new Response('Assets binding tidak ditemukan.', { status: 404 });
    }

    const gaId = env.GA4_MEASUREMENT_ID || state.ga4MeasurementId;

    // Public endpoints
    if (pathname === '/api/state' && request.method === 'GET') {
      await loadPromosFromKV(env);
      return jsonResponse({
        promos: state.promos,
        notifications: state.notifications,
        ga4MeasurementId: gaId,
      });
    }

    if (pathname === '/api/notifications/stream' && request.method === 'GET') {
      const streamBody = `event: connected\ndata: ${JSON.stringify({ ok: true, timestamp: new Date().toISOString() })}\n\n`;
      return new Response(streamBody, {
        status: 200,
        headers: {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache',
        },
      });
    }

    // Artikel publik (hanya yang berstatus published)
    if (pathname === '/api/articles' && request.method === 'GET') {
      await loadArticlesFromKV(env);
      return jsonResponse({ articles: publicArticles() });
    }

    // Satu artikel published berdasarkan URL SEO-nya: /api/articles/{category}/{slug}
    if (pathname.startsWith('/api/articles/') && request.method === 'GET') {
      const parts = pathname.split('/').filter(Boolean);
      if (parts.length === 4) {
        await loadArticlesFromKV(env);
        const [, , category, slug] = parts;
        const article = publicArticles().find(
          (a) => (a.category || 'promo') === category && (a.slug || slugify(a.title)) === slug
        );
        if (!article) return jsonResponse({ error: 'Artikel tidak ditemukan.' }, 404);
        return jsonResponse({ article });
      }
    }

    // Hitungan klik anonim pada tautan artikel (tanpa cookie, tanpa redirect)
    if (pathname.startsWith('/api/articles/') && pathname.endsWith('/click') && request.method === 'POST') {
      await loadArticlesFromKV(env);
      const id = pathname.slice('/api/articles/'.length, -'/click'.length);
      const article = state.articles.find((a) => a.id === id);
      if (!article) return jsonResponse({ error: 'Artikel tidak ditemukan.' }, 404);
      article.clicks += 1;
      await persistArticlesToKV(env);
      // Klik artikel juga masuk hitungan "Klik website" per (tanggal, Sub-ID).
      await loadWebsiteClicksFromKV(env);
      countWebsiteClick(shopeeState, article.subId || '');
      await persistWebsiteClicksToKV(env);
      return jsonResponse({ ok: true, clicks: article.clicks });
    }

    // Rekomendasi & promo terbaru publik (hanya yang berstatus published).
    // Berbeda dari artikel: kartu ringkas + tombol "Cek Promo" langsung ke
    // tautan Shopee asli. Cabang terdekat ditangani aplikasi Shopee saat
    // tautan dibuka — bukan situs ini.
    if (pathname === '/api/recommendations' && request.method === 'GET') {
      await loadRecommendationsFromKV(env);
      return jsonResponse({ recommendations: publicRecommendations() });
    }

    // Hitungan klik anonim pada tombol "Cek Promo" rekomendasi.
    if (pathname.startsWith('/api/recommendations/') && pathname.endsWith('/click') && request.method === 'POST') {
      await loadRecommendationsFromKV(env);
      const id = pathname.slice('/api/recommendations/'.length, -'/click'.length);
      const rec = state.recommendations.find((r) => r.id === id);
      if (!rec) return jsonResponse({ error: 'Rekomendasi tidak ditemukan.' }, 404);
      rec.clicks += 1;
      await persistRecommendationsToKV(env);
      await loadWebsiteClicksFromKV(env);
      countWebsiteClick(shopeeState, rec.subId || '');
      await persistWebsiteClicksToKV(env);
      return jsonResponse({ ok: true, clicks: rec.clicks });
    }

    if (pathname === '/api/track-click' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as {
        menuId?: string;
        platform?: AdPlatform;
        subId?: string;
        campaignName?: string;
        city?: string;
      };
      const platform = body.platform || 'organic';
      // Hitungan klik anonim saja: tanpa cookie, tanpa redirect, tanpa simulasi konversi.
      await recordAnonymousClick(
        {
          menuId: body.menuId || '',
          platform,
          subId: body.subId,
          campaignName: body.campaignName,
          city: body.city,
        },
        env
      );
      return jsonResponse({ ok: true });
    }

    if (pathname.startsWith('/api/r/') && request.method === 'GET') {
      const slug = pathname.slice('/api/r/'.length);
      const utmSource = (url.searchParams.get('utm_source') as AdPlatform) || 'organic';
      const subId = url.searchParams.get('sub_id') || slug || 'direct';
      await loadOptimizedLinksFromKV(env);
      const link = state.optimizedLinks.find((l) => l.slug === slug);
      const promo = link
        ? state.promos.find((p) => p.merchant === link.merchant) ||
          state.recommendations.find((r) => r.merchant === link.merchant) ||
          state.promos[0]
        : state.promos[0];

      if (link) {
        link.clicks += 1;
        await persistOptimizedLinksToKV(env);
      }

      // Hitungan klik anonim saja — tanpa cookie, tanpa simulasi konversi.
      await recordAnonymousClick(
        {
          menuId: promo?.id || slug,
          platform: link ? link.platform : utmSource,
          subId,
          campaignName: link ? link.campaignTag : 'Shortlink Redirect',
        },
        env
      );

      const destination = link && isShopeeAffiliateUrl(link.destinationUrl) ? link.destinationUrl : null;
      const html = `<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Tautan XaJian — XaJian</title>
  <style>
    body { font-family: system-ui, sans-serif; background: #fff; color: #0f172a; display:flex; align-items:center; justify-content:center; min-height:100vh; margin:0; padding:24px; }
    .card { max-width:440px; width:100%; border:1px solid #e2e8f0; border-radius:16px; padding:28px; }
    .brand { color:#EE4D2D; font-weight:800; font-size:20px; margin-bottom:8px; }
    .meta { font-size:13px; color:#64748b; line-height:1.6; }
    .code { font-family:monospace; background:#f8fafc; border:1px solid #e2e8f0; padding:10px 12px; border-radius:8px; margin:16px 0; font-size:12px; word-break:break-all; }
    .btn { display:inline-block; background:#EE4D2D; color:#fff; text-decoration:none; padding:10px 18px; border-radius:8px; font-weight:600; font-size:14px; }
    .btn-ghost { display:inline-block; color:#0f172a; text-decoration:none; padding:10px 18px; border-radius:8px; font-weight:600; font-size:14px; border:1px solid #e2e8f0; margin-left:8px; }
  </style>
</head>
<body>
  <div class="card">
    <div class="brand">XaJian</div>
    ${
      destination
        ? `<p class="meta">Kamu akan membuka tautan ke Shopee untuk <strong>${escapeHtml(promo.merchant)}</strong>. Tautan ini hanya terbuka saat kamu mengklik tombol di bawah — tidak ada pengalihan otomatis. Harga, promo, dan ketersediaan dapat berubah, silakan cek di aplikasi Shopee.</p>
    <div class="code">Merchant: ${escapeHtml(promo.merchant)}<br/>SubID: ${escapeHtml(subId)}</div>
    <a class="btn" href="${escapeHtml(destination)}" target="_blank" rel="sponsored noopener noreferrer">Lanjutkan ke Shopee</a>
    <a class="btn-ghost" href="/">Kembali ke XaJian</a>`
        : `<p class="meta">Tautan untuk <strong>${escapeHtml(promo.merchant)}</strong> belum tersedia. Admin belum menambahkan tautan Shopee asli untuk link ini.</p>
    <a class="btn" href="/">Kembali ke XaJian</a>`
    }
  </div>
</body>
</html>`;

      return new Response(html, {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    }

    if (pathname === '/api/notifications/mark-read' && request.method === 'POST') {
      const isAdmin = Boolean(await verifyAdminToken(request.headers.get('authorization'), env));
      state.notifications = state.notifications.map((n) => ({ ...n, read: true }));
      return jsonResponse({
        ok: true,
        notifications: isAdmin ? state.notifications : [],
      });
    }

    if (pathname === '/api/ai/curate-daily-menu' && request.method === 'POST') {
      try {
        const body = (await request.json().catch(() => ({}))) as { city?: string; focus?: string };
        const publishedRecs = state.recommendations.filter((r) => r.status === 'published');
        const prompt = `Kamu adalah kurator kuliner Indonesia.
Daftar menu rekomendasi: ${JSON.stringify(publishedRecs.map((p) => ({ id: p.id, merchant: p.merchant, menuName: p.menuName, mealSlot: p.mealSlot, category: p.category })))}.
Tema: ${body.focus || 'Hemat & Viral'}.
Aturan: jangan menulis harga, diskon, kode voucher, jumlah terjual, atau klaim promo apa pun — harga & promo hanya bisa dicek di aplikasi Shopee. Jangan menyebut merek ShopeeFood dan jangan memakai kata Affiliate.
Kembalikan JSON persis: {"headline":"...","curatorNote":"...","slots":[{"mealSlot":"Sarapan","menuId":"...","pitchCopy":"...","bestPostingHourWib":"07.30 WIB"}]}`;
        const { text } = await callGeminiRest(env, prompt, false);
        const jsonMatch = text.match(/\{[\s\S]*\}/);
        const curation = jsonMatch ? JSON.parse(jsonMatch[0]) : null;
        if (!curation) throw new Error('Format JSON kurasi tidak valid.');
        return jsonResponse({ ok: true, curation });
      } catch (err) {
        return jsonResponse({ error: err instanceof Error ? err.message : 'Gagal menyegarkan kurasi.' }, 500);
      }
    }

    // Auth endpoints
    if (pathname === '/api/admin/auth-status' && request.method === 'GET') {
      const verified = await verifyAdminToken(request.headers.get('authorization'), env);
      return jsonResponse({
        needsInitialSetup: !isEnvPasscodeConfigured(env) && !claimedAdminHash,
        envConfigured: isEnvPasscodeConfigured(env),
        authenticated: Boolean(verified),
        adminEmail: verified ? verified.sub : null,
      });
    }

    if (pathname === '/api/admin/setup' && request.method === 'POST') {
      if (isEnvPasscodeConfigured(env) || claimedAdminHash !== null) {
        return jsonResponse({ error: 'Kata sandi admin sudah dikonfigurasi. Silakan masuk melalui form login.' }, 403);
      }
      const body = (await request.json().catch(() => ({}))) as { email?: string; password?: string };
      if (typeof body.password !== 'string' || body.password.length < 6 || body.password.length > 128) {
        return jsonResponse({ error: 'Kata sandi minimal 6 karakter dan maksimal 128 karakter.' }, 400);
      }
      const cleanEmail =
        typeof body.email === 'string' && body.email.trim() ? body.email.trim().slice(0, 100) : 'admin@xajian.online';
      const saltHex = toHex(crypto.getRandomValues(new Uint8Array(16)));
      const derived = await derivePbkdf2(body.password, saltHex);
      claimedAdminHash = `${saltHex}:${toHex(derived)}`;
      claimedAdminEmail = cleanEmail;

      const token = await createAdminToken(claimedAdminEmail, env);
      return jsonResponse({ ok: true, token, adminEmail: claimedAdminEmail });
    }

    if (pathname === '/api/admin/login' && request.method === 'POST') {
      const ipKey = request.headers.get('cf-connecting-ip') || 'default';
      const now = Date.now();
      const record = loginRateMap.get(ipKey);
      if (record && record.resetAt > now && record.count >= 10) {
        return jsonResponse({ error: 'Terlalu banyak percobaan masuk. Coba lagi dalam beberapa menit.' }, 429);
      }
      if (!isEnvPasscodeConfigured(env) && !claimedAdminHash) {
        return jsonResponse({ error: 'Kata sandi admin belum diatur. Silakan buat kata sandi terlebih dahulu.' }, 409);
      }
      const body = (await request.json().catch(() => ({}))) as { email?: string; password?: string };
      if (typeof body.password !== 'string' || !(await verifyAdminPassword(body.password, env))) {
        const nextCount = record && record.resetAt > now ? record.count + 1 : 1;
        loginRateMap.set(ipKey, { count: nextCount, resetAt: now + 5 * 60 * 1000 });
        return jsonResponse({ error: 'Kata sandi admin salah.' }, 401);
      }
      loginRateMap.delete(ipKey);
      const subject =
        typeof body.email === 'string' && body.email.trim() ? body.email.trim().slice(0, 100) : claimedAdminEmail;
      const token = await createAdminToken(subject, env);
      return jsonResponse({ ok: true, token, adminEmail: subject });
    }

    if (pathname === '/api/admin/logout' && request.method === 'POST') {
      const verified = await verifyAdminToken(request.headers.get('authorization'), env);
      if (verified) {
        revokedTokenIds.add(verified.jti);
      }
      return jsonResponse({ ok: true });
    }

    // Protected Admin Endpoints
    const adminUser = await verifyAdminToken(request.headers.get('authorization'), env);
    if (!adminUser) {
      return jsonResponse({ error: 'Akses ditolak. Silakan masuk sebagai admin terlebih dahulu.' }, 401);
    }

    if (pathname === '/api/admin/state' && request.method === 'GET') {
      await loadArticlesFromKV(env);
      await loadRecommendationsFromKV(env);
      await loadPromosFromKV(env);
      await loadClicksFromKV(env);
      await loadOptimizedLinksFromKV(env);
      await loadWebsiteClicksFromKV(env);
      return jsonResponse({
        state: { ...state, ga4MeasurementId: gaId },
      });
    }

    // Diagnostik persistensi (admin only): apakah binding XAJIAN_KV aktif
    // di Worker ini, dan berapa artikel yang terbaca dari KV. Tidak
    // menampilkan isi artikel maupun rahasia apa pun. Dipakai untuk
    // memastikan artikel benar-benar tersimpan, bukan hanya di memori.
    if (pathname === '/api/admin/kv-status' && request.method === 'GET') {
      await loadArticlesFromKV(env);
      await loadRecommendationsFromKV(env);
      await loadPromosFromKV(env);
      await loadClicksFromKV(env);
      await loadOptimizedLinksFromKV(env);
      await loadWebsiteClicksFromKV(env);
      return jsonResponse({
        kvConfigured: Boolean(env.XAJIAN_KV),
        articlesInKV: state.articles.length,
        publishedInKV: publicArticles().length,
        recommendationsInKV: state.recommendations.length,
        publishedRecommendationsInKV: publicRecommendations().length,
        promosInKV: state.promos.length,
        clicksInKV: state.clicks.length,
        optimizedLinksInKV: state.optimizedLinks.length,
        websiteClickKeysInKV: Object.keys(shopeeState.websiteClicks).length,
      });
    }

    // --- Artikel admin: buat/update, publish, unpublish, hapus ---
    // Setiap perubahan dimuat dari KV dulu lalu ditulis kembali ke KV, supaya
    // admin dan publik selalu melihat daftar artikel yang sama di semua POP.
    if (pathname === '/api/admin/articles' && request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const { article, errors } = validateArticleInput(body);
      if (!article || errors.length > 0) {
        return jsonResponse({ error: 'Artikel tidak lolos validasi.', errors }, 400);
      }
      await loadArticlesFromKV(env);
      const saved = saveArticle(article);
      const kvPersisted = await persistArticlesToKV(env);
      return jsonResponse({ ok: true, article: saved, articles: state.articles, kvPersisted });
    }

    if (pathname.startsWith('/api/admin/articles/') && pathname.endsWith('/publish') && request.method === 'POST') {
      const id = pathname.slice('/api/admin/articles/'.length, -'/publish'.length);
      await loadArticlesFromKV(env);
      const existing = state.articles.find((a) => a.id === id);
      if (!existing) return jsonResponse({ error: 'Artikel tidak ditemukan.' }, 404);
      const body = (await request.json().catch(() => ({}))) as { complianceConfirmed?: boolean };
      const { errors } = validateArticleInput({ ...existing, status: 'published', complianceConfirmed: body.complianceConfirmed === true });
      if (errors.length > 0) {
        return jsonResponse({ error: 'Artikel tidak lolos validasi.', errors }, 400);
      }
      existing.status = 'published';
      existing.updatedAt = new Date().toISOString();
      const kvPersisted = await persistArticlesToKV(env);
      return jsonResponse({ ok: true, article: existing, articles: state.articles, kvPersisted });
    }

    if (pathname.startsWith('/api/admin/articles/') && pathname.endsWith('/unpublish') && request.method === 'POST') {
      const id = pathname.slice('/api/admin/articles/'.length, -'/unpublish'.length);
      await loadArticlesFromKV(env);
      const existing = state.articles.find((a) => a.id === id);
      if (!existing) return jsonResponse({ error: 'Artikel tidak ditemukan.' }, 404);
      existing.status = 'draft';
      existing.updatedAt = new Date().toISOString();
      const kvPersisted = await persistArticlesToKV(env);
      return jsonResponse({ ok: true, article: existing, articles: state.articles, kvPersisted });
    }

    if (pathname.startsWith('/api/admin/articles/') && request.method === 'DELETE') {
      const id = pathname.slice('/api/admin/articles/'.length);
      await loadArticlesFromKV(env);
      const idx = state.articles.findIndex((a) => a.id === id);
      if (idx === -1) return jsonResponse({ error: 'Artikel tidak ditemukan.' }, 404);
      state.articles.splice(idx, 1);
      const kvPersisted = await persistArticlesToKV(env);
      return jsonResponse({ ok: true, articles: state.articles, kvPersisted });
    }

    // --- Rekomendasi admin: buat/update, publish, unpublish, hapus ---
    // Pola yang sama dengan artikel: muat dari KV dulu, tulis kembali ke KV.
    if (pathname === '/api/admin/recommendations' && request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const { recommendation, errors } = validateRecommendationInput(body);
      if (!recommendation || errors.length > 0) {
        return jsonResponse({ error: 'Rekomendasi tidak lolos validasi.', errors }, 400);
      }
      await loadRecommendationsFromKV(env);
      const saved = saveRecommendation(recommendation);
      const kvPersisted = await persistRecommendationsToKV(env);
      return jsonResponse({ ok: true, recommendation: saved, recommendations: state.recommendations, kvPersisted });
    }

    if (pathname.startsWith('/api/admin/recommendations/') && pathname.endsWith('/publish') && request.method === 'POST') {
      const id = pathname.slice('/api/admin/recommendations/'.length, -'/publish'.length);
      await loadRecommendationsFromKV(env);
      const existing = state.recommendations.find((r) => r.id === id);
      if (!existing) return jsonResponse({ error: 'Rekomendasi tidak ditemukan.' }, 404);
      const body = (await request.json().catch(() => ({}))) as { complianceConfirmed?: boolean };
      const { errors } = validateRecommendationInput({ ...existing, status: 'published', complianceConfirmed: body.complianceConfirmed === true });
      if (errors.length > 0) {
        return jsonResponse({ error: 'Rekomendasi tidak lolos validasi.', errors }, 400);
      }
      existing.status = 'published';
      existing.updatedAt = new Date().toISOString();
      const kvPersisted = await persistRecommendationsToKV(env);
      return jsonResponse({ ok: true, recommendation: existing, recommendations: state.recommendations, kvPersisted });
    }

    if (pathname.startsWith('/api/admin/recommendations/') && pathname.endsWith('/unpublish') && request.method === 'POST') {
      const id = pathname.slice('/api/admin/recommendations/'.length, -'/unpublish'.length);
      await loadRecommendationsFromKV(env);
      const existing = state.recommendations.find((r) => r.id === id);
      if (!existing) return jsonResponse({ error: 'Rekomendasi tidak ditemukan.' }, 404);
      existing.status = 'draft';
      existing.updatedAt = new Date().toISOString();
      const kvPersisted = await persistRecommendationsToKV(env);
      return jsonResponse({ ok: true, recommendation: existing, recommendations: state.recommendations, kvPersisted });
    }

    if (pathname.startsWith('/api/admin/recommendations/') && request.method === 'DELETE') {
      const id = pathname.slice('/api/admin/recommendations/'.length);
      await loadRecommendationsFromKV(env);
      const idx = state.recommendations.findIndex((r) => r.id === id);
      if (idx === -1) return jsonResponse({ error: 'Rekomendasi tidak ditemukan.' }, 404);
      state.recommendations.splice(idx, 1);
      const kvPersisted = await persistRecommendationsToKV(env);
      return jsonResponse({ ok: true, recommendations: state.recommendations, kvPersisted });
    }

    // --- Tautan asli untuk kartu promo showcase ---
    // Semua tampilan postingan XaJian memakai tautan Shopee asli. Katalog
    // promo showcase awalnya tanpa tautan (data contoh); endpoint ini
    // menempelkan tautan asli ke satu item katalog, tersimpan di KV.
    if (pathname.startsWith('/api/admin/promos/') && pathname.endsWith('/link') && request.method === 'POST') {
      const id = pathname.slice('/api/admin/promos/'.length, -'/link'.length);
      await loadPromosFromKV(env);
      const promo = state.promos.find((p) => p.id === id);
      if (!promo) return jsonResponse({ error: 'Promo tidak ditemukan.' }, 404);
      const body = (await request.json().catch(() => ({}))) as { affiliateUrl?: string; subId?: string };
      const affiliateUrl = typeof body.affiliateUrl === 'string' ? body.affiliateUrl.trim() : '';
      const urlCheck = validateAffiliateUrl(affiliateUrl);
      if (!urlCheck.ok) {
        return jsonResponse({ error: 'Tautan tidak lolos validasi.', errors: [urlCheck.error || 'Tautan Shopee tidak valid.'] }, 400);
      }
      promo.affiliateUrl = affiliateUrl;
      promo.subIdDefault = cleanSubId(typeof body.subId === 'string' ? body.subId : promo.subIdDefault);
      const kvPersisted = await persistPromosToKV(env);
      return jsonResponse({ ok: true, promo, promos: state.promos, kvPersisted });
    }

    // --- Laporan Shopee (admin only; data penghasilan TIDAK tampil di publik) ---
    // Kredensial disimpan in-memory (lihat shopeeReport.ts) — hilang saat
    // Worker restart/redeploy. Secret tidak pernah dikembalikan endpoint mana pun.
    if (pathname === '/api/admin/shopee/credentials' && request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const result = saveShopeeCredentials(shopeeState, body);
      return jsonResponse(result.data, result.status);
    }

    if (pathname === '/api/admin/shopee/status' && request.method === 'GET') {
      const result = getShopeeStatus(shopeeState);
      return jsonResponse(result.data, result.status);
    }

    if (pathname === '/api/admin/shopee/test' && request.method === 'POST') {
      const result = await testShopeeConnection(shopeeState);
      return jsonResponse(result.data, result.status);
    }

    if (pathname === '/api/admin/shopee/report' && request.method === 'GET') {
      await loadWebsiteClicksFromKV(env);
      const result = await getShopeeReport(
        shopeeState,
        url.searchParams.get('start') || '',
        url.searchParams.get('end') || ''
      );
      return jsonResponse(result.data, result.status);
    }

    if (pathname === '/api/admin/shopee/import-csv' && request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const result = importShopeeCsvData(shopeeState, body);
      return jsonResponse(result.data, result.status);
    }

    if (pathname === '/api/admin/shopee/imports' && request.method === 'GET') {
      const result = listShopeeImports(shopeeState);
      return jsonResponse(result.data, result.status);
    }

    if (pathname.startsWith('/api/admin/shopee/imports/') && request.method === 'DELETE') {
      const id = pathname.slice('/api/admin/shopee/imports/'.length);
      const result = deleteShopeeImport(shopeeState, decodeURIComponent(id));
      return jsonResponse(result.data, result.status);
    }

    if (pathname === '/api/notifications/simulate' && request.method === 'POST') {
      // Hanya mencatat klik anonim untuk pengujian dasbor. Tidak ada simulasi
      // voucher, transaksi, atau komisi — semua itu data karangan.
      const body = (await request.json().catch(() => ({}))) as { platform?: AdPlatform };
      const pool = state.recommendations.filter((r) => r.status === 'published');
      const randomPromo = pool[Math.floor(Math.random() * pool.length)];
      if (!randomPromo) {
        return jsonResponse({ error: 'Tidak ada rekomendasi untuk disimulasikan.' }, 400);
      }
      const { clickEvent } = await recordAnonymousClick(
        {
          menuId: randomPromo.id,
          platform: body.platform || 'tiktok_ads',
        },
        env
      );
      return jsonResponse({ ok: true, clickEvent, notifications: state.notifications });
    }

    if (pathname === '/api/links/optimize' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as {
        menuId?: string;
        platform?: Exclude<AdPlatform, 'organic'>;
        campaignTag?: string;
        subId?: string;
        destinationUrl?: string;
      };
      if (!isShopeeAffiliateUrl(body.destinationUrl || '')) {
        return jsonResponse(
          { error: 'Tautan tujuan harus tautan Shopee asli dari aplikasi Shopee (shopee.co.id / shope.ee).' },
          400
        );
      }
      const platform = body.platform || 'tiktok_ads';
      const promo =
        state.promos.find((p) => p.id === body.menuId) ||
        state.recommendations.find((r) => r.id === body.menuId);
      if (!promo) {
        return jsonResponse({ error: 'Tidak ada menu untuk dioptimasi.' }, 400);
      }
      await loadOptimizedLinksFromKV(env);
      const cleanTag = (body.campaignTag || 'promo_harian').toLowerCase().replace(/[^a-z0-9_]+/g, '_');
      const cleanSub = (body.subId || `${platform.split('_')[0]}_${promo.id.slice(3, 9)}`).toLowerCase().replace(/[^a-z0-9_]+/g, '_');
      const slug = `${platform.split('_')[0]}-${promo.id.slice(3, 9)}-${Date.now().toString().slice(-4)}`;
      const newLink: OptimizedLink = {
        id: `lnk-${Date.now()}`,
        slug,
        shortUrl: `/api/r/${slug}?utm_source=${platform}&utm_medium=paid_social&utm_campaign=${encodeURIComponent(cleanTag)}&sub_id=${encodeURIComponent(cleanSub)}`,
        destinationUrl: (body.destinationUrl as string).trim(),
        merchant: promo.merchant,
        platform,
        campaignTag: cleanTag,
        subId: cleanSub,
        predictedLiftPct: platform === 'google_ads' ? 29 : platform === 'tiktok_ads' ? 26 : 21,
        clicks: 0,
        conversions: 0,
        createdAt: new Date().toISOString(),
      };
      state.optimizedLinks.unshift(newLink);
      const kvPersisted = await persistOptimizedLinksToKV(env);
      return jsonResponse({ ok: true, link: newLink, optimizedLinks: state.optimizedLinks, kvPersisted });
    }

    if (pathname === '/api/campaigns/toggle-bidding' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as { campaignId?: string };
      const camp = state.campaigns.find((c) => c.id === body.campaignId);
      if (!camp) return jsonResponse({ error: 'Kampanye tidak ditemukan.' }, 404);
      camp.aiAutoBid = !camp.aiAutoBid;
      camp.lastAiAction = camp.aiAutoBid
        ? 'Otomatisasi AI Bidding diaktifkan untuk jam sibuk makan siang & malam'
        : 'Dialihkan ke kontrol bid manual oleh pengiklan';
      return jsonResponse({ ok: true, campaign: camp, campaigns: state.campaigns });
    }

    if (pathname === '/api/campaigns/apply-bid' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as {
        campaignId?: string;
        recommendedBidCpc?: number;
        recommendedDailyBudget?: number;
        rationale?: string;
      };
      const camp = state.campaigns.find((c) => c.id === body.campaignId);
      if (!camp) return jsonResponse({ error: 'Kampanye tidak ditemukan.' }, 404);
      if (typeof body.recommendedBidCpc === 'number') camp.currentBidCpc = body.recommendedBidCpc;
      if (typeof body.recommendedDailyBudget === 'number') camp.dailyBudget = body.recommendedDailyBudget;
      if (body.rationale) camp.lastAiAction = body.rationale;
      return jsonResponse({ ok: true, campaign: camp, campaigns: state.campaigns });
    }

    if (pathname === '/api/crm/sync' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as { action?: 'sync_all' | 'retarget'; leadId?: string };
      const now = new Date().toISOString();
      if (body.action === 'retarget' && body.leadId) {
        const lead = state.crmLeads.find((l) => l.id === body.leadId);
        if (lead) {
          lead.crmStatus = 'Tersinkronisasi';
          lead.syncedAt = now;
        }
        return jsonResponse({ ok: true, crmLeads: state.crmLeads });
      }
      state.crmLeads = state.crmLeads.map((lead) => ({ ...lead, crmStatus: 'Tersinkronisasi', syncedAt: now }));
      return jsonResponse({ ok: true, crmLeads: state.crmLeads });
    }

    if (pathname === '/api/analytics/ga4-config' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as { measurementId?: string };
      const cleaned = (body.measurementId || '').trim().toUpperCase();
      if (!/^G-[A-Z0-9]{4,16}$/.test(cleaned)) {
        return jsonResponse({ error: 'Format Measurement ID GA4 tidak valid (contoh: G-XXXXXXXXXX).' }, 400);
      }
      state.ga4MeasurementId = cleaned;
      return jsonResponse({ ok: true, ga4MeasurementId: cleaned });
    }

    if (pathname === '/api/cloudflare/template' && request.method === 'GET') {
      const wranglerToml = `name = "xajian-bridge-page"
main = "src/worker.ts"
compatibility_date = "2025-12-01"

[assets]
directory = "./dist"
binding = "ASSETS"
not_found_handling = "single-page-application"
run_worker_first = ["/api/*"]`;

      const workerScript = `// src/worker.ts aktif menangani /api/* di edge Cloudflare.
// Tautan hanya dibuka saat pengunjung mengklik secara sukarela; situs ini
// tidak menanam cookie atribusi dan tidak mengarahkan otomatis.
export { default } from './src/worker';`;

      return jsonResponse({ wranglerToml, workerScript });
    }

    if (pathname === '/api/ai/optimize-bidding' && request.method === 'POST') {
      try {
        const prompt = `Analisis kampanye kuliner Indonesia berikut dan kembalikan HANYA JSON array [{"campaignId":"...","campaignName":"...","platform":"...","action":"Naikkan Bid","recommendedBidCpc":240,"recommendedDailyBudget":900000,"expectedConversionLiftPct":15,"rationale":"..."}]: ${JSON.stringify(state.campaigns)}`;
        const { text } = await callGeminiRest(env, prompt, false);
        const match = text.match(/\[[\s\S]*\]/);
        const recommendations = (match ? JSON.parse(match[0]) : []) as AiBidRecommendation[];
        return jsonResponse({ ok: true, recommendations });
      } catch (err) {
        return jsonResponse({ error: err instanceof Error ? err.message : 'Gagal menghitung bidding AI.' }, 500);
      }
    }

    if (pathname === '/api/ai/generate-content' && request.method === 'POST') {
      try {
        const body = (await request.json().catch(() => ({}))) as {
          topic?: string;
          targetPlatform?: string;
          city?: string;
          promoMenuId?: string;
        };
        const selectedPromo =
          state.promos.find((p) => p.id === body.promoMenuId) ||
          state.recommendations.find((r) => r.id === body.promoMenuId);
        const merchantName = selectedPromo?.merchant || 'Indonesia';
        const prompt = `Cari tren kuliner Indonesia terkini lalu kembalikan HANYA JSON valid berisi trendSummary, detectedKeywords, article {title,metaDescription,intro,sections:[{heading,body}],ctaText}, ugcVideo {title,durationSec,hook3Sec,voiceoverScript,textOverlays,shots:[{timeRange,visual,audio}],captionAndHashtags} untuk topik "${body.topic || 'Promo Kuliner'}", platform "${body.targetPlatform || 'TikTok Ads'}", kota "${body.city || 'Indonesia'}", merchant "${merchantName}". Aturan: jangan menulis harga, diskon, kode voucher, jumlah terjual, atau klaim promo apa pun; jangan menyebut merek ShopeeFood; jangan memakai kata Affiliate. Tulis ajakan yang jujur, mis. "cek promo hari ini di Shopee".`;
        const { text, candidate } = await callGeminiRest(env, prompt, true);
        const match = text.match(/\{[\s\S]*\}/);
        if (!match) throw new Error('Model tidak mengembalikan JSON valid.');
        const parsed = JSON.parse(match[0]) as Omit<GeneratedTrendContent, 'groundingSources'>;
        const chunks = candidate?.groundingMetadata?.groundingChunks ?? [];
        const groundingSources = chunks
          .map((c) => c.web)
          .filter((w): w is { uri: string; title: string } => Boolean(w?.uri && w?.title))
          .slice(0, 5);
        return jsonResponse({ ok: true, content: { ...parsed, groundingSources } });
      } catch (err) {
        return jsonResponse({ error: err instanceof Error ? err.message : 'Gagal membuat konten tren.' }, 500);
      }
    }

    return jsonResponse({ error: 'Endpoint API tidak ditemukan.' }, 404);
  },
};
