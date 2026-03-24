export type WeightViewData = {
  profiles?: Record<string, Record<string, number>>;
  driftFromDefaults?: Record<string, Record<string, number>>;
};

export function buildWeightDriftMarkupForTest(data: WeightViewData): string;
export function render(container: HTMLElement, shellApi: unknown): Promise<void>;
