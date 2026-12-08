import { useCallback, useEffect, useMemo, useState } from 'react';
import { Bell, LogOut, Menu, ShieldCheck, Ticket, TrendingUp, X } from 'lucide-react';
import { AdminLoginView } from './components/AdminLoginView';
import { AdsBiddingView } from './components/AdsBiddingView';
import { AnalyticsReportsView } from './components/AnalyticsReportsView';
import { ArticlesSection } from './components/ArticlesSection';
import { ContentStudioView } from './components/ContentStudioView';
import { CrmIntegrationsView } from './components/CrmIntegrationsView';
import { NotificationDrawer } from './components/NotificationDrawer';
import { PromoShowcaseView } from './components/PromoShowcaseView';
import { XaJianLogo } from './components/XaJianLogo';
import { DEFAULT_GA4_MEASUREMENT_ID, INITIAL_PUBLIC_PROMOS } from './data/catalog';
import type {
  AdPlatform,
  AiBidRecommendation,
  AppStatePayload,
  ArticleInput,
  OptimizedLink,
  PromoMenu,
  PublishedArticle,
  RealtimeNotification,
  Recommendation,
  RecommendationInput,
} from './types';
import { NonJsonApiError, safeFetchJson } from './utils/api';
import { formatRupiah } from './utils/format';
import { initGa4, trackGa4Event } from './utils/ga4';
import { articleUrl, parseArticlePath, slugify } from './utils/slug';
import { ArticleDetailView } from './components/ArticleDetailView';
import { RecommendationsSection } from './components/RecommendationsSection';

type AdminTab = 'analytics' | 'ads' | 'studio' | 'crm';

const FRONT_NAV_LINKS = [
  { href: '#beranda', label: 'Beranda' },
  { href: '#perbandingan-promo', label: 'Promo Spesial' },
  { href: '#rekomendasi', label: 'Rekomendasi' },
  { href: '#artikel', label: 'Artikel' },
  { href: '#cara-pesan', label: 'Cara Pesan' },
  { href: '#syarat-ketentuan', label: 'Syarat & Ketentuan' },
];

const ADMIN_NAV_ITEMS: Array<{ id: AdminTab; label: string }> = [
  { id: 'analytics', label: 'Analitik' },
  { id: 'ads', label: 'Iklan & AI' },
  { id: 'studio', label: 'Studio UGC' },
  { id: 'crm', label: 'CRM & GA4' },
];

export default function App() {
  const [showAdminArea, setShowAdminArea] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const params = new URLSearchParams(window.location.search);
    return (
      params.get('admin') === '1' ||
      params.get('panel') === 'admin' ||
      window.location.hash === '#admin'
    );
  });
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [adminEmail, setAdminEmail] = useState<string | null>(null);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);

  const [adminTab, setAdminTab] = useState<AdminTab>('analytics');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);

  // Public consumer state
  const [publicPromos, setPublicPromos] = useState<PromoMenu[]>([]);
  const [publicArticles, setPublicArticles] = useState<PublishedArticle[]>([]);
  const [publicRecommendations, setPublicRecommendations] = useState<Recommendation[]>([]);
  // Rute artikel SEO: /{category}/{slug}. Null = beranda.
  const [articleRoute, setArticleRoute] = useState<{ category: string; slug: string } | null>(() =>
    typeof window === 'undefined' ? null : parseArticlePath(window.location.pathname)
  );
  const [publicNotifications, setPublicNotifications] = useState<RealtimeNotification[]>([]);
  const [ga4MeasurementId, setGa4MeasurementId] = useState<string>(DEFAULT_GA4_MEASUREMENT_ID);
  const [apiBackendReady, setApiBackendReady] = useState<boolean>(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Authenticated admin state
  const [adminState, setAdminState] = useState<AppStatePayload | null>(null);
  const [adminLoading, setAdminLoading] = useState(false);

  const [liveToast, setLiveToast] = useState<RealtimeNotification | null>(null);
  const [pushPermission, setPushPermission] = useState<NotificationPermission | 'unsupported'>(() => {
    if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
    return window.Notification.permission;
  });

  const isAdminAuthenticated = Boolean(showAdminArea && adminToken);

  const handleSessionExpired = useCallback(() => {
    setAdminToken(null);
    setAdminEmail(null);
    setAdminState(null);
    setSessionNotice('Sesi admin telah berakhir. Silakan masuk kembali.');
    setShowAdminArea(true);
  }, []);

  const fetchPublicState = useCallback(async () => {
    try {
      const { ok, data } = await safeFetchJson<{
        promos?: PromoMenu[];
        notifications?: RealtimeNotification[];
        ga4MeasurementId?: string;
      }>('/api/state');

      if (!ok || !Array.isArray(data.promos) || data.promos.length === 0) {
        throw new NonJsonApiError('Data API tidak tersedia', 404);
      }

      setPublicPromos(data.promos);
      setPublicNotifications(data.notifications || []);
      const resolvedGa = data.ga4MeasurementId || DEFAULT_GA4_MEASUREMENT_ID;
      setGa4MeasurementId(resolvedGa);
      initGa4(resolvedGa);
      setApiBackendReady(true);
      setLoadError(null);
    } catch {
      // Fallback statis yang aman: hanya rekomendasi menu jujur (tanpa harga,
      // diskon, voucher, atau tautan karangan) dan tanpa notifikasi karangan.
      setPublicPromos(INITIAL_PUBLIC_PROMOS);
      setPublicNotifications([]);
      setGa4MeasurementId(DEFAULT_GA4_MEASUREMENT_ID);
      initGa4(DEFAULT_GA4_MEASUREMENT_ID);
      setApiBackendReady(false);
      setLoadError(null);
    } finally {
      setLoading(false);
    }

    // Artikel publik (hanya yang berstatus published). Gagal = daftar kosong,
    // bukan konten karangan.
    try {
      const { ok, data } = await safeFetchJson<{ articles?: PublishedArticle[] }>('/api/articles');
      if (ok && Array.isArray(data.articles)) {
        setPublicArticles(data.articles);
      }
    } catch {
      setPublicArticles([]);
    }

    // Rekomendasi & promo terbaru publik (hanya yang berstatus published).
    try {
      const { ok, data } = await safeFetchJson<{ recommendations?: Recommendation[] }>('/api/recommendations');
      if (ok && Array.isArray(data.recommendations)) {
        setPublicRecommendations(data.recommendations);
      }
    } catch {
      setPublicRecommendations([]);
    }
  }, []);

  const fetchAdminState = useCallback(
    async (token: string) => {
      setAdminLoading(true);
      try {
        const { ok, status, data } = await safeFetchJson<{
          state: AppStatePayload;
        }>('/api/admin/state', {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (status === 401) {
          handleSessionExpired();
          return;
        }
        if (!ok) throw new Error('Gagal memuat data dasbor admin.');
        setAdminState(data.state);
        if (data.state.ga4MeasurementId) {
          setGa4MeasurementId(data.state.ga4MeasurementId);
          initGa4(data.state.ga4MeasurementId);
        }
      } catch {
        // Keep current view and allow manual retry
      } finally {
        setAdminLoading(false);
      }
    },
    [handleSessionExpired]
  );

  useEffect(() => {
    fetchPublicState();
  }, [fetchPublicState]);

  // Tombol back/forward browser mengubah rute artikel.
  useEffect(() => {
    const onPopState = () => setArticleRoute(parseArticlePath(window.location.pathname));
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const routeArticle = useMemo(
    () =>
      articleRoute
        ? publicArticles.find(
            (a) =>
              (a.category || 'promo') === articleRoute.category &&
              (a.slug || slugify(a.title)) === articleRoute.slug
          ) ?? null
        : null,
    [articleRoute, publicArticles]
  );

  const handleOpenArticle = useCallback((article: PublishedArticle) => {
    const path = articleUrl(article);
    window.history.pushState(null, '', path);
    setArticleRoute(parseArticlePath(path));
    window.scrollTo({ top: 0 });
    trackGa4Event('article_open', { article_id: article.id });
  }, []);

  const handleBackFromArticle = useCallback(() => {
    window.history.pushState(null, '', '/');
    setArticleRoute(null);
    window.scrollTo({ top: 0 });
  }, []);

  useEffect(() => {
    if (showAdminArea && adminToken && !adminState) {
      fetchAdminState(adminToken);
    }
  }, [showAdminArea, adminToken, adminState, fetchAdminState]);

  // Real-time SSE listener only when API backend is active
  useEffect(() => {
    if (!apiBackendReady) return;
    const source = new EventSource('/api/notifications/stream');

    source.addEventListener('notification', (event) => {
      try {
        const notif = JSON.parse((event as MessageEvent).data) as RealtimeNotification;
        if (notif.type === 'new_voucher') {
          setPublicNotifications((prev) => {
            if (prev.some((n) => n.id === notif.id)) return prev;
            return [notif, ...prev].slice(0, 25);
          });
        }
        setAdminState((prev) => {
          if (!prev) return prev;
          if (prev.notifications.some((n) => n.id === notif.id)) return prev;
          return {
            ...prev,
            notifications: [notif, ...prev.notifications].slice(0, 25),
          };
        });

        if (isAdminAuthenticated || notif.type === 'new_voucher') {
          setLiveToast(notif);
          if (
            typeof window !== 'undefined' &&
            'Notification' in window &&
            window.Notification.permission === 'granted'
          ) {
            try {
              new window.Notification(notif.title, { body: notif.message });
            } catch {
              // Ignore browser notification restrictions inside iframes
            }
          }
        }
      } catch {
        // Ignore malformed SSE payload
      }
    });

    source.onerror = () => {
      source.close();
    };

    return () => {
      source.close();
    };
  }, [apiBackendReady, isAdminAuthenticated]);

  useEffect(() => {
    if (!liveToast) return;
    const timer = setTimeout(() => setLiveToast(null), 5500);
    return () => clearTimeout(timer);
  }, [liveToast]);

  const activeNotifications = useMemo(() => {
    if (isAdminAuthenticated && adminState) {
      return adminState.notifications;
    }
    return publicNotifications;
  }, [isAdminAuthenticated, adminState, publicNotifications]);

  const unreadCount = useMemo(() => {
    return activeNotifications.filter((n) => !n.read).length;
  }, [activeNotifications]);

  const handleAuthenticated = async (token: string, email: string) => {
    setAdminToken(token);
    setAdminEmail(email);
    setSessionNotice(null);
    setShowAdminArea(true);
    await fetchAdminState(token);
  };

  const handleLogout = async () => {
    if (adminToken) {
      try {
        await fetch('/api/admin/logout', {
          method: 'POST',
          headers: { Authorization: `Bearer ${adminToken}` },
        });
      } catch {
        // Proceed with client state clear
      }
    }
    setAdminToken(null);
    setAdminEmail(null);
    setAdminState(null);
    setSessionNotice('Anda telah keluar dari dasbor admin.');
    setMobileNavOpen(false);
    setShowAdminArea(true);
  };

  /**
   * Pencatatan klik anonim saja (S&K Pasal 6.4). XaJian TIDAK menanam cookie
   * atribusi sendiri, TIDAK mengarahkan otomatis, dan TIDAK mensimulasikan
   * konversi/komisi. Atribusi ditangani oleh Shopee saat pengunjung mengklik
   * tautan asli secara sukarela.
   */
  const handleTrackClick = async (menuId: string, platform: AdPlatform, subId?: string) => {
    const fallbackSubId = subId || `${platform}_direct`;
    try {
      const { ok } = await safeFetchJson('/api/track-click', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ menuId, platform, subId: fallbackSubId }),
      });
      if (ok && adminToken) {
        await fetchAdminState(adminToken);
      }
    } catch {
      // Gagal tercatat bukan masalah — tidak ada fallback cookie.
    }
  };

  const handleMarkAllRead = async () => {
    try {
      const headers: HeadersInit = adminToken ? { Authorization: `Bearer ${adminToken}` } : {};
      const { ok, data } = await safeFetchJson<{ notifications?: RealtimeNotification[] }>(
        '/api/notifications/mark-read',
        { method: 'POST', headers }
      );
      if (ok && data.notifications) {
        if (adminToken) {
          setAdminState((prev) => (prev ? { ...prev, notifications: data.notifications! } : prev));
        } else {
          setPublicNotifications(data.notifications);
        }
        return;
      }
    } catch {
      // Static mode fallback below
    }
    setPublicNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
  };

  const handleRequestPush = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setPushPermission('unsupported');
      return;
    }
    try {
      const permission = await window.Notification.requestPermission();
      setPushPermission(permission);
      if (permission === 'granted') {
        new window.Notification('Notifikasi XaJian Aktif', {
          body: 'Anda akan menerima update rekomendasi kuliner terbaru dari XaJian.',
        });
      }
    } catch {
      setPushPermission('denied');
    }
  };

  const handleToggleAutoBid = async (campaignId: string) => {
    if (!adminToken) {
      handleSessionExpired();
      return;
    }
    try {
      const { ok, status, data } = await safeFetchJson<{ campaigns?: AppStatePayload['campaigns'] }>(
        '/api/campaigns/toggle-bidding',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify({ campaignId }),
        }
      );
      if (status === 401) {
        handleSessionExpired();
        return;
      }
      if (ok && data.campaigns) {
        setAdminState((prev) => (prev ? { ...prev, campaigns: data.campaigns! } : prev));
      }
    } catch {
      // Handled gracefully
    }
  };

  const handleApplyBid = async (rec: AiBidRecommendation) => {
    if (!adminToken) {
      handleSessionExpired();
      return;
    }
    try {
      const { ok, status, data } = await safeFetchJson<{ campaigns?: AppStatePayload['campaigns'] }>(
        '/api/campaigns/apply-bid',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify({
            campaignId: rec.campaignId,
            recommendedBidCpc: rec.recommendedBidCpc,
            recommendedDailyBudget: rec.recommendedDailyBudget,
            rationale: rec.rationale,
          }),
        }
      );
      if (status === 401) {
        handleSessionExpired();
        return;
      }
      if (ok && data.campaigns) {
        setAdminState((prev) => (prev ? { ...prev, campaigns: data.campaigns! } : prev));
      }
    } catch {
      // Handled gracefully
    }
  };

  const handleCreateOptimizedLink = async (payload: {
    menuId: string;
    platform: Exclude<AdPlatform, 'organic'>;
    campaignTag: string;
    subId: string;
    destinationUrl: string;
  }): Promise<OptimizedLink> => {
    if (!adminToken) {
      handleSessionExpired();
      throw new Error('Sesi admin tidak valid.');
    }
    const { ok, status, data } = await safeFetchJson<{
      link?: OptimizedLink;
      optimizedLinks?: OptimizedLink[];
      error?: string;
    }>('/api/links/optimize', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify(payload),
    });
    if (status === 401) {
      handleSessionExpired();
      throw new Error('Sesi admin telah berakhir.');
    }
    if (!ok || !data.link) throw new Error(data.error || 'Gagal membuat link teroptimasi.');
    setAdminState((prev) =>
      prev ? { ...prev, optimizedLinks: data.optimizedLinks || prev.optimizedLinks } : prev
    );
    return data.link;
  };

  const handleSyncCrm = async (action: 'sync_all' | 'retarget', leadId?: string) => {
    if (!adminToken) {
      handleSessionExpired();
      return;
    }
    try {
      const { ok, status, data } = await safeFetchJson<{ crmLeads?: AppStatePayload['crmLeads'] }>(
        '/api/crm/sync',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify({ action, leadId }),
        }
      );
      if (status === 401) {
        handleSessionExpired();
        return;
      }
      if (ok && data.crmLeads) {
        setAdminState((prev) => (prev ? { ...prev, crmLeads: data.crmLeads! } : prev));
      }
    } catch {
      // Handled gracefully
    }
  };

  const handleUpdateGa4Id = async (measurementId: string) => {
    if (!adminToken) {
      handleSessionExpired();
      throw new Error('Sesi admin tidak valid.');
    }
    const { ok, status, data } = await safeFetchJson<{
      ga4MeasurementId?: string;
      error?: string;
    }>('/api/analytics/ga4-config', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ measurementId }),
    });
    if (status === 401) {
      handleSessionExpired();
      throw new Error('Sesi admin telah berakhir.');
    }
    if (!ok || !data.ga4MeasurementId) {
      throw new Error(data.error || 'Gagal menyimpan Measurement ID.');
    }
    setGa4MeasurementId(data.ga4MeasurementId);
    setAdminState((prev) => (prev ? { ...prev, ga4MeasurementId: data.ga4MeasurementId! } : prev));
    initGa4(data.ga4MeasurementId);
  };

  // --- Artikel (publish dari Studio UGC) ---
  const requireAdminToken = (): string => {
    if (!adminToken) {
      handleSessionExpired();
      throw new Error('Sesi admin tidak valid.');
    }
    return adminToken;
  };

  const applyArticlesResponse = (data: { articles?: PublishedArticle[] }) => {
    if (data.articles) {
      setAdminState((prev) => (prev ? { ...prev, articles: data.articles! } : prev));
      setPublicArticles(data.articles.filter((a) => a.status === 'published'));
    }
  };

  const handleSaveArticle = async (input: ArticleInput): Promise<PublishedArticle> => {
    const token = requireAdminToken();
    const { ok, status, data } = await safeFetchJson<{
      article?: PublishedArticle;
      articles?: PublishedArticle[];
      error?: string;
      errors?: string[];
    }>('/api/admin/articles', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(input),
    });
    if (status === 401) {
      handleSessionExpired();
      throw new Error('Sesi admin telah berakhir.');
    }
    if (!ok || !data.article) {
      throw new Error(data.errors?.[0] || data.error || 'Gagal menyimpan artikel.');
    }
    applyArticlesResponse(data);
    return data.article;
  };

  const handlePublishArticle = async (id: string): Promise<PublishedArticle> => {
    const token = requireAdminToken();
    const { ok, status, data } = await safeFetchJson<{
      article?: PublishedArticle;
      articles?: PublishedArticle[];
      error?: string;
      errors?: string[];
    }>(`/api/admin/articles/${encodeURIComponent(id)}/publish`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ complianceConfirmed: true }),
    });
    if (status === 401) {
      handleSessionExpired();
      throw new Error('Sesi admin telah berakhir.');
    }
    if (!ok || !data.article) {
      throw new Error(data.errors?.[0] || data.error || 'Gagal mempublish artikel.');
    }
    applyArticlesResponse(data);
    return data.article;
  };

  const handleUnpublishArticle = async (id: string): Promise<PublishedArticle> => {
    const token = requireAdminToken();
    const { ok, status, data } = await safeFetchJson<{
      article?: PublishedArticle;
      articles?: PublishedArticle[];
      error?: string;
    }>(`/api/admin/articles/${encodeURIComponent(id)}/unpublish`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (status === 401) {
      handleSessionExpired();
      throw new Error('Sesi admin telah berakhir.');
    }
    if (!ok || !data.article) {
      throw new Error(data.error || 'Gagal mengubah artikel menjadi draf.');
    }
    applyArticlesResponse(data);
    return data.article;
  };

  const handleDeleteArticle = async (id: string): Promise<void> => {
    const token = requireAdminToken();
    const { ok, status, data } = await safeFetchJson<{
      articles?: PublishedArticle[];
      error?: string;
    }>(`/api/admin/articles/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (status === 401) {
      handleSessionExpired();
      throw new Error('Sesi admin telah berakhir.');
    }
    if (!ok) {
      throw new Error(data.error || 'Gagal menghapus artikel.');
    }
    applyArticlesResponse(data);
  };

  // --- Rekomendasi (publish dari Studio UGC) ---
  const applyRecommendationsResponse = (data: {
    recommendations?: Recommendation[];
    promos?: PromoMenu[];
  }) => {
    if (data.recommendations) {
      setAdminState((prev) => (prev ? { ...prev, recommendations: data.recommendations! } : prev));
      setPublicRecommendations(data.recommendations.filter((r) => r.status === 'published'));
    }
    if (data.promos) {
      setAdminState((prev) => (prev ? { ...prev, promos: data.promos! } : prev));
      setPublicPromos(data.promos);
    }
  };

  const handleSaveRecommendation = async (input: RecommendationInput): Promise<Recommendation> => {
    const token = requireAdminToken();
    const { ok, status, data } = await safeFetchJson<{
      recommendation?: Recommendation;
      recommendations?: Recommendation[];
      error?: string;
      errors?: string[];
    }>('/api/admin/recommendations', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(input),
    });
    if (status === 401) {
      handleSessionExpired();
      throw new Error('Sesi admin telah berakhir.');
    }
    if (!ok || !data.recommendation) {
      throw new Error(data.errors?.[0] || data.error || 'Gagal menyimpan rekomendasi.');
    }
    applyRecommendationsResponse(data);
    return data.recommendation;
  };

  const handlePublishRecommendation = async (id: string): Promise<Recommendation> => {
    const token = requireAdminToken();
    const { ok, status, data } = await safeFetchJson<{
      recommendation?: Recommendation;
      recommendations?: Recommendation[];
      error?: string;
      errors?: string[];
    }>(`/api/admin/recommendations/${encodeURIComponent(id)}/publish`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ complianceConfirmed: true }),
    });
    if (status === 401) {
      handleSessionExpired();
      throw new Error('Sesi admin telah berakhir.');
    }
    if (!ok || !data.recommendation) {
      throw new Error(data.errors?.[0] || data.error || 'Gagal mempublish rekomendasi.');
    }
    applyRecommendationsResponse(data);
    return data.recommendation;
  };

  const handleUnpublishRecommendation = async (id: string): Promise<Recommendation> => {
    const token = requireAdminToken();
    const { ok, status, data } = await safeFetchJson<{
      recommendation?: Recommendation;
      recommendations?: Recommendation[];
      error?: string;
    }>(`/api/admin/recommendations/${encodeURIComponent(id)}/unpublish`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (status === 401) {
      handleSessionExpired();
      throw new Error('Sesi admin telah berakhir.');
    }
    if (!ok || !data.recommendation) {
      throw new Error(data.error || 'Gagal mengubah rekomendasi menjadi draf.');
    }
    applyRecommendationsResponse(data);
    return data.recommendation;
  };

  const handleDeleteRecommendation = async (id: string): Promise<void> => {
    const token = requireAdminToken();
    const { ok, status, data } = await safeFetchJson<{
      recommendations?: Recommendation[];
      error?: string;
    }>(`/api/admin/recommendations/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (status === 401) {
      handleSessionExpired();
      throw new Error('Sesi admin telah berakhir.');
    }
    if (!ok) {
      throw new Error(data.error || 'Gagal menghapus rekomendasi.');
    }
    applyRecommendationsResponse(data);
  };

  const handleSavePromoLink = async (promoId: string, affiliateUrl: string, subId: string): Promise<PromoMenu> => {
    const token = requireAdminToken();
    const { ok, status, data } = await safeFetchJson<{
      promo?: PromoMenu;
      promos?: PromoMenu[];
      error?: string;
      errors?: string[];
    }>(`/api/admin/promos/${encodeURIComponent(promoId)}/link`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ affiliateUrl, subId }),
    });
    if (status === 401) {
      handleSessionExpired();
      throw new Error('Sesi admin telah berakhir.');
    }
    if (!ok || !data.promo) {
      throw new Error(data.errors?.[0] || data.error || 'Gagal menyimpan tautan promo.');
    }
    applyRecommendationsResponse(data);
    return data.promo;
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] text-slate-900">
      {/* 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-40 border-b border-slate-200 bg-white/95 backdrop-blur-sm">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-8 px-4 sm:px-6 lg:px-8 h-16">
          {/* Zone 1: Single-line Brand lockup */}
          <a
            href="#beranda"
            onClick={() => {
              if (showAdminArea) setShowAdminArea(false);
            }}
            className="cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#EE4D2D] rounded-lg"
            aria-label="Beranda Xa Jian"
          >
            <XaJianLogo />
          </a>

          {/* Zone 2: Clean Consumer Nav Links or Authenticated Admin Tabs */}
          {!showAdminArea ? (
            <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600" aria-label="Navigasi Utama">
              {FRONT_NAV_LINKS.map((link) => (
                <a
                  key={link.href}
                  href={link.href}
                  onClick={() => trackGa4Event('navigate_anchor', { target: link.href })}
                  className="py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 border-transparent hover:text-[#EE4D2D] hover:border-[#EE4D2D]"
                >
                  {link.label}
                </a>
              ))}
            </nav>
          ) : isAdminAuthenticated ? (
            <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600" aria-label="Navigasi Pengelola">
              <button
                type="button"
                onClick={() => setShowAdminArea(false)}
                className="py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 border-transparent hover:text-slate-900"
              >
                Etalase Depan
              </button>
              {ADMIN_NAV_ITEMS.map((item) => {
                const active = adminTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setAdminTab(item.id)}
                    className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                      active
                        ? 'border-[#EE4D2D] text-slate-900 font-semibold'
                        : 'border-transparent hover:text-slate-900 hover:border-slate-300'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={handleLogout}
                title={adminEmail ? `Keluar (${adminEmail})` : 'Keluar'}
                className="inline-flex items-center gap-1.5 py-1 text-slate-500 hover:text-red-600 transition-colors whitespace-nowrap shrink-0"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span>Keluar</span>
              </button>
            </nav>
          ) : (
            <div className="hidden md:flex items-center gap-2 text-xs font-semibold text-slate-500">
              <ShieldCheck className="h-4 w-4 text-[#EE4D2D]" />
              <span>Portal Masuk Admin</span>
            </div>
          )}

          {/* Zone 3: 1 primary action */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="inline-flex items-center gap-2 rounded-lg bg-[#EE4D2D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#D73E1F] transition-colors whitespace-nowrap shrink-0"
            >
              <Bell className="h-3.5 w-3.5" />
              <span>{`Notifikasi (${unreadCount})`}</span>
            </button>

            <button
              type="button"
              onClick={() => setMobileNavOpen((prev) => !prev)}
              className="md:hidden inline-flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 text-slate-700"
              aria-label="Buka navigasi"
            >
              {mobileNavOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
          </div>
        </div>

        {/* Mobile Nav Collapse */}
        {mobileNavOpen && (
          <div className="md:hidden border-t border-slate-200 bg-white px-4 py-3 flex flex-wrap gap-2">
            {!showAdminArea ? (
              FRONT_NAV_LINKS.map((link) => (
                <a
                  key={link.href}
                  href={link.href}
                  onClick={() => setMobileNavOpen(false)}
                  className="px-3 py-2 text-xs font-semibold rounded-lg text-slate-700 hover:bg-[#FFF4F1] hover:text-[#EE4D2D] whitespace-nowrap shrink-0"
                >
                  {link.label}
                </a>
              ))
            ) : isAdminAuthenticated ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setShowAdminArea(false);
                    setMobileNavOpen(false);
                  }}
                  className="px-3 py-2 text-xs font-semibold rounded-lg text-slate-600 hover:bg-slate-100 whitespace-nowrap shrink-0"
                >
                  Etalase Depan
                </button>
                {ADMIN_NAV_ITEMS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setAdminTab(item.id);
                      setMobileNavOpen(false);
                    }}
                    className={`px-3 py-2 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 ${
                      adminTab === item.id ? 'bg-[#FFF4F1] text-[#EE4D2D]' : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={handleLogout}
                  className="inline-flex items-center gap-1 px-3 py-2 text-xs font-semibold rounded-lg text-red-600 hover:bg-red-50 whitespace-nowrap shrink-0"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span>Keluar</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setShowAdminArea(false);
                  setMobileNavOpen(false);
                }}
                className="px-3 py-2 text-xs font-semibold rounded-lg text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0"
              >
                Kembali ke Halaman Depan
              </button>
            )}
          </div>
        )}
      </header>

      {/* Main Content */}
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 sm:px-6 lg:px-8 py-8 sm:py-10">
        {showAdminArea && !adminToken ? (
          <AdminLoginView
            onAuthenticated={handleAuthenticated}
            onBackToStorefront={() => {
              setSessionNotice(null);
              setShowAdminArea(false);
            }}
            sessionNotice={sessionNotice}
          />
        ) : showAdminArea && adminToken ? (
          adminLoading || !adminState ? (
            <div className="space-y-6">
              <div className="h-36 rounded-2xl bg-slate-200/70 animate-pulse" />
              <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                <div className="h-56 rounded-xl bg-slate-200/70 animate-pulse" />
                <div className="h-56 rounded-xl bg-slate-200/70 animate-pulse" />
                <div className="h-56 rounded-xl bg-slate-200/70 animate-pulse" />
              </div>
            </div>
          ) : (
            <>
              {adminTab === 'analytics' && (
                <AnalyticsReportsView
                  clicks={adminState.clicks}
                  campaigns={adminState.campaigns}
                  reports={adminState.reports}
                  adminToken={adminToken}
                  articles={adminState.articles || []}
                  onSessionExpired={handleSessionExpired}
                />
              )}

              {adminTab === 'ads' && (
                <AdsBiddingView
                  adminToken={adminToken}
                  onSessionExpired={handleSessionExpired}
                  campaigns={adminState.campaigns}
                  promos={adminState.promos}
                  optimizedLinks={adminState.optimizedLinks}
                  onToggleAutoBid={handleToggleAutoBid}
                  onApplyBid={handleApplyBid}
                  onCreateOptimizedLink={handleCreateOptimizedLink}
                />
              )}

              {adminTab === 'studio' && (
                <ContentStudioView
                  adminToken={adminToken}
                  onSessionExpired={handleSessionExpired}
                  promos={adminState.promos}
                  articles={adminState.articles || []}
                  recommendations={adminState.recommendations || []}
                  onSaveArticle={handleSaveArticle}
                  onPublishArticle={handlePublishArticle}
                  onUnpublishArticle={handleUnpublishArticle}
                  onDeleteArticle={handleDeleteArticle}
                  onSaveRecommendation={handleSaveRecommendation}
                  onPublishRecommendation={handlePublishRecommendation}
                  onUnpublishRecommendation={handleUnpublishRecommendation}
                  onDeleteRecommendation={handleDeleteRecommendation}
                  onSavePromoLink={handleSavePromoLink}
                />
              )}

              {adminTab === 'crm' && (
                <CrmIntegrationsView
                  adminToken={adminToken}
                  onSessionExpired={handleSessionExpired}
                  crmLeads={adminState.crmLeads}
                  ga4MeasurementId={ga4MeasurementId}
                  onSyncCrm={handleSyncCrm}
                  onUpdateGa4Id={handleUpdateGa4Id}
                  pushPermission={pushPermission}
                  onRequestPush={handleRequestPush}
                />
              )}
            </>
          )
        ) : loading ? (
          <div className="space-y-6">
            <div className="h-72 rounded-2xl bg-slate-200/70 animate-pulse" />
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              <div className="h-64 rounded-xl bg-slate-200/70 animate-pulse" />
              <div className="h-64 rounded-xl bg-slate-200/70 animate-pulse" />
              <div className="h-64 rounded-xl bg-slate-200/70 animate-pulse" />
            </div>
          </div>
        ) : loadError || publicPromos.length === 0 ? (
          <div className="rounded-xl border border-red-200 bg-white p-8 text-center space-y-3">
            <p className="text-sm font-semibold text-red-700">{loadError || 'Data tidak tersedia.'}</p>
            <button
              type="button"
              onClick={fetchPublicState}
              className="rounded-lg bg-[#EE4D2D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#D73E1F]"
            >
              Muat Ulang Data
            </button>
          </div>
        ) : articleRoute ? (
          routeArticle ? (
            <ArticleDetailView article={routeArticle} onBack={handleBackFromArticle} />
          ) : (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center space-y-3">
              <p className="text-sm font-semibold text-slate-800">Artikel tidak ditemukan.</p>
              <p className="text-xs text-slate-500">
                URL-nya mungkin salah, atau artikelnya sudah tidak dipublish lagi.
              </p>
              <button
                type="button"
                onClick={handleBackFromArticle}
                className="rounded-lg bg-[#EE4D2D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#D73E1F]"
              >
                Kembali ke Beranda
              </button>
            </div>
          )
        ) : (
          <>
            <PromoShowcaseView promos={publicPromos} onTrackClick={handleTrackClick} />
            <div className="mt-12">
              <RecommendationsSection recommendations={publicRecommendations} />
            </div>
            <div className="mt-12">
              <ArticlesSection articles={publicArticles} onOpenArticle={handleOpenArticle} />
            </div>

            {/* Syarat & Ketentuan — penjelasan jujur tentang tautan (S&K Pasal 6.4) */}
            <section id="syarat-ketentuan" className="mt-12 scroll-mt-20 rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 space-y-3">
              <h2 className="text-xl font-bold text-slate-900">Syarat &amp; Ketentuan Tautan</h2>
              <p className="text-sm text-slate-600 leading-relaxed">
                XaJian adalah media independen dan bukan bagian dari Shopee. Tautan di halaman
                ini hanya bekerja saat kamu mengkliknya secara sukarela — tidak ada pengalihan
                otomatis, tautan tersembunyi, atau cookie yang ditanam situs ini. Harga, promo,
                dan ketersediaan dapat berubah — silakan cek di aplikasi Shopee.
              </p>
              <p className="text-sm text-slate-600 leading-relaxed">
                Tautan di halaman ini dapat memberi kami komisi tanpa biaya tambahan untukmu.
              </p>
            </section>
          </>
        )}
      </main>

      {/* Lightweight Non-Intrusive Real-Time Toast */}
      {liveToast && (
        <div className="fixed bottom-4 right-4 z-50 w-full max-w-sm rounded-xl border border-slate-200 bg-white p-4 shadow-lg">
          <div className="flex items-start gap-3">
            <div
              className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                liveToast.type === 'new_voucher' ? 'bg-[#FFF4F1] text-[#EE4D2D]' : 'bg-emerald-50 text-emerald-700'
              }`}
            >
              {liveToast.type === 'new_voucher' ? <Ticket className="h-4 w-4" /> : <TrendingUp className="h-4 w-4" />}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-bold text-slate-900 truncate">{liveToast.title}</p>
                <button
                  type="button"
                  onClick={() => setLiveToast(null)}
                  className="text-slate-400 hover:text-slate-700"
                  aria-label="Tutup notifikasi"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <p className="mt-1 text-xs text-slate-600 line-clamp-2">{liveToast.message}</p>
              {isAdminAuthenticated && typeof liveToast.amount === 'number' && (
                <p className="mt-1 text-xs font-mono font-bold text-emerald-700 tabular-nums">
                  Komisi +{formatRupiah(liveToast.amount)}
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Notification Slide-Over Drawer */}
      <NotificationDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        notifications={activeNotifications}
        onMarkAllRead={handleMarkAllRead}
        pushPermission={pushPermission}
        onRequestPush={handleRequestPush}
        isAdminMode={isAdminAuthenticated}
      />

      {/* Clean Consumer Footer */}
      <footer className="border-t border-slate-200 bg-white mt-12">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-6 space-y-3 text-xs text-slate-500">
          <p>
            XaJian adalah media independen dan bukan bagian dari Shopee. Harga, promo, dan
            ketersediaan dapat berubah — silakan cek di aplikasi Shopee.
          </p>
          <p>
            Tautan di halaman ini dapat memberi kami komisi tanpa biaya tambahan untukmu.
          </p>
          <div className="flex flex-col sm:flex-row items-center justify-between gap-4 pt-2">
            <div>© {new Date().getFullYear()} XaJian Indonesia · Rekomendasi Kuliner Pilihan</div>
            <div className="flex flex-wrap items-center gap-5">
              {FRONT_NAV_LINKS.map((link) => (
                <a
                  key={link.href}
                  href={link.href}
                  onClick={() => {
                    if (showAdminArea) setShowAdminArea(false);
                  }}
                  className="hover:text-slate-900"
                >
                  {link.label}
                </a>
              ))}
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
