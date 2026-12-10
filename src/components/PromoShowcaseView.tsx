import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Bike,
  Check,
  Clock,
  Copy,
  RefreshCw,
  Search,
  ShoppingBag,
  Sparkles,
  Ticket,
  Utensils,
  X,
} from 'lucide-react';
import type { MealSlot, Recommendation } from '../types';
import { NonJsonApiError, safeFetchJson } from '../utils/api';
import { trackGa4Event } from '../utils/ga4';

interface DailyCurationResult {
  headline: string;
  curatorNote: string;
  slots: Array<{
    mealSlot: string;
    menuId: string;
    pitchCopy: string;
    bestPostingHourWib: string;
  }>;
}

interface PromoShowcaseViewProps {
  recommendations: Recommendation[];
}

const CATEGORIES = ['Semua', 'Makanan Berat', 'Kopi & Minuman', 'Camilan Viral', 'Hemat Tanggal Tua'] as const;
const MEAL_SLOTS: Array<'Semua' | MealSlot> = ['Semua', 'Sarapan', 'Makan Siang', 'Ngopi Sore', 'Makan Malam'];

/**
 * Pencarian Pilihan ala ShopeeFood: ubin bergambar yang langsung menyaring
 * rekomendasi di bawah. Hanya kategori yang benar-benar punya menu di situs
 * yang ditampilkan, supaya ketukan tidak berakhir di hasil kosong.
 * Foto memakai gambar rekomendasi yang sudah ada (rute /images/...).
 */
const PENCARIAN_PILIHAN: Array<{ label: string; query: string; image: string }> = [
  { label: 'Mie Gacoan', query: 'mie gacoan', image: '/images/mie-gacoan.jpg' },
  { label: 'Udon', query: 'udon', image: '/images/marugame-beef-mala-udon.jpg' },
  { label: 'Ayam Geprek', query: 'geprek', image: '/images/geprek-bensu-ayam-geprek.jpg' },
  { label: 'KFC', query: 'kfc', image: '/images/kfc-doom-menu.jpg' },
  { label: "McDonald's", query: 'mcdonald', image: '/images/mcdonalds-panas.jpg' },
  { label: 'Pizza', query: 'pizza', image: '/images/pizza-hut-ramean.jpg' },
  { label: "Domino's Pizza", query: 'domino', image: '/images/dominos-beli-1-gratis-1.jpg' },
  { label: 'Mixue', query: 'mixue', image: '/images/mixue-sundae.jpg' },
  { label: 'Kopi', query: 'kopi', image: '/images/kopi-kenangan-cheesecake.jpg' },
  { label: 'Chatime', query: 'chatime', image: '/images/chatime-chocolate.jpg' },
  { label: 'Richeese Factory', query: 'richeese', image: '/images/richeese-spicy-honey-butter.jpg' },
  { label: 'Donat', query: 'donat', image: '/images/dunkin-donat-glaze.jpg' },
  { label: 'Es Teh', query: 'es teh', image: '/images/es-teh-jasmine-milk-tea.jpg' },
  { label: 'Burger', query: 'burger', image: '/images/burger-king-boss-whopper.jpg' },
  { label: 'Nasi', query: 'nasi', image: '/images/solaria-nasi-ayam-katsu.jpg' },
];

/**
 * Tautan langsung ke satu rekomendasi: ?rekomendasi=<slug-resto> (atau id).
 * Membuka beranda dengan detail rekomendasi itu langsung tampil, supaya
 * tautannya bisa dibagikan ke Facebook/WhatsApp. Contoh: ?rekomendasi=mie-gacoan
 */
function slugifyMerchant(merchant: string): string {
  return merchant
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function buildRecommendationLink(item: Recommendation): string {
  return `${window.location.origin}/?rekomendasi=${encodeURIComponent(slugifyMerchant(item.merchant))}`;
}

function findRecommendationByParam(
  items: Recommendation[],
  param: string | null,
): Recommendation | undefined {
  if (!param) return undefined;
  const wanted = param.trim().toLowerCase();
  return items.find((item) => item.id === param || slugifyMerchant(item.merchant) === wanted);
}

/**
 * Cara pesan yang jujur: tidak ada klaim harga/diskon/voucher. Harga, promo,
 * dan ketersediaan hanya bisa dicek di aplikasi Shopee saat pengunjung
 * mengklik tautan secara sukarela (S&K Pasal 6.4).
 */
const ORDER_STEPS = [
  {
    step: 1,
    title: 'Pilih Menu Rekomendasi',
    desc: 'Jelajahi daftar menu pilihan hari ini dari resto nasional.',
    highlight: 'Rekomendasi diperbarui berkala',
  },
  {
    step: 2,
    title: 'Baca Artikel & Buka Tautan',
    desc: 'Buka artikel terkait, lalu klik tautan ke Shopee di dalamnya bila kamu memang ingin melihat menunya.',
    highlight: 'Tautan hanya terbuka saat kamu klik',
  },
  {
    step: 3,
    title: 'Cek Harga & Promo di Aplikasi',
    desc: 'Harga, promo, dan ketersediaan dapat berubah — semuanya dicek langsung di aplikasi Shopee.',
    highlight: 'Cek promo hari ini di Shopee',
  },
  {
    step: 4,
    title: 'Pesan & Diantar',
    desc: 'Lanjutkan pemesanan di aplikasi dan pesananmu diantar ke lokasi.',
    highlight: 'Pembayaran mengikuti aplikasi Shopee',
  },
];

export function PromoShowcaseView({ recommendations }: PromoShowcaseViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('Semua');
  const [selectedSlot, setSelectedSlot] = useState<'Semua' | MealSlot>('Semua');
  const [sortBy, setSortBy] = useState<'recommended' | 'name'>('recommended');
  const [imgErrors, setImgErrors] = useState<Record<string, boolean>>({});
  const [activeGuideStep, setActiveGuideStep] = useState(1);

  // Detail menu — tampilan utuh sebelum ke Shopee (bukan lompat langsung).
  const [activeDetailMenu, setActiveDetailMenu] = useState<Recommendation | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  // Daily AI Curation state
  const [curating, setCurating] = useState(false);
  const [curationError, setCurationError] = useState<string | null>(null);
  const [dailyCuration, setDailyCuration] = useState<DailyCurationResult | null>(null);

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = { Semua: recommendations.length };
    for (const item of recommendations) {
      counts[item.category] = (counts[item.category] || 0) + 1;
    }
    return counts;
  }, [recommendations]);

  const filteredRecommendations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return recommendations
      .filter((item) => {
        if (selectedCategory !== 'Semua' && item.category !== selectedCategory) return false;
        if (selectedSlot !== 'Semua' && item.mealSlot !== selectedSlot) return false;
        if (
          q &&
          !item.menuName.toLowerCase().includes(q) &&
          !item.merchant.toLowerCase().includes(q) &&
          !item.category.toLowerCase().includes(q)
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (sortBy === 'name') return a.merchant.localeCompare(b.merchant, 'id');
        return 0;
      });
  }, [recommendations, searchQuery, selectedCategory, selectedSlot, sortBy]);

  const spotlightDishes = useMemo(() => {
    return recommendations.slice(0, 3);
  }, [recommendations]);

  const heroFeaturedDish = spotlightDishes[0] || recommendations[0];

  const syncRecommendationParam = (item: Recommendation | null) => {
    const params = new URLSearchParams(window.location.search);
    if (item) {
      params.set('rekomendasi', slugifyMerchant(item.merchant));
    } else {
      params.delete('rekomendasi');
    }
    const query = params.toString();
    window.history.replaceState(
      null,
      '',
      `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`,
    );
  };

  const closeDetail = () => {
    setActiveDetailMenu(null);
    setCopiedLink(false);
    syncRecommendationParam(null);
  };

  const openDetail = (item: Recommendation, triggerSource: string) => {
    setActiveDetailMenu(item);
    setCopiedLink(false);
    syncRecommendationParam(item);
    trackGa4Event('view_promo_detail', {
      merchant: item.merchant,
      menu_id: item.id,
      trigger_source: triggerSource,
    });
  };

  // Tautan langsung: ?rekomendasi=mie-gacoan (atau id) membuka detailnya
  // begitu daftar rekomendasi termuat.
  useEffect(() => {
    if (recommendations.length === 0 || activeDetailMenu) return;
    const target = findRecommendationByParam(
      recommendations,
      new URLSearchParams(window.location.search).get('rekomendasi'),
    );
    if (target) openDetail(target, 'deep_link');
  }, [recommendations]);

  const handleCopyRecommendationLink = async (item: Recommendation) => {
    const link = buildRecommendationLink(item);
    try {
      await navigator.clipboard.writeText(link);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      window.prompt('Salin tautan rekomendasi ini:', link);
    }
  };

  /**
   * Tombol "Cek Promo" di dalam detail: membuka tautan Shopee asli di tab
   * baru (aplikasi Shopee menampilkan cabang terdekat dari lokasi
   * pengunjung) dan mencatat klik anonim. Klik di kartu hanya membuka
   * detail — tidak langsung ke Shopee.
   */
  const handleCheckPromo = (item: Recommendation) => {
    fetch(`/api/recommendations/${encodeURIComponent(item.id)}/click`, { method: 'POST' }).catch(() => {});
    trackGa4Event('promo_check_click', { merchant: item.merchant, menu_id: item.id });
    if (item.affiliateUrl) {
      window.open(item.affiliateUrl, '_blank', 'noopener,noreferrer');
    }
  };

  const handleRunDailyCuration = async () => {
    setCurating(true);
    setCurationError(null);
    try {
      const { ok, data } = await safeFetchJson<{
        curation?: DailyCurationResult;
        error?: string;
      }>('/api/ai/curate-daily-menu', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          focus: selectedCategory === 'Semua' ? 'Hemat & Viral Indonesia' : selectedCategory,
        }),
      });
      if (!ok || !data.curation) {
        throw new Error(data.error || 'Gagal menyegarkan rekomendasi harian.');
      }
      setDailyCuration(data.curation);
      trackGa4Event('refresh_daily_recommendations', { category: selectedCategory });
    } catch (err) {
      if (err instanceof NonJsonApiError) {
        const filteredPool = filteredRecommendations.length > 0 ? filteredRecommendations : recommendations;
        const slotsOrder: MealSlot[] = ['Sarapan', 'Makan Siang', 'Ngopi Sore', 'Makan Malam'];
        const hours: Record<MealSlot, string> = {
          Sarapan: '07.30 WIB',
          'Makan Siang': '11.45 WIB',
          'Ngopi Sore': '15.30 WIB',
          'Makan Malam': '19.00 WIB',
        };
        setDailyCuration({
          headline: 'Rekomendasi Hari Ini',
          curatorNote:
            'Dipilih otomatis berdasarkan menu yang sedang direkomendasikan. Harga, promo, dan ketersediaan dapat berubah — cek di aplikasi Shopee.',
          slots: slotsOrder.map((slot, idx) => {
            const match =
              filteredPool.find((p) => p.mealSlot === slot) ||
              recommendations.find((p) => p.mealSlot === slot) ||
              filteredPool[idx % filteredPool.length];
            return {
              mealSlot: slot,
              menuId: match.id,
              pitchCopy: `Rekomendasi ${match.menuName} dari ${match.merchant} — cek harga & promo terbaru di aplikasi Shopee.`,
              bestPostingHourWib: hours[slot],
            };
          }),
        });
        trackGa4Event('refresh_daily_recommendations', { category: selectedCategory, mode: 'local' });
      } else {
        setCurationError(err instanceof Error ? err.message : 'Terjadi kendala saat menyegarkan rekomendasi.');
      }
    } finally {
      setCurating(false);
    }
  };

  return (
    <div id="beranda" className="space-y-12">
      {/* 1. Hero Banner */}
      <section className="rounded-2xl overflow-hidden bg-gradient-to-br from-[#F53D2D] via-[#EE4D2D] to-[#FF6633] text-white shadow-sm">
        <div className="grid grid-cols-1 lg:grid-cols-12 items-stretch">
          <div className="lg:col-span-7 p-7 sm:p-10 lg:p-12 flex flex-col justify-between gap-7">
            <div className="space-y-4">
              <div className="text-xs sm:text-sm font-semibold text-white/90">
                Rekomendasi Kuliner Pilihan Hadir di XaJian
              </div>
              <h1 className="text-3xl sm:text-4xl lg:text-[44px] font-extrabold tracking-tight leading-[1.12] [text-wrap:balance]">
                Makan Enak, Tetap Hemat
              </h1>
              <p className="text-lg sm:text-xl font-bold text-white leading-snug">
                Pesan Sekarang, langsung diantar.
              </p>
              <p className="text-sm sm:text-base text-white/90 leading-relaxed max-w-xl">
                Rekomendasi menu dari resto nasional — Mie Gacoan, KFC, McDonald&apos;s, dan
                lainnya, dipilih untukmu setiap hari. Harga, promo, dan ketersediaan dapat
                berubah — silakan cek di aplikasi Shopee.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-2">
                <a
                  href="#perbandingan-promo"
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-white px-6 py-3 text-sm font-bold text-[#EE4D2D] hover:bg-orange-50 transition-colors whitespace-nowrap shrink-0 shadow-sm"
                >
                  <ShoppingBag className="h-4 w-4" />
                  <span>Cek promo hari ini di Shopee</span>
                </a>
                <a
                  href="#artikel"
                  className="inline-flex items-center justify-center gap-2 rounded-xl border border-white/40 bg-white/10 px-5 py-3 text-sm font-semibold text-white hover:bg-white/20 transition-colors whitespace-nowrap shrink-0"
                >
                  <span>Lihat Artikel</span>
                  <ArrowRight className="h-4 w-4" />
                </a>
              </div>
            </div>

            {/* Interactive 3-Dish Spotlight inside Orange Banner */}
            <div className="space-y-2.5 pt-3 border-t border-white/20">
              <div className="flex items-center justify-between text-xs text-white/90">
                <span className="font-bold">Klik Foto Menu Pilihan untuk Lihat Detail</span>
                <span className="font-medium">Update Harian</span>
              </div>
              <div className="grid grid-cols-3 gap-3">
                {spotlightDishes.map((dish) => (
                  <button
                    key={dish.id}
                    type="button"
                    onClick={() => openDetail(dish, 'hero_spotlight_tile')}
                    className="group relative text-left rounded-xl bg-white text-slate-900 overflow-hidden transition-transform duration-200 hover:-translate-y-0.5 shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                  >
                    <div className="relative aspect-[4/3] w-full overflow-hidden bg-slate-100">
                      {dish.imageUrl ? (
                        <img
                          src={dish.imageUrl}
                          alt={dish.menuName}
                          referrerPolicy="no-referrer"
                          className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                        />
                      ) : (
                        <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-[#FFF4F1] to-slate-100 p-6 text-center">
                          <Utensils className="h-8 w-8 text-[#EE4D2D] mb-2" />
                          <span className="text-xs font-medium text-slate-700">{dish.merchant}</span>
                        </div>
                      )}
                      <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/15 to-transparent" />
                      <div className="absolute bottom-1.5 left-2 right-2 text-white">
                        <div className="text-[11px] font-bold text-[#FFB4A2]">{dish.category}</div>
                        <div className="text-sm font-extrabold truncate">{dish.merchant}</div>
                      </div>
                    </div>
                    <div className="p-2">
                      <div className="text-xs font-bold text-slate-900 truncate">{dish.menuName}</div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Right Column: Full-Bleed Clickable Culinary Feast Photo */}
          <button
            type="button"
            onClick={() => heroFeaturedDish && openDetail(heroFeaturedDish, 'hero_main_image')}
            className="lg:col-span-5 group relative min-h-[300px] lg:min-h-full bg-orange-950/20 text-left overflow-hidden cursor-pointer focus-visible:outline-none"
            aria-label="Klik gambar hidangan untuk melihat detail rekomendasi unggulan"
          >
            {!imgErrors['hero'] ? (
              <img
                src="/images/mie-gacoan-hero.jpg"
                alt="Promo Mie Gacoan — Diskon Spesial hingga 50%"
                referrerPolicy="no-referrer"
                onError={() => setImgErrors((prev) => ({ ...prev, hero: true }))}
                className="h-full w-full object-cover lg:h-full transition-transform duration-500 group-hover:scale-105"
              />
            ) : (
              <div className="flex h-full w-full flex-col items-center justify-center bg-[#D73E1F] p-8 text-center">
                <Utensils className="h-10 w-10 text-white mb-2" />
                <p className="text-sm font-semibold text-white">Kuliner Pilihan Indonesia</p>
              </div>
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent" />
            <div className="absolute bottom-0 left-0 right-0 p-6 text-white space-y-1.5">
              <div className="text-xs font-semibold text-[#FFB4A2]">Rekomendasi Utama</div>
              <div className="text-xl font-extrabold leading-snug">
                {heroFeaturedDish ? heroFeaturedDish.merchant : 'Kuliner Pilihan Indonesia'}
              </div>
              {heroFeaturedDish && (
                <div className="text-sm font-medium text-white/90">{heroFeaturedDish.menuName}</div>
              )}
              <div className="flex items-center justify-between pt-1">
                <span className="text-sm font-medium text-white/90">Cek harga &amp; promo di aplikasi Shopee</span>
                <span className="inline-flex items-center gap-1 rounded-lg bg-[#EE4D2D] px-3 py-1.5 text-xs font-bold text-white">
                  Lihat Detail
                  <ArrowRight className="h-3.5 w-3.5" />
                </span>
              </div>
            </div>
          </button>
        </div>
      </section>

      {/* 2. Prominent Search Bar, Promo Type & Category Filter Hub */}
      <section aria-label="Pencarian Menu dan Kategori" className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-7 shadow-sm space-y-5">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            trackGa4Event('search_promo', { query: searchQuery, category: selectedCategory });
            document.getElementById('perbandingan-promo')?.scrollIntoView({ behavior: 'smooth' });
          }}
          className="flex flex-col sm:flex-row gap-3"
        >
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 h-5 w-5 text-[#EE4D2D]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari merchant atau menu (mis. Mie Gacoan, KFC, Mixue)..."
              aria-label="Cari merchant makanan atau menu"
              className="w-full rounded-xl border-2 border-slate-200 bg-slate-50 pl-11 pr-10 py-3.5 text-sm sm:text-base text-slate-900 placeholder:text-slate-400 focus:border-[#EE4D2D] focus:bg-white focus:outline-none transition-colors"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 flex h-7 w-7 items-center justify-center rounded-full text-slate-400 hover:bg-slate-200 hover:text-slate-700"
                aria-label="Hapus pencarian"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          <button
            type="submit"
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#EE4D2D] px-6 py-3.5 text-sm font-bold text-white hover:bg-[#D73E1F] transition-colors whitespace-nowrap shrink-0 shadow-sm"
          >
            <Search className="h-4 w-4" />
            <span>Cari Menu</span>
          </button>
        </form>

        {/* Quick Merchant Shortcuts */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-500">
          <span className="font-semibold text-slate-700">Pencarian Populer:</span>
          {['Mie Gacoan', 'KFC', 'Mixue', 'Pizza Hut'].map((term) => (
            <button
              key={term}
              type="button"
              onClick={() => {
                setSearchQuery(term);
                document.getElementById('perbandingan-promo')?.scrollIntoView({ behavior: 'smooth' });
              }}
              className="font-medium text-[#EE4D2D] hover:underline whitespace-nowrap shrink-0"
            >
              {term}
            </button>
          ))}
        </div>

        {/* Category Filter Tabs */}
        <div className="flex flex-col gap-3 pt-4 border-t border-slate-100">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-100 rounded-xl">
              {CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setSelectedCategory(cat)}
                  className={`px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                    selectedCategory === cat
                      ? 'bg-[#EE4D2D] text-white shadow-sm'
                      : 'text-slate-700 hover:text-slate-900 hover:bg-white/60'
                  }`}
                >
                  {cat} ({categoryCounts[cat] || 0})
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as 'recommended' | 'name')}
                aria-label="Urutkan rekomendasi"
                className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 focus:border-[#EE4D2D] focus:outline-none"
              >
                <option value="recommended">Paling Direkomendasikan</option>
                <option value="name">Nama Merchant A–Z</option>
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {MEAL_SLOTS.map((slot) => (
                <button
                  key={slot}
                  type="button"
                  onClick={() => setSelectedSlot(slot)}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    selectedSlot === slot
                      ? 'bg-white text-slate-900 shadow-sm font-semibold'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {slot}
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* 2b. Pencarian Pilihan ala ShopeeFood */}
      <section aria-label="Pencarian Pilihan" className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-7 shadow-sm space-y-4">
        <div>
          <h2 className="text-lg font-bold tracking-tight text-slate-900">Pencarian Pilihan</h2>
          <p className="mt-0.5 text-sm text-slate-600">Ketuk salah satu untuk langsung mencari menunya.</p>
        </div>
        <div className="grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-5 gap-3 sm:gap-4">
          {PENCARIAN_PILIHAN.map((tile) => (
            <button
              key={tile.label}
              type="button"
              onClick={() => {
                setSearchQuery(tile.query);
                setSelectedCategory('Semua');
                setSelectedSlot('Semua');
                trackGa4Event('search_promo', { query: tile.query, category: 'Semua' });
                document.getElementById('perbandingan-promo')?.scrollIntoView({ behavior: 'smooth' });
              }}
              className="group flex flex-col items-center gap-2 text-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#EE4D2D] rounded-xl"
              aria-label={`Cari ${tile.label}`}
            >
              <span className="relative aspect-square w-full overflow-hidden rounded-xl bg-slate-100">
                {!imgErrors[`pilihan:${tile.label}`] ? (
                  <img
                    src={tile.image}
                    alt={tile.label}
                    referrerPolicy="no-referrer"
                    loading="lazy"
                    onError={() =>
                      setImgErrors((prev) => ({ ...prev, [`pilihan:${tile.label}`]: true }))
                    }
                    className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                  />
                ) : (
                  <span className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-[#FFF4F1] to-slate-100 p-2">
                    <Utensils className="h-6 w-6 text-[#EE4D2D]" />
                  </span>
                )}
              </span>
              <span className="text-xs sm:text-sm font-medium text-slate-800 leading-tight line-clamp-2">
                {tile.label}
              </span>
            </button>
          ))}
        </div>
      </section>

      {/* 3. Rekomendasi Menu */}
      <section id="perbandingan-promo" className="space-y-6 scroll-mt-20">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
          <div>
            <h2 className="text-2xl font-bold tracking-tight text-slate-900">Rekomendasi Menu Pilihan</h2>
            <p className="mt-1 text-sm text-slate-600">
              Klik gambar hidangan apa saja untuk melihat detail menu. Harga, promo, dan
              ketersediaan dapat berubah — cek di aplikasi Shopee.
            </p>
          </div>
          <div className="text-xs font-semibold text-slate-500 tabular-nums">
            Menampilkan {filteredRecommendations.length} dari {recommendations.length} menu
          </div>
        </div>

        {filteredRecommendations.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white p-12 text-center">
            <p className="text-sm font-semibold text-slate-800">Tidak ada menu yang cocok dengan filter saat ini.</p>
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setSelectedCategory('Semua');
                setSelectedSlot('Semua');
              }}
              className="mt-3 rounded-lg bg-[#EE4D2D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#D73E1F]"
            >
              Reset Semua Filter
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {filteredRecommendations.map((item) => (
              <article
                key={item.id}
                className="group flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white transition-all duration-200 hover:-translate-y-0.5 hover:border-[#EE4D2D]/50 hover:shadow-md"
              >
                <button
                  type="button"
                  onClick={() => openDetail(item, 'card_image')}
                  className="relative aspect-[4/3] w-full bg-slate-100 overflow-hidden text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#EE4D2D]"
                  aria-label={`Lihat detail ${item.menuName} di ${item.merchant}`}
                >
                  {item.imageUrl && !imgErrors[item.id] ? (
                    <img
                      src={item.imageUrl}
                      alt={`${item.menuName} di ${item.merchant}`}
                      referrerPolicy="no-referrer"
                      onError={() => setImgErrors((prev) => ({ ...prev, [item.id]: true }))}
                      className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                    />
                  ) : (
                    <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-[#FFF4F1] to-slate-100 p-6 text-center">
                      <Utensils className="h-8 w-8 text-[#EE4D2D] mb-2" />
                      <span className="text-xs font-medium text-slate-700">{item.merchant}</span>
                    </div>
                  )}

                  <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/15 to-transparent" />
                  <div className="absolute bottom-3 left-3 right-3 flex items-end justify-between gap-2 text-white">
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-[#FFB4A2]">{item.category}</div>
                      <div className="text-xl font-extrabold leading-tight drop-shadow">{item.merchant}</div>
                    </div>
                    {item.mealSlot && (
                      <span className="shrink-0 rounded-lg bg-white/95 px-2.5 py-1 text-[11px] font-bold text-[#EE4D2D]">
                        {item.mealSlot}
                      </span>
                    )}
                  </div>
                </button>

                <div className="flex flex-1 flex-col justify-between p-5 gap-4">
                  <div className="space-y-2">
                    <button
                      type="button"
                      onClick={() => openDetail(item, 'card_title')}
                      className="text-left text-base font-bold text-slate-900 leading-snug line-clamp-2 hover:text-[#EE4D2D] transition-colors"
                    >
                      {item.menuName}
                    </button>

                    {item.info && (
                      <p className="text-xs text-slate-500 leading-relaxed">{item.info}</p>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => openDetail(item, 'card_cta')}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#EE4D2D] px-3 py-2.5 text-xs font-bold text-white hover:bg-[#D73E1F] transition-colors whitespace-nowrap shrink-0"
                  >
                    <ShoppingBag className="h-3.5 w-3.5 shrink-0" />
                    <span>Cek promo hari ini di Shopee</span>
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {/* 4. Tiga Nilai Utama */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#FFF4F1] text-[#EE4D2D]">
            <Bike className="h-5 w-5" />
          </div>
          <h2 className="text-lg font-bold text-slate-900">Diantarkan Langsung</h2>
          <p className="text-sm text-slate-600 leading-relaxed">
            Pesan makanan favoritmu dari merchant terdekat dan nikmati pengiriman cepat sampai depan pintu.
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#FFF4F1] text-[#EE4D2D]">
            <Ticket className="h-5 w-5" />
          </div>
          <h2 className="text-lg font-bold text-slate-900">Cek Promo di Aplikasi</h2>
          <p className="text-sm text-slate-600 leading-relaxed">
            Harga, promo, dan ketersediaan dapat berubah — semuanya dicek langsung di
            aplikasi Shopee saat kamu mengklik tautan.
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#FFF4F1] text-[#EE4D2D]">
            <Utensils className="h-5 w-5" />
          </div>
          <h2 className="text-lg font-bold text-slate-900">Pilihan Hidangan Beragam</h2>
          <p className="text-sm text-slate-600 leading-relaxed">
            Dari sarapan hemat, makan siang kantor, kopi susu gula aren sore, hingga camilan viral malam hari tersedia lengkap.
          </p>
        </div>
      </section>

      {/* 5. Panduan Pesan + Rekomendasi Harian */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div id="cara-pesan" className="lg:col-span-5 rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 flex flex-col justify-between gap-6 scroll-mt-20">
          <div className="space-y-2">
            <div className="text-xs font-bold text-[#EE4D2D]">Panduan Pesan</div>
            <h2 className="text-xl font-bold text-slate-900">Cara Pesan dengan Mudah</h2>
            <p className="text-xs text-slate-600">
              Ikuti 4 langkah singkat untuk menemukan menu favorit dan memesan lewat aplikasi Shopee.
            </p>
          </div>

          <div className="space-y-2.5">
            {ORDER_STEPS.map((s) => {
              const active = activeGuideStep === s.step;
              return (
                <button
                  key={s.step}
                  type="button"
                  onClick={() => setActiveGuideStep(s.step)}
                  className={`w-full text-left rounded-xl border p-4 transition-colors ${
                    active ? 'border-[#EE4D2D] bg-[#FFF4F1]' : 'border-slate-200 bg-white hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <span
                      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold tabular-nums ${
                        active ? 'bg-[#EE4D2D] text-white' : 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      {s.step}
                    </span>
                    <div className="space-y-1">
                      <div className="text-sm font-bold text-slate-900">{s.title}</div>
                      {active && (
                        <>
                          <p className="text-xs text-slate-600 leading-relaxed">{s.desc}</p>
                          <div className="text-[11px] font-semibold text-[#EE4D2D]">{s.highlight}</div>
                        </>
                      )}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Right: Automated Daily Recommendation Engine */}
        <div id="rekomendasi-harian" className="lg:col-span-7 rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 flex flex-col justify-between gap-6 scroll-mt-20">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-100 pb-4">
            <div>
              <h2 className="text-xl font-bold text-slate-900">Rekomendasi Kuliner Harian</h2>
              <p className="mt-1 text-xs text-slate-600">
                Pilihan otomatis untuk 4 waktu makan Indonesia. Klik foto untuk melihat detail menu.
              </p>
            </div>
            <button
              type="button"
              onClick={handleRunDailyCuration}
              disabled={curating}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
            >
              {curating ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4 text-[#EE4D2D]" />}
              <span>{curating ? 'Menyegarkan...' : 'Segarkan Pilihan Hari Ini'}</span>
            </button>
          </div>

          {curationError && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">{curationError}</div>
          )}

          {dailyCuration && (
            <div className="rounded-xl bg-[#FFF4F1] p-4 space-y-1 border border-[#EE4D2D]/20">
              <div className="text-sm font-bold text-slate-900">{dailyCuration.headline}</div>
              <p className="text-xs leading-relaxed text-slate-700">{dailyCuration.curatorNote}</p>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {(['Sarapan', 'Makan Siang', 'Ngopi Sore', 'Makan Malam'] as MealSlot[]).map((slot) => {
              const matchedAi = dailyCuration?.slots?.find((s) => s.mealSlot.toLowerCase().includes(slot.toLowerCase()));
              const fallbackMenu = recommendations.find((p) => p.mealSlot === slot) || recommendations[0];
              const displayMenu = (matchedAi && recommendations.find((p) => p.id === matchedAi.menuId)) || fallbackMenu;

              const defaultHours: Record<MealSlot, string> = {
                Sarapan: '06.30 - 09.00 WIB',
                'Makan Siang': '11.00 - 13.30 WIB',
                'Ngopi Sore': '14.30 - 16.30 WIB',
                'Makan Malam': '18.00 - 20.30 WIB',
              };

              return (
                <div key={slot} className="flex gap-3.5 rounded-xl border border-slate-200 p-3 hover:border-[#EE4D2D]/50 transition-colors">
                  <button
                    type="button"
                    onClick={() => displayMenu && openDetail(displayMenu, 'daily_slot_image')}
                    className="group relative h-24 w-24 shrink-0 overflow-hidden rounded-lg bg-slate-100 cursor-pointer"
                  >
                    {displayMenu?.imageUrl ? (
                      <img
                        src={displayMenu.imageUrl}
                        alt={displayMenu.menuName}
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-[#FFF4F1] to-slate-100">
                        <Utensils className="h-6 w-6 text-[#EE4D2D]" />
                      </div>
                    )}
                  </button>

                  <div className="min-w-0 flex-1 flex flex-col justify-between">
                    <div>
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="font-bold text-[#EE4D2D]">{slot}</span>
                        <span className="inline-flex items-center gap-1 text-slate-400 font-mono tabular-nums">
                          <Clock className="h-3 w-3" />
                          {matchedAi?.bestPostingHourWib || defaultHours[slot]}
                        </span>
                      </div>
                      <h3 className="mt-0.5 text-sm font-bold text-slate-900 truncate">{displayMenu?.merchant}</h3>
                      <p className="text-xs text-slate-500 line-clamp-1">{displayMenu?.menuName}</p>
                      {matchedAi && <p className="mt-1 text-xs text-slate-600 line-clamp-2">{matchedAi.pitchCopy}</p>}
                    </div>

                    <div className="flex items-center justify-end pt-2">
                      <button
                        type="button"
                        onClick={() => displayMenu && openDetail(displayMenu, 'daily_slot_cta')}
                        className="text-xs font-bold text-[#EE4D2D] hover:underline"
                      >
                        Lihat Detail
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Detail Menu Modal */}
      {activeDetailMenu && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-label={activeDetailMenu.menuName}
          onClick={() => closeDetail()}
        >
          <div
            className="relative w-full max-w-lg overflow-hidden rounded-2xl bg-white shadow-2xl border border-slate-200"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="relative aspect-[16/10] w-full bg-slate-100">
              {activeDetailMenu.imageUrl ? (
                <img
                  src={activeDetailMenu.imageUrl}
                  alt={activeDetailMenu.menuName}
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-[#FFF4F1] to-slate-100 p-6 text-center">
                  <Utensils className="h-10 w-10 text-[#EE4D2D] mb-2" />
                  <span className="text-sm font-medium text-slate-700">{activeDetailMenu.merchant}</span>
                </div>
              )}
              <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent" />
              <button
                type="button"
                onClick={() => closeDetail()}
                className="absolute top-3 right-3 flex h-10 w-10 items-center justify-center rounded-full bg-black/50 text-white hover:bg-black/75 transition-colors"
                aria-label="Tutup detail menu"
              >
                <X className="h-5 w-5" />
              </button>
              <div className="absolute bottom-4 left-5 right-5 text-white">
                <div className="text-xl font-extrabold leading-snug drop-shadow">{activeDetailMenu.merchant}</div>
                <div className="mt-0.5 text-sm font-semibold text-white/90">{activeDetailMenu.menuName}</div>
              </div>
            </div>

            <div className="p-6 space-y-5">
              <div className="flex flex-wrap gap-2 text-xs">
                <span className="rounded-full bg-[#FFF4F1] px-3 py-1 font-semibold text-[#EE4D2D]">{activeDetailMenu.category}</span>
                {activeDetailMenu.mealSlot && (
                  <span className="rounded-full bg-slate-100 px-3 py-1 font-semibold text-slate-700">{activeDetailMenu.mealSlot}</span>
                )}
              </div>

              {activeDetailMenu.info && (
                <p className="text-sm text-slate-600 leading-relaxed">{activeDetailMenu.info}</p>
              )}
              <p className="text-sm text-slate-600 leading-relaxed">
                Harga, promo, dan ketersediaan menu ini dapat berubah — silakan cek langsung
                di aplikasi Shopee. XaJian tidak menampilkan harga sebagai fakta.
              </p>

              <button
                type="button"
                onClick={() => {
                  const item = activeDetailMenu;
                  closeDetail();
                  handleCheckPromo(item);
                }}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#EE4D2D] px-5 py-3.5 text-sm font-bold text-white hover:bg-[#D73E1F] transition-colors shadow-sm"
              >
                <ShoppingBag className="h-4 w-4" />
                <span>Cek promo hari ini di Shopee</span>
              </button>

              <button
                type="button"
                onClick={() => handleCopyRecommendationLink(activeDetailMenu)}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-5 py-3 text-sm font-bold text-slate-700 hover:bg-slate-50 transition-colors"
              >
                {copiedLink ? <Check className="h-4 w-4 text-emerald-600" /> : <Copy className="h-4 w-4" />}
                <span>{copiedLink ? 'Tautan disalin' : 'Salin tautan rekomendasi ini'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
