import { type Options as HeatmapOptions } from '@grafana/schema/dist/esm/raw/composable/heatmap/panelcfg/x/HeatmapPanelCfg_types.gen';

import { PANEL_HEIGHT } from '../config/panel-heights';
import { QUERY_RESOLUTION } from '../config/query-resolutions';
import { type Metric } from '../matchers/getMetricType';
import { panelBuilder } from '../types/panelBuilder';

function buildPanel(type: 'heatmap' | 'percentiles', metric: Metric) {
  return panelBuilder.buildVizPanel({
    metric,
    panelConfig: {
      type,
      title: metric.name,
      height: PANEL_HEIGHT.M,
      headerActions: () => [],
    },
    queryConfig: {
      resolution: QUERY_RESOLUTION.MEDIUM,
      labelMatchers: [],
      addIgnoreUsageFilter: false,
    },
  });
}

const secondsHistogram = 'agento11y_eval_duration_seconds_bucket';
const millisecondsHistogram = 'rpc_server_duration_milliseconds_bucket';

describe('Heatmap panel units', () => {
  test('formats color legend values as counts per second', () => {
    const panel = buildPanel('heatmap', { name: secondsHistogram, type: 'classic-histogram' });
    const { options, fieldConfig } = panel.state;
    const heatmapOptions = options as Partial<HeatmapOptions> | undefined;

    expect(heatmapOptions?.cellValues?.unit ?? fieldConfig?.defaults.unit).toBe('cps');
  });

  test.each([
    { name: secondsHistogram, unit: 's' },
    { name: millisecondsHistogram, unit: 'ms' },
  ])('formats $name bucket boundaries with $unit', ({ name, unit }) => {
    const panel = buildPanel('heatmap', { name, type: 'classic-histogram' });

    expect(panel.state.options).toHaveProperty('yAxis.unit', unit);
  });
});

describe('Percentile panel units', () => {
  test.each([
    { name: secondsHistogram, type: 'classic-histogram', unit: 's' },
    { name: millisecondsHistogram, type: 'classic-histogram', unit: 'ms' },
    { name: 'http_request_duration_seconds', type: 'native-histogram', unit: 's' },
    { name: 'http_requests_total', type: 'counter', unit: 'cps' },
  ] as const)('formats $name percentiles with $unit', ({ name, type, unit }) => {
    const panel = buildPanel('percentiles', { name, type });

    expect(panel.state.fieldConfig?.defaults.unit).toBe(unit);
  });
});
