// The app and exposed components can be loaded independently (or concurrently).
// Finish registering the host's already-initialized flag providers before constructing any scenes.
let ready: Promise<void> | undefined;

export function initializeDrilldown(): Promise<void> {
  ready ??= initialize();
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
