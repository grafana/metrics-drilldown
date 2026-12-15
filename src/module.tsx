import { AppPlugin } from '@grafana/data';
import { lazy } from 'react';

import { entityMetricsConfig } from 'exposedComponents/EntityMetrics/config';
import { labelBreakdownConfig } from 'exposedComponents/LabelBreakdown/config';
import { miniBreakdownConfig } from 'exposedComponents/MiniBreakdown/config';
import { sourceMetricsConfig } from 'exposedComponents/SourceMetrics/config';
import { datasourceConfigLinkConfigs } from 'extensions/datasourceConfigLinks';
import { linkConfigs } from 'extensions/links';

import pluginJson from './plugin.json';
import { initializeDrilldown } from './shared/initializeDrilldown';

const App = lazy(async () => {
  await initializeDrilldown();
  const { initPluginTranslations } = await import('@grafana/i18n');
  await initPluginTranslations(pluginJson.id);

  // Initialize WASM-based outlier detection
  const { wasmSupported } = await import('./shared/services/sorting');
  const { default: initOutlier } = await import('@bsull/augurs/outlier');
  const { logger } = await import('shared/logger/logger');

  if (wasmSupported()) {
    try {
      await initOutlier();
    } catch (e) {
      logger.error(e as Error, { message: 'Error while initializing outlier detection' });
    }
  } else {
    logger.warn('WASM not supported, outlier detection will not work');
  }

  return import('./App/App');
});

export const plugin = new AppPlugin<{}>().setRootPage(App);

// Register all extension types
for (const linkConfig of [...linkConfigs, ...datasourceConfigLinkConfigs]) {
  plugin.addLink(linkConfig);
}

plugin.exposeComponent(entityMetricsConfig);
plugin.exposeComponent(labelBreakdownConfig);
plugin.exposeComponent(miniBreakdownConfig);
plugin.exposeComponent(sourceMetricsConfig);
