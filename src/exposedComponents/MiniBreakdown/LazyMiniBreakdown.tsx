import { Trans } from '@grafana/i18n';
import React, { lazy, Suspense } from 'react';

import { initializeDrilldown } from 'shared/initializeDrilldown';

import { ExposedComponentErrorBoundary } from '../ExposedComponentErrorBoundary';
import { type MiniBreakdownProps } from './MiniBreakdown';

const MiniBreakdown = lazy(async () => {
  await initializeDrilldown();
  return import('./MiniBreakdown');
});

export const LazyMiniBreakdown = (props: MiniBreakdownProps) => (
  <ExposedComponentErrorBoundary
    boundaryName="metrics-drilldown-mini-breakdown"
    componentName="Mini Breakdown"
  >
    <Suspense
      fallback={
        <div>
          <Trans i18nKey="lazy-loading.fallback">Loading...</Trans>
        </div>
      }
    >
      <MiniBreakdown {...props} />
    </Suspense>
  </ExposedComponentErrorBoundary>
);
