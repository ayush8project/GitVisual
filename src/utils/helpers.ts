import * as vscode from 'vscode';

/** Date rendering mode mirrored from the `gitvisual.dateFormat` setting. */
export type DateFormat = 'relative' | 'short' | 'iso';

/** Reads the user-configured date format. */
export function getDateFormat(): DateFormat {
  return vscode.workspace
    .getConfiguration('gitvisual')
    .get<DateFormat>('dateFormat', 'relative');
}

/**
 * Formats a millisecond timestamp according to the requested mode.
 */
export function formatDate(ms: number, mode: DateFormat = getDateFormat()): string {
  const date = new Date(ms);
  switch (mode) {
    case 'iso':
      return date.toISOString();
    case 'short':
      return date.toLocaleDateString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      });
    case 'relative':
    default:
      return formatRelative(ms);
  }
}

/** Human-friendly "2 days ago" style formatting. */
export function formatRelative(ms: number, now: number = Date.now()): string {
  const seconds = Math.round((now - ms) / 1000);
  if (seconds < 0) {
    return 'in the future';
  }
  const units: [number, string][] = [
    [60, 'second'],
    [60, 'minute'],
    [24, 'hour'],
    [7, 'day'],
    [4.34524, 'week'],
    [12, 'month'],
    [Number.POSITIVE_INFINITY, 'year'],
  ];

  let value = seconds;
  let unit = 'second';
  for (const [size, label] of units) {
    if (value < size) {
      unit = label;
      break;
    }
    value = value / size;
    unit = label;
  }
  const rounded = Math.floor(value);
  if (unit === 'second' && rounded < 10) {
    return 'just now';
  }
  return `${rounded} ${unit}${rounded === 1 ? '' : 's'} ago`;
}

/**
 * Expands a blame template such as
 * `${author} • ${date} • ${message}` against the provided fields.
 */
export function applyBlameTemplate(
  template: string,
  fields: { author: string; date: string; message: string; hash: string },
): string {
  return template
    .replace(/\$\{author\}/g, fields.author)
    .replace(/\$\{date\}/g, fields.date)
    .replace(/\$\{message\}/g, fields.message)
    .replace(/\$\{hash\}/g, fields.hash);
}

/** Generates a cryptographically-weak nonce suitable for webview CSP. */
export function getNonce(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let text = '';
  for (let i = 0; i < 32; i++) {
    text += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return text;
}

/** Truncates a string for compact display, appending an ellipsis. */
export function truncate(value: string, max: number): string {
  if (value.length <= max) {
    return value;
  }
  return value.slice(0, Math.max(0, max - 1)) + '…';
}

/** Escapes HTML-significant characters. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
