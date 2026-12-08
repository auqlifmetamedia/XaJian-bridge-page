import { BookOpen, FileText } from 'lucide-react';
import type { PublishedArticle } from '../types';

interface ArticlesSectionProps {
  articles: PublishedArticle[];
  onOpenArticle: (article: PublishedArticle) => void;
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
 * yang tervalidasi). Mengklik "Baca Artikel" membuka halaman artikel di
 * URL SEO-nya sendiri (/{category}/{slug}) — bukan modal — supaya tiap
 * postingan punya URL yang bisa dibagikan dan diindeks Google.
 */
export function ArticlesSection({ articles, onOpenArticle }: ArticlesSectionProps) {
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
                  onClick={() => onOpenArticle(article)}
                  className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#EE4D2D] px-4 py-2.5 text-xs font-bold text-white hover:bg-[#D73E1F] transition-colors"
                >
                  <span>Baca Artikel</span>
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
