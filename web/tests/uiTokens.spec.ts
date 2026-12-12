// SPEC-0011 (UI tokens, type scale, rarity language, Riftcut kit). Phase 0 of docs/ui-riftcut-port-plan.md.
// Pure text checks: Vitest runs in node, so the CSS files are read with fs and parsed with small regex helpers.
//   AC-1: no raw colour (hex, rgb()/rgba()/hsl() with numbers, named colour) in any UI stylesheet under web/src outside
//     web/src/ui/riftcut/tokens.css. Exempt: web/src/editor/editor.css (Map Studio, not game UI; SPEC-0011 §9).
//   AC-3 (CSS half): no font-size under 12 px in any UI stylesheet. The computed-style half is in visual.spec.ts Gate 6.
//   AC-2: tier tokens --rt-t1..t5, tier-N / data-tier rules on the kit, one pip shape per tier.
//   AC-4: every text/fill pair of every kit component reaches WCAG AA (4.5:1; 3:1 for large display text).
//   AC-5: no feTurbulence and no raster border-image in any CSS under web/src (legacy included).
//   Also: every var() colour or size token is defined, self-hosted fonts <= 250 KB with licences, and no global bare-element
//     selector in the kit.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.resolve(__dirname, '..');
const SRC = path.join(WEB, 'src');
const KIT_DIR = path.join(SRC, 'ui', 'riftcut');
const FONT_DIR = path.join(WEB, 'public', 'fonts');

const stripComments = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, '');
const read = (file: string): string => fs.readFileSync(file, 'utf8');

function walk(dir: string, ext: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, ext, out);
    else if (entry.name.endsWith(ext)) out.push(full);
  }
  return out;
}

const kitFiles = fs
  .readdirSync(KIT_DIR)
  .filter((f) => f.endsWith('.css'))
  .sort();
const kitCss = (name: string): string => stripComments(read(path.join(KIT_DIR, name)));

// ---------- token parsing ----------

/** All `--name: value;` declarations of tokens.css (`:root` holds them all). Later declarations win. */
function parseTokens(css: string): Map<string, string> {
  const tokens = new Map<string, string>();
  for (const m of css.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) tokens.set(m[1], m[2].trim());
  return tokens;
}

/** Replace every `var(--x[, fallback])` with the token value, until none is left. */
function resolveVars(value: string, tokens: Map<string, string>, depth = 0): string {
  if (depth > 12) throw new Error(`var() cycle or too deep: ${value}`);
  const next = value.replace(/var\(\s*(--[\w-]+)\s*(?:,\s*([^()]*))?\)/g, (_all, name: string, fallback?: string) => {
    const v = tokens.get(name) ?? fallback;
    if (v === undefined) throw new Error(`undefined token ${name}`);
    return v;
  });
  return next === value ? value : resolveVars(next, tokens, depth + 1);
}

function hexOf(tokens: Map<string, string>, name: string): string {
  const v = tokens.get(name);
  if (v === undefined) throw new Error(`missing token ${name}`);
  const m = resolveVars(v, tokens).match(/^#([0-9a-fA-F]{6})$/);
  if (!m) throw new Error(`${name} does not resolve to a #rrggbb colour: ${v}`);
  return `#${m[1].toLowerCase()}`;
}

// ---------- WCAG contrast ----------

function luminance(hex: string): number {
  const channel = (i: number): number => {
    const c = parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; // 0.04045: sRGB spec (WCAG text says 0.03928)
  };
  return 0.2126 * channel(0) + 0.7152 * channel(1) + 0.0722 * channel(2);
}

function contrast(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

interface Rgba { r: number; g: number; b: number; a: number }
const toHex = (c: Rgba): string => `#${[c.r, c.g, c.b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;

/** Resolve a token (or a literal #rrggbb) to rgba. Reads #rrggbb, rgba(r, g, b, a) and rgb(r g b / a). */
function colourOf(name: string): Rgba {
  const raw = name.startsWith('#') ? name : tokens.get(name);
  if (raw === undefined) throw new Error(`missing token ${name}`);
  const v = resolveVars(raw, tokens).trim();
  const hex = v.match(/^#([0-9a-fA-F]{6})$/);
  if (hex) return { r: parseInt(hex[1].slice(0, 2), 16), g: parseInt(hex[1].slice(2, 4), 16), b: parseInt(hex[1].slice(4), 16), a: 1 };
  const fn = v.match(/^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)\s*(?:[,/]\s*([\d.]+))?\s*\)$/);
  if (!fn) throw new Error(`${name} does not resolve to a colour: ${v}`);
  return { r: +fn[1], g: +fn[2], b: +fn[3], a: fn[4] === undefined ? 1 : parseFloat(fn[4]) };
}

/** `top` over the opaque `under`. */
const over = (top: Rgba, under: Rgba): Rgba => ({
  r: top.r * top.a + under.r * (1 - top.a),
  g: top.g * top.a + under.g * (1 - top.a),
  b: top.b * top.a + under.b * (1 - top.a),
  a: 1,
});

const tokenCss = read(path.join(KIT_DIR, 'tokens.css'));
const tokens = parseTokens(stripComments(tokenCss));

describe('SPEC-0011 kit layout', () => {
  it('splits the kit by concern, each file under 600 lines, and imports it after the legacy sheets', () => {
    expect(kitFiles).toEqual(['controls.css', 'facet.css', 'fonts.css', 'hud.css', 'index.css', 'listLedger.css', 'surfaces.css', 'tokens.css']);
    for (const f of kitFiles) {
      expect(read(path.join(KIT_DIR, f)).split('\n').length, f).toBeLessThan(600);
    }
    const index = read(path.join(KIT_DIR, 'index.css'));
    for (const f of kitFiles.filter((n) => n !== 'index.css')) expect(index, f).toContain(`@import './${f}';`);

    const main = read(path.join(SRC, 'main.ts'));
    const kitImport = main.indexOf("import './ui/riftcut/index.css';");
    expect(kitImport).toBeGreaterThan(-1);
    for (const legacy of ['style.css', 'ui/meta/themeRevamp.css', 'ui/aaaTheme.css', 'ui/artThemeHud.css']) {
      expect(main.indexOf(`import './${legacy}';`), legacy).toBeGreaterThan(-1);
      expect(main.indexOf(`import './${legacy}';`), legacy).toBeLessThan(kitImport);
    }
  });

  it('only styles .rc-* / .tier-* classes, apart from the [hidden] rule (no global bare-element selector)', () => {
    const allowed = /^(\.rc-|\.tier-|:is\(\.rc-|:is\(\.tier-|\[hidden\]:not|button\.rc-|\[data-tier|\.rc-)/;
    for (const f of kitFiles) {
      const css = kitCss(f)
        .replace(/@keyframes\s+[\w-]+\s*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '') // keyframe bodies
        .replace(/@font-face\s*\{[^}]*\}/g, '')
        .replace(/@import[^;]*;/g, '');
      // Walk every selector list (text before a `{`), including those inside @media.
      for (const m of css.matchAll(/([^{}@;][^{}]*)\{/g)) {
        const list = m[1].trim();
        if (!list || list.startsWith('@')) continue;
        if (/^:root$/.test(list)) continue;
        for (const sel of list.split(/,(?![^(]*\))/)) {
          expect(sel.trim(), `${f}: "${sel.trim()}"`).toMatch(allowed);
        }
      }
    }
  });
});

// ---------- raw colour detector (AC-1) ----------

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
function rawColours(css: string): string[] {
  const hits: string[] = [];
  for (const m of css.matchAll(/(?:#|%23)[0-9a-fA-F]{3,8}(?![\w-])/g)) hits.push(m[0]); // %23: a colour inside an SVG data URI
  for (const m of css.matchAll(/\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(\s*[-+.\d]/g)) hits.push(m[0]);
  for (const m of css.matchAll(/(?<![\w-])[a-z-]+\s*:\s*([^;{}]+)/g)) {
    const value = m[1].replace(/"[^"]*"|'[^']*'|url\([^)]*\)|var\(--[\w-]+\)|--[\w-]+/g, ' ');
    for (const w of value.matchAll(/(?<![\w.#-])[a-zA-Z]+(?![\w-])/g)) if (NAMED.has(w[0].toLowerCase())) hits.push(w[0]);
  }
  return hits;
}

describe('SPEC-0011 AC-1: no raw colours in the kit outside tokens.css', () => {
  it('keeps every non-token kit file free of hex, rgb()/rgba()/hsl() numbers and named colours', () => {
    for (const f of kitFiles.filter((n) => n !== 'tokens.css')) expect(rawColours(kitCss(f)), f).toEqual([]);
  });

  it('keeps the detector honest: it catches each raw form and lets token-only forms through', () => {
    for (const bad of ['color: #abc', 'color: #aabbcc', 'color: #aabbccdd', 'color: rgb(1, 2, 3)', 'color: rgba(0 0 0 / .5)', 'color: hsl(10 20% 30%)',
      'color: hsla(10, 20%, 30%, .5)', 'background: linear-gradient(red, blue)', 'background: url("data:image/svg+xml,%3Csvg stroke=\'%23e8c474\'")', 'mask: linear-gradient(black, transparent)', '--x: rgba(255, 255, 255, .1)']) {
      expect(rawColours(bad).length, bad).toBeGreaterThan(0);
    }
    for (const good of ['color: var(--rc-ink)', 'color: transparent', 'color: currentColor', 'color: inherit', 'background: rgb(var(--rc-row-rgb) / .5)',
      'box-shadow: 0 0 4px color-mix(in srgb, var(--rc-teal) 55%, transparent)', 'font: 800 var(--rc-fs-l)/1 var(--rc-font-display)', 'filter: drop-shadow(var(--rc-drop))']) {
      expect(rawColours(good), good).toEqual([]);
    }
    expect(rawColours('#dead-row:hover { opacity: .5 }')).toEqual([]); // an id selector is not a colour
  });

  it('defines every --rc-*/--rt-* token the kit files use', () => {
    const allKit = kitFiles.map(kitCss).join('\n');
    const missing = new Set<string>();
    for (const f of kitFiles.filter((n) => n !== 'tokens.css')) {
      for (const m of kitCss(f).matchAll(/var\(\s*(--r[tc]-[\w-]+)\s*([,)])/g)) {
        // a var() with a fallback is an optional knob; a knob some kit rule sets (--rc-size, --rc-fill, ...) is not a palette token
        if (m[2] === ',' || tokens.has(m[1]) || allKit.includes(`${m[1]}:`)) continue;
        missing.add(`${f}: ${m[1]}`);
      }
    }
    expect([...missing]).toEqual([]);
  });

  it('defines the palette tokens the spec names', () => {
    for (const name of [
      '--rc-ink', '--rc-row', '--rc-cobalt', '--rc-teal', '--rc-coral', '--rc-brass',
      '--rc-paper', '--rc-on-paper', '--rc-flavour', '--rc-emerald', '--rc-amber',
      '--rt-t1', '--rt-t2', '--rt-t3', '--rt-t4', '--rt-t5', '--rt-t5-accent',
      '--rt-font-display', '--rt-font-ui', '--rt-font-num', '--rt-font-flavour',
      '--rt-fs-xs', '--rt-fs-sm', '--rt-fs-md', '--rt-fs-lg', '--rt-fs-xl', '--rt-fs-display',
    ]) {
      expect(tokens.has(name), name).toBe(true);
    }
  });
});

describe('SPEC-0011 AC-2: rarity ladder, tier-N tiles and one pip shape per tier', () => {
  const surfaces = kitCss('surfaces.css');
  const rules = [...surfaces.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2] }));

  it('uses the SPEC-0011 §4 colours for --rt-t1..t5 and --rt-t5-accent', () => {
    const expected = ['#9a9a9f', '#6fbf5a', '#4f8fe8', '#a66be0', '#e0a43c'];
    expected.forEach((hex, i) => expect(hexOf(tokens, `--rt-t${i + 1}`)).toBe(hex));
    expect(hexOf(tokens, '--rt-t5-accent')).toBe('#c8363f');
  });

  it.each([1, 2, 3, 4, 5])('tier-%i: tile, row and pip rules take their colour from --rt-t%i', (n) => {
    const tierRules = rules.filter((r) => r.sel.includes(`.tier-${n}`) && r.body.includes('--rc-tc:'));
    expect(tierRules.length).toBeGreaterThan(0);
    for (const r of tierRules) expect(r.body).toContain(`var(--rt-t${n})`);
    // the tile (frame band) and its pip are both covered, by class and by data-attribute
    const sel = tierRules.map((r) => r.sel).join(' ');
    expect(sel).toContain('.rc-tile');
    expect(sel).toContain('.tier-pip');
    expect(sel).toContain(`[data-tier="${n}"]`);
  });

  it('draws the tile frame band with --rc-tc, so a tier-N tile gets the --rt-tN frame colour', () => {
    const tile = rules.find((r) => r.sel === '.rc-tile');
    expect(tile?.body).toMatch(/--rc-fill-x:[^;]*var\(--rc-tc/);
  });

  it('gives every tier its own pip shape: circle, triangle, diamond, hexagon, star', () => {
    const shapes = [1, 2, 3, 4, 5].map((n) => {
      const r = rules.find((x) => x.sel.includes(`.tier-${n}`) && x.body.includes('--rc-pip:'));
      const m = r?.body.match(/--rc-pip:\s*([^;]+);/);
      expect(m, `tier ${n} pip`).toBeTruthy();
      return m![1].trim();
    });
    expect(new Set(shapes).size).toBe(5);
    expect(shapes[0]).toMatch(/^circle\(/);
    const vertices = (s: string): number => (s.match(/,/g) ?? []).length + 1;
    expect(vertices(shapes[1])).toBe(3); // triangle
    expect(vertices(shapes[2])).toBe(4); // diamond
    expect(vertices(shapes[3])).toBe(6); // hexagon
    expect(vertices(shapes[4])).toBe(10); // 5-point star
  });

  it('defines .tier-pip beside .rc-pip, drawn with the pip shape and the tier colour', () => {
    const pip = rules.find((r) => r.sel === '.rc-pip, .tier-pip');
    expect(pip?.body).toContain('clip-path: var(--rc-pip');
    const inner = rules.find((r) => r.sel === '.rc-pip::after, .tier-pip::after');
    expect(inner?.body).toContain('var(--rc-tc');
  });
});

describe('SPEC-0011 AC-4: every text/fill pair of every kit component is >= 4.5:1 (3:1 for large display text)', () => {
  // One row per component text colour on the fill it sits on. Fills with alpha (--rc-row, --rc-obs-*, ...) are composited over
  // a dark backdrop (--rc-ink) AND a mid backdrop (#5a5068); the pair must pass on both. A gradient lists every stop text can reach
  // (3 px highlight strips are skipped: no text sits on them). `large` = WCAG large text (>= 24 px, or >= 18.66 px bold): 3:1.
  // `alpha` = the text's own opacity. Outlined text (ink halo / 4-way ink text-shadow, drawn over art or a light face) is tested
  // against the ink outline, which is what separates it from whatever is behind it. Raid density (.rc-raid) makes chrome see-through
  // on purpose and adds an ink text halo, so it is not a fixed pair and is not listed.
  type Size = 'normal' | 'large';
  interface Pair { sel: string; fg: string; bg: string[]; size?: Size; alpha?: number }
  const MID_BACKDROP = '#5a5068';
  const BACKDROPS = ['--rc-ink', MID_BACKDROP];
  const p = (sel: string, fg: string, bg: string | string[], size: Size = 'normal', alpha = 1): Pair => ({ sel, fg, bg: [bg].flat(), size, alpha });
  const PAPER = ['--rc-paper', '--rc-paper-shade'];
  const DARK = ['--rc-row-solid', '--rc-row-hi', '--rc-chip-hi'];
  const TIER = [1, 2, 3, 4, 5].map((n) => `--rt-t${n}-text`);

  const PAIRS: Pair[] = [
    // ---- surfaces.css
    p('.rc-banner (cobalt) container', '--rc-text', '--rc-cobalt'),
    p('.rc-banner__title (cobalt)', '--rc-paper-hi', '--rc-cobalt', 'large'),
    p('.rc-banner__sub (cobalt)', '--rc-paper', '--rc-cobalt'),
    p('.rc-banner--teal container, __sub', '--rc-ink', '--rc-teal-banner'),
    p('.rc-banner--teal .rc-banner__title', '--rc-teal-white', '--rc-teal-banner', 'large'),
    p('.rc-banner--coral container, __sub', '--rc-ink', '--rc-coral-banner'),
    p('.rc-banner--coral .rc-banner__title', '--rc-paper-hi', '--rc-coral-banner', 'large'),
    p('.rc-banner--brass container, __sub', '--rc-ink', '--rc-brass-banner'),
    p('.rc-banner--brass .rc-banner__title', '--rc-paper-hi', '--rc-brass-banner', 'large'),
    p('.rc-panel, .rc-plate text', '--rc-text', ['--rc-obs-panel-top', '--rc-obs-panel-bot', '--rc-obs-plate-top', '--rc-obs-plate-bot']),
    p('.rc-panel, .rc-plate dim text', '--rc-text-dim', ['--rc-obs-panel-top', '--rc-obs-panel-bot', '--rc-obs-plate-top', '--rc-obs-plate-bot']),
    p('.rc-panel--solid text', '--rc-text', ['--rc-row-hi', '--rc-panel-lo']),
    p('.rc-panel--solid dim text', '--rc-text-dim', ['--rc-row-hi', '--rc-panel-lo']),
    p('.rc-panel--danger text', '--rc-text', ['--rc-danger-fill-top', '--rc-danger-fill-bot']),
    p('.rc-panel--danger dim text', '--rc-text-dim', ['--rc-danger-fill-top', '--rc-danger-fill-bot']),
    p('.rc-panel--rift text', '--rc-text', ['--rc-rift-fill-top', '--rc-rift-fill-bot']),
    p('.rc-panel--rift dim text', '--rc-text-dim', ['--rc-rift-fill-top', '--rc-rift-fill-bot']),
    p('.rc-panel--cobalt text', '--rc-text', ['--rc-cobalt-fill-top', '--rc-cobalt-fill-bot']),
    p('.rc-ledger / .rc-panel--paper / .rc-tile / .rc-cost / .rc-btn--paper / .rc-tab current: body text', '--rc-on-paper', ['--rc-paper-hi', ...PAPER]),
    p('.rc-ledger__kicker, __facts dt, .rc-cost__have: dim text', '--rc-on-paper-dim', ['--rc-paper-hi', ...PAPER]),
    p('.rc-ledger__flavour, .rc-flavour', '--rc-flavour', ['--rc-paper-hi', ...PAPER]),
    p('.rc-ledger .rc-short, .rc-cost.is-short .rc-cost__need', '--rc-paper-coral', ['--rc-paper-hi', ...PAPER]),
    p('.rc-ledger .rc-ok', '--rc-paper-teal', ['--rc-paper-hi', ...PAPER]),
    ...TIER.map((t) => p(`.rc-tiername (${t}) on dark surfaces`, t, DARK)),
    ...TIER.map((t) => p(`.rc-tiername (${t}) on panel fills`, t, ['--rc-obs-panel-top', '--rc-obs-panel-bot', '--rc-obs-row-top'])),
    p('.rc-tiername on paper surfaces (ledger, light tile, cost chit)', '--rc-on-paper', PAPER),
    p('.rc-tile__badge (teal, amber, lock, short)', '--rc-ink', ['--rc-teal', '--rc-amber', '--rc-paper-shade', '--rc-coral']),
    p('.rc-tile__count: outlined by the 4-way ink text-shadow', '--rc-paper-hi', '--rc-ink', 'normal'),
    p('.rc-tile--dark text', '--rc-text', ['--rc-chip-hi', '--rc-row-solid']),
    p('.rc-tilecell__cap', '--rc-text-dim', ['--rc-row-solid', '--rc-row-hi']),
    p('.rc-row title (default), on fills', '--rc-text', ['--rc-obs-row-top', '--rc-obs-panel-bot', '--rc-obs-hover-top', '--rc-obs-hover-bot']),
    // Selected row: a 55 % cobalt wash at the left end, fading to --rc-obs-sel-end; the rows switch to the lighter title/meta colours below.
    p('.rc-row.is-selected title', '--rc-text', '--rc-cobalt-sel'),
    p('.rc-row--ok.is-selected title', '--rc-teal-hi', '--rc-cobalt-sel'),
    p('.rc-row--short.is-selected title', '--rc-coral-pale', '--rc-cobalt-sel'),
    p('.rc-row--maxed.is-selected title', '--rc-brass-hi', '--rc-cobalt-sel'),
    p('.rc-row.is-selected __meta', '--rc-text', '--rc-cobalt-sel'),
    p('.rc-row--ok title', '--rc-teal-hi', ['--rc-obs-row-top', '--rc-obs-panel-bot', '--rc-obs-hover-top', '--rc-obs-hover-bot']),
    p('.rc-row--short title', '--rc-coral', ['--rc-obs-row-top', '--rc-obs-panel-bot', '--rc-obs-hover-top', '--rc-obs-hover-bot']),
    p('.rc-row--maxed title', '--rc-brass', ['--rc-obs-row-top', '--rc-obs-panel-bot', '--rc-obs-hover-top', '--rc-obs-hover-bot']),
    p('.rc-row--locked title', '--rc-text-mute', ['--rc-obs-row-top', '--rc-obs-panel-bot', '--rc-obs-hover-top', '--rc-obs-hover-bot']),
    p('.rc-row__meta', '--rc-text-dim', ['--rc-obs-row-top', '--rc-obs-panel-bot', '--rc-obs-hover-top', '--rc-obs-hover-bot']),
    p('.rc-plate--teal', '--rc-teal-white', ['--rc-teal-plate', '--rc-teal-deep']),
    p('.rc-plate--coral', '--rc-paper-hi', ['--rc-coral-plate', '--rc-coral-banner-deep']),
    // ---- controls.css (button titles are large: 20/26/30 px bold; .rc-btn__sub is 12 px, normal)
    p('.rc-btn (default)', '--rc-cobalt-hi', ['--rc-btn-hi', '--rc-btn-lo'], 'large'),
    p('.rc-btn (default) __sub', '--rc-cobalt-hi', ['--rc-btn-hi', '--rc-btn-lo']),
    p('.rc-btn--primary', '--rc-on-amber', ['--rc-amber', '--rc-amber-low'], 'large'),
    p('.rc-btn--primary __sub', '--rc-on-amber', ['--rc-amber', '--rc-amber-low']),
    p('.rc-btn--cobalt', '--rc-paper-hi', ['--rc-cobalt', '--rc-cobalt-deep'], 'large'),
    p('.rc-btn--cobalt __sub', '--rc-paper-hi', ['--rc-cobalt', '--rc-cobalt-deep']),
    p('.rc-btn--teal', '--rc-ink', ['--rc-teal-mid', '--rc-teal-banner'], 'large'),
    p('.rc-btn--teal __sub', '--rc-ink', ['--rc-teal-mid', '--rc-teal-banner']),
    p('.rc-btn--danger', '--rc-paper-hi', ['--rc-danger-mid', '--rc-danger-lo'], 'large'),
    p('.rc-btn--danger __sub', '--rc-paper-hi', ['--rc-danger-mid', '--rc-danger-lo']),
    p('.rc-btn--paper', '--rc-on-paper', ['--rc-paper-hi', ...PAPER], 'large'),
    p('.rc-btn--paper __sub', '--rc-on-paper', ['--rc-paper-hi', ...PAPER]),
    p('.rc-key (13 px)', '--rc-brass-hi', ['--rc-key-mid', '--rc-well']),
    p('.rc-prompt verbs: ink halo', '--rc-cobalt-hi', '--rc-ink'),
    p('.rc-prompt--teal: ink halo', '--rc-teal-hi', '--rc-ink'),
    p('.rc-prompt--amber: ink halo', '--rc-amber', '--rc-ink'),
    p('.rc-prompt--coral: ink halo', '--rc-coral', '--rc-ink'),
    p('.rc-prompt--paper: ink halo', '--rc-paper', '--rc-ink'),
    p('.rc-prompt[aria-disabled]: ink halo', '--rc-text-mute', '--rc-ink'),
    p('.rc-tab (16 px)', '--rc-text-dim', ['--rc-chip-hi', '--rc-row-solid']),
    p('.rc-tab__count, opacity .8', '--rc-text-dim', ['--rc-chip-hi', '--rc-row-solid'], 'normal', 0.8),
    p('.rc-tab.is-current / .rc-tab--nav.is-current', '--rc-on-paper', ['--rc-paper-hi', '--rc-paper']),
    p('.rc-tab--nav:hover (18 px)', '--rc-text', ['--rc-chip-hi', '--rc-row-solid']),
    p('.rc-tag', '--rc-text', '--rc-chip-hi'),
    p('.rc-tag--teal, --coral, --brass, --emerald, --amber', '--rc-ink', ['--rc-teal', '--rc-coral', '--rc-brass', '--rc-emerald', '--rc-amber']),
    p('.rc-tag--cobalt', '--rc-paper-hi', '--rc-cobalt'),
    p('.rc-tag--paper', '--rc-on-paper', '--rc-paper'),
    p('.rc-tag--muted', '--rc-text-dim', '--rc-muted'),
    p('.rc-toast text', '--rc-text', ['--rc-chip-hi', '--rc-row-solid']),
    p('.rc-toast__title accents (20 px bold)', '--rc-cobalt-lite', ['--rc-chip-hi', '--rc-row-solid'], 'large'),
    p('.rc-toast--refusal title', '--rc-coral', ['--rc-chip-hi', '--rc-row-solid'], 'large'),
    p('.rc-toast--success title', '--rc-teal-hi', ['--rc-chip-hi', '--rc-row-solid'], 'large'),
    p('.rc-toast--ally title', '--rc-emerald', ['--rc-chip-hi', '--rc-row-solid'], 'large'),
    p('.rc-toast--brass title', '--rc-brass', ['--rc-chip-hi', '--rc-row-solid'], 'large'),
    p('.rc-rail__item (20 px bold)', '--rc-text-dim', ['--rc-obs-rail-top', '--rc-obs-rail-bot'], 'large'),
    p('.rc-rail__item:hover', '--rc-text', ['--rc-obs-rail-top', '--rc-obs-rail-bot'], 'large'),
    p('.rc-rail__item.is-current', '--rc-paper-hi', ['--rc-cobalt', '--rc-cobalt-deep'], 'large'),
    p('.rc-rail__item[aria-expanded]', '--rc-teal-white', ['--rc-teal-rail', '--rc-teal-rail-deep'], 'large'),
    p('.rc-rail__badge', '--rc-ink', '--rc-amber'),
    p('.rc-topnav__name (24 px bold)', '--rc-paper-hi', ['--rc-obs-nav-top', '--rc-obs-nav-bot'], 'large'),
    p('.rc-topnav__where', '--rc-brass', ['--rc-obs-nav-top', '--rc-obs-nav-bot']),
    // ---- hud.css
    p('.rc-ability__sec: ink halo (large number)', '--rc-paper-hi', '--rc-ink', 'large'),
    p('.rc-medallion__badge', '--rc-ink', '--rc-brass'),
    p('.rc-ring__time (>= 28 px)', '--rc-paper-hi', ['--rc-well-hi', '--rc-well-lo'], 'large'),
    p('.rc-ring__label', '--rc-text-dim', ['--rc-well-hi', '--rc-well-lo']),
    ...['--rc-amber', '--rc-emerald', '--rc-brass', '--rc-teal-hi', '--rc-coral'].map((c) =>
      p(`.rc-action label ${c} (16 px in --sm)`, c, ['--rc-obs-action-top', '--rc-obs-action-bot', '--rc-danger-action-top', '--rc-danger-action-bot'])),
    p('.rc-action__what, __hint', '--rc-text-dim', ['--rc-obs-action-top', '--rc-obs-action-bot', '--rc-danger-action-top', '--rc-danger-action-bot']),
    p('.rc-action__time (17-22 px bold)', '--rc-paper-hi', ['--rc-obs-action-top', '--rc-obs-action-bot', '--rc-danger-action-top', '--rc-danger-action-bot'], 'large'),
    p('.rc-action text colour', '--rc-text', ['--rc-obs-action-top', '--rc-obs-action-bot']),
    // ---- facet.css type helpers, on the dark panel fills
    p('.rc-title, .rc-eyebrow (brass), .rc-gold, .rc-ok, .rc-short, .rc-label', '--rc-text', ['--rc-obs-panel-top', '--rc-obs-panel-bot']),
    p('.rc-eyebrow, .rc-gold', '--rc-brass', ['--rc-obs-panel-top', '--rc-obs-panel-bot']),
    p('.rc-ok', '--rc-teal-hi', ['--rc-obs-panel-top', '--rc-obs-panel-bot']),
    p('.rc-short', '--rc-coral', ['--rc-obs-panel-top', '--rc-obs-panel-bot']),
    p('.rc-label', '--rc-text-dim', ['--rc-obs-panel-top', '--rc-obs-panel-bot']),
    // ---- baseline palette pairs (KIT_NOTES.md): the solid panel colours the tokens document
    p('baseline: mute on solid panel colours', '--rc-text-mute', ['--rc-row-solid', '--rc-row-hi']),
    p('baseline: cobalt-hi on solid', '--rc-cobalt-hi', ['--rc-row-solid', '--rc-row-hi']),
    p('baseline: text on --rc-ink', '--rc-text', '--rc-ink'),
    ...[1, 2, 3, 4, 5].map((n) => p(`baseline: --rt-t${n} (frames, pips) on --rt-panel`, `--rt-t${n}`, '--rt-panel')),
    p('--rc-row (92 % over art), text', '--rc-text', '--rc-row'),
    p('--rc-row (92 % over art), dim and mute', '--rc-text-dim', '--rc-row'),
    p('--rc-row (92 % over art), mute', '--rc-text-mute', '--rc-row'),
  ];

  /** Worst contrast over every backdrop (only translucent fills depend on the backdrop). */
  function worst(pair: Pair): { ratio: number; at: string } {
    let min = Infinity;
    let at = '';
    for (const bgName of pair.bg) {
      const bg = colourOf(bgName);
      for (const backdrop of bg.a < 1 ? BACKDROPS : [undefined]) {
        const fill = backdrop ? over(bg, colourOf(backdrop)) : bg;
        const fg = colourOf(pair.fg);
        const ratio = contrast(toHex(over({ ...fg, a: fg.a * (pair.alpha ?? 1) }, fill)), toHex(fill));
        if (ratio < min) { min = ratio; at = `${bgName}${backdrop ? ` over ${backdrop}` : ''}`; }
      }
    }
    return { ratio: min, at };
  }

  it.each(PAIRS.map((x) => [`${x.sel}: ${x.fg} on ${x.bg.join(' / ')} (${x.size})`, x] as const))('%s', (_label, pair) => {
    const { ratio, at } = worst(pair);
    expect(ratio, `worst fill ${at}`).toBeGreaterThanOrEqual(pair.size === 'large' ? 3 : 4.5);
  });

  it('lists every text colour token the kit sets (color:, --rc-verb, --rc-title, --rc-accent, --rc-act) in the pairs above', () => {
    const listed = new Set(PAIRS.map((x) => x.fg));
    const used = new Set<string>();
    for (const f of kitFiles.filter((n) => n !== 'tokens.css')) {
      for (const m of kitCss(f).matchAll(/(?<![\w-])(?:color|--rc-verb|--rc-title|--rc-accent|--rc-act)\s*:\s*var\((--[\w-]+)[,)]/g)) used.add(m[1]);
    }
    // --rc-tc is the tier colour: its text form is --rc-tc-text (the five --rt-tN-text tokens, listed above)
    // --rc-paper-ink-a38 / --rc-glyph-light tint the empty-slot glyph icon (decorative, not text); the others are the knobs themselves
    const skip = ['--rc-tc-text', '--rc-title', '--rc-accent', '--rc-verb', '--rc-act', '--rc-paper-ink-a38', '--rc-glyph-light'];
    const unlisted = [...used].filter((t) => !listed.has(t) && !skip.includes(t));
    expect(unlisted).toEqual([]);
  });

  it('keeps the contrast helper honest against two known values', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 1);
    expect(contrast('#777777', '#ffffff')).toBeCloseTo(4.48, 1);
  });
});

describe('SPEC-0011 AC-5: no feTurbulence and no raster border-image in any stylesheet under web/src', () => {
  const allCss = walk(SRC, '.css');

  it('finds the legacy and kit stylesheets', () => {
    expect(allCss.length).toBeGreaterThan(10);
    expect(allCss.some((f) => f.includes(`${path.sep}riftcut${path.sep}`))).toBe(true);
  });

  it('has no feTurbulence', () => {
    const hits = allCss.filter((f) => /feTurbulence/i.test(read(f))).map((f) => path.relative(WEB, f));
    expect(hits).toEqual([]);
  });

  it('has no border-image that points to a png or webp (or any raster url)', () => {
    const hits: string[] = [];
    for (const f of allCss) {
      for (const m of stripComments(read(f)).matchAll(/border-image(?:-source)?\s*:\s*([^;}]*)/gi)) {
        if (/url\(\s*['"]?[^)'"]*\.(png|webp|jpe?g|gif|avif)/i.test(m[1])) hits.push(`${path.relative(WEB, f)}: ${m[0].trim()}`);
      }
    }
    expect(hits).toEqual([]);
  });
});

// ---------- font size reader (AC-3) ----------

/** Smallest value of every `--rc-size` the kit defines (px literal or token): what a `calc(var(--rc-size) * k)` font gets at worst. */
const sizes = [...kitFiles.map(kitCss).join('\n').matchAll(/--rc-size\s*:\s*([^;}]+)/g)].map((m) => {
  const v = resolveVars(m[1].trim(), tokens);
  if (!/^[\d.]+px$/.test(v)) throw new Error(`--rc-size must be a px length or a px token: ${m[1]}`);
  return parseFloat(v);
});
const MIN_SIZE = Math.min(...sizes);

/** Evaluate a px-only calc() expression (+ - * / and parentheses); throws on any other unit. */
function calcPx(expr: string): number {
  const flat = expr.replace(/calc\(/g, '(').replace(/(\d(?:\.\d+)?|\.\d+)px/g, '$1');
  if (!/^[\d\s.+\-*/()]+$/.test(flat)) throw new Error(`cannot evaluate a font size from: ${expr}`);
  return Function(`"use strict"; return (${flat});`)() as number;
}

/** Smallest size the value can take, in px. `undefined` for inherit/initial/unset/revert. Throws when it cannot read the value. */
function minPx(raw: string): number | undefined {
  const value = resolveVars(raw.replace(/\s*!important\s*$/, '').trim().replace(/var\(--rc-size\)/g, `${MIN_SIZE}px`), tokens);
  if (/^(inherit|initial|unset|revert)$/.test(value)) return undefined;
  if (/\d(em|ex|ch|%)(?![a-z])/.test(value) && !/rem/.test(value)) throw new Error(`relative font size, the kit has no parent to resolve it against: ${raw}`);
  if (/^calc\(/.test(value)) return calcPx(value);
  const clamp = value.match(/^clamp\(\s*([\d.]+)(px|rem)\b/);
  const direct = value.match(/^([\d.]+)(px|rem)$/);
  const m = clamp ?? direct;
  if (!m) throw new Error(`cannot read a font size from: ${raw}`);
  return parseFloat(m[1]) * (m[2] === 'px' ? 1 : 16);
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
function fontSizes(css: string): string[] {
  const out: string[] = [];
  for (const m of css.matchAll(/(?<![\w-])font-size\s*:\s*([^;}]+)/g)) out.push(m[1]);
  for (const m of css.matchAll(/(?<![\w-])font\s*:\s*([^;}]+)/g)) out.push(shorthandSize(m[1]));
  return out;
}

describe('SPEC-0011: 12 px font floor in the kit', () => {
  const declarations: Array<{ file: string; size: string }> = [];
  for (const f of kitFiles) {
    for (const size of fontSizes(kitCss(f))) declarations.push({ file: f, size });
  }

  it('reads a useful number of font declarations', () => {
    expect(declarations.length).toBeGreaterThan(40);
  });

  it('has no font-size below 12 px (px; rem at a 16 px root; clamp() by its minimum; calc(var(--rc-size) * k) at the smallest --rc-size) and no em/% sizes', () => {
    const bad: string[] = [];
    for (const d of declarations) {
      try {
        const px = minPx(d.size);
        if (px !== undefined && px < 12) bad.push(`${d.file}: ${d.size} = ${px}px`);
      } catch (e) {
        bad.push(`${d.file}: ${(e as Error).message}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('keeps every size token (--rt-fs-*, --rc-fs-*) at 12 px or more', () => {
    const names = [...tokens.keys()].filter((n) => /^--r[tc]-fs-/.test(n));
    expect(names.length).toBeGreaterThanOrEqual(11);
    for (const n of names) expect(minPx(tokens.get(n)!), n).toBeGreaterThanOrEqual(12);
  });
});

describe('SPEC-0011 AC-1 and AC-3 across every UI stylesheet', () => {
  /** tokens.css holds the colours. editor.css styles Map Studio, a desktop dev tool, not game UI (SPEC-0011 §9). */
  const EXEMPT = new Set(['ui/riftcut/tokens.css', 'editor/editor.css']);
  const rel = (f: string): string => path.relative(SRC, f).split(path.sep).join('/');
  const sheets = walk(SRC, '.css').filter((f) => !EXEMPT.has(rel(f)));
  const sheet = (f: string): string => stripComments(read(f));

  it('finds the sheets, and every exempt file still exists', () => {
    expect(sheets.length).toBeGreaterThan(30);
    for (const f of EXEMPT) expect(fs.existsSync(path.join(SRC, f)), f).toBe(true);
  });

  it('AC-1: has no raw colour outside tokens.css', () => {
    const hits = sheets.map((f) => [rel(f), rawColours(sheet(f))] as const).filter(([, found]) => found.length > 0);
    expect(hits).toEqual([]);
  });

  it('AC-1: keeps UI styles in stylesheets, not in strings that TypeScript injects', () => {
    const injected = walk(path.join(SRC, 'ui'), '.ts').filter((f) => /createElement\(['"]style['"]\)|<style[\s>]/.test(read(f))).map(rel);
    expect(injected).toEqual([]);
  });

  it('AC-3: has no font size under 12 px (an em or % size must be 1em / 100 % or more)', () => {
    const bad: string[] = [];
    for (const f of sheets) {
      for (const size of fontSizes(sheet(f))) {
        const relative = size.trim().match(/^([\d.]+)(em|%)$/);
        if (relative) {
          if (parseFloat(relative[1]) < (relative[2] === '%' ? 100 : 1)) bad.push(`${rel(f)}: ${size}`);
          continue;
        }
        try {
          const px = minPx(size);
          if (px !== undefined && px < 12) bad.push(`${rel(f)}: ${size.trim()} = ${px}px`);
        } catch (e) {
          bad.push(`${rel(f)}: ${(e as Error).message}`);
        }
      }
    }
    expect(bad).toEqual([]);
  });

  it('defines every --rc-*, --rt-* and --hud-* token that a sheet reads without a fallback', () => {
    const all = walk(SRC, '.css').map(sheet).join('\n');
    const scripts = walk(SRC, '.ts').map(read).join('\n');
    const missing = new Set<string>();
    for (const f of sheets) {
      for (const m of sheet(f).matchAll(/var\(\s*(--(?:rc|rt|hud)-[\w-]+)\s*\)/g)) {
        const set = new RegExp(`${m[1]}\\s*:`).test(all) || scripts.includes(`'${m[1]}'`) || scripts.includes(`${m[1]}:`);
        if (!set) missing.add(`${rel(f)}: ${m[1]}`);
      }
    }
    expect([...missing]).toEqual([]);
  });
});

describe('SPEC-0011 fonts: self-hosted latin woff2, <= 250 KB, with licences', () => {
  const fontCss = kitCss('fonts.css');
  const faces = [...fontCss.matchAll(/@font-face\s*\{([^}]*)\}/g)].map((m) => m[1]);
  const urls = faces.map((f) => f.match(/url\(["']?\/fonts\/([^"')]+)["']?\)/)?.[1] ?? '');

  it('declares the 11 faces the spec names, each with font-display: swap', () => {
    expect(faces).toHaveLength(11);
    for (const f of faces) expect(f).toMatch(/font-display:\s*swap/);
    const families = (re: RegExp): string[] => faces.filter((f) => re.test(f)).map((f) => f.match(/font-weight:\s*(\d+)/)![1]);
    expect(families(/"Big Shoulders Display"/)).toEqual(['700', '800', '900']);
    expect(families(/"Barlow"/)).toEqual(['400', '500', '600', '700']);
    expect(families(/"Barlow Semi Condensed"/)).toEqual(['500', '600', '700']);
    expect(faces.filter((f) => /"Spectral"/.test(f) && /font-style:\s*italic/.test(f) && /font-weight:\s*400/.test(f))).toHaveLength(1);
  });

  it('ships every referenced file and keeps the total at 250 KB or less', () => {
    let total = 0;
    for (const u of urls) {
      expect(u, 'font url').toMatch(/\.woff2$/);
      const file = path.join(FONT_DIR, u);
      expect(fs.existsSync(file), u).toBe(true);
      total += fs.statSync(file).size;
    }
    const onDisk = fs.readdirSync(FONT_DIR).filter((f) => f.endsWith('.woff2'));
    expect(onDisk.sort()).toEqual([...urls].sort()); // no unused font file
    expect(total).toBeLessThanOrEqual(250 * 1000);
  });

  it('ships an OFL licence text for each family', () => {
    for (const fam of ['big-shoulders-display', 'barlow', 'barlow-semi-condensed', 'spectral']) {
      const licence = read(path.join(FONT_DIR, `OFL-${fam}.txt`));
      expect(licence, fam).toContain('SIL Open Font License, Version 1.1');
    }
  });

  it('puts the web fonts first in each --rt-font-* stack and keeps a generic fallback', () => {
    const first: Record<string, string> = {
      '--rt-font-display': '"Big Shoulders Display"',
      '--rt-font-ui': '"Barlow"',
      '--rt-font-num': '"Barlow"',
      '--rt-font-flavour': '"Spectral"',
    };
    for (const [name, family] of Object.entries(first)) {
      const stack = tokens.get(name)!;
      expect(stack.startsWith(family), name).toBe(true);
      expect(stack, name).toMatch(/(sans-serif|serif)$/);
    }
  });
});
