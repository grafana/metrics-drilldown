import { getDataSourceInstanceSettings } from '@grafana/plugin-compat/datasources';
import { type PromQuery } from '@grafana/prometheus';
import { usePluginComponent } from '@grafana/runtime';
import { sceneGraph, type SceneTimeRange } from '@grafana/scenes';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';

import { type DataTrail } from 'AppDataTrail/DataTrail';
import { type MetricsDrilldownDataSourceVariable } from 'AppDataTrail/MetricsDrilldownDataSourceVariable';
import { buildNavigateToMetricsParams, createAppUrl, createPromURLObject, parsePromQLQuery } from 'extensions/links';

import { LoadQueryScene } from './LoadQueryScene';
import { useHasSavedQueries, useIsQueryLibrarySupported } from './savedQuery';

jest.mock('./savedQuery');
jest.mock('./LoadQueryModal', () => ({
  LoadQueryModal: ({ onClose }: { onClose(): void }) => (
    <div data-testid="load-query-modal">
      Saved queries
      <button aria-label="Close" onClick={onClose}>
        Close
      </button>
    </div>
  ),
}));
jest.mock('@grafana/runtime');
jest.mock('extensions/links');

const mockUseHasSavedQueries = jest.mocked(useHasSavedQueries);

jest.mock('@grafana/plugin-compat/datasources', () => ({ getDataSourceInstanceSettings: jest.fn() }));
const getDataSourceInstanceSettingsMock = jest.mocked(getDataSourceInstanceSettings);

function FakeExposedComponent({ onSelectQuery }: Readonly<{ onSelectQuery(query: PromQuery): void }>) {
  return (
    <div>
      <button
        onClick={() => {
          onSelectQuery({
            refId: 'A',
            datasource: {
              type: 'prometheus',
              uid: 'test-ds',
            },
            expr: 'http_requests_total{method="GET"}',
          });
        }}
      >
        Select
      </button>
    </div>
  );
}

describe('LoadQueryScene', () => {
  beforeEach(() => {
    jest.clearAllMocks();

    getDataSourceInstanceSettingsMock.mockResolvedValue({ name: 'Test Datasource' } as any);

    jest.spyOn(sceneGraph, 'findByKeyAndType').mockReturnValue({
      getValue: () => 'test-datasource-uid',
      subscribeToState: jest.fn(),
      state: {
        text: 'test-datasource-uid',
      },
    } as unknown as MetricsDrilldownDataSourceVariable);

    jest.spyOn(sceneGraph, 'getAncestor').mockReturnValue({
      state: {
        embedded: false,
      },
    } as unknown as DataTrail);

    jest.spyOn(sceneGraph, 'getTimeRange').mockReturnValue({
      state: { value: { from: 'now-1h', to: 'now', raw: { from: 'now-1h', to: 'now' } } },
    } as unknown as SceneTimeRange);

    jest.mocked(parsePromQLQuery).mockReturnValue({
      metric: 'http_requests_total',
      labels: [{ label: 'method', op: '=', value: 'GET' }],
      hasErrors: false,
      errors: [],
    });
    jest.mocked(createPromURLObject).mockReturnValue({});
    jest.mocked(buildNavigateToMetricsParams).mockReturnValue(new URLSearchParams());
    jest.mocked(createAppUrl).mockReturnValue('/a/grafana-metricsdrilldown-app/drilldown');

    jest.mocked(usePluginComponent).mockReturnValue({ component: undefined, isLoading: false });
    jest.mocked(useIsQueryLibrarySupported).mockReturnValue(false);
  });

  test('Disables button when there are no saved queries', async () => {
    mockUseHasSavedQueries.mockReturnValue(false);

    const scene = new LoadQueryScene();
    render(<scene.Component model={scene} />);

    await waitFor(() => expect(getDataSourceInstanceSettingsMock).toHaveBeenCalled());

    const button = screen.getByRole('button');
    expect(button).toBeDisabled();
  });

  test('Enables button when there are saved queries', async () => {
    mockUseHasSavedQueries.mockReturnValue(true);

    const scene = new LoadQueryScene();
    render(<scene.Component model={scene} />);

    await waitFor(() => expect(getDataSourceInstanceSettingsMock).toHaveBeenCalled());

    const button = screen.getByRole('button');
    expect(button).not.toBeDisabled();
  });

  test('Opens modal when button is clicked', async () => {
    mockUseHasSavedQueries.mockReturnValue(true);

    const scene = new LoadQueryScene();
    render(<scene.Component model={scene} />);

    await waitFor(() => expect(getDataSourceInstanceSettingsMock).toHaveBeenCalled());

    expect(screen.queryByText('Saved queries')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button'));

    expect(screen.getByText('Saved queries')).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('Close'));

    expect(screen.queryByText('Saved queries')).not.toBeInTheDocument();
  });

  test('Returns null when the scene is embedded', async () => {
    jest.spyOn(sceneGraph, 'getAncestor').mockReturnValue({
      state: { embedded: true },
    } as unknown as DataTrail);

    const scene = new LoadQueryScene();
    const { container } = render(<scene.Component model={scene} />);

    await waitFor(() => expect(getDataSourceInstanceSettingsMock).toHaveBeenCalled());

    expect(container.firstChild).toBeNull();
  });

  test.each([true, false])('hides local load when the library component is missing (loading=%s)', async (isLoading) => {
    jest.mocked(useIsQueryLibrarySupported).mockReturnValue(true);
    jest.mocked(usePluginComponent).mockReturnValue({ component: undefined, isLoading });
    const scene = new LoadQueryScene();
    render(<scene.Component model={scene} />);
    await waitFor(() => expect(getDataSourceInstanceSettingsMock).toHaveBeenCalled());
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  test('Uses the exposed component if available', async () => {
    const component = () => <div>Exposed component</div>;
    jest.mocked(useIsQueryLibrarySupported).mockReturnValue(true);
    jest.mocked(usePluginComponent).mockReturnValue({ component, isLoading: false });

    const scene = new LoadQueryScene();
    render(<scene.Component model={scene} />);

    await waitFor(() => expect(getDataSourceInstanceSettingsMock).toHaveBeenCalled());

    expect(screen.getByText('Exposed component')).toBeInTheDocument();
  });

  describe('Loading a query', () => {
    beforeEach(() => {
      jest.mocked(parsePromQLQuery).mockClear();
      jest.mocked(useIsQueryLibrarySupported).mockReturnValue(true);
      // @ts-expect-error FakeExposedComponent has different shape
      jest.mocked(usePluginComponent).mockReturnValue({ component: FakeExposedComponent, isLoading: false });
      mockUseHasSavedQueries.mockReturnValue(true);
    });

    test('Parses the query and navigates when a query is selected', async () => {
      const scene = new LoadQueryScene();
      render(<scene.Component model={scene} />);

      await waitFor(() => expect(getDataSourceInstanceSettingsMock).toHaveBeenCalled());

      fireEvent.click(screen.getByText('Select'));

      expect(parsePromQLQuery).toHaveBeenCalledWith('http_requests_total{method="GET"}');
      expect(createPromURLObject).toHaveBeenCalledWith(
        'test-ds',
        expect.any(Array),
        'http_requests_total',
        'now-1h',
        'now'
      );
    });

    test('Uses absolute time range when available', async () => {
      jest.spyOn(sceneGraph, 'getTimeRange').mockReturnValue({
        state: {
          value: {
            from: '2026-02-05T11:26:55.860Z',
            to: '2026-02-05T11:31:55.860Z',
            raw: { from: '2026-02-05T11:26:55.860Z', to: '2026-02-05T11:31:55.860Z' },
          },
        },
      } as unknown as SceneTimeRange);

      const scene = new LoadQueryScene();
      render(<scene.Component model={scene} />);

      await waitFor(() => expect(getDataSourceInstanceSettingsMock).toHaveBeenCalled());

      fireEvent.click(screen.getByText('Select'));

      expect(createPromURLObject).toHaveBeenCalledWith(
        'test-ds',
        expect.any(Array),
        'http_requests_total',
        '2026-02-05T11:26:55.860Z',
        '2026-02-05T11:31:55.860Z'
      );
    });
  });
});
