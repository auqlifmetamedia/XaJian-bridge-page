import { useState } from 'react';
import { AlertTriangle, Bot, Check, Copy, ExternalLink, Link2, RefreshCw, SlidersHorizontal, Zap } from 'lucide-react';
import type { AdCampaign, AdPlatform, AiBidRecommendation, OptimizedLink, PromoMenu } from '../types';
import { safeFetchJson } from '../utils/api';
import { isShopeeAffiliateUrl } from '../utils/affiliateLink';
import { formatNumberId, formatPlatformLabel, formatRupiah } from '../utils/format';
import { trackGa4Event } from '../utils/ga4';

interface AdsBiddingViewProps {
  adminToken: string;
  onSessionExpired: () => void;
  campaigns: AdCampaign[];
  promos: PromoMenu[];
  optimizedLinks: OptimizedLink[];
  onToggleAutoBid: (campaignId: string) => Promise<void>;
  onApplyBid: (rec: AiBidRecommendation) => Promise<void>;
  onCreateOptimizedLink: (payload: {
    menuId: string;
    platform: Exclude<AdPlatform, 'organic'>;
    campaignTag: string;
    subId: string;
    destinationUrl: string;
  }) => Promise<OptimizedLink>;
}

export function AdsBiddingView({
  adminToken,
  onSessionExpired,
  campaigns,
  promos,
  optimizedLinks,
  onToggleAutoBid,
  onApplyBid,
  onCreateOptimizedLink,
}: AdsBiddingViewProps) {
  const [optimizingAi, setOptimizingAi] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [recommendations, setRecommendations] = useState<AiBidRecommendation[]>([]);

  // Link Optimizer Form
  const [selectedMenuId, setSelectedMenuId] = useState(promos[0]?.id || '');
  const [linkPlatform, setLinkPlatform] = useState<Exclude<AdPlatform, 'organic'>>('tiktok_ads');
  const [campaignTag, setCampaignTag] = useState('gajian_makan_siang');
  const [subId, setSubId] = useState('tt_creator_jaksel');
  const [destinationUrl, setDestinationUrl] = useState('');
  const [linkError, setLinkError] = useState<string | null>(null);
  const [creatingLink, setCreatingLink] = useState(false);
  const [copiedSlug, setCopiedSlug] = useState<string | null>(null);

  const handleAnalyzeBidding = async () => {
    setOptimizingAi(true);
    setAiError(null);
    try {
      const { ok, status, data } = await safeFetchJson<{
        recommendations?: AiBidRecommendation[];
        error?: string;
      }>('/api/ai/optimize-bidding', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
      });
      if (status === 401) {
        onSessionExpired();
        return;
      }
      if (!ok) {
        throw new Error(data.error || 'Gagal menjalankan analisis bidding AI.');
      }
      setRecommendations(data.recommendations || []);
      trackGa4Event('ai_bidding_analysis_run', { campaigns_count: campaigns.length });
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Terjadi kendala pada AI Bidding.');
    } finally {
      setOptimizingAi(false);
    }
  };

  const handleApplyRecommendation = async (rec: AiBidRecommendation) => {
    await onApplyBid(rec);
    setRecommendations((prev) =>
      prev.map((item) => (item.campaignId === rec.campaignId ? { ...item, applied: true } : item))
    );
    trackGa4Event('ai_bidding_applied', { campaign_id: rec.campaignId, new_bid: rec.recommendedBidCpc });
  };

  const handleBuildLink = async (e: React.FormEvent) => {
    e.preventDefault();
    setLinkError(null);
    if (!isShopeeAffiliateUrl(destinationUrl)) {
      setLinkError('Tempel tautan Shopee asli dari aplikasi Shopee (shopee.co.id / shope.ee). Tautan ke platform lain tidak diizinkan.');
      return;
    }
    setCreatingLink(true);
    try {
      const created = await onCreateOptimizedLink({
        menuId: selectedMenuId || promos[0]?.id || '',
        platform: linkPlatform,
        campaignTag,
        subId,
        destinationUrl: destinationUrl.trim(),
      });
      trackGa4Event('optimized_link_created', { platform: linkPlatform, slug: created.slug });
    } catch (err) {
      setLinkError(err instanceof Error ? err.message : 'Gagal membuat link teroptimasi.');
    } finally {
      setCreatingLink(false);
    }
  };

  const handleCopyShortUrl = async (shortUrl: string, id: string) => {
    const fullUrl = `${window.location.origin}${shortUrl}`;
    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopiedSlug(id);
      setTimeout(() => setCopiedSlug((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      setCopiedSlug(id);
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            Pusat Iklan Lintas Platform &amp; Bidding AI
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Kelola performa Facebook Ads, Google Ads, dan TikTok Ads secara terpusat dengan optimasi link &amp; bidding otomatis.
          </p>
        </div>

        <button
          type="button"
          onClick={handleAnalyzeBidding}
          disabled={optimizingAi}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#EE4D2D] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[#D73E1F] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
        >
          {optimizingAi ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Bot className="h-4 w-4" />}
          <span>{optimizingAi ? 'Menganalisis Bid AI...' : 'Optimasi Bidding Berbasis AI'}</span>
        </button>
      </div>

      {/* Peringatan S&K: iklan berbayar ke tautan afiliasi (Pasal 6.2(f) & 6.3(n)) */}
      <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-5 py-4">
        <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
        <div className="text-xs leading-relaxed text-amber-900">
          <p className="font-bold">Perhatian sebelum beriklan (S&amp;K Pasal 6.2(f) &amp; 6.3(n))</p>
          <p className="mt-1">
            Iklan berbayar yang mengarah ke tautan Shopee membutuhkan persetujuan Shopee
            terlebih dahulu — transaksi dari iklan tanpa persetujuan tersebut tidak memenuhi
            syarat. Jangan membuat copy iklan yang clickbait atau menyesatkan hanya untuk
            mendapat klik, dan jangan memakai masking atau mass blast untuk menyebar tautan.
          </p>
        </div>
      </div>

      {/* Unified Cross-Platform Ad Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {campaigns.map((camp) => {
          const ctr = camp.impressions > 0 ? ((camp.clicks / camp.impressions) * 100).toFixed(2) : '0.00';
          const actualCommissionRoas = camp.spend > 0 ? (camp.commission / camp.spend).toFixed(2) : '0.00';

          return (
            <div key={camp.id} className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-6 space-y-5">
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-bold text-[#EE4D2D]">{formatPlatformLabel(camp.platform)}</span>
                  <span className="font-medium text-slate-500">{camp.status}</span>
                </div>

                <h2 className="text-base font-bold text-slate-900 leading-snug">{camp.name}</h2>

                <div className="grid grid-cols-2 gap-3 border-y border-slate-100 py-3 text-xs">
                  <div>
                    <div className="text-slate-500">Biaya Terpakai</div>
                    <div className="mt-0.5 font-mono font-bold text-slate-900 tabular-nums">{formatRupiah(camp.spend)}</div>
                  </div>
                  <div>
                    <div className="text-slate-500">Komisi</div>
                    <div className="mt-0.5 font-mono font-bold text-emerald-700 tabular-nums">{formatRupiah(camp.commission)}</div>
                  </div>
                  <div>
                    <div className="text-slate-500">CTR / Konversi</div>
                    <div className="mt-0.5 font-mono font-semibold text-slate-900 tabular-nums">
                      {ctr}% · {formatNumberId(camp.conversions)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">ROAS Komisi</div>
                    <div className="mt-0.5 font-mono font-bold text-[#EE4D2D] tabular-nums">{actualCommissionRoas}x</div>
                  </div>
                </div>

                <div className="text-xs text-slate-600 leading-relaxed">
                  <span className="font-semibold text-slate-800">Log AI: </span>
                  {camp.lastAiAction}
                </div>
              </div>

              <div className="flex items-center justify-between gap-3 pt-2 border-t border-slate-100">
                <div className="text-xs font-mono tabular-nums text-slate-700">
                  Bid CPC: <span className="font-bold text-slate-900">{formatRupiah(camp.currentBidCpc)}</span>
                </div>

                <button
                  type="button"
                  onClick={() => onToggleAutoBid(camp.id)}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    camp.aiAutoBid
                      ? 'bg-[#FFF4F1] text-[#EE4D2D] border border-[#EE4D2D]/30'
                      : 'bg-slate-100 text-slate-700 border border-slate-200'
                  }`}
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  <span>{camp.aiAutoBid ? 'AI Auto-Bid Aktif' : 'Mode Manual'}</span>
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* AI Bidding Recommendations Output */}
      {aiError && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-5 py-4 text-xs text-red-800">
          {aiError}
        </div>
      )}

      {recommendations.length > 0 && (
        <section className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-bold text-slate-900">Rekomendasi Penyesuaian Bid AI (Gemini)</h2>
              <p className="text-xs text-slate-500">Dioptimalkan untuk jam puncak pesanan kuliner Indonesia (11.00–13.30 &amp; 18.00–20.30 WIB).</p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {recommendations.map((rec) => (
              <div key={rec.campaignId} className="flex flex-col justify-between rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-[#EE4D2D]">{rec.action}</span>
                    <span className="font-mono font-semibold text-emerald-700 tabular-nums">
                      +{rec.expectedConversionLiftPct}% Konversi
                    </span>
                  </div>
                  <h3 className="text-sm font-bold text-slate-900">{rec.campaignName}</h3>
                  <p className="text-xs text-slate-600 leading-relaxed">{rec.rationale}</p>
                  <div className="grid grid-cols-2 gap-2 pt-2 text-xs font-mono tabular-nums">
                    <div>
                      <span className="text-slate-500 font-sans block">Saran CPC</span>
                      <span className="font-bold text-slate-900">{formatRupiah(rec.recommendedBidCpc)}</span>
                    </div>
                    <div>
                      <span className="text-slate-500 font-sans block">Budget Harian</span>
                      <span className="font-bold text-slate-900">{formatRupiah(rec.recommendedDailyBudget)}</span>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={rec.applied}
                  onClick={() => handleApplyRecommendation(rec)}
                  className="w-full rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:bg-emerald-700 transition-colors"
                >
                  {rec.applied ? 'Bid Diterapkan' : 'Terapkan ke Kampanye'}
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Auto-Link & SubID Optimizer */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <form onSubmit={handleBuildLink} className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-6 space-y-4">
          <div className="flex items-center gap-2">
            <Link2 className="h-5 w-5 text-[#EE4D2D]" />
            <h2 className="text-base font-bold text-slate-900">Optimasi Link Otomatis</h2>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            Suntikkan parameter UTM dan SubID pelacakan iklan secara otomatis. Klik pada
            link tercatat anonim — XaJian tidak menanam cookie atribusi sendiri.
          </p>

          <div className="space-y-3 text-xs">
            <label className="block space-y-1">
              <span className="font-semibold text-slate-700">Pilih Menu Merchant</span>
              <select
                value={selectedMenuId}
                onChange={(e) => setSelectedMenuId(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-slate-900 focus:border-[#EE4D2D] focus:bg-white focus:outline-none"
              >
                {promos.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.merchant} — {p.menuName}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1">
              <span className="font-semibold text-slate-700">Tautan Shopee asli (dari aplikasi Shopee) *</span>
              <input
                type="url"
                required
                value={destinationUrl}
                onChange={(e) => setDestinationUrl(e.target.value)}
                placeholder="https://shope.ee/... atau https://shopee.co.id/..."
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-slate-900 focus:border-[#EE4D2D] focus:bg-white focus:outline-none"
              />
              <span className="text-slate-500">
                Hanya tautan Shopee yang diterima; tautan ke platform e-commerce lain ditolak (Pasal 7.2(e)).
              </span>
            </label>

            <label className="block space-y-1">
              <span className="font-semibold text-slate-700">Platform Iklan</span>
              <select
                value={linkPlatform}
                onChange={(e) => setLinkPlatform(e.target.value as Exclude<AdPlatform, 'organic'>)}
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-slate-900 focus:border-[#EE4D2D] focus:bg-white focus:outline-none"
              >
                <option value="tiktok_ads">TikTok Ads</option>
                <option value="facebook_ads">Facebook &amp; Instagram Ads</option>
                <option value="google_ads">Google Search / Display Ads</option>
              </select>
            </label>

            <div className="grid grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="font-semibold text-slate-700">Nama Kampanye</span>
                <input
                  type="text"
                  required
                  value={campaignTag}
                  onChange={(e) => setCampaignTag(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-slate-900 focus:border-[#EE4D2D] focus:bg-white focus:outline-none"
                />
              </label>

              <label className="block space-y-1">
                <span className="font-semibold text-slate-700">SubID Pelacakan</span>
                <input
                  type="text"
                  required
                  value={subId}
                  onChange={(e) => setSubId(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-slate-900 focus:border-[#EE4D2D] focus:bg-white focus:outline-none"
                />
              </label>
            </div>
          </div>

          {linkError && (
            <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800">{linkError}</div>
          )}

          <button
            type="submit"
            disabled={creatingLink}
            className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#EE4D2D] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#D73E1F] disabled:opacity-60 transition-colors"
          >
            <Zap className="h-4 w-4" />
            <span>{creatingLink ? 'Mengoptimalkan...' : 'Buat Link Teroptimasi'}</span>
          </button>
        </form>

        <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200">
            <h3 className="text-base font-bold text-slate-900">Daftar Link Teroptimasi Aktif</h3>
            <p className="text-xs text-slate-500">Setiap link hanya mengarah ke tautan Shopee asli setelah pengunjung mengkliknya secara sukarela.</p>
          </div>

          <div className="divide-y divide-slate-100">
            {optimizedLinks.map((lnk) => (
              <div key={lnk.id} className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-slate-50/70">
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2 text-xs text-slate-500">
                    <span className="font-semibold text-slate-800">{lnk.merchant}</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatPlatformLabel(lnk.platform)}</span>
                    <span aria-hidden="true">·</span>
                    <span className="text-emerald-700 font-semibold">+{lnk.predictedLiftPct}% Est. Konversi</span>
                  </div>
                  <div className="font-mono text-xs text-[#EE4D2D] truncate">{lnk.shortUrl}</div>
                  <div className="text-xs text-slate-500 font-mono tabular-nums">
                    SubID: {lnk.subId} · {formatNumberId(lnk.clicks)} klik · {formatNumberId(lnk.conversions)} order
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleCopyShortUrl(lnk.shortUrl, lnk.id)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:border-[#EE4D2D] hover:text-[#EE4D2D]"
                  >
                    {copiedSlug === lnk.id ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                    <span>{copiedSlug === lnk.id ? 'Disalin' : 'Salin'}</span>
                  </button>
                  <a
                    href={lnk.shortUrl}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    <span>Uji Link</span>
                  </a>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
