import { DataFrameType, dateTime, LoadingState, toDataFrame } from '@grafana/data';
import { getDataSourceSrv } from '@grafana/runtime';
import {
  AdHocFiltersVariable,
  ConstantVariable,
  EmbeddedScene,
  SceneDataNode,
  SceneDataTransformer,
  SceneQueryRunner,
  SceneTimeRange,
  SceneVariableSet,
  VizPanel,
} from '@grafana/scenes';

import { QUERY_RESOLUTION } from 'shared/GmdVizPanel/config/query-resolutions';
import { GmdVizPanel } from 'shared/GmdVizPanel/GmdVizPanel';
import { buildHeatmapPanel } from 'shared/GmdVizPanel/types/heatmap/buildHeatmapPanel';
import { buildPercentilesPanel } from 'shared/GmdVizPanel/types/percentiles/buildPercentilesPanel';
import { buildTimeseriesPanel } from 'shared/GmdVizPanel/types/timeseries/buildTimeseriesPanel';
import { getTimeseriesQueryRunnerParams } from 'shared/GmdVizPanel/types/timeseries/getTimeseriesQueryRunnerParams';
import { getColorByIndex } from 'shared/utils/utils';
import { buildFilterExpression } from 'shared/utils/utils.queries';

import { createMockDataSource } from '../../../../test/mocks/datasource';
import { buildNotebookCapture, canCapturePanel } from './notebookCapture';

jest.mock('@grafana/runtime', () => ({
  ...jest.requireActual('@grafana/runtime'),
  getDataSourceSrv: jest.fn(),
}));

function createChart() {
  const filters = new AdHocFiltersVariable({
    name: 'filters',
    applyMode: 'manual',
    expressionBuilder: (values) => values.map(buildFilterExpression).join(','),
    filters: [{ key: 'job', operator: '=', value: 'api' }],
  });
  const datasource = new ConstantVariable({ name: 'ds', value: 'prom-a' });
  const queryParams = getTimeseriesQueryRunnerParams({
    metric: { name: 'http_requests_total', type: 'counter' },
    queryConfig: { resolution: QUERY_RESOLUTION.HIGH, labelMatchers: [], addIgnoreUsageFilter: true },
  });
  const runner = new SceneQueryRunner({ datasource: { uid: '${ds}' }, ...queryParams });
  const panel = new VizPanel({
    pluginId: 'timeseries',
    title: 'http_requests_total',
    $data: runner,
    options: { legend: { showLegend: true } },
    fieldConfig: { defaults: { unit: 'reqps' }, overrides: [] },
  });
  const timeRange = new SceneTimeRange({ from: 'now-1h', to: 'now', timeZone: 'America/Los_Angeles' });
  runner.setState({
    data: {
      state: LoadingState.Done,
      series: [toDataFrame({ fields: [{ name: 'value', values: [0] }] })],
      timeRange: timeRange.state.value,
    },
  });
  const root = new EmbeddedScene({
    $variables: new SceneVariableSet({ variables: [filters, datasource] }),
    $timeRange: timeRange,
    body: panel,
  });
  return { panel, runner, filters, datasource, timeRange, root };
}

describe('notebook capture', () => {
  beforeEach(() => {
    jest.mocked(getDataSourceSrv).mockReturnValue({
      getInstanceSettings: (uid: string) =>
        uid === 'prom-a' ? createMockDataSource({ uid, type: 'prometheus' }) : undefined,
    } as ReturnType<typeof getDataSourceSrv>);
  });

  it('requires a completed result with samples, including zero', () => {
    const { panel, runner } = createChart();
    const data = runner.state.data!;
    expect(canCapturePanel(panel)).toBe(true);
    for (const change of [
      { state: LoadingState.Loading },
      { state: LoadingState.Error },
      { errors: [{ message: 'partial result' }] },
      { series: [] },
      { series: [toDataFrame({ fields: [{ name: 'value', values: [NaN, null] }] })] },
    ]) {
      runner.setState({ data: { ...data, ...change } });
      expect(canCapturePanel(panel)).toBe(false);
      expect(buildNotebookCapture(panel)).toBeUndefined();
    }
  });

  it('exports the real main metric query with resolved filters, datasource, options and relative range', () => {
    const { panel } = createChart();

    expect(canCapturePanel(panel)).toBe(true);
    expect(buildNotebookCapture(panel)).toEqual({
      panel: {
        type: 'timeseries',
        title: 'http_requests_total',
        targets: [
          expect.objectContaining({
            expr: 'sum(rate(http_requests_total{ job="api"}[$__rate_interval]))',
            fromExploreMetrics: false,
            datasource: { uid: 'prom-a', type: 'prometheus' },
          }),
        ],
        datasource: { uid: 'prom-a', type: 'prometheus' },
        options: { legend: { showLegend: true } },
        fieldConfig: { defaults: { unit: 'reqps' }, overrides: [] },
        maxDataPoints: 500,
      },
      capturedTimeRange: { from: 'now-1h', to: 'now', timeZone: 'America/Los_Angeles' },
    });
  });

  it('passes the fiscal calendar to the picker when locking a relative fiscal year', () => {
    const { panel, root } = createChart();
    root.setState({
      $timeRange: new SceneTimeRange({ from: 'now/fy', to: 'now', timeZone: 'utc', fiscalYearStartMonth: 3 }),
    });

    expect(buildNotebookCapture(panel)?.capturedTimeRange).toMatchObject({
      from: 'now/fy',
      to: 'now',
      fiscalYearStartMonth: 3,
    });
  });

  it('preserves ISO absolute instants and resolves the browser timezone at capture', () => {
    const { panel, timeRange } = createChart();
    timeRange.onTimeRangeChange({
      from: dateTime('2026-10-05T08:00:00.000Z'),
      to: dateTime('2026-10-05T09:30:00.000Z'),
      raw: { from: dateTime('2026-10-05T08:00:00.000Z'), to: dateTime('2026-10-05T09:30:00.000Z') },
    });
    timeRange.setState({ timeZone: 'browser' });

    expect(buildNotebookCapture(panel)?.capturedTimeRange).toEqual({
      from: '2026-10-05T08:00:00.000Z',
      to: '2026-10-05T09:30:00.000Z',
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
  });

  it('preserves a dollar sign in an interpolated label value', () => {
    const { panel, filters } = createChart();
    filters.setState({ filters: [{ key: 'job', operator: '=', value: 'api$worker' }] });

    expect(buildNotebookCapture(panel)?.panel.targets?.[0].expr).toContain('job="api$worker"');
  });

  it('preserves the type of a Prometheus-compatible datasource', () => {
    const { panel } = createChart();
    const type = 'grafana-testprometheus-datasource';
    jest.mocked(getDataSourceSrv).mockReturnValue({
      getInstanceSettings: () => createMockDataSource({ uid: 'prom-a', type }),
    } as unknown as ReturnType<typeof getDataSourceSrv>);

    expect(buildNotebookCapture(panel)?.panel).toMatchObject({
      datasource: { uid: 'prom-a', type },
      targets: [expect.objectContaining({ datasource: { uid: 'prom-a', type } })],
    });
  });

  it('keeps queries, datasource, options, filters and time independent of later scene changes', () => {
    const { panel, runner, filters, datasource, timeRange } = createChart();
    const capture = buildNotebookCapture(panel);
    if (!capture) {
      throw new Error('Expected a capture for a direct query');
    }
    runner.setState({ queries: [{ refId: 'B', expr: 'different_metric' }] });
    filters.setState({ filters: [{ key: 'job', operator: '=', value: 'other' }] });
    datasource.setState({ value: 'prom-b' });
    timeRange.setState({ from: 'now-7d', timeZone: 'UTC' });
    panel.state.fieldConfig.defaults.unit = 'bytes';
    panel.state.options.legend!.showLegend = false;
    panel.setState({ title: 'other metric' });

    expect(capture.panel.title).toBe('http_requests_total');
    expect(capture.panel.targets?.[0]).toMatchObject({
      expr: 'sum(rate(http_requests_total{ job="api"}[$__rate_interval]))',
      datasource: { uid: 'prom-a', type: 'prometheus' },
    });
    expect(capture.panel.fieldConfig?.defaults.unit).toBe('reqps');
    expect(capture.panel.options).toEqual({ legend: { showLegend: true } });
    expect(capture.capturedTimeRange).toEqual({ from: 'now-1h', to: 'now', timeZone: 'America/Los_Angeles' });
  });

  it.each([false, true])('checks time series capture with Show exemplars set to %s', (exemplarsEnabled) => {
    const { root, runner } = createChart();
    const metric = { name: 'http_requests_total', type: 'counter' } as const;
    const { panelConfig, queryConfig } = new GmdVizPanel({ metric: metric.name, queryOptions: { exemplarsEnabled } })
      .state;
    const panel = buildTimeseriesPanel({ metric, panelConfig, queryConfig });
    root.setState({ body: panel });
    panel.state.$data?.setState({ data: runner.state.data });

    expect(canCapturePanel(panel)).toBe(!exemplarsEnabled);
    expect(buildNotebookCapture(panel) !== undefined).toBe(!exemplarsEnabled);
  });

  it.each([
    { type: 'classic-histogram', name: 'http_request_duration_seconds_bucket', aggregation: 'sum by (le) ' },
    { type: 'native-histogram', name: 'http_request_duration_seconds', aggregation: 'sum' },
  ] as const)('preserves each $type percentile query and its color override', ({ type, name, aggregation }) => {
    const { root, runner } = createChart();
    const { panelConfig, queryConfig } = new GmdVizPanel({ metric: name }).state;
    const panel = buildPercentilesPanel({ metric: { name, type }, panelConfig, queryConfig });
    root.setState({ body: panel });
    panel.state.$data?.setState({ data: runner.state.data });

    const capture = buildNotebookCapture(panel);
    const percentiles = [99, 90, 50];
    const targets = percentiles.map((p) => ({
      refId: `${name}-p${p}-histogram_quantile`,
      expr: `histogram_quantile(${p / 100},${aggregation}(rate(${name}{ job="api"}[$__rate_interval])))`,
      legendFormat: `${p}th Percentile`,
      datasource: { uid: 'prom-a', type: 'prometheus' },
      fromExploreMetrics: false,
    }));
    expect(capture?.panel.targets).toMatchObject(targets);
    expect(capture?.panel.fieldConfig?.overrides).toMatchObject(
      targets.map(({ refId }, i) => ({
        matcher: { id: 'byFrameRefID', options: refId },
        properties: [{ id: 'color', value: { mode: 'fixed', fixedColor: getColorByIndex(i) } }],
      }))
    );
  });

  describe('histogram heatmaps', () => {
    function createHeatmap(metric: string, exemplarsEnabled = false) {
      const { root } = createChart();
      const owner = new GmdVizPanel({ metric, queryOptions: { exemplarsEnabled } });
      const { panelConfig, queryConfig } = owner.state;
      const type = metric.endsWith('_bucket') ? 'classic-histogram' : 'native-histogram';
      const panel = buildHeatmapPanel({ metric: { name: metric, type }, panelConfig, queryConfig });
      owner.setState({ body: panel, metricType: type, metricTypeResolved: true });
      root.setState({ body: owner });
      return panel;
    }

    it('preserves the classic bucket query, filters and heatmap options', () => {
      const panel = createHeatmap('go_gc_pauses_seconds_bucket');
      expect(canCapturePanel(panel)).toBe(false);
      setHeatmapData(panel, [1, 2]);
      expect(canCapturePanel(panel)).toBe(true);
      expect(buildNotebookCapture(panel)?.panel.transformations).toBeUndefined();
      expect(buildNotebookCapture(panel)?.panel).toMatchObject({
        type: 'heatmap',
        targets: [
          {
            expr: 'sum by (le) (rate(go_gc_pauses_seconds_bucket{ job="api"}[$__rate_interval]))',
            format: 'heatmap',
            datasource: { uid: 'prom-a', type: 'prometheus' },
          },
        ],
        options: { calculate: false, color: { scheme: 'Spectral' }, yAxis: { unit: 's' } },
      });
    });

    function nativeFrame(bounds: number[]) {
      return toDataFrame({
        meta: { type: DataFrameType.HeatmapCells },
        fields: [
          { name: 'xMax', values: bounds.map(() => 1000) },
          { name: 'yMin', labels: {}, config: { displayNameFromDS: 'sum(rate(duration[1m]))' }, values: bounds },
          { name: 'yMax', values: bounds.map((v) => (v > 0 ? v * 2 : 1e-128)) },
          { name: 'count', values: bounds.map((_, i) => i + 1) },
        ],
      });
    }

    function setHeatmapData(panel: VizPanel, bounds: number[], state = LoadingState.Done) {
      const data = panel.state.$data as SceneDataTransformer;
      data.setState({
        data: {
          state,
          series: bounds.length ? [nativeFrame(bounds)] : [],
          timeRange: new SceneTimeRange().state.value,
        },
      });
    }

    it('preserves the native query and saves a log-axis filter for replay', () => {
      const panel = createHeatmap('prometheus_http_request_duration_seconds');
      setHeatmapData(panel, [0.5, 1]);
      expect(canCapturePanel(panel)).toBe(true);
      const saved = buildNotebookCapture(panel)?.panel;
      expect(saved).toMatchObject({
        type: 'heatmap',
        targets: [
          {
            expr: 'sum by (le) (rate(prometheus_http_request_duration_seconds{ job="api"}[$__rate_interval]))',
            format: 'heatmap',
            datasource: { uid: 'prom-a', type: 'prometheus' },
          },
        ],
        options: { calculate: false, yAxis: { unit: 's' } },
        transformations: [
          {
            id: 'filterByValue',
            options: {
              type: 'exclude',
              filters: [
                {
                  fieldName: 'yMin',
                  field: { name: 'yMin', labels: {} },
                  config: { id: 'lowerOrEqual', options: { value: 0 } },
                },
              ],
            },
          },
        ],
      });
    });

    it('hides native capture until a displayable result arrives and rechecks on click', () => {
      const panel = createHeatmap('prometheus_http_request_duration_seconds');
      expect(canCapturePanel(panel)).toBe(false);
      setHeatmapData(panel, [-1e-128, 0]);
      expect(canCapturePanel(panel)).toBe(false);
      setHeatmapData(panel, [1], LoadingState.Loading);
      expect(canCapturePanel(panel)).toBe(false);
      setHeatmapData(panel, [1]);
      expect(canCapturePanel(panel)).toBe(true);
      setHeatmapData(panel, []);
      expect(buildNotebookCapture(panel)).toBeUndefined();
      setHeatmapData(panel, [1], LoadingState.Error);
      expect(canCapturePanel(panel)).toBe(false);
    });

    it.each(['go_gc_pauses_seconds_bucket', 'prometheus_http_request_duration_seconds'])(
      'hides %s with exemplar links',
      (metric) => {
        const panel = createHeatmap(metric, true);
        setHeatmapData(panel, [1]);
        expect(canCapturePanel(panel)).toBe(false);
        expect(buildNotebookCapture(panel)).toBeUndefined();
      }
    );
  });

  it('rejects custom transformations instead of silently dropping them', () => {
    const { panel, runner } = createChart();
    panel.setState({ $data: new SceneDataTransformer({ $data: runner.clone(), transformations: [] }) });
    expect(canCapturePanel(panel)).toBe(false);
    expect(buildNotebookCapture(panel)).toBeUndefined();
  });

  it('rejects pre-fetched data without an exportable query', () => {
    const { panel, timeRange } = createChart();
    panel.setState({
      $data: new SceneDataNode({ data: { state: LoadingState.Done, series: [], timeRange: timeRange.state.value } }),
    });
    expect(canCapturePanel(panel)).toBe(false);
    expect(buildNotebookCapture(panel)).toBeUndefined();
  });

  it.each([
    { queries: [] },
    {
      queries: [
        { refId: 'A', expr: 'up' },
        { refId: 'B', expr: ' ' },
      ],
    },
    { queries: [{ refId: 'A', expr: 'up', datasource: { uid: 'prom-a', type: 'loki' } }] },
    { queries: [{ refId: 'A', expr: '' }] },
    { queries: [{ refId: 'A', expr: '$unknown{job="api"}' }] },
    { queries: [{ refId: 'A', expr: 'up', datasource: { uid: 'prom-b' } }] },
    { datasource: { uid: 'unresolved' } },
  ])('rejects unresolved or unsupported queries: %j', (state) => {
    const { panel, runner } = createChart();
    runner.setState(state);
    expect(canCapturePanel(panel)).toBe(false);
    expect(buildNotebookCapture(panel)).toBeUndefined();
  });
});
