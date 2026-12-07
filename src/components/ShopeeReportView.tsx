import { useCallback, useEffect, useRef, useState } from 'react';
import { Download, KeyRound, Link2, RefreshCw, Trash2, Upload } from 'lucide-react';
import type { PublishedArticle } from '../types';
import { safeFetchJson } from '../utils/api';
import { downloadCsv, formatNumberId, formatRupiah } from '../utils/format';
import {
  SHOPEE_AFFILIATE_ENDPOINT_ID,
  defaultReportRange,
  type ShopeeDailySubIdRow,
} from '../utils/shopeeReport';

interface ShopeeReportViewProps {
  adminToken: string;
  articles: PublishedArticle[];
  onSessionExpired: () => void;
}

interface ShopeeStatus {
  configured: boolean;
  appIdMasked: string | null;
  endpoint: string;
  lastTest: { ok: boolean; message: string; at: string } | null;
  csvImportCount: number;
  csvRowCount: number;
}

interface ShopeeReportData {
  range: { start: string; end: string };
  validated: boolean;
  api: { configured: boolean; error: string | null; fetchedAt: string | null; conversions: number };
  daily: ShopeeDailySubIdRow[];
  totals: {
    apiOrders: number;
    apiCommission: number;
    csvOrders: number;
    csvCommission: number;
    websiteClicks: number;
    conversions: number;
  };
}

interface CsvImportSummary {
  id: string;
  fileName: string;
  importedAt: string;
  rowsAccepted: number;
  failedRows: number;
  warnings: string[];
  rows?: Array<{ date: string; subId: string; clicks: number; orders: number; commission: number; status: string }>;
}

const SOURCE_LABEL: Record<string, string> = {
  api: 'API',
  csv: 'CSV/manual',
  website: 'Website',
};

export function ShopeeReportView({ adminToken, articles, onSessionExpired }: ShopeeReportViewProps) {
  const [status, setStatus] = useState<ShopeeStatus | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);

  // --- Kredensial ---
  const [credAppId, setCredAppId] = useState('');
  const [credSecret, setCredSecret] = useState('');
  const [credEndpoint, setCredEndpoint] = useState(SHOPEE_AFFILIATE_ENDPOINT_ID);
  const [credBusy, setCredBusy] = useState(false);
  const [credMsg, setCredMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  // --- Laporan ---
  const initialRange = defaultReportRange(30);
  const [startDate, setStartDate] = useState(initialRange.start);
  const [endDate, setEndDate] = useState(initialRange.end);
  const [report, setReport] = useState<ShopeeReportData | null>(null);
  const [reportLoading, setReportLoading] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);

  // --- Impor CSV ---
  const [csvText, setCsvText] = useState('');
  const [csvFileName, setCsvFileName] = useState('');
  const [csvBusy, setCsvBusy] = useState(false);
  const [csvMsg, setCsvMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [imports, setImports] = useState<CsvImportSummary[]>([]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const authHeaders = useCallback(
    () => ({
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    }),
    [adminToken]
  );

  const handleUnauthorized = useCallback(
    (statusCode: number) => {
      if (statusCode === 401) {
        onSessionExpired();
        return true;
      }
      return false;
    },
    [onSessionExpired]
  );

  const fetchStatus = useCallback(async () => {
    try {
      const { ok, status: code, data } = await safeFetchJson<ShopeeStatus & { error?: string }>(
        '/api/admin/shopee/status',
        { headers: { Authorization: `Bearer ${adminToken}` } }
      );
      if (handleUnauthorized(code)) return;
      if (!ok) throw new Error(data.error || 'Gagal memuat status.');
      setStatus(data);
      setStatusError(null);
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Gagal memuat status.');
    }
  }, [adminToken, handleUnauthorized]);

  const fetchImports = useCallback(async () => {
    try {
      const { ok, status: code, data } = await safeFetchJson<{
        imports?: CsvImportSummary[];
        error?: string;
      }>('/api/admin/shopee/imports', { headers: { Authorization: `Bearer ${adminToken}` } });
      if (handleUnauthorized(code)) return;
      if (ok && data.imports) setImports(data.imports);
    } catch {
      // Impor gagal dimuat — bukan error fatal untuk halaman ini.
    }
  }, [adminToken, handleUnauthorized]);

  useEffect(() => {
    fetchStatus();
    fetchImports();
  }, [fetchStatus, fetchImports]);

  const handleSaveCredentials = async (e: React.FormEvent) => {
    e.preventDefault();
    setCredBusy(true);
    setCredMsg(null);
    try {
      const { ok, status: code, data } = await safeFetchJson<ShopeeStatus & { error?: string; cleared?: boolean }>(
        '/api/admin/shopee/credentials',
        {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({ appId: credAppId, secret: credSecret, endpoint: credEndpoint }),
        }
      );
      if (handleUnauthorized(code)) return;
      if (!ok) throw new Error(data.error || 'Gagal menyimpan kredensial.');
      setStatus(data);
      setCredSecret('');
      setCredMsg({
        kind: 'ok',
        text: 'Kredensial tersimpan di memori server. Tekan "Uji Koneksi" untuk memastikan akses API aktif.',
      });
    } catch (err) {
      setCredMsg({ kind: 'error', text: err instanceof Error ? err.message : 'Gagal menyimpan kredensial.' });
    } finally {
      setCredBusy(false);
    }
  };

  const handleTestConnection = async () => {
    setCredBusy(true);
    setCredMsg(null);
    try {
      const { ok, status: code, data } = await safeFetchJson<ShopeeStatus & { error?: string }>(
        '/api/admin/shopee/test',
        { method: 'POST', headers: authHeaders() }
      );
      if (handleUnauthorized(code)) return;
      if (!ok) throw new Error(data.error || 'Uji koneksi gagal.');
      setStatus(data);
      setCredMsg({ kind: 'ok', text: data.lastTest?.message || 'Koneksi berhasil.' });
    } catch (err) {
      setCredMsg({ kind: 'error', text: err instanceof Error ? err.message : 'Uji koneksi gagal.' });
      fetchStatus();
    } finally {
      setCredBusy(false);
    }
  };

  const handleClearCredentials = async () => {
    if (!window.confirm('Hapus kredensial API Shopee dari server? Laporan API tidak bisa ditarik sampai kredensial dimasukkan lagi.')) {
      return;
    }
    setCredBusy(true);
    setCredMsg(null);
    try {
      const { ok, status: code, data } = await safeFetchJson<ShopeeStatus & { error?: string }>(
        '/api/admin/shopee/credentials',
        {
          method: 'POST',
          headers: authHeaders(),
          body: JSON.stringify({ appId: '', secret: '' }),
        }
      );
      if (handleUnauthorized(code)) return;
      if (!ok) throw new Error(data.error || 'Gagal menghapus kredensial.');
      setStatus(data);
      setCredAppId('');
      setCredSecret('');
      setReport(null);
      setCredMsg({ kind: 'ok', text: 'Kredensial dihapus dari server.' });
    } catch (err) {
      setCredMsg({ kind: 'error', text: err instanceof Error ? err.message : 'Gagal menghapus kredensial.' });
    } finally {
      setCredBusy(false);
    }
  };

  const handleLoadReport = async () => {
    setReportLoading(true);
    setReportError(null);
    try {
      const params = new URLSearchParams({ start: startDate, end: endDate });
      const { ok, status: code, data } = await safeFetchJson<ShopeeReportData & { error?: string }>(
        `/api/admin/shopee/report?${params.toString()}`,
        { headers: { Authorization: `Bearer ${adminToken}` } }
      );
      if (handleUnauthorized(code)) return;
      if (!ok) throw new Error(data.error || 'Gagal memuat laporan.');
      setReport(data);
    } catch (err) {
      setReportError(err instanceof Error ? err.message : 'Gagal memuat laporan.');
    } finally {
      setReportLoading(false);
    }
  };

  const handleFileSelect = (file: File | null) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setCsvText(typeof reader.result === 'string' ? reader.result : '');
      setCsvFileName(file.name);
      setCsvMsg(null);
    };
    reader.onerror = () => setCsvMsg({ kind: 'error', text: 'File tidak bisa dibaca.' });
    reader.readAsText(file);
  };

  const handleImportCsv = async (e: React.FormEvent) => {
    e.preventDefault();
    setCsvBusy(true);
    setCsvMsg(null);
    try {
      const { ok, status: code, data } = await safeFetchJson<{
        import?: { rowsAccepted: number; failedRows: number; warnings: string[] };
        imports?: CsvImportSummary[];
        error?: string;
        warnings?: string[];
      }>('/api/admin/shopee/import-csv', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ fileName: csvFileName || 'impor-manual.csv', csvText }),
      });
      if (handleUnauthorized(code)) return;
      if (!ok) {
        throw new Error(
          data.error || 'Gagal mengimpor CSV.'
        );
      }
      if (data.imports) setImports(data.imports);
      setCsvMsg({
        kind: 'ok',
        text: `Berhasil mengimpor ${data.import?.rowsAccepted ?? 0} baris${
          (data.import?.failedRows ?? 0) > 0 ? `, ${data.import?.failedRows} baris gagal` : ''
        }.`,
      });
      setCsvText('');
      setCsvFileName('');
      if (fileInputRef.current) fileInputRef.current.value = '';
      fetchStatus();
    } catch (err) {
      setCsvMsg({ kind: 'error', text: err instanceof Error ? err.message : 'Gagal mengimpor CSV.' });
    } finally {
      setCsvBusy(false);
    }
  };

  const handleDeleteImport = async (id: string) => {
    if (!window.confirm('Hapus data impor ini? Baris-barisnya tidak lagi tampil di laporan.')) return;
    try {
      const { ok, status: code, data } = await safeFetchJson<{
        imports?: CsvImportSummary[];
        error?: string;
      }>(`/api/admin/shopee/imports/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      if (handleUnauthorized(code)) return;
      if (!ok) throw new Error(data.error || 'Gagal menghapus impor.');
      if (data.imports) setImports(data.imports);
      fetchStatus();
    } catch (err) {
      setCsvMsg({ kind: 'error', text: err instanceof Error ? err.message : 'Gagal menghapus impor.' });
    }
  };

  const handleExportReportCsv = () => {
    if (!report) return;
    const headers = ['Tanggal', 'Sub-ID', 'Sumber', 'Klik Website', 'Order', 'Komisi (Rp)', 'Status'];
    const rows = report.daily.map((row) => [
      row.date,
      row.subId || '(tanpa Sub-ID)',
      SOURCE_LABEL[row.source] || row.source,
      row.websiteClicks,
      row.orders,
      row.commission,
      row.statusLabel,
    ]);
    downloadCsv(`laporan-shopee-${report.range.start}_${report.range.end}.csv`, headers, rows);
  };

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
          <div>
            <h2 className="text-base font-bold text-slate-900">Laporan Shopee</h2>
            <p className="text-xs text-slate-500">
              Klik, order, dan komisi dari API Shopee — hanya terlihat di dasbor admin, tidak tampil di situs publik.
            </p>
          </div>
          <KeyRound className="h-4 w-4 text-[#EE4D2D]" />
        </div>

        <div className="px-6 py-4 space-y-3 text-xs leading-relaxed">
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-amber-900 space-y-1.5">
            <p className="font-bold">Yang perlu diketahui sebelum memakai laporan ini:</p>
            <ul className="list-disc pl-4 space-y-1 text-amber-800">
              <li>
                Akses API tidak otomatis aktif — di dashboard Shopee (menu &quot;My API&quot;) bisa tertulis bahwa
                akun belum punya akses dan harus mengajukan permintaan akses dulu. Bila &quot;Uji Koneksi&quot; gagal,
                ajukan akses di sana.
              </li>
              <li>
                Komisi dari API masih <strong>belum tervalidasi</strong> — Shopee memvalidasi order selama 2–3
                bulan (pajak, order batal, dan penipuan dipotong), jadi angka di sini bisa berubah.
              </li>
              <li>
                Pesanan makanan tidak punya API — hasilnya hanya bisa masuk lewat impor CSV manual dari dashboard
                Shopee di bawah ini.
              </li>
              <li>
                Kredensial, impor CSV, dan hitungan klik hanya tersimpan di memori server dan hilang saat Worker
                restart/redeploy — simpan lagi kredensialnya setelah deploy ulang.
              </li>
              <li>
                Kolom &quot;Klik website&quot; berasal dari penghitung klik anonim XaJian sendiri, bukan dari API
                Shopee (API laporan tidak mengembalikan jumlah klik).
              </li>
            </ul>
          </div>

          {statusError && (
            <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-red-800">{statusError}</div>
          )}
          {status && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div>
                <div className="text-slate-500">Status API</div>
                <div className={`font-bold ${status.configured ? 'text-emerald-700' : 'text-slate-700'}`}>
                  {status.configured ? 'Terhubung' : 'Belum dikonfigurasi'}
                </div>
              </div>
              <div>
                <div className="text-slate-500">App ID</div>
                <div className="font-mono font-semibold text-slate-900">{status.appIdMasked || '—'}</div>
              </div>
              <div>
                <div className="text-slate-500">Uji koneksi terakhir</div>
                <div className={`font-semibold ${status.lastTest ? (status.lastTest.ok ? 'text-emerald-700' : 'text-red-600') : 'text-slate-700'}`}>
                  {status.lastTest ? (status.lastTest.ok ? 'Berhasil' : 'Gagal') : 'Belum pernah'}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Impor CSV</div>
                <div className="font-semibold text-slate-900 tabular-nums">
                  {status.csvImportCount} file · {formatNumberId(status.csvRowCount)} baris
                </div>
              </div>
              {status.lastTest && (
                <div className="col-span-2 sm:col-span-4 text-slate-600">{status.lastTest.message}</div>
              )}
            </div>
          )}

          {/* Form kredensial */}
          <form onSubmit={handleSaveCredentials} className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-end rounded-xl border border-slate-200 p-4">
            <label className="block space-y-1 lg:col-span-3">
              <span className="font-semibold text-slate-700">App ID *</span>
              <input
                type="text"
                value={credAppId}
                onChange={(e) => setCredAppId(e.target.value)}
                placeholder="App ID dari dashboard Shopee"
                autoComplete="off"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-slate-900 focus:border-[#EE4D2D] focus:bg-white focus:outline-none"
              />
            </label>
            <label className="block space-y-1 lg:col-span-3">
              <span className="font-semibold text-slate-700">Secret *</span>
              <input
                type="password"
                value={credSecret}
                onChange={(e) => setCredSecret(e.target.value)}
                placeholder="Secret dari dashboard Shopee"
                autoComplete="new-password"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-slate-900 focus:border-[#EE4D2D] focus:bg-white focus:outline-none"
              />
            </label>
            <label className="block space-y-1 lg:col-span-4">
              <span className="font-semibold text-slate-700">Endpoint API</span>
              <input
                type="url"
                value={credEndpoint}
                onChange={(e) => setCredEndpoint(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-slate-900 focus:border-[#EE4D2D] focus:bg-white focus:outline-none"
              />
            </label>
            <div className="flex flex-wrap gap-2 lg:col-span-2">
              <button
                type="submit"
                disabled={credBusy}
                className="rounded-lg bg-[#EE4D2D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#D73E1F] disabled:opacity-60"
              >
                Simpan
              </button>
              <button
                type="button"
                onClick={handleTestConnection}
                disabled={credBusy || !status?.configured}
                title={!status?.configured ? 'Simpan kredensial dulu.' : undefined}
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:border-[#EE4D2D] hover:text-[#EE4D2D] disabled:opacity-50"
              >
                Uji Koneksi
              </button>
              {status?.configured && (
                <button
                  type="button"
                  onClick={handleClearCredentials}
                  disabled={credBusy}
                  className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-red-600 hover:border-red-300 hover:bg-red-50 disabled:opacity-60"
                >
                  Hapus
                </button>
              )}
            </div>
          </form>
          {credMsg && (
            <div
              className={`rounded-lg border p-3 ${
                credMsg.kind === 'ok'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-red-200 bg-red-50 text-red-800'
              }`}
            >
              {credMsg.text}
            </div>
          )}
          <p className="text-slate-500">
            App ID dan Secret didapat dari dashboard Shopee (menu &quot;My API&quot;) setelah website disetujui dan
            akses API diberikan. Secret hanya dipakai server untuk menandatangani permintaan dan tidak pernah
            ditampilkan kembali.
          </p>
        </div>
      </section>

      {/* Laporan per Sub-ID */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200">
          <h2 className="text-base font-bold text-slate-900">Laporan per Sub-ID</h2>
          <p className="text-xs text-slate-500">
            Rentang maksimal 89 hari. Order dan komisi API berstatus &quot;Belum tervalidasi&quot; sampai Shopee
            memvalidasinya.
          </p>
        </div>

        <div className="px-6 py-4 space-y-4">
          <div className="flex flex-wrap items-end gap-3 text-xs">
            <label className="block space-y-1">
              <span className="font-semibold text-slate-700">Dari tanggal</span>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-slate-900 focus:border-[#EE4D2D] focus:bg-white focus:outline-none"
              />
            </label>
            <label className="block space-y-1">
              <span className="font-semibold text-slate-700">Sampai tanggal</span>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-slate-900 focus:border-[#EE4D2D] focus:bg-white focus:outline-none"
              />
            </label>
            <button
              type="button"
              onClick={handleLoadReport}
              disabled={reportLoading}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#EE4D2D] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#D73E1F] disabled:opacity-60"
            >
              {reportLoading ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
              <span>{reportLoading ? 'Memuat...' : 'Muat Laporan'}</span>
            </button>
            {report && (
              <button
                type="button"
                onClick={handleExportReportCsv}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-semibold text-slate-700 hover:border-[#EE4D2D] hover:text-[#EE4D2D]"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Unduh CSV</span>
              </button>
            )}
          </div>

          {reportError && (
            <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800">{reportError}</div>
          )}

          {report && (
            <>
              {report.api.error && (
                <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800">
                  Laporan API gagal dimuat: {report.api.error} Data CSV di bawah tetap tampil.
                </div>
              )}
              {!report.api.configured && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
                  Kredensial API belum disimpan — tabel di bawah hanya menampilkan data impor CSV dan klik website.
                  Simpan kredensial di atas untuk menarik order dan komisi dari API.
                </div>
              )}

              <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                  <div className="text-xs text-slate-500">Order (API)</div>
                  <div className="mt-1 text-xl font-bold text-slate-900 tabular-nums">{formatNumberId(report.totals.apiOrders)}</div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                  <div className="text-xs text-slate-500">Komisi (API, belum tervalidasi)</div>
                  <div className="mt-1 text-xl font-bold text-[#EE4D2D] tabular-nums">{formatRupiah(report.totals.apiCommission)}</div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                  <div className="text-xs text-slate-500">Order (CSV/manual)</div>
                  <div className="mt-1 text-xl font-bold text-slate-900 tabular-nums">{formatNumberId(report.totals.csvOrders)}</div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                  <div className="text-xs text-slate-500">Komisi (CSV/manual)</div>
                  <div className="mt-1 text-xl font-bold text-slate-900 tabular-nums">{formatRupiah(report.totals.csvCommission)}</div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                  <div className="text-xs text-slate-500">Klik website</div>
                  <div className="mt-1 text-xl font-bold text-slate-900 tabular-nums">{formatNumberId(report.totals.websiteClicks)}</div>
                </div>
              </div>

              {report.daily.length === 0 ? (
                <p className="text-xs text-slate-500">
                  Tidak ada data pada rentang ini. Coba rentang lain, atau impor CSV dari dashboard Shopee.
                </p>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-slate-200">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                      <tr>
                        <th className="px-4 py-3 font-semibold">Tanggal</th>
                        <th className="px-4 py-3 font-semibold">Sub-ID</th>
                        <th className="px-4 py-3 font-semibold">Sumber</th>
                        <th className="px-4 py-3 font-semibold text-right">Klik Website</th>
                        <th className="px-4 py-3 font-semibold text-right">Order</th>
                        <th className="px-4 py-3 font-semibold text-right">Komisi (Rp)</th>
                        <th className="px-4 py-3 font-semibold">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {report.daily.map((row) => (
                        <tr key={`${row.source}-${row.date}-${row.subId}`} className="hover:bg-slate-50/70">
                          <td className="px-4 py-3 font-mono tabular-nums text-slate-600 whitespace-nowrap">{row.date}</td>
                          <td className="px-4 py-3 font-mono text-slate-900">{row.subId || '(tanpa Sub-ID)'}</td>
                          <td className="px-4 py-3">
                            <span
                              className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                                row.source === 'api'
                                  ? 'bg-[#FFF4F1] text-[#EE4D2D]'
                                  : row.source === 'csv'
                                    ? 'bg-slate-100 text-slate-700'
                                    : 'bg-amber-50 text-amber-700'
                              }`}
                            >
                              {SOURCE_LABEL[row.source] || row.source}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700">{formatNumberId(row.websiteClicks)}</td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700">{formatNumberId(row.orders)}</td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                            {row.commission > 0 ? formatRupiah(row.commission) : '—'}
                          </td>
                          <td className="px-4 py-3 text-slate-600">{row.statusLabel}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <p className="text-xs text-slate-500">
                Periode {report.range.start} s.d. {report.range.end} · {report.totals.conversions} konversi dari API
                {report.api.fetchedAt ? ` · ditarik ${new Date(report.api.fetchedAt).toLocaleString('id-ID')}` : ''}.
                Sub-ID dicocokkan dengan label Sub-ID pada artikel — pastikan sama dengan yang dipakai saat membuat
                tautan di aplikasi Shopee.
              </p>
            </>
          )}
        </div>
      </section>

      {/* Impor CSV manual */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200">
          <h2 className="text-base font-bold text-slate-900">Impor CSV Manual (untuk pesanan makanan &amp; laporan manual)</h2>
          <p className="text-xs text-slate-500">
            Unduh Click Report / Conversion Report dari dashboard Shopee sebagai CSV, lalu unggah atau tempel isinya di
            sini. Kolom tanggal, Sub-ID, klik, order, dan komisi dikenali otomatis; kolom lain diabaikan.
          </p>
        </div>

        <form onSubmit={handleImportCsv} className="px-6 py-4 space-y-3 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,text/csv,text/plain"
              className="hidden"
              onChange={(e) => handleFileSelect(e.target.files?.[0] || null)}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:border-[#EE4D2D] hover:text-[#EE4D2D]"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>{csvFileName ? `File: ${csvFileName}` : 'Pilih file CSV'}</span>
            </button>
            <span className="text-slate-500">atau tempel isi CSV di bawah ini.</span>
          </div>

          <textarea
            rows={6}
            value={csvText}
            onChange={(e) => setCsvText(e.target.value)}
            placeholder={'Contoh header: Tanggal,Sub-ID,Klik,Order,Komisi\n2026-12-07,fb_1212_video1,120,3,45000'}
            className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 font-mono text-slate-900 focus:border-[#EE4D2D] focus:bg-white focus:outline-none"
          />

          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              disabled={csvBusy || !csvText.trim()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#EE4D2D] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#D73E1F] disabled:opacity-50"
            >
              <Link2 className="h-3.5 w-3.5" />
              <span>{csvBusy ? 'Mengimpor...' : 'Impor CSV'}</span>
            </button>
          </div>

          {csvMsg && (
            <div
              className={`rounded-lg border p-3 ${
                csvMsg.kind === 'ok'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-red-200 bg-red-50 text-red-800'
              }`}
            >
              {csvMsg.text}
            </div>
          )}

          {imports.length > 0 && (
            <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 overflow-hidden">
              {imports.map((imp) => (
                <div key={imp.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-4 py-3">
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-900 truncate">{imp.fileName}</p>
                    <p className="text-slate-500 tabular-nums">
                      {new Date(imp.importedAt).toLocaleString('id-ID')} · {formatNumberId(imp.rowsAccepted)} baris
                      diterima
                      {imp.failedRows > 0 ? ` · ${formatNumberId(imp.failedRows)} baris gagal` : ''}
                    </p>
                    {imp.warnings.length > 0 && (
                      <p className="text-amber-700">{imp.warnings.join(' ')}</p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDeleteImport(imp.id)}
                    className="inline-flex items-center gap-1 self-start rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-red-600 hover:border-red-300 hover:bg-red-50 shrink-0"
                  >
                    <Trash2 className="h-3 w-3" />
                    <span>Hapus</span>
                  </button>
                </div>
              ))}
            </div>
          )}
        </form>
      </section>

      {/* Sub-ID artikel untuk pencocokan */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200">
          <h2 className="text-base font-bold text-slate-900">Sub-ID pada Artikel</h2>
          <p className="text-xs text-slate-500">
            Label Sub-ID yang disimpan di tiap artikel — dipakai untuk mencocokkan baris laporan di atas dengan
            artikelnya. Isi di form publish artikel (Studio).
          </p>
        </div>
        <div className="px-6 py-4">
          {articles.length === 0 ? (
            <p className="text-xs text-slate-500">Belum ada artikel.</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {articles.map((article) => (
                <div key={article.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 py-2.5 text-xs">
                  <span className="font-semibold text-slate-900 truncate">{article.title}</span>
                  <span className="font-mono text-slate-600 shrink-0">
                    {article.subId ? `Sub-ID: ${article.subId}` : 'Sub-ID: —'}
                    {' · '}
                    {formatNumberId(article.clicks)} klik
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
