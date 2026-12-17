import { toIconName, type PanelMenuItem } from '@grafana/data';
import { sceneGraph, VizPanel, type SceneObject } from '@grafana/scenes';

import { EventOpenAddToNotebook } from 'shared/GmdVizPanel/components/addToNotebook/EventOpenAddToNotebook';
import {
  buildNotebookCapture,
  canAddToNotebook,
  canCapturePanel,
  getAddToNotebookLabel,
} from 'shared/GmdVizPanel/components/addToNotebook/notebookCapture';
import { getTrailFor } from 'shared/utils/utils';

export class AddToNotebookAction {
  static create(panelMenuInstance: SceneObject): PanelMenuItem | undefined {
    const trail = getTrailFor(panelMenuInstance);
    if (!trail.state.isAddToNotebookAvailable) {
      return undefined;
    }

    const vizPanel = sceneGraph.getAncestor(panelMenuInstance, VizPanel);
    if (!canCapturePanel(vizPanel)) {
      return undefined;
    }

    return {
      text: getAddToNotebookLabel(),
      iconClassName: toIconName('gf-notebook') ?? 'book',
      onClick: () => {
        if (!trail.state.isAddToNotebookAvailable || !canAddToNotebook()) {
          return;
        }
        const capture = buildNotebookCapture(vizPanel);
        if (capture) {
          panelMenuInstance.publishEvent(new EventOpenAddToNotebook(capture), true);
        }
      },
    };
  }
}
