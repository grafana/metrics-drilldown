import { DataTopic } from '@grafana/data';
import { SceneDataTransformer, sceneGraph, SceneQueryRunner, type SceneDataProvider } from '@grafana/scenes';

import { PANEL_HEIGHT } from 'shared/GmdVizPanel/config/panel-heights';
import { QUERY_RESOLUTION } from 'shared/GmdVizPanel/config/query-resolutions';
import { type QueryConfig } from 'shared/GmdVizPanel/GmdVizPanel';
import { type Metric } from 'shared/GmdVizPanel/matchers/getMetricType';

import { type BuildVizPanelOptions } from '../../panelBuilder';
import { buildTimeseriesPanel } from '../buildTimeseriesPanel';

function makeOptions({
  metric = { name: 'http_requests_total', type: 'counter' },
  queryConfig = {},
}: { metric?: Metric; queryConfig?: Partial<QueryConfig> } = {}): BuildVizPanelOptions {
  return {
    metric,
    panelConfig: { type: 'timeseries', title: 'title', height: PANEL_HEIGHT.M, headerActions: () => [] },
    queryConfig: { resolution: QUERY_RESOLUTION.HIGH, labelMatchers: [], addIgnoreUsageFilter: false, ...queryConfig },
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

describe('buildTimeseriesPanel(options) exemplar link', () => {
  describe('when exemplars are enabled', () => {
    it('wraps the query runner in a transformer that runs on the annotations topic', () => {
      const panel = buildTimeseriesPanel(makeOptions({ queryConfig: { exemplarsEnabled: true } }));

      const { $data } = panel.state;

      expect($data).toBeInstanceOf(SceneDataTransformer);
      expect(($data as SceneDataTransformer).state.$data).toBeInstanceOf(SceneQueryRunner);
      expect(hasAnnotationsTransformation($data)).toBe(true);
    });

    it('still finds the query runner under the panel, with the exemplar flag on its query', () => {
      const panel = buildTimeseriesPanel(makeOptions({ queryConfig: { exemplarsEnabled: true } }));

      const queryRunners = sceneGraph.findDescendents(panel, SceneQueryRunner);

      expect(queryRunners).toHaveLength(1);
      expect(queryRunners[0].state.queries[0]).toEqual(expect.objectContaining({ exemplar: true }));
    });

    it('wraps the data provider the caller passes in', () => {
      const data = new SceneQueryRunner({ queries: [] });

      const panel = buildTimeseriesPanel(makeOptions({ queryConfig: { exemplarsEnabled: true, data } }));

      expect(panel.state.$data).toBeInstanceOf(SceneDataTransformer);
      expect((panel.state.$data as SceneDataTransformer).state.$data).toBe(data);
    });

    it('wraps even when the metric type does not support exemplars yet, because the type can resolve after the build', () => {
      const panel = buildTimeseriesPanel(
        makeOptions({ metric: { name: 'go_goroutines', type: 'gauge' }, queryConfig: { exemplarsEnabled: true } })
      );

      expect(hasAnnotationsTransformation(panel.state.$data)).toBe(true);
      expect(sceneGraph.findDescendents(panel, SceneQueryRunner)[0].state.queries[0]).not.toHaveProperty('exemplar');
    });
  });

  describe('when exemplars are not enabled', () => {
    it.each([{ exemplarsEnabled: undefined }, { exemplarsEnabled: false }])(
      'keeps the query runner as the panel data when exemplarsEnabled is $exemplarsEnabled',
      ({ exemplarsEnabled }) => {
        const panel = buildTimeseriesPanel(makeOptions({ queryConfig: { exemplarsEnabled } }));

        expect(panel.state.$data).toBeInstanceOf(SceneQueryRunner);
        expect(sceneGraph.findDescendents(panel, SceneQueryRunner)).toHaveLength(1);
      }
    );

    it('keeps the data provider the caller passes in as the panel data', () => {
      const data = new SceneQueryRunner({ queries: [] });

      const panel = buildTimeseriesPanel(makeOptions({ queryConfig: { data } }));

      expect(panel.state.$data).toBe(data);
    });
  });

  it('leaves the group by panel without the exemplar link', () => {
    const panel = buildTimeseriesPanel(makeOptions({ queryConfig: { exemplarsEnabled: true, groupBy: 'job' } }));

    expect(panel.state.$data).toBeInstanceOf(SceneDataTransformer);
    expect(hasAnnotationsTransformation(panel.state.$data)).toBe(false);
  });
});
