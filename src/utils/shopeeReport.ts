// Laporan Shopee — logika bersama untuk src/worker.ts (Cloudflare Workers),
// server.ts (dev server Express), dan tipe yang dipakai dasbor admin.
// Murni TypeScript tanpa dependensi DOM/Node (memakai fetch + WebCrypto yang
// tersedia di Workers maupun Node 18+), sehingga aman di ketiganya.
//
// ── Sumber yang TERVERIFIK (jangan diubah tanpa verifikasi ulang) ──────────
// 1. Endpoint Indonesia (Affise Help Center, "Shopee | Affise"):
//    https://open-api.affiliate.shopee.co.id/graphql
// 2. Skema autentikasi (SDK publik Shopee.Affiliate / NuGet, klien produksi
//    garimpo-certo lib/providers/shopee/client.ts, dan api-mcp):
//      Signature  = SHA256 hex dari `${appId}${timestamp}${payload}${secret}`
//                   (SHA-256 biasa, BUKAN HMAC; timestamp = Unix detik;
//                    payload = body JSON persis yang dikirim)
//      Header     = `SHA256 Credential={appId}, Timestamp={timestamp}, Signature={signature}`
//      POST { query } sebagai JSON ke /graphql.
//    Satu klien komunitas melaporkan Shopee kadang mengembalikan error tanda
//    tangan kode 10020 lalu berhasil bila urutan header dibalik
//    (Signature sebelum Timestamp) — perilaku itu BELUM terverifikasi pada
//    akun live, jadi TIDAK diimplementasikan; bila "Uji Koneksi" gagal dengan
//    pesan signature, itu langkah pertama yang perlu dicoba.
// 3. Query laporan `conversionReport` (implementasi produksi garimpo-certo
//    lib/providers/shopee/conversions.ts + SDK Shopee.Affiliate):
//      { conversionReport(purchaseTimeStart: <unix detik>, purchaseTimeEnd: <unix detik>,
//                          limit: 100, scrollId: "...") {
//          nodes { conversionId clickTime purchaseTime conversionStatus
//                  totalCommission netCommission estimatedTotalCommission
//                  buyerType utmContent
//                  orders { orderId orderStatus
//                           items { itemId modelId itemName qty actualAmount
//                                   refundAmount itemTotalCommission
//                                   displayItemStatus fraudStatus } } }
//          pageInfo { limit hasNextPage scrollId } } }
//    - purchaseTimeStart/End WAJIB, dalam detik Unix; jendela maksimal ~90 hari
//      (API hanya melihat 3 bulan ke belakang; di atas itu error 11001).
//      Kode ini membatasi jendela ke 89 hari.
//    - scrollId kedaluwarsa ~30 detik dan sekali pakai — paginasi harus cepat.
//    - `utmContent` membawa Sub-ID (bagian-bagian digabung dengan "-").
//    - Urutan komisi: netCommission → totalCommission →
//      estimatedTotalCommission → jumlah itemTotalCommission per item.
//    - Status: item ber-fraudStatus FRAUD → ditolak; conversionStatus berisi
//      "cancel" → dibatalkan; "complet"/"approv"/"valid" → disetujui;
//      selain itu → menunggu validasi.
// 4. `conversionReport` TIDAK mengembalikan jumlah klik (SDK Shopee.Affiliate:
//    "Clicks and ConversionRate are always null" pada ringkasan). Karena itu
//    kolom "Klik website" di laporan ini SELALU berasal dari penghitung klik
//    anonim lokal XaJian (per tanggal + Sub-ID), bukan dari API Shopee.
// 5. Query `validatedReport` memang ada, tetapi butuh `validationId` yang
//    hanya tersedia di panel payout Shopee — jadi TIDAK diimplementasikan.
//    Semua angka komisi dari API diberi label "Belum tervalidasi".
// 6. Akses API TIDAK otomatis: dashboard Shopee ("My API") dapat menampilkan
//    "You currently do not have access to the Shopee Affiliate Open API
//    Platform. Please contact us to request access." Anes mungkin harus
//    mengajukan akses API dulu setelah website disetujui.
// 7. ShopeeFood TIDAK punya API publik — hasil pesanan makanan hanya bisa
//    masuk lewat impor CSV manual dari dashboard Shopee.
//
// ── Asumsi yang BELUM terverifikasi (tandai saat uji live pertama) ─────────
// - Nilai komisi diasumsikan dalam mata uang akun (Rupiah untuk akun Indonesia).
// - Batas tanggal laporan memakai tengah malam UTC.
// - Kode rate-limit GraphQL 10030 → percobaan ulang (dari klien produksi di atas).
//
// ── Batasan penyimpanan ────────────────────────────────────────────────────
// Semua state di sini in-memory mengikuti pola state yang sudah ada di Worker:
// kredensial, hasil impor CSV, dan hitungan klik website HILANG saat Worker
// restart/redeploy. Tidak ada KV/D1. Secret TIDAK PERNAH dikembalikan oleh
// endpoint mana pun dan tidak pernah ditulis ke log.

import { cleanSubId } from './affiliateLink.ts';

/** Endpoint Shopee Affiliate Open API untuk Indonesia (terverifikasi). */
export const SHOPEE_AFFILIATE_ENDPOINT_ID = 'https://open-api.affiliate.shopee.co.id/graphql';

/** Jendela laporan maksimal yang diizinkan API (hari). */
export const SHOPEE_REPORT_MAX_DAYS = 89;

/** Ukuran halaman conversionReport. */
export const SHOPEE_REPORT_PAGE_LIMIT = 100;

/** Batas halaman yang diambil dalam sekali tarik laporan (anti-runaway). */
export const SHOPEE_REPORT_MAX_PAGES = 20;

/** Batas impor CSV yang disimpan di memori. */
export const SHOPEE_CSV_MAX_IMPORTS = 10;
export const SHOPEE_CSV_MAX_ROWS = 5000;

/** Kode error GraphQL Shopee untuk rate limit (percobaan ulang). */
export const SHOPEE_RATE_LIMIT_CODE = 10030;

export interface ShopeeCredentials {
  appId: string;
  secret: string;
  endpoint: string;
}

export interface ShopeeStoredCredentials {
  appId: string;
  secret: string;
  endpoint: string;
  savedAt: string;
}

export interface ShopeeTestResult {
  ok: boolean;
  message: string;
  at: string;
}

export type ShopeeConversionStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';

export interface ShopeeConversionRow {
  conversionId: string;
  /** Waktu pembelian (ISO). */
  purchaseTime: string;
  /** Tanggal pembelian, YYYY-MM-DD (UTC). */
  date: string;
  /** Sub-ID dari utmContent; '' bila tidak ada. */
  subId: string;
  status: ShopeeConversionStatus;
  /** Komisi (mata uang akun; Rupiah untuk akun Indonesia). */
  commission: number;
  orderIds: string[];
  itemCount: number;
}

export interface ShopeeDailySubIdRow {
  date: string;
  subId: string;
  source: 'api' | 'csv' | 'website';
  orders: number;
  commission: number;
  /** Klik anonim yang dicatat website XaJian sendiri (bukan dari API Shopee). */
  websiteClicks: number;
  /** Label status untuk tabel: 'Belum tervalidasi' | 'Impor manual (CSV)' | '—'. */
  statusLabel: string;
}

export interface ShopeeReportTotals {
  apiOrders: number;
  apiCommission: number;
  csvOrders: number;
  csvCommission: number;
  websiteClicks: number;
  conversions: number;
}

export interface ShopeeCsvRow {
  date: string;
  subId: string;
  clicks: number;
  orders: number;
  commission: number;
  status: string;
}

export interface ShopeeCsvImport {
  id: string;
  fileName: string;
  importedAt: string;
  rows: ShopeeCsvRow[];
  failedRows: number;
  warnings: string[];
}

export interface ShopeeAdminState {
  credentials: ShopeeStoredCredentials | null;
  lastTest: ShopeeTestResult | null;
  csvImports: ShopeeCsvImport[];
  /** Hitungan klik anonim website per `${tanggal}|${subId}` (tanggal UTC). */
  websiteClicks: Record<string, number>;
}

export function createShopeeAdminState(): ShopeeAdminState {
  return { credentials: null, lastTest: null, csvImports: [], websiteClicks: {} };
}

export function maskAppId(appId: string): string {
  const clean = (appId || '').trim();
  if (clean.length <= 8) return clean ? `${clean.slice(0, 2)}••••` : '';
  return `${clean.slice(0, 4)}••••${clean.slice(-2)}`;
}

/** Endpoint harus https://open-api.affiliate.shopee.<wilayah>/graphql */
export function isValidShopeeEndpoint(raw: string): boolean {
  try {
    const url = new URL((raw || '').trim());
    return (
      url.protocol === 'https:' &&
      url.hostname.startsWith('open-api.affiliate.shopee.') &&
      url.pathname === '/graphql'
    );
  } catch {
    return false;
  }
}

/** Kunci penghitung klik website: `${tanggal}|${subId}`. */
export function websiteClickKey(date: string, subId: string): string {
  return `${date}|${cleanSubId(subId)}`;
}

/** Tanggal hari ini (UTC), YYYY-MM-DD. */
export function todayDateKey(at: Date = new Date()): string {
  return at.toISOString().slice(0, 10);
}

/** Tambah 1 hitungan klik website anonim untuk (tanggal, Sub-ID). */
export function countWebsiteClick(shopee: ShopeeAdminState, subId: string, at: Date = new Date()): void {
  const clean = cleanSubId(subId);
  if (!clean) return;
  const key = websiteClickKey(todayDateKey(at), clean);
  shopee.websiteClicks[key] = (shopee.websiteClicks[key] || 0) + 1;
}

// ── Signing & pemanggilan GraphQL (skema terverifikasi, lihat header) ─────

export class ShopeeApiError extends Error {
  code?: number;
  status?: number;

  constructor(message: string, code?: number, status?: number) {
    super(message);
    this.name = 'ShopeeApiError';
    this.code = code;
    this.status = status;
  }
}

async function sha256Hex(text: string): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new ShopeeApiError('WebCrypto tidak tersedia di runtime ini.');
  const buf = await subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

export interface ShopeeAuthHeader {
  timestamp: number;
  authorization: string;
}

/** Susun header Authorization dari App ID + Secret (secret tidak pernah dikirim). */
export async function buildShopeeAuth(
  appId: string,
  secret: string,
  payload: string
): Promise<ShopeeAuthHeader> {
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = await sha256Hex(`${appId}${timestamp}${payload}${secret}`);
  return {
    timestamp,
    authorization: `SHA256 Credential=${appId}, Timestamp=${timestamp}, Signature=${signature}`,
  };
}

interface ShopeeGraphqlEnvelope<T> {
  data?: T;
  errors?: Array<{ message?: string; extensions?: { code?: number } }>;
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Kirim satu query GraphQL ke Shopee Affiliate Open API.
 * Percobaan ulang otomatis untuk HTTP 429/5xx dan kode GraphQL 10030
 * (rate limit), maksimal 3 percobaan. Pesan error Shopee diteruskan apa adanya.
 */
export async function callShopeeGraphQL<T>(
  endpoint: string,
  appId: string,
  secret: string,
  query: string,
  opts: { timeoutMs?: number } = {}
): Promise<T> {
  const payload = JSON.stringify({ query });
  const timeoutMs = opts.timeoutMs ?? 20000;
  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const { authorization } = await buildShopeeAuth(appId, secret, payload);
    let res: Response;
    try {
      res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: authorization },
        body: payload,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      if (attempt < 3) {
        await sleep(1000 * 2 ** (attempt - 1));
        continue;
      }
      throw new ShopeeApiError(
        `Tidak bisa menghubungi API Shopee: ${lastError.message}. Periksa koneksi dan endpoint.`
      );
    }

    if ((res.status === 429 || res.status >= 500) && attempt < 3) {
      await sleep(1000 * 2 ** (attempt - 1));
      continue;
    }
    if (!res.ok) {
      throw new ShopeeApiError(`Shopee menjawab HTTP ${res.status}.`, undefined, res.status);
    }

    const body = (await res.json().catch(() => ({}))) as ShopeeGraphqlEnvelope<T>;
    const failure = body.errors?.[0];
    if (failure) {
      const code = failure.extensions?.code;
      if (code === SHOPEE_RATE_LIMIT_CODE && attempt < 3) {
        await sleep(1000 * 2 ** (attempt - 1));
        continue;
      }
      throw new ShopeeApiError(
        failure.message || 'Shopee mengembalikan error tanpa pesan.',
        code,
        res.status
      );
    }
    if (!body.data) {
      throw new ShopeeApiError('Shopee menjawab tanpa data.', undefined, res.status);
    }
    return body.data;
  }

  throw lastError ?? new ShopeeApiError('Gagal memanggil API Shopee.');
}

// ── Query conversionReport (bentuk terverifikasi, lihat header) ───────────

const CONVERSION_FIELDS = `conversionId clickTime purchaseTime conversionStatus totalCommission netCommission estimatedTotalCommission buyerType utmContent
  orders { orderId orderStatus items { itemId modelId itemName qty actualAmount refundAmount itemTotalCommission displayItemStatus fraudStatus } }`;

export function buildConversionReportQuery(
  purchaseTimeStart: number,
  purchaseTimeEnd: number,
  scrollId?: string | null
): string {
  const args = [
    `purchaseTimeStart: ${Math.floor(purchaseTimeStart)}`,
    `purchaseTimeEnd: ${Math.floor(purchaseTimeEnd)}`,
    `limit: ${SHOPEE_REPORT_PAGE_LIMIT}`,
  ];
  if (scrollId) args.push(`scrollId: ${JSON.stringify(scrollId)}`);
  return `{ conversionReport(${args.join(', ')}) { nodes { ${CONVERSION_FIELDS} } pageInfo { limit hasNextPage scrollId } } }`;
}

interface ShopeeConversionNodeRaw {
  conversionId?: number | string;
  clickTime?: number | string;
  purchaseTime?: number | string;
  conversionStatus?: string;
  totalCommission?: number | string;
  netCommission?: number | string;
  estimatedTotalCommission?: number | string;
  buyerType?: string;
  utmContent?: string;
  orders?: Array<{
    orderId?: string;
    orderStatus?: string | null;
    items?: Array<{
      itemId?: number | string;
      modelId?: number | string;
      itemName?: string;
      qty?: number | string;
      actualAmount?: number | string;
      refundAmount?: number | string;
      itemTotalCommission?: number | string;
      displayItemStatus?: string;
      fraudStatus?: string;
    }>;
  }>;
}

function toMoney(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed * 100) / 100 : 0;
}

function toIsoSeconds(value: unknown): string | null {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return null;
  return new Date(num * 1000).toISOString();
}

export function shopeeConversionStatus(node: ShopeeConversionNodeRaw): ShopeeConversionStatus {
  const orders = Array.isArray(node.orders) ? node.orders : [];
  const flaggedFraud = orders.some((order) =>
    (Array.isArray(order.items) ? order.items : []).some((item) =>
      /^fraud/i.test(String(item.fraudStatus ?? ''))
    )
  );
  if (flaggedFraud) return 'rejected';
  const raw = String(node.conversionStatus ?? '');
  if (/cancel/i.test(raw)) return 'cancelled';
  if (/complet|approv|valid/i.test(raw)) return 'approved';
  return 'pending';
}

export function normalizeShopeeConversion(node: ShopeeConversionNodeRaw): ShopeeConversionRow | null {
  const purchaseIso = toIsoSeconds(node.purchaseTime) ?? toIsoSeconds(node.clickTime);
  if (!purchaseIso) return null;
  const orders = Array.isArray(node.orders) ? node.orders : [];
  const items = orders.flatMap((order) => (Array.isArray(order.items) ? order.items : []));
  const itemsCommission = Math.round(
    items.reduce((sum, item) => sum + toMoney(item.itemTotalCommission), 0) * 100
  ) / 100;
  const commission =
    toMoney(node.netCommission) ||
    toMoney(node.totalCommission) ||
    toMoney(node.estimatedTotalCommission) ||
    itemsCommission;
  const orderIds = orders.map((o) => String(o.orderId ?? '')).filter(Boolean);
  return {
    conversionId: String(node.conversionId ?? orderIds.join(',') ?? ''),
    purchaseTime: purchaseIso,
    date: purchaseIso.slice(0, 10),
    subId: cleanSubId(String(node.utmContent ?? '')),
    status: shopeeConversionStatus(node),
    commission,
    orderIds,
    itemCount: items.length,
  };
}

interface ConversionReportPage {
  conversionReport?: {
    nodes?: ShopeeConversionNodeRaw[] | null;
    pageInfo?: { hasNextPage?: boolean; scrollId?: string | null };
  };
}

/** Tarik semua halaman conversionReport untuk rentang detik Unix (scrollId ~30 dtk). */
export async function fetchShopeeConversions(
  creds: ShopeeCredentials,
  purchaseTimeStart: number,
  purchaseTimeEnd: number
): Promise<ShopeeConversionRow[]> {
  const collected: ShopeeConversionRow[] = [];
  let scrollId: string | null = null;
  for (let page = 0; page < SHOPEE_REPORT_MAX_PAGES; page += 1) {
    const query = buildConversionReportQuery(purchaseTimeStart, purchaseTimeEnd, scrollId);
    const data = await callShopeeGraphQL<ConversionReportPage>(
      creds.endpoint,
      creds.appId,
      creds.secret,
      query
    );
    const report = data.conversionReport;
    const nodes = report?.nodes ?? [];
    for (const node of nodes) {
      const row = normalizeShopeeConversion(node);
      if (row) collected.push(row);
    }
    const info = report?.pageInfo;
    if (!info?.hasNextPage || !info.scrollId) break;
    scrollId = info.scrollId;
  }
  return collected;
}

// ── Rentang tanggal laporan ────────────────────────────────────────────────

export interface ReportRange {
  start: string;
  end: string;
  startSec: number;
  endSec: number;
}

/** Validasi YYYY-MM-DD, urutan, dan jendela maksimal 89 hari. Batas memakai tengah malam UTC. */
export function parseReportRange(start: string, end: string): ReportRange {
  const isoDate = /^\d{4}-\d{2}-\d{2}$/;
  if (!isoDate.test(start) || !isoDate.test(end)) {
    throw new Error('Rentang tanggal harus berformat YYYY-MM-DD.');
  }
  const startMs = Date.parse(`${start}T00:00:00Z`);
  const endMs = Date.parse(`${end}T00:00:00Z`);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) {
    throw new Error('Tanggal tidak valid.');
  }
  if (endMs < startMs) {
    throw new Error('Tanggal akhir tidak boleh sebelum tanggal awal.');
  }
  const days = Math.round((endMs - startMs) / 86400000) + 1;
  if (days > SHOPEE_REPORT_MAX_DAYS) {
    throw new Error(
      `Rentang maksimal ${SHOPEE_REPORT_MAX_DAYS} hari (API Shopee hanya melihat 3 bulan ke belakang).`
    );
  }
  return {
    start,
    end,
    startSec: Math.floor(startMs / 1000),
    endSec: Math.floor(endMs / 1000) + 86400 - 1,
  };
}

export function defaultReportRange(days = 30): { start: string; end: string } {
  const end = new Date();
  const start = new Date(Date.now() - (days - 1) * 86400000);
  return { start: start.toISOString().slice(0, 10), end: end.toISOString().slice(0, 10) };
}

// ── Agregasi laporan (API + CSV + klik website) ────────────────────────────

export interface AggregatedShopeeReport {
  daily: ShopeeDailySubIdRow[];
  totals: ShopeeReportTotals;
}

export function aggregateShopeeReport(
  apiRows: ShopeeConversionRow[],
  csvRows: ShopeeCsvRow[],
  websiteClicks: Record<string, number>
): AggregatedShopeeReport {
  const byKey = new Map<string, ShopeeDailySubIdRow>();
  const touch = (
    date: string,
    subId: string,
    source: 'api' | 'csv' | 'website',
    statusLabel: string
  ): ShopeeDailySubIdRow => {
    const key = `${source}|${date}|${subId}`;
    let row = byKey.get(key);
    if (!row) {
      row = {
        date,
        subId,
        source,
        orders: 0,
        commission: 0,
        websiteClicks: websiteClicks[websiteClickKey(date, subId)] || 0,
        statusLabel,
      };
      byKey.set(key, row);
    }
    return row;
  };

  for (const row of apiRows) {
    const agg = touch(row.date, row.subId, 'api', 'Belum tervalidasi');
    agg.orders += Math.max(1, row.orderIds.length);
    agg.commission = Math.round((agg.commission + row.commission) * 100) / 100;
  }
  for (const row of csvRows) {
    const agg = touch(row.date, row.subId, 'csv', 'Impor manual (CSV)');
    agg.orders += row.orders;
    agg.commission = Math.round((agg.commission + row.commission) * 100) / 100;
  }
  // Baris khusus klik website yang belum menghasilkan order tercatat.
  for (const [key, count] of Object.entries(websiteClicks)) {
    if (count <= 0) continue;
    const sep = key.indexOf('|');
    const date = key.slice(0, sep);
    const subId = key.slice(sep + 1);
    const hasData = [...byKey.keys()].some((k) => k.endsWith(`|${date}|${subId}`));
    if (!hasData) {
      const agg = touch(date, subId, 'website', '—');
      agg.websiteClicks = count;
    }
  }

  const daily = [...byKey.values()].sort((a, b) =>
    a.date === b.date
      ? a.subId.localeCompare(b.subId)
      : b.date.localeCompare(a.date)
  );
  const totals: ShopeeReportTotals = {
    apiOrders: 0,
    apiCommission: 0,
    csvOrders: 0,
    csvCommission: 0,
    websiteClicks: 0,
    conversions: apiRows.length,
  };
  // Klik website dihitung sekali per (tanggal, Sub-ID) — satu pasangan bisa
  // punya baris API dan CSV sekaligus, jadi jangan dijumlah per baris.
  const seenClickKeys = new Set<string>();
  for (const row of daily) {
    if (row.source === 'api') {
      totals.apiOrders += row.orders;
      totals.apiCommission = Math.round((totals.apiCommission + row.commission) * 100) / 100;
    } else if (row.source === 'csv') {
      totals.csvOrders += row.orders;
      totals.csvCommission = Math.round((totals.csvCommission + row.commission) * 100) / 100;
    }
    const clickKey = `${row.date}|${row.subId}`;
    if (!seenClickKeys.has(clickKey)) {
      seenClickKeys.add(clickKey);
      totals.websiteClicks += row.websiteClicks;
    }
  }
  return { daily, totals };
}

// ── Impor CSV manual (fallback ShopeeFood + laporan manual) ────────────────
//
// Format export dashboard Shopee (Click Report / Conversion Report) tidak
// didokumentasikan secara publik dan kolomnya bisa berbeda antar ekspor,
// jadi parser ini TOLERAN: kenali kolom dari nama header (Indonesia/Inggris),
// terima pemisah koma atau titik-koma, terima format angka Indonesia
// (1.234,56) maupun internasional, abaikan kolom tak dikenal, dan laporkan
// baris yang gagal. Satu baris = satu order bila ada kolom order id/komisi
// tanpa kolom jumlah order.

const CSV_DATE_HEADERS = new Set([
  'tanggal', 'date', 'purchasedate', 'purchase date', 'purchase_date', 'orderdate',
  'order date', 'order_date', 'waktu', 'purchasetime', 'purchase time', 'purchase_time',
  'tanggal pembelian', 'tanggal order',
]);
const CSV_SUBID_HEADERS = new Set([
  'subid', 'sub-id', 'sub_id', 'sub id', 'subid1', 'utmcontent', 'utm content',
  'utm_content', 'subid2', 'subid3',
]);
const CSV_CLICKS_HEADERS = new Set(['klik', 'clicks', 'click', 'jumlah klik', 'jumlahklik']);
const CSV_ORDERS_HEADERS = new Set([
  'orders', 'order', 'pesanan', 'jumlahorder', 'jumlah order', 'jumlahpesanan',
  'jumlah pesanan', 'totalorder', 'total order',
]);
const CSV_ORDER_ID_HEADERS = new Set(['orderid', 'order id', 'order_id', 'idorder', 'id order']);
const CSV_COMMISSION_HEADERS = new Set([
  'komisi', 'commission', 'grosscommissions', 'gross commissions', 'gross_commissions',
  'totalcommission', 'total commission', 'netcommission', 'net commission',
  'estimatedcommission', 'estimated commission', 'itemtotalcommission',
  'item total commission', 'komisi (rp)', 'commission (rp)', 'gross commission',
]);
const CSV_STATUS_HEADERS = new Set([
  'status', 'conversionstatus', 'conversion status', 'orderstatus', 'order status',
  'validationstatus', 'validation status',
]);

function normalizeHeader(raw: string): string {
  return raw.trim().toLowerCase().replace(/[_\s]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function compactHeader(raw: string): string {
  return normalizeHeader(raw).replace(/[^a-z0-9]/g, '');
}

function headerMatches(header: string, set: Set<string>): boolean {
  const n = normalizeHeader(header);
  const c = compactHeader(header);
  for (const candidate of set) {
    if (n === candidate || c === compactHeader(candidate)) return true;
  }
  return false;
}

function splitCsvLine(line: string, delimiter: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      out.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out.map((v) => v.trim().replace(/^"(.*)"$/, '$1'));
}

/** Terima Rp, pemisah ribuan, dan koma desimal ala Indonesia. */
export function parseCsvNumber(raw: string): number {
  let s = (raw || '').trim().replace(/^(rp|idr)\s*/i, '').replace(/\s/g, '');
  if (!s) return 0;
  const hasDot = s.includes('.');
  const hasComma = s.includes(',');
  if (hasDot && hasComma) {
    // 1.234,56 → ribuan ".", desimal ","
    s = s.replace(/\./g, '').replace(',', '.');
  } else if (hasComma && !hasDot) {
    const parts = s.split(',');
    // koma desimal bila tepat 2 digit di belakang koma terakhir, selain itu ribuan
    s = parts.length === 2 && parts[1].length === 2 ? s.replace(',', '.') : s.replace(/,/g, '');
  } else if (hasDot) {
    const parts = s.split('.');
    // titik ribuan bila tiap kelompok 3 digit; selain itu desimal
    const isThousands = parts.length > 1 && parts.slice(1).every((p) => p.length === 3);
    if (isThousands) s = s.replace(/\./g, '');
  }
  const num = Number(s);
  return Number.isFinite(num) ? num : 0;
}

function parseCsvDate(raw: string): string | null {
  const s = (raw || '').trim();
  if (!s) return null;
  // ISO: 2026-12-07 atau 2026-12-07T10:00:00
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  // DD/MM/YYYY atau DD-MM-YYYY
  const dmy = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/);
  if (dmy) {
    const dd = dmy[1].padStart(2, '0');
    const mm = dmy[2].padStart(2, '0');
    return `${dmy[3]}-${mm}-${dd}`;
  }
  const parsed = Date.parse(s);
  if (Number.isFinite(parsed)) return new Date(parsed).toISOString().slice(0, 10);
  return null;
}

export interface ParsedShopeeCsv {
  rows: ShopeeCsvRow[];
  failedRows: number;
  warnings: string[];
}

export function parseShopeeCsv(csvText: string): ParsedShopeeCsv {
  const warnings: string[] = [];
  const rows: ShopeeCsvRow[] = [];
  let failedRows = 0;
  const lines = (csvText || '').split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) {
    return { rows, failedRows: 0, warnings: ['File CSV kosong atau hanya berisi header.'] };
  }
  const headerLine = lines[0];
  const delimiter = (headerLine.match(/;/g) || []).length > (headerLine.match(/,/g) || []).length ? ';' : ',';
  const headers = splitCsvLine(headerLine, delimiter);

  const col = (set: Set<string>): number =>
    headers.findIndex((h) => headerMatches(h, set));
  const dateCol = col(CSV_DATE_HEADERS);
  const subIdCol = col(CSV_SUBID_HEADERS);
  const clicksCol = col(CSV_CLICKS_HEADERS);
  const ordersCol = col(CSV_ORDERS_HEADERS);
  const orderIdCol = col(CSV_ORDER_ID_HEADERS);
  const commissionCol = col(CSV_COMMISSION_HEADERS);
  const statusCol = col(CSV_STATUS_HEADERS);

  if (dateCol === -1) {
    warnings.push('Kolom tanggal tidak ditemukan di header — tidak ada baris yang bisa diimpor.');
    return { rows, failedRows: lines.length - 1, warnings };
  }
  if (subIdCol === -1) warnings.push('Kolom Sub-ID tidak ditemukan — semua baris dicatat tanpa Sub-ID.');
  if (ordersCol === -1 && orderIdCol === -1 && commissionCol === -1 && clicksCol === -1) {
    warnings.push(
      'Tidak ada kolom klik/order/komisi yang dikenali — baris hanya dihitung sebagai kunjungan tanggal.'
    );
  }

  for (let i = 1; i < lines.length && rows.length < SHOPEE_CSV_MAX_ROWS; i += 1) {
    const cells = splitCsvLine(lines[i], delimiter);
    const date = parseCsvDate(cells[dateCol] ?? '');
    if (!date) {
      failedRows += 1;
      continue;
    }
    const subId = subIdCol >= 0 ? cleanSubId(cells[subIdCol] ?? '') : '';
    const clicks = clicksCol >= 0 ? Math.max(0, Math.floor(parseCsvNumber(cells[clicksCol] ?? ''))) : 0;
    const commission = commissionCol >= 0 ? Math.max(0, parseCsvNumber(cells[commissionCol] ?? '')) : 0;
    let orders = 0;
    if (ordersCol >= 0) {
      orders = Math.max(0, Math.floor(parseCsvNumber(cells[ordersCol] ?? '')));
    } else if (orderIdCol >= 0 && (cells[orderIdCol] ?? '').trim()) {
      orders = 1;
    } else if (commission > 0) {
      orders = 1;
    }
    const status = statusCol >= 0 ? (cells[statusCol] ?? '').trim().slice(0, 40) : '';
    rows.push({ date, subId, clicks, orders, commission, status });
  }
  if (lines.length - 1 > rows.length + failedRows) {
    warnings.push(`Dibatasi ${SHOPEE_CSV_MAX_ROWS} baris per impor — sisa baris diabaikan.`);
  }
  return { rows, failedRows, warnings };
}

// ── Handler admin (agnostik framework; worker.ts & server.ts menipiskan) ───

export interface ShopeeHandlerResult {
  status: number;
  data: Record<string, unknown>;
}

function publicStatus(shopee: ShopeeAdminState): Record<string, unknown> {
  return {
    configured: Boolean(shopee.credentials),
    appIdMasked: shopee.credentials ? maskAppId(shopee.credentials.appId) : null,
    endpoint: shopee.credentials?.endpoint ?? SHOPEE_AFFILIATE_ENDPOINT_ID,
    lastTest: shopee.lastTest,
    csvImportCount: shopee.csvImports.length,
    csvRowCount: shopee.csvImports.reduce((sum, imp) => sum + imp.rows.length, 0),
  };
}

/**
 * Simpan kredensial (admin only). App ID + Secret kosong = hapus kredensial.
 * Secret TIDAK PERNAH dikembalikan. Kredensial hanya di memori — hilang saat
 * Worker restart/redeploy.
 */
export function saveShopeeCredentials(
  shopee: ShopeeAdminState,
  body: unknown
): ShopeeHandlerResult {
  const raw = (body || {}) as { appId?: string; secret?: string; endpoint?: string };
  const appId = typeof raw.appId === 'string' ? raw.appId.trim() : '';
  const secret = typeof raw.secret === 'string' ? raw.secret.trim() : '';
  const endpoint = typeof raw.endpoint === 'string' && raw.endpoint.trim()
    ? raw.endpoint.trim()
    : SHOPEE_AFFILIATE_ENDPOINT_ID;

  if (!appId && !secret) {
    shopee.credentials = null;
    shopee.lastTest = null;
    return { status: 200, data: { ok: true, cleared: true, ...publicStatus(shopee) } };
  }
  if (!appId) return { status: 400, data: { error: 'App ID wajib diisi.' } };
  if (!secret) return { status: 400, data: { error: 'Secret wajib diisi.' } };
  if (secret.length < 8) {
    return { status: 400, data: { error: 'Secret terlalu pendek — periksa kembali Secret dari dashboard Shopee.' } };
  }
  if (!isValidShopeeEndpoint(endpoint)) {
    return {
      status: 400,
      data: { error: 'Endpoint tidak valid. Pakai https://open-api.affiliate.shopee.co.id/graphql' },
    };
  }
  shopee.credentials = { appId, secret, endpoint, savedAt: new Date().toISOString() };
  shopee.lastTest = null;
  return { status: 200, data: { ok: true, ...publicStatus(shopee) } };
}

export function getShopeeStatus(shopee: ShopeeAdminState): ShopeeHandlerResult {
  return { status: 200, data: { ok: true, ...publicStatus(shopee) } };
}

/**
 * Uji koneksi dengan query laporan ringan: conversionReport 24 jam terakhir,
 * limit 1. Sukses = kredensial & akses API valid; gagal = pesan Shopee apa adanya.
 */
export async function testShopeeConnection(shopee: ShopeeAdminState): Promise<ShopeeHandlerResult> {
  if (!shopee.credentials) {
    return { status: 400, data: { ok: false, error: 'Kredensial API belum disimpan.' } };
  }
  const { appId, secret, endpoint } = shopee.credentials;
  const endSec = Math.floor(Date.now() / 1000);
  const startSec = endSec - 86400;
  try {
    const query = buildConversionReportQuery(startSec, endSec);
    const data = await callShopeeGraphQL<{ conversionReport?: { nodes?: unknown[] | null } }>(
      endpoint,
      appId,
      secret,
      query,
      { timeoutMs: 20000 }
    );
    const count = data.conversionReport?.nodes?.length ?? 0;
    shopee.lastTest = {
      ok: true,
      message: `Koneksi berhasil. Laporan 24 jam terakhir dapat dibaca (${count} konversi pada halaman pertama).`,
      at: new Date().toISOString(),
    };
    return { status: 200, data: { ok: true, ...publicStatus(shopee) } };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Uji koneksi gagal.';
    shopee.lastTest = { ok: false, message, at: new Date().toISOString() };
    return { status: 502, data: { ok: false, error: message, ...publicStatus(shopee) } };
  }
}

/**
 * Laporan per (tanggal, Sub-ID). Bila kredensial belum ada, bagian API
 * dikembalikan kosong (configured: false) tapi data CSV + klik website tetap
 * tampil. Bila panggilan API gagal, error dicantumkan di api.error dan data
 * CSV tetap dikembalikan — bukan gagal total.
 */
export async function getShopeeReport(
  shopee: ShopeeAdminState,
  start: string,
  end: string
): Promise<ShopeeHandlerResult> {
  let range: ReportRange;
  try {
    range = parseReportRange(start, end);
  } catch (err) {
    return { status: 400, data: { error: err instanceof Error ? err.message : 'Rentang tanggal tidak valid.' } };
  }

  const csvRows = shopee.csvImports
    .flatMap((imp) => imp.rows)
    .filter((row) => row.date >= range.start && row.date <= range.end);

  let apiRows: ShopeeConversionRow[] = [];
  let apiError: string | null = null;
  let apiFetchedAt: string | null = null;
  if (shopee.credentials) {
    try {
      apiRows = await fetchShopeeConversions(shopee.credentials, range.startSec, range.endSec);
      apiFetchedAt = new Date().toISOString();
    } catch (err) {
      apiError = err instanceof Error ? err.message : 'Gagal memanggil API Shopee.';
    }
  }

  const aggregated = aggregateShopeeReport(apiRows, csvRows, shopee.websiteClicks);
  return {
    status: 200,
    data: {
      ok: true,
      range: { start: range.start, end: range.end },
      validated: false,
      api: {
        configured: Boolean(shopee.credentials),
        error: apiError,
        fetchedAt: apiFetchedAt,
        conversions: apiRows.length,
      },
      daily: aggregated.daily,
      totals: aggregated.totals,
    },
  };
}

export function importShopeeCsvData(
  shopee: ShopeeAdminState,
  body: unknown
): ShopeeHandlerResult {
  const raw = (body || {}) as { fileName?: string; csvText?: string };
  const csvText = typeof raw.csvText === 'string' ? raw.csvText : '';
  if (!csvText.trim()) {
    return { status: 400, data: { error: 'Tempel isi CSV atau unggah file CSV terlebih dahulu.' } };
  }
  if (csvText.length > 2_000_000) {
    return { status: 400, data: { error: 'File CSV terlalu besar (maksimal ±2 MB teks).' } };
  }
  const parsed = parseShopeeCsv(csvText);
  if (parsed.rows.length === 0) {
    return {
      status: 400,
      data: {
        error: 'Tidak ada baris yang bisa diimpor dari CSV ini.',
        failedRows: parsed.failedRows,
        warnings: parsed.warnings,
      },
    };
  }
  const imported: ShopeeCsvImport = {
    id: `csv-${Date.now().toString(36)}`,
    fileName: typeof raw.fileName === 'string' && raw.fileName.trim()
      ? raw.fileName.trim().slice(0, 120)
      : 'impor-manual.csv',
    importedAt: new Date().toISOString(),
    rows: parsed.rows,
    failedRows: parsed.failedRows,
    warnings: parsed.warnings,
  };
  shopee.csvImports.unshift(imported);
  if (shopee.csvImports.length > SHOPEE_CSV_MAX_IMPORTS) {
    shopee.csvImports.length = SHOPEE_CSV_MAX_IMPORTS;
  }
  return {
    status: 200,
    data: {
      ok: true,
      import: {
        id: imported.id,
        fileName: imported.fileName,
        importedAt: imported.importedAt,
        rowsAccepted: imported.rows.length,
        failedRows: imported.failedRows,
        warnings: imported.warnings,
      },
      imports: shopee.csvImports.map((imp) => ({
        id: imp.id,
        fileName: imp.fileName,
        importedAt: imp.importedAt,
        rowsAccepted: imp.rows.length,
        failedRows: imp.failedRows,
        warnings: imp.warnings,
      })),
    },
  };
}

export function listShopeeImports(shopee: ShopeeAdminState): ShopeeHandlerResult {
  return {
    status: 200,
    data: {
      ok: true,
      imports: shopee.csvImports.map((imp) => ({
        id: imp.id,
        fileName: imp.fileName,
        importedAt: imp.importedAt,
        rowsAccepted: imp.rows.length,
        failedRows: imp.failedRows,
        warnings: imp.warnings,
        rows: imp.rows,
      })),
    },
  };
}

export function deleteShopeeImport(shopee: ShopeeAdminState, id: string): ShopeeHandlerResult {
  const idx = shopee.csvImports.findIndex((imp) => imp.id === id);
  if (idx === -1) return { status: 404, data: { error: 'Data impor tidak ditemukan.' } };
  shopee.csvImports.splice(idx, 1);
  return { status: 200, data: { ok: true, imports: listShopeeImports(shopee).data.imports } };
}
