import { useEffect, useState } from 'react';
import { BellRing, Check, Cloud, Copy, Download, RefreshCw, Send, Users } from 'lucide-react';
import type { AdPlatform, CrmLead } from '../types';
import { safeFetchJson } from '../utils/api';
import { downloadCsv, formatPlatformLabel, formatRelativeTimeId, formatRupiah } from '../utils/format';
import { Ga4EventLog, subscribeGa4Logs, trackGa4Event } from '../utils/ga4';

interface CrmIntegrationsViewProps {
  adminToken: string;
  onSessionExpired: () => void;
  crmLeads: CrmLead[];
  ga4MeasurementId: string;
  onSyncCrm: (action: 'sync_all' | 'retarget', leadId?: string) => Promise<void>;
  onUpdateGa4Id: (measurementId: string) => Promise<void>;
  pushPermission: NotificationPermission | 'unsupported';
  onRequestPush: () => void;
  onSimulatePush: () => void;
}

export function CrmIntegrationsView({
  adminToken,
  onSessionExpired,
  crmLeads,
  ga4MeasurementId,
  onSyncCrm,
  onUpdateGa4Id,
  pushPermission,
  onRequestPush,
  onSimulatePush,
}: CrmIntegrationsViewProps) {
  const [segmentFilter, setSegmentFilter] = useState<string>('Semua');
  const [platformFilter, setPlatformFilter] = useState<'all' | AdPlatform>('all');
  const [syncing, setSyncing] = useState(false);

  // GA4 config & live logs
  const [gaInput, setGaInput] = useState(ga4MeasurementId);
  const [gaSavedNotice, setGaSavedNotice] = useState<string | null>(null);
  const [gaError, setGaError] = useState<string | null>(null);
  const [gaLogs, setGaLogs] = useState<Ga4EventLog[]>([]);

  // Cloudflare Worker / Pages Template
  const [cfTemplates, setCfTemplates] = useState<{ wranglerToml: string; workerScript: string } | null>(null);
  const [copiedCf, setCopiedCf] = useState<'toml' | 'worker' | null>(null);

  useEffect(() => {
    setGaInput(ga4MeasurementId);
  }, [ga4MeasurementId]);

  useEffect(() => {
    return subscribeGa4Logs(setGaLogs);
  }, []);

  useEffect(() => {
    safeFetchJson<{ wranglerToml: string; workerScript: string }>('/api/cloudflare/template', {
      headers: { Authorization: `Bearer ${adminToken}` },
    })
      .then(({ status, data }) => {
        if (status === 401) {
          onSessionExpired();
          return;
        }
        if (data?.wranglerToml) setCfTemplates(data);
      })
      .catch(() => {});
  }, [adminToken, onSessionExpired]);

  const filteredLeads = crmLeads.filter((lead) => {
    if (segmentFilter !== 'Semua' && lead.segment !== segmentFilter) return false;
    if (platformFilter !== 'all' && lead.sourcePlatform !== platformFilter) return false;
    return true;
  });

  const handleSyncAll = async () => {
    setSyncing(true);
    try {
      await onSyncCrm('sync_all');
      trackGa4Event('crm_sync_all', { leads_count: crmLeads.length });
    } finally {
      setSyncing(false);
    }
  };

  const handleSaveGa4 = async (e: React.FormEvent) => {
    e.preventDefault();
    setGaError(null);
    setGaSavedNotice(null);
    try {
      await onUpdateGa4Id(gaInput);
      setGaSavedNotice(`Measurement ID ${gaInput.toUpperCase()} aktif dan mengirim event perilaku pengguna.`);
      trackGa4Event('ga4_config_updated', { measurement_id: gaInput.toUpperCase() });
    } catch (err) {
      setGaError(err instanceof Error ? err.message : 'Gagal menyimpan GA4 ID.');
    }
  };

  const handleExportAudience = () => {
    const headers = ['Nama', 'Telepon', 'Kota', 'Sumber Platform', 'Segmen', 'Cookie Aktif', 'Total Belanja (Rp)'];
    const rows = filteredLeads.map((l) => [
      l.name,
      l.phoneMasked,
      l.city,
      formatPlatformLabel(l.sourcePlatform),
      l.segment,
      l.cookieActive ? `${l.cookieDaysLeft} hari` : 'Kedaluwarsa',
      l.totalSpent,
    ]);
    downloadCsv('xajian-crm-audience-retargeting.csv', headers, rows);
    trackGa4Event('crm_export_audience', { rows: filteredLeads.length });
  };

  const handleCopyCf = async (type: 'toml' | 'worker', text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedCf(type);
      setTimeout(() => setCopiedCf((prev) => (prev === type ? null : prev)), 1800);
    } catch {
      setCopiedCf(type);
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            CRM Lintas Kanal, Google Analytics &amp; Cloudflare Pages
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Sinkronisasikan data pelanggan dari Facebook, Google, dan TikTok Ads, pantau GA4, dan siapkan edge deployment Cloudflare.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleExportAudience}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:border-[#EE4D2D] hover:text-[#EE4D2D]"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Ekspor Audiens</span>
          </button>
          <button
            type="button"
            onClick={handleSyncAll}
            disabled={syncing}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#EE4D2D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#D73E1F] disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
            <span>{syncing ? 'Menyinkronkan...' : 'Sinkronisasi Semua Kanal'}</span>
          </button>
        </div>
      </div>

      {/* CRM Table Section */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 px-6 py-4">
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-[#EE4D2D]" />
            <h2 className="text-base font-bold text-slate-900">Basis Data Pelanggan &amp; Atribusi Cookie CRM</h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {['Semua', 'High-Value Foodie', 'Pelanggan Harian', 'Pemburu Diskon'].map((seg) => (
                <button
                  key={seg}
                  type="button"
                  onClick={() => setSegmentFilter(seg)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    segmentFilter === seg ? 'bg-white text-[#EE4D2D] shadow-sm font-semibold' : 'text-slate-600'
                  }`}
                >
                  {seg}
                </button>
              ))}
            </div>

            <select
              value={platformFilter}
              onChange={(e) => setPlatformFilter(e.target.value as 'all' | AdPlatform)}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 focus:border-[#EE4D2D] focus:outline-none"
            >
              <option value="all">Semua Kanal</option>
              <option value="tiktok_ads">TikTok Ads</option>
              <option value="facebook_ads">Facebook Ads</option>
              <option value="google_ads">Google Ads</option>
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
              <tr>
                <th className="px-6 py-3 font-semibold">Pelanggan</th>
                <th className="px-4 py-3 font-semibold">Kanal &amp; Segmen</th>
                <th className="px-4 py-3 font-semibold">Cookie 7 Hari</th>
                <th className="px-4 py-3 font-semibold text-right">Order</th>
                <th className="px-4 py-3 font-semibold text-right">Total Belanja</th>
                <th className="px-4 py-3 font-semibold">Status Sinkron</th>
                <th className="px-6 py-3 font-semibold text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredLeads.map((lead) => (
                <tr key={lead.id} className="hover:bg-slate-50/70">
                  <td className="px-6 py-3.5">
                    <div className="font-semibold text-slate-900">{lead.name}</div>
                    <div className="text-slate-500 font-mono">
                      {lead.phoneMasked} · {lead.city}
                    </div>
                  </td>
                  <td className="px-4 py-3.5">
                    <div className="font-medium text-slate-800">{formatPlatformLabel(lead.sourcePlatform)}</div>
                    <div className="text-slate-500">{lead.segment}</div>
                  </td>
                  <td className="px-4 py-3.5 font-mono tabular-nums">
                    <span className={lead.cookieActive ? 'text-emerald-700 font-semibold' : 'text-slate-500'}>
                      {lead.cookieActive ? `Sisa ${lead.cookieDaysLeft} hari` : 'Kedaluwarsa'}
                    </span>
                  </td>
                  <td className="px-4 py-3.5 text-right font-mono tabular-nums text-slate-700">{lead.ordersCount}x</td>
                  <td className="px-4 py-3.5 text-right font-mono tabular-nums font-semibold text-slate-900">
                    {formatRupiah(lead.totalSpent)}
                  </td>
                  <td className="px-4 py-3.5">
                    <div className={`font-semibold ${lead.crmStatus === 'Tersinkronisasi' ? 'text-emerald-700' : 'text-amber-700'}`}>
                      {lead.crmStatus}
                    </div>
                    <div className="text-[11px] text-slate-400">{formatRelativeTimeId(lead.syncedAt)}</div>
                  </td>
                  <td className="px-6 py-3.5 text-right">
                    <button
                      type="button"
                      onClick={() => onSyncCrm('retarget', lead.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:border-[#EE4D2D] hover:text-[#EE4D2D]"
                    >
                      <Send className="h-3 w-3" />
                      <span>Retarget</span>
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Google Analytics 4 + Push Notification + Cloudflare Edge Deployment */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* GA4 & Push Notification Panel */}
        <div className="lg:col-span-6 space-y-6">
          <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
            <h2 className="text-base font-bold text-slate-900">Integrasi Google Analytics (GA4)</h2>
            <p className="text-xs text-slate-600 leading-relaxed">
              Hubungkan Measurement ID GA4 Anda untuk melacak event konversi klik affiliate, penyalinan kode voucher, dan atribusi iklan secara mendalam.
            </p>

            <form onSubmit={handleSaveGa4} className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={gaInput}
                onChange={(e) => setGaInput(e.target.value)}
                placeholder="G-XXXXXXXXXX"
                className="flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 focus:border-[#EE4D2D] focus:bg-white focus:outline-none"
              />
              <button
                type="submit"
                className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                Simpan GA4 ID
              </button>
            </form>

            {gaSavedNotice && <div className="text-xs font-medium text-emerald-700">{gaSavedNotice}</div>}
            {gaError && <div className="text-xs font-medium text-red-600">{gaError}</div>}

            <div className="border-t border-slate-100 pt-3 space-y-2">
              <div className="text-xs font-semibold text-slate-700">Log Event GA4 Sesi Ini ({gaLogs.length})</div>
              <div className="max-h-40 overflow-y-auto divide-y divide-slate-100 rounded-lg border border-slate-200 bg-slate-50 text-[11px] font-mono">
                {gaLogs.length === 0 ? (
                  <div className="p-3 text-slate-500 font-sans">Belum ada event tercatat. Klik promo atau buat link untuk memicu event GA4.</div>
                ) : (
                  gaLogs.map((log) => (
                    <div key={log.id} className="px-3 py-2 flex items-center justify-between gap-2">
                      <span className="font-semibold text-[#EE4D2D] truncate">{log.eventName}</span>
                      <span className="text-slate-500 shrink-0">{formatRelativeTimeId(log.timestamp)}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <BellRing className="h-4 w-4 text-[#EE4D2D]" />
                <h2 className="text-base font-bold text-slate-900">Sistem Push Notification Ringan</h2>
              </div>
              <span className="text-xs font-semibold text-slate-600">
                Status: {pushPermission === 'granted' ? 'Aktif' : pushPermission === 'denied' ? 'Diblokir' : 'Siap Diaktifkan'}
              </span>
            </div>
            <p className="text-xs text-slate-600">
              Kirim update voucher ShopeeFood terbaru dan notifikasi komisi berhasil langsung ke perangkat pengguna tanpa membebani loading halaman.
            </p>
            <div className="flex flex-wrap gap-2">
              {pushPermission !== 'granted' && pushPermission !== 'unsupported' && (
                <button
                  type="button"
                  onClick={onRequestPush}
                  className="rounded-lg bg-[#EE4D2D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#D73E1F]"
                >
                  Izinkan Notifikasi Browser
                </button>
              )}
              <button
                type="button"
                onClick={onSimulatePush}
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:border-[#EE4D2D] hover:text-[#EE4D2D]"
              >
                Kirim Test Push Voucher
              </button>
            </div>
          </div>
        </div>

        {/* Cloudflare Workers & Pages Hosting Config */}
        <div className="lg:col-span-6 rounded-xl border border-slate-200 bg-white p-6 space-y-4">
          <div className="flex items-center gap-2">
            <Cloud className="h-5 w-5 text-[#EE4D2D]" />
            <h2 className="text-base font-bold text-slate-900">Siap Deploy ke Cloudflare Workers &amp; Pages</h2>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            Gunakan konfigurasi di bawah ini untuk mempublikasikan frontend statis cepat di Cloudflare Pages sekaligus menanam cookie atribusi 7 hari di edge node Indonesia (Jakarta / Singapura).
          </p>

          {cfTemplates && (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-mono font-semibold text-slate-700">wrangler.toml</span>
                  <button
                    type="button"
                    onClick={() => handleCopyCf('toml', cfTemplates.wranglerToml)}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#EE4D2D] hover:underline"
                  >
                    {copiedCf === 'toml' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                    <span>{copiedCf === 'toml' ? 'Disalin' : 'Salin'}</span>
                  </button>
                </div>
                <pre className="overflow-x-auto rounded-lg border border-slate-200 bg-slate-950 p-3.5 text-[11px] font-mono text-slate-100 leading-relaxed">
                  {cfTemplates.wranglerToml}
                </pre>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-mono font-semibold text-slate-700">functions/api/r/[slug].ts (Edge Cookie 7 Hari)</span>
                  <button
                    type="button"
                    onClick={() => handleCopyCf('worker', cfTemplates.workerScript)}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#EE4D2D] hover:underline"
                  >
                    {copiedCf === 'worker' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                    <span>{copiedCf === 'worker' ? 'Disalin' : 'Salin'}</span>
                  </button>
                </div>
                <pre className="overflow-x-auto rounded-lg border border-slate-200 bg-slate-950 p-3.5 text-[11px] font-mono text-slate-100 leading-relaxed">
                  {cfTemplates.workerScript}
                </pre>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
