import { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  FileText,
  Megaphone,
  Pencil,
  RefreshCw,
  Search,
  Trash2,
  Video,
} from 'lucide-react';
import type { ArticleInput, GeneratedTrendContent, PromoMenu, PublishedArticle, Recommendation, RecommendationInput } from '../types';
import { safeFetchJson } from '../utils/api';
import { RecommendationsManager } from './RecommendationsManager';
import {
  COMPLIANCE_CHECKLIST,
  isChecklistComplete,
  validateAffiliateUrl,
  validateArticleContent,
} from '../utils/affiliateLink';
import { trackGa4Event } from '../utils/ga4';
import { articleUrl } from '../utils/slug';

interface ContentStudioViewProps {
  adminToken: string;
  onSessionExpired: () => void;
  promos: PromoMenu[];
  articles: PublishedArticle[];
  recommendations: Recommendation[];
  onSaveArticle: (input: ArticleInput) => Promise<PublishedArticle>;
  onPublishArticle: (id: string) => Promise<PublishedArticle>;
  onUnpublishArticle: (id: string) => Promise<PublishedArticle>;
  onDeleteArticle: (id: string) => Promise<void>;
  onSaveRecommendation: (input: RecommendationInput) => Promise<Recommendation>;
  onPublishRecommendation: (id: string) => Promise<Recommendation>;
  onUnpublishRecommendation: (id: string) => Promise<Recommendation>;
  onDeleteRecommendation: (id: string) => Promise<void>;
  onSavePromoLink: (promoId: string, affiliateUrl: string, subId: string) => Promise<PromoMenu>;
}

const EMPTY_CHECKLIST: Record<string, boolean> = Object.fromEntries(
  COMPLIANCE_CHECKLIST.map((item) => [item.id, false])
);

export function ContentStudioView({
  adminToken,
  onSessionExpired,
  promos,
  articles,
  recommendations,
  onSaveArticle,
  onPublishArticle,
  onUnpublishArticle,
  onDeleteArticle,
  onSaveRecommendation,
  onPublishRecommendation,
  onUnpublishRecommendation,
  onDeleteRecommendation,
  onSavePromoLink,
}: ContentStudioViewProps) {
  const [topic, setTopic] = useState('Promo Kopi Gula Aren & Ayam Geprek Viral Tanggal Tua');
  const [targetPlatform, setTargetPlatform] = useState('TikTok Ads & Instagram Reels');
  const [city, setCity] = useState('Jabodetabek, Bandung & Surabaya');
  const [promoMenuId, setPromoMenuId] = useState(promos[0]?.id || '');
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [content, setContent] = useState<GeneratedTrendContent | null>(null);
  const [activeTab, setActiveTab] = useState<'article' | 'ugc'>('ugc');
  const [copiedMode, setCopiedMode] = useState<'article' | 'ugc' | null>(null);

  // --- Publish artikel ---
  const [editingId, setEditingId] = useState<string | null>(null);
  const [artTitle, setArtTitle] = useState('');
  const [artExcerpt, setArtExcerpt] = useState('');
  const [artBody, setArtBody] = useState('');
  const [artAffiliateUrl, setArtAffiliateUrl] = useState('');
  const [artMerchant, setArtMerchant] = useState('');
  const [artSubId, setArtSubId] = useState('');
  const [artImageUrl, setArtImageUrl] = useState('');
  const [artCategory, setArtCategory] = useState('');
  const [artSlug, setArtSlug] = useState('');
  const [checklist, setChecklist] = useState<Record<string, boolean>>(EMPTY_CHECKLIST);
  const [publishErrors, setPublishErrors] = useState<string[]>([]);
  const [publishNotice, setPublishNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [busyArticleId, setBusyArticleId] = useState<string | null>(null);

  const urlCheck = useMemo(() => validateAffiliateUrl(artAffiliateUrl), [artAffiliateUrl]);
  const checklistComplete = isChecklistComplete(checklist);
  const canPublish =
    checklistComplete && urlCheck.ok && artTitle.trim().length >= 5 && artBody.trim().length >= 30;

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

  const handlePrefillFromAi = () => {
    if (!content) return;
    setArtTitle(content.article.title);
    setArtExcerpt(content.article.metaDescription);
    setArtBody(
      `${content.article.intro}\n\n${content.article.sections
        .map((s) => `${s.heading}\n${s.body}`)
        .join('\n\n')}`
    );
    const selected = promos.find((p) => p.id === promoMenuId);
    if (selected) setArtMerchant(selected.merchant);
    setPublishNotice('Draf artikel diisi dari hasil generate AI. Periksa isinya, tempel tautan asli, lalu centang checklist sebelum publish.');
    setPublishErrors([]);
  };

  const resetPublishForm = () => {
    setEditingId(null);
    setArtTitle('');
    setArtExcerpt('');
    setArtBody('');
    setArtAffiliateUrl('');
    setArtMerchant('');
    setArtSubId('');
    setArtImageUrl('');
    setArtCategory('');
    setArtSlug('');
    setChecklist(EMPTY_CHECKLIST);
    setPublishErrors([]);
  };

  const handleSave = async (status: 'draft' | 'published') => {
    setPublishErrors([]);
    setPublishNotice(null);
    const input: ArticleInput = {
      id: editingId || undefined,
      title: artTitle.trim(),
      excerpt: artExcerpt.trim(),
      body: artBody.trim(),
      affiliateUrl: artAffiliateUrl.trim(),
      merchant: artMerchant.trim(),
      // Sub-ID hanya label pencocokan laporan — tautan di atas tidak diubah.
      subId: artSubId.trim(),
      // Gambar sampul (opsional, path situs mis. "/images/seindonesia-b1g1.jpg").
      // Dikosongkan = pertahankan gambar yang sudah ada saat edit.
      imageUrl: artImageUrl.trim() || undefined,
      // URL SEO artikel: /{category}/{slug}. Kosong = kategori "promo" dan
      // slug dibuat otomatis dari judul. Slug lama dipertahankan saat edit
      // supaya URL yang sudah terindeks tidak berubah.
      category: artCategory.trim() || undefined,
      slug: artSlug.trim() || undefined,
      status,
      complianceConfirmed: checklistComplete,
    };
    const errors = validateArticleContent(input);
    if (status === 'published') {
      if (!checklistComplete) {
        errors.push('Centang semua checklist kepatuhan sebelum publish.');
      }
      if (!urlCheck.ok) {
        errors.push('Tautan Shopee belum valid — tempel tautan asli dari aplikasi Shopee.');
      }
    }
    if (errors.length > 0) {
      setPublishErrors(errors);
      return;
    }
    setSaving(true);
    try {
      const saved = await onSaveArticle(input);
      setPublishNotice(
        status === 'published'
          ? `Artikel "${saved.title}" berhasil dipublish dan kini tampil di bagian Artikel.`
          : `Draf "${saved.title}" berhasil disimpan.`
      );
      resetPublishForm();
      trackGa4Event('article_saved', { status, article_id: saved.id });
    } catch (err) {
      setPublishErrors([err instanceof Error ? err.message : 'Gagal menyimpan artikel.']);
    } finally {
      setSaving(false);
    }
  };

  const handleEditArticle = (article: PublishedArticle) => {
    setEditingId(article.id);
    setArtTitle(article.title);
    setArtExcerpt(article.excerpt);
    setArtBody(article.body);
    setArtAffiliateUrl(article.affiliateUrl);
    setArtMerchant(article.merchant);
    setArtSubId(article.subId || '');
    setArtImageUrl(article.imageUrl || '');
    setArtCategory(article.category || 'promo');
    setArtSlug(article.slug || '');
    setChecklist(EMPTY_CHECKLIST);
    setPublishErrors([]);
    setPublishNotice('Mengedit artikel. Centang ulang checklist kepatuhan sebelum publish kembali.');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handlePublishExisting = async (id: string) => {
    setPublishErrors([]);
    setBusyArticleId(id);
    try {
      await onPublishArticle(id);
      setPublishNotice('Artikel berhasil dipublish.');
    } catch (err) {
      setPublishErrors([err instanceof Error ? err.message : 'Gagal mempublish artikel.']);
    } finally {
      setBusyArticleId(null);
    }
  };

  const handleUnpublishExisting = async (id: string) => {
    setBusyArticleId(id);
    try {
      await onUnpublishArticle(id);
      setPublishNotice('Artikel diubah menjadi draf dan tidak lagi tampil di situs publik.');
    } catch (err) {
      setPublishErrors([err instanceof Error ? err.message : 'Gagal mengubah artikel menjadi draf.']);
    } finally {
      setBusyArticleId(null);
    }
  };

  const handleDeleteExisting = async (id: string) => {
    if (!window.confirm('Hapus artikel ini secara permanen?')) return;
    setBusyArticleId(id);
    try {
      await onDeleteArticle(id);
      setPublishNotice('Artikel berhasil dihapus.');
      if (editingId === id) resetPublishForm();
    } catch (err) {
      setPublishErrors([err instanceof Error ? err.message : 'Gagal menghapus artikel.']);
    } finally {
      setBusyArticleId(null);
    }
  };

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
          Generator Artikel &amp; Video UGC (Deteksi Tren Real-Time)
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Deteksi tren kuliner Indonesia terkini melalui Google Search secara langsung, lalu hasilkan artikel SEO &amp; naskah video UGC siap rekam.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Form Panel */}
        <form onSubmit={handleGenerate} className="lg:col-span-4 rounded-xl border border-slate-200 bg-white p-6 space-y-4">
          <div className="space-y-3 text-xs">
            <label className="block space-y-1">
              <span className="font-semibold text-slate-700">Topik / Sudut Pandang</span>
              <textarea
                rows={3}
                required
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-slate-900 focus:border-[#EE4D2D] focus:bg-white focus:outline-none"
                placeholder="Contoh: Rekomendasi makan siang hemat di bawah 25rb"
              />
            </label>

            <label className="block space-y-1">
              <span className="font-semibold text-slate-700">Merchant Utama</span>
              <select
                value={promoMenuId}
                onChange={(e) => setPromoMenuId(e.target.value)}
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
            <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800">{error}</div>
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
                Tekan tombol di samping untuk memindai tren makanan terbaru di web secara real-time, lalu dapatkan artikel SEO lengkap dan storyboard video UGC.
              </p>
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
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
                    <span>Video UGC ({content.ugcVideo.durationSec}d)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('article')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      activeTab === 'article' ? 'bg-white text-[#EE4D2D] shadow-sm' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <FileText className="h-3.5 w-3.5" />
                    <span>Artikel SEO</span>
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handlePrefillFromAi}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#EE4D2D] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#D73E1F]"
                  >
                    <Megaphone className="h-3.5 w-3.5" />
                    <span>Isi ke Form Publish</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleCopyContent(activeTab)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-[#EE4D2D] hover:text-[#EE4D2D]"
                  >
                    {copiedMode === activeTab ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                    <span>{copiedMode === activeTab ? 'Disalin' : 'Salin Naskah'}</span>
                  </button>
                </div>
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
                          <div className="sm:col-span-3 font-mono font-semibold text-[#EE4D2D] tabular-nums">{shot.timeRange}</div>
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
                      <div className="font-bold text-slate-700">Caption &amp; Hashtag</div>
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

      {/* --- Publish Artikel --- */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="border-b border-slate-200 px-6 py-4">
          <h2 className="text-lg font-bold text-slate-900">Publish Artikel dengan Tautan Shopee</h2>
          <p className="mt-1 text-xs text-slate-600 leading-relaxed">
            Tempel tautan asli yang disalin dari aplikasi Shopee, isi artikel, centang semua
            checklist kepatuhan, lalu publish. Artikel yang dipublish tampil di bagian
            Artikel pada situs publik. Tautan hanya terbuka saat pengunjung mengkliknya.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 p-6">
          <div className="space-y-4 text-xs">
            <label className="block space-y-1">
              <span className="font-semibold text-slate-700">Judul Artikel *</span>
              <input
                type="text"
                required
                value={artTitle}
                onChange={(e) => setArtTitle(e.target.value)}
                placeholder="Contoh: Rekomendasi Ayam Geprek Pedas Favorit di Jakarta Selatan"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-slate-900 focus:border-[#EE4D2D] focus:bg-white focus:outline-none"
              />
            </label>

            <label className="block space-y-1">
              <span className="font-semibold text-slate-700">Merchant (opsional)</span>
              <input
                type="text"
                value={artMerchant}
                onChange={(e) => setArtMerchant(e.target.value)}
                placeholder="Contoh: Ayam Geprek Bensu Kemang"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-slate-900 focus:border-[#EE4D2D] focus:bg-white focus:outline-none"
              />
            </label>

            <label className="block space-y-1">
              <span className="font-semibold text-slate-700">Ringkasan singkat (opsional)</span>
              <textarea
                rows={2}
                value={artExcerpt}
                onChange={(e) => setArtExcerpt(e.target.value)}
                placeholder="Satu-dua kalimat pengantar artikel."
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-slate-900 focus:border-[#EE4D2D] focus:bg-white focus:outline-none"
              />
            </label>

            <label className="block space-y-1">
              <span className="font-semibold text-slate-700">Isi Artikel *</span>
              <textarea
                rows={10}
                required
                value={artBody}
                onChange={(e) => setArtBody(e.target.value)}
                placeholder="Tulis artikel orisinal. Jangan menulis harga, diskon, atau kode voucher karangan, dan jangan menyebut merek ShopeeFood."
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-slate-900 focus:border-[#EE4D2D] focus:bg-white focus:outline-none"
              />
            </label>

            <label className="block space-y-1">
              <span className="font-semibold text-slate-700">Tautan Shopee asli (dari aplikasi Shopee) *</span>
              <input
                type="url"
                required
                value={artAffiliateUrl}
                onChange={(e) => setArtAffiliateUrl(e.target.value)}
                placeholder="https://shope.ee/... atau https://shopee.co.id/..."
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 font-mono text-slate-900 focus:border-[#EE4D2D] focus:bg-white focus:outline-none"
              />
              {artAffiliateUrl.trim() && (
                <span className={urlCheck.ok ? 'font-medium text-emerald-700' : 'font-medium text-red-600'}>
                  {urlCheck.ok ? 'Tautan Shopee valid.' : urlCheck.error}
                </span>
              )}
            </label>

            <label className="block space-y-1">
              <span className="font-semibold text-slate-700">URL gambar sampul (opsional)</span>
              <input
                type="text"
                value={artImageUrl}
                onChange={(e) => setArtImageUrl(e.target.value)}
                placeholder="/images/seindonesia-b1g1.jpg"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 font-mono text-slate-900 focus:border-[#EE4D2D] focus:bg-white focus:outline-none"
              />
              <span className="font-medium text-slate-500">
                Path gambar di situs ini (diawali "/"). Dikosongkan saat edit berarti gambar
                yang sudah ada dipertahankan.
              </span>
              {artImageUrl.trim().startsWith('/') && (
                <img
                  src={artImageUrl.trim()}
                  alt="Pratinjau gambar sampul"
                  className="mt-2 aspect-[16/10] w-full rounded-lg border border-slate-200 object-cover"
                />
              )}
            </label>

            <div className="grid grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="font-semibold text-slate-700">Kategori URL (opsional)</span>
                <input
                  type="text"
                  value={artCategory}
                  onChange={(e) => setArtCategory(e.target.value)}
                  placeholder="promo"
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-slate-900 focus:border-[#EE4D2D] focus:bg-white focus:outline-none"
                />
              </label>
              <label className="block space-y-1">
                <span className="font-semibold text-slate-700">Slug URL (opsional)</span>
                <input
                  type="text"
                  value={artSlug}
                  onChange={(e) => setArtSlug(e.target.value)}
                  placeholder="otomatis dari judul"
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 font-mono text-slate-900 focus:border-[#EE4D2D] focus:bg-white focus:outline-none"
                />
              </label>
            </div>
            <p className="text-xs text-slate-500 leading-relaxed">
              URL artikel: <span className="font-mono text-slate-700">xajian.online{articleUrl({ category: artCategory || 'promo', slug: artSlug || undefined, title: artTitle || 'judul-artikel' })}</span>
              <br />
              Dikosongkan berarti kategori &quot;promo&quot; dan slug dibuat dari judul. Slug yang
              sudah terbit sebaiknya tidak diubah supaya URL yang sudah terindeks Google tetap jalan.
            </p>

            <label className="block space-y-1">
              <span className="font-semibold text-slate-700">Sub-ID (opsional, untuk pencocokan laporan)</span>
              <input
                type="text"
                value={artSubId}
                onChange={(e) => setArtSubId(e.target.value)}
                placeholder="Contoh: fb_1212_video1"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 font-mono text-slate-900 focus:border-[#EE4D2D] focus:bg-white focus:outline-none"
              />
              <span className="font-medium text-slate-500">
                Label saja — tautan di atas tidak diubah. Isi dengan Sub-ID yang sama seperti yang dipakai saat
                membuat tautan di aplikasi Shopee, supaya baris laporan cocok dengan artikel ini.
              </span>
            </label>
          </div>

          <div className="space-y-4">
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 space-y-3">
              <h3 className="text-sm font-bold text-amber-900">Checklist Kepatuhan (S&amp;K Program Shopee)</h3>
              <p className="text-xs text-amber-800 leading-relaxed">
                Publish diblokir sampai semua checklist dicentang dan tautan lolos validasi.
              </p>
              <div className="space-y-2.5">
                {COMPLIANCE_CHECKLIST.map((item) => (
                  <label key={item.id} className="flex items-start gap-2.5 text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      checked={checklist[item.id] === true}
                      onChange={(e) => setChecklist((prev) => ({ ...prev, [item.id]: e.target.checked }))}
                      className="mt-0.5 h-4 w-4 shrink-0 accent-[#EE4D2D]"
                    />
                    <span>
                      <span className="font-semibold text-slate-900">{item.label}</span>
                      <span className="block text-slate-600">{item.hint}</span>
                    </span>
                  </label>
                ))}
              </div>
            </div>

            {publishErrors.length > 0 && (
              <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800 space-y-1">
                {publishErrors.map((msg, i) => (
                  <p key={i}>• {msg}</p>
                ))}
              </div>
            )}
            {publishNotice && (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">
                {publishNotice}
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => handleSave('draft')}
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 hover:border-[#EE4D2D] hover:text-[#EE4D2D] disabled:opacity-60"
              >
                <span>{editingId ? 'Simpan Perubahan (Draf)' : 'Simpan sebagai Draf'}</span>
              </button>
              <button
                type="button"
                onClick={() => handleSave('published')}
                disabled={saving || !canPublish}
                title={!canPublish ? 'Lengkapi judul, isi, tautan Shopee yang valid, dan semua checklist.' : undefined}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#EE4D2D] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#D73E1F] disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <Megaphone className="h-3.5 w-3.5" />
                <span>{saving ? 'Menyimpan...' : editingId ? 'Publish Perubahan' : 'Publish Artikel'}</span>
              </button>
              {editingId && (
                <button
                  type="button"
                  onClick={resetPublishForm}
                  className="rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Batal Edit
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Daftar artikel */}
        <div className="border-t border-slate-200 px-6 py-4">
          <h3 className="text-sm font-bold text-slate-900">
            Artikel Saya ({articles.length})
          </h3>
          {articles.length === 0 ? (
            <p className="mt-2 text-xs text-slate-500">
              Belum ada artikel. Buat artikel dari generator di atas atau isi form publish secara manual.
            </p>
          ) : (
            <div className="mt-3 divide-y divide-slate-100">
              {articles.map((article) => (
                <div key={article.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                          article.status === 'published'
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {article.status === 'published' ? 'Published' : 'Draf'}
                      </span>
                      <span className="text-xs text-slate-500 tabular-nums">{article.clicks} klik</span>
                    </div>
                    <p className="mt-1 text-sm font-semibold text-slate-900 truncate">{article.title}</p>
                    <p className="text-xs text-emerald-700 truncate font-mono">
                      xajian.online{articleUrl(article)}
                    </p>
                    <p className="text-xs text-slate-500 truncate font-mono">{article.affiliateUrl}</p>
                    {article.subId && (
                      <p className="text-xs text-slate-500 font-mono">Sub-ID: {article.subId}</p>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleEditArticle(article)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-[#EE4D2D] hover:text-[#EE4D2D]"
                    >
                      <Pencil className="h-3 w-3" />
                      <span>Edit</span>
                    </button>
                    {article.status === 'published' ? (
                      <button
                        type="button"
                        disabled={busyArticleId === article.id}
                        onClick={() => handleUnpublishExisting(article.id)}
                        className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-amber-500 hover:text-amber-700 disabled:opacity-60"
                      >
                        Unpublish
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={busyArticleId === article.id}
                        onClick={() => handlePublishExisting(article.id)}
                        className="rounded-lg bg-[#EE4D2D] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#D73E1F] disabled:opacity-60"
                      >
                        Publish
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busyArticleId === article.id}
                      onClick={() => handleDeleteExisting(article.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-red-600 hover:border-red-300 hover:bg-red-50 disabled:opacity-60"
                    >
                      <Trash2 className="h-3 w-3" />
                      <span>Hapus</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* --- Rekomendasi & tautan promo showcase (tautan Shopee asli) --- */}
      <RecommendationsManager
        promos={promos}
        recommendations={recommendations}
        onSaveRecommendation={onSaveRecommendation}
        onPublishRecommendation={onPublishRecommendation}
        onUnpublishRecommendation={onUnpublishRecommendation}
        onDeleteRecommendation={onDeleteRecommendation}
        onSavePromoLink={onSavePromoLink}
      />
    </div>
  );
}
