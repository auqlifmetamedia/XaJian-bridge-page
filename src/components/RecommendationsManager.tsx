import { useMemo, useState } from 'react';
import { Check, ExternalLink, Megaphone, Pencil, Trash2, UtensilsCrossed } from 'lucide-react';
import type { MealSlot, PromoMenu, Recommendation, RecommendationCategory, RecommendationInput } from '../types';
import {
  COMPLIANCE_CHECKLIST,
  isChecklistComplete,
  validateAffiliateUrl,
} from '../utils/affiliateLink';
import { trackGa4Event } from '../utils/ga4';

interface RecommendationsManagerProps {
  promos: PromoMenu[];
  recommendations: Recommendation[];
  onSaveRecommendation: (input: RecommendationInput) => Promise<Recommendation>;
  onPublishRecommendation: (id: string) => Promise<Recommendation>;
  onUnpublishRecommendation: (id: string) => Promise<Recommendation>;
  onDeleteRecommendation: (id: string) => Promise<void>;
  onSavePromoLink: (promoId: string, affiliateUrl: string, subId: string) => Promise<PromoMenu>;
}

const EMPTY_CHECKLIST: Record<string, boolean> = Object.fromEntries(
  COMPLIANCE_CHECKLIST.map((item) => [item.id, false])
);

const CATEGORIES = ['Makanan Berat', 'Kopi & Minuman', 'Camilan Viral', 'Hemat Tanggal Tua'] as const;
const MEAL_SLOTS = ['', 'Sarapan', 'Makan Siang', 'Ngopi Sore', 'Makan Malam'] as const;

/**
 * Kelola "Rekomendasi & Promo Terbaru" + tautan asli untuk kartu promo
 * showcase. Semua tampilan postingan XaJian memakai tautan Shopee asli yang
 * disalin dari aplikasi Shopee — tanpa tautan karangan.
 *
 * Soal cabang terdekat: tautan menunjuk ke satu resto (mis. Mie Gacoan
 * Kemang). Saat pengunjung mengklik, aplikasi Shopee yang menampilkan cabang
 * terdekat dari lokasi pengunjung. Jadi di form ini cukup tulis kota/cabang
 * referensi; pengunjung di luar kota tetap diarahkan aplikasi ke cabang
 * terdekat resto yang sama.
 */
export function RecommendationsManager({
  promos,
  recommendations,
  onSaveRecommendation,
  onPublishRecommendation,
  onUnpublishRecommendation,
  onDeleteRecommendation,
  onSavePromoLink,
}: RecommendationsManagerProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [merchant, setMerchant] = useState('');
  const [branch, setBranch] = useState('');
  const [menuName, setMenuName] = useState('');
  const [info, setInfo] = useState('');
  const [category, setCategory] = useState<string>('Makanan Berat');
  const [city, setCity] = useState('');
  const [mealSlot, setMealSlot] = useState('');
  const [affiliateUrl, setAffiliateUrl] = useState('');
  const [subId, setSubId] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [checklist, setChecklist] = useState<Record<string, boolean>>(EMPTY_CHECKLIST);
  const [errors, setErrors] = useState<string[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Tautan untuk kartu promo showcase (satu input per item katalog).
  const [promoLinks, setPromoLinks] = useState<Record<string, string>>({});
  const [promoLinkBusy, setPromoLinkBusy] = useState<string | null>(null);
  const [promoLinkNotice, setPromoLinkNotice] = useState<string | null>(null);

  const urlCheck = useMemo(() => validateAffiliateUrl(affiliateUrl), [affiliateUrl]);
  const checklistComplete = isChecklistComplete(checklist);
  const canPublish =
    checklistComplete && urlCheck.ok && merchant.trim().length >= 2 && menuName.trim().length >= 3;

  const resetForm = () => {
    setEditingId(null);
    setMerchant('');
    setBranch('');
    setMenuName('');
    setInfo('');
    setCategory('Makanan Berat');
    setCity('');
    setMealSlot('');
    setAffiliateUrl('');
    setSubId('');
    setImageUrl('');
    setChecklist(EMPTY_CHECKLIST);
    setErrors([]);
  };

  const handleSave = async (status: 'draft' | 'published') => {
    setErrors([]);
    setNotice(null);
    const input: RecommendationInput = {
      id: editingId || undefined,
      merchant: merchant.trim(),
      branch: branch.trim() || undefined,
      menuName: menuName.trim(),
      info: info.trim() || undefined,
      category: category as RecommendationCategory,
      city: city.trim(),
      mealSlot: (mealSlot || undefined) as MealSlot | undefined,
      affiliateUrl: affiliateUrl.trim(),
      subId: subId.trim(),
      imageUrl: imageUrl.trim() || undefined,
      status,
      complianceConfirmed: checklistComplete,
    };
    if (status === 'published') {
      if (!checklistComplete) {
        setErrors(['Centang semua checklist kepatuhan sebelum publish.']);
        return;
      }
      if (!urlCheck.ok) {
        setErrors(['Tautan Shopee belum valid — tempel tautan asli dari aplikasi Shopee.']);
        return;
      }
    }
    setSaving(true);
    try {
      const saved = await onSaveRecommendation(input);
      setNotice(
        status === 'published'
          ? `Rekomendasi "${saved.merchant} — ${saved.menuName}" berhasil dipublish dan kini tampil di bagian Rekomendasi & Promo Terbaru.`
          : `Draf rekomendasi "${saved.merchant}" berhasil disimpan.`
      );
      resetForm();
      trackGa4Event('recommendation_saved', { status, recommendation_id: saved.id });
    } catch (err) {
      setErrors([err instanceof Error ? err.message : 'Gagal menyimpan rekomendasi.']);
    } finally {
      setSaving(false);
    }
  };

  const handleEdit = (rec: Recommendation) => {
    setEditingId(rec.id);
    setMerchant(rec.merchant);
    setBranch(rec.branch || '');
    setMenuName(rec.menuName);
    setInfo(rec.info || '');
    setCategory(rec.category);
    setCity(rec.city);
    setMealSlot(rec.mealSlot || '');
    setAffiliateUrl(rec.affiliateUrl);
    setSubId(rec.subId || '');
    setImageUrl(rec.imageUrl || '');
    setChecklist(EMPTY_CHECKLIST);
    setErrors([]);
    setNotice('Mengedit rekomendasi. Centang ulang checklist kepatuhan sebelum publish kembali.');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handlePublishExisting = async (id: string) => {
    setErrors([]);
    setBusyId(id);
    try {
      await onPublishRecommendation(id);
      setNotice('Rekomendasi berhasil dipublish.');
    } catch (err) {
      setErrors([err instanceof Error ? err.message : 'Gagal mempublish rekomendasi.']);
    } finally {
      setBusyId(null);
    }
  };

  const handleUnpublishExisting = async (id: string) => {
    setBusyId(id);
    try {
      await onUnpublishRecommendation(id);
      setNotice('Rekomendasi diubah menjadi draf dan tidak lagi tampil di situs publik.');
    } catch (err) {
      setErrors([err instanceof Error ? err.message : 'Gagal mengubah rekomendasi menjadi draf.']);
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteExisting = async (id: string) => {
    if (!window.confirm('Hapus rekomendasi ini secara permanen?')) return;
    setBusyId(id);
    try {
      await onDeleteRecommendation(id);
      setNotice('Rekomendasi berhasil dihapus.');
      if (editingId === id) resetForm();
    } catch (err) {
      setErrors([err instanceof Error ? err.message : 'Gagal menghapus rekomendasi.']);
    } finally {
      setBusyId(null);
    }
  };

  const handleSavePromoLink = async (promo: PromoMenu) => {
    const url = (promoLinks[promo.id] ?? promo.affiliateUrl ?? '').trim();
    const check = validateAffiliateUrl(url);
    if (!check.ok) {
      setPromoLinkNotice(`Tautan untuk ${promo.merchant} tidak valid: ${check.error || 'tempel tautan asli dari aplikasi Shopee.'}`);
      return;
    }
    setPromoLinkBusy(promo.id);
    setPromoLinkNotice(null);
    try {
      await onSavePromoLink(promo.id, url, promo.subIdDefault);
      setPromoLinkNotice(`Tautan ${promo.merchant} tersimpan — kartu showcase kini menampilkan tombol "Cek Promo".`);
    } catch (err) {
      setPromoLinkNotice(err instanceof Error ? err.message : 'Gagal menyimpan tautan promo.');
    } finally {
      setPromoLinkBusy(null);
    }
  };

  return (
    <div className="space-y-8">
      {/* --- Form Rekomendasi --- */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="border-b border-slate-200 px-6 py-4">
          <h2 className="text-lg font-bold text-slate-900">Rekomendasi &amp; Promo Terbaru</h2>
          <p className="mt-1 text-xs text-slate-600 leading-relaxed">
            Publish tautan Shopee asli sebagai kartu ringkas — berbeda dari artikel. Tempel tautan
            resto dari aplikasi Shopee (mis. Mie Gacoan Kemang); pengunjung di luar kota akan
            diarahkan aplikasi ke cabang terdekat resto yang sama. Jangan tulis harga, diskon,
            atau voucher karangan — harga dan promo hanya dicek di aplikasi.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 p-6">
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="font-semibold text-slate-700">Merchant *</span>
                <input
                  type="text"
                  required
                  value={merchant}
                  onChange={(e) => setMerchant(e.target.value)}
                  placeholder="Contoh: Mie Gacoan"
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-slate-900 focus:border-[#EE4D2D] focus:bg-white focus:outline-none"
                />
              </label>
              <label className="block space-y-1">
                <span className="font-semibold text-slate-700">Cabang (opsional)</span>
                <input
                  type="text"
                  value={branch}
                  onChange={(e) => setBranch(e.target.value)}
                  placeholder="Contoh: Kemang"
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-slate-900 focus:border-[#EE4D2D] focus:bg-white focus:outline-none"
                />
              </label>
            </div>

            <label className="block space-y-1">
              <span className="font-semibold text-slate-700">Menu / Promo *</span>
              <input
                type="text"
                required
                value={menuName}
                onChange={(e) => setMenuName(e.target.value)}
                placeholder="Contoh: Mie Hompimpa Level 3 + Udang Keju"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-slate-900 focus:border-[#EE4D2D] focus:bg-white focus:outline-none"
              />
            </label>

            <label className="block space-y-1">
              <span className="font-semibold text-slate-700">Info singkat (opsional)</span>
              <textarea
                rows={2}
                value={info}
                onChange={(e) => setInfo(e.target.value)}
                placeholder="Satu kalimat padat, mis. Paket berdua, gratis 2 es teh."
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-slate-900 focus:border-[#EE4D2D] focus:bg-white focus:outline-none"
              />
            </label>

            <div className="grid grid-cols-3 gap-3">
              <label className="block space-y-1">
                <span className="font-semibold text-slate-700">Kategori</span>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-slate-900 focus:border-[#EE4D2D] focus:bg-white focus:outline-none"
                >
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block space-y-1">
                <span className="font-semibold text-slate-700">Kota (opsional)</span>
                <input
                  type="text"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  placeholder="Kosongkan untuk resto nasional"
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-slate-900 focus:border-[#EE4D2D] focus:bg-white focus:outline-none"
                />
              </label>
              <label className="block space-y-1">
                <span className="font-semibold text-slate-700">Waktu makan</span>
                <select
                  value={mealSlot}
                  onChange={(e) => setMealSlot(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-slate-900 focus:border-[#EE4D2D] focus:bg-white focus:outline-none"
                >
                  {MEAL_SLOTS.map((s) => (
                    <option key={s} value={s}>
                      {s || '—'}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <label className="block space-y-1">
              <span className="font-semibold text-slate-700">Tautan Shopee asli (dari aplikasi Shopee) *</span>
              <input
                type="url"
                required
                value={affiliateUrl}
                onChange={(e) => setAffiliateUrl(e.target.value)}
                placeholder="https://spf.shopee.co.id/... atau https://shope.ee/..."
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 font-mono text-slate-900 focus:border-[#EE4D2D] focus:bg-white focus:outline-none"
              />
              {affiliateUrl.trim() && (
                <span className={urlCheck.ok ? 'font-medium text-emerald-700' : 'font-medium text-red-600'}>
                  {urlCheck.ok ? 'Tautan Shopee valid.' : urlCheck.error}
                </span>
              )}
            </label>

            <label className="block space-y-1">
              <span className="font-semibold text-slate-700">Sub-ID (opsional, untuk pencocokan laporan)</span>
              <input
                type="text"
                value={subId}
                onChange={(e) => setSubId(e.target.value)}
                placeholder="Contoh: fb_1212_miegacoan"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 font-mono text-slate-900 focus:border-[#EE4D2D] focus:bg-white focus:outline-none"
              />
            </label>

            <label className="block space-y-1">
              <span className="font-semibold text-slate-700">URL Gambar (opsional)</span>
              <input
                type="text"
                value={imageUrl}
                onChange={(e) => setImageUrl(e.target.value)}
                placeholder="Contoh: /images/mie-gacoan.jpg"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 font-mono text-slate-900 focus:border-[#EE4D2D] focus:bg-white focus:outline-none"
              />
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

            {errors.length > 0 && (
              <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800 space-y-1">
                {errors.map((msg, i) => (
                  <p key={i}>• {msg}</p>
                ))}
              </div>
            )}
            {notice && (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">
                {notice}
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
                title={!canPublish ? 'Lengkapi merchant, menu, kota, tautan Shopee yang valid, dan semua checklist.' : undefined}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#EE4D2D] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#D73E1F] disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <Megaphone className="h-3.5 w-3.5" />
                <span>{saving ? 'Menyimpan...' : editingId ? 'Publish Perubahan' : 'Publish Rekomendasi'}</span>
              </button>
              {editingId && (
                <button
                  type="button"
                  onClick={resetForm}
                  className="rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Batal Edit
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Daftar rekomendasi */}
        <div className="border-t border-slate-200 px-6 py-4">
          <h3 className="text-sm font-bold text-slate-900">Rekomendasi Saya ({recommendations.length})</h3>
          {recommendations.length === 0 ? (
            <p className="mt-2 text-xs text-slate-500">
              Belum ada rekomendasi. Isi form di atas untuk publish tautan Shopee asli sebagai kartu rekomendasi.
            </p>
          ) : (
            <div className="mt-3 divide-y divide-slate-100">
              {recommendations.map((rec) => (
                <div key={rec.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                          rec.status === 'published' ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {rec.status === 'published' ? 'Published' : 'Draf'}
                      </span>
                      <span className="text-xs text-slate-500 tabular-nums">{rec.clicks} klik</span>
                      <span className="text-xs text-slate-500">
                        {rec.category}
                        {rec.city ? ` · ${rec.city}` : ''}
                      </span>
                    </div>
                    <p className="mt-1 text-sm font-semibold text-slate-900 truncate">
                      {rec.merchant}
                      {rec.branch ? ` · ${rec.branch}` : ''} — {rec.menuName}
                    </p>
                    <p className="text-xs text-slate-500 truncate font-mono">{rec.affiliateUrl}</p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <a
                      href={rec.affiliateUrl}
                      target="_blank"
                      rel="sponsored noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-[#EE4D2D] hover:text-[#EE4D2D]"
                    >
                      <ExternalLink className="h-3 w-3" />
                      <span>Cek Promo</span>
                    </a>
                    <button
                      type="button"
                      onClick={() => handleEdit(rec)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-[#EE4D2D] hover:text-[#EE4D2D]"
                    >
                      <Pencil className="h-3 w-3" />
                      <span>Edit</span>
                    </button>
                    {rec.status === 'published' ? (
                      <button
                        type="button"
                        disabled={busyId === rec.id}
                        onClick={() => handleUnpublishExisting(rec.id)}
                        className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-amber-500 hover:text-amber-700 disabled:opacity-60"
                      >
                        Unpublish
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={busyId === rec.id}
                        onClick={() => handlePublishExisting(rec.id)}
                        className="rounded-lg bg-[#EE4D2D] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#D73E1F] disabled:opacity-60"
                      >
                        Publish
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busyId === rec.id}
                      onClick={() => handleDeleteExisting(rec.id)}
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

      {/* --- Tautan untuk kartu promo showcase --- */}
      {promos.length > 0 && (
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="border-b border-slate-200 px-6 py-4">
          <h2 className="text-lg font-bold text-slate-900">Tautan Asli untuk Promo Showcase</h2>
          <p className="mt-1 text-xs text-slate-600 leading-relaxed">
            Kartu-kartu di bagian Promo Spesial awalnya tanpa tautan. Tempel tautan Shopee asli di
            sini supaya kartu tersebut juga menampilkan tombol &quot;Cek Promo&quot; — jadi semua
            tampilan postingan XaJian memakai tautan asli.
          </p>
        </div>
        <div className="divide-y divide-slate-100 px-6 py-2">
          {promos.map((promo) => (
            <div key={promo.id} className="flex flex-col sm:flex-row sm:items-center gap-3 py-3">
              <div className="min-w-0 sm:w-64 shrink-0">
                <p className="text-sm font-semibold text-slate-900 truncate">{promo.merchant}</p>
                <p className="text-xs text-slate-500 truncate">{promo.menuName}</p>
                {promo.affiliateUrl ? (
                  <p className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700">
                    <Check className="h-3 w-3" /> Tautan terpasang
                  </p>
                ) : (
                  <p className="mt-0.5 text-[11px] font-medium text-amber-700">Belum ada tautan</p>
                )}
              </div>
              <input
                type="url"
                value={promoLinks[promo.id] ?? promo.affiliateUrl ?? ''}
                onChange={(e) => setPromoLinks((prev) => ({ ...prev, [promo.id]: e.target.value }))}
                placeholder="https://spf.shopee.co.id/... atau https://shope.ee/..."
                className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 focus:border-[#EE4D2D] focus:bg-white focus:outline-none"
              />
              <button
                type="button"
                disabled={promoLinkBusy === promo.id}
                onClick={() => handleSavePromoLink(promo)}
                className="shrink-0 rounded-lg bg-[#EE4D2D] px-3 py-2 text-xs font-semibold text-white hover:bg-[#D73E1F] disabled:opacity-60"
              >
                Simpan Tautan
              </button>
            </div>
          ))}
        </div>
        {promoLinkNotice && (
          <div className="border-t border-slate-200 px-6 py-3 text-xs text-slate-700">{promoLinkNotice}</div>
        )}
      </section>
      )}
    </div>
  );
}
