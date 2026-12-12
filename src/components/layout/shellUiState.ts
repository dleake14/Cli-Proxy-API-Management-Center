/**
 * Shell chrome preferences: session-scoped rail collapse and persistent More visibility.
 *
 * Session-scoped on purpose. CPAMC opens as a fixed app window on the
 * secondary display, where the label rail steals horizontal room the quota
 * cards can use, so a fresh app window starts collapsed. The operator can
 * still expand it for the life of that window (header chevron or Ctrl+B). The
 * secondary More group persists separately so the everyday rail stays compact.
 */

export type ShellUiState = {
  sidebarCollapsed?: boolean;
  moreExpanded?: boolean;
};

const SHELL_UI_STATE_KEY = 'shell.uiState';

export const readShellUiState = (): ShellUiState | null => {
  if (typeof window === 'undefined') return null;
  let sidebarCollapsed: boolean | undefined;
  let moreExpanded: boolean | undefined;
  try {
    const raw = window.sessionStorage.getItem(SHELL_UI_STATE_KEY);
    const parsed = raw ? (JSON.parse(raw) as ShellUiState) : null;
    if (parsed && typeof parsed.sidebarCollapsed === 'boolean') {
      sidebarCollapsed = parsed.sidebarCollapsed;
    }
  } catch {
    // Session storage can be unavailable independently of local storage.
  }
  try {
    const raw = window.localStorage.getItem(SHELL_UI_STATE_KEY);
    const parsed = raw ? (JSON.parse(raw) as ShellUiState) : null;
    if (parsed && typeof parsed.moreExpanded === 'boolean') {
      moreExpanded = parsed.moreExpanded;
    }
  } catch {
    // Local storage can be unavailable independently of session storage.
  }
  return { sidebarCollapsed, moreExpanded };
};

export const writeShellUiState = (state: ShellUiState) => {
  if (typeof window === 'undefined') return;
  const next = { ...readShellUiState(), ...state };
  if (typeof state.sidebarCollapsed === 'boolean') {
    try {
      window.sessionStorage.setItem(
        SHELL_UI_STATE_KEY,
        JSON.stringify({ sidebarCollapsed: next.sidebarCollapsed })
      );
    } catch {
      // Storage can be unavailable; the collapse still works for this render tree.
    }
  }
  if (typeof state.moreExpanded === 'boolean') {
    try {
      const raw = window.localStorage.getItem(SHELL_UI_STATE_KEY);
      const previous = raw ? (JSON.parse(raw) as ShellUiState) : {};
      window.localStorage.setItem(
        SHELL_UI_STATE_KEY,
        JSON.stringify({ ...previous, moreExpanded: next.moreExpanded })
      );
    } catch {
      // Storage can be unavailable; the toggle still works for this render tree.
    }
  }
};

/** App-window default: collapsed until the operator says otherwise. */
export const readSidebarCollapsedDefault = (): boolean =>
  readShellUiState()?.sidebarCollapsed ?? true;

/** Keep secondary navigation tucked away unless the operator opens it. */
export const readMoreExpandedDefault = (): boolean => readShellUiState()?.moreExpanded ?? false;
