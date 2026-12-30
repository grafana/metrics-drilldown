import { dateTime } from '@grafana/data';
import { AdHocFiltersVariable, type SceneObject } from '@grafana/scenes';

import { type DataTrail } from 'AppDataTrail/DataTrail';
import { type MetricDatasourceHelper } from 'AppDataTrail/MetricDatasourceHelper/MetricDatasourceHelper';

import { limitAdhocProviders } from './utils.trail';

// A range that is not the Prometheus default of the last 6 hours, so a missing timeRange cannot pass by accident
const mockTimeRange = {
  from: dateTime('2026-12-19T23:00:00Z'),
  to: dateTime('2026-12-21T22:59:59Z'),
  raw: { from: '2026-12-19T23:00:00Z', to: '2026-12-21T22:59:59Z' },
};

jest.mock('@grafana/scenes', () => ({
  ...jest.requireActual('@grafana/scenes'),
  sceneGraph: {
    findAllObjects: () => [
      { state: { queries: [{ expr: 'test-query1' }] } },
      { state: { queries: [{ expr: 'test-query2' }] } },
    ],
    interpolate: (sceneObject: SceneObject, expr: string) => expr,
    getTimeRange: () => ({ state: { value: mockTimeRange } }),
  },
}));

// Mock the entire @grafana/runtime module
const fetchSpy = jest.fn();

jest.mock('@grafana/runtime', () => ({
  ...jest.requireActual('@grafana/runtime'),
  getBackendSrv: () => ({
    fetch: fetchSpy,
    delete: jest.fn(),
    get: jest.fn().mockResolvedValue({ status: 'OK' }), // Mock successful health checks
    patch: jest.fn(),
    post: jest.fn(),
    put: jest.fn(),
    request: jest.fn(),
    datasourceRequest: jest.fn(),
  }),
}));

describe('limitAdhocProviders', () => {
  let filtersVariable: AdHocFiltersVariable;
  let datasourceHelper: MetricDatasourceHelper;
  let dataTrail: DataTrail;

  beforeEach(() => {
    jest.clearAllMocks();
    // disable console.log called in Scenes for this test
    // called in scenes/packages/scenes/src/variables/adhoc/patchGetAdhocFilters.ts
    jest.spyOn(console, 'log').mockImplementation(jest.fn());

    filtersVariable = new AdHocFiltersVariable({
      name: 'testVariable',
      label: 'Test Variable',
      type: 'adhoc',
    });

    datasourceHelper = {
      getTagKeys: jest.fn().mockResolvedValue(Array(20000).fill({ text: 'key' })),
      getTagValues: jest.fn().mockResolvedValue(Array(20000).fill({ text: 'value' })),
    } as unknown as MetricDatasourceHelper;

    dataTrail = {
      getQueries: jest.fn().mockReturnValue([]),
    } as unknown as DataTrail;
  });

  describe('getTagKeysProvider', () => {
    it('should limit the number of tag keys returned in the variable to 10000', async () => {
      limitAdhocProviders(dataTrail, filtersVariable, datasourceHelper);

      const result = await filtersVariable.state!.getTagKeysProvider!(filtersVariable, null);

      expect(result.values).toHaveLength(10000);
      expect(result.replace).toBe(true);
    });

    it.each([
      [true, [{ expr: 'test-query1' }, { expr: 'test-query2' }]],
      [false, []],
    ])(
      'should respect the AdHocFiltersVariable "useQueriesAsFilterForOptions" option (%s)',
      async (useQueriesAsFilterForOptions, expectedQueries) => {
        filtersVariable.setState({ useQueriesAsFilterForOptions });

        limitAdhocProviders(dataTrail, filtersVariable, datasourceHelper);

        await filtersVariable.state!.getTagKeysProvider!(filtersVariable, null);

        expect(datasourceHelper.getTagKeys).toHaveBeenCalledWith({
          filters: [],
          scopes: [],
          queries: expectedQueries,
          timeRange: mockTimeRange,
        });
      }
    );

    it('should request tag keys for the time range of the scene', async () => {
      limitAdhocProviders(dataTrail, filtersVariable, datasourceHelper);

      await filtersVariable.state!.getTagKeysProvider!(filtersVariable, null);

      expect(datasourceHelper.getTagKeys).toHaveBeenCalledWith(expect.objectContaining({ timeRange: mockTimeRange }));
    });
  });

  describe('getTagValuesProvider', () => {
    const filter = {
      key: 'testKey',
      operator: '=',
      value: 'testValue',
    } as const;

    it('should limit the number of tag values returned in the variable to 10000', async () => {
      limitAdhocProviders(dataTrail, filtersVariable, datasourceHelper);

      const result = await filtersVariable.state!.getTagValuesProvider!(filtersVariable, filter);

      expect(result.values).toHaveLength(10000);
      expect(result.replace).toBe(true);
    });

    it.each([
      [true, [{ expr: 'test-query1' }, { expr: 'test-query2' }]],
      [false, []],
    ])(
      'should respect the AdHocFiltersVariable "useQueriesAsFilterForOptions" option (%s)',
      async (useQueriesAsFilterForOptions, expectedQueries) => {
        filtersVariable.setState({ useQueriesAsFilterForOptions });

        limitAdhocProviders(dataTrail, filtersVariable, datasourceHelper);

        await filtersVariable.state!.getTagValuesProvider!(filtersVariable, filter);

        expect(datasourceHelper.getTagValues).toHaveBeenCalledWith({
          key: filter.key,
          filters: [],
          scopes: [],
          queries: expectedQueries,
          timeRange: mockTimeRange,
        });
      }
    );

    it('should request tag values for the time range of the scene', async () => {
      limitAdhocProviders(dataTrail, filtersVariable, datasourceHelper);

      await filtersVariable.state!.getTagValuesProvider!(filtersVariable, filter);

      expect(datasourceHelper.getTagValues).toHaveBeenCalledWith(expect.objectContaining({ timeRange: mockTimeRange }));
    });
  });
});
