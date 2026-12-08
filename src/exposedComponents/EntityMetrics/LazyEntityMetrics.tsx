import { Trans } from '@grafana/i18n';
import React, { lazy, Suspense } from 'react';

import { ExposedComponentErrorBoundary } from '../ExposedComponentErrorBoundary';
import { type EntityMetricsProps } from './EntityMetrics';

const EntityMetrics = lazy(async () => {
  const { sceneAppReady } = await import('shared/sceneAppReady');
  await sceneAppReady;

  return import('./EntityMetrics');
});

export const LazyEntityMetrics = (props: EntityMetricsProps) => (
  <ExposedComponentErrorBoundary
    boundaryName="metrics-drilldown-entity-metrics"
    componentName="Entity Metrics"
  >
    <Suspense
      fallback={
        <div>
          <Trans i18nKey="lazy-loading.fallback">Loading...</Trans>
        </div>
      }
    >
      <EntityMetrics {...props} />
    </Suspense>
  </ExposedComponentErrorBoundary>
);
