// SPEC-0015 AC-8: no "guild" in user-facing copy (GDD §6.3: the hub is the Sanctuary, there is no guild).
// Scans string literals and template text in web/src/**/*.ts, text in web/*.html, and the text/name/lore fields of
// poses/*.json. Comments are not copy and are skipped. Allow-listed by path: asset file names such as bg/guildhall.webp
// (the file name stays, SPEC-0015 §8) and web/tools/ui_art_manifest.json (image generation prompts, not copy; never scanned).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.resolve(__dirname, '..');
const REPO = path.resolve(WEB, '..');
const GUILD = /guild/i;
/** An asset path is not copy. Remove it before looking for the word. */
const ASSET_PATH = /[\w./-]*guildhall\.webp/gi;

function walk(dir: string, ext: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, ext, out);
    else if (entry.name.endsWith(ext)) out.push(full);
  }
  return out;
}

/** String literal and template text of a TS file. Comments are skipped. */
export function stringLiterals(src: string): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    const n = src[i + 1];
    if (c === '/' && n === '/') {
      while (i < src.length && src[i] !== '\n') i++;
    } else if (c === '/' && n === '*') {
      const end = src.indexOf('*/', i + 2);
      i = end < 0 ? src.length : end + 2;
    } else if (c === '"' || c === "'" || c === '`') {
      let j = i + 1;
      while (j < src.length && src[j] !== c) {
        if (src[j] === '\\') j++;
        else if (c !== '`' && src[j] === '\n') break; // unterminated: it was a regex or a stray quote
        j++;
      }
      out.push(src.slice(i + 1, j));
      i = j + 1;
    } else {
      i++;
    }
  }
  return out;
}

function copyHits(text: string): boolean {
  return GUILD.test(text.replace(ASSET_PATH, ''));
}

function jsonCopyFields(node: unknown, out: string[] = [], key = ''): string[] {
  if (typeof node === 'string') {
    if (key === 'text' || key === 'name' || key === 'lore') out.push(node);
  } else if (Array.isArray(node)) {
    for (const v of node) jsonCopyFields(v, out, key);
  } else if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) jsonCopyFields(v, out, k);
  }
  return out;
}

describe('SPEC-0015 AC-8: no-guild copy pass', () => {
  it('finds no "guild" in string literals of web/src/**/*.ts', () => {
    const files = walk(path.join(WEB, 'src'), '.ts');
    expect(files.length).toBeGreaterThan(50);
    const hits: string[] = [];
    for (const file of files) {
      for (const lit of stringLiterals(fs.readFileSync(file, 'utf8'))) {
        if (copyHits(lit)) hits.push(`${path.relative(WEB, file)}: ${lit.slice(0, 80)}`);
      }
    }
    expect(hits).toEqual([]);
  });

  it('finds no "guild" in the text of web/*.html', () => {
    const files = fs.readdirSync(WEB).filter((f) => f.endsWith('.html'));
    expect(files.length).toBeGreaterThan(0);
    const hits = files.filter((f) => copyHits(fs.readFileSync(path.join(WEB, f), 'utf8').replace(/<!--[\s\S]*?-->/g, '')));
    expect(hits).toEqual([]);
  });

  it('finds no "guild" in the text, name or lore fields of poses/*.json', () => {
    const dir = path.join(REPO, 'poses');
    const files = walk(dir, '.json');
    expect(files.length).toBeGreaterThan(0);
    const hits: string[] = [];
    for (const file of files) {
      for (const field of jsonCopyFields(JSON.parse(fs.readFileSync(file, 'utf8')))) {
        if (copyHits(field)) hits.push(`${path.relative(REPO, file)}: ${field.slice(0, 80)}`);
      }
    }
    expect(hits).toEqual([]);
  });

  it('keeps the asset file name allow-list narrow (a file name, not the word)', () => {
    expect(copyHits("artUrl('bg/guildhall.webp')")).toBe(false);
    expect(copyHits('url(/ui/bg/guildhall.webp)')).toBe(false);
    expect(copyHits('Return to the Guildhall')).toBe(true);
    expect(copyHits("A guild's seal")).toBe(true);
  });

  it('reads string literals and skips comments', () => {
    const src = "const a = 'x'; // Guildhall in a comment\n/* guild */ const b = `t ${1} guild`; const c = \"it's\";";
    expect(stringLiterals(src)).toEqual(['x', 't ${1} guild', "it's"]);
  });

  it('does not scan the art manifest (generation prompts are allow-listed by path)', () => {
    const manifest = path.join(WEB, 'tools', 'ui_art_manifest.json');
    expect(fs.existsSync(manifest)).toBe(true);
    const scanned = walk(path.join(WEB, 'src'), '.ts').concat(
      fs.readdirSync(WEB).filter((f) => f.endsWith('.html')).map((f) => path.join(WEB, f))
    );
    expect(scanned).not.toContain(manifest);
  });
});
