export type DashboardShellApi = {
  emptyState: (title: string, body: string) => string;
  setStatus: (message: string, tone?: string) => void;
  postJson: (path: string, payload: unknown) => Promise<unknown>;
  escapeHtml: (value: string) => string;
  formatNumber: (value: number) => string;
  formatPercent: (value: number) => string;
};

export function render(container: HTMLElement, shellApi: DashboardShellApi): Promise<void>;
