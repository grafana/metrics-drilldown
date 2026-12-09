import { initializeDrilldown } from './initializeDrilldown';

jest.mock('@grafana/i18n', () => ({ initPluginTranslations: jest.fn() }));
jest.mock('@grafana/scenes', () => ({ loadResources: jest.fn() }));
jest.mock('./featureFlags/openFeature', () => ({ initOpenFeatureProvider: jest.fn() }));

it('shares provider and Scenes initialization across concurrently loaded entry points', async () => {
  const { initPluginTranslations } = await import('@grafana/i18n');
  const { loadResources } = await import('@grafana/scenes');
  const { initOpenFeatureProvider } = await import('./featureFlags/openFeature');
  const ready = initializeDrilldown();
  expect(initializeDrilldown()).toBe(ready);
  await ready;
  expect(initPluginTranslations).toHaveBeenCalledWith('grafana-scenes', [loadResources]);
  expect(initOpenFeatureProvider).toHaveBeenCalledTimes(1);
});
