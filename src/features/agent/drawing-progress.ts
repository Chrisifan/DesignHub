/** Decode only a public top-level summary, including an unfinished JSON string. */
const partialString = (source: string, start: number): { value: string; end: number; complete: boolean } => {
  let value = '';
  let index = start + 1;
  while (index < source.length) {
    const char = source[index++]!;
    if (char === '"') return { value, end: index, complete: true };
    if (char !== '\\') { value += char; continue; }
    const escaped = source[index++];
    if (escaped === undefined) break;
    if (escaped === 'u') {
      const digits = source.slice(index, index + 4);
      if (!/^[\da-f]{4}$/iu.test(digits)) break;
      value += String.fromCharCode(Number.parseInt(digits, 16));
      index += 4;
    } else {
      const decoded = ({ '"': '"', '\\': '\\', '/': '/', n: '\n', r: '\r', t: '\t', b: '\b', f: '\f' } as Record<string, string>)[escaped];
      if (decoded === undefined) break;
      value += decoded;
    }
  }
  return { value: value.replace(/[\uD800-\uDBFF]$/u, ''), end: index, complete: false };
};
export const extractDrawingSummary = (source: string): string => {
  const json = source.trimStart().replace(/^```(?:json)?\s*/iu, '');
  if (!json.startsWith('{')) return '';
  let depth = 0;
  for (let index = 0; index < json.length; index += 1) {
    const char = json[index];
    if (char === '"') {
      const token = partialString(json, index);
      if (!token.complete) return '';
      let next = token.end;
      while (/\s/u.test(json[next] ?? '') && next < json.length) next += 1;
      if (depth === 1 && token.value === 'summary' && json[next] === ':') {
        next += 1;
        while (/\s/u.test(json[next] ?? '') && next < json.length) next += 1;
        return json[next] === '"' ? partialString(json, next).value.slice(0, 1200) : '';
      }
      index = token.end - 1;
    } else if (char === '{' || char === '[') depth += 1;
    else if (char === '}' || char === ']') depth -= 1;
  }
  return '';
};
