import { isAssistantAvailable, openAssistant } from '@grafana/assistant';
import { DataFrameType, LoadingState, toDataFrame, type PanelMenuItem } from '@grafana/data';
import { getDataSourceSrv } from '@grafana/runtime';
import { sceneGraph, SceneQueryRunner, SceneTimeRange, VizPanel } from '@grafana/scenes';
import { act } from '@testing-library/react';
import { of, Subject } from 'rxjs';

import { PANEL_HEIGHT } from 'shared/GmdVizPanel/config/panel-heights';
import { QUERY_RESOLUTION } from 'shared/GmdVizPanel/config/query-resolutions';
import { GmdVizPanel } from 'shared/GmdVizPanel/GmdVizPanel';
import { buildHeatmapPanel } from 'shared/GmdVizPanel/types/heatmap/buildHeatmapPanel';

import { getPanelData } from '../../../shared/GmdVizPanel/components/addToDashboard/addToDashboard';
import { EventOpenAddToDashboard } from '../../../shared/GmdVizPanel/components/addToDashboard/EventOpenAddToDashboard';
import { EventOpenAddToNotebook } from '../../../shared/GmdVizPanel/components/addToNotebook/EventOpenAddToNotebook';
import {
  buildNotebookCapture,
  canAddToNotebook,
} from '../../../shared/GmdVizPanel/components/addToNotebook/notebookCapture';
import { EventOpenCreateAlert } from '../../../shared/GmdVizPanel/components/createAlert/EventOpenCreateAlert';
import { reportExploreMetrics } from '../../../shared/tracking/interactions';
import { PREF_KEYS } from '../../../shared/user-preferences/pref-keys';
import { userStorage } from '../../../shared/user-preferences/userStorage';
import { getTrailFor } from '../../../shared/utils/utils';
import { MetricGraphScene, TOPVIEW_PANEL_MENU_KEY } from '../../MetricGraphScene';
import { PanelMenu } from '../PanelMenu';

// =============================================================================
// MOCKS
// =============================================================================

jest.mock('@grafana/assistant', () => ({
  isAssistantAvailable: jest.fn(),
  openAssistant: jest.fn(),
  createAssistantContextItem: jest.fn((type: string, data: unknown) => ({ type, data })),
}));

// Only getAncestor is replaced. The action handlers under test call it directly with no
// try/catch, and the real implementation throws when there's no VizPanel ancestor to find.
jest.mock('@grafana/scenes', () => ({
  ...jest.requireActual('@grafana/scenes'),
  sceneGraph: {
    ...jest.requireActual('@grafana/scenes').sceneGraph,
    getAncestor: jest.fn(),
  },
}));

// getPanelData has its own test coverage (addToDashboard.test.ts); mocked here so these tests
// focus on what each action does with the payload.
jest.mock('../../../shared/GmdVizPanel/components/addToDashboard/addToDashboard', () => ({
  getPanelData: jest.fn(),
}));

jest.mock('../../../shared/GmdVizPanel/components/addToNotebook/notebookCapture', () => ({
  ...jest.requireActual('../../../shared/GmdVizPanel/components/addToNotebook/notebookCapture'),
  buildNotebookCapture: jest.fn(),
  canAddToNotebook: jest.fn(),
}));

jest.mock('@grafana/runtime', () => ({
  ...jest.requireActual('@grafana/runtime'),
  getDataSourceSrv: jest.fn(),
}));

// Fixed, input-independent key: these tests only need "does any bookmark exist in storage",
// not a realistic URL state from the duck-typed fake trail.
jest.mock('../../../shared/bookmarks/genBookmarkKey', () => ({
  genBookmarkKey: jest.fn(() => 'fixed-bookmark-key'),
}));

// reportExploreMetrics is already auto-mocked project-wide (jest.config.js moduleNameMapper ->
// src/test/mocks/interactionsMock.ts); no local jest.mock needed.

// Mocks utils.trail directly, not the shared/utils/utils barrel: the barrel re-exports
// getTrailFor from here, and this module's own import chain (via DataTrail, then openFeature)
// leads back to that same barrel, so requireActual-ing the barrel re-enters the cycle mid-
// evaluation and throws a TDZ error. Mocking the leaf module means that chain never executes.
jest.mock('../../../shared/utils/utils.trail', () => ({
  getTrailFor: jest.fn(),
  embeddedTrailNamespace: 'gmd',
  newMetricsTrail: jest.fn(),
  getUrlForTrail: jest.fn(),
  limitAdhocProviders: jest.fn(),
}));

const mockIsAssistantAvailable = isAssistantAvailable as jest.Mock;
const mockOpenAssistant = openAssistant as jest.Mock;
const mockGetTrailFor = getTrailFor as jest.Mock;
const mockReportExploreMetrics = reportExploreMetrics as jest.Mock;
const mockGetAncestor = sceneGraph.getAncestor as jest.Mock;
const mockGetPanelData = getPanelData as jest.Mock;

// =============================================================================
// HELPERS
// =============================================================================

function createMockTrail(state: {
  isAddToDashboardAvailable: boolean;
  isCreateAlertAvailable: boolean;
  isAddToNotebookAvailable?: boolean;
}) {
  let subscriber: ((newState: typeof state, prevState: typeof state) => void) | undefined;

  return {
    state,
    // Lets the real, unmocked sceneUtils.getUrlState(trail) walk this fake trail without
    // crashing; with no urlSync, it just returns {}.
    forEachChild: jest.fn(),
    getMetadataForMetric: jest.fn().mockResolvedValue(undefined),
    subscribeToState: jest.fn((cb: (newState: typeof state, prevState: typeof state) => void) => {
      subscriber = cb;
      return { unsubscribe: jest.fn() };
    }),
    emitStateChange(nextState: Partial<typeof state>) {
      const prevState = { ...this.state };
      this.state = { ...this.state, ...nextState };
      subscriber?.(this.state, prevState);
    },
  };
}

function itemTexts(menu: PanelMenu): string[] {
  return (menu.state.body?.state.items ?? []).map((item) => String(item.text));
}

function findItem(menu: PanelMenu, text: string): PanelMenuItem {
  const item = (menu.state.body?.state.items ?? []).find((i) => i.text === text);
  if (!item) {
    throw new Error(`No menu item with text "${text}"`);
  }
  return item;
}

// =============================================================================
// TESTS
// =============================================================================

describe('PanelMenu', () => {
  beforeEach(() => {
    userStorage.clear();
    mockIsAssistantAvailable.mockReturnValue(of(false));
  });

  it('only shows Navigation/Explore for a non-main panel', () => {
    const trail = createMockTrail({ isAddToDashboardAvailable: false, isCreateAlertAvailable: false });
    mockGetTrailFor.mockReturnValue(trail);

    const menu = new PanelMenu({});
    menu.activate();

    expect(itemTexts(menu)).toEqual(['Navigation', 'Explore']);
  });

  it('never subscribes to isAssistantAvailable for a non-main panel', () => {
    // Regression test: every PanelMenu used to subscribe regardless of panel type, wasting a
    // rebuild cascade on every emission even though only the main panel reads the result.
    const trail = createMockTrail({ isAddToDashboardAvailable: false, isCreateAlertAvailable: false });
    mockGetTrailFor.mockReturnValue(trail);

    const menu = new PanelMenu({});
    menu.activate();

    expect(mockIsAssistantAvailable).not.toHaveBeenCalled();
  });

  it('adds the Actions group with Copy URL for the main graph panel, even with nothing else available', () => {
    const trail = createMockTrail({ isAddToDashboardAvailable: false, isCreateAlertAvailable: false });
    mockGetTrailFor.mockReturnValue(trail);

    const menu = new PanelMenu({ key: TOPVIEW_PANEL_MENU_KEY });
    menu.activate();

    expect(itemTexts(menu)).toEqual(['Navigation', 'Explore', 'Actions', 'Add bookmark', 'Copy URL']);
  });

  it('adds Add to dashboard and Create alert once the trail reports them available', () => {
    const trail = createMockTrail({ isAddToDashboardAvailable: true, isCreateAlertAvailable: true });
    mockGetTrailFor.mockReturnValue(trail);

    const menu = new PanelMenu({ key: TOPVIEW_PANEL_MENU_KEY });
    menu.activate();

    expect(itemTexts(menu)).toEqual([
      'Navigation',
      'Explore',
      'Actions',
      'Add to dashboard',
      'Create alert',
      'Add bookmark',
      'Copy URL',
    ]);
  });

  it('updates an already-open menu once isAssistantAvailable emits true', () => {
    // A controllable Subject on one menu instance, not a second PanelMenu with a canned value:
    // the latter would still pass even if the subscription never rebuilt an open menu's items.
    const availability$ = new Subject<boolean>();
    mockIsAssistantAvailable.mockReturnValue(availability$);

    const trail = createMockTrail({ isAddToDashboardAvailable: false, isCreateAlertAvailable: false });
    mockGetTrailFor.mockReturnValue(trail);

    const menu = new PanelMenu({ key: TOPVIEW_PANEL_MENU_KEY });
    menu.activate();

    expect(itemTexts(menu)).not.toContain('Explain in Assistant');

    act(() => {
      availability$.next(true);
    });

    expect(itemTexts(menu)).toContain('Explain in Assistant');
  });

  it('rebuilds items when the trail availability flags change after activation', () => {
    const trail = createMockTrail({ isAddToDashboardAvailable: false, isCreateAlertAvailable: false });
    mockGetTrailFor.mockReturnValue(trail);

    const menu = new PanelMenu({ key: TOPVIEW_PANEL_MENU_KEY });
    menu.activate();

    expect(itemTexts(menu)).not.toContain('Add to dashboard');

    act(() => {
      trail.emitStateChange({ isAddToDashboardAvailable: true });
    });

    expect(itemTexts(menu)).toContain('Add to dashboard');
  });

  describe('add to dashboard', () => {
    it('publishes EventOpenAddToDashboard with the panel data on click', () => {
      const fakeVizPanel = { state: { title: 'go_goroutines' } };
      const fakePanelData = { panel: { type: 'timeseries', title: 'go_goroutines', targets: [] }, range: {} };
      mockGetAncestor.mockReturnValue(fakeVizPanel);
      mockGetPanelData.mockReturnValue(fakePanelData);

      const trail = createMockTrail({ isAddToDashboardAvailable: true, isCreateAlertAvailable: false });
      mockGetTrailFor.mockReturnValue(trail);

      const menu = new PanelMenu({ key: TOPVIEW_PANEL_MENU_KEY });
      menu.activate();

      const handler = jest.fn();
      menu.subscribeToEvent(EventOpenAddToDashboard, handler);

      act(() => {
        findItem(menu, 'Add to dashboard').onClick?.({} as any);
      });

      expect(mockGetAncestor).toHaveBeenCalledWith(menu, VizPanel);
      expect(mockGetPanelData).toHaveBeenCalledWith(fakeVizPanel);
      expect(handler).toHaveBeenCalledTimes(1);
      expect(handler.mock.calls[0][0].payload).toEqual({ panelData: fakePanelData });
    });
  });

  describe('add to notebook', () => {
    const result = {
      state: LoadingState.Done,
      series: [toDataFrame({ fields: [{ name: 'value', values: [0] }] })],
      timeRange: new SceneTimeRange().state.value,
    };
    beforeEach(() => {
      mockGetAncestor.mockReturnValue(
        new VizPanel({ pluginId: 'timeseries', $data: new SceneQueryRunner({ queries: [], data: result }) })
      );
      mockGetPanelData.mockReturnValue({
        panel: { datasource: { uid: 'prom' }, targets: [{ expr: 'up' }] },
      });
      jest.mocked(getDataSourceSrv).mockReturnValue({
        getInstanceSettings: () => ({ uid: 'prom', type: 'prometheus' }),
      } as unknown as ReturnType<typeof getDataSourceSrv>);
    });

    it('only appears on the main graph and follows live extension availability', () => {
      const trail = createMockTrail({ isAddToDashboardAvailable: false, isCreateAlertAvailable: false });
      mockGetTrailFor.mockReturnValue(trail);
      const menu = new PanelMenu({ key: TOPVIEW_PANEL_MENU_KEY });
      const rowMenu = new PanelMenu({});
      menu.activate();
      rowMenu.activate();

      expect(itemTexts(menu)).not.toContain('Add to notebook');
      act(() => trail.emitStateChange({ isAddToNotebookAvailable: true }));
      expect(itemTexts(menu)).toContain('Add to notebook');
      expect(itemTexts(rowMenu)).toEqual(['Navigation', 'Explore']);
      act(() => trail.emitStateChange({ isAddToNotebookAvailable: false }));
      expect(itemTexts(menu)).not.toContain('Add to notebook');
    });

    it('waits for metric type detection and updates an already open menu', () => {
      mockGetTrailFor.mockReturnValue(
        createMockTrail({
          isAddToDashboardAvailable: false,
          isCreateAlertAvailable: false,
          isAddToNotebookAvailable: true,
        })
      );
      const owner = new GmdVizPanel({ metric: 'go_goroutines' });
      const menu = new PanelMenu({ key: TOPVIEW_PANEL_MENU_KEY });
      const panel = new VizPanel({
        pluginId: 'timeseries',
        menu,
        $data: new SceneQueryRunner({ queries: [], data: result }),
      });
      owner.setState({ body: panel });
      mockGetAncestor.mockReturnValue(panel);
      menu.activate();

      expect(itemTexts(menu)).not.toContain('Add to notebook');
      act(() => owner.setState({ metricTypeResolved: true }));
      expect(itemTexts(menu)).toContain('Add to notebook');
      act(() => panel.state.$data?.setState({ data: { ...result, series: [] } }));
      expect(itemTexts(menu)).not.toContain('Add to notebook');
      act(() => panel.state.$data?.setState({ data: result }));
      expect(itemTexts(menu)).toContain('Add to notebook');
    });

    it('updates an open native histogram menu when displayable cells arrive or disappear', () => {
      mockGetTrailFor.mockReturnValue(
        createMockTrail({
          isAddToDashboardAvailable: false,
          isCreateAlertAvailable: false,
          isAddToNotebookAvailable: true,
        })
      );
      const graph = new MetricGraphScene({ metric: 'http_request_duration_seconds' });
      const [owner] = sceneGraph.findDescendents(graph, GmdVizPanel);
      const menu = new PanelMenu({ key: TOPVIEW_PANEL_MENU_KEY });
      const panel = buildHeatmapPanel({
        metric: { name: owner.state.metric, type: 'native-histogram' },
        panelConfig: { ...owner.state.panelConfig, type: 'heatmap', menu: () => menu },
        queryConfig: owner.state.queryConfig,
      });
      owner.setState({ body: panel, metricType: 'native-histogram', metricTypeResolved: true });
      mockGetAncestor.mockReturnValue(panel);
      menu.activate();

      const data = { state: LoadingState.Done, timeRange: new SceneTimeRange().state.value };
      const cells = toDataFrame({
        meta: { type: DataFrameType.HeatmapCells },
        fields: [{ name: 'yMin', values: [1] }],
      });
      expect(itemTexts(menu)).not.toContain('Add to notebook');
      act(() => panel.state.$data?.setState({ data: { ...data, series: [cells] } }));
      expect(itemTexts(menu)).toContain('Add to notebook');

      // A fast filter change starts a new request before Grafana emits Loading for the old cells.
      const controller = sceneGraph.getQueryController(panel);
      const request = { origin: panel, type: 'data' };
      act(() => controller?.queryStarted(request));
      expect(itemTexts(menu)).not.toContain('Add to notebook');
      act(() => controller?.queryCompleted(request));
      act(() => panel.state.$data?.setState({ data: { ...data, series: [] } }));
      expect(itemTexts(menu)).not.toContain('Add to notebook');
    });

    it('omits the notebook action on a heatmap with exemplar links and keeps the other actions', () => {
      mockGetTrailFor.mockReturnValue(
        createMockTrail({
          isAddToDashboardAvailable: true,
          isCreateAlertAvailable: false,
          isAddToNotebookAvailable: true,
        })
      );
      jest.mocked(canAddToNotebook).mockReturnValue(true);
      const owner = new GmdVizPanel({ metric: 'go_gc_pauses_seconds_bucket' });
      const panel = buildHeatmapPanel({
        metric: { name: owner.state.metric, type: 'classic-histogram' },
        panelConfig: { type: 'heatmap', title: 'GC pauses', height: PANEL_HEIGHT.M, headerActions: () => [] },
        queryConfig: {
          resolution: QUERY_RESOLUTION.HIGH,
          labelMatchers: [],
          addIgnoreUsageFilter: true,
          exemplarsEnabled: true,
        },
      });
      owner.setState({ body: panel, metricTypeResolved: true });
      mockGetAncestor.mockReturnValue(panel);
      const menu = new PanelMenu({ key: TOPVIEW_PANEL_MENU_KEY });
      menu.activate();

      expect(itemTexts(menu)).not.toContain('Add to notebook');
      expect(itemTexts(menu)).toEqual(expect.arrayContaining(['Explore', 'Add to dashboard', 'Copy URL']));
    });

    it('captures the panel at click time and publishes the picker event', () => {
      const trail = createMockTrail({
        isAddToDashboardAvailable: false,
        isCreateAlertAvailable: false,
        isAddToNotebookAvailable: true,
      });
      mockGetTrailFor.mockReturnValue(trail);
      jest.mocked(canAddToNotebook).mockReturnValue(true);
      const snapshot = {
        panel: { type: 'timeseries', title: 'requests_total' },
        capturedTimeRange: { from: 'now-1h', to: 'now', timeZone: 'UTC' },
      };
      jest.mocked(buildNotebookCapture).mockReturnValue(snapshot);
      const menu = new PanelMenu({ key: TOPVIEW_PANEL_MENU_KEY });
      menu.activate();
      const handler = jest.fn();
      menu.subscribeToEvent(EventOpenAddToNotebook, handler);
      expect(buildNotebookCapture).not.toHaveBeenCalled();

      act(() => findItem(menu, 'Add to notebook').onClick?.({} as any));

      expect(buildNotebookCapture).toHaveBeenCalledWith(expect.any(VizPanel));
      expect(handler).toHaveBeenCalledTimes(1);
      expect(handler.mock.calls[0][0].payload).toEqual(snapshot);
    });

    it('ignores a stale action after permission is revoked', () => {
      mockGetTrailFor.mockReturnValue(
        createMockTrail({
          isAddToDashboardAvailable: false,
          isCreateAlertAvailable: false,
          isAddToNotebookAvailable: true,
        })
      );
      jest.mocked(canAddToNotebook).mockReturnValue(false);
      const menu = new PanelMenu({ key: TOPVIEW_PANEL_MENU_KEY });
      menu.activate();
      act(() => findItem(menu, 'Add to notebook').onClick?.({} as any));
      expect(buildNotebookCapture).not.toHaveBeenCalled();
    });

    it('does not open the picker if the chart becomes unsupported after the menu opens', () => {
      mockGetTrailFor.mockReturnValue(
        createMockTrail({
          isAddToDashboardAvailable: false,
          isCreateAlertAvailable: false,
          isAddToNotebookAvailable: true,
        })
      );
      jest.mocked(canAddToNotebook).mockReturnValue(true);
      jest.mocked(buildNotebookCapture).mockReturnValue(undefined);
      const menu = new PanelMenu({ key: TOPVIEW_PANEL_MENU_KEY });
      menu.activate();
      const handler = jest.fn();
      menu.subscribeToEvent(EventOpenAddToNotebook, handler);

      act(() => findItem(menu, 'Add to notebook').onClick?.({} as any));

      expect(handler).not.toHaveBeenCalled();
      expect(buildNotebookCapture).toHaveBeenCalledTimes(1);
    });
  });

  describe('create alert', () => {
    it('publishes EventOpenCreateAlert with the panel data and reports the click', () => {
      const fakeVizPanel = { state: { title: 'go_goroutines' } };
      const fakePanelData = { panel: { type: 'timeseries', title: 'go_goroutines', targets: [] }, range: {} };
      mockGetAncestor.mockReturnValue(fakeVizPanel);
      mockGetPanelData.mockReturnValue(fakePanelData);

      const trail = createMockTrail({ isAddToDashboardAvailable: false, isCreateAlertAvailable: true });
      mockGetTrailFor.mockReturnValue(trail);

      const menu = new PanelMenu({ key: TOPVIEW_PANEL_MENU_KEY });
      menu.activate();

      const handler = jest.fn();
      menu.subscribeToEvent(EventOpenCreateAlert, handler);

      act(() => {
        findItem(menu, 'Create alert').onClick?.({} as any);
      });

      expect(mockGetAncestor).toHaveBeenCalledWith(menu, VizPanel);
      expect(mockGetPanelData).toHaveBeenCalledWith(fakeVizPanel);
      expect(mockReportExploreMetrics).toHaveBeenCalledWith('create_alert_clicked', { metric: 'go_goroutines' });
      expect(handler).toHaveBeenCalledTimes(1);
      expect(handler.mock.calls[0][0].payload).toEqual({ panelData: fakePanelData });
    });
  });

  describe('explain in assistant', () => {
    it('opens the assistant with a prompt built from the panel data', async () => {
      const fakeVizPanel = {};
      const fakePanelData = {
        panel: {
          title: 'go_goroutines',
          targets: [{ expr: 'rate(go_goroutines[5m])' }],
          datasource: { uid: 'prom-uid' },
        },
        range: {},
      };
      mockGetAncestor.mockReturnValue(fakeVizPanel);
      mockGetPanelData.mockReturnValue(fakePanelData);
      mockIsAssistantAvailable.mockReturnValue(of(true));

      const trail = createMockTrail({ isAddToDashboardAvailable: false, isCreateAlertAvailable: false });
      mockGetTrailFor.mockReturnValue(trail);

      const menu = new PanelMenu({ key: TOPVIEW_PANEL_MENU_KEY });
      menu.activate();

      await act(async () => {
        await findItem(menu, 'Explain in Assistant').onClick?.({} as any);
      });

      expect(mockOpenAssistant).toHaveBeenCalledWith(
        expect.objectContaining({
          origin: 'grafana-metricsdrilldown-app/metric-panel',
          prompt: expect.stringContaining('go_goroutines'),
        })
      );
    });
  });

  describe('bookmark', () => {
    it('shows "Add bookmark" when the current state is not bookmarked', () => {
      const trail = createMockTrail({ isAddToDashboardAvailable: false, isCreateAlertAvailable: false });
      mockGetTrailFor.mockReturnValue(trail);

      const menu = new PanelMenu({ key: TOPVIEW_PANEL_MENU_KEY });
      menu.activate();

      expect(itemTexts(menu)).toContain('Add bookmark');
      expect(itemTexts(menu)).not.toContain('Remove bookmark');
    });

    it('shows "Remove bookmark" when the current state is already bookmarked', () => {
      const trail = createMockTrail({ isAddToDashboardAvailable: false, isCreateAlertAvailable: false });
      mockGetTrailFor.mockReturnValue(trail);
      userStorage.setItem(PREF_KEYS.BOOKMARKS, [{ urlValues: {}, createdAt: 1 }]);

      const menu = new PanelMenu({ key: TOPVIEW_PANEL_MENU_KEY });
      menu.activate();

      expect(itemTexts(menu)).toContain('Remove bookmark');
      expect(itemTexts(menu)).not.toContain('Add bookmark');
    });

    it('adds a bookmark, reports the interaction, and flips the label to Remove bookmark', () => {
      const trail = createMockTrail({ isAddToDashboardAvailable: false, isCreateAlertAvailable: false });
      mockGetTrailFor.mockReturnValue(trail);

      const menu = new PanelMenu({ key: TOPVIEW_PANEL_MENU_KEY });
      menu.activate();

      act(() => {
        findItem(menu, 'Add bookmark').onClick?.({} as any);
      });

      expect(mockReportExploreMetrics).toHaveBeenCalledWith('bookmark_changed', { action: 'toggled_on' });
      expect(itemTexts(menu)).toContain('Remove bookmark');
      expect(itemTexts(menu)).not.toContain('Add bookmark');

      const stored = userStorage.getItem(PREF_KEYS.BOOKMARKS) ?? [];
      expect(stored).toHaveLength(1);
      expect(stored[0].urlValues).toEqual({});
    });

    it('removes an existing bookmark, reports the interaction, and flips the label back to Add bookmark', () => {
      const trail = createMockTrail({ isAddToDashboardAvailable: false, isCreateAlertAvailable: false });
      mockGetTrailFor.mockReturnValue(trail);
      userStorage.setItem(PREF_KEYS.BOOKMARKS, [{ urlValues: {}, createdAt: 1 }]);

      const menu = new PanelMenu({ key: TOPVIEW_PANEL_MENU_KEY });
      menu.activate();

      act(() => {
        findItem(menu, 'Remove bookmark').onClick?.({} as any);
      });

      expect(mockReportExploreMetrics).toHaveBeenCalledWith('bookmark_changed', { action: 'toggled_off' });
      expect(itemTexts(menu)).toContain('Add bookmark');
      expect(itemTexts(menu)).not.toContain('Remove bookmark');

      const stored = userStorage.getItem(PREF_KEYS.BOOKMARKS) ?? [];
      expect(stored).toHaveLength(0);
    });

    it('re-checks the bookmark state at click time rather than trusting the label it was built with', () => {
      // Regression test: storage changes between build and click, with no rebuild trigger in
      // between. A fix that branches on the value captured at build time would add a duplicate
      // here instead of toggling off.
      const trail = createMockTrail({ isAddToDashboardAvailable: false, isCreateAlertAvailable: false });
      mockGetTrailFor.mockReturnValue(trail);

      const menu = new PanelMenu({ key: TOPVIEW_PANEL_MENU_KEY });
      menu.activate();

      const staleItem = findItem(menu, 'Add bookmark');

      userStorage.setItem(PREF_KEYS.BOOKMARKS, [{ urlValues: {}, createdAt: 1 }]);

      act(() => {
        staleItem.onClick?.({} as any);
      });

      expect(mockReportExploreMetrics).toHaveBeenCalledWith('bookmark_changed', { action: 'toggled_off' });

      const stored = userStorage.getItem(PREF_KEYS.BOOKMARKS) ?? [];
      expect(stored).toHaveLength(0);
    });
  });
});
