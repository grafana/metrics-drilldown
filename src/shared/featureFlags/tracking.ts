import { featureFlagTrackingKeys, type FlagTrackingKey } from './openFeature';

import type { EvaluationDetails, FlagValue, Hook, HookContext } from '@openfeature/web-sdk';

export const TRACKED_FLAG_VALUES: Record<FlagTrackingKey, unknown> = {
  experiment_default_open_sidebar: null,
  experiment_grafana_assistant_quick_search_tab_test: null,
  experiment_sort_by_firing_alerts: null,
};

/**
 * A hook that tracks feature flag evaluations and stores the flag value in module scope.
 * This is used to report the flag value in analytics interactions.
 */
export class TrackingHook implements Hook {
  constructor() {}

  after(hookContext: HookContext, evaluationDetails: EvaluationDetails<FlagValue>): void {
    if (!featureFlagTrackingKeys[hookContext.flagKey]) {
      return;
    }

    // For tracking, all we need to do is store the flag value in module scope.
    // We'll use this value later when reporting corresponding interactions.
    TRACKED_FLAG_VALUES[featureFlagTrackingKeys[hookContext.flagKey]] = evaluationDetails.value;
  }
}

/** Include only the evaluated cohort in analytics, not host or user context. */
export function getTrackedFlagPayload(
  flagTrackingKey: FlagTrackingKey
): Partial<Record<FlagTrackingKey, unknown>> | null {
  const trackedFlagItem = TRACKED_FLAG_VALUES[flagTrackingKey];

  return trackedFlagItem == null ? null : { [flagTrackingKey]: trackedFlagItem };
}
