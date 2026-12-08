/**
 * Slug + URL artikel ramah SEO, dipakai Worker, server dev, dan frontend.
 * Format URL publik: https://xajian.online/{category}/{slug}
 * Contoh: /promo/seindonesia-buy-1-get-1-sei-campur-sei-ayam-reguler-gratis-2-es-teh-celoteh
 */

/** Ubah teks (judul/kategori) menjadi slug aman URL: huruf kecil, tanda "-" sebagai pemisah. */
export function slugify(text: string, maxLength = 80): string {
  const slug = (text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, maxLength)
    .replace(/-+$/g, '');
  return slug || 'artikel';
}

/** URL relatif artikel, mis. "/promo/seindonesia-buy-1-get-1". */
export function articleUrl(article: { category?: string; slug?: string; title: string }): string {
  const category = slugify(article.category || 'promo', 40);
  const slug = article.slug ? slugify(article.slug) : slugify(article.title);
  return `/${category}/${slug}`;
}

const RESERVED_CATEGORIES = new Set(['api', 'images', 'admin', 'assets']);

/** Pecah pathname "/{category}/{slug}" menjadi pasangan kategori + slug, atau null. */
export function parseArticlePath(pathname: string): { category: string; slug: string } | null {
  const match = pathname.match(/^\/([a-z0-9-]+)\/([a-z0-9-]+)\/?$/);
  if (!match) return null;
  if (RESERVED_CATEGORIES.has(match[1])) return null;
  return { category: match[1], slug: match[2] };
}
