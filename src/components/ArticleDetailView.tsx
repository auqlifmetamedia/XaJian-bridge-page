import { useEffect } from 'react';
import { ArrowLeft, Copy, ExternalLink } from 'lucide-react';
import type { PublishedArticle } from '../types';
import { articleUrl } from '../utils/slug';

interface ArticleDetailViewProps {
  article: PublishedArticle;
  onBack: () => void;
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

function upsertMeta(attr: 'name' | 'property', key: string, content: string): void {
  let el = document.querySelector<HTMLMetaElement>(`meta[${attr}="${key}"]`);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.content = content;
}

function upsertCanonical(href: string): void {
  let el = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (!el) {
    el = document.createElement('link');
    el.rel = 'canonical';
    document.head.appendChild(el);
  }
  el.href = href;
}

/**
 * Halaman detail artikel di URL SEO-nya sendiri (/{category}/{slug}).
 * Judul + meta (deskripsi, Open Graph, canonical) diatur per artikel supaya
 * Google dan media sosial membaca halaman ini sebagai satu postingan, bukan
 * sekadar beranda. Situs ini SPA, jadi meta diatur lewat JavaScript —
 * Google merender JavaScript saat mengindeks, dan sitemap.xml membantu
 * Google menemukan URL ini.
 */
export function ArticleDetailView({ article, onBack }: ArticleDetailViewProps) {
  const pageUrl = `https://xajian.online${articleUrl(article)}`;

  useEffect(() => {
    const prevTitle = document.title;
    const desc = document.querySelector<HTMLMetaElement>('meta[name="description"]');
    const prevDesc = desc?.content ?? null;
    document.title = `${article.title} | XaJian`;
    upsertMeta('name', 'description', article.excerpt || article.title);
    upsertMeta('property', 'og:title', article.title);
    upsertMeta('property', 'og:description', article.excerpt || article.title);
    upsertMeta('property', 'og:type', 'article');
    upsertMeta('property', 'og:url', pageUrl);
    if (article.imageUrl) {
      upsertMeta('property', 'og:image', `https://xajian.online${article.imageUrl}`);
    }
    upsertCanonical(pageUrl);
    return () => {
      document.title = prevTitle;
      if (desc && prevDesc !== null) desc.content = prevDesc;
    };
  }, [article, pageUrl]);

  const handleOpenArticleLink = () => {
    fetch(`/api/articles/${encodeURIComponent(article.id)}/click`, { method: 'POST' }).catch(() => {});
  };

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(pageUrl);
    } catch {
      // Clipboard tidak tersedia (iframe/ditolak) — abaikan.
    }
  };

  return (
    <article className="mx-auto max-w-3xl space-y-6">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-700 hover:text-[#EE4D2D]"
      >
        <ArrowLeft className="h-4 w-4" />
        <span>Semua Artikel</span>
      </button>

      {article.imageUrl && (
        <img
          src={article.imageUrl}
          alt={article.title}
          className="aspect-[16/10] w-full rounded-2xl border border-slate-200 object-cover"
        />
      )}

      <header className="space-y-2">
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
          {article.merchant && <span className="font-semibold text-slate-700">{article.merchant}</span>}
          {article.merchant && <span aria-hidden="true">·</span>}
          <span>{formatDateId(article.updatedAt)}</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono text-slate-400 break-all">{pageUrl.replace('https://', '')}</span>
        </div>
        <h1 className="text-2xl sm:text-3xl font-extrabold leading-snug text-slate-900">{article.title}</h1>
        {article.excerpt && (
          <p className="text-base font-medium leading-relaxed text-slate-700">{article.excerpt}</p>
        )}
      </header>

      <p className="whitespace-pre-line text-sm sm:text-base leading-relaxed text-slate-700">{article.body}</p>

      <p className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs leading-relaxed text-slate-600">
        Tautan di bawah ini dapat memberi kami komisi tanpa biaya tambahan untukmu. Harga, promo,
        dan ketersediaan dapat berubah — silakan cek di aplikasi Shopee.
      </p>

      <div className="flex flex-col sm:flex-row gap-2">
        <a
          href={article.affiliateUrl}
          target="_blank"
          rel="sponsored noopener noreferrer"
          onClick={handleOpenArticleLink}
          className="flex-1 inline-flex items-center justify-center gap-2 rounded-xl bg-[#EE4D2D] px-4 py-3 text-sm font-bold text-white hover:bg-[#D73E1F] transition-colors"
        >
          <span>Buka tautan di Shopee (tab baru)</span>
          <ExternalLink className="h-4 w-4" />
        </a>
        <button
          type="button"
          onClick={handleCopyLink}
          className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-semibold text-slate-700 hover:bg-slate-50"
        >
          <Copy className="h-4 w-4" />
          <span>Salin tautan artikel</span>
        </button>
      </div>
    </article>
  );
}
