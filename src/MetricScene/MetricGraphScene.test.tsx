import { sceneGraph } from '@grafana/scenes';

import { GmdVizPanelVariantSelector } from 'shared/GmdVizPanel/components/GmdVizPanelVariantSelector';
import { GmdVizPanel } from 'shared/GmdVizPanel/GmdVizPanel';

import { MetricGraphScene } from './MetricGraphScene';

describe('MetricGraphScene histogram controls', () => {
  it.each([
    ['latency_seconds', 'gauge', false],
    ['latency_seconds', 'native-histogram', true],
    ['latency_seconds_bucket', 'classic-histogram', true],
  ] as const)('builds the selector from the resolved %s type %s', (name, type, expected) => {
    const graph = new MetricGraphScene({ metric: name });
    const [panel] = sceneGraph.findDescendents(graph, GmdVizPanel);
    const { panelConfig } = panel.state;
    const actions = panelConfig.headerActions({ metric: { name, type }, panelConfig });
    expect(Array.isArray(actions) && actions.some((action) => action instanceof GmdVizPanelVariantSelector)).toBe(
      expected
    );
  });
});
