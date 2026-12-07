export class NonJsonApiError extends Error {
  status: number;

  constructor(message: string, status = 200) {
    super(message);
    this.name = 'NonJsonApiError';
    this.status = status;
  }
}

export async function safeFetchJson<T = unknown>(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<{ ok: boolean; status: number; data: T }> {
  const res = await fetch(input, init);
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const rawText = await res.text();
  const trimmed = rawText.trim();

  if (
    !contentType.includes('application/json') &&
    (trimmed.startsWith('<!doctype') || trimmed.startsWith('<html') || trimmed.startsWith('<'))
  ) {
    throw new NonJsonApiError(
      'Endpoint API belum aktif pada hosting statis ini. Deploy Worker API atau jalankan server Node.js.',
      res.status
    );
  }

  let parsed: T;
  try {
    parsed = (trimmed ? JSON.parse(trimmed) : {}) as T;
  } catch {
    throw new NonJsonApiError('Respons server bukan JSON yang valid.', res.status);
  }

  return { ok: res.ok, status: res.status, data: parsed };
}
