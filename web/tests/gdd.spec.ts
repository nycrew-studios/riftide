import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildGddHtmlString, loadChangeEntries, loadChangesMarkdown } from '../tools/build_gdd';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');

describe('Canonical GDD, HTML build & change-history invariants', () => {
  const gddMdPath = path.join(REPO_ROOT, 'docs', 'gdd.md');
  const changesDirPath = path.join(REPO_ROOT, 'docs', 'gdd-changes');
  const agentsPath = path.join(REPO_ROOT, 'AGENTS.md');
  const claudePath = path.join(REPO_ROOT, 'CLAUDE.md');

  it('builds docs/gdd.html from docs/gdd.md and one change-log entry per file', () => {
    const gddMd = fs.readFileSync(gddMdPath, 'utf8');
    const entries = loadChangeEntries();
    expect(entries.length).toBeGreaterThan(0);

    const html = buildGddHtmlString(gddMd, loadChangesMarkdown());
    const entryHeadings = html.match(/<h3 id="chg-/g) ?? [];
    expect(entryHeadings.length).toBe(entries.length);
  });

  it('rejects change-log entry files that break the naming or Before / After / Why rules', () => {
    const entries = loadChangeEntries();
    for (const entry of entries) {
      expect(entry.file).toMatch(/^\d{4}-\d{2}-\d{2}-[a-z0-9][a-z0-9-]*\.md$/);
      expect(entry.markdown).toContain('- **Before:**');
      expect(entry.markdown).toContain('- **After:**');
      expect(entry.markdown).toContain('- **Why:**');
    }
    expect(fs.readdirSync(changesDirPath).filter((f) => f.endsWith('.md'))).toHaveLength(entries.length);
  });

  it('ensures AGENTS.md and CLAUDE.md reference docs/gdd.md and the docs/gdd-changes/ folder', () => {
    const agents = fs.readFileSync(agentsPath, 'utf8');
    const claude = fs.readFileSync(claudePath, 'utf8');

    for (const doc of [agents, claude]) {
      expect(doc).toContain('docs/gdd.md');
      expect(doc).toContain('docs/gdd-changes/');
    }
  });
});
