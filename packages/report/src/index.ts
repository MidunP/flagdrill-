import type { FlagdrillRunReport } from './types.js';

export type { FlagdrillRunReport } from './types.js';
export { renderHtmlReport } from './html.js';
export { renderMarkdownSummary, renderComparisonMarkdown } from './markdown.js';

/**
 * Serializes the run report into formatted JSON.
 */
export function renderJsonReport(report: FlagdrillRunReport): string {
  return JSON.stringify(report, null, 2);
}
