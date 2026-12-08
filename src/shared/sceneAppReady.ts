import { initPluginTranslations } from '@grafana/i18n';
import { loadResources } from '@grafana/scenes';

import { initOpenFeatureProvider } from './featureFlags/grafanaFeatureFlags';

// Standalone and embedded entry points must see the same flag values when constructing a trail.
export const sceneAppReady = Promise.all([
  initPluginTranslations('grafana-scenes', [loadResources]),
  initOpenFeatureProvider(),
]);
