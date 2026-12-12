import { DataTopic } from '@grafana/data';
import { SceneDataTransformer, sceneGraph, SceneQueryRunner } from '@grafana/scenes';

import { PANEL_HEIGHT } from 'shared/GmdVizPanel/config/panel-heights';
import { QUERY_RESOLUTION } from 'shared/GmdVizPanel/config/query-resolutions';
import { type PanelConfig, type QueryConfig } from 'shared/GmdVizPanel/GmdVizPanel';
import { type Metric } from 'shared/GmdVizPanel/matchers/getMetricType';

import { type BuildVizPanelOptions } from '../../panelBuilder';
import { buildHeatmapPanel } from '../buildHeatmapPanel';
import { filterEmptyFrames } from '../transformations/filterEmptyFrames';
import { filterZeroBucketFrames } from '../transformations/filterZeroBucketFrames';

function makeOptions({
  metric = { name: 'http_request_duration_seconds', type: 'classic-histogram' },
  queryConfig = {},
}: { metric?: Metric; queryConfig?: Partial<QueryConfig> } = {}): BuildVizPanelOptions {
  return {
    metric,
    panelConfig: { type: 'heatmap', title: 'title', height: PANEL_HEIGHT.M, headerActions: () => [] },
    queryConfig: { resolution: QUERY_RESOLUTION.HIGH, labelMatchers: [], addIgnoreUsageFilter: false, ...queryConfig },
  };
}

function getTransformer(panel: ReturnType<typeof buildHeatmapPanel>) {
  expect(panel.state.$data).toBeInstanceOf(SceneDataTransformer);
  return panel.state.$data as SceneDataTransformer;
}

describe('buildHeatmapPanel units', () => {
  it('uses the bucket value unit for duration histogram boundaries', () => {
    const panel = buildHeatmapPanel({
      metric: { name: 'rpc_server_duration_milliseconds_bucket', type: 'classic-histogram' },
      panelConfig: {
        type: 'heatmap',
        title: 'Heatmap',
        height: PANEL_HEIGHT.M,
        headerActions: () => [],
      } as PanelConfig,
      queryConfig: {
        resolution: QUERY_RESOLUTION.MEDIUM,
        labelMatchers: [],
        addIgnoreUsageFilter: false,
      },
    });

    expect((panel.state.options as { yAxis?: { unit?: string } }).yAxis?.unit).toBe('ms');
    expect(panel.state.fieldConfig.defaults.unit).toBe('ms');
  });
});

describe('buildHeatmapPanel(options) exemplar link', () => {
  describe('when exemplars are enabled', () => {
    it('adds an annotations transformation after the two existing ones, which keep their order', () => {
      const panel = buildHeatmapPanel(makeOptions({ queryConfig: { exemplarsEnabled: true } }));

      const { transformations } = getTransformer(panel).state;

      expect(transformations).toHaveLength(3);
      expect(transformations[0]).toBe(filterEmptyFrames);
      expect(transformations[1]).toBe(filterZeroBucketFrames);
      expect(transformations[2]).toEqual(expect.objectContaining({ topic: DataTopic.Annotations }));
    });

    it('still finds the query runner under the panel, with the exemplar flag on its query', () => {
      const panel = buildHeatmapPanel(makeOptions({ queryConfig: { exemplarsEnabled: true } }));

      const queryRunners = sceneGraph.findDescendents(panel, SceneQueryRunner);

      expect(queryRunners).toHaveLength(1);
      expect(queryRunners[0].state.queries[0]).toEqual(expect.objectContaining({ exemplar: true }));
    });

    it('keeps the data provider the caller passes in under the transformer', () => {
      const data = new SceneQueryRunner({ queries: [] });

      const panel = buildHeatmapPanel(makeOptions({ queryConfig: { exemplarsEnabled: true, data } }));

      expect(getTransformer(panel).state.$data).toBe(data);
    });

    it('adds the transformation even when the metric type does not support exemplars yet, because the type can resolve after the build', () => {
      const panel = buildHeatmapPanel(
        makeOptions({ metric: { name: 'go_goroutines', type: 'gauge' }, queryConfig: { exemplarsEnabled: true } })
      );

      expect(getTransformer(panel).state.transformations).toHaveLength(3);
      expect(sceneGraph.findDescendents(panel, SceneQueryRunner)[0].state.queries[0]).not.toHaveProperty('exemplar');
    });
  });

  describe('when exemplars are not enabled', () => {
    it.each([{ exemplarsEnabled: undefined }, { exemplarsEnabled: false }])(
      'keeps only the two existing transformations when exemplarsEnabled is $exemplarsEnabled',
      ({ exemplarsEnabled }) => {
        const panel = buildHeatmapPanel(makeOptions({ queryConfig: { exemplarsEnabled } }));

        expect(getTransformer(panel).state.transformations).toStrictEqual([filterEmptyFrames, filterZeroBucketFrames]);
        expect(sceneGraph.findDescendents(panel, SceneQueryRunner)).toHaveLength(1);
      }
    );
  });
});
