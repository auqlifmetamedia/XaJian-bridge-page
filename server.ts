import 'dotenv/config';
import crypto from 'crypto';
import express, { NextFunction, Request, Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from '@google/genai';

import { AW_BEARY_MEALS_JPG_BASE64, BURGER_KING_BOSS_WHOPPER_JPG_BASE64, CHATIME_CHOCOLATE_JPG_BASE64, DOMINOS_BELI_1_GRATIS_1_JPG_BASE64, DUNKIN_DONAT_GLAZE_JPG_BASE64, ES_TEH_JASMINE_MILK_TEA_JPG_BASE64, FORE_CHEESY_BLAST_JPG_BASE64, GEPREK_BENSU_AYAM_GEPREK_JPG_BASE64, HOKBEN_IRODORI_BENTO_JPG_BASE64, JANJI_JIWA_BLOOMING_JPG_BASE64, KFC_DOOM_MENU_JPG_BASE64, KOPI_KENANGAN_CHEESECAKE_JPG_BASE64, MARUGAME_BEEF_MALA_UDON_JPG_BASE64, MCDONALDS_PANAS_JPG_BASE64, MIE_GACOAN_HERO_JPG_BASE64, MIE_GACOAN_JPG_BASE64, MIXUE_SUNDAE_JPG_BASE64, PIZZA_HUT_RAMEAN_JPG_BASE64, RICHEESE_SPICY_HONEY_BUTTER_JPG_BASE64, SEINDONESIA_B1G1_JPG_BASE64, SOLARIA_NASI_AYAM_KATSU_JPG_BASE64, YOSHINOYA_BEEF_YAKINIKU_JPG_BASE64 } from './src/data/articleImages.ts';
import { articleUrl, slugify } from './src/utils/slug.ts';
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
  PeriodReportPoint,
  PromoMenu,
  PublishedArticle,
  RealtimeNotification,
  Recommendation,
  RecommendationCategory,
  RecommendationInput,
  ReportPeriod,
} from './src/types.ts';
import {
  FORBIDDEN_TEXT_PATTERNS,
  findUrlsInText,
  isShopeeAffiliateUrl,
  validateAffiliateUrl,
  validateArticleContent,
  cleanSubId,
} from './src/utils/affiliateLink.ts';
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
} from './src/utils/shopeeReport.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;

let claimedAdminHash: string | null = null;
let claimedAdminEmail = 'admin@xajian.online';
const activeTokenIds = new Set<string>();
const loginRateMap = new Map<string, { count: number; resetAt: number }>();

function isEnvPasscodeConfigured(): boolean {
  const raw = process.env.ADMIN_PASSCODE;
  return Boolean(raw && raw.trim().length > 0 && raw !== 'MY_ADMIN_PASSCODE');
}

function sha256Buffer(value: string): Buffer {
  return crypto.createHash('sha256').update(value, 'utf8').digest();
}

function verifyAdminPassword(candidate: string): boolean {
  if (!candidate) return false;
  if (isEnvPasscodeConfigured()) {
    const expected = process.env.ADMIN_PASSCODE as string;
    return crypto.timingSafeEqual(sha256Buffer(candidate), sha256Buffer(expected));
  }
  if (!claimedAdminHash) return false;
  const parts = claimedAdminHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, storedHex] = parts;
  const derived = crypto.scryptSync(candidate, salt, 64);
  const stored = Buffer.from(storedHex, 'hex');
  if (derived.length !== stored.length) return false;
  return crypto.timingSafeEqual(derived, stored);
}

function signTokenPayload(payloadB64: string): string {
  return crypto.createHmac('sha256', SESSION_SECRET).update(payloadB64).digest('base64url');
}

function createAdminToken(subject: string): string {
  const jti = crypto.randomBytes(16).toString('hex');
  const payload = {
    sub: subject,
    role: 'admin',
    jti,
    exp: Date.now() + TOKEN_TTL_MS,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = signTokenPayload(payloadB64);
  activeTokenIds.add(jti);
  return `${payloadB64}.${sig}`;
}

function verifyAdminToken(authHeader?: string): { sub: string; jti: string } | null {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) return null;
  const payloadB64 = token.slice(0, dotIdx);
  const sigB64 = token.slice(dotIdx + 1);
  const expectedSig = signTokenPayload(payloadB64);
  const sigBuf = Buffer.from(sigB64, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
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
      !activeTokenIds.has(parsed.jti)
    ) {
      return null;
    }
    return { sub: parsed.sub, jti: parsed.jti };
  } catch {
    return null;
  }
}

function requireAdmin(req: Request, res: Response, next: NextFunction) {
  const verified = verifyAdminToken(req.headers.authorization);
  if (!verified) {
    return res.status(401).json({ error: 'Akses ditolak. Silakan masuk sebagai admin terlebih dahulu.' });
  }
  next();
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY belum dikonfigurasi di server. Tambahkan kunci API di panel Settings > Secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function parseCookies(cookieHeader?: string): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx > -1) {
      const key = part.slice(0, idx).trim();
      const val = part.slice(idx + 1).trim();
      try {
        result[key] = decodeURIComponent(val);
      } catch {
        result[key] = val;
      }
    }
  }
  return result;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Rekomendasi menu publik — data jujur dari katalog bersama (tanpa harga,
// diskon, voucher, rating, atau tautan karangan). Lihat src/data/catalog.ts.
const initialPromos: PromoMenu[] = [];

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
  {
    id: 'crm-104',
    name: 'Dimas Aditya',
    phoneMasked: '+62 821-****-9044',
    city: 'Yogyakarta',
    sourcePlatform: 'tiktok_ads',
    segment: 'Pelanggan Harian',
    cookieActive: true,
    cookieDaysLeft: 4,
    ordersCount: 7,
    totalSpent: 392000,
    favoriteCategory: 'Hemat Tanggal Tua',
    syncedAt: new Date(Date.now() - 3 * 3600 * 1000).toISOString(),
    crmStatus: 'Tersinkronisasi',
  },
  {
    id: 'crm-105',
    name: 'Putri Maharani',
    phoneMasked: '+62 818-****-3305',
    city: 'Medan',
    sourcePlatform: 'facebook_ads',
    segment: 'High-Value Foodie',
    cookieActive: false,
    cookieDaysLeft: 0,
    ordersCount: 11,
    totalSpent: 845000,
    favoriteCategory: 'Kopi & Minuman',
    syncedAt: new Date(Date.now() - 5 * 3600 * 1000).toISOString(),
    crmStatus: 'Perlu Retargeting',
  },
];

const initialNotifications: RealtimeNotification[] = [];
// Tidak ada notifikasi karangan (voucher/transaksi simulasi sudah dihapus).


const initialReports: Record<ReportPeriod, PeriodReportPoint[]> = {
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
};

// Mutable runtime store
const state: AppStatePayload = {
  promos: initialPromos,
  articles: [],
  recommendations: [],
  clicks: initialClicks,
  campaigns: initialCampaigns,
  optimizedLinks: initialOptimizedLinks,
  crmLeads: initialCrmLeads,
  notifications: initialNotifications,
  reports: initialReports,
  ga4MeasurementId: process.env.GA4_MEASUREMENT_ID || 'G-XAJIANID26',
};

// State laporan Shopee — TERPISAH dari `state` di atas supaya kredensial API
// tidak pernah ikut terkirim lewat /api/admin/state. In-memory: kredensial,
// impor CSV, dan hitungan klik website hilang saat server restart.
const shopeeState = createShopeeAdminState();

// SSE clients set
const sseClients = new Set<Response>();

function broadcastSse(event: string, data: unknown) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const client of sseClients) {
    try {
      client.write(payload);
    } catch {
      sseClients.delete(client);
    }
  }
}

/**
 * Pencatatan klik ANONIM saja (S&K Pasal 6.4). Tidak menanam cookie atribusi,
 * tidak mensimulasikan konversi/komisi, dan tidak mengarang nilai order.
 * Atribusi ditangani oleh Shopee saat pengunjung mengklik tautan asli.
 */
function recordAnonymousClick(params: {
  menuId: string;
  platform: AdPlatform;
  subId?: string;
  campaignName?: string;
  city?: string;
}) {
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
        ? 'Etalase Organik Xajian'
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

  const latestDayBucket = state.reports.harian[state.reports.harian.length - 1];
  if (latestDayBucket) {
    latestDayBucket.clicks += 1;
  }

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
    // Gambar sampul opsional, hanya path relatif situs. undefined = jangan
    // ubah gambar yang sudah ada saat edit.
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
      if (input.imageUrl !== undefined) existing.imageUrl = input.imageUrl;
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

/** Validasi + normalisasi input rekomendasi (cermin src/worker.ts). */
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

function publicRecommendations(): Recommendation[] {
  return [...state.recommendations]
    .filter((r) => r.status === 'published')
    .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  // Gambar sampul artikel (cermin rute Worker di src/worker.ts).
  app.get('/images/seindonesia-b1g1.jpg', (_req: Request, res: Response) => {
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(Buffer.from(SEINDONESIA_B1G1_JPG_BASE64, 'base64'));
  });
  app.get('/images/mie-gacoan.jpg', (_req: Request, res: Response) => {
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(Buffer.from(MIE_GACOAN_JPG_BASE64, 'base64'));
  });
  app.get('/images/mie-gacoan-hero.jpg', (_req: Request, res: Response) => {
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(Buffer.from(MIE_GACOAN_HERO_JPG_BASE64, 'base64'));
  });
  app.get('/images/kfc-doom-menu.jpg', (_req: Request, res: Response) => {
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(Buffer.from(KFC_DOOM_MENU_JPG_BASE64, 'base64'));
  });
  app.get('/images/mcdonalds-panas.jpg', (_req: Request, res: Response) => {
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(Buffer.from(MCDONALDS_PANAS_JPG_BASE64, 'base64'));
  });
  app.get('/images/kopi-kenangan-cheesecake.jpg', (_req: Request, res: Response) => {
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(Buffer.from(KOPI_KENANGAN_CHEESECAKE_JPG_BASE64, 'base64'));
  });
  app.get('/images/hokben-irodori-bento.jpg', (_req: Request, res: Response) => {
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(Buffer.from(HOKBEN_IRODORI_BENTO_JPG_BASE64, 'base64'));
  });
  app.get('/images/mixue-sundae.jpg', (_req: Request, res: Response) => {
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(Buffer.from(MIXUE_SUNDAE_JPG_BASE64, 'base64'));
  });
  app.get('/images/pizza-hut-ramean.jpg', (_req: Request, res: Response) => {
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(Buffer.from(PIZZA_HUT_RAMEAN_JPG_BASE64, 'base64'));
  });
  app.get('/images/richeese-spicy-honey-butter.jpg', (_req: Request, res: Response) => {
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(Buffer.from(RICHEESE_SPICY_HONEY_BUTTER_JPG_BASE64, 'base64'));
  });
  app.get('/images/chatime-chocolate.jpg', (_req: Request, res: Response) => {
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(Buffer.from(CHATIME_CHOCOLATE_JPG_BASE64, 'base64'));
  });
  app.get('/images/janji-jiwa-blooming.jpg', (_req: Request, res: Response) => {
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(Buffer.from(JANJI_JIWA_BLOOMING_JPG_BASE64, 'base64'));
  });
  app.get('/images/dominos-beli-1-gratis-1.jpg', (_req: Request, res: Response) => {
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(Buffer.from(DOMINOS_BELI_1_GRATIS_1_JPG_BASE64, 'base64'));
  });

  app.get('/images/burger-king-boss-whopper.jpg', (_req: Request, res: Response) => {
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(Buffer.from(BURGER_KING_BOSS_WHOPPER_JPG_BASE64, 'base64'));
  });

  app.get('/images/geprek-bensu-ayam-geprek.jpg', (_req: Request, res: Response) => {
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(Buffer.from(GEPREK_BENSU_AYAM_GEPREK_JPG_BASE64, 'base64'));
  });

  app.get('/images/solaria-nasi-ayam-katsu.jpg', (_req: Request, res: Response) => {
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(Buffer.from(SOLARIA_NASI_AYAM_KATSU_JPG_BASE64, 'base64'));
  });

  app.get('/images/yoshinoya-beef-yakiniku.jpg', (_req: Request, res: Response) => {
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(Buffer.from(YOSHINOYA_BEEF_YAKINIKU_JPG_BASE64, 'base64'));
  });

  app.get('/images/marugame-beef-mala-udon.jpg', (_req: Request, res: Response) => {
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(Buffer.from(MARUGAME_BEEF_MALA_UDON_JPG_BASE64, 'base64'));
  });

  app.get('/images/fore-cheesy-blast.jpg', (_req: Request, res: Response) => {
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(Buffer.from(FORE_CHEESY_BLAST_JPG_BASE64, 'base64'));
  });

  app.get('/images/es-teh-jasmine-milk-tea.jpg', (_req: Request, res: Response) => {
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(Buffer.from(ES_TEH_JASMINE_MILK_TEA_JPG_BASE64, 'base64'));
  });

  app.get('/images/dunkin-donat-glaze.jpg', (_req: Request, res: Response) => {
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(Buffer.from(DUNKIN_DONAT_GLAZE_JPG_BASE64, 'base64'));
  });

  app.get('/images/aw-beary-meals.jpg', (_req: Request, res: Response) => {
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(Buffer.from(AW_BEARY_MEALS_JPG_BASE64, 'base64'));
  });

  // SSE endpoint for real-time notifications
  app.get('/api/notifications/stream', (req: Request, res: Response) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    sseClients.add(res);
    res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, timestamp: new Date().toISOString() })}\n\n`);

    const keepAlive = setInterval(() => {
      res.write(`: ping\n\n`);
    }, 25000);

    req.on('close', () => {
      clearInterval(keepAlive);
      sseClients.delete(res);
    });
  });

  // Admin Auth Status
  app.get('/api/admin/auth-status', (req: Request, res: Response) => {
    const verified = verifyAdminToken(req.headers.authorization);
    res.json({
      needsInitialSetup: !isEnvPasscodeConfigured() && !claimedAdminHash,
      envConfigured: isEnvPasscodeConfigured(),
      authenticated: Boolean(verified),
      adminEmail: verified ? verified.sub : null,
    });
  });

  // One-Time First-Run Admin Password Setup (locks once claimed or when ADMIN_PASSCODE env is set)
  app.post('/api/admin/setup', (req: Request, res: Response) => {
    if (isEnvPasscodeConfigured() || claimedAdminHash !== null) {
      return res.status(403).json({ error: 'Kata sandi admin sudah dikonfigurasi. Silakan masuk melalui form login.' });
    }
    const { email = 'admin@xajian.online', password } = req.body as { email?: string; password?: string };
    if (typeof password !== 'string' || password.length < 6 || password.length > 128) {
      return res.status(400).json({ error: 'Kata sandi minimal 6 karakter dan maksimal 128 karakter.' });
    }
    const cleanEmail = typeof email === 'string' && email.trim() ? email.trim().slice(0, 100) : 'admin@xajian.online';
    const salt = crypto.randomBytes(16).toString('hex');
    const derived = crypto.scryptSync(password, salt, 64).toString('hex');
    claimedAdminHash = `${salt}:${derived}`;
    claimedAdminEmail = cleanEmail;

    const token = createAdminToken(claimedAdminEmail);
    res.json({ ok: true, token, adminEmail: claimedAdminEmail });
  });

  // Admin Login
  app.post('/api/admin/login', (req: Request, res: Response) => {
    const ipKey = req.ip || 'default';
    const now = Date.now();
    const record = loginRateMap.get(ipKey);
    if (record && record.resetAt > now && record.count >= 10) {
      return res.status(429).json({ error: 'Terlalu banyak percobaan masuk. Coba lagi dalam beberapa menit.' });
    }

    if (!isEnvPasscodeConfigured() && !claimedAdminHash) {
      return res.status(409).json({ error: 'Kata sandi admin belum diatur. Silakan buat kata sandi terlebih dahulu.' });
    }

    const { email, password } = req.body as { email?: string; password?: string };
    if (typeof password !== 'string' || !verifyAdminPassword(password)) {
      const nextCount = record && record.resetAt > now ? record.count + 1 : 1;
      loginRateMap.set(ipKey, { count: nextCount, resetAt: now + 5 * 60 * 1000 });
      return res.status(401).json({ error: 'Kata sandi admin salah.' });
    }

    loginRateMap.delete(ipKey);
    const subject = typeof email === 'string' && email.trim() ? email.trim().slice(0, 100) : claimedAdminEmail;
    const token = createAdminToken(subject);
    res.json({ ok: true, token, adminEmail: subject });
  });

  // Admin Logout (revokes current token server-side)
  app.post('/api/admin/logout', (req: Request, res: Response) => {
    const verified = verifyAdminToken(req.headers.authorization);
    if (verified) {
      activeTokenIds.delete(verified.jti);
    }
    res.json({ ok: true });
  });

  // Public Storefront State (consumer-safe: no clicks, campaigns, commissions, or CRM leads)
  app.get('/api/state', (_req: Request, res: Response) => {
    res.json({
      promos: state.promos,
      notifications: state.notifications,
      ga4MeasurementId: state.ga4MeasurementId,
    });
  });

  // Artikel publik (hanya yang berstatus published)
  app.get('/api/articles', (_req: Request, res: Response) => {
    res.json({ articles: publicArticles() });
  });

  // Satu artikel published berdasarkan URL SEO-nya: /api/articles/{category}/{slug}
  app.get('/api/articles/:category/:slug', (req: Request, res: Response) => {
    const article = publicArticles().find(
      (a) =>
        (a.category || 'promo') === String(req.params.category) &&
        (a.slug || slugify(a.title)) === String(req.params.slug)
    );
    if (!article) return res.status(404).json({ error: 'Artikel tidak ditemukan.' });
    res.json({ article });
  });

  // Sitemap + robots untuk Google (cermin rute Worker di src/worker.ts).
  app.get('/sitemap.xml', (_req: Request, res: Response) => {
    const urls = publicArticles()
      .map((a) => {
        const lastmod = new Date(a.updatedAt).toISOString().slice(0, 10);
        return `  <url><loc>https://xajian.online${articleUrl(a)}</loc><lastmod>${lastmod}</lastmod></url>`;
      })
      .join('\n');
    const xml =
      `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
      `  <url><loc>https://xajian.online/</loc></url>\n${urls}\n</urlset>`;
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.send(xml);
  });

  app.get('/robots.txt', (_req: Request, res: Response) => {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.send('User-agent: *\nAllow: /\nSitemap: https://xajian.online/sitemap.xml\n');
  });

  // Hitungan klik anonim pada tautan artikel (tanpa cookie, tanpa redirect)
  app.post('/api/articles/:id/click', (req: Request, res: Response) => {
    const article = state.articles.find((a) => a.id === String(req.params.id));
    if (!article) return res.status(404).json({ error: 'Artikel tidak ditemukan.' });
    article.clicks += 1;
    // Klik artikel juga masuk hitungan "Klik website" per (tanggal, Sub-ID).
    countWebsiteClick(shopeeState, article.subId || '');
    res.json({ ok: true, clicks: article.clicks });
  });

  // Rekomendasi & promo terbaru publik (hanya yang berstatus published).
  app.get('/api/recommendations', (_req: Request, res: Response) => {
    res.json({ recommendations: publicRecommendations() });
  });

  // Hitungan klik anonim pada tombol "Cek Promo" rekomendasi.
  app.post('/api/recommendations/:id/click', (req: Request, res: Response) => {
    const rec = state.recommendations.find((r) => r.id === String(req.params.id));
    if (!rec) return res.status(404).json({ error: 'Rekomendasi tidak ditemukan.' });
    rec.clicks += 1;
    countWebsiteClick(shopeeState, rec.subId || '');
    res.json({ ok: true, clicks: rec.clicks });
  });

  // Protected Full Admin State
  app.get('/api/admin/state', requireAdmin, (req: Request, res: Response) => {
    res.json({ state });
  });

  // --- Artikel admin: buat/update, publish, unpublish, hapus ---
  app.post('/api/admin/articles', requireAdmin, (req: Request, res: Response) => {
    const { article, errors } = validateArticleInput(req.body);
    if (!article || errors.length > 0) {
      return res.status(400).json({ error: 'Artikel tidak lolos validasi.', errors });
    }
    const saved = saveArticle(article);
    res.json({ ok: true, article: saved, articles: state.articles });
  });

  app.post('/api/admin/articles/:id/publish', requireAdmin, (req: Request, res: Response) => {
    const existing = state.articles.find((a) => a.id === String(req.params.id));
    if (!existing) return res.status(404).json({ error: 'Artikel tidak ditemukan.' });
    const body = (req.body || {}) as { complianceConfirmed?: boolean };
    const { errors } = validateArticleInput({
      ...existing,
      status: 'published',
      complianceConfirmed: body.complianceConfirmed === true,
    });
    if (errors.length > 0) {
      return res.status(400).json({ error: 'Artikel tidak lolos validasi.', errors });
    }
    existing.status = 'published';
    existing.updatedAt = new Date().toISOString();
    res.json({ ok: true, article: existing, articles: state.articles });
  });

  app.post('/api/admin/articles/:id/unpublish', requireAdmin, (req: Request, res: Response) => {
    const existing = state.articles.find((a) => a.id === String(req.params.id));
    if (!existing) return res.status(404).json({ error: 'Artikel tidak ditemukan.' });
    existing.status = 'draft';
    existing.updatedAt = new Date().toISOString();
    res.json({ ok: true, article: existing, articles: state.articles });
  });

  app.delete('/api/admin/articles/:id', requireAdmin, (req: Request, res: Response) => {
    const idx = state.articles.findIndex((a) => a.id === String(req.params.id));
    if (idx === -1) return res.status(404).json({ error: 'Artikel tidak ditemukan.' });
    state.articles.splice(idx, 1);
    res.json({ ok: true, articles: state.articles });
  });

  // --- Rekomendasi admin: buat/update, publish, unpublish, hapus ---
  app.post('/api/admin/recommendations', requireAdmin, (req: Request, res: Response) => {
    const { recommendation, errors } = validateRecommendationInput(req.body);
    if (!recommendation || errors.length > 0) {
      return res.status(400).json({ error: 'Rekomendasi tidak lolos validasi.', errors });
    }
    const saved = saveRecommendation(recommendation);
    res.json({ ok: true, recommendation: saved, recommendations: state.recommendations, kvPersisted: false });
  });

  app.post('/api/admin/recommendations/:id/publish', requireAdmin, (req: Request, res: Response) => {
    const existing = state.recommendations.find((r) => r.id === String(req.params.id));
    if (!existing) return res.status(404).json({ error: 'Rekomendasi tidak ditemukan.' });
    const body = (req.body || {}) as { complianceConfirmed?: boolean };
    const { errors } = validateRecommendationInput({
      ...existing,
      status: 'published',
      complianceConfirmed: body.complianceConfirmed === true,
    });
    if (errors.length > 0) {
      return res.status(400).json({ error: 'Rekomendasi tidak lolos validasi.', errors });
    }
    existing.status = 'published';
    existing.updatedAt = new Date().toISOString();
    res.json({ ok: true, recommendation: existing, recommendations: state.recommendations, kvPersisted: false });
  });

  app.post('/api/admin/recommendations/:id/unpublish', requireAdmin, (req: Request, res: Response) => {
    const existing = state.recommendations.find((r) => r.id === String(req.params.id));
    if (!existing) return res.status(404).json({ error: 'Rekomendasi tidak ditemukan.' });
    existing.status = 'draft';
    existing.updatedAt = new Date().toISOString();
    res.json({ ok: true, recommendation: existing, recommendations: state.recommendations, kvPersisted: false });
  });

  app.delete('/api/admin/recommendations/:id', requireAdmin, (req: Request, res: Response) => {
    const idx = state.recommendations.findIndex((r) => r.id === String(req.params.id));
    if (idx === -1) return res.status(404).json({ error: 'Rekomendasi tidak ditemukan.' });
    state.recommendations.splice(idx, 1);
    res.json({ ok: true, recommendations: state.recommendations, kvPersisted: false });
  });

  // --- Tautan asli untuk kartu promo showcase (cermin rute Worker) ---
  app.post('/api/admin/promos/:id/link', requireAdmin, (req: Request, res: Response) => {
    const promo = state.promos.find((p) => p.id === String(req.params.id));
    if (!promo) return res.status(404).json({ error: 'Promo tidak ditemukan.' });
    const body = (req.body || {}) as { affiliateUrl?: string; subId?: string };
    const affiliateUrl = typeof body.affiliateUrl === 'string' ? body.affiliateUrl.trim() : '';
    const urlCheck = validateAffiliateUrl(affiliateUrl);
    if (!urlCheck.ok) {
      return res.status(400).json({ error: 'Tautan tidak lolos validasi.', errors: [urlCheck.error || 'Tautan Shopee tidak valid.'] });
    }
    promo.affiliateUrl = affiliateUrl;
    promo.subIdDefault = cleanSubId(typeof body.subId === 'string' ? body.subId : promo.subIdDefault);
    res.json({ ok: true, promo, promos: state.promos, kvPersisted: false });
  });

  // --- Laporan Shopee (admin only; data penghasilan TIDAK tampil di publik) ---
  // Kredensial disimpan in-memory (lihat src/utils/shopeeReport.ts) — hilang
  // saat server restart. Secret tidak pernah dikembalikan endpoint mana pun.
  app.post('/api/admin/shopee/credentials', requireAdmin, (req: Request, res: Response) => {
    const result = saveShopeeCredentials(shopeeState, req.body);
    res.status(result.status).json(result.data);
  });

  app.get('/api/admin/shopee/status', requireAdmin, (_req: Request, res: Response) => {
    const result = getShopeeStatus(shopeeState);
    res.status(result.status).json(result.data);
  });

  app.post('/api/admin/shopee/test', requireAdmin, async (_req: Request, res: Response) => {
    const result = await testShopeeConnection(shopeeState);
    res.status(result.status).json(result.data);
  });

  app.get('/api/admin/shopee/report', requireAdmin, async (req: Request, res: Response) => {
    const result = await getShopeeReport(
      shopeeState,
      String(req.query.start || ''),
      String(req.query.end || '')
    );
    res.status(result.status).json(result.data);
  });

  app.post('/api/admin/shopee/import-csv', requireAdmin, (req: Request, res: Response) => {
    const result = importShopeeCsvData(shopeeState, req.body);
    res.status(result.status).json(result.data);
  });

  app.get('/api/admin/shopee/imports', requireAdmin, (_req: Request, res: Response) => {
    const result = listShopeeImports(shopeeState);
    res.status(result.status).json(result.data);
  });

  app.delete('/api/admin/shopee/imports/:id', requireAdmin, (req: Request, res: Response) => {
    const result = deleteShopeeImport(shopeeState, String(req.params.id || ''));
    res.status(result.status).json(result.data);
  });

  // Pencatatan klik anonim saja (S&K Pasal 6.4): tanpa cookie, tanpa redirect,
  // tanpa simulasi konversi/komisi.
  app.post('/api/track-click', (req: Request, res: Response) => {
    const { menuId = '', platform = 'organic', subId, campaignName, city } = req.body as {
      menuId?: string;
      platform?: AdPlatform;
      subId?: string;
      campaignName?: string;
      city?: string;
    };

    recordAnonymousClick({ menuId, platform, subId, campaignName, city });
    res.json({ ok: true });
  });

  // Halaman perantara tautan: TIDAK mengarahkan otomatis. Tautan asli hanya
  // terbuka saat pengunjung mengklik tombolnya secara sukarela (S&K Pasal 6.4).
  app.get('/api/r/:slug', (req: Request, res: Response) => {
    const slug = String(req.params.slug || '');
    const utmSource = (req.query.utm_source as AdPlatform) || 'organic';
    const subId = (req.query.sub_id as string) || slug;
    const link = state.optimizedLinks.find((l) => l.slug === slug);

    const promo = link
      ? state.promos.find((p) => p.merchant === link.merchant) ||
        state.recommendations.find((r) => r.merchant === link.merchant) ||
        state.promos[0]
      : state.promos[0];

    if (link) {
      link.clicks += 1;
    }

    recordAnonymousClick({
      menuId: promo?.id || slug,
      platform: link ? link.platform : utmSource,
      subId,
      campaignName: link ? link.campaignTag : 'Shortlink Redirect',
    });

    const destination =
      link && isShopeeAffiliateUrl(link.destinationUrl) ? link.destinationUrl : null;

    res.send(`<!doctype html>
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
</html>`);
  });

  // Catat klik anonim untuk pengujian dasbor (admin only). Tidak ada simulasi
  // voucher, transaksi, atau komisi — semua itu data karangan.
  app.post('/api/notifications/simulate', requireAdmin, (req: Request, res: Response) => {
    const { platform = 'tiktok_ads' } = req.body as { platform?: AdPlatform };
    const pool = state.recommendations.filter((r) => r.status === 'published');
    const randomPromo = pool[Math.floor(Math.random() * pool.length)];
    if (!randomPromo) {
      return res.status(400).json({ error: 'Tidak ada rekomendasi untuk disimulasikan.' });
    }
    const { clickEvent } = recordAnonymousClick({
      menuId: randomPromo.id,
      platform,
    });
    res.json({ ok: true, clickEvent, notifications: state.notifications });
  });

  app.post('/api/notifications/mark-read', (req: Request, res: Response) => {
    const isAdmin = Boolean(verifyAdminToken(req.headers.authorization));
    state.notifications = state.notifications.map((n) => ({ ...n, read: true }));
    res.json({
      ok: true,
      notifications: isAdmin ? state.notifications : [],
    });
  });

  // Auto-link optimizer endpoint (admin only)
  app.post('/api/links/optimize', requireAdmin, (req: Request, res: Response) => {
    const { menuId, platform = 'tiktok_ads', campaignTag, subId, destinationUrl } = req.body as {
      menuId: string;
      platform: Exclude<AdPlatform, 'organic'>;
      campaignTag: string;
      subId: string;
      destinationUrl?: string;
    };
    if (!isShopeeAffiliateUrl(destinationUrl || '')) {
      return res
        .status(400)
        .json({ error: 'Tautan tujuan harus tautan Shopee asli dari aplikasi Shopee (shopee.co.id / shope.ee).' });
    }

    const promo =
      state.promos.find((p) => p.id === menuId) || state.recommendations.find((r) => r.id === menuId);
    if (!promo) {
      return res.status(400).json({ error: 'Tidak ada menu untuk dioptimasi.' });
    }
    const cleanTag = (campaignTag || 'promo_harian').toLowerCase().replace(/[^a-z0-9_]+/g, '_');
    const cleanSub = (subId || `${platform.split('_')[0]}_${promo.id.slice(3, 9)}`).toLowerCase().replace(/[^a-z0-9_]+/g, '_');
    const slug = `${platform.split('_')[0]}-${promo.id.slice(3, 9)}-${Date.now().toString().slice(-4)}`;
    const shortUrl = `/api/r/${slug}?utm_source=${platform}&utm_medium=paid_social&utm_campaign=${encodeURIComponent(cleanTag)}&sub_id=${encodeURIComponent(cleanSub)}`;

    const liftMap: Record<Exclude<AdPlatform, 'organic'>, number> = {
      tiktok_ads: 26,
      facebook_ads: 21,
      google_ads: 29,
    };

    const newLink: OptimizedLink = {
      id: `lnk-${Date.now()}`,
      slug,
      shortUrl,
      destinationUrl: (destinationUrl as string).trim(),
      merchant: promo.merchant,
      platform,
      campaignTag: cleanTag,
      subId: cleanSub,
      predictedLiftPct: liftMap[platform] || 20,
      clicks: 0,
      conversions: 0,
      createdAt: new Date().toISOString(),
    };

    state.optimizedLinks.unshift(newLink);
    res.json({ ok: true, link: newLink, optimizedLinks: state.optimizedLinks });
  });

  // Toggle AI Auto-Bidding (admin only)
  app.post('/api/campaigns/toggle-bidding', requireAdmin, (req: Request, res: Response) => {
    const { campaignId } = req.body as { campaignId: string };
    const camp = state.campaigns.find((c) => c.id === campaignId);
    if (!camp) {
      return res.status(404).json({ error: 'Kampanye tidak ditemukan.' });
    }
    camp.aiAutoBid = !camp.aiAutoBid;
    camp.lastAiAction = camp.aiAutoBid
      ? 'Otomatisasi AI Bidding diaktifkan untuk jam sibuk makan siang & malam'
      : 'Dialihkan ke kontrol bid manual oleh pengiklan';
    res.json({ ok: true, campaign: camp, campaigns: state.campaigns });
  });

  // Apply AI Bid Recommendation (admin only)
  app.post('/api/campaigns/apply-bid', requireAdmin, (req: Request, res: Response) => {
    const { campaignId, recommendedBidCpc, recommendedDailyBudget, rationale } = req.body as {
      campaignId: string;
      recommendedBidCpc: number;
      recommendedDailyBudget: number;
      rationale: string;
    };
    const camp = state.campaigns.find((c) => c.id === campaignId);
    if (!camp) {
      return res.status(404).json({ error: 'Kampanye tidak ditemukan.' });
    }
    camp.currentBidCpc = recommendedBidCpc;
    camp.dailyBudget = recommendedDailyBudget;
    camp.lastAiAction = rationale;
    res.json({ ok: true, campaign: camp, campaigns: state.campaigns });
  });

  // AI Daily Menu Curation via Gemini
  app.post('/api/ai/curate-daily-menu', async (req: Request, res: Response) => {
    try {
      const { focus = 'Hemat & Viral' } = req.body as { city?: string; focus?: string };
      const ai = getGeminiClient();

      const publishedRecs = state.recommendations.filter((r) => r.status === 'published');
      const prompt = `Kamu adalah kurator kuliner Indonesia.
Berdasarkan daftar menu rekomendasi yang tersedia: ${JSON.stringify(
        publishedRecs.map((p) => ({
          id: p.id,
          merchant: p.merchant,
          menuName: p.menuName,
          category: p.category,
          mealSlot: p.mealSlot,
        }))
      )}.
Buat ringkasan kurasi otomatis menu rekomendasi harian untuk pasar Indonesia (tema: ${focus}) agar pembaca mudah memilih menu. Gunakan Bahasa Indonesia yang ramah dan menggugah selera. Aturan: jangan menulis harga, diskon, kode voucher, jumlah terjual, atau klaim promo apa pun; jangan menyebut merek ShopeeFood; jangan memakai kata Affiliate.`;

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              headline: { type: Type.STRING },
              curatorNote: { type: Type.STRING },
              slots: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    mealSlot: { type: Type.STRING },
                    menuId: { type: Type.STRING },
                    pitchCopy: { type: Type.STRING },
                    bestPostingHourWib: { type: Type.STRING },
                  },
                },
              },
            },
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim());
      res.json({ ok: true, curation: parsed });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal mengkurasi menu harian dengan Gemini AI.';
      res.status(500).json({ error: message });
    }
  });

  // AI Article & UGC Video Ad Generator with Real-Time Google Search Trend Detection (admin only)
  app.post('/api/ai/generate-content', requireAdmin, async (req: Request, res: Response) => {
    try {
      const {
        topic = 'Promo Kuliner Viral & Kopi Gula Aren',
        targetPlatform = 'TikTok & Reels',
        city = 'Jabodetabek & Bandung',
        promoMenuId,
      } = req.body as {
        topic?: string;
        targetPlatform?: string;
        city?: string;
        promoMenuId?: string;
      };

      const selectedPromo =
        state.promos.find((p) => p.id === promoMenuId) ||
        state.recommendations.find((r) => r.id === promoMenuId);
      const merchantLine = selectedPromo
        ? `${selectedPromo.merchant} — ${selectedPromo.menuName}`
        : 'Indonesia';
      const ai = getGeminiClient();

      const prompt = `Lakukan pencarian tren kuliner & promo makanan minuman terbaru di Indonesia saat ini melalui Google Search, lalu buat paket konten kuliner untuk pasar Indonesia. Aturan: jangan menulis harga, diskon, kode voucher, jumlah terjual, atau klaim promo apa pun; jangan menyebut merek ShopeeFood; jangan memakai kata Affiliate. Tulis ajakan yang jujur, mis. 'cek promo hari ini di Shopee'.

Konteks Kampanye:
- Topik / Fokus: ${topic}
- Platform Iklan Utama: ${targetPlatform}
- Wilayah Target: ${city}
- Merchant Unggulan: ${merchantLine}

Kembalikan HANYA JSON valid (tanpa teks tambahan di luar JSON) dengan struktur persis berikut:
{
  "trendSummary": "Ringkasan 2 kalimat tentang tren kuliner Indonesia terkini yang terdeteksi dari pencarian web.",
  "detectedKeywords": ["kata kunci 1", "kata kunci 2", "kata kunci 3", "kata kunci 4"],
  "article": {
    "title": "Judul artikel SEO kuliner Indonesia yang menarik klik",
    "metaDescription": "Meta description maks 155 karakter",
    "intro": "Paragraf pembuka yang relevan dengan audiens Indonesia",
    "sections": [
      { "heading": "Subjudul 1", "body": "Isi paragraf informatif & persuasif" },
      { "heading": "Subjudul 2", "body": "Isi paragraf rekomendasi hemat & cara cek promo di aplikasi Shopee" }
    ],
    "ctaText": "Ajakan jujur untuk cek promo hari ini di Shopee"
  },
  "ugcVideo": {
    "title": "Judul Konsep Video UGC Iklan",
    "durationSec": 25,
    "hook3Sec": "Kalimat hook 3 detik pertama yang menghentikan scroll",
    "voiceoverScript": "Naskah voiceover lengkap Bahasa Indonesia natural & energik",
    "textOverlays": ["Teks layar 1", "Teks layar 2", "Teks layar 3"],
    "shots": [
      { "timeRange": "00:00 - 00:03", "visual": "Deskripsi shot kamera", "audio": "Dialog/VO" },
      { "timeRange": "00:03 - 00:12", "visual": "Deskripsi shot makanan/minuman", "audio": "Dialog/VO" },
      { "timeRange": "00:12 - 00:25", "visual": "Tampilan aplikasi saat cek promo", "audio": "CTA akhir" }
    ],
    "captionAndHashtags": "Caption iklan singkat + hashtag kuliner lokal Indonesia"
  }
}`;

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          tools: [{ googleSearch: {} }],
        },
      });

      const rawText = (response.text ?? '').trim();
      const jsonMatch = rawText.match(/\{[\s\S]*\}/);
      if (!jsonMatch) {
        throw new Error('Model tidak mengembalikan format JSON yang diharapkan. Silakan coba lagi.');
      }

      const parsed = JSON.parse(jsonMatch[0]) as Omit<GeneratedTrendContent, 'groundingSources'>;
      const chunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
      const groundingSources = chunks
        .map((c) => c.web)
        .filter((w): w is { uri: string; title: string } => Boolean(w?.uri && w?.title))
        .slice(0, 5);

      const result: GeneratedTrendContent = {
        ...parsed,
        groundingSources,
      };

      res.json({ ok: true, content: result });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal membuat konten tren dengan Gemini AI.';
      res.status(500).json({ error: message });
    }
  });

  // AI Bidding Automation Advisor via Gemini (admin only)
  app.post('/api/ai/optimize-bidding', requireAdmin, async (_req: Request, res: Response) => {
    try {
      const ai = getGeminiClient();
      const prompt = `Kamu adalah AI Media Buyer ahli pasar iklan Indonesia (Meta Ads, Google Ads, TikTok Ads) untuk konten kuliner XaJian.
Analisis data kampanye aktif berikut:
${JSON.stringify(
  state.campaigns.map((c) => ({
    id: c.id,
    name: c.name,
    platform: c.platform,
    dailyBudget: c.dailyBudget,
    spend: c.spend,
    clicks: c.clicks,
    conversions: c.conversions,
    commission: c.commission,
    currentBidCpc: c.currentBidCpc,
    targetRoas: c.targetRoas,
    actualCommissionRoas: Number((c.commission / Math.max(1, c.spend)).toFixed(2)),
  }))
)}

Berikan rekomendasi penyesuaian bid CPC (Rupiah) dan budget harian (Rupiah) per kampanye untuk memaksimalkan konversi pada jam makan siang (11.00-13.30 WIB) dan makan malam (18.00-20.30 WIB).`;

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                campaignId: { type: Type.STRING },
                campaignName: { type: Type.STRING },
                platform: { type: Type.STRING },
                action: { type: Type.STRING },
                recommendedBidCpc: { type: Type.NUMBER },
                recommendedDailyBudget: { type: Type.NUMBER },
                expectedConversionLiftPct: { type: Type.NUMBER },
                rationale: { type: Type.STRING },
              },
            },
          },
        },
      });

      const recommendations = JSON.parse((response.text ?? '[]').trim()) as AiBidRecommendation[];
      res.json({ ok: true, recommendations });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal menghitung optimasi bidding AI.';
      res.status(500).json({ error: message });
    }
  });

  // CRM Sync & Retargeting Trigger (admin only)
  app.post('/api/crm/sync', requireAdmin, (req: Request, res: Response) => {
    const { action = 'sync_all', leadId } = req.body as { action?: 'sync_all' | 'retarget'; leadId?: string };
    const now = new Date().toISOString();

    if (action === 'retarget' && leadId) {
      const lead = state.crmLeads.find((l) => l.id === leadId);
      if (lead) {
        lead.crmStatus = 'Tersinkronisasi';
        lead.syncedAt = now;
      }
      return res.json({ ok: true, crmLeads: state.crmLeads });
    }

    state.crmLeads = state.crmLeads.map((lead) => ({
      ...lead,
      crmStatus: 'Tersinkronisasi',
      syncedAt: now,
    }));
    res.json({ ok: true, crmLeads: state.crmLeads });
  });

  // Update GA4 Measurement ID (admin only)
  app.post('/api/analytics/ga4-config', requireAdmin, (req: Request, res: Response) => {
    const { measurementId } = req.body as { measurementId: string };
    const cleaned = (measurementId || '').trim().toUpperCase();
    if (!/^G-[A-Z0-9]{4,16}$/.test(cleaned)) {
      return res.status(400).json({ error: 'Format Measurement ID GA4 tidak valid (contoh: G-XXXXXXXXXX).' });
    }
    state.ga4MeasurementId = cleaned;
    res.json({ ok: true, ga4MeasurementId: state.ga4MeasurementId });
  });

  // Cloudflare Workers & Pages deployment files template (admin only)
  app.get('/api/cloudflare/template', requireAdmin, (_req: Request, res: Response) => {
    const wranglerToml = `name = "xajian-bridge-page"
compatibility_date = "2026-12-01"
pages_build_output_dir = "dist"

[vars]
APP_LOCALE = "id-ID"
`;

    const workerScript = `// functions/api/r/[slug].ts — Cloudflare Pages Function.
// Tautan hanya dibuka saat pengunjung mengklik secara sukarela; fungsi ini
// tidak menanam cookie atribusi dan tidak mengarahkan otomatis. Tautan tujuan
// harus tautan Shopee asli yang sudah divalidasi admin.
export const onRequestGet: PagesFunction = async (context) => {
  const url = new URL(context.request.url);
  const slug = context.params.slug as string;
  const utmSource = url.searchParams.get("utm_source") || "organic";
  const subId = url.searchParams.get("sub_id") || slug;

  // Tampilkan halaman perantara dengan tombol yang diklik manual oleh
  // pengunjung — jangan redirect 302 otomatis ke platform lain.
  const destination = "https://shopee.co.id/";
  return new Response(
    "<!doctype html><html lang=\"id\"><body><p>Tautan XaJian — klik tombol untuk melanjutkan ke Shopee.</p><a href=\"" +
      destination +
      "?utm_source=" +
      utmSource +
      "&sub_id=" +
      subId +
      "\">Lanjutkan ke Shopee</a></body></html>",
    { status: 200, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } }
  );
};`;

    res.json({ wranglerToml, workerScript });
  });

  // Vite middleware in dev, static serving in production
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Xajian server berjalan di http://0.0.0.0:${PORT}`);
  });
}

startServer();
