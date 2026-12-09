import { locationUtil, type PanelMenuItem } from '@grafana/data';
import { t } from '@grafana/i18n';

import { type DataTrail } from 'AppDataTrail/DataTrail';
import { createAppUrl } from 'extensions/links';

import { displaySuccess } from '../../../MetricsReducer/helpers/displayStatus';
import { reportExploreMetrics } from '../../../shared/tracking/interactions';
import { getUrlForTrail } from '../../../shared/utils/utils';

export class CopyUrlAction {
  static create(trail: DataTrail): PanelMenuItem {
    return {
      text: t('panel-menu.action.copy-url', 'Copy URL'),
      iconClassName: 'copy',
      onClick: () => {
        if (navigator.clipboard) {
          reportExploreMetrics('selected_metric_action_clicked', { action: 'share_url' });
          const path = locationUtil.assureBaseUrl(createAppUrl(getUrlForTrail(trail)));
          navigator.clipboard.writeText(new URL(path, window.location.origin).href);
          displaySuccess([t('panel-menu.action.copy-url-success', 'URL copied to clipboard')]);
        }
      },
    };
  }
}
