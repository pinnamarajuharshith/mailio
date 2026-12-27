// What a mailbox signature may contain: formatting, links, images and the table layouts that
// signature generators produce. Shared by the web app (DOMPurify, on preview, save and send) and
// the Worker (HTMLRewriter, on save), so a signature stored through the API alone is cleaned too.

export const SIGNATURE_TAGS = [
  'a', 'b', 'strong', 'i', 'em', 'u', 's', 'strike', 'small', 'big', 'sub', 'sup', 'font', 'span', 'div', 'p', 'br', 'hr',
  'blockquote', 'code', 'pre', 'ul', 'ol', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'table', 'caption', 'colgroup', 'col', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'img', 'center',
];

export const SIGNATURE_ATTRS = [
  'href', 'src', 'alt', 'title', 'width', 'height', 'color', 'bgcolor', 'face', 'size', 'align', 'valign', 'border',
  'cellpadding', 'cellspacing', 'colspan', 'rowspan', 'span', 'nowrap', 'hspace', 'vspace', 'dir', 'style',
];

// Dropped with everything inside them, not just unwrapped.
export const SIGNATURE_DROP_WITH_CONTENT = [
  'script', 'style', 'template', 'noscript', 'title', 'head', 'textarea', 'select', 'option', 'iframe', 'frame',
  'frameset', 'object', 'embed', 'applet', 'svg', 'math', 'xmp', 'noembed', 'noframes', 'plaintext',
];

// Formatting only: nothing that can lift an element out of the page flow (position, z-index)
// or load something (url(), image(), image-set()). No "&" either: the Worker sees attribute
// values with character references still encoded, and a browser decodes "u&#114l(" to "url("
// (even without the semicolon) and "&#59;" to a new declaration.
const STYLE_PROPS =
  /^(color|background(-color)?|display|float|clear|box-sizing|table-layout|font(-(family|size|weight|style|variant))?|text-(decoration|align|transform|indent)|letter-spacing|line-height|vertical-align|white-space|word-break|overflow-wrap|list-style(-type)?|(margin|padding)(-(top|right|bottom|left))?|border(-[a-z-]+)?|(min-|max-)?(width|height))$/;
const STYLE_VALUE_BAD = /url\s*\(|image(-set)?\s*\(|element\s*\(|src\s*\(|expression|javascript:|@import|\\|[<>&]/i;

export function cleanSignatureStyle(style: string): string {
  return style
    .split(';')
    .map((d) => d.trim())
    .filter((d) => {
      const colon = d.indexOf(':');
      return colon > 0 && STYLE_PROPS.test(d.slice(0, colon).trim().toLowerCase()) && !STYLE_VALUE_BAD.test(d.slice(colon + 1));
    })
    .join('; ');
}

// Browsers ignore whitespace and control characters inside a URL scheme, so check without them.
export function isSafeSignatureUrl(attr: 'href' | 'src', url: string): boolean {
  // eslint-disable-next-line no-control-regex
  const u = url.replace(/[\u0000- ]/g, '');
  return attr === 'href' ? /^(https?:|mailto:|tel:)/i.test(u) : /^(https?:|data:image\/(png|gif|jpe?g|webp);)/i.test(u);
}

const NAME_PLACEHOLDER_TEST = /\{\{\s*(?:name|senderName)\s*\}\}/i;
const NAME_PLACEHOLDER_GLOBAL = /\{\{\s*(?:name|senderName)\s*\}\}/gi;

function escapeSignatureText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function hasSignatureNamePlaceholder(signature: string): boolean {
  return NAME_PLACEHOLDER_TEST.test(signature);
}

// Replaces {{name}} / {{senderName}} placeholders with the HTML-escaped sender name.
// Uses a replacer callback so $-sequences in the name are inserted literally.
export function applySignatureName(signature: string, displayName: string): string {
  const escaped = escapeSignatureText(displayName.trim());
  return signature.replace(NAME_PLACEHOLDER_GLOBAL, () => escaped);
}

// Replaces standalone occurrences of the sender name in text nodes (outside tags, emails, and URLs)
// with {{name}}, keeping HTML attributes and links untouched.
export function replaceNameWithPlaceholder(signature: string, displayName: string): string {
  const trimmed = displayName.trim();
  if (!trimmed) return signature;
  const words = trimmed.split(/\s+/).map(escapeRegExp).join('\\s+');
  const re = new RegExp(`(?<![\\w@./:-])${words}(?![\\w@./:-])`, 'gi');
  return signature
    .split(/(<[^>]*>)/g)
    .map((part, i) => (i % 2 === 1 ? part : part.replace(re, '{{name}}')))
    .join('');
}

export interface SignatureProfile {
  mode: 'template' | 'custom';
  title?: string;
  phone?: string;
  email?: string;
  greeting?: string;
}

export interface SignatureBranding {
  companyName: string;
  website?: string | null;
  logoUrl?: string | null;
  appUrl?: string | null;
}

export function resolveSignatureLogoUrl(logoUrl?: string | null, appUrl?: string | null): string | null {
  const raw = logoUrl?.trim();
  if (!raw) return null;
  if (raw.startsWith('/') && !raw.startsWith('//') && !raw.startsWith('/\\')) {
    const base = appUrl?.trim().replace(/\/+$/, '');
    if (base && /^https:\/\//i.test(base)) return `${base}${raw}`;
    return raw;
  }
  return isSafeSignatureUrl('src', raw) ? raw : null;
}

function safeWebsiteUrl(url?: string | null): string | null {
  const raw = url?.trim();
  if (!raw) return null;
  return isSafeSignatureUrl('href', raw) && /^https?:\/\//i.test(raw) ? raw : null;
}

function formatWebsiteLabel(url: string): string {
  try {
    const u = new URL(url);
    const host = u.host;
    const path = u.pathname === '/' ? '' : u.pathname.replace(/\/$/, '');
    return `${host.startsWith('www.') ? host : `www.${host}`}${path}`;
  } catch {
    return url.replace(/^https?:\/\//i, '').replace(/\/$/, '');
  }
}

// Builds the standard two-column table signature from per-mailbox fields and admin branding.
// Every dynamic text value and URL is escaped or validated before interpolation.
export function buildSignatureHtml(params: {
  displayName: string;
  fallbackEmail: string;
  profile?: SignatureProfile | null;
  branding: SignatureBranding;
}): string {
  const profile = params.profile;
  const name = params.displayName.trim();
  const title = profile?.title?.trim() ?? '';
  // eslint-disable-next-line no-control-regex
  const email = (profile?.email?.trim() || params.fallbackEmail.trim()).replace(/[\u0000- ]/g, '');
  const phone = profile?.phone?.trim() ?? '';
  const telHref = phone.replace(/[^\d+]/g, '');
  const greeting = profile?.greeting?.trim() ?? '';
  const company = params.branding.companyName.trim();
  const website = safeWebsiteUrl(params.branding.website);
  const logo = resolveSignatureLogoUrl(params.branding.logoUrl, params.branding.appUrl);

  const greetingRow = greeting
    ? `<tr><td colspan="2" style="padding: 0 0 12px 0; font-size: 14px; color: #111111;">${escapeSignatureText(greeting)}</td></tr>`
    : '';

  const logoImg = logo
    ? `<img src="${escapeSignatureText(logo)}" alt="${escapeSignatureText(company)}" width="90" style="display: block; margin: 0 auto 8px auto; border: 0; border-radius: 8px;" />`
    : '';
  const logoBlock =
    logoImg && website
      ? `<a href="${escapeSignatureText(website)}" target="_blank" rel="noopener noreferrer" style="text-decoration: none;">${logoImg}</a>`
      : logoImg;

  const hasLeftColumn = !!(logoBlock || company);
  const leftColumn = hasLeftColumn
    ? `<td valign="middle" align="center" style="padding: 4px 20px 4px 0; border-right: 1px solid #d9d9d9; width: 175px;">${logoBlock}<div style="border-top: 1px solid #4B6E80; width: 100%; margin: 6px 0;"></div>${company ? `<div style="font-size: 9px; font-weight: 600; letter-spacing: 0.8px; color: #5f6c7b; text-transform: uppercase;">${escapeSignatureText(company)}</div>` : ''}</td>`
    : '';

  const rightLines = [
    name ? `<div style="font-size: 17px; font-weight: 700; color: #0A0C11; margin: 0 0 2px 0;">${escapeSignatureText(name)}</div>` : '',
    title ? `<div style="font-size: 13px; font-weight: 600; color: #4B6E80; margin: 0 0 10px 0;">${escapeSignatureText(title)}</div>` : '',
    email
      ? `<div style="margin: 0 0 3px 0;"><a href="mailto:${escapeSignatureText(email)}" target="_blank" rel="noopener noreferrer" style="color: #1f2937; text-decoration: none;">${escapeSignatureText(email)}</a></div>`
      : '',
    phone
      ? `<div style="margin: 0 0 3px 0;">${
          telHref
            ? `<a href="tel:${escapeSignatureText(telHref)}" target="_blank" rel="noopener noreferrer" style="color: #2563eb; text-decoration: underline;">${escapeSignatureText(phone)}</a>`
            : `<span style="color: #1f2937;">${escapeSignatureText(phone)}</span>`
        }</div>`
      : '',
    website
      ? `<div style="margin: 0;"><a href="${escapeSignatureText(website)}" target="_blank" rel="noopener noreferrer" style="color: #1f2937; text-decoration: none;">${escapeSignatureText(formatWebsiteLabel(website))}</a></div>`
      : '',
  ].join('');

  const rightPadding = hasLeftColumn ? 'padding: 4px 0 4px 20px;' : 'padding: 4px 0;';
  return `<table cellpadding="0" cellspacing="0" border="0" style="font-family: Arial, Helvetica, sans-serif; font-size: 13px; line-height: 1.4; color: #1a1a1a; border-collapse: collapse;">${greetingRow}<tr>${leftColumn}<td valign="middle" style="${rightPadding}">${rightLines}</td></tr></table>`;
}
