import { redactSecrets } from '@flagdrill/core';
import type { FlagdrillRunReport } from './types.js';

export type { FlagdrillRunReport } from './types.js';
export { renderHtmlReport } from './html.js';
export { renderMarkdownSummary, renderComparisonMarkdown } from './markdown.js';

/**
 * Serializes the run report into formatted JSON (with secrets redacted).
 */
export function renderJsonReport(report: FlagdrillRunReport): string {
  return JSON.stringify(redactSecrets(report), null, 2);
}
