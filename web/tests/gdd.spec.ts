import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildGddHtmlString } from '../tools/build_gdd';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');

describe('Canonical GDD, HTML sync & change-history invariants', () => {
  const gddMdPath = path.join(REPO_ROOT, 'docs', 'gdd.md');
  const changesMdPath = path.join(REPO_ROOT, 'docs', 'gdd-changes.md');
  const gddHtmlPath = path.join(REPO_ROOT, 'docs', 'gdd.html');
  const agentsPath = path.join(REPO_ROOT, 'AGENTS.md');
  const claudePath = path.join(REPO_ROOT, 'CLAUDE.md');

  it('keeps docs/gdd.html deterministically synchronized with docs/gdd.md and docs/gdd-changes.md', () => {
    expect(fs.existsSync(gddMdPath)).toBe(true);
    expect(fs.existsSync(changesMdPath)).toBe(true);
    expect(fs.existsSync(gddHtmlPath)).toBe(true);

    const gddMd = fs.readFileSync(gddMdPath, 'utf8');
    const changesMd = fs.readFileSync(changesMdPath, 'utf8');
    const currentHtml = fs.readFileSync(gddHtmlPath, 'utf8');
    const expectedHtml = buildGddHtmlString(gddMd, changesMd);

    expect(currentHtml).toBe(expectedHtml);
  });

  it('enforces Before / After / Why entries in docs/gdd-changes.md', () => {
    const changesMd = fs.readFileSync(changesMdPath, 'utf8');
    const logSection = changesMd.split('## Change Log')[1] ?? '';
    expect(logSection.trim().length).toBeGreaterThan(0);
    expect(logSection).toContain('- **Before:**');
    expect(logSection).toContain('- **After:**');
    expect(logSection).toContain('- **Why:**');
  });

  it('ensures AGENTS.md and CLAUDE.md reference docs/gdd.md, docs/gdd.html, and docs/gdd-changes.md', () => {
    const agents = fs.readFileSync(agentsPath, 'utf8');
    const claude = fs.readFileSync(claudePath, 'utf8');

    for (const doc of [agents, claude]) {
      expect(doc).toContain('docs/gdd.md');
      expect(doc).toContain('docs/gdd.html');
      expect(doc).toContain('docs/gdd-changes.md');
    }
  });
});
