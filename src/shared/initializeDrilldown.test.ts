jest.mock('@grafana/i18n', () => ({ initPluginTranslations: jest.fn() }));
jest.mock('@grafana/scenes', () => ({ loadResources: jest.fn() }));
jest.mock('./featureFlags/openFeature', () => ({ initOpenFeatureProvider: jest.fn() }));

it('shares provider and Scenes initialization across concurrently loaded entry points', async () => {
  const { initializeDrilldown } = await import('./initializeDrilldown');
  const { initPluginTranslations } = await import('@grafana/i18n');
  const { loadResources } = await import('@grafana/scenes');
  const { initOpenFeatureProvider } = await import('./featureFlags/openFeature');
  const ready = initializeDrilldown();
  expect(initializeDrilldown()).toBe(ready);
  await ready;
  expect(initPluginTranslations).toHaveBeenCalledWith('grafana-scenes', [loadResources]);
  expect(initOpenFeatureProvider).toHaveBeenCalledTimes(1);
});

it('retries initialization after a failure and caches the successful retry', async () => {
  const { initializeDrilldown } = await import('./initializeDrilldown');
  const { initPluginTranslations } = await import('@grafana/i18n');
  const error = new Error('Translations unavailable');
  jest.mocked(initPluginTranslations).mockRejectedValueOnce(error);

  await expect(initializeDrilldown()).rejects.toBe(error);
  const retry = initializeDrilldown();
  await expect(retry).resolves.toBeUndefined();
  expect(initializeDrilldown()).toBe(retry);
  expect(initPluginTranslations).toHaveBeenCalledTimes(2);
});
