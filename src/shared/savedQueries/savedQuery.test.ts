import { renderHook, waitFor } from '@testing-library/react';
import { act } from 'react';

import { useHostFeatureFlag } from '../featureFlags/openFeature';
import { narrowSavedQueries } from './narrowSavedQuery';
import {
  findExistingQuery,
  SAVED_QUERIES_KEY,
  useHasSavedQueries,
  useIsQueryLibrarySupported,
  useSavedQueries,
  type SavedQuery,
} from './savedQuery';

jest.mock('../featureFlags/openFeature', () => ({ useHostFeatureFlag: jest.fn() }));

const localQueries = [
  {
    dsUid: 'ds-local-1',
    title: 'Local Query 1',
    query: 'http_requests_total{method="GET"}',
    description: 'First local query',
    timestamp: new Date('2026-01-10T00:00:00Z').getTime(),
    uid: 'local-uid-1',
  },
  {
    dsUid: 'ds-local-1',
    title: 'Local Query 2',
    query: 'http_requests_total{method="POST"}',
    description: 'Second local query',
    timestamp: new Date('2026-01-15T00:00:00Z').getTime(),
    uid: 'local-uid-2',
  },
  {
    dsUid: 'ds-local-2',
    title: 'Local Query 3',
    query: 'up{job="prometheus"}',
    description: 'Third local query',
    timestamp: new Date('2026-01-12T00:00:00Z').getTime(),
    uid: 'local-uid-3',
  },
];

beforeEach(() => {
  localStorage.setItem(SAVED_QUERIES_KEY, JSON.stringify(localQueries));
});

describe('useSavedQueries', () => {
  beforeEach(() => {
    localStorage.setItem(SAVED_QUERIES_KEY, JSON.stringify(localQueries));
  });

  test('Should load queries from localStorage', () => {
    const { result } = renderHook(() => useSavedQueries('ds-local-1'));

    expect(result.current.queries).toHaveLength(2);
    expect(result.current.queries.every((q) => q.dsUid === 'ds-local-1')).toBe(true);
  });

  test('Should save query to localStorage', async () => {
    const { result } = renderHook(() => useSavedQueries('ds-local-1'));

    const newQuery = {
      dsUid: 'ds-local-1',
      title: 'New Local Query',
      query: 'node_cpu_seconds_total{mode="idle"}',
      description: 'A new local query',
    };

    await act(async () => {
      await result.current.saveQuery(newQuery);
    });

    const stored = narrowSavedQueries(JSON.parse(localStorage.getItem(SAVED_QUERIES_KEY) || '[]'));
    expect(stored).toHaveLength(4);
    expect(stored.some((q: SavedQuery) => q.title === 'New Local Query')).toBe(true);
  });

  test('Should delete query from localStorage', async () => {
    const { result, rerender } = renderHook(() => useSavedQueries('ds-local-1'));

    expect(result.current.queries).toHaveLength(2);

    await act(async () => {
      await result.current.deleteQuery('local-uid-1');
    });
    rerender();

    await waitFor(() => {
      expect(result.current.queries).toHaveLength(1);
      expect(result.current.queries[0].uid).toBe('local-uid-2');
    });
  });

  test('should sort queries by timestamp descending', () => {
    const { result } = renderHook(() => useSavedQueries('ds-local-1'));

    expect(result.current.queries[0].title).toBe('Local Query 2'); // 2026-01-15
    expect(result.current.queries[1].title).toBe('Local Query 1'); // 2026-01-10
  });

  test('Should handle empty localStorage gracefully', () => {
    localStorage.clear();
    const { result } = renderHook(() => useSavedQueries('ds-local-1'));

    expect(result.current.queries).toHaveLength(0);
  });

  test('Should handle corrupted JSON in localStorage gracefully', () => {
    localStorage.setItem(SAVED_QUERIES_KEY, '{invalid json!!!');
    const { result } = renderHook(() => useSavedQueries('ds-local-1'));

    expect(result.current.queries).toHaveLength(0);
  });
});

describe('findExistingQuery', () => {
  test('finds an existing query', () => {
    const result = findExistingQuery(localQueries, localQueries[0].query);
    expect(result).toBeDefined();
    expect(result?.uid).toBe('local-uid-1');
  });

  test('returns undefined for non-existing query', () => {
    const result = findExistingQuery(localQueries, 'nonexistent_metric');
    expect(result).toBeUndefined();
  });
});

describe('useHasSavedQueries', () => {
  test('Checks for existing queries', () => {
    const { result } = renderHook(() => useHasSavedQueries('ds-local-1'));
    expect(result.current).toBe(true);
  });

  test('Checks for empty queries', () => {
    const { result } = renderHook(() => useHasSavedQueries('ds-local-nope'));
    expect(result.current).toBe(false);
  });
});

describe('useIsQueryLibrarySupported', () => {
  it.each([true, false])('respects the queryLibrary flag (%s)', (enabled) => {
    jest.mocked(useHostFeatureFlag).mockReturnValue(enabled);
    const { result } = renderHook(useIsQueryLibrarySupported);
    expect(result.current).toBe(enabled);
    expect(useHostFeatureFlag).toHaveBeenCalledWith('queryLibrary');
  });
});
