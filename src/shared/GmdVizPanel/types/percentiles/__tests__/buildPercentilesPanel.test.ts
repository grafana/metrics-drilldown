import { DataTopic } from '@grafana/data';
import { SceneDataTransformer, sceneGraph, SceneQueryRunner, type SceneDataProvider } from '@grafana/scenes';

import { PANEL_HEIGHT } from 'shared/GmdVizPanel/config/panel-heights';
import { QUERY_RESOLUTION } from 'shared/GmdVizPanel/config/query-resolutions';
import { type PanelConfig, type QueryConfig } from 'shared/GmdVizPanel/GmdVizPanel';
import { type Metric } from 'shared/GmdVizPanel/matchers/getMetricType';

import { type BuildVizPanelOptions } from '../../panelBuilder';
import { buildPercentilesPanel } from '../buildPercentilesPanel';

function buildPanel(metric: Metric) {
  return buildPercentilesPanel({
    metric,
    panelConfig: {
      type: 'percentiles',
      title: 'Percentiles',
      height: PANEL_HEIGHT.M,
      headerActions: () => [],
    } as PanelConfig,
    queryConfig: {
      resolution: QUERY_RESOLUTION.MEDIUM,
      labelMatchers: [],
      addIgnoreUsageFilter: false,
    },
  });
}

function makeOptions({
  metric = { name: 'http_request_duration_seconds', type: 'native-histogram' },
  queryConfig = {},
}: { metric?: Metric; queryConfig?: Partial<QueryConfig> } = {}): BuildVizPanelOptions {
  return {
    metric,
    panelConfig: { type: 'percentiles', title: 'title', height: PANEL_HEIGHT.M, headerActions: () => [] },
    queryConfig: {
      resolution: QUERY_RESOLUTION.HIGH,
      labelMatchers: [],
      addIgnoreUsageFilter: false,
      queries: [{ fn: 'histogram_quantile', params: { percentiles: [99] } }],
      ...queryConfig,
    },
  };
}

function hasAnnotationsTransformation(data: SceneDataProvider | undefined) {
  return (
    data instanceof SceneDataTransformer &&
    data.state.transformations.some(
      (transformation) =>
        typeof transformation === 'object' &&
        'topic' in transformation &&
        transformation.topic === DataTopic.Annotations
    )
  );
}

describe('buildPercentilesPanel units', () => {
  it('uses the bucket value unit for histogram percentiles', () => {
    const panel = buildPanel({ name: 'rpc_server_duration_milliseconds_bucket', type: 'classic-histogram' });

    expect(panel.state.fieldConfig.defaults.unit).toBe('ms');
  });

  it('keeps rate units for counter percentiles', () => {
    const panel = buildPanel({ name: 'request_size_bytes_total', type: 'counter' });

    expect(panel.state.fieldConfig.defaults.unit).toBe('Bps');
  });
});

describe('buildPercentilesPanel(options) exemplar link', () => {
  describe('when exemplars are enabled', () => {
    it('wraps the query runner in a transformer that runs on the annotations topic', () => {
      const panel = buildPercentilesPanel(makeOptions({ queryConfig: { exemplarsEnabled: true } }));

      const { $data } = panel.state;

      expect($data).toBeInstanceOf(SceneDataTransformer);
      expect(($data as SceneDataTransformer).state.$data).toBeInstanceOf(SceneQueryRunner);
      expect(hasAnnotationsTransformation($data)).toBe(true);
    });

    it('still finds the query runner under the panel, with the exemplar flag on its first query', () => {
      const panel = buildPercentilesPanel(makeOptions({ queryConfig: { exemplarsEnabled: true } }));

      const queryRunners = sceneGraph.findDescendents(panel, SceneQueryRunner);

      expect(queryRunners).toHaveLength(1);
      expect(queryRunners[0].state.queries[0]).toEqual(expect.objectContaining({ exemplar: true }));
    });

    it('wraps the data provider the caller passes in', () => {
      const data = new SceneQueryRunner({ queries: [] });

      const panel = buildPercentilesPanel(makeOptions({ queryConfig: { exemplarsEnabled: true, data } }));

      expect(panel.state.$data).toBeInstanceOf(SceneDataTransformer);
      expect((panel.state.$data as SceneDataTransformer).state.$data).toBe(data);
    });

    it('wraps even when the metric type does not support exemplars yet, because the type can resolve after the build', () => {
      const panel = buildPercentilesPanel(
        makeOptions({
          metric: { name: 'go_goroutines', type: 'gauge' },
          queryConfig: { exemplarsEnabled: true, queries: [{ fn: 'quantile', params: { percentiles: [99] } }] },
        })
      );

      expect(hasAnnotationsTransformation(panel.state.$data)).toBe(true);
      expect(sceneGraph.findDescendents(panel, SceneQueryRunner)[0].state.queries[0]).not.toHaveProperty('exemplar');
    });
  });

  describe('when exemplars are not enabled', () => {
    it.each([{ exemplarsEnabled: undefined }, { exemplarsEnabled: false }])(
      'keeps the query runner as the panel data when exemplarsEnabled is $exemplarsEnabled',
      ({ exemplarsEnabled }) => {
        const panel = buildPercentilesPanel(makeOptions({ queryConfig: { exemplarsEnabled } }));

        expect(panel.state.$data).toBeInstanceOf(SceneQueryRunner);
        expect(sceneGraph.findDescendents(panel, SceneQueryRunner)).toHaveLength(1);
      }
    );

    it('keeps the data provider the caller passes in as the panel data', () => {
      const data = new SceneQueryRunner({ queries: [] });

      const panel = buildPercentilesPanel(makeOptions({ queryConfig: { data } }));

      expect(panel.state.$data).toBe(data);
    });
  });
});
