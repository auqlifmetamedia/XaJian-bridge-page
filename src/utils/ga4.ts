export interface Ga4EventLog {
  id: string;
  eventName: string;
  params: Record<string, string | number | boolean>;
  timestamp: string;
}

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
  }
}

const listeners = new Set<(logs: Ga4EventLog[]) => void>();
let eventLogs: Ga4EventLog[] = [];

export function initGa4(measurementId: string) {
  if (!measurementId || typeof window === 'undefined') return;
  const existingScript = document.getElementById('xajian-ga4-script') as HTMLScriptElement | null;
  if (!existingScript) {
    const script = document.createElement('script');
    script.id = 'xajian-ga4-script';
    script.async = true;
    script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(measurementId)}`;
    document.head.appendChild(script);
  }
  window.dataLayer = window.dataLayer || [];
  window.gtag =
    window.gtag ||
    function gtag(...args: unknown[]) {
      window.dataLayer?.push(args);
    };
  window.gtag('js', new Date());
  window.gtag('config', measurementId, {
    send_page_view: true,
    country: 'ID',
    currency: 'IDR',
  });
}

export function trackGa4Event(eventName: string, params: Record<string, string | number | boolean> = {}) {
  if (typeof window !== 'undefined' && typeof window.gtag === 'function') {
    window.gtag('event', eventName, params);
  }
  const entry: Ga4EventLog = {
    id: `ga-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    eventName,
    params,
    timestamp: new Date().toISOString(),
  };
  eventLogs = [entry, ...eventLogs].slice(0, 25);
  listeners.forEach((cb) => cb(eventLogs));
}

export function subscribeGa4Logs(cb: (logs: Ga4EventLog[]) => void): () => void {
  listeners.add(cb);
  cb(eventLogs);
  return () => {
    listeners.delete(cb);
  };
}
