import { Trans } from '@grafana/i18n';
import React, { lazy, Suspense } from 'react';

import { initializeDrilldown } from 'shared/initializeDrilldown';

import { ExposedComponentErrorBoundary } from '../ExposedComponentErrorBoundary';
import { type LabelBreakdownProps } from './LabelBreakdown';

const LabelBreakdown = lazy(async () => {
  await initializeDrilldown();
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
