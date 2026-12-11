import { createDataFrame, DataTopic, FieldType, type DataFrame, type DataLink } from '@grafana/data';
import { firstValueFrom, of } from 'rxjs';

import {
  addTracesDrilldownExemplarLink,
  buildTracesDrilldownExemplarUrl,
  TRACES_DRILLDOWN_APP_ID,
} from '../addTracesDrilldownExemplarLink';

const mockGetInstanceSettings = jest.fn();
const mockIsAppPluginInstalled = jest.fn();

jest.mock('@grafana/runtime', () => ({
  ...jest.requireActual('@grafana/runtime'),
  getDataSourceSrv: () => ({ getInstanceSettings: (uid: string) => mockGetInstanceSettings(uid) }),
  isAppPluginInstalled: (id: string) => mockIsAppPluginInstalled(id),
}));

const TEMPO_UID = 'tempo-uid';

const DATASOURCE_SETTINGS: Record<string, { type: string; name: string }> = {
  'tempo-a': { type: 'tempo', name: 'Tempo A' },
  'tempo-b': { type: 'tempo', name: 'Tempo B' },
  'jaeger-1': { type: 'jaeger', name: 'Jaeger 1' },
};

// Same shape as the link the Prometheus datasource attaches to the trace ID field
function makeExploreLink(datasourceUid: string, title = 'Query with Tempo'): DataLink {
  return {
    title,
    url: '',
    internal: {
      query: { query: '${__value.raw}', queryType: 'traceql' },
      datasourceUid,
      datasourceName: title,
    },
  };
}

function makeExemplarFrame({
  traceIdFieldName = 'traceID',
  links = [makeExploreLink(TEMPO_UID)],
  name = 'exemplar',
}: { traceIdFieldName?: string; links?: DataLink[]; name?: string } = {}): DataFrame {
  return createDataFrame({
    name,
    meta: { dataTopic: DataTopic.Annotations },
    fields: [
      { name: 'Time', type: FieldType.time, values: [1, 2] },
      { name: 'Value', type: FieldType.number, values: [10, 20] },
      { name: 'job', type: FieldType.string, values: ['a', 'b'] },
      { name: traceIdFieldName, type: FieldType.string, values: ['trace-1', 'trace-2'], config: { links } },
    ],
  });
}

async function run(frames: DataFrame[]): Promise<DataFrame[]> {
  const definition = addTracesDrilldownExemplarLink();
  if (!('operator' in definition)) {
    throw new Error('expected a transformer definition with a topic');
  }
  return firstValueFrom(definition.operator({} as never)(of(frames)));
}

function getLinks(frame: DataFrame, fieldName = 'traceID') {
  return frame.fields.find((f) => f.name === fieldName)?.config.links ?? [];
}

describe('addTracesDrilldownExemplarLink', () => {
  beforeEach(() => {
    mockIsAppPluginInstalled.mockReset();
    mockIsAppPluginInstalled.mockResolvedValue(true);
    mockGetInstanceSettings.mockReset();
    mockGetInstanceSettings.mockImplementation((uid: string) => ({
      uid,
      ...(DATASOURCE_SETTINGS[uid] ?? { type: 'tempo', name: uid }),
    }));
  });

  it('runs on the annotations topic, where the Prometheus datasource puts exemplar frames', () => {
    expect(addTracesDrilldownExemplarLink()).toEqual(expect.objectContaining({ topic: DataTopic.Annotations }));
  });

  describe('when the trace ID field has a Tempo link', () => {
    it('keeps the existing Explore link and appends the Traces Drilldown link after it', async () => {
      const exploreLink = makeExploreLink(TEMPO_UID);

      const [result] = await run([makeExemplarFrame({ links: [exploreLink] })]);

      const links = getLinks(result);
      expect(links).toHaveLength(2);
      expect(links[0]).toEqual(exploreLink);
      expect(links[1]).toEqual({
        title: 'Open in Traces Drilldown',
        url: buildTracesDrilldownExemplarUrl(TEMPO_UID),
        targetBlank: true,
      });
    });

    it('builds a URL with the encoded data source uid and the three macros Grafana interpolates', () => {
      expect(buildTracesDrilldownExemplarUrl('tempo uid/1')).toBe(
        '/a/grafana-exploretraces-app/explore?var-ds=tempo%20uid%2F1&traceId=${__value.raw}&from=${__from}&to=${__to}'
      );
    });

    it('finds the field through its link, whatever the field is named', async () => {
      const [result] = await run([makeExemplarFrame({ traceIdFieldName: 'trace_id' })]);

      expect(getLinks(result, 'trace_id')).toHaveLength(2);
    });

    it('leaves the other fields of the frame untouched', async () => {
      const frame = makeExemplarFrame();

      const [result] = await run([frame]);

      for (const name of ['Time', 'Value', 'job']) {
        expect(result.fields.find((f) => f.name === name)).toBe(frame.fields.find((f) => f.name === name));
      }
    });

    it('keeps the frame meta, so the frame stays on the annotations topic', async () => {
      const [result] = await run([makeExemplarFrame()]);

      expect(result.meta?.dataTopic).toBe(DataTopic.Annotations);
      expect(result.name).toBe('exemplar');
    });

    it('adds the link once when the same frames pass through again', async () => {
      const [firstPass] = await run([makeExemplarFrame()]);

      const [secondPass] = await run([firstPass]);

      expect(getLinks(secondPass)).toHaveLength(2);
      expect(secondPass).toBe(firstPass);
    });

    it('does not mutate the incoming frame or its links', async () => {
      const frame = makeExemplarFrame();
      const linksBefore = getLinks(frame);

      await run([frame]);

      expect(getLinks(frame)).toBe(linksBefore);
      expect(getLinks(frame)).toHaveLength(1);
    });

    describe('when several Tempo data sources share the field', () => {
      const exploreA = makeExploreLink('tempo-a', 'Query with Tempo A');
      const exploreB = makeExploreLink('tempo-b', 'Query with Tempo B');

      it('adds one link per Tempo data source, after the existing links, in their order', async () => {
        const [result] = await run([makeExemplarFrame({ links: [exploreA, exploreB] })]);

        const links = getLinks(result);
        expect(links).toHaveLength(4);
        expect(links[0]).toEqual(exploreA);
        expect(links[1]).toEqual(exploreB);
        expect(links[2]).toEqual({
          title: 'Open in Traces Drilldown with Tempo A',
          url: buildTracesDrilldownExemplarUrl('tempo-a'),
          targetBlank: true,
        });
        expect(links[3]).toEqual({
          title: 'Open in Traces Drilldown with Tempo B',
          url: buildTracesDrilldownExemplarUrl('tempo-b'),
          targetBlank: true,
        });
      });

      it('adds the links once when the same frames pass through again', async () => {
        const [firstPass] = await run([makeExemplarFrame({ links: [exploreA, exploreB] })]);

        const [secondPass] = await run([firstPass]);

        expect(getLinks(secondPass)).toHaveLength(4);
        expect(secondPass).toBe(firstPass);
      });

      it('adds a single link, with the plain title, when two destinations point at the same Tempo data source', async () => {
        const [result] = await run([
          makeExemplarFrame({ links: [exploreA, makeExploreLink('tempo-a', 'Query again')] }),
        ]);

        const links = getLinks(result);
        expect(links).toHaveLength(3);
        expect(links[2]).toEqual({
          title: 'Open in Traces Drilldown',
          url: buildTracesDrilldownExemplarUrl('tempo-a'),
          targetBlank: true,
        });
      });

      it('falls back to the data source uid in the title when the data source has no name', async () => {
        mockGetInstanceSettings.mockImplementation((uid: string) => ({ uid, type: 'tempo' }));

        const [result] = await run([makeExemplarFrame({ links: [exploreA, exploreB] })]);

        const links = getLinks(result);
        expect(links[2].title).toBe('Open in Traces Drilldown with tempo-a');
        expect(links[3].title).toBe('Open in Traces Drilldown with tempo-b');
      });

      it('links only the Tempo data source when a Jaeger destination shares the field', async () => {
        const exploreJaeger = makeExploreLink('jaeger-1', 'Query with Jaeger 1');

        const [result] = await run([makeExemplarFrame({ links: [exploreJaeger, exploreA] })]);

        const links = getLinks(result);
        expect(links).toHaveLength(3);
        expect(links[2]).toEqual({
          title: 'Open in Traces Drilldown',
          url: buildTracesDrilldownExemplarUrl('tempo-a'),
          targetBlank: true,
        });
      });
    });
  });

  describe('when no link should be added', () => {
    it('leaves the frame alone when the destination is not a Tempo data source', async () => {
      mockGetInstanceSettings.mockImplementation((uid: string) => ({ uid, type: 'jaeger' }));
      const frame = makeExemplarFrame();

      const [result] = await run([frame]);

      expect(result).toBe(frame);
    });

    it('leaves the frame alone when the data source cannot be found', async () => {
      mockGetInstanceSettings.mockReturnValue(undefined);
      const frame = makeExemplarFrame();

      const [result] = await run([frame]);

      expect(result).toBe(frame);
    });

    it('leaves the frame alone when the destination is an external URL with no data source uid', async () => {
      const frame = makeExemplarFrame({
        links: [{ title: 'Go to https://example.com', url: 'https://example.com/${__value.raw}', targetBlank: true }],
      });

      const [result] = await run([frame]);

      expect(result).toBe(frame);
      expect(mockGetInstanceSettings).not.toHaveBeenCalled();
    });

    it('leaves the frame alone when the trace ID field has no links', async () => {
      const frame = makeExemplarFrame({ links: [] });

      const [result] = await run([frame]);

      expect(result).toBe(frame);
    });

    it('leaves frames that are not exemplar frames alone', async () => {
      const frame = makeExemplarFrame({ name: 'annotations' });

      const [result] = await run([frame]);

      expect(result).toBe(frame);
    });

    it('leaves the frames alone when Traces Drilldown is not installed', async () => {
      mockIsAppPluginInstalled.mockResolvedValue(false);
      const frame = makeExemplarFrame();

      const [result] = await run([frame]);

      expect(result).toBe(frame);
      expect(mockIsAppPluginInstalled).toHaveBeenCalledWith(TRACES_DRILLDOWN_APP_ID);
    });

    it('passes the frames through when the plugin lookup fails, so the exemplars still show', async () => {
      mockIsAppPluginInstalled.mockRejectedValue(new Error('plugin meta failed to load'));
      const frame = makeExemplarFrame();

      const [result] = await run([frame]);

      expect(result).toBe(frame);
    });
  });

  it('transforms every exemplar frame in the list and passes the others through', async () => {
    const exemplarA = makeExemplarFrame();
    const exemplarB = makeExemplarFrame({ traceIdFieldName: 'trace_id' });
    const other = makeExemplarFrame({ name: 'annotations' });

    const [a, b, o] = await run([exemplarA, exemplarB, other]);

    expect(getLinks(a)).toHaveLength(2);
    expect(getLinks(b, 'trace_id')).toHaveLength(2);
    expect(o).toBe(other);
  });
});
