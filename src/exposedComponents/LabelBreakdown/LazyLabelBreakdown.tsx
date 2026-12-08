import { Trans } from '@grafana/i18n';
import React, { lazy, Suspense } from 'react';

import { ExposedComponentErrorBoundary } from '../ExposedComponentErrorBoundary';
import { type LabelBreakdownProps } from './LabelBreakdown';

const LabelBreakdown = lazy(async () => {
  const { sceneAppReady } = await import('shared/sceneAppReady');
  await sceneAppReady;

  return import('./LabelBreakdown');
});

export const LazyLabelBreakdown = (props: LabelBreakdownProps) => (
  <ExposedComponentErrorBoundary
    boundaryName="metrics-drilldown-label-breakdown"
    componentName="Label Breakdown"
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
