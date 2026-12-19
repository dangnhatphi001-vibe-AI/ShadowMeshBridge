// Copyright (c) 2026 vuKhang (khangvicky). MIT License.
// Minimal JSONC parser + comment/format-preserving editor (no dependencies).
// The universal installer edits existing MCP config files (many are JSONC)
// without losing comments, key order, indentation or unrelated entries.
import { isDeepStrictEqual } from 'node:util';

export class JsoncError extends Error {
  constructor(message, { file = '', pos = 0, text = '' } = {}) {
    const before = text.slice(0, pos);
    const line = before.split('\n').length;
    const column = pos - (before.lastIndexOf('\n') + 1) + 1;
    super(`${file ? `${file}: ` : ''}${message} at line ${line}, column ${column}`);
    this.name = 'JsoncError';
    this.file = file;
    this.pos = pos;
    this.line = line;
    this.column = column;
  }
}

function lineIndentAt(text, pos) {
  const lineStart = text.lastIndexOf('\n', pos - 1) + 1;
  const m = text.slice(lineStart, pos).match(/^[ \t]*/);
  return m ? m[0] : '';
}

function styleOf(text) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  let unit = '  ';
  const m = text.match(/\n([ \t]+)"/);
  if (m) unit = m[1];
  return { eol, unit };
}

export function parseJsonc(text, file = '') {
  const s = String(text);
  let i = 0;
  const fail = (message, pos = i) => { throw new JsoncError(message, { file, pos, text: s }); };
  const skip = () => {
    for (;;) {
      while (i < s.length && /\s/.test(s[i])) i++;
      if (s[i] === '/' && s[i + 1] === '/') {
        i += 2;
        while (i < s.length && s[i] !== '\n' && s[i] !== '\r') i++;
        continue;
      }
      if (s[i] === '/' && s[i + 1] === '*') {
        const start = i;
        i += 2;
        while (i < s.length && !(s[i] === '*' && s[i + 1] === '/')) i++;
        if (i >= s.length) fail('unterminated block comment', start);
        i += 2;
        continue;
      }
      break;
    }
  };
  const parseString = () => {
    const start = i;
    if (s[i] !== '"') fail('expected a string');
    i++;
    for (;;) {
      if (i >= s.length) fail('unterminated string', start);
      const c = s[i];
      if (c === '\\') { i += 2; continue; }
      if (c === '"') { i++; break; }
      if (c === '\n' || c === '\r') fail('newline inside string', i);
      i++;
    }
    let value;
    try { value = JSON.parse(s.slice(start, i)); } catch (e) { fail(`invalid string: ${e.message}`, start); }
    return { type: 'string', start, end: i, value };
  };
  const parseObject = () => {
    const start = i;
    i++;
    const members = [];
    let trailingCommaPos = null;
    const value = {};
    skip();
    if (s[i] === '}') { const closeStart = i; i++; return { type: 'object', start, end: i, closeStart, members, trailingCommaPos, value }; }
    for (;;) {
      skip();
      if (i >= s.length) fail('unterminated object', start);
      if (s[i] !== '"') fail('expected a property name');
      const keyToken = parseString();
      skip();
      if (s[i] !== ':') fail('expected ":" after property name');
      i++;
      const child = parseValue();
      members.push({ key: keyToken.value, keyStart: keyToken.start, start: keyToken.start, end: child.end, value: child });
      value[keyToken.value] = child.value;
      skip();
      if (s[i] === ',') {
        const commaPos = i;
        i++;
        skip();
        if (s[i] === '}') { trailingCommaPos = commaPos; const closeStart = i; i++; return { type: 'object', start, end: i, closeStart, members, trailingCommaPos, value }; }
        continue;
      }
      if (s[i] === '}') { const closeStart = i; i++; return { type: 'object', start, end: i, closeStart, members, trailingCommaPos, value }; }
      fail('expected "," or "}"');
    }
  };
  const parseArray = () => {
    const start = i;
    i++;
    const items = [];
    let trailingCommaPos = null;
    const value = [];
    skip();
    if (s[i] === ']') { const closeStart = i; i++; return { type: 'array', start, end: i, closeStart, items, trailingCommaPos, value }; }
    for (;;) {
      const child = parseValue();
      items.push(child);
      value.push(child.value);
      skip();
      if (s[i] === ',') {
        const commaPos = i;
        i++;
        skip();
        if (s[i] === ']') { trailingCommaPos = commaPos; const closeStart = i; i++; return { type: 'array', start, end: i, closeStart, items, trailingCommaPos, value }; }
        continue;
      }
      if (s[i] === ']') { const closeStart = i; i++; return { type: 'array', start, end: i, closeStart, items, trailingCommaPos, value }; }
      fail('expected "," or "]"');
    }
  };
  const parseValue = () => {
    skip();
    if (i >= s.length) fail('unexpected end of input');
    const c = s[i];
    if (c === '{') return parseObject();
    if (c === '[') return parseArray();
    if (c === '"') return parseString();
    const m = s.slice(i).match(/^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/);
    if (!m) fail(`unexpected character ${JSON.stringify(c)}`);
    const start = i;
    i += m[0].length;
    let value;
    try { value = JSON.parse(m[0]); } catch { fail('invalid literal', start); }
    const type = value === null ? 'null' : typeof value;
    return { type, start, end: i, value };
  };
  skip();
  const node = parseValue();
  skip();
  if (i < s.length) fail('unexpected trailing content');
  return { value: node.value, node, text: s };
}

export function getMember(node, key) {
  if (!node || node.type !== 'object') return null;
  for (let k = node.members.length - 1; k >= 0; k--) if (node.members[k].key === key) return node.members[k];
  return null;
}

export function getPathValue(value, path) {
  let cur = value;
  for (const key of path) {
    if (cur === null || typeof cur !== 'object' || Array.isArray(cur)) return undefined;
    cur = cur[key];
  }
  return cur;
}

function findCommaToken(text, from, to) {
  let i = from;
  while (i < to) {
    const c = text[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === '/' && text[i + 1] === '/') { i += 2; while (i < to && text[i] !== '\n') i++; continue; }
    if (c === '/' && text[i + 1] === '*') { i += 2; while (i + 1 < to && !(text[i] === '*' && text[i + 1] === '/')) i++; i += 2; continue; }
    if (c === ',') return i;
    break;
  }
  return -1;
}

function prettyValue(value, baseIndent, unit, eol) {
  return JSON.stringify(value, null, unit).replace(/\n/g, eol + baseIndent);
}

function insertMember(text, objNode, key, value) {
  const { eol, unit } = styleOf(text);
  const baseIndent = lineIndentAt(text, objNode.start);
  const childIndent = baseIndent + unit;
  const member = `${JSON.stringify(key)}: ${prettyValue(value, childIndent, unit, eol)}`;
  if (objNode.members.length === 0) {
    const inner = text.slice(objNode.start + 1, objNode.closeStart);
    const before = text.slice(0, objNode.closeStart);
    const sep = inner.trim() === '' ? (/\n[ \t]*$/.test(before) ? '' : eol) : (/\n[ \t]*$/.test(before) ? '' : eol);
    return before + sep + childIndent + member + eol + baseIndent + text.slice(objNode.closeStart);
  }
  let commaPos = objNode.trailingCommaPos;
  let t = text;
  if (commaPos == null) {
    const last = objNode.members[objNode.members.length - 1];
    commaPos = last.value.end;
    t = text.slice(0, commaPos) + ',' + text.slice(commaPos);
  }
  const closeStart = objNode.closeStart + (t.length - text.length);
  const lineStart = t.lastIndexOf('\n', closeStart - 1) + 1;
  const beforeClose = t.slice(lineStart, closeStart);
  if (/^[ \t]*$/.test(beforeClose)) {
    return t.slice(0, lineStart) + childIndent + member + eol + baseIndent + t.slice(closeStart);
  }
  return t.slice(0, closeStart) + eol + childIndent + member + eol + baseIndent + t.slice(closeStart);
}

function replaceMemberValue(text, member, value) {
  const { eol, unit } = styleOf(text);
  const indent = lineIndentAt(text, member.start);
  return text.slice(0, member.value.start) + prettyValue(value, indent, unit, eol) + text.slice(member.value.end);
}

function deleteMember(text, objNode, member) {
  const members = objNode.members;
  const mi = members.indexOf(member);
  const isLast = mi === members.length - 1;
  const edits = [];
  let delStart = member.start;
  let delEnd = member.end;
  if (!isLast) {
    const comma = findCommaToken(text, member.end, members[mi + 1].start);
    if (comma >= 0) delEnd = comma + 1;
  } else if (objNode.trailingCommaPos != null) {
    delEnd = objNode.trailingCommaPos + 1;
  } else if (mi > 0) {
    const comma = findCommaToken(text, members[mi - 1].end, member.start);
    if (comma >= 0) edits.push([comma, comma + 1]);
  }
  const ls = text.lastIndexOf('\n', delStart - 1) + 1;
  const before = text.slice(ls, delStart);
  const nl = text.indexOf('\n', delEnd);
  const lineEnd = nl < 0 ? text.length : nl;
  const after = text.slice(delEnd, lineEnd).replace(/\r$/, '');
  if (/^[ \t]*$/.test(before) && /^[ \t]*$/.test(after)) {
    delStart = ls;
    delEnd = nl < 0 ? text.length : nl + 1;
  }
  edits.push([delStart, delEnd]);
  edits.sort((a, b) => b[0] - a[0]);
  let out = text;
  for (const [a, b] of edits) out = out.slice(0, a) + out.slice(b);
  return out;
}

export function setJsoncPath(text, path, value, file = '') {
  const parsed = parseJsonc(text, file);
  if (parsed.node.type !== 'object') throw new JsoncError('config root must be a JSON object', { file, text, pos: 0 });
  let obj = parsed.node;
  let idx = 0;
  while (idx < path.length - 1) {
    const m = getMember(obj, path[idx]);
    if (!m) break;
    if (m.value.type !== 'object') throw new JsoncError(`"${path[idx]}" must be an object`, { file, text, pos: m.start });
    obj = m.value;
    idx++;
  }
  if (idx === path.length - 1) {
    const key = path[idx];
    const existing = getMember(obj, key);
    if (existing) {
      if (isDeepStrictEqual(existing.value.value, value)) return { text, changed: false };
      return { text: replaceMemberValue(text, existing, value), changed: true };
    }
    return { text: insertMember(text, obj, key, value), changed: true };
  }
  let nested = value;
  for (let j = path.length - 1; j > idx; j--) nested = { [path[j]]: nested };
  return { text: insertMember(text, obj, path[idx], nested), changed: true };
}

export function deleteJsoncPath(text, path, file = '') {
  let out = text;
  let changed = false;
  for (;;) {
    const parsed = parseJsonc(out, file);
    if (parsed.node.type !== 'object') return { text: out, changed };
    let obj = parsed.node;
    let missing = false;
    for (let idx = 0; idx < path.length - 1; idx++) {
      const m = getMember(obj, path[idx]);
      if (!m || m.value.type !== 'object') { missing = true; break; }
      obj = m.value;
    }
    if (missing) return { text: out, changed };
    const member = getMember(obj, path[path.length - 1]);
    if (!member) return { text: out, changed };
    out = deleteMember(out, obj, member);
    changed = true;
  }
}

export function stringifyStyled(value, originalText = '') {
  const eol = originalText.includes('\r\n') ? '\r\n' : '\n';
  let indent = '  ';
  const m = originalText.match(/\n([ \t]+)"/);
  if (m) indent = m[1];
  let out = JSON.stringify(value, null, indent);
  if (eol !== '\n') out = out.replace(/\n/g, eol);
  if (!originalText || /\r?\n$/.test(originalText)) out += eol;
  return out;
}
