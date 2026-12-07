import { useMemo, useState } from 'react';
import { Download, MousePointerClick, TrendingUp } from 'lucide-react';
import type { AdCampaign, ClickEvent, PeriodReportPoint, PublishedArticle, ReportPeriod } from '../types';
import { downloadCsv, formatNumberId, formatPlatformLabel, formatRelativeTimeId, formatRupiah } from '../utils/format';
import { trackGa4Event } from '../utils/ga4';
import { ShopeeReportView } from './ShopeeReportView';

interface AnalyticsReportsViewProps {
  clicks: ClickEvent[];
  campaigns: AdCampaign[];
  reports: Record<ReportPeriod, PeriodReportPoint[]>;
  adminToken?: string;
  articles?: PublishedArticle[];
  onSessionExpired?: () => void;
}

export function AnalyticsReportsView({ clicks, campaigns, reports, adminToken, articles, onSessionExpired }: AnalyticsReportsViewProps) {
  const [period, setPeriod] = useState<ReportPeriod>('harian');
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const activeSeries = reports[period];

  const periodTotals = useMemo(() => {
    return activeSeries.reduce(
      (acc, point) => ({
        clicks: acc.clicks + point.clicks,
        conversions: acc.conversions + point.conversions,
        adSpend: acc.adSpend + point.adSpend,
        grossSales: acc.grossSales + point.grossSales,
        commission: acc.commission + point.commission,
      }),
      { clicks: 0, conversions: 0, adSpend: 0, grossSales: 0, commission: 0 }
    );
  }, [activeSeries]);

  const conversionRate = useMemo(() => {
    if (periodTotals.clicks === 0) return '0.00%';
    return `${((periodTotals.conversions / periodTotals.clicks) * 100).toFixed(2)}%`;
  }, [periodTotals]);

  const netProfit = periodTotals.commission - periodTotals.adSpend;
  const maxChartValue = useMemo(() => {
    return Math.max(1, ...activeSeries.map((p) => Math.max(p.commission, p.adSpend)));
  }, [activeSeries]);

  const handleExportReport = () => {
    const headers = ['Periode', 'Klik', 'Konversi', 'Biaya Iklan (Rp)', 'Penjualan Kotor (Rp)', 'Komisi Bersih (Rp)', 'Net Margin (Rp)'];
    const rows = activeSeries.map((row) => [
      row.label,
      row.clicks,
      row.conversions,
      row.adSpend,
      row.grossSales,
      row.commission,
      row.commission - row.adSpend,
    ]);
    downloadCsv(`laporan-komisi-xajian-${period}.csv`, headers, rows);
    trackGa4Event('export_commission_report', { period });
  };

  const totalCampaignRevenue = campaigns.reduce((s, c) => s + c.revenue, 0);
  const totalCampaignCommission = campaigns.reduce((s, c) => s + c.commission, 0);

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            Analitik Konversi &amp; Laporan Komisi Otomatis
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Pantau klik anonim yang tercatat, dan kalkulasi komisi harian, mingguan, serta bulanan per kampanye.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {(['harian', 'mingguan', 'bulanan'] as ReportPeriod[]).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPeriod(p)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md capitalize transition-colors whitespace-nowrap shrink-0 ${
                  period === p ? 'bg-white text-[#EE4D2D] shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {p}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={handleExportReport}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:border-[#EE4D2D] hover:text-[#EE4D2D] transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Unduh CSV</span>
          </button>
        </div>
      </div>

      {/* Top KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="text-xs font-medium text-slate-500">Total Klik ({period})</div>
          <div className="mt-1 text-2xl font-bold text-slate-900 font-mono tabular-nums">
            {formatNumberId(periodTotals.clicks)}
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            Konversi: {formatNumberId(periodTotals.conversions)} ({conversionRate})
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="text-xs font-medium text-slate-500">Komisi ({period})</div>
          <div className="mt-1 text-2xl font-bold text-[#EE4D2D] font-mono tabular-nums">
            {formatRupiah(periodTotals.commission)}
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            Dari GMV {formatRupiah(periodTotals.grossSales)}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="text-xs font-medium text-slate-500">Laba Bersih Setelah Biaya Iklan</div>
          <div className={`mt-1 text-2xl font-bold font-mono tabular-nums ${netProfit >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>
            {formatRupiah(netProfit)}
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            Biaya iklan: {formatRupiah(periodTotals.adSpend)}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="text-xs font-medium text-slate-500">Akumulasi Kampanye Berjalan</div>
          <div className="mt-1 text-2xl font-bold text-slate-900 font-mono tabular-nums">
            {formatRupiah(totalCampaignCommission)}
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            Total GMV: {formatRupiah(totalCampaignRevenue)}
          </div>
        </div>
      </div>

      {/* Main Chart + Atribusi Klik (tanpa cookie atribusi sendiri) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-8 rounded-xl border border-slate-200 bg-white p-6 flex flex-col justify-between gap-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Grafik Komisi Bersih vs Biaya Iklan ({period.charAt(0).toUpperCase() + period.slice(1)})
              </h2>
              <p className="text-xs text-slate-500">Arahkan kursor pada batang untuk melihat rincian klik, penjualan, dan komisi.</p>
            </div>

            <div className="flex items-center gap-4 text-xs text-slate-600">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-[#EE4D2D]" />
                Komisi
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-slate-300" />
                Biaya Iklan
              </span>
            </div>
          </div>

          {/* Interactive Bar Chart */}
          <div className="relative pt-4">
            <div className="grid gap-3 items-end h-56 border-b border-slate-200 pb-2" style={{ gridTemplateColumns: `repeat(${activeSeries.length}, minmax(0, 1fr))` }}>
              {activeSeries.map((pt, idx) => {
                const commHeightPct = Math.max(6, Math.round((pt.commission / maxChartValue) * 100));
                const spendHeightPct = Math.max(4, Math.round((pt.adSpend / maxChartValue) * 100));
                const isHovered = hoveredIdx === idx;

                return (
                  <div
                    key={pt.label}
                    onMouseEnter={() => setHoveredIdx(idx)}
                    onMouseLeave={() => setHoveredIdx(null)}
                    className="relative flex flex-col items-center justify-end h-full group cursor-pointer"
                  >
                    {isHovered && (
                      <div className="absolute -top-14 z-20 w-44 rounded-lg border border-slate-200 bg-slate-900 p-2.5 text-[11px] text-white shadow-lg pointer-events-none">
                        <div className="font-semibold text-white">{pt.label}</div>
                        <div className="mt-1 flex justify-between font-mono tabular-nums">
                          <span className="text-slate-300">Komisi:</span>
                          <span className="text-[#FF8C75]">{formatRupiah(pt.commission)}</span>
                        </div>
                        <div className="flex justify-between font-mono tabular-nums">
                          <span className="text-slate-300">Iklan:</span>
                          <span>{formatRupiah(pt.adSpend)}</span>
                        </div>
                        <div className="flex justify-between font-mono tabular-nums">
                          <span className="text-slate-300">Konversi:</span>
                          <span>{formatNumberId(pt.conversions)}</span>
                        </div>
                      </div>
                    )}

                    <div className="flex items-end justify-center gap-1.5 w-full h-full px-1">
                      <div
                        className="w-1/2 max-w-[22px] rounded-t-md bg-[#EE4D2D] transition-opacity group-hover:opacity-90"
                        style={{ height: `${commHeightPct}%` }}
                      />
                      <div
                        className="w-1/2 max-w-[22px] rounded-t-md bg-slate-300 transition-opacity group-hover:bg-slate-400"
                        style={{ height: `${spendHeightPct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="grid gap-3 pt-2" style={{ gridTemplateColumns: `repeat(${activeSeries.length}, minmax(0, 1fr))` }}>
              {activeSeries.map((pt) => (
                <div key={pt.label} className="text-center text-xs font-medium text-slate-600 truncate">
                  {pt.label}
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Pencatatan Klik Anonim (tanpa cookie atribusi sendiri) */}
        <div className="lg:col-span-4 rounded-xl border border-slate-200 bg-white p-6 flex flex-col justify-between gap-5">
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">Pencatatan Klik Anonim</h2>
              <MousePointerClick className="h-5 w-5 text-[#EE4D2D]" />
            </div>
            <p className="text-xs leading-relaxed text-slate-600">
              XaJian tidak menanam cookie atribusi sendiri dan tidak mensimulasikan
              konversi. Setiap klik pada rekomendasi atau tautan hanya dicatat sebagai
              hitungan anonim. Atribusi ditangani oleh Shopee saat pengunjung mengklik
              tautan asli secara sukarela (S&amp;K Pasal 6.4).
            </p>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-slate-500">Klik Tercatat (Sesi Ini)</span>
                <span className="font-semibold text-slate-900 tabular-nums">{clicks.length}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-500">Klik Terakhir</span>
                <span className="font-medium text-slate-900">
                  {clicks[0] ? formatRelativeTimeId(clicks[0].timestamp) : '-'}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-500">Sumber Terakhir</span>
                <span className="font-medium text-slate-900">
                  {clicks[0] ? formatPlatformLabel(clicks[0].platform) : '-'}
                </span>
              </div>
            </div>
          </div>

          <p className="text-xs leading-relaxed text-slate-500">
            Data komisi yang tampil di dasbor ini berasal dari laporan Shopee dan
            kampanye iklan — bukan dari cookie yang ditanam situs ini.
          </p>
        </div>
      </div>

      {/* Campaign Revenue Accuracy Table */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
          <div>
            <h2 className="text-base font-bold text-slate-900">Akurasi Pendapatan per Kampanye</h2>
            <p className="text-xs text-slate-500">Rincian konversi dan komisi bersih berdasarkan platform pengakuisisi.</p>
          </div>
          <TrendingUp className="h-4 w-4 text-[#EE4D2D]" />
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
              <tr>
                <th className="px-6 py-3 font-semibold">Kampanye</th>
                <th className="px-4 py-3 font-semibold">Platform</th>
                <th className="px-4 py-3 font-semibold text-right">Klik</th>
                <th className="px-4 py-3 font-semibold text-right">Order</th>
                <th className="px-4 py-3 font-semibold text-right">CVR</th>
                <th className="px-4 py-3 font-semibold text-right">Biaya Iklan</th>
                <th className="px-6 py-3 font-semibold text-right">Komisi Masuk</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {campaigns.map((camp) => {
                const cvr = camp.clicks > 0 ? ((camp.conversions / camp.clicks) * 100).toFixed(2) : '0.00';
                return (
                  <tr key={camp.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="px-6 py-3.5 font-semibold text-slate-900">{camp.name}</td>
                    <td className="px-4 py-3.5 text-slate-600">{formatPlatformLabel(camp.platform)}</td>
                    <td className="px-4 py-3.5 text-right font-mono tabular-nums text-slate-700">{formatNumberId(camp.clicks)}</td>
                    <td className="px-4 py-3.5 text-right font-mono tabular-nums text-slate-700">{formatNumberId(camp.conversions)}</td>
                    <td className="px-4 py-3.5 text-right font-mono tabular-nums text-slate-700">{cvr}%</td>
                    <td className="px-4 py-3.5 text-right font-mono tabular-nums text-slate-700">{formatRupiah(camp.spend)}</td>
                    <td className="px-6 py-3.5 text-right font-mono tabular-nums font-bold text-emerald-700">
                      {formatRupiah(camp.commission)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Live Click Attribution Log */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200">
          <h2 className="text-base font-bold text-slate-900">Log Klik Terbaru</h2>
          <p className="text-xs text-slate-500">Diperbarui langsung setiap ada pengunjung mengklik link promo.</p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
              <tr>
                <th className="px-6 py-3 font-semibold">Waktu</th>
                <th className="px-4 py-3 font-semibold">Merchant &amp; Kota</th>
                <th className="px-4 py-3 font-semibold">Saluran / SubID</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-6 py-3 font-semibold text-right">Komisi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {clicks.slice(0, 10).map((clk) => (
                <tr key={clk.id} className="hover:bg-slate-50/70">
                  <td className="px-6 py-3 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                    {formatRelativeTimeId(clk.timestamp)}
                  </td>
                  <td className="px-4 py-3">
                    <div className="font-semibold text-slate-900">{clk.merchant}</div>
                    <div className="text-slate-500">{clk.city}</div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="text-slate-800 font-medium">{formatPlatformLabel(clk.platform)}</div>
                    <div className="font-mono text-slate-500">{clk.subId}</div>
                  </td>
                  <td className="px-4 py-3">
                    <span className={`font-semibold ${clk.converted ? 'text-emerald-700' : 'text-slate-600'}`}>
                      {clk.converted ? 'Order Berhasil' : 'Klik tercatat'}
                    </span>
                  </td>
                  <td className="px-6 py-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                    {clk.converted ? `+${formatRupiah(clk.commissionEarned)}` : '-'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Laporan Shopee (API + impor CSV) — hanya di dasbor admin */}
      {adminToken && onSessionExpired && (
        <ShopeeReportView adminToken={adminToken} articles={articles || []} onSessionExpired={onSessionExpired} />
      )}
    </div>
  );
}
