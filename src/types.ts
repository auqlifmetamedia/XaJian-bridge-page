export type AdPlatform = 'facebook_ads' | 'google_ads' | 'tiktok_ads' | 'organic';

export type ReportPeriod = 'harian' | 'mingguan' | 'bulanan';

export type MealSlot = 'Sarapan' | 'Makan Siang' | 'Ngopi Sore' | 'Makan Malam';

/**
 * Rekomendasi menu yang jujur: hanya merchant, nama menu, kategori, kota, dan
 * waktu makan. TIDAK ada harga, diskon, kode voucher, rating, jumlah terjual,
 * harga kompetitor, atau komisi — semua itu karangan sebelum perbaikan S&K
 * dan tidak boleh ditampilkan sebagai fakta. Tautan keluar tidak disimpan di
 * sini; tautan asli hanya ada pada artikel yang dipublish admin.
 */
export interface PromoMenu {
  id: string;
  merchant: string;
  menuName: string;
  category: 'Makanan Berat' | 'Kopi & Minuman' | 'Camilan Viral' | 'Hemat Tanggal Tua';
  city: 'Jakarta Selatan' | 'Bandung' | 'Surabaya' | 'Yogyakarta' | 'Medan';
  mealSlot: MealSlot;
  imageUrl: string;
  subIdDefault: string;
  isTrending: boolean;
  /** Tautan Shopee asli (dari aplikasi Shopee) untuk kartu ini. Kosong = belum dipasang — kartu tidak menampilkan tombol "Cek Promo". */
  affiliateUrl?: string;
}

export type ArticleStatus = 'draft' | 'published';

export type RecommendationCategory = PromoMenu['category'];

/**
 * Rekomendasi & promo terbaru — BERBEDA dari artikel. Kartu ringkas: merchant,
 * menu/promo, info singkat, kota referensi, dan satu tombol "Cek Promo" yang
 * membuka tautan Shopee asli di tab baru. `affiliateUrl` WAJIB tautan Shopee
 * asli yang disalin dari aplikasi Shopee (divalidasi server & client).
 *
 * Soal cabang terdekat: tautan ini menunjuk ke SATU resto (mis. Mie Gacoan
 * Kemang). Saat pengunjung mengklik, aplikasi Shopee yang menampilkan cabang
 * terdekat dari lokasi pengunjung — bukan situs ini. Jadi kartu cukup menulis
 * kota/cabang referensi; pengunjung di luar kota tetap diarahkan aplikasi ke
 * cabang terdekat resto yang sama (berlaku untuk resto nasional bercabang banyak).
 *
 * TIDAK ada harga, diskon, kode voucher, rating, atau jumlah terjual di sini —
 * semua itu hanya boleh dicek di aplikasi saat pengunjung mengklik.
 */
export interface Recommendation {
  id: string;
  merchant: string;
  /** Cabang referensi, mis. "Kemang". Opsional. */
  branch?: string;
  menuName: string;
  /** Info singkat padat, mis. "Paket berdua, gratis 2 es teh". Opsional, maks. 200 karakter. */
  info?: string;
  category: RecommendationCategory;
  /** Kota referensi — OPSIONAL, boleh kosong. Resto di sini berskala nasional dan kartu tidak menampilkan kota/cabang. */
  city: string;
  mealSlot?: MealSlot;
  affiliateUrl: string;
  subId?: string;
  imageUrl?: string;
  status: ArticleStatus;
  clicks: number;
  createdAt: string;
  updatedAt: string;
}

export interface RecommendationInput {
  id?: string;
  merchant: string;
  branch?: string;
  menuName: string;
  info?: string;
  category?: RecommendationCategory;
  city: string;
  mealSlot?: MealSlot;
  affiliateUrl: string;
  subId?: string;
  imageUrl?: string;
  status: ArticleStatus;
  complianceConfirmed: boolean;
}

/**
 * Artikel yang dipublish admin. `affiliateUrl` WAJIB tautan Shopee asli yang
 * disalin dari aplikasi Shopee (divalidasi server & client, lihat
 * src/utils/affiliateLink.ts). `clicks` hanya hitungan klik anonim.
 * `subId` (opsional) HANYA label pencocokan laporan — bukan bagian dari
 * tautan dan tidak pernah mengubah tautan yang ditempel admin.
 */
export interface PublishedArticle {
  id: string;
  title: string;
  excerpt: string;
  body: string;
  affiliateUrl: string;
  merchant: string;
  subId?: string;
  /** URL gambar sampul artikel (opsional). Hanya path relatif situs, mis. "/images/seindonesia-b1g1.jpg". */
  imageUrl?: string;
  /** Kategori URL artikel, mis. "promo". URL publik: /{category}/{slug}. */
  category?: string;
  /** Slug URL artikel, mis. "seindonesia-buy-1-get-1". Stabil setelah dibuat. */
  slug?: string;
  status: ArticleStatus;
  clicks: number;
  createdAt: string;
  updatedAt: string;
}

export interface ArticleInput {
  id?: string;
  title: string;
  excerpt: string;
  body: string;
  affiliateUrl: string;
  merchant: string;
  subId?: string;
  /** Kosong/undefined = jangan ubah gambar yang sudah ada (saat edit). */
  imageUrl?: string;
  /** Kosong = "promo". */
  category?: string;
  /** Kosong = dibuat otomatis dari judul. */
  slug?: string;
  status: ArticleStatus;
  complianceConfirmed: boolean;
}

/**
 * Klik anonim pada rekomendasi/tautan. XaJian TIDAK menanam cookie atribusi
 * sendiri dan TIDAK mensimulasikan konversi/komisi (S&K Pasal 6.4). Atribusi
 * ditangani oleh Shopee saat pengunjung mengklik tautan asli secara sukarela.
 * `converted`, `orderValue`, dan `commissionEarned` dipertahankan demi
 * kompatibilitas dasbor, namun selalu 0/false pada data baru.
 */
export interface ClickEvent {
  id: string;
  timestamp: string;
  menuId: string;
  menuName: string;
  merchant: string;
  platform: AdPlatform;
  campaignName: string;
  subId: string;
  city: string;
  converted: boolean;
  orderValue: number;
  commissionEarned: number;
}

export interface AdCampaign {
  id: string;
  name: string;
  platform: Exclude<AdPlatform, 'organic'>;
  status: 'Aktif' | 'Dijeda';
  dailyBudget: number;
  spend: number;
  impressions: number;
  clicks: number;
  conversions: number;
  revenue: number;
  commission: number;
  currentBidCpc: number;
  targetRoas: number;
  aiAutoBid: boolean;
  lastAiAction: string;
  optimizedUrl: string;
}

export interface AiBidRecommendation {
  campaignId: string;
  campaignName: string;
  platform: string;
  action: 'Naikkan Bid' | 'Turunkan Bid' | 'Pertahankan' | 'Alihkan Anggaran';
  recommendedBidCpc: number;
  recommendedDailyBudget: number;
  expectedConversionLiftPct: number;
  rationale: string;
  applied?: boolean;
}

export interface OptimizedLink {
  id: string;
  slug: string;
  shortUrl: string;
  /** Tautan Shopee asli dari admin; '' berarti belum ada tautan (jangan ditampilkan sebagai tautan aktif). */
  destinationUrl: string;
  merchant: string;
  platform: Exclude<AdPlatform, 'organic'>;
  campaignTag: string;
  subId: string;
  predictedLiftPct: number;
  clicks: number;
  conversions: number;
  createdAt: string;
}

export interface CrmLead {
  id: string;
  name: string;
  phoneMasked: string;
  city: string;
  sourcePlatform: AdPlatform;
  segment: 'Pemburu Diskon' | 'Pelanggan Harian' | 'High-Value Foodie';
  cookieActive: boolean;
  cookieDaysLeft: number;
  ordersCount: number;
  totalSpent: number;
  favoriteCategory: string;
  syncedAt: string;
  crmStatus: 'Tersinkronisasi' | 'Perlu Retargeting';
}

export interface RealtimeNotification {
  id: string;
  type: 'new_voucher' | 'transaction_success';
  title: string;
  message: string;
  platform?: AdPlatform;
  amount?: number;
  voucherCode?: string;
  timestamp: string;
  read: boolean;
}

export interface PeriodReportPoint {
  label: string;
  clicks: number;
  conversions: number;
  adSpend: number;
  grossSales: number;
  commission: number;
}

export interface GeneratedTrendContent {
  trendSummary: string;
  detectedKeywords: string[];
  article: {
    title: string;
    metaDescription: string;
    intro: string;
    sections: Array<{ heading: string; body: string }>;
    ctaText: string;
  };
  ugcVideo: {
    title: string;
    durationSec: number;
    hook3Sec: string;
    voiceoverScript: string;
    textOverlays: string[];
    shots: Array<{ timeRange: string; visual: string; audio: string }>;
    captionAndHashtags: string;
  };
  groundingSources: Array<{ title: string; uri: string }>;
}

export interface AppStatePayload {
  promos: PromoMenu[];
  articles: PublishedArticle[];
  recommendations: Recommendation[];
  clicks: ClickEvent[];
  campaigns: AdCampaign[];
  optimizedLinks: OptimizedLink[];
  crmLeads: CrmLead[];
  notifications: RealtimeNotification[];
  reports: Record<ReportPeriod, PeriodReportPoint[]>;
  ga4MeasurementId: string;
}
