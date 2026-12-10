import { DataTopic, type DataFrame, type DataLink, type Field } from '@grafana/data';
import { t } from '@grafana/i18n';
import { getDataSourceSrv, isAppPluginInstalled } from '@grafana/runtime';
import { type CustomTransformerDefinition } from '@grafana/scenes';
import { switchMap, type Observable } from 'rxjs';

// Metrics Drilldown owns the Traces Drilldown URL pattern below. A change to the app id, the route or these
// query parameters in Traces Drilldown requires the same change here.
export const TRACES_DRILLDOWN_APP_ID = 'grafana-exploretraces-app';
const TRACES_DRILLDOWN_EXPLORE_PATH = `/a/${TRACES_DRILLDOWN_APP_ID}/explore`;

const TEMPO_DATASOURCE_TYPE = 'tempo';
const EXEMPLAR_FRAME_NAME = 'exemplar';

// Grafana interpolates the macros when the tooltip resolves its links, so the string is built by hand.
// URLSearchParams would percent-encode the macros and they would never be replaced.
export function buildTracesDrilldownExemplarUrl(tempoDatasourceUid: string): string {
  return `${TRACES_DRILLDOWN_EXPLORE_PATH}?var-ds=${encodeURIComponent(tempoDatasourceUid)}&traceId=\${__value.raw}&from=\${__from}&to=\${__to}`;
}

// The Prometheus datasource attaches the "Query with <Tempo>" link to the trace ID field, and the name of that
// field is set in the datasource configuration. The link is the reliable marker for that field and carries the
// Tempo data source uid. Other destinations (Jaeger, Zipkin, external URL) are left alone.
function getTempoDatasourceUid(field: Field): string | undefined {
  for (const link of field.config.links ?? []) {
    const uid = link.internal?.datasourceUid;
    if (uid && getDataSourceSrv().getInstanceSettings(uid)?.type === TEMPO_DATASOURCE_TYPE) {
      return uid;
    }
  }
  return undefined;
}

function addLinkToFrame(frame: DataFrame): DataFrame {
  if (frame.name !== EXEMPLAR_FRAME_NAME) {
    return frame;
  }

  let changed = false;

  const fields = frame.fields.map((field) => {
    const tempoDatasourceUid = getTempoDatasourceUid(field);
    if (!tempoDatasourceUid) {
      return field;
    }

    const url = buildTracesDrilldownExemplarUrl(tempoDatasourceUid);
    const links = field.config.links ?? [];

    // The same frames can pass through again (for example when the transformer re-runs), so the link is added once
    if (links.some((link) => link.url === url)) {
      return field;
    }

    const link: DataLink = {
      title: t('gmd-viz-panel.exemplars.open-in-traces-drilldown', 'Open in Traces Drilldown'),
      url,
      targetBlank: true,
    };

    changed = true;
    return { ...field, config: { ...field.config, links: [...links, link] } };
  });

  return changed ? { ...frame, fields } : frame;
}

async function isTracesDrilldownInstalled(): Promise<boolean> {
  try {
    return await isAppPluginInstalled(TRACES_DRILLDOWN_APP_ID);
  } catch {
    // A failed plugin lookup must not take the exemplars down with it, so the frames pass through unchanged
    return false;
  }
}

export const addTracesDrilldownExemplarLink = (): CustomTransformerDefinition => ({
  topic: DataTopic.Annotations,
  operator: () => (source: Observable<DataFrame[]>) =>
    source.pipe(
      switchMap(async (frames) => ((await isTracesDrilldownInstalled()) ? frames.map(addLinkToFrame) : frames))
    ),
});
