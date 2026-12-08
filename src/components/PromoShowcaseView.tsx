import { useMemo, useState } from 'react';
import {
  ArrowRight,
  Bike,
  Check,
  Clock,
  RefreshCw,
  Search,
  ShoppingBag,
  Sparkles,
  Ticket,
  Utensils,
  X,
} from 'lucide-react';
import type { AdPlatform, MealSlot, PromoMenu } from '../types';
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
  promos: PromoMenu[];
  onTrackClick: (menuId: string, platform: AdPlatform, subId?: string) => Promise<void>;
}

const CATEGORIES = ['Semua', 'Makanan Berat', 'Kopi & Minuman', 'Camilan Viral', 'Hemat Tanggal Tua'] as const;
const CITIES = ['Semua Kota', 'Jakarta Selatan', 'Bandung', 'Surabaya', 'Yogyakarta', 'Medan'] as const;
const MEAL_SLOTS: Array<'Semua' | MealSlot> = ['Semua', 'Sarapan', 'Makan Siang', 'Ngopi Sore', 'Makan Malam'];

/**
 * Cara pesan yang jujur: tidak ada klaim harga/diskon/voucher. Harga, promo,
 * dan ketersediaan hanya bisa dicek di aplikasi Shopee saat pengunjung
 * mengklik tautan secara sukarela (S&K Pasal 6.4).
 */
const ORDER_STEPS = [
  {
    step: 1,
    title: 'Pilih Menu Rekomendasi',
    desc: 'Jelajahi daftar menu pilihan hari ini dari merchant lokal populer.',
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

function getTrafficContextFromUrl(): { platform: AdPlatform; subId?: string } {
  if (typeof window === 'undefined') return { platform: 'organic' };
  const params = new URLSearchParams(window.location.search);
  const utm = params.get('utm_source');
  const subId = params.get('sub_id') || undefined;
  if (utm === 'facebook_ads' || utm === 'google_ads' || utm === 'tiktok_ads') {
    return { platform: utm, subId };
  }
  return { platform: 'organic', subId };
}

export function PromoShowcaseView({ promos, onTrackClick }: PromoShowcaseViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('Semua');
  const [selectedPromoType, setSelectedPromoType] = useState<'semua' | 'trending'>('semua');
  const [selectedCity, setSelectedCity] = useState<string>('Semua Kota');
  const [selectedSlot, setSelectedSlot] = useState<'Semua' | MealSlot>('Semua');
  const [sortBy, setSortBy] = useState<'recommended' | 'name'>('recommended');
  const [lastClickNotice, setLastClickNotice] = useState<string | null>(null);
  const [imgErrors, setImgErrors] = useState<Record<string, boolean>>({});
  const [activeGuideStep, setActiveGuideStep] = useState(1);

  // Detail menu (menggantikan modal "quick order" berisi harga & voucher)
  const [activeDetailMenu, setActiveDetailMenu] = useState<PromoMenu | null>(null);

  // Daily AI Curation state
  const [curating, setCurating] = useState(false);
  const [curationError, setCurationError] = useState<string | null>(null);
  const [dailyCuration, setDailyCuration] = useState<DailyCurationResult | null>(null);

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = { Semua: promos.length };
    for (const item of promos) {
      counts[item.category] = (counts[item.category] || 0) + 1;
    }
    return counts;
  }, [promos]);

  const filteredPromos = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return promos
      .filter((item) => {
        if (selectedCategory !== 'Semua' && item.category !== selectedCategory) return false;
        if (selectedCity !== 'Semua Kota' && item.city !== selectedCity) return false;
        if (selectedSlot !== 'Semua' && item.mealSlot !== selectedSlot) return false;
        if (selectedPromoType === 'trending' && !item.isTrending) return false;
        if (
          q &&
          !item.menuName.toLowerCase().includes(q) &&
          !item.merchant.toLowerCase().includes(q) &&
          !item.category.toLowerCase().includes(q) &&
          !item.city.toLowerCase().includes(q)
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (sortBy === 'name') return a.merchant.localeCompare(b.merchant, 'id');
        return Number(b.isTrending) - Number(a.isTrending) || a.merchant.localeCompare(b.merchant, 'id');
      });
  }, [promos, searchQuery, selectedCategory, selectedPromoType, selectedCity, selectedSlot, sortBy]);

  const spotlightDishes = useMemo(() => {
    return [...promos].sort((a, b) => Number(b.isTrending) - Number(a.isTrending)).slice(0, 3);
  }, [promos]);

  const heroFeaturedDish = spotlightDishes[0] || promos[0];

  const openDetail = (item: PromoMenu, triggerSource: string) => {
    setActiveDetailMenu(item);
    trackGa4Event('view_promo_detail', {
      merchant: item.merchant,
      menu_id: item.id,
      trigger_source: triggerSource,
    });
  };

  /**
   * Tombol "Cek Promo": kalau admin sudah memasang tautan Shopee asli untuk
   * menu ini, tautan dibuka di tab baru (aplikasi Shopee menampilkan cabang
   * terdekat dari lokasi pengunjung). Kalau belum ada tautan, klik hanya
   * dicatat anonim dan menampilkan pemberitahuan jujur — tidak mengarah ke
   * mana pun.
   */
  const handleCheckPromo = async (item: PromoMenu) => {
    const { platform, subId } = getTrafficContextFromUrl();
    try {
      await onTrackClick(item.id, platform, subId || item.subIdDefault);
      trackGa4Event('promo_check_click', { merchant: item.merchant, menu_id: item.id });
    } catch {
      // Pencatatan anonim gagal — lanjutkan membuka tautan bila ada.
    }
    if (item.affiliateUrl) {
      window.open(item.affiliateUrl, '_blank', 'noopener,noreferrer');
      return;
    }
    setLastClickNotice(
      `Tautan untuk ${item.menuName} (${item.merchant}) belum dipasang. Admin belum menambahkan tautan asli dari aplikasi Shopee untuk menu ini — silakan cek artikel terkait atau kembali lagi nanti.`
    );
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
          city: selectedCity,
          focus: selectedCategory === 'Semua' ? 'Hemat & Viral Indonesia' : selectedCategory,
        }),
      });
      if (!ok || !data.curation) {
        throw new Error(data.error || 'Gagal menyegarkan rekomendasi harian.');
      }
      setDailyCuration(data.curation);
      trackGa4Event('refresh_daily_recommendations', { city: selectedCity, category: selectedCategory });
    } catch (err) {
      if (err instanceof NonJsonApiError) {
        const filteredPool = filteredPromos.length > 0 ? filteredPromos : promos;
        const slotsOrder: MealSlot[] = ['Sarapan', 'Makan Siang', 'Ngopi Sore', 'Makan Malam'];
        const hours: Record<MealSlot, string> = {
          Sarapan: '07.30 WIB',
          'Makan Siang': '11.45 WIB',
          'Ngopi Sore': '15.30 WIB',
          'Makan Malam': '19.00 WIB',
        };
        setDailyCuration({
          headline: `Rekomendasi Hari Ini${selectedCity !== 'Semua Kota' ? ` di ${selectedCity}` : ''}`,
          curatorNote:
            'Dipilih otomatis berdasarkan menu yang sedang direkomendasikan. Harga, promo, dan ketersediaan dapat berubah — cek di aplikasi Shopee.',
          slots: slotsOrder.map((slot, idx) => {
            const match =
              filteredPool.find((p) => p.mealSlot === slot) ||
              promos.find((p) => p.mealSlot === slot) ||
              filteredPool[idx % filteredPool.length];
            return {
              mealSlot: slot,
              menuId: match.id,
              pitchCopy: `Rekomendasi ${match.menuName} dari ${match.merchant} (${match.city}) — cek harga & promo terbaru di aplikasi Shopee.`,
              bestPostingHourWib: hours[slot],
            };
          }),
        });
        trackGa4Event('refresh_daily_recommendations', { city: selectedCity, category: selectedCategory, mode: 'local' });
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
              <p className="text-sm sm:text-base text-white/90 leading-relaxed max-w-xl">
                Rekomendasi menu dari merchant lokal terlaris, dipilih untukmu setiap hari.
                Harga, promo, dan ketersediaan dapat berubah — silakan cek di aplikasi Shopee.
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
                <span className="font-bold">Klik Foto Makanan Terlaris untuk Lihat Detail</span>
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
                      <img
                        src={dish.imageUrl}
                        alt={dish.menuName}
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/15 to-transparent" />
                      <div className="absolute bottom-1.5 left-2 right-2 text-white">
                        <div className="text-[11px] font-bold text-[#FFB4A2]">{dish.category}</div>
                        <div className="text-xs font-extrabold truncate">{dish.merchant}</div>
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
                src="/src/assets/images/hero_indonesian_feast_1796608566755.jpg"
                alt="Hidangan kuliner populer Indonesia"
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
                Paket Ayam Geprek, Mie Pedas &amp; Kopi Aren
              </div>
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
              placeholder="Cari merchant atau menu (mis. Ayam Geprek, Kopi Kenangan, Mie Gacoan)..."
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
          {['Ayam Geprek', 'Kopi', 'Mie Gacoan', 'Martabak'].map((term) => (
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
                value={selectedCity}
                onChange={(e) => setSelectedCity(e.target.value)}
                aria-label="Filter kota"
                className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 focus:border-[#EE4D2D] focus:outline-none"
              >
                {CITIES.map((city) => (
                  <option key={city} value={city}>
                    {city}
                  </option>
                ))}
              </select>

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

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {[
                { id: 'semua', label: 'Semua Menu' },
                { id: 'trending', label: 'Sedang Viral' },
              ].map((pt) => (
                <button
                  key={pt.id}
                  type="button"
                  onClick={() => setSelectedPromoType(pt.id as typeof selectedPromoType)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    selectedPromoType === pt.id
                      ? 'bg-white text-[#EE4D2D] shadow-sm font-semibold'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {pt.label}
                </button>
              ))}
            </div>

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
            Menampilkan {filteredPromos.length} dari {promos.length} menu
          </div>
        </div>

        {lastClickNotice && (
          <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            <Check className="mt-0.5 h-4 w-4 text-amber-700 shrink-0" />
            <span>{lastClickNotice}</span>
          </div>
        )}

        {filteredPromos.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white p-12 text-center">
            <p className="text-sm font-semibold text-slate-800">Tidak ada menu yang cocok dengan filter saat ini.</p>
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setSelectedCategory('Semua');
                setSelectedPromoType('semua');
                setSelectedCity('Semua Kota');
                setSelectedSlot('Semua');
              }}
              className="mt-3 rounded-lg bg-[#EE4D2D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#D73E1F]"
            >
              Reset Semua Filter
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {filteredPromos.map((item) => (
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
                  {!imgErrors[item.id] ? (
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
                    <div>
                      <div className="text-xs font-bold text-[#FFB4A2]">{item.category}</div>
                      <div className="text-base font-extrabold leading-tight">{item.merchant}</div>
                    </div>
                    {item.isTrending && (
                      <span className="inline-flex items-center gap-1 rounded-lg bg-[#EE4D2D] px-2.5 py-1 text-[11px] font-bold text-white">
                        Viral
                      </span>
                    )}
                  </div>
                </button>

                <div className="flex flex-1 flex-col justify-between p-5 gap-4">
                  <div className="space-y-2">
                    <div className="flex items-center gap-1.5 text-xs text-slate-500">
                      <span className="font-semibold text-slate-800">{item.city}</span>
                      <span aria-hidden="true">·</span>
                      <span>{item.mealSlot}</span>
                    </div>

                    <button
                      type="button"
                      onClick={() => openDetail(item, 'card_title')}
                      className="text-left text-base font-bold text-slate-900 leading-snug line-clamp-2 hover:text-[#EE4D2D] transition-colors"
                    >
                      {item.menuName}
                    </button>

                    <p className="text-xs text-slate-500 leading-relaxed">
                      Cek harga &amp; promo terbaru untuk menu ini di aplikasi Shopee.
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleCheckPromo(item)}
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
              const fallbackMenu = promos.find((p) => p.mealSlot === slot) || promos[0];
              const displayMenu = (matchedAi && promos.find((p) => p.id === matchedAi.menuId)) || fallbackMenu;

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
                    onClick={() => openDetail(displayMenu, 'daily_slot_image')}
                    className="group relative h-24 w-24 shrink-0 overflow-hidden rounded-lg bg-slate-100 cursor-pointer"
                  >
                    <img
                      src={displayMenu.imageUrl}
                      alt={displayMenu.menuName}
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                    />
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
                      <h3 className="mt-0.5 text-sm font-bold text-slate-900 truncate">{displayMenu.merchant}</h3>
                      <p className="text-xs text-slate-500 line-clamp-1">{displayMenu.menuName}</p>
                      {matchedAi && <p className="mt-1 text-xs text-slate-600 line-clamp-2">{matchedAi.pitchCopy}</p>}
                    </div>

                    <div className="flex items-center justify-end pt-2">
                      <button
                        type="button"
                        onClick={() => openDetail(displayMenu, 'daily_slot_cta')}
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
        >
          <div className="relative w-full max-w-lg overflow-hidden rounded-2xl bg-white shadow-2xl border border-slate-200">
            <div className="relative aspect-[16/10] w-full bg-slate-100">
              <img
                src={activeDetailMenu.imageUrl}
                alt={activeDetailMenu.menuName}
                referrerPolicy="no-referrer"
                className="h-full w-full object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent" />
              <button
                type="button"
                onClick={() => setActiveDetailMenu(null)}
                className="absolute top-3 right-3 flex h-10 w-10 items-center justify-center rounded-full bg-black/50 text-white hover:bg-black/75 transition-colors"
                aria-label="Tutup detail menu"
              >
                <X className="h-5 w-5" />
              </button>
              <div className="absolute bottom-4 left-5 right-5 text-white">
                <div className="text-xs font-semibold text-[#FFB4A2]">
                  {activeDetailMenu.merchant} · {activeDetailMenu.city}
                </div>
                <h3 className="mt-1 text-lg sm:text-xl font-extrabold leading-snug">{activeDetailMenu.menuName}</h3>
              </div>
            </div>

            <div className="p-6 space-y-5">
              <div className="flex flex-wrap gap-2 text-xs">
                <span className="rounded-full bg-[#FFF4F1] px-3 py-1 font-semibold text-[#EE4D2D]">{activeDetailMenu.category}</span>
                <span className="rounded-full bg-slate-100 px-3 py-1 font-semibold text-slate-700">{activeDetailMenu.mealSlot}</span>
                {activeDetailMenu.isTrending && (
                  <span className="rounded-full bg-[#EE4D2D] px-3 py-1 font-semibold text-white">Sedang Viral</span>
                )}
              </div>

              <p className="text-sm text-slate-600 leading-relaxed">
                Harga, promo, dan ketersediaan menu ini dapat berubah — silakan cek langsung
                di aplikasi Shopee. XaJian tidak menampilkan harga sebagai fakta.
              </p>

              <button
                type="button"
                onClick={() => {
                  setActiveDetailMenu(null);
                  void handleCheckPromo(activeDetailMenu);
                }}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#EE4D2D] px-5 py-3.5 text-sm font-bold text-white hover:bg-[#D73E1F] transition-colors shadow-sm"
              >
                <ShoppingBag className="h-4 w-4" />
                <span>Cek promo hari ini di Shopee</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
