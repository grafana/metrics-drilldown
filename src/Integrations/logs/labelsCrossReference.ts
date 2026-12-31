import { type AdHocVariableFilter, type TimeRange } from '@grafana/data';
import { getDataSourceInstance } from '@grafana/plugin-compat/datasources';
import { sceneGraph, type SceneObject } from '@grafana/scenes';
import { escapeRegExp } from 'lodash';

import { getServiceFromJob } from '../../MetricsReducer/SideBar/sections/ServiceFilterSection/serviceMatchers';
import { VAR_FILTERS } from '../../shared/shared';
import { getTrailFor } from '../../shared/utils/utils';
import { getDataSourceFetcher } from '../../shared/utils/utils.datasource';
import { escapePromQLString } from '../../shared/utils/utils.queries';
import { isAdHocFiltersVariable } from '../../shared/utils/utils.variables';
import { createMetricsLogsConnector, type FoundLokiDataSource } from './base';

const knownLabelNameDiscrepancies = {
  job: 'service_name', // `service.name` is `job` in Mimir and `service_name` in Loki
  instance: 'service_instance_id', // `service.instance.id` is `instance` in Mimir and `service_instance_id` in Loki
  'service.namespace': 'service_namespace', // `service.namespace` is `service_namespace` in Loki
} as const;

function isLabelNameThatShouldBeReplaced(x: string): x is keyof typeof knownLabelNameDiscrepancies {
  return x in knownLabelNameDiscrepancies;
}

function replaceKnownLabelNames(labelName: string): string {
  if (isLabelNameThatShouldBeReplaced(labelName)) {
    return knownLabelNameDiscrepancies[labelName];
  }

  return labelName;
}

/**
 * One token of a regex that is a plain alternation of literal values, as the sidebar service filter writes it: a quote
 * written as `\x22`, a metacharacter escaped with a backslash, the `|` separator, or any other character.
 */
const LITERAL_REGEX_TOKEN = /(\\x22)|\\([\\^$.*+?()[\]{}|])|(\|)|([^\\^$.*+?()[\]{}|])/g;

/**
 * Returns the literal values of a regex that is only an alternation of literals, or null when the regex holds anything
 * else (an unescaped metacharacter, another escape sequence, an empty alternative), because such a regex cannot be
 * rewritten without changing what it matches.
 */
function parseLiteralAlternatives(regex: string): string[] | null {
  const alternatives = [''];
  let consumed = 0;

  for (const match of regex.matchAll(LITERAL_REGEX_TOKEN)) {
    if (match.index !== consumed) {
      return null;
    }

    consumed += match[0].length;
    const [, quote, escaped, separator, literal] = match;

    if (separator) {
      alternatives.push('');
    } else {
      alternatives[alternatives.length - 1] += quote ? '"' : escaped || literal;
    }
  }

  return consumed === regex.length && alternatives.every(Boolean) ? alternatives : null;
}

/**
 * Prometheus with OpenTelemetry sets `job` to `<service.namespace>/<service.name>`. Loki data sources differ: some keep
 * the same `<service.namespace>/<service.name>` in `service_name` (logs collected from pods), others keep only the
 * service name there and the namespace in `service_namespace` (logs sent over OTLP). One selector matches both forms,
 * so `ns/sv` becomes the regex `ns/sv|sv`, for every operator.
 *
 * - For `!=` and `!~` this excludes the plain name in every namespace, which is wider than the metric filter.
 * - A job without a namespace keeps its operator and value.
 * - A regex that is not a plain alternation of literals is left as it is.
 */
function toLokiFilter(filter: AdHocVariableFilter): { operator: string; value: string } {
  const { key, operator, value } = filter;
  const unchanged = { operator, value };

  if (key !== 'job' || !['=', '!=', '=~', '!~'].includes(operator)) {
    return unchanged;
  }

  const isRegex = operator === '=~' || operator === '!~';
  const jobs = isRegex ? parseLiteralAlternatives(value) : [value];
  if (!jobs) {
    return unchanged;
  }

  const names = [...new Set(jobs.flatMap((job) => [job, getServiceFromJob(job)]))];
  if (!isRegex && names.length === 1) {
    // A job without a namespace: the equality matcher already matches both forms
    return unchanged;
  }

  return {
    operator: operator.startsWith('!') ? '!~' : '=~',
    value: names.map(escapeRegExp).join('|'),
  };
}

/**
 * Checks if a Loki data source has labels matching the current filters
 */
async function hasMatchingLabels(datasourceUid: string, filters: AdHocVariableFilter[], timeRange?: TimeRange) {
  const ds = await getDataSourceInstance(datasourceUid);

  // Get all available label keys for this data source
  const labelKeys = await ds.getTagKeys?.({
    timeRange,
    filters: filters.map(({ key, operator, value }) => ({
      key: replaceKnownLabelNames(key),
      operator,
      value,
    })),
  });

  if (!Array.isArray(labelKeys)) {
    return false;
  }

  const availableLabels = new Set(labelKeys.map((key) => key.text));

  // Early return if none of our filter labels exist in this data source
  const mappedFilterLabels = filters.map((f) => replaceKnownLabelNames(f.key));
  const hasRequiredLabels = mappedFilterLabels.every((label) => availableLabels.has(label));
  if (!hasRequiredLabels) {
    return false;
  }

  // Check if each filter's value exists for its label
  const results = await Promise.all(
    filters.map(async (filter) => {
      const lokiLabelName = replaceKnownLabelNames(filter.key);
      const values = await ds.getTagValues?.({
        key: lokiLabelName,
        timeRange,
        filters,
      });

      if (!Array.isArray(values)) {
        return false;
      }

      return values.some((v) => v.text === filter.value);
    })
  );

  // If any of the filters have no matching values, return false
  return results.every(Boolean);
}

export const createLabelsCrossReferenceConnector = (scene: SceneObject) => {
  // In this connector, conditions have been met for related logs when label filters have been applied
  let conditionsMetForRelatedLogs = false;

  return createMetricsLogsConnector({
    name: 'labelsCrossReference',
    checkConditionsMetForRelatedLogs: () => conditionsMetForRelatedLogs,
    async getDataSources(): Promise<FoundLokiDataSource[]> {
      const trail = getTrailFor(scene);
      const filtersVariable = sceneGraph.lookupVariable(VAR_FILTERS, trail);

      if (!isAdHocFiltersVariable(filtersVariable) || !filtersVariable.state.filters.length) {
        conditionsMetForRelatedLogs = false;
        return [];
      }

      conditionsMetForRelatedLogs = true;
      const filters = filtersVariable.state.filters.map(({ key, operator, value }) => ({ key, operator, value }));

      // Get current time range if available
      const timeRange = scene.state.$timeRange?.state.value;

      const lokiDataSources = await getDataSourceFetcher().getHealthyDataSources('loki');
      const results = await Promise.all(
        lokiDataSources.map(async ({ uid, name }) => {
          const hasLabels = await hasMatchingLabels(uid, filters, timeRange);
          return hasLabels ? { uid, name } : null;
        })
      );

      return results.filter((ds): ds is FoundLokiDataSource => ds !== null);
    },
    getLokiQueryExpr(): string {
      const trail = getTrailFor(scene);
      const filtersVariable = sceneGraph.lookupVariable(VAR_FILTERS, trail);

      if (!isAdHocFiltersVariable(filtersVariable) || !filtersVariable.state.filters.length) {
        return '';
      }

      // The value sits inside a double-quoted LogQL string, so backslashes and quotes must be escaped
      const labelValuePairs = filtersVariable.state.filters.map((filter) => {
        const { operator, value } = toLokiFilter(filter);
        return `${replaceKnownLabelNames(filter.key)}${operator}"${escapePromQLString(value)}"`;
      });

      return `{${labelValuePairs.join(',')}}`; // e.g. `{environment="dev",region="us-west-1"}`
    },
  });
};
