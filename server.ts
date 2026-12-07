import 'dotenv/config';
import crypto from 'crypto';
import express, { NextFunction, Request, Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from '@google/genai';
import type {
  AdCampaign,
  AdPlatform,
  AiBidRecommendation,
  AppStatePayload,
  ClickEvent,
  CookieStatus,
  CrmLead,
  GeneratedTrendContent,
  OptimizedLink,
  PeriodReportPoint,
  PromoMenu,
  RealtimeNotification,
  ReportPeriod,
} from './src/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const COOKIE_NAME = 'xajian_aff_ref';
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;

let claimedAdminHash: string | null = null;
let claimedAdminEmail = 'admin@xajian.id';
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

// Initial Seeded Indonesian ShopeeFood Affiliate State
const initialPromos: PromoMenu[] = [
  {
    id: 'sf-geprek-01',
    merchant: 'Ayam Geprek Bensu Kemang',
    menuName: 'Paket Geprek Sambal Bawang + Es Teh Manis',
    category: 'Makanan Berat',
    city: 'Jakarta Selatan',
    mealSlot: 'Makan Siang',
    originalPrice: 36000,
    promoPrice: 19800,
    shopeeVoucherCode: 'SFHEMAT45',
    voucherLabel: 'Diskon 45% s.d. Rp20rb + Ongkir Rp0',
    freeDeliveryMin: 20000,
    competitorPrice: 27500,
    competitorPlatform: 'Platform Lain',
    commissionRate: 0.085,
    estimatedCommission: 1683,
    rating: 4.9,
    dailyOrders: 1420,
    imageUrl: '/src/assets/images/menu_ayam_geprek_1796608567059.jpg',
    affiliateBaseUrl: 'https://shopeefood.co.id/promo/geprek-bensu-kemang',
    subIdDefault: 'jaksel_lunch_geprek',
    isTrending: true,
  },
  {
    id: 'sf-kopi-02',
    merchant: 'Kopi Kenangan Senopati',
    menuName: '2x Es Kopi Susu Mantan (Gula Aren)',
    category: 'Kopi & Minuman',
    city: 'Jakarta Selatan',
    mealSlot: 'Ngopi Sore',
    originalPrice: 48000,
    promoPrice: 26400,
    shopeeVoucherCode: 'KOPISORE45',
    voucherLabel: 'Bundling 2 Cup Hemat 45%',
    freeDeliveryMin: 25000,
    competitorPrice: 35000,
    competitorPlatform: 'Platform Lain',
    commissionRate: 0.09,
    estimatedCommission: 2376,
    rating: 4.9,
    dailyOrders: 2190,
    imageUrl: '/src/assets/images/menu_kopi_aren_1796608566869.jpg',
    affiliateBaseUrl: 'https://shopeefood.co.id/promo/kopi-kenangan-aren',
    subIdDefault: 'sore_kopi_aren',
    isTrending: true,
  },
  {
    id: 'sf-mie-03',
    merchant: 'Mie Gacoan Dago',
    menuName: 'Mie Hompimpa Level 3 + Udang Keju + Pangsit',
    category: 'Makanan Berat',
    city: 'Bandung',
    mealSlot: 'Makan Malam',
    originalPrice: 41000,
    promoPrice: 24500,
    shopeeVoucherCode: 'PEDASJAWARA',
    voucherLabel: 'Diskon Rp16.500 + Gratis Ongkir',
    freeDeliveryMin: 20000,
    competitorPrice: 32000,
    competitorPlatform: 'Platform Lain',
    commissionRate: 0.08,
    estimatedCommission: 1960,
    rating: 4.8,
    dailyOrders: 3150,
    imageUrl: '/src/assets/images/menu_mie_pedas_1796608566703.jpg',
    affiliateBaseUrl: 'https://shopeefood.co.id/promo/mie-gacoan-dago',
    subIdDefault: 'bdg_viral_mie',
    isTrending: true,
  },
  {
    id: 'sf-martabak-04',
    merchant: 'Martabak Pecenongan 78',
    menuName: 'Martabak Manis Cokelat Keju Susu Loyang Sedang',
    category: 'Camilan Viral',
    city: 'Surabaya',
    mealSlot: 'Makan Malam',
    originalPrice: 72000,
    promoPrice: 43200,
    shopeeVoucherCode: 'MALAMMINGGU40',
    voucherLabel: 'Potongan Langsung 40% Malam Hari',
    freeDeliveryMin: 35000,
    competitorPrice: 58000,
    competitorPlatform: 'Platform Lain',
    commissionRate: 0.095,
    estimatedCommission: 4104,
    rating: 4.9,
    dailyOrders: 980,
    imageUrl: '/src/assets/images/menu_martabak_manis_1796608568501.jpg',
    affiliateBaseUrl: 'https://shopeefood.co.id/promo/martabak-78-sby',
    subIdDefault: 'sby_night_martabak',
    isTrending: false,
  },
  {
    id: 'sf-sarapan-05',
    merchant: 'Bubur & Nasi Uduk Kebon Kacang',
    menuName: 'Paket Sarapan Nasi Uduk Komplit + Ayam Goreng',
    category: 'Hemat Tanggal Tua',
    city: 'Yogyakarta',
    mealSlot: 'Sarapan',
    originalPrice: 28000,
    promoPrice: 15400,
    shopeeVoucherCode: 'PAGICUAN45',
    voucherLabel: 'Sarapan Hemat 45% (06.00-10.00 WIB)',
    freeDeliveryMin: 15000,
    competitorPrice: 23000,
    competitorPlatform: 'Platform Lain',
    commissionRate: 0.08,
    estimatedCommission: 1232,
    rating: 4.8,
    dailyOrders: 1180,
    imageUrl: '/src/assets/images/menu_nasi_uduk_1796610023500.jpg',
    affiliateBaseUrl: 'https://shopeefood.co.id/promo/sarapan-uduk-jogja',
    subIdDefault: 'jogja_morning_hemat',
    isTrending: false,
  },
  {
    id: 'sf-kopi-06',
    merchant: 'Fore Coffee Ringroad',
    menuName: 'Butterscotch Sea Salt Latte + Croissant',
    category: 'Kopi & Minuman',
    city: 'Medan',
    mealSlot: 'Sarapan',
    originalPrice: 59000,
    promoPrice: 34500,
    shopeeVoucherCode: 'FOREHEMAT40',
    voucherLabel: 'Diskon 40% + Voucher Toko Rp5.000',
    freeDeliveryMin: 30000,
    competitorPrice: 46000,
    competitorPlatform: 'Platform Lain',
    commissionRate: 0.09,
    estimatedCommission: 3105,
    rating: 4.9,
    dailyOrders: 860,
    imageUrl: '/src/assets/images/menu_latte_croissant_1796610024309.jpg',
    affiliateBaseUrl: 'https://shopeefood.co.id/promo/fore-coffee-medan',
    subIdDefault: 'mdn_coffee_bundle',
    isTrending: true,
  },
];

const initialCampaigns: AdCampaign[] = [
  {
    id: 'cmp-tiktok-01',
    name: 'TikTok UGC Viral Makan Siang Hemat 45%',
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
    name: 'Facebook & IG Reels — Bundling Kopi Gula Aren',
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
    name: 'Google Search — Kode Voucher ShopeeFood Hari Ini',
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
    lastAiAction: 'Exact match "promo shopeefood hari ini" konversi 10.02%',
    optimizedUrl: '/api/r/gads-voucher-sf?utm_source=google_ads&sub_id=gs_voucher_intent',
  },
];

const initialClicks: ClickEvent[] = [
  {
    id: 'clk-901',
    timestamp: new Date(Date.now() - 4 * 60 * 1000).toISOString(),
    menuId: 'sf-geprek-01',
    menuName: 'Paket Geprek Sambal Bawang + Es Teh Manis',
    merchant: 'Ayam Geprek Bensu Kemang',
    platform: 'tiktok_ads',
    campaignName: 'TikTok UGC Viral Makan Siang Hemat 45%',
    subId: 'tt_ugc_lunch',
    city: 'Jakarta Selatan',
    cookieExpiresAt: new Date(Date.now() + SEVEN_DAYS_MS).toISOString(),
    converted: true,
    orderValue: 59400,
    commissionEarned: 5049,
  },
  {
    id: 'clk-902',
    timestamp: new Date(Date.now() - 12 * 60 * 1000).toISOString(),
    menuId: 'sf-kopi-02',
    menuName: '2x Es Kopi Susu Mantan (Gula Aren)',
    merchant: 'Kopi Kenangan Senopati',
    platform: 'facebook_ads',
    campaignName: 'Facebook & IG Reels — Bundling Kopi Gula Aren',
    subId: 'fb_reels_kopi',
    city: 'Jakarta Selatan',
    cookieExpiresAt: new Date(Date.now() + SEVEN_DAYS_MS).toISOString(),
    converted: true,
    orderValue: 79200,
    commissionEarned: 7128,
  },
  {
    id: 'clk-903',
    timestamp: new Date(Date.now() - 25 * 60 * 1000).toISOString(),
    menuId: 'sf-mie-03',
    menuName: 'Mie Hompimpa Level 3 + Udang Keju + Pangsit',
    merchant: 'Mie Gacoan Dago',
    platform: 'google_ads',
    campaignName: 'Google Search — Kode Voucher ShopeeFood Hari Ini',
    subId: 'gs_voucher_intent',
    city: 'Bandung',
    cookieExpiresAt: new Date(Date.now() + SEVEN_DAYS_MS).toISOString(),
    converted: true,
    orderValue: 64000,
    commissionEarned: 5120,
  },
  {
    id: 'clk-904',
    timestamp: new Date(Date.now() - 41 * 60 * 1000).toISOString(),
    menuId: 'sf-martabak-04',
    menuName: 'Martabak Manis Cokelat Keju Susu Loyang Sedang',
    merchant: 'Martabak Pecenongan 78',
    platform: 'tiktok_ads',
    campaignName: 'TikTok UGC Viral Makan Siang Hemat 45%',
    subId: 'tt_malam_martabak',
    city: 'Surabaya',
    cookieExpiresAt: new Date(Date.now() + SEVEN_DAYS_MS).toISOString(),
    converted: false,
    orderValue: 0,
    commissionEarned: 0,
  },
];

const initialOptimizedLinks: OptimizedLink[] = [
  {
    id: 'lnk-1',
    slug: 'tiktok-lunch-45',
    shortUrl: '/api/r/tiktok-lunch-45?utm_source=tiktok_ads&sub_id=tt_ugc_lunch',
    destinationUrl: 'https://shopeefood.co.id/promo/geprek-bensu-kemang',
    merchant: 'Ayam Geprek Bensu Kemang',
    platform: 'tiktok_ads',
    campaignTag: 'makan_siang_hemat_45',
    subId: 'tt_ugc_lunch',
    predictedLiftPct: 24,
    clicks: 8420,
    conversions: 794,
    createdAt: new Date(Date.now() - 86400000 * 3).toISOString(),
  },
  {
    id: 'lnk-2',
    slug: 'meta-kopi-aren',
    shortUrl: '/api/r/meta-kopi-aren?utm_source=facebook_ads&sub_id=fb_reels_kopi',
    destinationUrl: 'https://shopeefood.co.id/promo/kopi-kenangan-aren',
    merchant: 'Kopi Kenangan Senopati',
    platform: 'facebook_ads',
    campaignTag: 'ngopi_sore_bundle',
    subId: 'fb_reels_kopi',
    predictedLiftPct: 19,
    clicks: 6180,
    conversions: 541,
    createdAt: new Date(Date.now() - 86400000 * 2).toISOString(),
  },
  {
    id: 'lnk-3',
    slug: 'gads-voucher-sf',
    shortUrl: '/api/r/gads-voucher-sf?utm_source=google_ads&sub_id=gs_voucher_intent',
    destinationUrl: 'https://shopeefood.co.id/promo/mie-gacoan-dago',
    merchant: 'Mie Gacoan Dago',
    platform: 'google_ads',
    campaignTag: 'search_voucher_hari_ini',
    subId: 'gs_voucher_intent',
    predictedLiftPct: 28,
    clicks: 5290,
    conversions: 562,
    createdAt: new Date(Date.now() - 86400000).toISOString(),
  },
];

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

const initialNotifications: RealtimeNotification[] = [
  {
    id: 'notif-1',
    type: 'new_voucher',
    title: 'Voucher Flash ShopeeFood 50% Rilis',
    message: 'Kode SFHEMAT50 aktif untuk Ayam Geprek & Kopi Gula Aren s.d. pukul 14.00 WIB.',
    voucherCode: 'SFHEMAT50',
    timestamp: new Date(Date.now() - 3 * 60 * 1000).toISOString(),
    read: false,
  },
  {
    id: 'notif-2',
    type: 'transaction_success',
    title: 'Transaksi Berhasil via TikTok Ads',
    message: 'Order ShopeeFood Rp59.400 (Ayam Geprek Bensu) tercatat dalam jendela cookie 7 hari.',
    platform: 'tiktok_ads',
    amount: 5049,
    timestamp: new Date(Date.now() - 8 * 60 * 1000).toISOString(),
    read: false,
  },
  {
    id: 'notif-3',
    type: 'transaction_success',
    title: 'Transaksi Berhasil via Facebook Ads',
    message: 'Bundling 2x Es Kopi Susu Mantan dikonversi di Jakarta Selatan.',
    platform: 'facebook_ads',
    amount: 7128,
    timestamp: new Date(Date.now() - 19 * 60 * 1000).toISOString(),
    read: true,
  },
];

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
  clicks: initialClicks,
  campaigns: initialCampaigns,
  optimizedLinks: initialOptimizedLinks,
  crmLeads: initialCrmLeads,
  notifications: initialNotifications,
  reports: initialReports,
  ga4MeasurementId: process.env.GA4_MEASUREMENT_ID || 'G-XAJIANID26',
};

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

function recordAffiliateClick(params: {
  menuId: string;
  platform: AdPlatform;
  subId?: string;
  campaignName?: string;
  city?: string;
  simulateConversion?: boolean;
}) {
  const promo = state.promos.find((p) => p.id === params.menuId) ?? state.promos[0];
  const converted = params.simulateConversion ?? Math.random() < 0.45;
  const orderValue = converted ? promo.promoPrice * (Math.floor(Math.random() * 2) + 1) : 0;
  const commissionEarned = converted ? Math.round(orderValue * promo.commissionRate) : 0;
  const now = new Date();
  const expires = new Date(now.getTime() + SEVEN_DAYS_MS);

  const clickEvent: ClickEvent = {
    id: `clk-${Date.now().toString().slice(-5)}`,
    timestamp: now.toISOString(),
    menuId: promo.id,
    menuName: promo.menuName,
    merchant: promo.merchant,
    platform: params.platform,
    campaignName: params.campaignName || (params.platform === 'organic' ? 'Etalase Organik Xajian' : `Kampanye ${params.platform.replace('_ads', '').toUpperCase()} Ads`),
    subId: params.subId || promo.subIdDefault,
    city: params.city || promo.city,
    cookieExpiresAt: expires.toISOString(),
    converted,
    orderValue,
    commissionEarned,
  };

  state.clicks.unshift(clickEvent);
  if (state.clicks.length > 50) state.clicks.pop();

  // Update campaign metrics
  const matchedCamp = state.campaigns.find((c) => c.platform === params.platform);
  if (matchedCamp) {
    matchedCamp.clicks += 1;
    if (converted) {
      matchedCamp.conversions += 1;
      matchedCamp.revenue += orderValue;
      matchedCamp.commission += commissionEarned;
    }
  }

  // Update daily report latest bucket
  const latestDayBucket = state.reports.harian[state.reports.harian.length - 1];
  if (latestDayBucket) {
    latestDayBucket.clicks += 1;
    if (converted) {
      latestDayBucket.conversions += 1;
      latestDayBucket.grossSales += orderValue;
      latestDayBucket.commission += commissionEarned;
    }
  }

  if (converted) {
    const platformLabel =
      params.platform === 'tiktok_ads'
        ? 'TikTok Ads'
        : params.platform === 'facebook_ads'
        ? 'Facebook Ads'
        : params.platform === 'google_ads'
        ? 'Google Ads'
        : 'Organik Web';
    const notif: RealtimeNotification = {
      id: `notif-${Date.now()}`,
      type: 'transaction_success',
      title: `Transaksi Berhasil via ${platformLabel}`,
      message: `${promo.merchant} senilai Rp${orderValue.toLocaleString('id-ID')} masuk dalam atribusi cookie 7 hari.`,
      platform: params.platform,
      amount: commissionEarned,
      timestamp: now.toISOString(),
      read: false,
    };
    state.notifications.unshift(notif);
    if (state.notifications.length > 25) state.notifications.pop();
  }

  return { clickEvent, promo, expiresAt: expires.toISOString() };
}

function buildCookiePayload(menuId: string, platform: AdPlatform, subId: string): string {
  const now = new Date();
  const expires = new Date(now.getTime() + SEVEN_DAYS_MS);
  return JSON.stringify({
    affRef: `xj_${menuId}_${subId}`,
    sourcePlatform: platform,
    subId,
    setAt: now.toISOString(),
    expiresAt: expires.toISOString(),
  });
}

function readCookieStatus(req: Request): CookieStatus {
  const cookies = parseCookies(req.headers.cookie);
  const raw = cookies[COOKIE_NAME];
  if (!raw) {
    return {
      active: false,
      cookieName: COOKIE_NAME,
      affRef: null,
      sourcePlatform: null,
      subId: null,
      setAt: null,
      expiresAt: null,
      remainingHours: 0,
    };
  }
  try {
    const parsed = JSON.parse(raw);
    const expiresMs = new Date(parsed.expiresAt).getTime();
    const diffMs = Math.max(0, expiresMs - Date.now());
    return {
      active: diffMs > 0,
      cookieName: COOKIE_NAME,
      affRef: parsed.affRef ?? null,
      sourcePlatform: parsed.sourcePlatform ?? null,
      subId: parsed.subId ?? null,
      setAt: parsed.setAt ?? null,
      expiresAt: parsed.expiresAt ?? null,
      remainingHours: Math.round(diffMs / (1000 * 60 * 60)),
    };
  } catch {
    return {
      active: false,
      cookieName: COOKIE_NAME,
      affRef: null,
      sourcePlatform: null,
      subId: null,
      setAt: null,
      expiresAt: null,
      remainingHours: 0,
    };
  }
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  // SSE endpoint for real-time voucher & transaction notifications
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
    const { email = 'admin@xajian.id', password } = req.body as { email?: string; password?: string };
    if (typeof password !== 'string' || password.length < 6 || password.length > 128) {
      return res.status(400).json({ error: 'Kata sandi minimal 6 karakter dan maksimal 128 karakter.' });
    }
    const cleanEmail = typeof email === 'string' && email.trim() ? email.trim().slice(0, 100) : 'admin@xajian.id';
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
      notifications: state.notifications.filter((n) => n.type === 'new_voucher'),
      ga4MeasurementId: state.ga4MeasurementId,
    });
  });

  // Protected Full Admin State
  app.get('/api/admin/state', requireAdmin, (req: Request, res: Response) => {
    res.json({
      state,
      cookieStatus: readCookieStatus(req),
    });
  });

  // Inspect 7-day cookie status (admin only)
  app.get('/api/cookie-status', requireAdmin, (req: Request, res: Response) => {
    res.json(readCookieStatus(req));
  });

  // Track click & plant 7-day affiliate cookie
  app.post('/api/track-click', (req: Request, res: Response) => {
    const {
      menuId = 'sf-geprek-01',
      platform = 'organic',
      subId,
      campaignName,
      city,
      simulateConversion,
    } = req.body as {
      menuId?: string;
      platform?: AdPlatform;
      subId?: string;
      campaignName?: string;
      city?: string;
      simulateConversion?: boolean;
    };

    const { clickEvent, promo } = recordAffiliateClick({
      menuId,
      platform,
      subId,
      campaignName,
      city,
      simulateConversion,
    });

    const cookieValue = buildCookiePayload(promo.id, platform, clickEvent.subId);
    res.cookie(COOKIE_NAME, cookieValue, {
      maxAge: SEVEN_DAYS_MS,
      httpOnly: false,
      sameSite: 'lax',
      path: '/',
    });

    res.json({
      ok: true,
      redirectTarget: `${promo.affiliateBaseUrl}?utm_source=${platform}&sub_id=${encodeURIComponent(clickEvent.subId)}`,
    });
  });

  // Affiliate Redirector Route with real 7-day cookie planting
  app.get('/api/r/:slug', (req: Request, res: Response) => {
    const slug = String(req.params.slug || '');
    const utmSource = (req.query.utm_source as AdPlatform) || 'organic';
    const subId = (req.query.sub_id as string) || slug;
    const link = state.optimizedLinks.find((l) => l.slug === slug);

    const promo = link
      ? state.promos.find((p) => p.merchant === link.merchant) || state.promos[0]
      : state.promos[0];

    if (link) {
      link.clicks += 1;
    }

    const { clickEvent, expiresAt } = recordAffiliateClick({
      menuId: promo.id,
      platform: link ? link.platform : utmSource,
      subId,
      campaignName: link ? link.campaignTag : 'Shortlink Redirect',
      simulateConversion: true,
    });

    const cookieValue = buildCookiePayload(promo.id, clickEvent.platform, subId);
    res.cookie(COOKIE_NAME, cookieValue, {
      maxAge: SEVEN_DAYS_MS,
      httpOnly: false,
      sameSite: 'lax',
      path: '/',
    });

    res.send(`<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Mengarahkan ke ShopeeFood — Xajian</title>
  <style>
    body { font-family: system-ui, sans-serif; background: #fff; color: #0f172a; display:flex; align-items:center; justify-content:center; min-height:100vh; margin:0; padding:24px; }
    .card { max-width:440px; width:100%; border:1px solid #e2e8f0; border-radius:16px; padding:28px; }
    .brand { color:#EE4D2D; font-weight:800; font-size:20px; margin-bottom:8px; }
    .meta { font-size:13px; color:#64748b; line-height:1.6; }
    .code { font-family:monospace; background:#f8fafc; border:1px solid #e2e8f0; padding:10px 12px; border-radius:8px; margin:16px 0; font-size:12px; word-break:break-all; }
    .btn { display:inline-block; background:#EE4D2D; color:#fff; text-decoration:none; padding:10px 18px; border-radius:8px; font-weight:600; font-size:14px; }
  </style>
</head>
<body>
  <div class="card">
    <div class="brand">Xajian Affiliate Link Aktif</div>
    <p class="meta">Cookie atribusi 7 hari (<strong>${escapeHtml(COOKIE_NAME)}</strong>) berhasil ditanam hingga <strong>${escapeHtml(new Date(expiresAt).toLocaleDateString('id-ID'))}</strong>.</p>
    <div class="code">Merchant: ${escapeHtml(promo.merchant)}<br/>Voucher: ${escapeHtml(promo.shopeeVoucherCode)}<br/>SubID: ${escapeHtml(subId)}</div>
    <a class="btn" href="/">Kembali ke Dashboard Xajian</a>
  </div>
</body>
</html>`);
  });

  // Public consumer voucher refresh (safe: only checks/generates public discount vouchers)
  app.post('/api/vouchers/check', (_req: Request, res: Response) => {
    const voucherSamples = [
      { code: 'MAKANBARENG50', title: 'Voucher Flash ShopeeFood 50% Rilis', desc: 'Diskon 50% s.d. Rp25.000 untuk Mie Gacoan & Geprek Bensu. Berlaku 2 jam ke depan.' },
      { code: 'ONGKIRNOLWIB', title: 'Voucher Gratis Ongkir Rp0 Instan', desc: 'Gratis ongkir tanpa minimum belanja untuk radius 5 km di Jabodetabek, Bandung & Surabaya.' },
      { code: 'KOPIHEMAT40', title: 'Voucher Ngopi Sore 40% Baru Tersedia', desc: 'Potongan langsung 40% Kopi Kenangan & Fore Coffee untuk pemesanan hari ini.' },
    ];
    const picked = voucherSamples[Math.floor(Math.random() * voucherSamples.length)];
    const notif: RealtimeNotification = {
      id: `notif-${Date.now()}`,
      type: 'new_voucher',
      title: picked.title,
      message: picked.desc,
      voucherCode: picked.code,
      timestamp: new Date().toISOString(),
      read: false,
    };
    state.notifications.unshift(notif);
    if (state.notifications.length > 25) state.notifications.pop();
    broadcastSse('notification', notif);
    res.json({ ok: true, notification: notif, notifications: state.notifications.filter((n) => n.type === 'new_voucher') });
  });

  // Trigger real-time notification (admin only)
  app.post('/api/notifications/simulate', requireAdmin, (req: Request, res: Response) => {
    const { type = 'new_voucher', platform = 'tiktok_ads' } = req.body as {
      type?: 'new_voucher' | 'transaction_success';
      platform?: AdPlatform;
    };

    if (type === 'transaction_success') {
      const randomPromo = state.promos[Math.floor(Math.random() * state.promos.length)];
      const { clickEvent } = recordAffiliateClick({
        menuId: randomPromo.id,
        platform,
        simulateConversion: true,
      });
      return res.json({ ok: true, clickEvent, notifications: state.notifications });
    }

    const voucherSamples = [
      { code: 'MAKANBARENG50', title: 'Voucher Flash ShopeeFood 50% Rilis', desc: 'Diskon 50% s.d. Rp25.000 untuk Mie Gacoan & Geprek Bensu. Berlaku 2 jam ke depan.' },
      { code: 'ONGKIRNOLWIB', title: 'Voucher Gratis Ongkir Rp0 Instan', desc: 'Gratis ongkir tanpa minimum belanja untuk radius 5 km di Jabodetabek, Bandung & Surabaya.' },
      { code: 'KOPIHEMAT40', title: 'Voucher Ngopi Sore 40% Baru Tersedia', desc: 'Potongan langsung 40% Kopi Kenangan & Fore Coffee untuk pemesanan hari ini.' },
    ];
    const picked = voucherSamples[Math.floor(Math.random() * voucherSamples.length)];
    const notif: RealtimeNotification = {
      id: `notif-${Date.now()}`,
      type: 'new_voucher',
      title: picked.title,
      message: picked.desc,
      voucherCode: picked.code,
      timestamp: new Date().toISOString(),
      read: false,
    };
    state.notifications.unshift(notif);
    if (state.notifications.length > 25) state.notifications.pop();
    broadcastSse('notification', notif);
    res.json({ ok: true, notification: notif, notifications: state.notifications });
  });

  app.post('/api/notifications/mark-read', (req: Request, res: Response) => {
    const isAdmin = Boolean(verifyAdminToken(req.headers.authorization));
    state.notifications = state.notifications.map((n) =>
      isAdmin || n.type === 'new_voucher' ? { ...n, read: true } : n
    );
    res.json({
      ok: true,
      notifications: isAdmin
        ? state.notifications
        : state.notifications.filter((n) => n.type === 'new_voucher'),
    });
  });

  // Auto-link optimizer endpoint (admin only)
  app.post('/api/links/optimize', requireAdmin, (req: Request, res: Response) => {
    const { menuId, platform = 'tiktok_ads', campaignTag, subId } = req.body as {
      menuId: string;
      platform: Exclude<AdPlatform, 'organic'>;
      campaignTag: string;
      subId: string;
    };

    const promo = state.promos.find((p) => p.id === menuId) || state.promos[0];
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
      destinationUrl: promo.affiliateBaseUrl,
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
      const { city = 'Semua Kota', focus = 'Hemat & Viral' } = req.body as { city?: string; focus?: string };
      const ai = getGeminiClient();

      const prompt = `Kamu adalah kurator kuliner ShopeeFood Affiliate di Indonesia.
Berdasarkan daftar promo yang tersedia: ${JSON.stringify(
        state.promos.map((p) => ({
          id: p.id,
          merchant: p.merchant,
          menuName: p.menuName,
          city: p.city,
          mealSlot: p.mealSlot,
          promoPrice: p.promoPrice,
          voucherLabel: p.voucherLabel,
        }))
      )}.
Buat ringkasan kurasi otomatis menu rekomendasi harian untuk pasar lokal Indonesia (kota fokus: ${city}, tema: ${focus}) agar tingkat konversi klik affiliate maksimal. Gunakan Bahasa Indonesia yang ramah, menggugah selera, dan fokus pada nilai hemat.`;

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
        topic = 'Promo Kuliner Viral & Kopi Gula Aren ShopeeFood',
        targetPlatform = 'TikTok & Reels',
        city = 'Jabodetabek & Bandung',
        promoMenuId,
      } = req.body as {
        topic?: string;
        targetPlatform?: string;
        city?: string;
        promoMenuId?: string;
      };

      const selectedPromo = state.promos.find((p) => p.id === promoMenuId) || state.promos[0];
      const ai = getGeminiClient();

      const prompt = `Lakukan pencarian tren kuliner & promo makanan minuman terbaru di Indonesia saat ini melalui Google Search, lalu buat paket konten affiliate ShopeeFood untuk pasar Indonesia.

Konteks Kampanye:
- Topik / Fokus: ${topic}
- Platform Iklan Utama: ${targetPlatform}
- Wilayah Target: ${city}
- Merchant Unggulan: ${selectedPromo.merchant} — ${selectedPromo.menuName} (Harga Promo Rp${selectedPromo.promoPrice.toLocaleString('id-ID')}, Kode Voucher: ${selectedPromo.shopeeVoucherCode})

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
      { "heading": "Subjudul 2", "body": "Isi paragraf perbandingan hemat & cara klaim voucher ShopeeFood" }
    ],
    "ctaText": "Ajakan klik link promo ShopeeFood sekarang"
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
      { "timeRange": "00:12 - 00:25", "visual": "Screen record klaim voucher ShopeeFood", "audio": "CTA akhir" }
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
      const prompt = `Kamu adalah AI Media Buyer ahli pasar iklan Indonesia (Meta Ads, Google Ads, TikTok Ads) untuk affiliate ShopeeFood.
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
        lead.cookieActive = true;
        lead.cookieDaysLeft = 7;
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
    const wranglerToml = `name = "xajian-shopeefood-affiliate"
compatibility_date = "2026-12-01"
pages_build_output_dir = "dist"

[vars]
APP_LOCALE = "id-ID"
COOKIE_TTL_DAYS = "7"
`;

    const workerScript = `// functions/api/r/[slug].ts — Cloudflare Pages Function untuk Cookie Affiliate 7 Hari
export const onRequestGet: PagesFunction = async (context) => {
  const url = new URL(context.request.url);
  const slug = context.params.slug as string;
  const utmSource = url.searchParams.get("utm_source") || "organic";
  const subId = url.searchParams.get("sub_id") || slug;

  const expires = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const payload = encodeURIComponent(JSON.stringify({
    affRef: \`xj_\${slug}_\${subId}\`,
    sourcePlatform: utmSource,
    subId,
    expiresAt: expires.toISOString(),
  }));

  const target = \`https://shopeefood.co.id/?utm_source=\${utmSource}&sub_id=\${subId}\`;
  return new Response(null, {
    status: 302,
    headers: {
      "Location": target,
      "Set-Cookie": \`xajian_aff_ref=\${payload}; Path=/; Max-Age=604800; SameSite=Lax; Secure\`,
      "Cache-Control": "no-store",
    },
  });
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
