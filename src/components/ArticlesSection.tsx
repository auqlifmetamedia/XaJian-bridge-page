import { useState } from 'react';
import { BookOpen, ExternalLink, FileText, X } from 'lucide-react';
import type { PublishedArticle } from '../types';

interface ArticlesSectionProps {
  articles: PublishedArticle[];
}

function formatDateId(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return '';
  }
}

/**
 * Bagian "Artikel" publik. Artikel hanya tampil di sini setelah admin
 * mempublish-nya dari Studio (dengan checklist kepatuhan + tautan Shopee asli
 * yang tervalidasi). Tautan asli hanya dibuka di tab baru saat pengunjung
 * mengklik tombolnya secara sukarela — tidak ada auto-redirect, tidak ada
 * tautan tersembunyi (S&K Pasal 6.4).
 */
export function ArticlesSection({ articles }: ArticlesSectionProps) {
  const [activeArticle, setActiveArticle] = useState<PublishedArticle | null>(null);

  const handleOpenArticleLink = (article: PublishedArticle) => {
    // Hitungan klik anonim saja; navigasi tidak menunggu respons ini.
    fetch(`/api/articles/${encodeURIComponent(article.id)}/click`, { method: 'POST' }).catch(() => {});
  };

  return (
    <section id="artikel" className="space-y-6 scroll-mt-20">
      <div>
        <h2 className="text-2xl font-bold tracking-tight text-slate-900">Artikel</h2>
        <p className="mt-1 text-sm text-slate-600">
          Rekomendasi kuliner pilihan dari tim XaJian. Setiap artikel menyertakan tautan
          ke Shopee yang hanya terbuka saat kamu mengkliknya.
        </p>
      </div>

      {articles.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-[#FFF4F1] text-[#EE4D2D]">
            <BookOpen className="h-5 w-5" />
          </div>
          <p className="mt-3 text-sm font-semibold text-slate-800">Belum ada artikel yang dipublish.</p>
          <p className="mt-1 text-xs text-slate-500">
            Artikel baru akan tampil di sini setelah admin mempublish-nya dari Studio.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {articles.map((article) => (
            <article
              key={article.id}
              className="flex flex-col justify-between overflow-hidden rounded-xl border border-slate-200 bg-white transition-all duration-200 hover:-translate-y-0.5 hover:border-[#EE4D2D]/50 hover:shadow-md"
            >
              {article.imageUrl && (
                <img
                  src={article.imageUrl}
                  alt={article.title}
                  loading="lazy"
                  className="aspect-[16/10] w-full object-cover"
                />
              )}
              <div className="flex flex-1 flex-col justify-between space-y-4 p-5">
              <div className="space-y-2">
                <div className="flex items-center gap-2 text-xs text-slate-500">
                  <FileText className="h-3.5 w-3.5 text-[#EE4D2D]" />
                  {article.merchant && <span className="font-semibold text-slate-700">{article.merchant}</span>}
                  {article.merchant && <span aria-hidden="true">·</span>}
                  <span>{formatDateId(article.updatedAt)}</span>
                </div>
                <h3 className="text-base font-bold text-slate-900 leading-snug">{article.title}</h3>
                {article.excerpt && (
                  <p className="text-sm text-slate-600 leading-relaxed line-clamp-3">{article.excerpt}</p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setActiveArticle(article)}
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#EE4D2D] px-4 py-2.5 text-xs font-bold text-white hover:bg-[#D73E1F] transition-colors"
              >
                <span>Baca Artikel</span>
              </button>
              </div>
            </article>
          ))}
        </div>
      )}

      {activeArticle && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-label={activeArticle.title}
        >
          <div className="relative flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl border border-slate-200">
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 p-6">
              <div>
                <div className="text-xs text-slate-500">
                  {activeArticle.merchant && <span className="font-semibold text-slate-700">{activeArticle.merchant} · </span>}
                  {formatDateId(activeArticle.updatedAt)}
                </div>
                <h3 className="mt-1 text-lg sm:text-xl font-extrabold leading-snug text-slate-900">
                  {activeArticle.title}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setActiveArticle(null)}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-700 hover:bg-slate-200 transition-colors"
                aria-label="Tutup artikel"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {activeArticle.imageUrl && (
              <img
                src={activeArticle.imageUrl}
                alt={activeArticle.title}
                className="aspect-[16/10] w-full object-cover"
              />
            )}

            <div className="flex-1 overflow-y-auto p-6 space-y-4">
              {activeArticle.excerpt && (
                <p className="text-sm font-medium leading-relaxed text-slate-700">{activeArticle.excerpt}</p>
              )}
              <p className="whitespace-pre-line text-sm leading-relaxed text-slate-700">{activeArticle.body}</p>
              <p className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs leading-relaxed text-slate-600">
                Tautan di bawah ini dapat memberi kami komisi tanpa biaya tambahan untukmu.
                Harga, promo, dan ketersediaan dapat berubah — silakan cek di aplikasi Shopee.
              </p>
            </div>

            <div className="flex flex-col sm:flex-row gap-2 border-t border-slate-200 p-4">
              <a
                href={activeArticle.affiliateUrl}
                target="_blank"
                rel="sponsored noopener noreferrer"
                onClick={() => handleOpenArticleLink(activeArticle)}
                className="flex-1 inline-flex items-center justify-center gap-2 rounded-xl bg-[#EE4D2D] px-4 py-3 text-sm font-bold text-white hover:bg-[#D73E1F] transition-colors"
              >
                <span>Buka tautan di Shopee (tab baru)</span>
                <ExternalLink className="h-4 w-4" />
              </a>
              <button
                type="button"
                onClick={() => setActiveArticle(null)}
                className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
