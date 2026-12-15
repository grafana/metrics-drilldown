import { Trans } from '@grafana/i18n';
import React, { lazy, Suspense } from 'react';

import { initializeDrilldown } from 'shared/initializeDrilldown';

import { ExposedComponentErrorBoundary } from '../ExposedComponentErrorBoundary';
import { type SourceMetricsProps } from './SourceMetrics';

const LabelBreakdown = lazy(async () => {
  await initializeDrilldown();
  return import('./SourceMetrics');
});

export const LazySourceMetrics = (props: SourceMetricsProps) => (
  <ExposedComponentErrorBoundary
    boundaryName="metrics-drilldown-source-metrics"
    componentName="Source Metrics"
  >
    <Suspense
      fallback={
        <div>
          <Trans i18nKey="lazy-loading.fallback">Loading...</Trans>
        </div>
      }
    >
      <LabelBreakdown {...props} />
    </Suspense>
  </ExposedComponentErrorBoundary>
);
