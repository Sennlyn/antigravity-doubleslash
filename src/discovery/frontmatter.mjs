/**
 * Zero-dependency JSONC parser (supports // line comments, /* block comments * /, and trailing commas)
 * and YAML frontmatter parser (supports inline, quoted, and folded/literal block scalars >-, >, |-, |).
 */

export function stripJsonCommentsAndTrailingCommas(input) {
  if (typeof input !== 'string') return '';
  let out = '';
  let inString = false;
  let escaped = false;
  let i = 0;
  const len = input.length;

  while (i < len) {
    const ch = input[i];
    const next = i + 1 < len ? input[i + 1] : '';

    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      i += 1;
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      i += 1;
      continue;
    }

    // Single-line comment
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < len && input[i] !== '\n') i += 1;
      continue;
    }

    // Multi-line comment
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < len && !(input[i] === '*' && input[i + 1] === '/')) {
        if (input[i] === '\n') out += '\n';
        i += 1;
      }
      i += 2;
      continue;
    }

    out += ch;
    i += 1;
  }

  // Strip trailing commas outside strings
  let cleaned = '';
  inString = false;
  escaped = false;
  for (let idx = 0; idx < out.length; idx += 1) {
    const ch = out[idx];
    if (inString) {
      cleaned += ch;
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      cleaned += ch;
      continue;
    }
    if (ch === ',') {
      let lookahead = idx + 1;
      while (lookahead < out.length && /\s/.test(out[lookahead])) lookahead += 1;
      if (out[lookahead] === '}' || out[lookahead] === ']') {
        continue;
      }
    }
    cleaned += ch;
  }

  return cleaned;
}

export function parseJsonc(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const cleaned = stripJsonCommentsAndTrailingCommas(raw);
  return JSON.parse(cleaned);
}

function unquoteYamlScalar(raw) {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2)
  ) {
    const inner = trimmed.slice(1, -1);
    if (trimmed.startsWith('"')) {
      return inner.replace(/\\n/g, ' ').replace(/\\"/g, '"').replace(/\\\\/g, '\\');
    }
    return inner.replace(/''/g, "'");
  }
  return trimmed;
}

export function parseSkillFrontmatter(markdown) {
  if (typeof markdown !== 'string') {
    return { attributes: {}, body: '' };
  }

  const normalized = markdown.replace(/^\uFEFF/, '');
  const fmMatch = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(normalized);
  if (!fmMatch) {
    return { attributes: {}, body: normalized };
  }

  const yamlText = fmMatch[1];
  const body = normalized.slice(fmMatch[0].length);
  const lines = yamlText.split(/\r?\n/);
  const attributes = {};

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim() || line.trim().startsWith('#')) {
      i += 1;
      continue;
    }

    const kv = /^([A-Za-z0-9_-]+)[ \t]*:[ \t]*(.*)$/.exec(line);
    if (!kv) {
      i += 1;
      continue;
    }

    const key = kv[1];
    const rest = kv[2].trim();

    // Block scalar: >, >-, |, |-
    if (rest === '>' || rest === '>-' || rest === '>+' || rest === '|' || rest === '|-' || rest === '|+') {
      const folded = rest.startsWith('>');
      const blockLines = [];
      i += 1;
      while (i < lines.length) {
        const nextLine = lines[i];
        if (nextLine.trim() === '') {
          blockLines.push('');
          i += 1;
          continue;
        }
        if (/^[ \t]+/.test(nextLine)) {
          blockLines.push(nextLine.trim());
          i += 1;
          continue;
        }
        break;
      }
      const joined = folded
        ? blockLines.filter(Boolean).join(' ')
        : blockLines.join('\n').trim();
      attributes[key] = joined;
      continue;
    }

    // Empty value followed by indented multiline continuation
    if (rest === '') {
      const contLines = [];
      let j = i + 1;
      while (j < lines.length && (/^[ \t]+\S/.test(lines[j]) || lines[j].trim() === '')) {
        if (lines[j].trim() !== '' && !lines[j].trim().startsWith('- ')) {
          contLines.push(lines[j].trim());
        } else if (lines[j].trim().startsWith('- ')) {
          break;
        }
        j += 1;
      }
      if (contLines.length > 0) {
        attributes[key] = contLines.join(' ');
        i = j;
        continue;
      }
    }

    // Inline scalar (plus optional indented wrapped plain scalar lines)
    let scalar = unquoteYamlScalar(rest);
    if (!rest.startsWith('"') && !rest.startsWith("'") && rest !== 'true' && rest !== 'false') {
      let j = i + 1;
      while (j < lines.length && /^[ \t]+[^-\s#]/.test(lines[j]) && !/^[ \t]+[A-Za-z0-9_-]+:/.test(lines[j])) {
        scalar += ' ' + lines[j].trim();
        j += 1;
      }
      i = j;
    } else {
      i += 1;
    }

    if (scalar === 'true') attributes[key] = true;
    else if (scalar === 'false') attributes[key] = false;
    else attributes[key] = scalar;
  }

  return { attributes, body };
}

export function extractConciseSummary(description, fallbackBody = '', maxLength = 1200) {
  let source = typeof description === 'string' ? description.trim() : '';
  if (!source && typeof fallbackBody === 'string') {
    const bodyLines = fallbackBody
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#') && !l.startsWith('```') && !l.startsWith('<!--') && !l.startsWith('---'));
    // Join opening paragraph lines for fuller context instead of stopping at one short line
    const paraLines = [];
    for (const line of bodyLines) {
      if (line.startsWith('|') || line.startsWith('- ') || line.startsWith('* ')) {
        if (paraLines.length > 0) break;
        continue;
      }
      paraLines.push(line.replace(/\*\*/g, '').replace(/`/g, ''));
      if (paraLines.join(' ').length >= 260) break;
    }
    source = paraLines.join(' ') || bodyLines[0] || '';
  }
  source = source.replace(/\s+/g, ' ').trim();
  if (!source) return '';
  if (source.length <= maxLength) return source;
  // Prefer cutting at a clean sentence boundary rather than mid-word
  const window = source.slice(0, maxLength);
  const lastSentenceEnd = Math.max(
    window.lastIndexOf('。'),
    window.lastIndexOf('. '),
    window.lastIndexOf('! '),
    window.lastIndexOf('? ')
  );
  if (lastSentenceEnd > maxLength * 0.5) {
    return window.slice(0, lastSentenceEnd + 1).trim();
  }
  const lastSpace = window.lastIndexOf(' ');
  if (lastSpace > maxLength * 0.7) {
    return window.slice(0, lastSpace).trimEnd() + '…';
  }
  return window.trimEnd() + '…';
}
