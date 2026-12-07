import { useState } from 'react';
import { Check, Copy, ExternalLink, FileText, RefreshCw, Search, Video } from 'lucide-react';
import type { GeneratedTrendContent, PromoMenu } from '../types';
import { safeFetchJson } from '../utils/api';
import { formatRupiah } from '../utils/format';
import { trackGa4Event } from '../utils/ga4';

interface ContentStudioViewProps {
  adminToken: string;
  onSessionExpired: () => void;
  promos: PromoMenu[];
}

export function ContentStudioView({ adminToken, onSessionExpired, promos }: ContentStudioViewProps) {
  const [topic, setTopic] = useState('Promo Kopi Gula Aren & Ayam Geprek Viral Tanggal Tua');
  const [targetPlatform, setTargetPlatform] = useState('TikTok Ads & Instagram Reels');
  const [city, setCity] = useState('Jabodetabek, Bandung & Surabaya');
  const [promoMenuId, setPromoMenuId] = useState(promos[0]?.id || '');
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [content, setContent] = useState<GeneratedTrendContent | null>(null);
  const [activeTab, setActiveTab] = useState<'article' | 'ugc'>('ugc');
  const [copiedMode, setCopiedMode] = useState<'article' | 'ugc' | null>(null);

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    setGenerating(true);
    setError(null);
    try {
      const { ok, status, data } = await safeFetchJson<{
        content?: GeneratedTrendContent;
        error?: string;
      }>('/api/ai/generate-content', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ topic, targetPlatform, city, promoMenuId }),
      });
      if (status === 401) {
        onSessionExpired();
        return;
      }
      if (!ok || !data.content) {
        throw new Error(data.error || 'Gagal mendeteksi tren dan membuat konten.');
      }
      setContent(data.content);
      trackGa4Event('ugc_and_article_generated', {
        platform: targetPlatform,
        city,
        menu_id: promoMenuId,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Terjadi kendala saat membuat konten.');
    } finally {
      setGenerating(false);
    }
  };

  const handleCopyContent = async (mode: 'article' | 'ugc') => {
    if (!content) return;
    const text =
      mode === 'article'
        ? `# ${content.article.title}\n\n${content.article.intro}\n\n${content.article.sections
            .map((s) => `## ${s.heading}\n${s.body}`)
            .join('\n\n')}\n\n${content.article.ctaText}`
        : `Judul: ${content.ugcVideo.title}\nHook 3 Detik: ${content.ugcVideo.hook3Sec}\n\nVoiceover:\n${content.ugcVideo.voiceoverScript}\n\nShots:\n${content.ugcVideo.shots
            .map((s) => `${s.timeRange} | Visual: ${s.visual} | Audio: ${s.audio}`)
            .join('\n')}\n\nCaption:\n${content.ugcVideo.captionAndHashtags}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedMode(mode);
      setTimeout(() => setCopiedMode((prev) => (prev === mode ? null : prev)), 1800);
    } catch {
      setCopiedMode(mode);
    }
  };

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
          Generator Artikel &amp; Video UGC Iklan (Deteksi Tren Real-Time)
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Deteksi tren kuliner Indonesia terkini melalui Google Search secara langsung, lalu hasilkan artikel SEO &amp; naskah video UGC siap rekam untuk iklan Anda.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Form Panel */}
        <form onSubmit={handleGenerate} className="lg:col-span-4 rounded-xl border border-slate-200 bg-white p-6 space-y-4">
          <div className="space-y-3 text-xs">
            <label className="block space-y-1">
              <span className="font-semibold text-slate-700">Topik / Sudut Pandang Promo</span>
              <textarea
                rows={3}
                required
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-slate-900 focus:border-[#EE4D2D] focus:bg-white focus:outline-none"
                placeholder="Contoh: Promo makan siang hemat di bawah 25rb pakai ShopeeFood"
              />
            </label>

            <label className="block space-y-1">
              <span className="font-semibold text-slate-700">Merchant &amp; Voucher Utama</span>
              <select
                value={promoMenuId}
                onChange={(e) => setPromoMenuId(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-slate-900 focus:border-[#EE4D2D] focus:bg-white focus:outline-none"
              >
                {promos.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.merchant} ({formatRupiah(p.promoPrice)} · {p.shopeeVoucherCode})
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1">
              <span className="font-semibold text-slate-700">Format &amp; Platform Iklan</span>
              <select
                value={targetPlatform}
                onChange={(e) => setTargetPlatform(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-slate-900 focus:border-[#EE4D2D] focus:bg-white focus:outline-none"
              >
                <option value="TikTok Ads & Instagram Reels">TikTok Ads &amp; Instagram Reels</option>
                <option value="Facebook Video Ads & Artikel Blog">Facebook Video Ads &amp; Artikel Blog</option>
                <option value="Google Ads Landing Article & YouTube Shorts">Google Ads &amp; YouTube Shorts</option>
              </select>
            </label>

            <label className="block space-y-1">
              <span className="font-semibold text-slate-700">Wilayah Target Indonesia</span>
              <input
                type="text"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-slate-900 focus:border-[#EE4D2D] focus:bg-white focus:outline-none"
              />
            </label>
          </div>

          <button
            type="submit"
            disabled={generating}
            className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#EE4D2D] px-4 py-3 text-xs font-semibold text-white hover:bg-[#D73E1F] disabled:opacity-60 transition-colors"
          >
            {generating ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
            <span>{generating ? 'Mendeteksi Tren & Menyusun...' : 'Deteksi Tren & Buat Artikel + Video UGC'}</span>
          </button>

          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800">
              {error}
            </div>
          )}
        </form>

        {/* Output Preview */}
        <div className="lg:col-span-8 space-y-5">
          {!content ? (
            <div className="rounded-xl border border-slate-200 bg-white p-10 text-center space-y-3">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-[#FFF4F1] text-[#EE4D2D]">
                <Video className="h-6 w-6" />
              </div>
              <h2 className="text-base font-bold text-slate-900">Siap Mendeteksi Tren Kuliner Indonesia</h2>
              <p className="mx-auto max-w-md text-xs leading-relaxed text-slate-600">
                Tekan tombol di samping untuk memindai tren makanan dan promo terbaru di web secara real-time, lalu dapatkan artikel SEO lengkap dan storyboard video UGC iklan berkonversi tinggi.
              </p>
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              {/* Detected Real-Time Trends Summary */}
              <div className="border-b border-slate-200 bg-[#FFF4F1]/60 p-5 space-y-2">
                <div className="text-xs font-bold text-[#EE4D2D]">Tren Real-Time Terdeteksi</div>
                <p className="text-sm text-slate-800 leading-relaxed">{content.trendSummary}</p>
                <div className="text-xs text-slate-600">
                  Kata kunci populer: <span className="font-semibold text-slate-900">{content.detectedKeywords.join(' · ')}</span>
                </div>
                {content.groundingSources.length > 0 && (
                  <div className="pt-1 flex flex-wrap items-center gap-3 text-xs text-slate-600">
                    <span className="font-semibold">Sumber Web:</span>
                    {content.groundingSources.map((src) => (
                      <a
                        key={src.uri}
                        href={src.uri}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-[#EE4D2D] hover:underline"
                      >
                        <span className="truncate max-w-[200px]">{src.title}</span>
                        <ExternalLink className="h-3 w-3 shrink-0" />
                      </a>
                    ))}
                  </div>
                )}
              </div>

              {/* Switcher between UGC Video & SEO Article */}
              <div className="flex items-center justify-between border-b border-slate-200 px-6 py-3">
                <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setActiveTab('ugc')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      activeTab === 'ugc' ? 'bg-white text-[#EE4D2D] shadow-sm' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Video className="h-3.5 w-3.5" />
                    <span>Video UGC Iklan ({content.ugcVideo.durationSec}d)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('article')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      activeTab === 'article' ? 'bg-white text-[#EE4D2D] shadow-sm' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <FileText className="h-3.5 w-3.5" />
                    <span>Artikel SEO Affiliate</span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => handleCopyContent(activeTab)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-[#EE4D2D] hover:text-[#EE4D2D]"
                >
                  {copiedMode === activeTab ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                  <span>{copiedMode === activeTab ? 'Disalin' : 'Salin Naskah'}</span>
                </button>
              </div>

              {activeTab === 'ugc' ? (
                <div className="p-6 space-y-5">
                  <div>
                    <h2 className="text-lg font-bold text-slate-900">{content.ugcVideo.title}</h2>
                    <div className="mt-2 rounded-lg border border-[#EE4D2D]/25 bg-[#FFF4F1] p-3.5">
                      <div className="text-xs font-bold text-[#EE4D2D]">Hook 3 Detik Pertama</div>
                      <p className="mt-1 text-sm font-semibold text-slate-900">"{content.ugcVideo.hook3Sec}"</p>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <h3 className="text-xs font-bold text-slate-700">Voiceover Lengkap</h3>
                    <p className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm leading-relaxed text-slate-800 whitespace-pre-line">
                      {content.ugcVideo.voiceoverScript}
                    </p>
                  </div>

                  <div className="space-y-2">
                    <h3 className="text-xs font-bold text-slate-700">Storyboard Shot-by-Shot</h3>
                    <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 overflow-hidden">
                      {content.ugcVideo.shots.map((shot, i) => (
                        <div key={i} className="grid grid-cols-1 sm:grid-cols-12 gap-3 p-3.5 text-xs">
                          <div className="sm:col-span-3 font-mono font-semibold text-[#EE4D2D] tabular-nums">
                            {shot.timeRange}
                          </div>
                          <div className="sm:col-span-5 text-slate-800">
                            <span className="font-semibold">Visual: </span>
                            {shot.visual}
                          </div>
                          <div className="sm:col-span-4 text-slate-600">
                            <span className="font-semibold text-slate-800">Audio: </span>
                            {shot.audio}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                    <div className="rounded-lg border border-slate-200 p-3.5 space-y-1">
                      <div className="font-bold text-slate-700">Teks Overlay Layar</div>
                      <ul className="list-disc pl-4 space-y-1 text-slate-600">
                        {content.ugcVideo.textOverlays.map((txt, idx) => (
                          <li key={idx}>{txt}</li>
                        ))}
                      </ul>
                    </div>
                    <div className="rounded-lg border border-slate-200 p-3.5 space-y-1">
                      <div className="font-bold text-slate-700">Caption &amp; Hashtag Iklan</div>
                      <p className="text-slate-600 leading-relaxed">{content.ugcVideo.captionAndHashtags}</p>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="p-6 space-y-4">
                  <div className="border-b border-slate-100 pb-3">
                    <h2 className="text-xl font-bold text-slate-900">{content.article.title}</h2>
                    <p className="mt-1 text-xs text-slate-500">Meta Description: {content.article.metaDescription}</p>
                  </div>
                  <p className="text-sm leading-relaxed text-slate-700">{content.article.intro}</p>
                  <div className="space-y-4">
                    {content.article.sections.map((sec, idx) => (
                      <div key={idx} className="space-y-1.5">
                        <h3 className="text-base font-bold text-slate-900">{sec.heading}</h3>
                        <p className="text-sm leading-relaxed text-slate-700">{sec.body}</p>
                      </div>
                    ))}
                  </div>
                  <div className="rounded-lg bg-[#FFF4F1] border border-[#EE4D2D]/20 p-4 text-sm font-semibold text-[#EE4D2D]">
                    {content.article.ctaText}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
