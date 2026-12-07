export type AdPlatform = 'facebook_ads' | 'google_ads' | 'tiktok_ads' | 'organic';

export type ReportPeriod = 'harian' | 'mingguan' | 'bulanan';

export type MealSlot = 'Sarapan' | 'Makan Siang' | 'Ngopi Sore' | 'Makan Malam';

export interface PromoMenu {
  id: string;
  merchant: string;
  menuName: string;
  category: 'Makanan Berat' | 'Kopi & Minuman' | 'Camilan Viral' | 'Hemat Tanggal Tua';
  city: 'Jakarta Selatan' | 'Bandung' | 'Surabaya' | 'Yogyakarta' | 'Medan';
  mealSlot: MealSlot;
  originalPrice: number;
  promoPrice: number;
  shopeeVoucherCode: string;
  voucherLabel: string;
  freeDeliveryMin: number;
  competitorPrice: number;
  competitorPlatform: string;
  commissionRate: number; // e.g., 0.08 = 8%
  estimatedCommission: number;
  rating: number;
  dailyOrders: number;
  imageUrl: string;
  affiliateBaseUrl: string;
  subIdDefault: string;
  isTrending: boolean;
}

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
  cookieExpiresAt: string;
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

export interface CookieStatus {
  active: boolean;
  cookieName: string;
  affRef: string | null;
  sourcePlatform: AdPlatform | null;
  subId: string | null;
  setAt: string | null;
  expiresAt: string | null;
  remainingHours: number;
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
  clicks: ClickEvent[];
  campaigns: AdCampaign[];
  optimizedLinks: OptimizedLink[];
  crmLeads: CrmLead[];
  notifications: RealtimeNotification[];
  reports: Record<ReportPeriod, PeriodReportPoint[]>;
  ga4MeasurementId: string;
}
