import { PanelBuilders, SceneDataTransformer, SceneQueryRunner } from '@grafana/scenes';
import { SortOrder, TooltipDisplayMode, type LegendPlacement } from '@grafana/schema';

import { addTracesDrilldownExemplarLink } from 'shared/GmdVizPanel/transformations/addTracesDrilldownExemplarLink';
import { getPerSecondRateUnit, getUnit } from 'shared/GmdVizPanel/units/getUnit';
import { trailDS } from 'shared/shared';
import { getColorByIndex } from 'shared/utils/utils';

import { type BuildVizPanelOptions } from '../panelBuilder';
import { updateColorsWhenQueriesChange } from '../timeseries/behaviors/updateColorsWhenQueriesChange';
import { getPercentilesQueryRunnerParams } from './getPercentilesQueryRunnerParams';

export function buildPercentilesPanel(options: BuildVizPanelOptions) {
  const { metric, panelConfig, queryConfig } = options;
  const queryParams = getPercentilesQueryRunnerParams({ metric, queryConfig });
  // Histogram quantiles use rate() to calculate the percentile, but the result is still a bucket
  // boundary (for example, milliseconds), not a rate. Counters, on the other hand, display a rate.
  const unit =
    queryParams.isRateQuery && metric.type === 'counter' ? getPerSecondRateUnit(metric.name) : getUnit(metric.name);

  const queryRunner =
    queryConfig.data ||
    new SceneQueryRunner({
      datasource: trailDS,
      maxDataPoints: queryParams.maxDataPoints,
      queries: queryParams.queries,
    });

  // Gated on the switch and not on the built queries: the metric type can resolve after the panel is built,
  // and the panel is only rebuilt when the switch or the panel type changes.
  const $data = queryConfig.exemplarsEnabled
    ? new SceneDataTransformer({ $data: queryRunner, transformations: [addTracesDrilldownExemplarLink()] })
    : queryRunner;

  const startColorIndex = panelConfig.fixedColorIndex || 0;

  return PanelBuilders.timeseries()
    .setTitle(panelConfig.title)
    .setDescription(panelConfig.description)
    .setHeaderActions(panelConfig.headerActions({ metric, panelConfig }))
    .setMenu(panelConfig.menu?.({ metric, panelConfig }))
    .setShowMenuAlways(Boolean(panelConfig.menu))
    .setData($data)
    .setUnit(unit)
    .setOption('annotations', { multiLane: true })
    .setOption('legend', panelConfig.legend || { showLegend: true, placement: 'bottom' as LegendPlacement })
    .setOption('tooltip', { mode: TooltipDisplayMode.Multi, sort: SortOrder.Descending })
    .setCustomFieldConfig('fillOpacity', 9)
    .setOverrides((b) => {
      queryParams.queries.forEach((query, i) => {
        b.matchFieldsByQuery(query.refId).overrideColor({
          mode: 'fixed',
          fixedColor: getColorByIndex(startColorIndex + i),
        });
      });
    })
    .setBehaviors([updateColorsWhenQueriesChange(startColorIndex), ...(panelConfig.behaviors || [])])
    .build();
}
