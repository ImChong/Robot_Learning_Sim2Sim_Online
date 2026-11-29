/**
 * Minimal pure-JS XML parser and serializer (no DOM dependency so it runs in Node tests and browsers).
 */

const ENTITY_MAP = {
  '&lt;': '<',
  '&gt;': '>',
  '&amp;': '&',
  '&quot;': '"',
  '&apos;': "'"
};

export function decodeXmlEntities(text) {
  if (!text || !text.includes('&')) {
    return text ?? '';
  }
  return text.replace(/&(lt|gt|amp|quot|apos);|&#(\d+);|&#x([0-9a-fA-F]+);/g, (m, named, dec, hex) => {
    if (named) return ENTITY_MAP[m] ?? m;
    if (dec) return String.fromCodePoint(Number.parseInt(dec, 10));
    if (hex) return String.fromCodePoint(Number.parseInt(hex, 16));
    return m;
  });
}

export function escapeXmlAttr(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function escapeXmlText(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function parseAttributes(rawAttrs) {
  const attrs = Object.create(null);
  if (!rawAttrs) {
    return attrs;
  }
  const attrRe = /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let match;
  while ((match = attrRe.exec(rawAttrs)) !== null) {
    const key = match[1];
    const val = match[2] !== undefined ? match[2] : (match[3] ?? '');
    attrs[key] = decodeXmlEntities(val);
  }
  return attrs;
}

export function parseXmlDocument(xmlText) {
  if (typeof xmlText !== 'string' || !xmlText.trim()) {
    throw new Error('XML input is empty');
  }
  const root = { tag: '#document', attrs: Object.create(null), children: [], text: '' };
  const stack = [root];
  let pos = 0;
  const len = xmlText.length;

  while (pos < len) {
    const lt = xmlText.indexOf('<', pos);
    if (lt < 0) {
      const tail = xmlText.slice(pos).trim();
      if (tail) {
        stack[stack.length - 1].text += decodeXmlEntities(tail);
      }
      break;
    }
    if (lt > pos) {
      const chunk = xmlText.slice(pos, lt).trim();
      if (chunk) {
        stack[stack.length - 1].text += decodeXmlEntities(chunk);
      }
    }

    if (xmlText.startsWith('<!--', lt)) {
      const end = xmlText.indexOf('-->', lt + 4);
      if (end < 0) {
        throw new Error('Unclosed XML comment');
      }
      pos = end + 3;
      continue;
    }

    if (xmlText.startsWith('<![CDATA[', lt)) {
      const end = xmlText.indexOf(']]>', lt + 9);
      if (end < 0) {
        throw new Error('Unclosed CDATA section');
      }
      stack[stack.length - 1].text += xmlText.slice(lt + 9, end);
      pos = end + 3;
      continue;
    }

    if (xmlText.startsWith('<?', lt)) {
      const end = xmlText.indexOf('?>', lt + 2);
      if (end < 0) {
        throw new Error('Unclosed XML processing instruction');
      }
      pos = end + 2;
      continue;
    }

    if (xmlText.startsWith('<!', lt)) {
      const end = xmlText.indexOf('>', lt + 2);
      if (end < 0) {
        throw new Error('Unclosed XML declaration');
      }
      pos = end + 1;
      continue;
    }

    // Find tag end '>' respecting quotes
    let inQuote = null;
    let gt = -1;
    for (let i = lt + 1; i < len; i++) {
      const ch = xmlText[i];
      if (inQuote) {
        if (ch === inQuote) {
          inQuote = null;
        }
      } else if (ch === '"' || ch === "'") {
        inQuote = ch;
      } else if (ch === '>') {
        gt = i;
        break;
      }
    }
    if (gt < 0) {
      throw new Error('Malformed XML tag: missing ">"');
    }

    const inner = xmlText.slice(lt + 1, gt).trim();
    pos = gt + 1;

    if (!inner) {
      continue;
    }

    if (inner.startsWith('/')) {
      const closingTag = inner.slice(1).trim();
      if (stack.length <= 1) {
        throw new Error(`Unexpected closing tag </${closingTag}>`);
      }
      const popped = stack.pop();
      if (popped.tag !== closingTag) {
        throw new Error(`Mismatched XML closing tag </${closingTag}> for <${popped.tag}>`);
      }
      continue;
    }

    const selfClosing = inner.endsWith('/');
    const body = selfClosing ? inner.slice(0, -1).trim() : inner;
    const spaceIdx = body.search(/\s/);
    const tag = spaceIdx < 0 ? body : body.slice(0, spaceIdx);
    const rawAttrs = spaceIdx < 0 ? '' : body.slice(spaceIdx + 1);
    const node = {
      tag,
      attrs: parseAttributes(rawAttrs),
      children: [],
      text: ''
    };
    stack[stack.length - 1].children.push(node);
    if (!selfClosing) {
      stack.push(node);
    }
  }

  if (stack.length !== 1) {
    throw new Error(`Unclosed XML tag <${stack[stack.length - 1].tag}>`);
  }
  if (root.children.length === 0) {
    throw new Error('XML document contains no root element');
  }
  return root.children[0];
}

export function findChild(node, tag) {
  return node?.children?.find((c) => c.tag === tag) ?? null;
}

export function findChildren(node, tag) {
  return node?.children?.filter((c) => c.tag === tag) ?? [];
}

export function walkElements(node, visitor) {
  if (!node) {
    return;
  }
  visitor(node);
  if (Array.isArray(node.children)) {
    for (const child of node.children) {
      walkElements(child, visitor);
    }
  }
}

export function createElement(tag, attrs = {}, children = [], text = '') {
  const cleanAttrs = Object.create(null);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined && v !== null) {
      cleanAttrs[k] = String(v);
    }
  }
  return { tag, attrs: cleanAttrs, children: children.slice(), text };
}

export function cloneElement(node) {
  if (!node) {
    return null;
  }
  const attrs = Object.create(null);
  for (const [k, v] of Object.entries(node.attrs ?? {})) {
    attrs[k] = v;
  }
  return {
    tag: node.tag,
    attrs,
    children: (node.children ?? []).map(cloneElement),
    text: node.text ?? ''
  };
}

export function serializeXml(node, indent = 0) {
  const pad = '  '.repeat(indent);
  const attrPairs = Object.entries(node.attrs ?? {})
    .filter(([, v]) => v !== undefined && v !== null)
    .map(([k, v]) => `${k}="${escapeXmlAttr(v)}"`);
  const attrStr = attrPairs.length > 0 ? ` ${attrPairs.join(' ')}` : '';
  const hasChildren = Array.isArray(node.children) && node.children.length > 0;
  const text = (node.text ?? '').trim();

  if (!hasChildren && !text) {
    return `${pad}<${node.tag}${attrStr}/>`;
  }
  if (!hasChildren) {
    return `${pad}<${node.tag}${attrStr}>${escapeXmlText(text)}</${node.tag}>`;
  }
  const childLines = node.children.map((c) => serializeXml(c, indent + 1));
  return `${pad}<${node.tag}${attrStr}>\n${childLines.join('\n')}\n${pad}</${node.tag}>`;
}
