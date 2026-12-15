import { type GrafanaTheme2 } from '@grafana/data';

export function getResponsiveBreakpoints(theme: GrafanaTheme2) {
  return theme.breakpoints.container;
}

export function getAppBackgroundColor(theme: GrafanaTheme2, embedded?: boolean): string | undefined {
  if (embedded) {
    // Embedded consumers (e.g. RCA workbench) are drawers/panels floating on top of a page, not a
    // page themselves -- their own chrome is built at the "content pane" level, not the "page" level.
    // Confirmed live in the "Visual Refresh (Dark)" theme (flag on): background.page (#090b0f) and
    // background.primary (#111419) are genuinely different colors there (unlike the pre-refresh theme,
    // where they happened to match) -- primary is the one that actually matches the host's own chrome.
    return theme.colors.background.primary;
  }

  // Standalone app route: our own component IS the page here (rendered via Grafana's <Page>), so it
  // should match the page-level token, not the content-pane one.
  return theme.flags.visualDesignRefresh ? theme.colors.background.page : theme.colors.background.canvas;
}

/**
 * Returns CSS styles for making a panel clickable with proper cursor and hover feedback.
 * Includes an invisible overlay to ensure cursor shows over entire panel area.
 */
export function getClickablePanelStyles(theme: GrafanaTheme2): string {
  return `
    position: relative;
    cursor: pointer;
    &:hover {
      background: ${theme.colors.background.secondary};
    }
    /* Invisible overlay covering entire panel - z-index ensures it's above panel content */
    &::after {
      content: '';
      position: absolute;
      inset: 0;
      cursor: inherit;
      z-index: 1;
    }
  `;
}
