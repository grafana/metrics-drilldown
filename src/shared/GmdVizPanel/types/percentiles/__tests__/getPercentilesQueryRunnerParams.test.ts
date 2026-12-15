import { type PrometheusFunction } from 'shared/GmdVizPanel/config/promql-functions';
import { QUERY_RESOLUTION } from 'shared/GmdVizPanel/config/query-resolutions';
import { logger } from 'shared/logger/logger';

import { getPercentilesQueryRunnerParams } from '../getPercentilesQueryRunnerParams';

describe('getPercentilesQueryRunnerParams(options)', () => {
  test('skips unknown PromQL function in histogram path and logs a warning', () => {
    const result = getPercentilesQueryRunnerParams({
      metric: { name: 'some_histogram', type: 'native-histogram' },
      queryConfig: {
        resolution: QUERY_RESOLUTION.MEDIUM,
        labelMatchers: [],
        addIgnoreUsageFilter: false,
        queries: [{ fn: 'unknown_fn' as PrometheusFunction, params: { percentiles: [99] } }],
      },
    });

    expect(result.queries).toStrictEqual([]);
    expect(logger.warn).toHaveBeenCalledWith(
      '[getPercentilesQueryRunnerParams] Unknown PromQL function "unknown_fn", skipping histogram query.'
    );
  });

  test('skips unknown PromQL function in non-histogram path and logs a warning', () => {
    const result = getPercentilesQueryRunnerParams({
      metric: { name: 'go_goroutines', type: 'gauge' },
      queryConfig: {
        resolution: QUERY_RESOLUTION.MEDIUM,
        labelMatchers: [],
        addIgnoreUsageFilter: false,
        queries: [{ fn: 'unknown_fn' as PrometheusFunction, params: { percentiles: [99] } }],
      },
    });

    expect(result.queries).toStrictEqual([]);
    expect(logger.warn).toHaveBeenCalledWith(
      '[getPercentilesQueryRunnerParams] Unknown PromQL function "unknown_fn", skipping non-histogram query.'
    );
  });

  test('handles gauge metrics', () => {
    const result = getPercentilesQueryRunnerParams({
      metric: { name: 'go_goroutines', type: 'gauge' },
      queryConfig: {
        resolution: QUERY_RESOLUTION.HIGH,
        labelMatchers: [{ key: 'instance', operator: '=', value: 'us-east:5000' }],
        addIgnoreUsageFilter: true,
        queries: [{ fn: 'quantile', params: { percentiles: [99, 90] } }],
      },
    });

    expect(result.isRateQuery).toBe(false);
    expect(result.maxDataPoints).toBe(500);
    expect(result.queries).toStrictEqual([
      {
        refId: 'go_goroutines-p99-quantile',
        expr: 'quantile(0.99, go_goroutines{instance="us-east:5000", __ignore_usage__="", ${filters:raw}})',
        legendFormat: '99th Percentile',
        fromExploreMetrics: true,
      },
      {
        refId: 'go_goroutines-p90-quantile',
        expr: 'quantile(0.9, go_goroutines{instance="us-east:5000", __ignore_usage__="", ${filters:raw}})',
        legendFormat: '90th Percentile',
        fromExploreMetrics: true,
      },
    ]);
  });

  test('handles counter metrics', () => {
    const result = getPercentilesQueryRunnerParams({
      metric: { name: 'go_gc_heap_frees_bytes_total', type: 'counter' },
      queryConfig: {
        resolution: QUERY_RESOLUTION.MEDIUM,
        labelMatchers: [{ key: 'job', operator: '!=', value: 'prometheus' }],
        addIgnoreUsageFilter: true,
        queries: [{ fn: 'quantile', params: { percentiles: [99, 50] } }],
      },
    });

    expect(result.isRateQuery).toBe(true);
    expect(result.maxDataPoints).toBe(250);
    expect(result.queries).toStrictEqual([
      {
        refId: 'go_gc_heap_frees_bytes_total-p99-quantile(rate)',
        expr: 'quantile(0.99, rate(go_gc_heap_frees_bytes_total{job!="prometheus", __ignore_usage__="", ${filters:raw}}[$__rate_interval]))',
        legendFormat: '99th Percentile',
        fromExploreMetrics: true,
      },
      {
        refId: 'go_gc_heap_frees_bytes_total-p50-quantile(rate)',
        expr: 'quantile(0.5, rate(go_gc_heap_frees_bytes_total{job!="prometheus", __ignore_usage__="", ${filters:raw}}[$__rate_interval]))',
        legendFormat: '50th Percentile',
        fromExploreMetrics: true,
      },
    ]);
  });

  test('handles native histogram metrics', () => {
    const result = getPercentilesQueryRunnerParams({
      metric: { name: 'grafana_database_all_migrations_duration_seconds', type: 'native-histogram' },
      queryConfig: {
        resolution: QUERY_RESOLUTION.MEDIUM,
        labelMatchers: [{ key: 'success', operator: '=', value: 'true' }],
        addIgnoreUsageFilter: true,
        queries: [{ fn: 'histogram_quantile', params: { percentiles: [50] } }],
      },
    });

    expect(result.isRateQuery).toBe(false);
    expect(result.maxDataPoints).toBe(250);
    expect(result.queries).toStrictEqual([
      {
        refId: 'grafana_database_all_migrations_duration_seconds-p50-histogram_quantile',
        expr: 'histogram_quantile(0.5,sum(rate(grafana_database_all_migrations_duration_seconds{success="true", __ignore_usage__="", ${filters:raw}}[$__rate_interval])))',
        legendFormat: '50th Percentile',
        fromExploreMetrics: true,
      },
    ]);
  });

  test('handles non-native ("classic") histogram metrics', () => {
    const result = getPercentilesQueryRunnerParams({
      metric: { name: 'go_gc_heap_allocs_by_size_bytes_bucket', type: 'classic-histogram' },
      queryConfig: {
        resolution: QUERY_RESOLUTION.HIGH,
        labelMatchers: [{ key: 'success', operator: '=', value: 'true' }],
        addIgnoreUsageFilter: true,
        queries: [{ fn: 'histogram_quantile', params: { percentiles: [75] } }],
      },
    });

    expect(result.isRateQuery).toBe(false);
    expect(result.maxDataPoints).toBe(500);
    expect(result.queries).toStrictEqual([
      {
        refId: 'go_gc_heap_allocs_by_size_bytes_bucket-p75-histogram_quantile',
        expr: 'histogram_quantile(0.75,sum by (le) (rate(go_gc_heap_allocs_by_size_bytes_bucket{success="true", __ignore_usage__="", ${filters:raw}}[$__rate_interval])))',
        legendFormat: '75th Percentile',
        fromExploreMetrics: true,
      },
    ]);
  });

  test('applies customRateInterval override to counter quantile queries', () => {
    const result = getPercentilesQueryRunnerParams({
      metric: { name: 'go_gc_heap_frees_bytes_total', type: 'counter' },
      queryConfig: {
        resolution: QUERY_RESOLUTION.MEDIUM,
        labelMatchers: [{ key: 'job', operator: '!=', value: 'prometheus' }],
        addIgnoreUsageFilter: true,
        queries: [{ fn: 'quantile', params: { percentiles: [99] } }],
        customRateInterval: '5m',
      },
    });

    expect(result.queries).toStrictEqual([
      {
        refId: 'go_gc_heap_frees_bytes_total-p99-quantile(rate)',
        expr: 'quantile(0.99, rate(go_gc_heap_frees_bytes_total{job!="prometheus", __ignore_usage__="", ${filters:raw}}[5m]))',
        legendFormat: '99th Percentile',
        fromExploreMetrics: true,
      },
    ]);
  });

  test('applies customRateInterval override to native histogram quantile queries', () => {
    const result = getPercentilesQueryRunnerParams({
      metric: { name: 'grafana_database_all_migrations_duration_seconds', type: 'native-histogram' },
      queryConfig: {
        resolution: QUERY_RESOLUTION.MEDIUM,
        labelMatchers: [{ key: 'success', operator: '=', value: 'true' }],
        addIgnoreUsageFilter: true,
        queries: [{ fn: 'histogram_quantile', params: { percentiles: [50] } }],
        customRateInterval: '1h',
      },
    });

    expect(result.queries).toStrictEqual([
      {
        refId: 'grafana_database_all_migrations_duration_seconds-p50-histogram_quantile',
        expr: 'histogram_quantile(0.5,sum(rate(grafana_database_all_migrations_duration_seconds{success="true", __ignore_usage__="", ${filters:raw}}[1h])))',
        legendFormat: '50th Percentile',
        fromExploreMetrics: true,
      },
    ]);
  });

  test('applies customRateInterval override to classic histogram quantile queries', () => {
    const result = getPercentilesQueryRunnerParams({
      metric: { name: 'go_gc_heap_allocs_by_size_bytes_bucket', type: 'classic-histogram' },
      queryConfig: {
        resolution: QUERY_RESOLUTION.HIGH,
        labelMatchers: [{ key: 'success', operator: '=', value: 'true' }],
        addIgnoreUsageFilter: true,
        queries: [{ fn: 'histogram_quantile', params: { percentiles: [75] } }],
        customRateInterval: '5m',
      },
    });

    expect(result.queries).toStrictEqual([
      {
        refId: 'go_gc_heap_allocs_by_size_bytes_bucket-p75-histogram_quantile',
        expr: 'histogram_quantile(0.75,sum by (le) (rate(go_gc_heap_allocs_by_size_bytes_bucket{success="true", __ignore_usage__="", ${filters:raw}}[5m])))',
        legendFormat: '75th Percentile',
        fromExploreMetrics: true,
      },
    ]);
  });

  test('attaches exemplar only to the first query in the histogram path', () => {
    const result = getPercentilesQueryRunnerParams({
      metric: { name: 'grafana_database_all_migrations_duration_seconds', type: 'native-histogram' },
      queryConfig: {
        resolution: QUERY_RESOLUTION.MEDIUM,
        labelMatchers: [],
        addIgnoreUsageFilter: false,
        queries: [{ fn: 'histogram_quantile', params: { percentiles: [99, 50] } }],
        exemplarsEnabled: true,
      },
    });

    expect(result.queries).toHaveLength(2);
    expect(result.queries[0]).toMatchObject({ exemplar: true });
    expect(result.queries[1]).not.toHaveProperty('exemplar');
  });

  test('attaches exemplar only to the first query in the non-histogram path', () => {
    const result = getPercentilesQueryRunnerParams({
      metric: { name: 'http_requests_total', type: 'counter' },
      queryConfig: {
        resolution: QUERY_RESOLUTION.MEDIUM,
        labelMatchers: [],
        addIgnoreUsageFilter: false,
        queries: [{ fn: 'quantile', params: { percentiles: [99, 90] } }],
        exemplarsEnabled: true,
      },
    });

    expect(result.queries).toHaveLength(2);
    expect(result.queries[0]).toMatchObject({ exemplar: true });
    expect(result.queries[1]).not.toHaveProperty('exemplar');
  });

  test.each([
    ['non-histogram', { name: 'http_requests_total', type: 'counter' as const }, 'quantile' as PrometheusFunction],
    [
      'histogram',
      { name: 'http_request_duration_seconds', type: 'native-histogram' as const },
      'histogram_quantile' as PrometheusFunction,
    ],
  ])(
    'attaches exemplar to the first emitted query when the first definition is skipped as unknown (%s path)',
    (_path, metric, fn) => {
      const result = getPercentilesQueryRunnerParams({
        metric,
        queryConfig: {
          resolution: QUERY_RESOLUTION.MEDIUM,
          labelMatchers: [],
          addIgnoreUsageFilter: false,
          queries: [
            { fn: 'unknown_fn' as PrometheusFunction, params: { percentiles: [99] } },
            { fn, params: { percentiles: [99, 90] } },
          ],
          exemplarsEnabled: true,
        },
      });

      expect(result.queries).toHaveLength(2);
      expect(result.queries[0]).toMatchObject({ exemplar: true });
      expect(result.queries[1]).not.toHaveProperty('exemplar');
    }
  );

  test('does not attach exemplar for an unsupported metric type, even when exemplarsEnabled is true', () => {
    const result = getPercentilesQueryRunnerParams({
      metric: { name: 'go_goroutines', type: 'gauge' },
      queryConfig: {
        resolution: QUERY_RESOLUTION.MEDIUM,
        labelMatchers: [],
        addIgnoreUsageFilter: false,
        queries: [{ fn: 'quantile', params: { percentiles: [99, 90] } }],
        exemplarsEnabled: true,
      },
    });

    expect(result.queries).toHaveLength(2);
    result.queries.forEach((query) => expect(query).not.toHaveProperty('exemplar'));
  });

  test('does not attach exemplar when exemplarsEnabled is false', () => {
    const result = getPercentilesQueryRunnerParams({
      metric: { name: 'go_goroutines', type: 'gauge' },
      queryConfig: {
        resolution: QUERY_RESOLUTION.MEDIUM,
        labelMatchers: [],
        addIgnoreUsageFilter: false,
        queries: [{ fn: 'quantile', params: { percentiles: [99] } }],
        exemplarsEnabled: false,
      },
    });

    expect(result.queries[0]).not.toHaveProperty('exemplar');
  });
});
