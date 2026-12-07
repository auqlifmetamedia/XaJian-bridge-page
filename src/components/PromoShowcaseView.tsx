import { useMemo, useState } from 'react';
import {
  ArrowRight,
  Bike,
  Check,
  Clock,
  Copy,
  ExternalLink,
  Minus,
  Plus,
  RefreshCw,
  Search,
  ShoppingBag,
  Sparkles,
  Star,
  Ticket,
  Utensils,
  X,
} from 'lucide-react';
import type { AdPlatform, MealSlot, PromoMenu } from '../types';
import { NonJsonApiError, safeFetchJson } from '../utils/api';
import { calcDiscountPct, formatNumberId, formatRupiah } from '../utils/format';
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

const ORDER_STEPS = [
  {
    step: 1,
    title: 'Pilih Makanan & Bandingkan Promo',
    desc: 'Jelajahi daftar makanan populer hari ini dan lihat langsung selisih harga bersih ShopeeFood dibanding layanan lain.',
    highlight: 'Hemat rata-rata 42% + Ongkir Rp0',
  },
  {
    step: 2,
    title: 'Klik Gambar & Salin Voucher',
    desc: 'Ketuk foto makanan untuk melihat rincian harga porsi dan menyalin kode voucher ShopeeFood terbaru dalam sekali klik.',
    highlight: 'Kode voucher otomatis tersalin',
  },
  {
    step: 3,
    title: 'Buka ShopeeFood & Checkout',
    desc: 'Lanjutkan pemesanan langsung ke aplikasi ShopeeFood dan tempel kode voucher sebelum membayar.',
    highlight: 'Didukung pembayaran ShopeePay & QRIS',
  },
  {
    step: 4,
    title: 'Pesanan Diantar Hangat',
    desc: 'Mitra pengemudi ShopeeFood mengantarkan makanan langsung ke lokasi Anda dengan cepat dan aman.',
    highlight: 'Pengantaran cepat di seluruh kota besar Indonesia',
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
  const [selectedPromoType, setSelectedPromoType] = useState<'semua' | 'diskon_besar' | 'gratis_ongkir' | 'trending'>('semua');
  const [selectedCity, setSelectedCity] = useState<string>('Semua Kota');
  const [selectedSlot, setSelectedSlot] = useState<'Semua' | MealSlot>('Semua');
  const [sortBy, setSortBy] = useState<'orders' | 'discount' | 'cheapest'>('orders');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [clickingId, setClickingId] = useState<string | null>(null);
  const [lastClickNotice, setLastClickNotice] = useState<string | null>(null);
  const [imgErrors, setImgErrors] = useState<Record<string, boolean>>({});
  const [activeGuideStep, setActiveGuideStep] = useState(1);

  // Quick-Order Modal triggered by clicking any food photo
  const [activeOrderMenu, setActiveOrderMenu] = useState<PromoMenu | null>(null);
  const [orderQty, setOrderQty] = useState(1);
  const [orderConfirmed, setOrderConfirmed] = useState(false);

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
        if (selectedPromoType === 'diskon_besar' && calcDiscountPct(item.originalPrice, item.promoPrice) < 43) {
          return false;
        }
        if (selectedPromoType === 'gratis_ongkir' && item.freeDeliveryMin > 25000) {
          return false;
        }
        if (selectedPromoType === 'trending' && !item.isTrending) {
          return false;
        }
        if (
          q &&
          !item.menuName.toLowerCase().includes(q) &&
          !item.merchant.toLowerCase().includes(q) &&
          !item.shopeeVoucherCode.toLowerCase().includes(q) &&
          !item.voucherLabel.toLowerCase().includes(q) &&
          !item.category.toLowerCase().includes(q) &&
          !item.city.toLowerCase().includes(q)
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (sortBy === 'cheapest') return a.promoPrice - b.promoPrice;
        if (sortBy === 'discount') {
          return calcDiscountPct(b.originalPrice, b.promoPrice) - calcDiscountPct(a.originalPrice, a.promoPrice);
        }
        return b.dailyOrders - a.dailyOrders;
      });
  }, [promos, searchQuery, selectedCategory, selectedPromoType, selectedCity, selectedSlot, sortBy]);

  const spotlightDishes = useMemo(() => {
    return [...promos].sort((a, b) => b.dailyOrders - a.dailyOrders).slice(0, 3);
  }, [promos]);

  const heroFeaturedDish = spotlightDishes[0] || promos[0];

  const openQuickOrder = (item: PromoMenu, triggerSource: string) => {
    setActiveOrderMenu(item);
    setOrderQty(1);
    setOrderConfirmed(false);
    trackGa4Event('view_promo_quick_order', {
      merchant: item.merchant,
      menu_id: item.id,
      trigger_source: triggerSource,
    });
  };

  const handleCopyVoucher = async (code: string, id: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedId(id);
      trackGa4Event('copy_voucher_code', { voucher_code: code, promo_id: id });
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      setCopiedId(id);
    }
  };

  const handleConsumerOrder = async (item: PromoMenu, fromModal = false) => {
    setClickingId(item.id);
    setLastClickNotice(null);
    const { platform, subId } = getTrafficContextFromUrl();
    try {
      await onTrackClick(item.id, platform, subId || item.subIdDefault);
      trackGa4Event('shopeefood_order_click', {
        merchant: item.merchant,
        menu_id: item.id,
        value: item.promoPrice * (fromModal ? orderQty : 1),
        currency: 'IDR',
      });
      setLastClickNotice(
        `Voucher ${item.shopeeVoucherCode} untuk ${item.merchant} siap dipakai di ShopeeFood.`
      );
      if (fromModal) {
        try {
          await navigator.clipboard.writeText(item.shopeeVoucherCode);
        } catch {
          // Ignore clipboard permissions
        }
        setOrderConfirmed(true);
      }
    } finally {
      setClickingId(null);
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
          headline: `Rekomendasi Hemat Hari Ini${selectedCity !== 'Semua Kota' ? ` di ${selectedCity}` : ''}`,
          curatorNote: 'Dipilih otomatis berdasarkan diskon tertinggi, gratis ongkir, dan menu paling laris hari ini.',
          slots: slotsOrder.map((slot, idx) => {
            const match =
              filteredPool.find((p) => p.mealSlot === slot) ||
              promos.find((p) => p.mealSlot === slot) ||
              filteredPool[idx % filteredPool.length];
            return {
              mealSlot: slot,
              menuId: match.id,
              pitchCopy: `${match.voucherLabel} — pakai kode ${match.shopeeVoucherCode} hanya ${formatRupiah(match.promoPrice)}.`,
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
      {/* 1. Signature ShopeeFood.co.id Full-Orange Hero Banner */}
      <section className="rounded-2xl overflow-hidden bg-gradient-to-br from-[#F53D2D] via-[#EE4D2D] to-[#FF6633] text-white shadow-sm">
        <div className="grid grid-cols-1 lg:grid-cols-12 items-stretch">
          <div className="lg:col-span-7 p-7 sm:p-10 lg:p-12 flex flex-col justify-between gap-7">
            <div className="space-y-4">
              <div className="text-xs sm:text-sm font-semibold text-white/90">
                Sekarang Promo ShopeeFood Pilihan Hadir di Xa Jian
              </div>
              <h1 className="text-3xl sm:text-4xl lg:text-[44px] font-extrabold tracking-tight leading-[1.12] [text-wrap:balance]">
                Selamat Datang di Xa Jian, Pesan Makanan Favorit Lebih Hemat
              </h1>
              <p className="text-sm sm:text-base text-white/90 leading-relaxed max-w-xl">
                Nikmati layanan perbandingan promo kuliner ShopeeFood dengan diskon hingga 45%, gratis ongkir Rp0, dan rekomendasi makanan harian dari ribuan merchant lokal terlaris.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-2">
                <a
                  href="#perbandingan-promo"
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-white px-6 py-3 text-sm font-bold text-[#EE4D2D] hover:bg-orange-50 transition-colors whitespace-nowrap shrink-0 shadow-sm"
                >
                  <ShoppingBag className="h-4 w-4" />
                  <span>Pesan Sekarang</span>
                </a>
                {heroFeaturedDish && (
                  <button
                    type="button"
                    onClick={() => openQuickOrder(heroFeaturedDish, 'hero_shopee_cta')}
                    className="inline-flex items-center justify-center gap-2 rounded-xl border border-white/40 bg-white/10 px-5 py-3 text-sm font-semibold text-white hover:bg-white/20 transition-colors whitespace-nowrap shrink-0"
                  >
                    <span>Klaim Voucher {heroFeaturedDish.shopeeVoucherCode}</span>
                    <ArrowRight className="h-4 w-4" />
                  </button>
                )}
              </div>
            </div>

            {/* Interactive 3-Dish Spotlight inside Orange Banner */}
            <div className="space-y-2.5 pt-3 border-t border-white/20">
              <div className="flex items-center justify-between text-xs text-white/90">
                <span className="font-bold">Klik Foto Makanan Terlaris untuk Pesan Cepat</span>
                <span className="font-medium">Gratis Ongkir Rp0 · Update Harian</span>
              </div>
              <div className="grid grid-cols-3 gap-3">
                {spotlightDishes.map((dish) => {
                  const disc = calcDiscountPct(dish.originalPrice, dish.promoPrice);
                  return (
                    <button
                      key={dish.id}
                      type="button"
                      onClick={() => openQuickOrder(dish, 'hero_spotlight_tile')}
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
                          <div className="text-[11px] font-bold text-[#FFB4A2] tabular-nums">Hemat {disc}%</div>
                          <div className="text-xs font-extrabold font-mono tabular-nums">{formatRupiah(dish.promoPrice)}</div>
                        </div>
                      </div>
                      <div className="p-2">
                        <div className="text-xs font-bold text-slate-900 truncate">{dish.merchant}</div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Right Column: Full-Bleed Clickable Culinary Feast Photo */}
          <button
            type="button"
            onClick={() => heroFeaturedDish && openQuickOrder(heroFeaturedDish, 'hero_main_image')}
            className="lg:col-span-5 group relative min-h-[300px] lg:min-h-full bg-orange-950/20 text-left overflow-hidden cursor-pointer focus-visible:outline-none"
            aria-label="Klik gambar hidangan untuk memesan promo unggulan"
          >
            {!imgErrors['hero'] ? (
              <img
                src="/src/assets/images/hero_indonesian_feast_1796608566755.jpg"
                alt="Hidangan kuliner populer ShopeeFood Indonesia"
                referrerPolicy="no-referrer"
                onError={() => setImgErrors((prev) => ({ ...prev, hero: true }))}
                className="h-full w-full object-cover lg:h-full transition-transform duration-500 group-hover:scale-105"
              />
            ) : (
              <div className="flex h-full w-full flex-col items-center justify-center bg-[#D73E1F] p-8 text-center">
                <Utensils className="h-10 w-10 text-white mb-2" />
                <p className="text-sm font-semibold text-white">Kuliner Pilihan ShopeeFood Indonesia</p>
              </div>
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent" />
            <div className="absolute bottom-0 left-0 right-0 p-6 text-white space-y-1.5">
              <div className="text-xs font-semibold text-[#FFB4A2]">
                Rekomendasi Utama · ★ 4.9 ShopeeFood
              </div>
              <div className="text-xl font-extrabold leading-snug">
                Paket Ayam Geprek, Mie Pedas &amp; Kopi Aren
              </div>
              <div className="flex items-center justify-between pt-1">
                <span className="font-mono text-sm font-bold tabular-nums">Mulai Rp15.400</span>
                <span className="inline-flex items-center gap-1 rounded-lg bg-[#EE4D2D] px-3 py-1.5 text-xs font-bold text-white">
                  Klik &amp; Pesan
                  <ArrowRight className="h-3.5 w-3.5" />
                </span>
              </div>
            </div>
          </button>
        </div>
      </section>

      {/* 2. Prominent Search Bar, Promo Type & Category Filter Hub */}
      <section aria-label="Pencarian Promo dan Kategori" className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-7 shadow-sm space-y-5">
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
              placeholder="Cari merchant atau promo (mis. Ayam Geprek, Kopi Kenangan, Diskon 45%, Gratis Ongkir)..."
              aria-label="Cari merchant makanan atau jenis promo"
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
            <span>Cari Promo</span>
          </button>
        </form>

        {/* Quick Merchant & Promo Shortcuts */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-500">
          <span className="font-semibold text-slate-700">Pencarian Populer:</span>
          {['Ayam Geprek', 'Kopi', 'Mie Gacoan', 'Martabak', 'Gratis Ongkir'].map((term) => (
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

        {/* Category Filter Tabs & Promo Type Filter */}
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
                onChange={(e) => setSortBy(e.target.value as 'orders' | 'discount' | 'cheapest')}
                aria-label="Urutkan promo"
                className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 focus:border-[#EE4D2D] focus:outline-none"
              >
                <option value="orders">Paling Laris Hari Ini</option>
                <option value="discount">Diskon Terbesar</option>
                <option value="cheapest">Harga Termurah</option>
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {[
                { id: 'semua', label: 'Semua Promo' },
                { id: 'diskon_besar', label: 'Diskon 45%+' },
                { id: 'gratis_ongkir', label: 'Ongkir Hemat' },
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

      {/* 3. Clickable Promo Grid & Comparison */}
      <section id="perbandingan-promo" className="space-y-6 scroll-mt-20">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
          <div>
            <h2 className="text-2xl font-bold tracking-tight text-slate-900">
              Promo Terlaris &amp; Perbandingan Harga
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Klik gambar hidangan apa saja untuk langsung klaim voucher ShopeeFood dan pesan dengan harga termurah.
            </p>
          </div>
          <div className="text-xs font-semibold text-slate-500 tabular-nums">
            Menampilkan {filteredPromos.length} dari {promos.length} promo
          </div>
        </div>

        {lastClickNotice && (
          <div className="flex items-center gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
            <Check className="h-4 w-4 text-emerald-700 shrink-0" />
            <span>{lastClickNotice}</span>
          </div>
        )}

        {/* 3-Column Dish Grid */}
        {filteredPromos.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white p-12 text-center">
            <p className="text-sm font-semibold text-slate-800">Tidak ada hidangan yang cocok dengan filter saat ini.</p>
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
            {filteredPromos.map((item) => {
              const discountPct = calcDiscountPct(item.originalPrice, item.promoPrice);
              const cheaperThanCompetitor = item.competitorPrice - item.promoPrice;
              const isCopied = copiedId === item.id;
              const isClicking = clickingId === item.id;

              return (
                <article
                  key={item.id}
                  className="group flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white transition-all duration-200 hover:-translate-y-0.5 hover:border-[#EE4D2D]/50 hover:shadow-md"
                >
                  <button
                    type="button"
                    onClick={() => openQuickOrder(item, 'card_image')}
                    className="relative aspect-[4/3] w-full bg-slate-100 overflow-hidden text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#EE4D2D]"
                    aria-label={`Pesan ${item.menuName} di ${item.merchant}`}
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
                        <div className="text-xs font-bold text-[#FFB4A2] tabular-nums">
                          Diskon {discountPct}% · Ongkir Rp0
                        </div>
                        <div className="text-lg font-extrabold font-mono tabular-nums leading-tight">
                          {formatRupiah(item.promoPrice)}
                        </div>
                      </div>
                      <span className="inline-flex items-center gap-1 rounded-lg bg-[#EE4D2D] px-3 py-1.5 text-xs font-bold text-white">
                        Pesan
                        <ArrowRight className="h-3 w-3" />
                      </span>
                    </div>
                  </button>

                  <div className="flex flex-1 flex-col justify-between p-5 gap-4">
                    <div className="space-y-2">
                      <div className="flex items-center gap-1.5 text-xs text-slate-500 truncate">
                        <span className="font-semibold text-slate-800 truncate">{item.merchant}</span>
                        <span aria-hidden="true">·</span>
                        <span className="shrink-0">{item.city}</span>
                        <span aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-0.5 shrink-0 font-semibold text-slate-700 tabular-nums">
                          <Star className="h-3 w-3 fill-amber-400 text-amber-400" />
                          {item.rating}
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={() => openQuickOrder(item, 'card_title')}
                        className="text-left text-base font-bold text-slate-900 leading-snug line-clamp-2 hover:text-[#EE4D2D] transition-colors"
                      >
                        {item.menuName}
                      </button>

                      <div className="text-xs font-semibold text-[#EE4D2D]">{item.voucherLabel}</div>
                    </div>

                    <div className="space-y-2 border-t border-slate-100 pt-3">
                      <div className="flex items-baseline justify-between gap-2">
                        <div className="flex items-baseline gap-2">
                          <span className="text-lg font-extrabold text-[#EE4D2D] font-mono tabular-nums">
                            {formatRupiah(item.promoPrice)}
                          </span>
                          <span className="text-xs text-slate-400 line-through font-mono tabular-nums">
                            {formatRupiah(item.originalPrice)}
                          </span>
                        </div>
                        <span className="text-xs text-slate-500 tabular-nums">
                          {formatNumberId(item.dailyOrders)}+ terjual
                        </span>
                      </div>

                      <div className="flex items-center justify-between text-xs text-slate-600 tabular-nums">
                        <span>{item.competitorPlatform}: {formatRupiah(item.competitorPrice)}</span>
                        <span className="font-semibold text-emerald-700">
                          Hemat {formatRupiah(cheaperThanCompetitor)}
                        </span>
                      </div>
                    </div>

                    <div className="grid grid-cols-5 gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => handleCopyVoucher(item.shopeeVoucherCode, item.id)}
                        className="col-span-2 inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2.5 text-xs font-mono font-semibold text-slate-800 hover:border-[#EE4D2D] hover:text-[#EE4D2D] transition-colors whitespace-nowrap shrink-0"
                        title="Salin kode voucher ShopeeFood"
                      >
                        {isCopied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                        <span className="truncate">{isCopied ? 'Tersalin' : item.shopeeVoucherCode}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => openQuickOrder(item, 'card_cta')}
                        disabled={isClicking}
                        className="col-span-3 inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#EE4D2D] px-3 py-2.5 text-xs font-bold text-white hover:bg-[#D73E1F] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
                      >
                        <ShoppingBag className="h-3.5 w-3.5 shrink-0" />
                        <span>{isClicking ? 'Memproses...' : 'Pesan Sekarang'}</span>
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* 4. Signature ShopeeFood.co.id 3 Value Pillars */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#FFF4F1] text-[#EE4D2D]">
            <Bike className="h-5 w-5" />
          </div>
          <h2 className="text-lg font-bold text-slate-900">Diantarkan Langsung</h2>
          <p className="text-sm text-slate-600 leading-relaxed">
            Pesan makanan favoritmu langsung dari ribuan merchant ShopeeFood terdekat dan nikmati pengiriman cepat sampai depan pintu.
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#FFF4F1] text-[#EE4D2D]">
            <Ticket className="h-5 w-5" />
          </div>
          <h2 className="text-lg font-bold text-slate-900">Lebih Murah dengan Promo</h2>
          <p className="text-sm text-slate-600 leading-relaxed">
            Bandingkan harga bersih sebelum pesan. Dapatkan potongan diskon hingga 45%, voucher toko, dan gratis ongkir harian.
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

      {/* 5. Interactive How-to-Order Guide (ShopeeFood.co.id Style) + Automated Daily Recommendations */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Left: ShopeeFood.co.id Step-by-Step Order Guide */}
        <div id="cara-pesan" className="lg:col-span-5 rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 flex flex-col justify-between gap-6 scroll-mt-20">
          <div className="space-y-2">
            <div className="text-xs font-bold text-[#EE4D2D]">Panduan Pesan ShopeeFood</div>
            <h2 className="text-xl font-bold text-slate-900">Cara Pesan dengan Mudah</h2>
            <p className="text-xs text-slate-600">
              Ikuti 4 langkah singkat untuk mengklaim voucher termurah dan memesan makanan favorit Anda di ShopeeFood.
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
                    active
                      ? 'border-[#EE4D2D] bg-[#FFF4F1]'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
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
              <h2 className="text-xl font-bold text-slate-900">
                Rekomendasi Kuliner Harian
              </h2>
              <p className="mt-1 text-xs text-slate-600">
                Pilihan otomatis untuk 4 waktu makan Indonesia. Klik foto untuk langsung memesan.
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
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
              {curationError}
            </div>
          )}

          {dailyCuration && (
            <div className="rounded-xl bg-[#FFF4F1] p-4 space-y-1 border border-[#EE4D2D]/20">
              <div className="text-sm font-bold text-slate-900">{dailyCuration.headline}</div>
              <p className="text-xs leading-relaxed text-slate-700">{dailyCuration.curatorNote}</p>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {(['Sarapan', 'Makan Siang', 'Ngopi Sore', 'Makan Malam'] as MealSlot[]).map((slot) => {
              const matchedAi = dailyCuration?.slots?.find((s) =>
                s.mealSlot.toLowerCase().includes(slot.toLowerCase())
              );
              const fallbackMenu = promos.find((p) => p.mealSlot === slot) || promos[0];
              const displayMenu =
                (matchedAi && promos.find((p) => p.id === matchedAi.menuId)) || fallbackMenu;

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
                    onClick={() => openQuickOrder(displayMenu, 'daily_slot_image')}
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
                    </div>

                    <div className="flex items-center justify-between pt-2">
                      <span className="font-mono text-xs font-extrabold text-slate-900 tabular-nums">
                        {formatRupiah(displayMenu.promoPrice)}
                      </span>
                      <button
                        type="button"
                        onClick={() => openQuickOrder(displayMenu, 'daily_slot_cta')}
                        className="text-xs font-bold text-[#EE4D2D] hover:underline"
                      >
                        Pesan
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Quick-Order & Klaim Voucher Modal */}
      {activeOrderMenu && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-label={`Pesan ${activeOrderMenu.menuName}`}
        >
          <div className="relative w-full max-w-lg overflow-hidden rounded-2xl bg-white shadow-2xl border border-slate-200">
            <div className="relative aspect-[16/10] w-full bg-slate-100">
              <img
                src={activeOrderMenu.imageUrl}
                alt={activeOrderMenu.menuName}
                referrerPolicy="no-referrer"
                className="h-full w-full object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent" />
              <button
                type="button"
                onClick={() => setActiveOrderMenu(null)}
                className="absolute top-3 right-3 flex h-10 w-10 items-center justify-center rounded-full bg-black/50 text-white hover:bg-black/75 transition-colors"
                aria-label="Tutup jendela pemesanan"
              >
                <X className="h-5 w-5" />
              </button>
              <div className="absolute bottom-4 left-5 right-5 text-white">
                <div className="text-xs font-semibold text-[#FFB4A2]">
                  {activeOrderMenu.merchant} · {activeOrderMenu.city} · ★ {activeOrderMenu.rating}
                </div>
                <h3 className="mt-1 text-lg sm:text-xl font-extrabold leading-snug">
                  {activeOrderMenu.menuName}
                </h3>
              </div>
            </div>

            <div className="p-6 space-y-5">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2 text-xs">
                <div className="flex items-center justify-between text-slate-600">
                  <span>Harga Normal ({orderQty}x)</span>
                  <span className="font-mono line-through tabular-nums">
                    {formatRupiah(activeOrderMenu.originalPrice * orderQty)}
                  </span>
                </div>
                <div className="flex items-center justify-between text-slate-600">
                  <span>Harga {activeOrderMenu.competitorPlatform} ({orderQty}x)</span>
                  <span className="font-mono tabular-nums">
                    {formatRupiah(activeOrderMenu.competitorPrice * orderQty)}
                  </span>
                </div>
                <div className="flex items-center justify-between border-t border-slate-200 pt-2">
                  <span className="font-bold text-slate-900">Total Promo ShopeeFood</span>
                  <span className="text-lg font-extrabold text-[#EE4D2D] font-mono tabular-nums">
                    {formatRupiah(activeOrderMenu.promoPrice * orderQty)}
                  </span>
                </div>
                <div className="flex items-center justify-between text-emerald-700 font-semibold">
                  <span>Total Hemat Anda</span>
                  <span className="font-mono tabular-nums">
                    {formatRupiah((activeOrderMenu.originalPrice - activeOrderMenu.promoPrice) * orderQty)} ({calcDiscountPct(activeOrderMenu.originalPrice, activeOrderMenu.promoPrice)}%)
                  </span>
                </div>
              </div>

              <div className="flex items-center justify-between gap-4">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-slate-700">Jumlah Porsi:</span>
                  <div className="inline-flex items-center rounded-lg border border-slate-200 bg-white">
                    <button
                      type="button"
                      onClick={() => setOrderQty((q) => Math.max(1, q - 1))}
                      className="flex h-9 w-9 items-center justify-center text-slate-700 hover:bg-slate-50"
                      aria-label="Kurangi porsi"
                    >
                      <Minus className="h-3.5 w-3.5" />
                    </button>
                    <span className="w-8 text-center font-mono text-sm font-bold tabular-nums">{orderQty}</span>
                    <button
                      type="button"
                      onClick={() => setOrderQty((q) => Math.min(10, q + 1))}
                      className="flex h-9 w-9 items-center justify-center text-slate-700 hover:bg-slate-50"
                      aria-label="Tambah porsi"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => handleCopyVoucher(activeOrderMenu.shopeeVoucherCode, activeOrderMenu.id)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-mono font-bold text-slate-800 hover:border-[#EE4D2D] hover:text-[#EE4D2D]"
                >
                  {copiedId === activeOrderMenu.id ? (
                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  <span>{activeOrderMenu.shopeeVoucherCode}</span>
                </button>
              </div>

              {orderConfirmed ? (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 space-y-3">
                  <div className="text-sm font-bold text-emerald-900">
                    Voucher Tersalin &amp; Siap Digunakan
                  </div>
                  <p className="text-xs text-emerald-800 leading-relaxed">
                    Kode <span className="font-mono font-bold">{activeOrderMenu.shopeeVoucherCode}</span> sudah disalin. Lanjutkan checkout di ShopeeFood untuk menikmati harga {formatRupiah(activeOrderMenu.promoPrice * orderQty)}.
                  </p>
                  <div className="flex items-center gap-2">
                    <a
                      href={activeOrderMenu.affiliateBaseUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="flex-1 inline-flex items-center justify-center gap-2 rounded-xl bg-[#EE4D2D] px-4 py-2.5 text-xs font-bold text-white hover:bg-[#D73E1F]"
                    >
                      <span>Buka ShopeeFood Sekarang</span>
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                    <button
                      type="button"
                      onClick={() => setActiveOrderMenu(null)}
                      className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      Tutup
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => handleConsumerOrder(activeOrderMenu, true)}
                  disabled={clickingId === activeOrderMenu.id}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#EE4D2D] px-5 py-3.5 text-sm font-bold text-white hover:bg-[#D73E1F] disabled:opacity-60 transition-colors shadow-sm"
                >
                  <ShoppingBag className="h-4 w-4" />
                  <span>
                    {clickingId === activeOrderMenu.id
                      ? 'Menyiapkan Pesanan...'
                      : `Klaim Voucher & Pesan (${formatRupiah(activeOrderMenu.promoPrice * orderQty)})`}
                  </span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
