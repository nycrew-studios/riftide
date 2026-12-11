// SPEC-0011 (UI tokens, type scale, rarity language, Riftcut kit). Phase 0 of docs/ui-riftcut-port-plan.md.
// Pure text checks: Vitest runs in node, so the CSS files are read with fs and parsed with small regex helpers.
//   AC-1 (kit files only): no raw hex outside web/src/ui/riftcut/tokens.css. Legacy CSS joins in Phase 8.
//   AC-2: tier tokens --rt-t1..t5, tier-N / data-tier rules on the kit, one pip shape per tier.
//   AC-4: every text/background token pair reaches WCAG AA (4.5:1).
//   AC-5: no feTurbulence and no raster border-image in any CSS under web/src (legacy included).
//   Also: 12 px font floor in the kit, self-hosted fonts <= 250 KB with licences, and no global bare-element selector.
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
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(1) + 0.0722 * channel(2);
}

function contrast(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

const tokenCss = read(path.join(KIT_DIR, 'tokens.css'));
const tokens = parseTokens(stripComments(tokenCss));

describe('SPEC-0011 kit layout', () => {
  it('splits the kit by concern, each file under 600 lines, and imports it after the legacy sheets', () => {
    expect(kitFiles).toEqual(['controls.css', 'facet.css', 'fonts.css', 'hud.css', 'index.css', 'surfaces.css', 'tokens.css']);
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

describe('SPEC-0011 AC-1: no raw hex colours in the kit outside tokens.css', () => {
  it('keeps every non-token kit file hex-free', () => {
    for (const f of kitFiles.filter((n) => n !== 'tokens.css')) {
      const hits = [...kitCss(f).matchAll(/#[0-9a-fA-F]{3,8}\b/g)].map((m) => m[0]);
      expect(hits, f).toEqual([]);
    }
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

describe('SPEC-0011 AC-4: every text/background token pair is >= 4.5:1', () => {
  // [text token, background token]. Pairs follow riftcut-d2/shared/KIT_NOTES.md; the notes name the numbers.
  const PAIRS: Array<[string, string]> = [
    // text on field-ledger paper
    ['--rc-on-paper', '--rc-paper'],
    ['--rc-on-paper', '--rc-paper-shade'],
    ['--rc-on-paper-dim', '--rc-paper'],
    ['--rc-on-paper-dim', '--rc-paper-shade'],
    ['--rc-flavour', '--rc-paper'],
    ['--rc-flavour', '--rc-paper-shade'],
    ['--rc-paper-coral', '--rc-paper'],
    ['--rc-paper-coral', '--rc-paper-shade'],
    ['--rc-paper-teal', '--rc-paper'],
    ['--rc-paper-teal', '--rc-paper-shade'],
    // text on obsidian rows and panels
    ['--rc-text', '--rc-row-solid'],
    ['--rc-text', '--rc-row-hi'],
    ['--rc-text', '--rc-ink'],
    ['--rc-text-dim', '--rc-row-solid'],
    ['--rc-text-dim', '--rc-row-hi'],
    ['--rc-text-mute', '--rc-row-solid'],
    ['--rc-text-mute', '--rc-row-hi'],
    ['--rc-cobalt-hi', '--rc-row-solid'],
    ['--rc-cobalt-hi', '--rc-row-hi'],
    ['--rc-teal-hi', '--rc-row-solid'],
    ['--rc-coral', '--rc-row-solid'],
    ['--rc-brass', '--rc-row-solid'],
    ['--rc-brass-hi', '--rc-row-solid'],
    ['--rc-amber', '--rc-row-solid'],
    ['--rc-emerald', '--rc-row-solid'],
    // text on a coloured fill (buttons, tags)
    ['--rc-on-amber', '--rc-amber'],
    ['--rc-ink', '--rc-teal'],
    ['--rc-ink', '--rc-coral'],
    ['--rc-ink', '--rc-brass'],
    ['--rc-ink', '--rc-emerald'],
    ['--rc-paper-hi', '--rc-cobalt'],
    // rarity names and pips on the panel
    ['--rt-t1', '--rt-panel'],
    ['--rt-t2', '--rt-panel'],
    ['--rt-t3', '--rt-panel'],
    ['--rt-t4', '--rt-panel'],
    ['--rt-t5', '--rt-panel'],
  ];

  it.each(PAIRS)('%s on %s', (fg, bg) => {
    expect(contrast(hexOf(tokens, fg), hexOf(tokens, bg))).toBeGreaterThanOrEqual(4.5);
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

describe('SPEC-0011: 12 px font floor in the kit', () => {
  /** Smallest size the value can take, in px. `undefined` when the value is computed from a runtime length. */
  function minPx(raw: string): number | undefined {
    // e.g. calc(var(--rc-size) * .42): scales with a component-local length, so a static check cannot read it
    if (/^calc\(/.test(raw.trim())) return undefined;
    const value = resolveVars(raw.trim(), tokens);
    if (/^(inherit|initial|unset|revert)$/.test(value)) return undefined;
    const clamp = value.match(/^clamp\(\s*([\d.]+)(px|rem|em)\b/);
    const direct = value.match(/^([\d.]+)(px|rem|em)$/);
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

  const declarations: Array<{ file: string; size: string }> = [];
  for (const f of kitFiles) {
    const css = kitCss(f);
    for (const m of css.matchAll(/(?<![\w-])font-size\s*:\s*([^;}]+)/g)) declarations.push({ file: f, size: m[1] });
    for (const m of css.matchAll(/(?<![\w-])font\s*:\s*([^;}]+)/g)) declarations.push({ file: f, size: shorthandSize(m[1]) });
  }

  it('reads a useful number of font declarations', () => {
    expect(declarations.length).toBeGreaterThan(40);
  });

  it('has no font-size below 12 px (px values; rem/em at a 16 px root; clamp() by its minimum)', () => {
    const bad: string[] = [];
    for (const d of declarations) {
      const px = minPx(d.size);
      if (px !== undefined && px < 12) bad.push(`${d.file}: ${d.size} = ${px}px`);
    }
    expect(bad).toEqual([]);
  });

  it('keeps every size token (--rt-fs-*, --rc-fs-*) at 12 px or more', () => {
    const names = [...tokens.keys()].filter((n) => /^--r[tc]-fs-/.test(n));
    expect(names.length).toBeGreaterThanOrEqual(11);
    for (const n of names) expect(minPx(tokens.get(n)!), n).toBeGreaterThanOrEqual(12);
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
