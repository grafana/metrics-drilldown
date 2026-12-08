import { createOpenFeatureLocalStorageProvider, createOpenFeatureOFREPWebProvider } from '@grafana/runtime';
import { MultiProvider, OpenFeature } from '@openfeature/web-sdk';

import { logger } from '../logger/logger';

// Keep our providers isolated from Grafana core and other plugins.
export const OPEN_FEATURE_DOMAIN = 'metrics-drilldown';

export async function initOpenFeatureProvider(): Promise<void> {
  if (OpenFeature.getProvider(OPEN_FEATURE_DOMAIN) !== OpenFeature.getProvider()) {
    return;
  }

  try {
    await OpenFeature.setProviderAndWait(
      OPEN_FEATURE_DOMAIN,
      new MultiProvider([
        { provider: createOpenFeatureLocalStorageProvider() },
        { provider: createOpenFeatureOFREPWebProvider() },
      ])
    );
  } catch (error) {
    logger.warn('OpenFeature provider initialization failed, using default flag values', error);
  }
}

// Preserve the plugin's behavior when the host doesn't supply a flag.
const defaults = {
  scopeFilters: false,
  enableScopesInMetricsExplore: false,
  queryLibrary: false,
  feedbackButton: true,
};

export function getGrafanaFeatureFlag(key: keyof typeof defaults): boolean {
  return OpenFeature.getClient(OPEN_FEATURE_DOMAIN).getBooleanValue(key, defaults[key]);
}
