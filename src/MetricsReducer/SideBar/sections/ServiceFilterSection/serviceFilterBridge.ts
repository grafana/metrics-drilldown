import { type AdHocFiltersVariable, type AdHocFilterWithLabels } from '@grafana/scenes';

import { buildServiceFilter } from './serviceMatchers';

/**
 * Marks the filter that the sidebar writes into the top filters (VAR_FILTERS), so that the sidebar only ever replaces
 * or removes its own filter and never one that the user typed in the top bar for the same label.
 */
export const SERVICE_FILTER_SOURCE = 'sidebar-service';

/** What the sidebar keeps on its filter: the marker, and the data source that the selected services belong to */
export interface ManagedFilterMeta {
  source: typeof SERVICE_FILTER_SOURCE;
  dataSource?: string;
}

function getMeta(filter: AdHocFilterWithLabels): Partial<ManagedFilterMeta> | undefined {
  // The variable types the meta of its filters as `{}`
  return filter.meta;
}

function isManagedFilter(filter: AdHocFilterWithLabels, key: string) {
  return filter.key === key && getMeta(filter)?.source === SERVICE_FILTER_SOURCE;
}

/** The same filter, no longer owned by the sidebar */
function withoutMarker(filter: AdHocFilterWithLabels): AdHocFilterWithLabels {
  const released = { ...filter };
  delete released.meta;

  return released;
}

function buildMeta(dataSource: string | undefined): ManagedFilterMeta {
  return dataSource ? { source: SERVICE_FILTER_SOURCE, dataSource } : { source: SERVICE_FILTER_SOURCE };
}

/**
 * Returns the managed filter of the given key, with the data source that it was written for. The marker lives only in
 * memory, so after a reload no filter is managed until the sidebar adopts it again.
 */
export function getManagedServiceFilter(variable: AdHocFiltersVariable, key: string) {
  const filter = variable.state.filters.find((f) => isManagedFilter(f, key));

  return filter ? { filter, dataSource: getMeta(filter)?.dataSource } : undefined;
}

/**
 * Returns the filters without the managed filter of the given key, e.g. to list the services that match the other
 * filters without shrinking the list to the services that are already selected.
 */
export function getFiltersWithoutManagedFilter(filters: AdHocFilterWithLabels[], key: string) {
  return filters.filter((filter) => !isManagedFilter(filter, key));
}

/**
 * Writes the selected values as one managed filter in the variable, in place of the previous managed filter for the
 * same key. An empty selection removes the managed filter. Filters that the sidebar did not write are never changed.
 * The variable is left untouched when the filter would not change, so that no query is refetched for nothing.
 */
export function setManagedServiceFilter(
  variable: AdHocFiltersVariable,
  key: string,
  values: string[],
  dataSource?: string
) {
  const { filters } = variable.state;
  const built = buildServiceFilter(key, values);
  const index = filters.findIndex((filter) => isManagedFilter(filter, key));

  if (!built) {
    if (index !== -1) {
      variable.setState({ filters: filters.filter((filter) => !isManagedFilter(filter, key)) });
    }
    return;
  }

  const managedFilter: AdHocFilterWithLabels = { ...built, meta: buildMeta(dataSource) };

  if (index === -1) {
    variable.setState({ filters: [...filters, managedFilter] });
    return;
  }

  const current = filters[index];

  if (
    current.operator === managedFilter.operator &&
    current.value === managedFilter.value &&
    getMeta(current)?.dataSource === dataSource
  ) {
    return;
  }

  variable.setState({ filters: filters.map((filter, i) => (i === index ? managedFilter : filter)) });
}

export function removeManagedServiceFilter(variable: AdHocFiltersVariable, key: string) {
  setManagedServiceFilter(variable, key, []);
}

/**
 * Turns the managed filter of the given key into a plain filter that the sidebar no longer owns, and keeps it in the
 * top filters as it is. The filter editor of the top bar keeps the marker when the user edits the value or the operator
 * of a filter, so an edited filter would otherwise stay marked and still narrow the queries after the sidebar let go of it.
 */
export function releaseManagedServiceFilter(variable: AdHocFiltersVariable, key: string) {
  const { filters } = variable.state;

  if (!filters.some((filter) => isManagedFilter(filter, key))) {
    return;
  }

  variable.setState({
    filters: filters.map((filter) => (isManagedFilter(filter, key) ? withoutMarker(filter) : filter)),
  });
}

/**
 * Tells whether the variable still holds the managed filter that the selected values would produce.
 * It is false when the user deleted or edited the filter in the top bar, and when something cleared the filters
 * (e.g. switching to a binary query), in which case the sidebar must drop its selection.
 */
export function isServiceSelectionApplied(variable: AdHocFiltersVariable, key: string, values: string[]) {
  const built = buildServiceFilter(key, values);

  if (!built) {
    return false;
  }

  return variable.state.filters.some(
    (filter) => isManagedFilter(filter, key) && filter.operator === built.operator && filter.value === built.value
  );
}

/**
 * Marks an existing filter as managed when it equals the filter that the saved selection would produce.
 * The URL sync of the filters variable keeps only the key, operator and value of a filter, so the marker is lost on
 * reload and the sidebar claims the filter again from its own saved selection. A filter that the user typed with the
 * exact same key, operator and value has the same effect on every query, so claiming it changes no result.
 * Any other managed filter of the key is released, e.g. a managed filter that the user edited in the top bar, so that
 * the sidebar manages only the filter of its selection and clearing the selection never deletes the user's filter.
 * Returns true when the selection is applied by a managed filter after the call.
 */
export function adoptServiceFilter(variable: AdHocFiltersVariable, key: string, values: string[], dataSource?: string) {
  const built = buildServiceFilter(key, values);

  if (!built) {
    return false;
  }

  const { filters } = variable.state;
  const matches = (filter: AdHocFilterWithLabels) =>
    filter.key === key && filter.operator === built.operator && filter.value === built.value;
  const managedIndex = filters.findIndex((filter) => isManagedFilter(filter, key) && matches(filter));
  const index =
    managedIndex !== -1
      ? managedIndex
      : filters.findIndex((filter) => !isManagedFilter(filter, key) && matches(filter));

  if (index === -1) {
    return false;
  }

  const hasOtherManaged = filters.some((filter, i) => i !== index && isManagedFilter(filter, key));

  if (managedIndex !== -1 && !hasOtherManaged) {
    return true;
  }

  variable.setState({
    filters: filters.map((filter, i) => {
      if (i === index) {
        return managedIndex !== -1 ? filter : { ...filter, meta: buildMeta(dataSource) };
      }

      return isManagedFilter(filter, key) ? withoutMarker(filter) : filter;
    }),
  });

  return true;
}
