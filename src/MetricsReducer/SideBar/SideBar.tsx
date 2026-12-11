import { css, cx } from '@emotion/css';
import { availableIconsIndex, VariableHide, type GrafanaTheme2 } from '@grafana/data';
import { t } from '@grafana/i18n';
import {
  AdHocFiltersVariable,
  sceneGraph,
  SceneObjectBase,
  type AdHocFilterWithLabels,
  type SceneComponentProps,
  type SceneObjectState,
} from '@grafana/scenes';
import { IconButton, Stack, useStyles2 } from '@grafana/ui';
import React, { useEffect, useId, useRef } from 'react';

import { NULL_GROUP_BY_VALUE } from 'MetricsReducer/labels/LabelsDataSource';
import { LabelsVariable, VAR_WINGMAN_GROUP_BY } from 'MetricsReducer/labels/LabelsVariable';
import { computeMetricCategoryGroups } from 'MetricsReducer/metrics-variables/computeMetricCategoryGroups';
import { computeMetricPrefixGroups } from 'MetricsReducer/metrics-variables/computeMetricPrefixGroups';
import { computeMetricSuffixGroups } from 'MetricsReducer/metrics-variables/computeMetricSuffixGroups';
import { computeRulesGroups } from 'MetricsReducer/metrics-variables/computeRulesGroups';
import { getMetricCategoryLabel } from 'MetricsReducer/metrics-variables/metricCategories';
import { evaluateFeatureFlag } from 'shared/featureFlags/openFeature';
import { VAR_OTHER_METRIC_FILTERS } from 'shared/shared';
import { PREF_KEYS } from 'shared/user-preferences/pref-keys';
import { userStorage } from 'shared/user-preferences/userStorage';
import { embeddedTrailNamespace, getObjectValues, getTrailFor } from 'shared/utils/utils';
import { isAdHocFiltersVariable } from 'shared/utils/utils.variables';

import { reportExploreMetrics } from '../../shared/tracking/interactions';
import { BookmarksList } from './sections/BookmarksList/BookmarksList';
import { EventSectionValueChanged } from './sections/EventSectionValueChanged';
import { LabelsBrowser } from './sections/LabelsBrowser/LabelsBrowser';
import { MetricsFilterSection } from './sections/MetricsFilterSection/MetricsFilterSection';
import { RecentMetricsSection } from './sections/RecentMetricsSection/RecentMetricsSection';
import {
  SERVICE_FILTER_MORE_URL_KEY,
  SERVICE_FILTER_SECTION_KEY,
  SERVICE_FILTER_URL_KEYS,
  ServiceFilterSection,
} from './sections/ServiceFilterSection/ServiceFilterSection';
import { splitUrlValues } from './sections/ServiceFilterSection/serviceUrlValues';
import { CustomIcons, SideBarButton } from './SideBarButton';

type Section = MetricsFilterSection | ServiceFilterSection | RecentMetricsSection | LabelsBrowser | BookmarksList;

interface SideBarState extends SceneObjectState {
  sections: Section[];
  visibleSection: Section | null;
  sectionValues: Map<string, string[]>;
}

function getTranslatedSectionInfo(key: string): { title: string; description: string } {
  const sectionMap: Record<string, { title: string; description: string }> = {
    'filters-rule': {
      title: t('sidebar.section.rules-filters', 'Rules filters'),
      description: t('sidebar.section.rules-filters-description', 'Filter metrics and recording rules'),
    },
    'filters-prefix': {
      title: t('sidebar.section.prefix-filters', 'Prefix filters'),
      description: t(
        'sidebar.section.prefix-filters-description',
        'Filter metrics based on their name prefix (Prometheus namespace)'
      ),
    },
    'filters-suffix': {
      title: t('sidebar.section.suffix-filters', 'Suffix filters'),
      description: t('sidebar.section.suffix-filters-description', 'Filter metrics based on their name suffix'),
    },
    'filters-category': {
      title: t('sidebar.section.category-filters', 'Category filters'),
      description: t(
        'sidebar.section.category-filters-description',
        'Group metrics by OpenTelemetry style categories using the start of the metric name. This is a fuzzy match, so a metric can land in a category that does not fit it. Metrics such as node_, kube_ and grpc_ do not match any category and appear under Other.'
      ),
    },
    [SERVICE_FILTER_SECTION_KEY]: {
      title: t('sidebar.section.service-filters', 'Service filters'),
      description: t(
        'sidebar.section.service-filters-description',
        'Filter metrics by service. Services come from the Knowledge Graph when this stack has one that lists services of this data source, and are read from the job label otherwise. With the Knowledge Graph, you can also list the jobs that it does not list.'
      ),
    },
    'filters-recent': {
      title: t('sidebar.section.recent-metrics', 'Recent metrics filters'),
      description: t(
        'sidebar.section.recent-metrics-description',
        'Filter metrics based on when they started being ingested'
      ),
    },
    'groupby-labels': {
      title: t('sidebar.section.group-by-labels', 'Group by labels'),
      description: t('sidebar.section.group-by-labels-description', 'Group metrics by their label values'),
    },
    bookmarks: {
      title: t('sidebar.section.bookmarks', 'Bookmarks'),
      description: t('sidebar.section.bookmarks-description', 'Access your saved metrics for quick reference'),
    },
  };

  return sectionMap[key] || { title: key, description: '' };
}

export const metricFilters = {
  rule: 'filters-rule',
  prefix: 'filters-prefix',
  suffix: 'filters-suffix',
  category: 'filters-category',
  recent: 'filters-recent',
} as const;
const metricFiltersVariables = getObjectValues(metricFilters);
type MetricFiltersVariable = (typeof metricFiltersVariables)[number];

export class SideBar extends SceneObjectBase<SideBarState> {
  constructor(state: Partial<SideBarState>) {
    const sectionValues = SideBar.getSectionValuesFromUrl();

    super({
      key: 'sidebar',
      visibleSection: null,
      sections: [
        // First in the sidebar, so that users find it
        new MetricsFilterSection({
          key: 'filters-category',
          type: 'metricCategories',
          title: t('sidebar.section.category-filters', 'Category filters'),
          description: t(
            'sidebar.section.category-filters-description',
            'Group metrics by OpenTelemetry style categories using the start of the metric name. This is a fuzzy match, so a metric can land in a category that does not fit it. Metrics such as node_, kube_ and grpc_ do not match any category and appear under Other.'
          ),
          icon: 'open-telemetry',
          computeGroups: computeMetricCategoryGroups,
          active: Boolean(sectionValues.get('filters-category')?.length),
        }),
        new ServiceFilterSection({
          key: SERVICE_FILTER_SECTION_KEY,
          title: t('sidebar.section.service-filters', 'Service filters'),
          description: t(
            'sidebar.section.service-filters-description',
            'Filter metrics by service. Services come from the Knowledge Graph when this stack has one that lists services of this data source, and are read from the job label otherwise. With the Knowledge Graph, you can also list the jobs that it does not list.'
          ),
          icon: 'share-alt',
          active: Boolean(sectionValues.get(SERVICE_FILTER_SECTION_KEY)?.length),
          // A sidebar that is built again (when the user comes back from a metric) gets no URL state from Scenes, so the
          // section takes its filter back from what the URL kept
          urlSelection: sectionValues.get(SERVICE_FILTER_SECTION_KEY),
          urlShowExtras: SideBar.getServiceShowExtrasFromUrl(),
        }),
        new MetricsFilterSection({
          key: 'filters-rule',
          type: 'categories',
          title: t('sidebar.section.rules-filters', 'Rules filters'),
          description: t('sidebar.section.rules-filters-description', 'Filter metrics and recording rules'),
          icon: 'rules',
          computeGroups: computeRulesGroups,
          showHideEmpty: false,
          showSearch: false,
          active: Boolean(sectionValues.get('filters-rule')?.length),
        }),
        new MetricsFilterSection({
          key: 'filters-prefix',
          type: 'prefixes',
          title: t('sidebar.section.prefix-filters', 'Prefix filters'),
          description: t(
            'sidebar.section.prefix-filters-description',
            'Filter metrics based on their name prefix (Prometheus namespace)'
          ),
          icon: 'A_',
          computeGroups: computeMetricPrefixGroups,
          hierarchical: true,
          active: Boolean(sectionValues.get('filters-prefix')?.length),
        }),
        new MetricsFilterSection({
          key: 'filters-suffix',
          type: 'suffixes',
          title: t('sidebar.section.suffix-filters', 'Suffix filters'),
          description: t('sidebar.section.suffix-filters-description', 'Filter metrics based on their name suffix'),
          icon: '_Z',
          computeGroups: computeMetricSuffixGroups,
          active: Boolean(sectionValues.get('filters-suffix')?.length),
        }),
        new RecentMetricsSection({
          key: 'filters-recent',
          title: t('sidebar.section.recent-metrics', 'Recent metrics filters'),
          description: t(
            'sidebar.section.recent-metrics-description',
            'Filter metrics based on when they started being ingested'
          ),
          icon: 'clock-nine',
          active: Boolean(sectionValues.get('filters-recent')?.length),
        }),
        new LabelsBrowser({
          key: 'groupby-labels',
          variableName: VAR_WINGMAN_GROUP_BY,
          title: t('sidebar.section.group-by-labels', 'Group by labels'),
          description: t('sidebar.section.group-by-labels-description', 'Group metrics by their label values'),
          icon: 'groups',
        }),
        new BookmarksList({
          key: 'bookmarks',
          title: t('sidebar.section.bookmarks', 'Bookmarks'),
          description: t('sidebar.section.bookmarks-description', 'Access your saved metrics for quick reference'),
          icon: 'star',
        }),
      ],
      sectionValues,
      ...state,
    });

    this.addActivationHandler(this.onActivate.bind(this));
  }

  private onActivate() {
    const cleanupOtherMetricsVar = this.initOtherMetricsVar();

    this.subscribeToEvent(EventSectionValueChanged, (event) => {
      const { key, values } = event.payload;
      const { sectionValues } = this.state;
      const newSectionValues = new Map(sectionValues).set(key, values);
      this.setOtherMetricFilters(newSectionValues);
      this.setState({ sectionValues: newSectionValues });
    });

    // The service filter keeps its selection and the top filters consistent, whether or not its section is open.
    // It runs after the subscription above, so that the button hears of a selection that it restores or drops.
    const cleanupServiceFilter = this.state.sections
      .filter((section) => section instanceof ServiceFilterSection)
      .map((section) => section.watchFilters());

    // Open the sidebar to the most recently selected section if the "Default Open Sidebar" experiment is enabled
    if (!this.state.visibleSection?.state.key) {
      evaluateFeatureFlag('drilldown.metrics.default_open_sidebar').then((flagValue) => {
        if (flagValue === 'treatment' && !this.state.visibleSection?.state.key) {
          this.setActiveSection(userStorage.getItem(PREF_KEYS.SIDEBAR_SECTION) || 'filters-prefix');
        }
      });
    }

    return () => {
      cleanupServiceFilter.forEach((cleanup) => cleanup());
      cleanupOtherMetricsVar();
    };
  }

  private setOtherMetricFilters(sectionValues: Map<string, string[]>) {
    const otherMetricFiltersVar = sceneGraph.lookupVariable(VAR_OTHER_METRIC_FILTERS, this);
    if (!isAdHocFiltersVariable(otherMetricFiltersVar)) {
      return;
    }

    const varToTextMap: Record<MetricFiltersVariable, string> = {
      'filters-rule': t('sidebar.filter-type.rule-group', 'rule group'),
      'filters-prefix': t('sidebar.filter-type.prefix', 'prefix'),
      'filters-suffix': t('sidebar.filter-type.suffix', 'suffix'),
      'filters-category': t('sidebar.filter-type.category', 'category'),
      'filters-recent': t('sidebar.filter-type.recent', 'recent'),
    };

    const newFilters = Array.from(sectionValues.entries()).reduce<Array<AdHocFilterWithLabels<{}>>>(
      (acc, [key, value]) => {
        if (value.length && metricFiltersVariables.includes(key as MetricFiltersVariable)) {
          acc.push({
            key,
            operator: '=',
            value: value.join(', '),
            keyLabel: varToTextMap[key as MetricFiltersVariable],
          });
        }

        return acc;
      },
      []
    );

    otherMetricFiltersVar.setState({
      filters: newFilters,
      hide: newFilters.length ? VariableHide.hideLabel : VariableHide.hideVariable,
    });
  }

  /**
   * Initialize the other metrics variable and set the filters from the current sidebar selections.
   * This powers the read-only, "other metric filters" UI next to the label filters.
   * The purpose of this is to provide users with at-a-glance feedback about the current sidebar
   * selections, without needing to interact with the sidebar.
   */
  private initOtherMetricsVar() {
    const currentVariableSet = getTrailFor(this).state.$variables;
    if (!currentVariableSet) {
      return () => {};
    }

    const otherMetricFiltersVar = new AdHocFiltersVariable({
      name: VAR_OTHER_METRIC_FILTERS,
      readOnly: true,
      skipUrlSync: true,
      datasource: null,
      hide: VariableHide.hideVariable,
      layout: 'combobox',
      applyMode: 'manual',
      allowCustomValue: true,
    });

    currentVariableSet.setState({
      variables: [...currentVariableSet.state.variables, otherMetricFiltersVar],
    });

    this.setOtherMetricFilters(this.state.sectionValues);

    return () => {
      currentVariableSet.setState({
        variables: [...currentVariableSet.state.variables.filter((v) => v !== otherMetricFiltersVar)],
      });
    };
  }

  private static getSectionValuesFromUrl() {
    const urlSearchParams = new URLSearchParams(window.location.search);
    const sectionValues = new Map();

    for (const filterKey of metricFiltersVariables) {
      const values = SideBar.getValuesFromUrl(urlSearchParams, filterKey);

      // The URL stores category ids (e.g. "host-os"), but the chips and tooltips of the sidebar show labels
      sectionValues.set(
        filterKey,
        filterKey === metricFilters.category ? values.map((id) => getMetricCategoryLabel(id)) : values
      );
    }

    // The service filter has no chip next to the label filters, because its filter shows in the top bar.
    // The button still needs the selected services, for its active dot and its tooltip.
    sectionValues.set(
      SERVICE_FILTER_SECTION_KEY,
      Object.values(SERVICE_FILTER_URL_KEYS).flatMap((urlKey) =>
        SideBar.getServiceValuesFromUrl(urlSearchParams, urlKey)
      )
    );

    return sectionValues;
  }

  private static getServiceShowExtrasFromUrl() {
    const urlSearchParams = new URLSearchParams(window.location.search);
    const namespacedKey = `${embeddedTrailNamespace}-${SERVICE_FILTER_MORE_URL_KEY}`;

    return Boolean(urlSearchParams.get(namespacedKey) || urlSearchParams.get(SERVICE_FILTER_MORE_URL_KEY));
  }

  /** The service filter escapes the commas that its values contain, so it reads its URL values with its own parser */
  private static getServiceValuesFromUrl(urlSearchParams: URLSearchParams, urlKey: string) {
    const namespacedKey = `${embeddedTrailNamespace}-${urlKey}`;
    const valueFromUrl = urlSearchParams.get(namespacedKey) || urlSearchParams.get(urlKey);

    return valueFromUrl ? splitUrlValues(valueFromUrl) : [];
  }

  private static getValuesFromUrl(urlSearchParams: URLSearchParams, urlKey: string) {
    // Check for both namespaced key (for embedded mode) and raw key (for regular mode)
    const namespacedKey = `${embeddedTrailNamespace}-${urlKey}`;
    const valueFromUrl = urlSearchParams.get(namespacedKey) || urlSearchParams.get(urlKey);

    return valueFromUrl ? valueFromUrl.split(',').map((v) => v.trim()) : [];
  }

  private setActiveSection(sectionKey: string) {
    const { visibleSection, sections } = this.state;

    if (!sectionKey || sectionKey === visibleSection?.state.key) {
      // Report closing the sidebar
      reportExploreMetrics('metrics_sidebar_toggled', {
        action: 'closed',
        section: visibleSection?.state.key,
      });

      this.setState({ visibleSection: null });
      return;
    }

    // Keep track of the section that the user has most recently selected
    userStorage.setItem(PREF_KEYS.SIDEBAR_SECTION, sectionKey);

    // Report opening the sidebar with the selected section
    reportExploreMetrics('metrics_sidebar_toggled', {
      action: 'opened',
      section: sectionKey,
    });

    if (sectionKey === 'filters-prefix') {
      reportExploreMetrics('sidebar_prefix_filter_section_clicked', {});
    } else if (sectionKey === 'filters-suffix') {
      reportExploreMetrics('sidebar_suffix_filter_section_clicked', {});
    } else if (sectionKey === 'filters-category') {
      reportExploreMetrics('sidebar_category_filter_section_clicked', {});
    }

    this.setState({
      visibleSection: sections.find((section) => section.state.key === sectionKey) ?? null,
    });
  }

  public static readonly Component = ({ model }: SceneComponentProps<SideBar>) => {
    const styles = useStyles2(getStyles);
    const { sections, visibleSection, sectionValues } = model.useState();

    const labelsVariableValue = sceneGraph
      .findByKeyAndType(model, VAR_WINGMAN_GROUP_BY, LabelsVariable)
      .useState().value;

    const paneId = useId();

    // Focus management refs
    const closeButtonRef = useRef<HTMLButtonElement>(null);
    const buttonRefs = useRef<Record<string, React.RefObject<HTMLButtonElement | null>>>({});
    const lastOpenedKeyRef = useRef<string | null>(null);

    // Lazily create refs for each section button
    for (const section of sections) {
      const key = section.state.key;
      if (key && !buttonRefs.current[key]) {
        buttonRefs.current[key] = React.createRef<HTMLButtonElement>();
      }
    }

    // Move focus on open/close
    const visibleKey = visibleSection?.state.key ?? null;
    useEffect(() => {
      let rafId: number | undefined;
      if (visibleKey) {
        lastOpenedKeyRef.current = visibleKey;
        rafId = requestAnimationFrame(() => closeButtonRef.current?.focus());
      } else if (lastOpenedKeyRef.current) {
        const returnKey = lastOpenedKeyRef.current;
        rafId = requestAnimationFrame(() => buttonRefs.current[returnKey]?.current?.focus());
      }
      return () => {
        if (rafId !== undefined) {
          cancelAnimationFrame(rafId);
        }
      };
    }, [visibleKey]);

    return (
      <div className={styles.container}>
        <Stack direction="row" height="100%" gap={0}>
          <div className={styles.buttonsBar} data-testid="sidebar-buttons">
            <Stack direction="column" alignItems="center" gap={0}>
              {sections.map((section) => {
                const { key, icon: iconOrText, disabled, active } = section.state;
                const visible = visibleSection?.state.key === key;
                const translatedInfo = getTranslatedSectionInfo(key);
                let isActive;
                let tooltip;

                if (key === 'groupby-labels') {
                  isActive = Boolean(labelsVariableValue && labelsVariableValue !== NULL_GROUP_BY_VALUE);
                  tooltip = `${translatedInfo.title}: ${labelsVariableValue}`;
                } else {
                  isActive = active;
                  tooltip = sectionValues.get(key)?.length
                    ? `${translatedInfo.title}: ${sectionValues.get(key)?.join(', ')}`
                    : translatedInfo.title;
                }

                // For text-based buttons (not icons), include the visible text in the aria-label
                // to satisfy WCAG 2.5.3 Label in Name requirement
                const isTextButton = !(iconOrText in availableIconsIndex) && !CustomIcons.has(iconOrText);
                const ariaLabel = isTextButton ? `${iconOrText} - ${translatedInfo.title}` : translatedInfo.title;

                return (
                  <div
                    key={key}
                    className={cx(
                      styles.buttonContainer,
                      visible && 'visible',
                      isActive && 'active',
                      disabled && 'disabled'
                    )}
                  >
                    <SideBarButton
                      ref={buttonRefs.current[key]}
                      key={key}
                      ariaLabel={ariaLabel}
                      disabled={disabled}
                      visible={visible}
                      paneId={paneId}
                      active={isActive}
                      tooltip={tooltip}
                      onClick={() => model.setActiveSection(key)}
                      iconOrText={iconOrText}
                    />
                  </div>
                );
              })}
            </Stack>
          </div>
          {visibleSection && (
            <div id={paneId} className={styles.content} data-testid="sidebar-content">
              <IconButton
                ref={closeButtonRef}
                className={styles.closeButton}
                name="times"
                aria-label={t('sidebar.close-aria-label', 'Close')}
                tooltip={t('sidebar.close-tooltip', 'Close')}
                tooltipPlacement="top"
                onClick={() => model.setActiveSection('')}
              />
              {/* TODO: find a better way */}
              {visibleSection instanceof MetricsFilterSection && <visibleSection.Component model={visibleSection} />}
              {visibleSection instanceof ServiceFilterSection && <visibleSection.Component model={visibleSection} />}
              {visibleSection instanceof RecentMetricsSection && <visibleSection.Component model={visibleSection} />}
              {visibleSection instanceof LabelsBrowser && <visibleSection.Component model={visibleSection} />}
              {visibleSection instanceof BookmarksList && <visibleSection.Component model={visibleSection} />}
            </div>
          )}
        </Stack>
      </div>
    );
  };
}

function getStyles(theme: GrafanaTheme2) {
  return {
    container: css({
      position: 'relative',
      height: '100%',
      overflow: 'hidden',
    }),
    buttonsBar: css({
      width: '42px',
      border: `1px solid ${theme.colors.border.weak}`,
      borderRadius: theme.shape.radius.lg,
      backgroundColor: theme.colors.background.primary,
      position: 'relative',
    }),
    buttonContainer: css({
      marginTop: theme.spacing(1),
      '&::before': {
        transition: '0.5s ease',
        content: '""',
        position: 'absolute',
        left: 0,
        height: '32px',
        borderLeft: `2px solid ${theme.colors.action.selectedBorder}`,
        boxSizing: 'border-box',
        opacity: 0,
        visibility: 'hidden',
      },
      '&:hover::before': {
        opacity: 1,
        visibility: 'visible',
      },
      '&.visible::before': {
        opacity: 1,
        visibility: 'visible',
      },
      '&.disabled::before': {
        opacity: 0,
        visibility: 'hidden',
      },
      '&.active::after': {
        content: '""',
        position: 'absolute',
        right: 0,
        width: '8px',
        height: '8px',
        backgroundColor: theme.colors.action.selectedBorder,
        borderRadius: theme.shape.radius.circle,
        margin: '2px 4px 0 0',
      },
    }),
    content: css({
      width: 'calc(300px - 42px)', // we want 300px in total
      boxSizing: 'border-box',
      border: `1px solid ${theme.colors.border.weak}`,
      borderLeft: 'none',
      borderRadius: theme.shape.radius.default,
      backgroundColor: theme.colors.background.primary,
      padding: theme.spacing(1.5),
    }),
    closeButton: css({
      position: 'absolute',
      top: theme.spacing(1.5),
      right: theme.spacing(1),
    }),
  };
}
