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

type TempoDatasource = { uid: string; name: string };

// For each exemplar row that points at a Tempo data source, the Prometheus datasource attaches a "Query with <Tempo>"
// link to the trace ID field, and the name of that field is set in the datasource configuration. Those links mark the
// field and carry the Tempo data source uids, in the order of the rows. Rows for Jaeger, Zipkin or an external URL are
// left alone, and several rows for the same Tempo data source count once.
function getTempoDatasources(field: Field): TempoDatasource[] {
  const checkedUids = new Set<string>();
  const tempoDatasources: TempoDatasource[] = [];

  for (const link of field.config.links ?? []) {
    const uid = link.internal?.datasourceUid;
    if (!uid || checkedUids.has(uid)) {
      continue;
    }
    checkedUids.add(uid);

    const settings = getDataSourceSrv().getInstanceSettings(uid);
    if (settings?.type === TEMPO_DATASOURCE_TYPE) {
      tempoDatasources.push({ uid, name: settings.name || uid });
    }
  }

  return tempoDatasources;
}

function addLinkToFrame(frame: DataFrame): DataFrame {
  if (frame.name !== EXEMPLAR_FRAME_NAME) {
    return frame;
  }

  let changed = false;

  const fields = frame.fields.map((field) => {
    const tempoDatasources = getTempoDatasources(field);
    if (!tempoDatasources.length) {
      return field;
    }

    const links = field.config.links ?? [];
    const hasSeveralTempoDatasources = tempoDatasources.length > 1;

    const newLinks = tempoDatasources
      .map(({ uid, name }) => ({ url: buildTracesDrilldownExemplarUrl(uid), name }))
      // The same frames can pass through again (for example when the transformer re-runs), so each link is added once
      .filter(({ url }) => !links.some((link) => link.url === url))
      .map(({ url, name }): DataLink => ({
        // The title names the data source only when it has to tell several links apart, like "Query with <Tempo>"
        title: hasSeveralTempoDatasources
          ? t(
              'gmd-viz-panel.exemplars.open-in-traces-drilldown-with-data-source',
              'Open in Traces Drilldown with {{datasourceName}}',
              { datasourceName: name }
            )
          : t('gmd-viz-panel.exemplars.open-in-traces-drilldown', 'Open in Traces Drilldown'),
        url,
        targetBlank: true,
      }));

    if (!newLinks.length) {
      return field;
    }

    changed = true;
    return { ...field, config: { ...field.config, links: [...links, ...newLinks] } };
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
