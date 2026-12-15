// The app and exposed components can be loaded independently (or concurrently).
// Share Scenes translations and the plugin's flag provider across entry points.
let ready: Promise<void> | undefined;

export function initializeDrilldown(): Promise<void> {
  ready ??= initialize().catch((error) => {
    ready = undefined;
    throw error;
  });
  return ready;
}

async function initialize() {
  const [{ initPluginTranslations }, { loadResources }, { initOpenFeatureProvider }] = await Promise.all([
    import('@grafana/i18n'),
    import('@grafana/scenes'),
    import('./featureFlags/openFeature'),
  ]);
  await Promise.all([initPluginTranslations('grafana-scenes', [loadResources]), initOpenFeatureProvider()]);
}
