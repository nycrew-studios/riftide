// Pure CSS text readers for tests/uiTokens.spec.ts (SPEC-0011 AC-1 and AC-3): raw colours and font sizes.

/** Every CSS named colour. `transparent` and `currentColor` are the only names the kit may use. */
const NAMED = new Set(
  ('aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue ' +
    'cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon ' +
    'darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen ' +
    'fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon ' +
    'lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey ' +
    'lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen ' +
    'mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen ' +
    'paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell ' +
    'sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen').split(' '),
);

/** Raw colours in a CSS text: hex, colour functions with literal numbers, named colours (declaration values only). */
export function rawColours(css: string): string[] {
  const hits: string[] = [];
  for (const m of css.matchAll(/(?:#|%23)[0-9a-fA-F]{3,8}(?![\w-])/g)) hits.push(m[0]); // %23: a colour inside an SVG data URI
  for (const m of css.matchAll(/\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(\s*[-+.\d]/g)) hits.push(m[0]);
  for (const m of css.matchAll(/(?<![\w-])[a-z-]+\s*:\s*([^;{}]+)/g)) {
    const value = m[1].replace(/"[^"]*"|'[^']*'|url\([^)]*\)|var\(--[\w-]+\)|--[\w-]+/g, ' ');
    for (const w of value.matchAll(/(?<![\w.#-])[a-zA-Z]+(?![\w-])/g)) if (NAMED.has(w[0].toLowerCase())) hits.push(w[0]);
  }
  return hits;
}

/** Evaluate a px-only calc() expression (+ - * / and parentheses); throws on any other unit. */
export function calcPx(expr: string): number {
  const flat = expr.replace(/calc\(/g, '(').replace(/(\d(?:\.\d+)?|\.\d+)px/g, '$1');
  if (!/^[\d\s.+\-*/()]+$/.test(flat)) throw new Error(`cannot evaluate a font size from: ${expr}`);
  return Function(`"use strict"; return (${flat});`)() as number;
}

/** Split a `font:` shorthand to its size token: [style] weight SIZE[/line-height] family. */
function shorthandSize(value: string): string {
  const rest = value
    .trim()
    .replace(/^(?:(?:italic|oblique|normal)\s+)?(?:\d{3}|normal|bold)\s+/, '');
  let depth = 0;
  let end = 0;
  for (; end < rest.length; end++) {
    const ch = rest[end];
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    else if (depth === 0 && (ch === '/' || /\s/.test(ch))) break;
  }
  return rest.slice(0, end);
}

/** Every font size a stylesheet declares (`font-size` and the size inside a `font:` shorthand). */
export function fontSizes(css: string): string[] {
  const out: string[] = [];
  for (const m of css.matchAll(/(?<![\w-])font-size\s*:\s*([^;}]+)/g)) out.push(m[1]);
  for (const m of css.matchAll(/(?<![\w-])font\s*:\s*([^;}]+)/g)) out.push(shorthandSize(m[1]));
  return out;
}
