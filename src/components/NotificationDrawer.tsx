import { Bell, CheckCheck, Ticket, TrendingUp, X } from 'lucide-react';
import type { RealtimeNotification } from '../types';
import { formatPlatformLabel, formatRelativeTimeId, formatRupiah } from '../utils/format';

interface NotificationDrawerProps {
  open: boolean;
  onClose: () => void;
  notifications: RealtimeNotification[];
  onMarkAllRead: () => void;
  onSimulate: (type: 'new_voucher' | 'transaction_success') => void;
  pushPermission: NotificationPermission | 'unsupported';
  onRequestPush: () => void;
  isAdminMode?: boolean;
}

export function NotificationDrawer({
  open,
  onClose,
  notifications,
  onMarkAllRead,
  onSimulate,
  pushPermission,
  onRequestPush,
  isAdminMode = false,
}: NotificationDrawerProps) {
  if (!open) return null;

  const visibleNotifications = isAdminMode
    ? notifications
    : notifications.filter((n) => n.type === 'new_voucher');

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/30 backdrop-blur-[1px]" role="dialog" aria-modal="true" aria-label="Notifikasi Promo">
      <div className="relative flex h-full w-full max-w-md flex-col bg-white shadow-xl border-l border-slate-200">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              {isAdminMode ? 'Notifikasi Real-Time' : 'Info Voucher Terbaru'}
            </h2>
            <p className="text-xs text-slate-500">
              {isAdminMode
                ? 'Voucher ShopeeFood terbaru & transaksi sukses lintas platform'
                : 'Dapatkan update kode diskon & gratis ongkir ShopeeFood terbaru'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-10 w-10 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 transition-colors"
            aria-label="Tutup panel notifikasi"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50 px-6 py-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onSimulate('new_voucher')}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-[#EE4D2D] hover:text-[#EE4D2D] transition-colors whitespace-nowrap shrink-0"
            >
              Cek Voucher Terbaru
            </button>
            {isAdminMode && (
              <button
                type="button"
                onClick={() => onSimulate('transaction_success')}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-[#EE4D2D] hover:text-[#EE4D2D] transition-colors whitespace-nowrap shrink-0"
              >
                Simulasi Transaksi
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={onMarkAllRead}
            className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap shrink-0"
          >
            <CheckCheck className="h-3.5 w-3.5" />
            Tandai dibaca
          </button>
        </div>

        {pushPermission !== 'granted' && pushPermission !== 'unsupported' && (
          <div className="flex items-center justify-between gap-3 border-b border-slate-200 bg-[#FFF4F1] px-6 py-3">
            <div className="text-xs text-slate-700">
              Aktifkan notifikasi browser agar info voucher diskon terbaru langsung muncul.
            </div>
            <button
              type="button"
              onClick={onRequestPush}
              className="rounded-lg bg-[#EE4D2D] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#D73E1F] transition-colors whitespace-nowrap shrink-0"
            >
              Aktifkan Push
            </button>
          </div>
        )}

        <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
          {visibleNotifications.length === 0 ? (
            <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
              <Bell className="h-8 w-8 text-slate-300 mb-3" />
              <p className="text-sm font-medium text-slate-700">Belum ada voucher baru</p>
              <p className="mt-1 text-xs text-slate-500">Klik tombol di atas untuk memeriksa update voucher diskon terbaru.</p>
            </div>
          ) : (
            visibleNotifications.map((item) => (
              <div key={item.id} className={`px-6 py-4 transition-colors ${item.read ? 'bg-white' : 'bg-[#FFF4F1]/60'}`}>
                <div className="flex items-start gap-3">
                  <div className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${item.type === 'new_voucher' ? 'bg-[#FFF4F1] text-[#EE4D2D]' : 'bg-emerald-50 text-emerald-700'}`}>
                    {item.type === 'new_voucher' ? <Ticket className="h-4 w-4" /> : <TrendingUp className="h-4 w-4" />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm font-semibold text-slate-900 truncate">{item.title}</p>
                      <span className="text-xs text-slate-400 whitespace-nowrap shrink-0">{formatRelativeTimeId(item.timestamp)}</span>
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-slate-600">{item.message}</p>
                    <div className="mt-2 flex items-center gap-2 text-xs text-slate-500 font-mono tabular-nums">
                      {item.voucherCode && (
                        <>
                          <span className="font-semibold text-[#EE4D2D]">Kode: {item.voucherCode}</span>
                          <span aria-hidden="true">·</span>
                        </>
                      )}
                      {isAdminMode && item.platform && (
                        <>
                          <span>{formatPlatformLabel(item.platform)}</span>
                          <span aria-hidden="true">·</span>
                        </>
                      )}
                      {isAdminMode && typeof item.amount === 'number' && (
                        <span className="font-semibold text-emerald-700">Komisi +{formatRupiah(item.amount)}</span>
                      )}
                      {!item.read && <span className="text-[#EE4D2D] font-sans font-semibold">Baru</span>}
                    </div>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
