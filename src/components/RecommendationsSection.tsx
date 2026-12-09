import { ShoppingBag, UtensilsCrossed } from 'lucide-react';
import type { Recommendation } from '../types';

interface RecommendationsSectionProps {
  recommendations: Recommendation[];
}

/**
 * "Rekomendasi & Promo Terbaru" — BERBEDA dari artikel. Kartu visual dengan
 * foto promo merchant, mengikuti gaya "Rekomendasi Menu Pilihan" (showcase):
 * foto besar dengan nama merchant di atas foto, menu andalan + deskripsi
 * singkat, dan satu tombol "Cek Promo" yang membuka tautan Shopee asli di
 * tab baru. Gambar juga bisa diklik dan membuka tautan yang sama.
 *
 * Resto di sini berskala NASIONAL: kartu TIDAK menampilkan kota/cabang.
 * Saat pengunjung mengklik, aplikasi Shopee yang menampilkan cabang terdekat
 * dari lokasi pengunjung — bukan situs ini.
 */
export function RecommendationsSection({ recommendations }: RecommendationsSectionProps) {
  const handleClick = (rec: Recommendation) => {
    // Hitungan klik anonim saja; navigasi tidak menunggu respons ini.
    fetch(`/api/recommendations/${encodeURIComponent(rec.id)}/click`, { method: 'POST' }).catch(() => {});
  };

  return (
    <section id="rekomendasi" className="space-y-4 scroll-mt-20">
      <div>
        <h2 className="text-2xl font-bold tracking-tight text-slate-900">Rekomendasi &amp; Promo Terbaru</h2>
        <p className="mt-1 text-sm text-slate-600">
          Pilihan makan hemat hari ini. Ketuk &quot;Cek Promo&quot; untuk melihat harga dan promo di
          aplikasi Shopee — cabang terdekat dari lokasimu otomatis tampil di sana.
        </p>
      </div>

      {recommendations.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-[#FFF4F1] text-[#EE4D2D]">
            <UtensilsCrossed className="h-5 w-5" />
          </div>
          <p className="mt-3 text-sm font-semibold text-slate-800">Belum ada rekomendasi terbaru.</p>
          <p className="mt-1 text-xs text-slate-500">
            Rekomendasi baru akan tampil di sini setelah admin mempublish-nya dari Studio.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {recommendations.map((rec) => (
            <article
              key={rec.id}
              className="group flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white transition-all duration-200 hover:-translate-y-0.5 hover:border-[#EE4D2D]/50 hover:shadow-md"
            >
              <a
                href={rec.affiliateUrl}
                target="_blank"
                rel="sponsored noopener noreferrer"
                onClick={() => handleClick(rec)}
                className="relative aspect-[4/3] w-full bg-slate-100 overflow-hidden text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#EE4D2D]"
                aria-label={`Cek promo ${rec.menuName} di ${rec.merchant}`}
              >
                {rec.imageUrl ? (
                  <img
                    src={rec.imageUrl}
                    alt={`${rec.menuName} di ${rec.merchant}`}
                    loading="lazy"
                    className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                  />
                ) : (
                  <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-[#FFF4F1] to-slate-100 p-6 text-center">
                    <UtensilsCrossed className="h-8 w-8 text-[#EE4D2D] mb-2" />
                    <span className="text-xs font-medium text-slate-700">{rec.merchant}</span>
                  </div>
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/15 to-transparent" />
                <div className="absolute bottom-3 left-3 right-3 flex items-end justify-between gap-2 text-white">
                  <div>
                    <div className="text-xs font-bold text-[#FFB4A2]">{rec.category}</div>
                    <div className="text-base font-extrabold leading-tight">
                      {rec.merchant}
                      {rec.branch ? <span className="font-semibold text-white/80"> · {rec.branch}</span> : null}
                    </div>
                  </div>
                  {rec.mealSlot && (
                    <span className="shrink-0 rounded-lg bg-white/95 px-2.5 py-1 text-[11px] font-bold text-[#EE4D2D]">
                      {rec.mealSlot}
                    </span>
                  )}
                </div>
              </a>

              <div className="flex flex-1 flex-col justify-between p-5 gap-4">
                <div className="space-y-2">
                  <h3 className="text-base font-bold text-slate-900 leading-snug line-clamp-2">
                    {rec.menuName}
                  </h3>
                  {rec.info && <p className="text-xs text-slate-500 leading-relaxed">{rec.info}</p>}
                </div>
                <a
                  href={rec.affiliateUrl}
                  target="_blank"
                  rel="sponsored noopener noreferrer"
                  onClick={() => handleClick(rec)}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#EE4D2D] px-3 py-2.5 text-xs font-bold text-white hover:bg-[#D73E1F] transition-colors whitespace-nowrap shrink-0"
                >
                  <ShoppingBag className="h-3.5 w-3.5 shrink-0" />
                  <span>Cek promo hari ini di Shopee</span>
                </a>
              </div>
            </article>
          ))}
        </div>
      )}

      <p className="text-xs leading-relaxed text-slate-500">
        Tautan di atas dapat memberi kami komisi tanpa biaya tambahan untukmu. Harga, promo, dan
        ketersediaan dapat berubah — silakan cek di aplikasi Shopee.
      </p>
    </section>
  );
}
