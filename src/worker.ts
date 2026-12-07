import {
  DEFAULT_GA4_MEASUREMENT_ID,
  INITIAL_PUBLIC_PROMOS,
  INITIAL_PUBLIC_VOUCHERS,
  PUBLIC_VOUCHER_SAMPLES,
} from './data/catalog.ts';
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
  PromoMenu,
  RealtimeNotification,
  ReportPeriod,
} from './types.ts';

interface AssetsFetcher {
  fetch(request: Request): Promise<Response>;
}

interface WorkerEnv {
  ASSETS?: AssetsFetcher;
  ADMIN_PASSCODE?: string;
  SESSION_SECRET?: string;
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
  GA4_MEASUREMENT_ID?: string;
}

const COOKIE_NAME = 'xajian_aff_ref';
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;

let fallbackSecretHex: string | null = null;
let claimedAdminHash: string | null = null;
let claimedAdminEmail = 'admin@xajian.id';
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

function parseCookies(cookieHeader: string | null): Record<string, string> {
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

function readCookieStatus(request: Request): CookieStatus {
  const cookies = parseCookies(request.headers.get('cookie'));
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
];

const state: AppStatePayload = {
  promos: INITIAL_PUBLIC_PROMOS,
  clicks: initialClicks,
  campaigns: initialCampaigns,
  optimizedLinks: initialOptimizedLinks,
  crmLeads: initialCrmLeads,
  notifications: [
    ...INITIAL_PUBLIC_VOUCHERS,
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
  ],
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

function recordAffiliateClick(params: {
  menuId: string;
  platform: AdPlatform;
  subId?: string;
  campaignName?: string;
  city?: string;
  simulateConversion?: boolean;
}) {
  const promo: PromoMenu = state.promos.find((p) => p.id === params.menuId) ?? state.promos[0];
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
    campaignName:
      params.campaignName ||
      (params.platform === 'organic'
        ? 'Etalase Organik Xajian'
        : `Kampanye ${params.platform.replace('_ads', '').toUpperCase()} Ads`),
    subId: params.subId || promo.subIdDefault,
    city: params.city || promo.city,
    cookieExpiresAt: expires.toISOString(),
    converted,
    orderValue,
    commissionEarned,
  };

  state.clicks.unshift(clickEvent);
  if (state.clicks.length > 50) state.clicks.pop();

  const matchedCamp = state.campaigns.find((c) => c.platform === params.platform);
  if (matchedCamp) {
    matchedCamp.clicks += 1;
    if (converted) {
      matchedCamp.conversions += 1;
      matchedCamp.revenue += orderValue;
      matchedCamp.commission += commissionEarned;
    }
  }

  return { clickEvent, promo, expiresAt: expires.toISOString() };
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

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;

    if (!pathname.startsWith('/api/')) {
      if (env.ASSETS) {
        return env.ASSETS.fetch(request);
      }
      return new Response('Assets binding tidak ditemukan.', { status: 404 });
    }

    const gaId = env.GA4_MEASUREMENT_ID || state.ga4MeasurementId;

    // Public endpoints
    if (pathname === '/api/state' && request.method === 'GET') {
      return jsonResponse({
        promos: state.promos,
        notifications: state.notifications.filter((n) => n.type === 'new_voucher'),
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

    if (pathname === '/api/track-click' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as {
        menuId?: string;
        platform?: AdPlatform;
        subId?: string;
        campaignName?: string;
        city?: string;
      };
      const platform = body.platform || 'organic';
      const { clickEvent, promo } = recordAffiliateClick({
        menuId: body.menuId || 'sf-geprek-01',
        platform,
        subId: body.subId,
        campaignName: body.campaignName,
        city: body.city,
      });

      const cookieValue = encodeURIComponent(
        JSON.stringify({
          affRef: `xj_${promo.id}_${clickEvent.subId}`,
          sourcePlatform: platform,
          subId: clickEvent.subId,
          setAt: new Date().toISOString(),
          expiresAt: clickEvent.cookieExpiresAt,
        })
      );

      return jsonResponse(
        {
          ok: true,
          redirectTarget: `${promo.affiliateBaseUrl}?utm_source=${platform}&sub_id=${encodeURIComponent(clickEvent.subId)}`,
        },
        200,
        {
          'Set-Cookie': `${COOKIE_NAME}=${cookieValue}; Max-Age=604800; Path=/; SameSite=Lax`,
        }
      );
    }

    if (pathname.startsWith('/api/r/') && request.method === 'GET') {
      const slug = pathname.slice('/api/r/'.length);
      const utmSource = (url.searchParams.get('utm_source') as AdPlatform) || 'organic';
      const subId = url.searchParams.get('sub_id') || slug || 'direct';
      const link = state.optimizedLinks.find((l) => l.slug === slug);
      const promo = link
        ? state.promos.find((p) => p.merchant === link.merchant) || state.promos[0]
        : state.promos[0];

      if (link) link.clicks += 1;

      const { clickEvent, expiresAt } = recordAffiliateClick({
        menuId: promo.id,
        platform: link ? link.platform : utmSource,
        subId,
        campaignName: link ? link.campaignTag : 'Shortlink Redirect',
        simulateConversion: true,
      });

      const cookieValue = encodeURIComponent(
        JSON.stringify({
          affRef: `xj_${promo.id}_${subId}`,
          sourcePlatform: clickEvent.platform,
          subId,
          setAt: new Date().toISOString(),
          expiresAt,
        })
      );

      const html = `<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Mengarahkan ke ShopeeFood — Xa Jian</title>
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
    <div class="brand">Xa Jian Affiliate Link Aktif</div>
    <p class="meta">Cookie atribusi 7 hari (<strong>${escapeHtml(COOKIE_NAME)}</strong>) berhasil ditanam hingga <strong>${escapeHtml(new Date(expiresAt).toLocaleDateString('id-ID'))}</strong>.</p>
    <div class="code">Merchant: ${escapeHtml(promo.merchant)}<br/>Voucher: ${escapeHtml(promo.shopeeVoucherCode)}<br/>SubID: ${escapeHtml(subId)}</div>
    <a class="btn" href="/">Kembali ke Xa Jian</a>
  </div>
</body>
</html>`;

      return new Response(html, {
        status: 200,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Set-Cookie': `${COOKIE_NAME}=${cookieValue}; Max-Age=604800; Path=/; SameSite=Lax`,
        },
      });
    }

    if (pathname === '/api/vouchers/check' && request.method === 'POST') {
      const picked = PUBLIC_VOUCHER_SAMPLES[Math.floor(Math.random() * PUBLIC_VOUCHER_SAMPLES.length)];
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
      return jsonResponse({
        ok: true,
        notification: notif,
        notifications: state.notifications.filter((n) => n.type === 'new_voucher'),
      });
    }

    if (pathname === '/api/notifications/mark-read' && request.method === 'POST') {
      const isAdmin = Boolean(await verifyAdminToken(request.headers.get('authorization'), env));
      state.notifications = state.notifications.map((n) =>
        isAdmin || n.type === 'new_voucher' ? { ...n, read: true } : n
      );
      return jsonResponse({
        ok: true,
        notifications: isAdmin
          ? state.notifications
          : state.notifications.filter((n) => n.type === 'new_voucher'),
      });
    }

    if (pathname === '/api/ai/curate-daily-menu' && request.method === 'POST') {
      try {
        const body = (await request.json().catch(() => ({}))) as { city?: string; focus?: string };
        const prompt = `Kamu adalah kurator kuliner ShopeeFood Affiliate di Indonesia.
Daftar promo: ${JSON.stringify(state.promos.map((p) => ({ id: p.id, merchant: p.merchant, menuName: p.menuName, mealSlot: p.mealSlot, promoPrice: p.promoPrice, voucherLabel: p.voucherLabel })))}.
Kota fokus: ${body.city || 'Semua Kota'}, Tema: ${body.focus || 'Hemat & Viral'}.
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
        typeof body.email === 'string' && body.email.trim() ? body.email.trim().slice(0, 100) : 'admin@xajian.id';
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
      return jsonResponse({
        state: { ...state, ga4MeasurementId: gaId },
        cookieStatus: readCookieStatus(request),
      });
    }

    if (pathname === '/api/cookie-status' && request.method === 'GET') {
      return jsonResponse(readCookieStatus(request));
    }

    if (pathname === '/api/notifications/simulate' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as {
        type?: 'new_voucher' | 'transaction_success';
        platform?: AdPlatform;
      };
      if (body.type === 'transaction_success') {
        const randomPromo = state.promos[Math.floor(Math.random() * state.promos.length)];
        const { clickEvent } = recordAffiliateClick({
          menuId: randomPromo.id,
          platform: body.platform || 'tiktok_ads',
          simulateConversion: true,
        });
        return jsonResponse({ ok: true, clickEvent, notifications: state.notifications });
      }
      const picked = PUBLIC_VOUCHER_SAMPLES[Math.floor(Math.random() * PUBLIC_VOUCHER_SAMPLES.length)];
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
      return jsonResponse({ ok: true, notification: notif, notifications: state.notifications });
    }

    if (pathname === '/api/links/optimize' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as {
        menuId?: string;
        platform?: Exclude<AdPlatform, 'organic'>;
        campaignTag?: string;
        subId?: string;
      };
      const platform = body.platform || 'tiktok_ads';
      const promo = state.promos.find((p) => p.id === body.menuId) || state.promos[0];
      const cleanTag = (body.campaignTag || 'promo_harian').toLowerCase().replace(/[^a-z0-9_]+/g, '_');
      const cleanSub = (body.subId || `${platform.split('_')[0]}_${promo.id.slice(3, 9)}`).toLowerCase().replace(/[^a-z0-9_]+/g, '_');
      const slug = `${platform.split('_')[0]}-${promo.id.slice(3, 9)}-${Date.now().toString().slice(-4)}`;
      const newLink: OptimizedLink = {
        id: `lnk-${Date.now()}`,
        slug,
        shortUrl: `/api/r/${slug}?utm_source=${platform}&utm_medium=paid_social&utm_campaign=${encodeURIComponent(cleanTag)}&sub_id=${encodeURIComponent(cleanSub)}`,
        destinationUrl: promo.affiliateBaseUrl,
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
      return jsonResponse({ ok: true, link: newLink, optimizedLinks: state.optimizedLinks });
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
          lead.cookieActive = true;
          lead.cookieDaysLeft = 7;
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

      const workerScript = `// src/worker.ts aktif menangani /api/* & cookie atribusi 7 hari di edge Cloudflare
export { default } from './src/worker';`;

      return jsonResponse({ wranglerToml, workerScript });
    }

    if (pathname === '/api/ai/optimize-bidding' && request.method === 'POST') {
      try {
        const prompt = `Analisis kampanye ShopeeFood affiliate Indonesia berikut dan kembalikan HANYA JSON array [{"campaignId":"...","campaignName":"...","platform":"...","action":"Naikkan Bid","recommendedBidCpc":240,"recommendedDailyBudget":900000,"expectedConversionLiftPct":15,"rationale":"..."}]: ${JSON.stringify(state.campaigns)}`;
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
        const selectedPromo = state.promos.find((p) => p.id === body.promoMenuId) || state.promos[0];
        const prompt = `Cari tren kuliner Indonesia terkini lalu kembalikan HANYA JSON valid berisi trendSummary, detectedKeywords, article {title,metaDescription,intro,sections:[{heading,body}],ctaText}, ugcVideo {title,durationSec,hook3Sec,voiceoverScript,textOverlays,shots:[{timeRange,visual,audio}],captionAndHashtags} untuk topik "${body.topic || 'Promo ShopeeFood'}", platform "${body.targetPlatform || 'TikTok Ads'}", kota "${body.city || 'Indonesia'}", merchant "${selectedPromo.merchant}".`;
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
