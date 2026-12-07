import { getBackendSrv } from '@grafana/runtime';
import { lastValueFrom } from 'rxjs';

import { parseCatalogResponse } from './parseCatalogResponse';
import { type CatalogRequest, type CatalogResponse } from './ranking';

export const CATALOG_RANK_URL = '/api/plugins/grafana-asserts-app/resources/jev/v1/catalog-metrics/rank';

export async function fetchCatalogRanking(request: CatalogRequest, signal: AbortSignal): Promise<CatalogResponse> {
  if (signal.aborted) {
    throw new Error('aborted');
  }
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal.addEventListener('abort', abort, { once: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  let rejectAbort: (() => void) | undefined;
  try {
    const cancelled = new Promise<never>((_, reject) => {
      rejectAbort = () => reject(new Error('catalog ranking cancelled or timed out'));
      controller.signal.addEventListener('abort', rejectAbort, { once: true });
      timer = setTimeout(abort, 5000);
    });
    const response = await Promise.race([
      lastValueFrom(
        getBackendSrv().fetch<unknown>({
          url: CATALOG_RANK_URL,
          method: 'POST',
          data: request,
          headers: { 'Content-Type': 'application/json' },
          abortSignal: controller.signal,
          showErrorAlert: false,
          showSuccessAlert: false,
        })
      ),
      cancelled,
    ]);
    const parsed = parseCatalogResponse(response.data, request);
    if (!response.ok || response.status < 200 || response.status >= 300 || !parsed) {
      throw new Error('invalid catalog response');
    }
    return parsed;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
    if (rejectAbort) {
      controller.signal.removeEventListener('abort', rejectAbort);
    }
  }
}
