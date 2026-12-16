import { rangeUtil, type TimeRange } from '@grafana/data';
import { t } from '@grafana/i18n';
import { getDataSourceSrv, hasPermission } from '@grafana/runtime';
import { SceneDataTransformer, sceneGraph, SceneQueryRunner, type VizPanel } from '@grafana/scenes';
import { type DataSourceRef, type Panel } from '@grafana/schema';
import { cloneDeep } from 'lodash';

import { GmdVizPanel } from 'shared/GmdVizPanel/GmdVizPanel';
import { isClassicHistogramMetric } from 'shared/GmdVizPanel/matchers/isClassicHistogramMetric';
import { filterEmptyFrames } from 'shared/GmdVizPanel/types/heatmap/transformations/filterEmptyFrames';
import { filterZeroBucketFrames } from 'shared/GmdVizPanel/types/heatmap/transformations/filterZeroBucketFrames';
import { isPrometheusDataSource } from 'shared/utils/utils.datasource';

import { getPanelData } from '../addToDashboard/addToDashboard';

export const ADD_TO_NOTEBOOK_COMPONENT_ID = 'grafana/add-to-notebook-form/v2';

export interface CapturedTimeRange {
  from: string;
  to: string;
  timeZone?: string;
  fiscalYearStartMonth?: number;
}

export interface AddToNotebookFormProps {
  onClose: () => void;
  buildPanel: () => Panel;
  capturedTimeRange: CapturedTimeRange;
}

export interface NotebookCapture {
  panel: Panel;
  capturedTimeRange: CapturedTimeRange;
}

export function getAddToNotebookLabel() {
  return t('panel-menu.action.add-to-notebook', 'Add to notebook');
}

export function canAddToNotebook() {
  return hasPermission('notebooks:create') || hasPermission('notebooks:write');
}

function hasExportableData(vizPanel: VizPanel): boolean {
  const owner = vizPanel.parent;
  if (owner instanceof GmdVizPanel && (!owner.state.metricTypeResolved || owner.state.body !== vizPanel)) {
    return false;
  }

  const data = sceneGraph.getData(vizPanel);
  if (vizPanel.state.pluginId !== 'heatmap') {
    return data instanceof SceneQueryRunner;
  }

  // Classic buckets render directly from Prometheus heatmap rows. The two frame guards
  // protect native histogram cells and cannot be serialized into a notebook.
  if (
    !(owner instanceof GmdVizPanel) ||
    owner.state.metricType !== 'classic-histogram' ||
    !isClassicHistogramMetric(owner.state.metric) ||
    !(data instanceof SceneDataTransformer)
  ) {
    return false;
  }

  const { $data, transformations } = data.state;
  return (
    $data instanceof SceneQueryRunner &&
    $data.state.queries.length === 1 &&
    $data.state.queries[0].format === 'heatmap' &&
    !$data.state.queries[0].exemplar &&
    transformations.length === 2 &&
    transformations[0] === filterEmptyFrames &&
    transformations[1] === filterZeroBucketFrames
  );
}

// Check the same resolved queries for menu visibility and capture. Only snapshot the panel on click.
function getNotebookPanelData(vizPanel: VizPanel) {
  if (!hasExportableData(vizPanel)) {
    return undefined;
  }

  const { panel, range } = getPanelData(vizPanel);
  const datasource = panel.datasource?.uid ? getDataSourceSrv().getInstanceSettings(panel.datasource.uid) : undefined;
  if (!isPrometheusDataSource(datasource) || !panel.targets?.length) {
    return undefined;
  }

  panel.datasource = { uid: datasource.uid, type: datasource.type };
  for (const target of panel.targets) {
    const targetDatasource = target.datasource as DataSourceRef | undefined;
    const targetUid = targetDatasource?.uid ? sceneGraph.interpolate(vizPanel, targetDatasource.uid) : datasource.uid;
    if (
      targetUid !== datasource.uid ||
      (targetDatasource?.type && targetDatasource.type !== datasource.type) ||
      typeof target.expr !== 'string' ||
      !target.expr.trim()
    ) {
      return undefined;
    }
    // A dollar inside a PromQL string can be part of an interpolated label value.
    const unquotedExpression = target.expr.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`[^`]*`/g, '');
    if (/\$(?:\{)?(?!__)[a-zA-Z_]\w*/.test(unquotedExpression)) {
      return undefined;
    }
    target.datasource = panel.datasource;
  }
  return { panel, range };
}

export function canCapturePanel(vizPanel: VizPanel): boolean {
  return Boolean(getNotebookPanelData(vizPanel));
}

export function buildNotebookCapture(vizPanel: VizPanel): NotebookCapture | undefined {
  const data = getNotebookPanelData(vizPanel);
  if (!data) {
    return undefined;
  }

  const { panel, range } = data;
  const timeRange = sceneGraph.getTimeRange(vizPanel);
  const timeZone = timeRange.getTimeZone();
  return {
    panel: cloneDeep(panel),
    capturedTimeRange: {
      from: captureTime(range, 'from'),
      to: captureTime(range, 'to'),
      fiscalYearStartMonth: timeRange.state.fiscalYearStartMonth,
      timeZone: !timeZone || timeZone === 'browser' ? Intl.DateTimeFormat().resolvedOptions().timeZone : timeZone,
    },
  };
}

function captureTime(range: TimeRange, bound: 'from' | 'to'): string {
  const raw = range.raw[bound];
  if (typeof raw !== 'string') {
    return raw.toISOString();
  }
  return rangeUtil.isRelativeTime(raw) ? raw : range[bound].toISOString();
}
