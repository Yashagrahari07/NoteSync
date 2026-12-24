const escapeHtml = (str) =>
  String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const isSafeAttrUrl = (url) => {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return true;
  if (trimmed.startsWith('#')) return true;
  try {
    const parsed = new URL(trimmed);
    return ['http:', 'https:', 'mailto:'].includes(parsed.protocol);
  } catch {
    return false;
  }
};

const wrapMarks = (escapedText, attrs = {}) => {
  let out = escapedText;
  if (attrs.code) out = `<code>${out}</code>`;
  if (attrs.bold) out = `<strong>${out}</strong>`;
  if (attrs.italic) out = `<em>${out}</em>`;
  if (attrs.underline) out = `<u>${out}</u>`;
  if (attrs.strike) out = `<s>${out}</s>`;
  if (attrs.link && isSafeAttrUrl(attrs.link.href)) {
    out = `<a href="${escapeHtml(attrs.link.href)}">${out}</a>`;
  }
  return out;
};

const renderXmlText = (xmlText, textParts) => {
  const delta = xmlText.toDelta();
  let html = '';
  for (const op of delta) {
    if (typeof op.insert !== 'string') continue;
    textParts.push(op.insert);
    html += wrapMarks(escapeHtml(op.insert), op.attributes);
  }
  return html;
};

const renderChildren = (node, textParts) => {
  let html = '';
  for (let i = 0; i < node.length; i++) {
    html += renderNode(node.get(i), textParts);
  }
  return html;
};

const renderNode = (node, textParts) => {
  const ctorName = node?.constructor?.name;
  if (ctorName === 'YXmlText' || ctorName === 'XmlText') {
    return renderXmlText(node, textParts);
  }
  if (typeof node?.nodeName !== 'string') {
    return '';
  }

  const name = node.nodeName;
  const attrs = node.getAttributes ? node.getAttributes() : {};

  switch (name) {
    case 'paragraph': {
      const inner = renderChildren(node, textParts);
      textParts.push('\n');
      return `<p>${inner}</p>`;
    }
    case 'heading': {
      const level = Math.min(6, Math.max(1, Number(attrs.level) || 1));
      const inner = renderChildren(node, textParts);
      textParts.push('\n');
      return `<h${level}>${inner}</h${level}>`;
    }
    case 'bulletList':
      return `<ul>${renderChildren(node, textParts)}</ul>`;
    case 'orderedList': {
      const start = Number(attrs.start);
      const startAttr = start && start !== 1 ? ` start="${start}"` : '';
      return `<ol${startAttr}>${renderChildren(node, textParts)}</ol>`;
    }
    case 'listItem': {
      const inner = renderChildren(node, textParts);
      return `<li>${inner}</li>`;
    }
    case 'blockquote':
      return `<blockquote>${renderChildren(node, textParts)}</blockquote>`;
    case 'codeBlock': {
      const lang = typeof attrs.language === 'string' && /^[a-z0-9_-]+$/i.test(attrs.language)
        ? ` class="language-${escapeHtml(attrs.language)}"`
        : '';
      const inner = renderChildren(node, textParts);
      textParts.push('\n');
      return `<pre><code${lang}>${inner}</code></pre>`;
    }
    case 'hardBreak':
      textParts.push('\n');
      return '<br>';
    case 'horizontalRule':
      textParts.push('\n');
      return '<hr>';
    case 'image': {
      const src = attrs.src;
      if (!isSafeAttrUrl(src) || String(src).trim().startsWith('mailto:')) {
        return '';
      }
      const alt = attrs.alt ? ` alt="${escapeHtml(attrs.alt)}"` : '';
      return `<img src="${escapeHtml(src)}"${alt}>`;
    }
    default:
      return renderChildren(node, textParts);
  }
};

/**
 * Project a TipTap Y.Doc's `default` XmlFragment into sanitized HTML and plain text
 * for NoteCard previews, MongoDB text search, and future RAG chunking.
 */
const projectYDoc = (doc, fragmentName = 'default') => {
  const fragment = doc.getXmlFragment(fragmentName);
  if (!fragment || fragment.length === 0) {
    return { html: '', plainText: '', isEmpty: true };
  }

  const textParts = [];
  const html = renderChildren(fragment, textParts);
  const plainText = textParts
    .join('')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  const isEmpty = !plainText && !html.includes('<img');
  return { html: isEmpty ? '' : html, plainText, isEmpty };
};

module.exports = {
  projectYDoc,
};
