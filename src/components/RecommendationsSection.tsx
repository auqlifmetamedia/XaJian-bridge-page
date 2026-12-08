import { ExternalLink, MapPin, UtensilsCrossed } from 'lucide-react';
import type { Recommendation } from '../types';

interface RecommendationsSectionProps {
  recommendations: Recommendation[];
}

/**
 * "Rekomendasi & Promo Terbaru" — BERBEDA dari artikel. Kartu ringkas dan
 * padat: merchant, menu/promo, info singkat, kota referensi, dan satu tombol
 * "Cek Promo" yang membuka tautan Shopee asli di tab baru.
 *
 * Soal cabang terdekat: tautan menunjuk ke satu resto (mis. Mie Gacoan
 * Kemang). Saat pengunjung mengklik, aplikasi Shopee yang menampilkan cabang
 * terdekat dari lokasi pengunjung — bukan situs ini. Kartu cukup menulis
 * kota/cabang referensi; pengunjung di luar kota tetap diarahkan aplikasi ke
 * cabang terdekat resto yang sama.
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
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {recommendations.map((rec) => (
            <article
              key={rec.id}
              className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-4 space-y-3 transition-all duration-200 hover:-translate-y-0.5 hover:border-[#EE4D2D]/50 hover:shadow-md"
            >
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span className="rounded-full bg-[#FFF4F1] px-2 py-0.5 font-bold text-[#EE4D2D]">
                    {rec.category}
                  </span>
                  {rec.mealSlot && (
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 font-semibold text-slate-600">
                      {rec.mealSlot}
                    </span>
                  )}
                  <span className="inline-flex items-center gap-0.5 font-medium text-slate-500">
                    <MapPin className="h-3 w-3" />
                    {rec.city}
                  </span>
                </div>
                <h3 className="text-base font-bold text-slate-900 leading-snug">
                  {rec.merchant}
                  {rec.branch ? <span className="font-semibold text-slate-600"> · {rec.branch}</span> : null}
                </h3>
                <p className="text-sm text-slate-700 leading-snug">{rec.menuName}</p>
                {rec.info && <p className="text-xs text-slate-500 leading-relaxed">{rec.info}</p>}
              </div>
              <a
                href={rec.affiliateUrl}
                target="_blank"
                rel="sponsored noopener noreferrer"
                onClick={() => handleClick(rec)}
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#EE4D2D] px-4 py-2.5 text-xs font-bold text-white hover:bg-[#D73E1F] transition-colors"
              >
                <span>Cek Promo</span>
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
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
