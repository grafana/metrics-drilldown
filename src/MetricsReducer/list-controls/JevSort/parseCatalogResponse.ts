import { validateCatalogScore, type CatalogRequest, type CatalogResponse } from './ranking';

export const CATALOG_PROFILE_PROMPT_VERSION = 'catalog-rubric-profile-v2';
const STATUSES = new Set(['ok', 'partial', 'low_confidence', 'upstream_error', 'timeout', 'disabled', 'invalid']);

export function parseCatalogResponse(value: unknown, request: CatalogRequest): CatalogResponse | undefined {
  if (!value || typeof value !== 'object') {
    return;
  }
  const raw = value as Record<string, unknown>;
  if (
    typeof raw.status !== 'string' ||
    !STATUSES.has(raw.status) ||
    !raw.scores ||
    typeof raw.scores !== 'object' ||
    Array.isArray(raw.scores)
  ) {
    return;
  }
  if (!compatibleProfilePrompt(raw, request)) {
    return;
  }
  const entries = raw.scores as Record<string, unknown>;
  const scores = Object.fromEntries(
    request.candidates.flatMap(({ id }) => {
      const score = validateCatalogScore(entries[id]);
      return score ? [[id, score]] : [];
    })
  );
  return {
    status: raw.status as CatalogResponse['status'],
    scores,
    ...(typeof raw.model === 'string' ? { model: raw.model } : {}),
    ...(typeof raw.promptVersion === 'string' ? { promptVersion: raw.promptVersion } : {}),
    ...(typeof raw.cached === 'boolean' ? { cached: raw.cached } : {}),
    ...(typeof raw.latencyMs === 'number' && Number.isFinite(raw.latencyMs) ? { latencyMs: raw.latencyMs } : {}),
    ...(typeof raw.fallbackReason === 'string' ? { fallbackReason: raw.fallbackReason } : {}),
    ...(raw.usage && typeof raw.usage === 'object' ? { usage: parseUsage(raw.usage) } : {}),
  };
}
function compatibleProfilePrompt(raw: Record<string, unknown>, request: CatalogRequest): boolean {
  return (
    request.schemaVersion !== 2 ||
    !['ok', 'partial'].includes(String(raw.status)) ||
    raw.promptVersion === CATALOG_PROFILE_PROMPT_VERSION
  );
}
function parseUsage(value: object) {
  const usage = value as Record<string, unknown>;
  const inputTokens = usage.input_tokens ?? usage.inputTokens;
  return {
    ...(typeof inputTokens === 'number' && Number.isFinite(inputTokens) && inputTokens >= 0 ? { inputTokens } : {}),
    ...(typeof usage.cost === 'number' && Number.isFinite(usage.cost) && usage.cost >= 0 ? { cost: usage.cost } : {}),
  };
}
