import { type AdHocVariableFilter } from '@grafana/data';
import { getDataSourceInstance, getDataSourceInstanceList } from '@grafana/plugin-compat/datasources';
import { sceneGraph, type AdHocFiltersVariable } from '@grafana/scenes';

import { type RelatedLogsScene } from '../../MetricScene/RelatedLogs/RelatedLogsScene';
import { buildServiceFilter } from '../../MetricsReducer/SideBar/sections/ServiceFilterSection/serviceMatchers';
import { VAR_FILTERS } from '../../shared/shared';
import { createLabelsCrossReferenceConnector } from './labelsCrossReference';

jest.mock('@grafana/runtime', () => ({
  ...jest.requireActual('@grafana/runtime'),
  getTemplateSrv: () => ({
    getAdhocFilters: jest.fn(),
  }),
  getBackendSrv: () => ({
    get: jest.fn().mockResolvedValue({ status: 'OK' }), // Mock successful health checks
  }),
}));

jest.mock('../../shared/utils/utils', () => ({
  // Mock getTrailFor to return the scene object itself - works because
  // sceneGraph.lookupVariable is also mocked and controls what's returned
  getTrailFor: jest.fn((scene) => scene),
}));

jest.mock('@grafana/plugin-compat/datasources', () => ({
  getDataSourceInstance: jest.fn(),
  getDataSourceInstanceList: jest.fn(),
  getDefaultDataSourceInstanceListItem: jest.fn().mockResolvedValue(undefined),
}));
const getDataSourceInstanceMock = jest.mocked(getDataSourceInstance);
const getDataSourceInstanceListMock = jest.mocked(getDataSourceInstanceList);

function buildConnector(filters: AdHocVariableFilter[] | null) {
  const mockScene = {
    state: {},
    useState: jest.fn(),
  } as unknown as RelatedLogsScene;

  const connector = createLabelsCrossReferenceConnector(mockScene);

  jest.spyOn(sceneGraph, 'lookupVariable').mockReturnValue(
    filters
      ? ({
          __typename: 'AdHocFiltersVariable',
          state: {
            name: VAR_FILTERS,
            type: 'adhoc',
            filters,
          },
        } as unknown as AdHocFiltersVariable)
      : null
  );

  return connector;
}

function buildDataSources() {
  // Create multiple mock Loki datasources with different behaviors
  const ds1 = {
    uid: 'loki1',
    name: 'Loki Production',
    getTagKeys: jest.fn(),
    getTagValues: jest.fn(),
  };

  const ds2 = {
    uid: 'loki2',
    name: 'Loki Staging',
    getTagKeys: jest.fn(),
    getTagValues: jest.fn(),
  };

  const ds3 = {
    uid: 'loki3',
    name: 'Loki Development',
    getTagKeys: jest.fn(),
    getTagValues: jest.fn(),
  };

  const datasources = [ds1, ds2, ds3];

  getDataSourceInstanceListMock.mockResolvedValue(datasources as any);

  getDataSourceInstanceMock.mockImplementation(async (uid) => {
    const ds = datasources.find((ds) => ds.uid === uid);
    if (!ds) {
      throw new Error(`Datasource with uid ${uid} not found`);
    }
    return ds as any;
  });

  return datasources;
}

describe('LabelsCrossReferenceConnector', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  const basicFilters: AdHocVariableFilter[] = [
    { key: 'environment', operator: '=', value: 'production' },
    { key: 'app', operator: '=', value: 'frontend' },
  ];

  describe('getDataSources', () => {
    it('should find multiple Loki data sources with matching labels', async () => {
      const [ds1, ds2, ds3] = buildDataSources();

      // DS1: Has all required labels and values
      ds1.getTagKeys.mockResolvedValue([{ text: 'environment' }, { text: 'app' }]);
      ds1.getTagValues.mockResolvedValue([{ text: 'production' }, { text: 'frontend' }]);

      // DS2: Has labels but missing values
      ds2.getTagKeys.mockResolvedValue([{ text: 'environment' }, { text: 'app' }]);
      ds2.getTagValues.mockResolvedValue([
        { text: 'staging' }, // Different value
        { text: 'frontend' },
      ]);

      // DS3: Has all required labels and values
      ds3.getTagKeys.mockResolvedValue([{ text: 'environment' }, { text: 'app' }]);
      ds3.getTagValues.mockResolvedValue([{ text: 'production' }, { text: 'frontend' }]);

      const result = await buildConnector(basicFilters).getDataSources();

      expect(result).toStrictEqual([
        { uid: 'loki1', name: 'Loki Production' },
        { uid: 'loki3', name: 'Loki Development' },
      ]);

      // Verify that getTagKeys was called for all datasources
      expect(ds1.getTagKeys).toHaveBeenCalled();
      expect(ds1.getTagKeys).toHaveBeenCalledWith(
        expect.objectContaining({
          filters: expect.arrayContaining([
            { key: 'environment', operator: '=', value: 'production' },
            { key: 'app', operator: '=', value: 'frontend' },
          ]),
        })
      );

      expect(ds2.getTagKeys).toHaveBeenCalled();
      expect(ds3.getTagKeys).toHaveBeenCalled();
    });

    it('should handle mixed availability of label keys across datasources', async () => {
      const [ds1, ds2, ds3] = buildDataSources();

      // DS1: Has all required labels
      ds1.getTagKeys.mockResolvedValue([{ text: 'environment' }, { text: 'app' }]);
      ds1.getTagValues.mockResolvedValue([{ text: 'production' }, { text: 'frontend' }]);

      // DS2: Missing some required labels
      ds2.getTagKeys.mockResolvedValue([
        { text: 'environment' }, // missing 'app'
      ]);

      // DS3: Has different set of labels
      ds3.getTagKeys.mockResolvedValue([{ text: 'region' }, { text: 'cluster' }]);

      const result = await buildConnector(basicFilters).getDataSources();

      expect(result).toStrictEqual([{ uid: 'loki1', name: 'Loki Production' }]);

      // DS2 and DS3 should not have getTagValues called since they don't have all required labels
      expect(ds1.getTagValues).toHaveBeenCalled();
      expect(ds2.getTagValues).not.toHaveBeenCalled();
      expect(ds3.getTagValues).not.toHaveBeenCalled();
    });

    it('should handle known label name discrepancies across multiple datasources', async () => {
      const [ds1, ds2, ds3] = buildDataSources();

      // DS1: Has matching labels with known discrepancies
      ds1.getTagKeys.mockResolvedValue([{ text: 'service_name' }, { text: 'service_instance_id' }]);
      ds1.getTagValues.mockResolvedValue([{ text: 'grafana' }, { text: 'instance1' }]);

      // DS2: Also has transformed label names
      ds2.getTagKeys.mockResolvedValue([{ text: 'service_name' }, { text: 'service_instance_id' }]);
      ds2.getTagValues.mockResolvedValue([{ text: 'grafana' }, { text: 'instance1' }]);

      // DS3: Missing required labels
      ds3.getTagKeys.mockResolvedValue([
        { text: 'service_name' }, // missing service_instance_id
      ]);

      const filtersWithKnownLabels: AdHocVariableFilter[] = [
        { key: 'job', operator: '=', value: 'grafana' },
        { key: 'instance', operator: '=', value: 'instance1' },
      ];
      const result = await buildConnector(filtersWithKnownLabels).getDataSources();

      expect(result).toStrictEqual([
        { uid: 'loki1', name: 'Loki Production' },
        { uid: 'loki2', name: 'Loki Staging' },
      ]);

      // Verify that label name mapping was applied correctly
      expect(ds1.getTagKeys).toHaveBeenCalledWith(
        expect.objectContaining({
          filters: expect.arrayContaining([
            expect.objectContaining({ key: 'service_name' }),
            expect.objectContaining({ key: 'service_instance_id' }),
          ]),
        })
      );
    });
  });

  // Rest of the tests remain the same...
  describe('getLokiQueryExpr', () => {
    it('should generate correct Loki query expression from filters', () => {
      const result = buildConnector(basicFilters).getLokiQueryExpr();

      expect(result).toBe('{environment="production",app="frontend"}');
    });

    it('should handle conversion of known label names', () => {
      const filtersWithKnownLabels: AdHocVariableFilter[] = [
        { key: 'job', operator: '=', value: 'grafana' },
        { key: 'instance', operator: '=', value: 'instance1' },
      ];

      const result = buildConnector(filtersWithKnownLabels).getLokiQueryExpr();

      expect(result).toBe('{service_name="grafana",service_instance_id="instance1"}');
    });

    it('should convert service.namespace to the Loki label and keep its value', () => {
      const result = buildConnector([
        { key: 'service.namespace', operator: '=', value: 'otel-demo' },
      ]).getLokiQueryExpr();

      expect(result).toBe('{service_namespace="otel-demo"}');
    });

    it('should escape backslashes in regex values so that LogQL reads them as regex escapes', () => {
      const result = buildConnector([
        { key: 'service_name', operator: '=~', value: 'my\\.service|other' },
      ]).getLokiQueryExpr();

      expect(result).toBe('{service_name=~"my\\\\.service|other"}');
    });

    it('should escape double quotes in values', () => {
      const result = buildConnector([{ key: 'environment', operator: '=', value: 'a"b' }]).getLokiQueryExpr();

      expect(result).toBe('{environment="a\\"b"}');
    });

    describe('job values', () => {
      const expr = (operator: string, value: string) =>
        buildConnector([{ key: 'job', operator, value }]).getLokiQueryExpr();

      it('should match both the namespaced job and the plain service name', () => {
        expect(expr('=', 'otel-demo/checkout')).toBe('{service_name=~"otel-demo/checkout|checkout"}');
      });

      it('should keep an equality matcher for a job that has no namespace', () => {
        expect(expr('=', 'grafana')).toBe('{service_name="grafana"}');
      });

      it('should split the job on the first slash only', () => {
        expect(expr('=', 'ns/a/b')).toBe('{service_name=~"ns/a/b|a/b"}');
      });

      it('should keep the whole job when the part after the slash is blank', () => {
        expect(expr('=', 'ns/')).toBe('{service_name="ns/"}');
      });

      it('should add the plain name of every alternative of a regex and remove duplicates', () => {
        expect(expr('=~', 'ns1/checkout|ns2/checkout|ns1/cart')).toBe(
          '{service_name=~"ns1/checkout|checkout|ns2/checkout|ns1/cart|cart"}'
        );
      });

      it('should keep a regex of jobs without a namespace', () => {
        expect(expr('=~', 'a|b')).toBe('{service_name=~"a|b"}');
      });

      it('should handle the value that the sidebar service filter writes', () => {
        const sidebarFilter = buildServiceFilter('job', ['my.ns/my.service', 'other/cart']);

        expect(sidebarFilter?.value).toBe('my\\.ns/my\\.service|other/cart');
        expect(expr('=~', sidebarFilter?.value ?? '')).toBe(
          '{service_name=~"my\\\\.ns/my\\\\.service|my\\\\.service|other/cart|cart"}'
        );
      });

      it('should read a quote that the sidebar service filter writes as \\x22', () => {
        const sidebarFilter = buildServiceFilter('job', ['ns/a"b']);

        expect(expr('=~', sidebarFilter?.value ?? '')).toBe('{service_name=~"ns/a\\"b|a\\"b"}');
      });

      it('should exclude both forms for negative operators, which excludes the plain name in every namespace', () => {
        expect(expr('!=', 'ns/checkout')).toBe('{service_name!~"ns/checkout|checkout"}');
        expect(expr('!~', 'ns/a|ns/b')).toBe('{service_name!~"ns/a|a|ns/b|b"}');
        expect(expr('!=', 'grafana')).toBe('{service_name!="grafana"}');
      });

      it.each(['ns/.*', 'ns/(a|b)', 'ns/[ab]', 'ns/a+', 'ns/\\d', 'ns/a||ns/b', 'ns/a|'])(
        'should leave the regex %s as it is, because it is not a plain list of jobs',
        (value) => {
          expect(expr('=~', value)).toBe(`{service_name=~"${value.replace(/\\/g, '\\\\')}"}`);
        }
      );

      it('should leave the value of other labels as it is', () => {
        const result = buildConnector([{ key: 'cluster', operator: '=', value: 'ns/checkout' }]).getLokiQueryExpr();

        expect(result).toBe('{cluster="ns/checkout"}');
      });
    });

    it('should return empty string when no filters are present', () => {
      const result = buildConnector([]).getLokiQueryExpr();

      expect(result).toBe('');
    });

    it('should handle missing filters variable', () => {
      const result = buildConnector(null).getLokiQueryExpr();

      expect(result).toBe('');
    });

    it('should handle different filter operators', () => {
      const filtersWithOperators: AdHocVariableFilter[] = [
        { key: 'environment', operator: '!=', value: 'dev' },
        { key: 'level', operator: '=~', value: 'error|warn' },
      ];

      const result = buildConnector(filtersWithOperators).getLokiQueryExpr();

      expect(result).toBe('{environment!="dev",level=~"error|warn"}');
    });
  });
});
