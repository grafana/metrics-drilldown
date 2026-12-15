import { locationUtil, type PanelMenuItem } from '@grafana/data';
import { t } from '@grafana/i18n';
import { copyTextToClipboard } from '@grafana/ui';

import { ensureErrorObject } from 'App/errorUtils';
import { type DataTrail } from 'AppDataTrail/DataTrail';
import { createAppUrl } from 'extensions/links';

import { displayError, displaySuccess } from '../../../MetricsReducer/helpers/displayStatus';
import { reportExploreMetrics } from '../../../shared/tracking/interactions';
import { getUrlForTrail } from '../../../shared/utils/utils';

export class CopyUrlAction {
  static create(trail: DataTrail): PanelMenuItem {
    return {
      text: t('panel-menu.action.copy-url', 'Copy URL'),
      iconClassName: 'copy',
      onClick: async () => {
        reportExploreMetrics('selected_metric_action_clicked', { action: 'share_url' });
        try {
          const path = locationUtil.assureBaseUrl(createAppUrl(getUrlForTrail(trail)));
          await copyTextToClipboard(new URL(path, window.location.origin).href);
        } catch (error) {
          const message = t('panel-menu.action.copy-url-error', 'Failed to copy URL to clipboard');
          displayError(ensureErrorObject(error, message), [message]);
          return;
        }
        displaySuccess([t('panel-menu.action.copy-url-success', 'URL copied to clipboard')]);
      },
    };
  }
}
