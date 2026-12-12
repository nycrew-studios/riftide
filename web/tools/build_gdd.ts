import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const GDD_MD_PATH = path.join(REPO_ROOT, 'docs', 'gdd.md');
const CHANGES_MD_PATH = path.join(REPO_ROOT, 'docs', 'gdd-changes.md');
const CHANGES_DIR = path.join(REPO_ROOT, 'docs', 'gdd-changes');
const GDD_HTML_PATH = path.join(REPO_ROOT, 'docs', 'gdd.html');

// One change-log entry per file: docs/gdd-changes/YYYY-MM-DD-<slug>.md.
// Separate files let branches add entries without merge conflicts.
const ENTRY_FILE_RE = /^(\d{4}-\d{2}-\d{2})-[a-z0-9][a-z0-9-]*\.md$/;
const ENTRY_HEADING_RE = /^### (\d{4}-\d{2}-\d{2}) — .+$/m;

export interface ChangeEntry {
  file: string;
  markdown: string;
}

/** Reads docs/gdd-changes.md (intro) and every entry file, newest first. Throws on a bad entry. */
export function loadChangeEntries(changesDir: string = CHANGES_DIR): ChangeEntry[] {
  const files = fs
    .readdirSync(changesDir)
    .filter((f) => f.endsWith('.md'))
    .sort()
    .reverse();
  return files.map((file) => {
    const match = ENTRY_FILE_RE.exec(file);
    if (!match) {
      throw new Error(`docs/gdd-changes/${file}: name must be YYYY-MM-DD-<slug>.md (lowercase slug)`);
    }
    const markdown = fs.readFileSync(path.join(changesDir, file), 'utf8').trim() + '\n';
    const heading = ENTRY_HEADING_RE.exec(markdown);
    if (!heading || heading[1] !== match[1]) {
      throw new Error(`docs/gdd-changes/${file}: first line must be "### ${match[1]} — <summary>"`);
    }
    for (const bullet of ['- **Before:**', '- **After:**', '- **Why:**']) {
      if (!markdown.includes(bullet)) {
        throw new Error(`docs/gdd-changes/${file}: missing "${bullet}"`);
      }
    }
    return { file, markdown };
  });
}

/** Joins the intro (docs/gdd-changes.md) and all entries into the Markdown the HTML is built from. */
export function loadChangesMarkdown(): string {
  const intro = fs.readFileSync(CHANGES_MD_PATH, 'utf8').trimEnd();
  const entries = loadChangeEntries().map((e) => e.markdown.trimEnd());
  return `${intro}\n\n${entries.join('\n\n')}\n`;
}

export interface TocItem {
  id: string;
  title: string;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/`[^`]*`/g, (m) => m.slice(1, -1))
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function renderInline(raw: string): string {
  const codeSpans: string[] = [];
  let text = raw.replace(/`([^`]+)`/g, (_m, code: string) => {
    const idx = codeSpans.push(`<code>${escapeHtml(code)}</code>`) - 1;
    return `\u0000CODE${idx}\u0000`;
  });

  // Preserve explicit <br> tags used inside Markdown tables
  text = text.replace(/<br\s*\/?>/gi, '\u0000BR\u0000');
  text = escapeHtml(text);

  // Links [label](href)
  text = text.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_m, label: string, href: string) => {
    return `<a href="${href}">${label}</a>`;
  });

  // Bold + italic, bold, italic
  text = text.replace(/\*\*\*([^*]+)\*\*\*/g, '<strong><em>$1</em></strong>');
  text = text.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  text = text.replace(/\*([^*]+)\*/g, '<em>$1</em>');

  text = text.replace(/\u0000BR\u0000/g, '<br>');
  text = text.replace(/\u0000CODE(\d+)\u0000/g, (_m, i: string) => codeSpans[Number(i)] ?? '');
  return text;
}

function renderMermaidFlowchart(src: string): string {
  const nodes = new Map<string, string[]>();
  const edges: Array<{ from: string; to: string; label?: string }> = [];

  for (const rawLine of src.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('flowchart ')) continue;

    // Extract any node definitions Id["Label"] on the line
    const nodeRegex = /([A-Za-z0-9_]+)\["([^"]+)"\]/g;
    let match: RegExpExecArray | null;
    while ((match = nodeRegex.exec(line)) !== null) {
      nodes.set(match[1], match[2].split('\\n'));
    }

    // Strip node bracket payloads to parse edges cleanly
    const stripped = line.replace(/\[[^\]]+\]/g, '');
    const edgeMatch = stripped.match(/^([A-Za-z0-9_]+)\s*-->(?:\|"([^"]+)"\|)?\s*([A-Za-z0-9_]+)$/);
    if (edgeMatch) {
      edges.push({ from: edgeMatch[1], label: edgeMatch[2], to: edgeMatch[3] });
    }
  }

  if (nodes.size === 0) {
    return `<pre class="code-block"><code>${escapeHtml(src)}</code></pre>`;
  }

  const cardsHtml = Array.from(nodes.entries())
    .map(([id, lines]) => {
      const title = escapeHtml(lines[0] ?? id);
      const bullets = lines
        .slice(1)
        .map((b) => `<div class="flow-bullet">${escapeHtml(b)}</div>`)
        .join('');
      const tone =
        id.toLowerCase().includes('win')
          ? 'flow-node--win'
          : id.toLowerCase().includes('loss')
            ? 'flow-node--loss'
            : '';
      const outgoing = edges
        .filter((e) => e.from === id)
        .map((e) => {
          const targetTitle = (nodes.get(e.to)?.[0] ?? e.to).split('(')[0].trim();
          const tag = e.label ? `<span class="flow-edge-label">${escapeHtml(e.label)}</span> ` : '';
          return `<span class="flow-edge">${tag}→ ${escapeHtml(targetTitle)}</span>`;
        })
        .join(' ');
      return `<div class="flow-node ${tone}">
        <div class="flow-node-title">${title}</div>
        <div class="flow-node-body">${bullets}</div>
        ${outgoing ? `<div class="flow-node-edges">${outgoing}</div>` : ''}
      </div>`;
    })
    .join('\n');

  return `<div class="flow-grid" role="region" aria-label="Core Game Loop Diagram">${cardsHtml}</div>`;
}

export function renderMarkdown(md: string, opts: { collectToc?: boolean; idPrefix?: string } = {}): {
  html: string;
  toc: TocItem[];
} {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  const toc: TocItem[] = [];
  const prefix = opts.idPrefix ?? '';
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (line.trim() === '') {
      i++;
      continue;
    }

    // Fenced code blocks
    const fenceMatch = line.match(/^```(\S*)\s*$/);
    if (fenceMatch) {
      const lang = fenceMatch[1].toLowerCase();
      const buf: string[] = [];
      i++;
      while (i < lines.length && !lines[i].startsWith('```')) {
        buf.push(lines[i]);
        i++;
      }
      i++; // skip closing ```
      if (lang === 'mermaid') {
        out.push(renderMermaidFlowchart(buf.join('\n')));
      } else {
        out.push(`<pre class="code-block"><code data-lang="${escapeHtml(lang)}">${escapeHtml(buf.join('\n'))}</code></pre>`);
      }
      continue;
    }

    // Horizontal rule
    if (/^---+\s*$/.test(line.trim())) {
      out.push('<hr class="divider">');
      i++;
      continue;
    }

    // Headings
    const headingMatch = line.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const rawTitle = headingMatch[2].trim();
      const id = `${prefix}${slugify(rawTitle)}`;
      if (opts.collectToc && level === 2) {
        toc.push({ id, title: rawTitle.replace(/`/g, '') });
      }
      out.push(`<h${level} id="${id}">${renderInline(rawTitle)}</h${level}>`);
      i++;
      continue;
    }

    // Blockquote
    if (line.trimStart().startsWith('>')) {
      const qLines: string[] = [];
      while (i < lines.length && lines[i].trimStart().startsWith('>')) {
        qLines.push(lines[i].replace(/^\s*>\s?/, ''));
        i++;
      }
      out.push(`<blockquote class="callout">${renderInline(qLines.join(' '))}</blockquote>`);
      continue;
    }

    // GFM Table
    if (line.includes('|') && i + 1 < lines.length && /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])) {
      const parseRow = (r: string): string[] =>
        r
          .trim()
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((c) => c.trim());

      const headers = parseRow(line);
      const aligns = parseRow(lines[i + 1]).map((cell) => {
        if (cell.startsWith(':') && cell.endsWith(':')) return 'center';
        if (cell.endsWith(':')) return 'right';
        return 'left';
      });
      i += 2;
      const bodyRows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        bodyRows.push(parseRow(lines[i]));
        i++;
      }

      const thHtml = headers
        .map((h, idx) => `<th style="text-align:${aligns[idx] ?? 'left'}">${renderInline(h)}</th>`)
        .join('');
      const trsHtml = bodyRows
        .map(
          (row) =>
            `<tr>${row
              .map((cell, idx) => `<td style="text-align:${aligns[idx] ?? 'left'}">${renderInline(cell)}</td>`)
              .join('')}</tr>`
        )
        .join('\n');

      out.push(`<div class="table-wrap"><table><thead><tr>${thHtml}</tr></thead><tbody>${trsHtml}</tbody></table></div>`);
      continue;
    }

    // Lists (supports 1 level of nested sub-items)
    const listMatch = line.match(/^(\s*)([*-]|\d+\.)\s+(.+)$/);
    if (listMatch) {
      const ordered = /\d+\./.test(listMatch[2]);
      const tag = ordered ? 'ol' : 'ul';
      const items: string[] = [];

      while (i < lines.length) {
        const m = lines[i].match(/^(\s*)([*-]|\d+\.)\s+(.+)$/);
        if (!m) break;
        const indent = m[1].length;
        const content = m[3];
        i++;

        const subItems: string[] = [];
        while (i < lines.length) {
          const sub = lines[i].match(/^(\s+)([*-]|\d+\.)\s+(.+)$/);
          if (!sub || sub[1].length <= indent) break;
          subItems.push(`<li>${renderInline(sub[3])}</li>`);
          i++;
        }

        let diffClass = '';
        if (content.startsWith('**Before:**')) diffClass = ' class="diff-item diff-before"';
        else if (content.startsWith('**After:**')) diffClass = ' class="diff-item diff-after"';
        else if (content.startsWith('**Why:**')) diffClass = ' class="diff-item diff-why"';

        const subHtml = subItems.length > 0 ? `<ul>${subItems.join('')}</ul>` : '';
        items.push(`<li${diffClass}>${renderInline(content)}${subHtml}</li>`);
      }

      out.push(`<${tag}>${items.join('\n')}</${tag}>`);
      continue;
    }

    // Paragraph
    const pLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !lines[i].startsWith('#') &&
      !lines[i].startsWith('```') &&
      !lines[i].trimStart().startsWith('>') &&
      !/^---+\s*$/.test(lines[i].trim()) &&
      !/^(\s*)([*-]|\d+\.)\s+/.test(lines[i])
    ) {
      pLines.push(lines[i].trim());
      i++;
    }
    out.push(`<p>${renderInline(pLines.join(' '))}</p>`);
  }

  return { html: out.join('\n'), toc };
}

export function buildGddHtmlString(gddMd: string, changesMd: string): string {
  const sourceHash = crypto
    .createHash('sha256')
    .update(gddMd)
    .update('\n---GDD-CHANGES---\n')
    .update(changesMd)
    .digest('hex');

  const gddRendered = renderMarkdown(gddMd, { collectToc: true });
  const changesRendered = renderMarkdown(changesMd, { collectToc: false, idPrefix: 'chg-' });

  const tocLinks = gddRendered.toc
    .map((item) => `<a class="toc-link" href="#${item.id}">${escapeHtml(item.title)}</a>`)
    .join('\n');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="gdd-source-sha256" content="${sourceHash}">
<title>Riftide — Canonical Game Design Document</title>
<style>
  :root {
    --bg: #0b0d14;
    --card: #131724;
    --secondary: #1b2030;
    --border: rgba(212, 166, 86, 0.24);
    --border-subtle: rgba(255, 255, 255, 0.08);
    --fg: #eceaf0;
    --muted: #969cb2;
    --gold: #d4a656;
    --teal: #41d4d1;
    --crimson: #ea665d;
    --radius: 10px;
    --font-sans: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    --font-mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html { scroll-behavior: smooth; background: var(--bg); }
  body {
    background: radial-gradient(circle at 50% 0%, #171b2e 0%, var(--bg) 60%);
    color: var(--fg);
    font-family: var(--font-sans);
    line-height: 1.58;
    padding: 24px 20px 64px;
  }
  .shell { max-width: 1240px; margin: 0 auto; }
  .topbar {
    display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
    gap: 14px; padding-bottom: 16px; margin-bottom: 20px; border-bottom: 1px solid var(--border);
  }
  .kicker {
    font-size: 11px; font-weight: 700; letter-spacing: 0.16em; text-transform: uppercase;
    color: var(--gold); margin-bottom: 3px;
  }
  .brand-title { font-size: 24px; font-weight: 800; color: #fff; letter-spacing: 0.02em; }
  .meta-line { font-size: 11.5px; color: var(--muted); font-family: var(--font-mono); margin-top: 2px; }
  .controls { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
  .tab-btn {
    background: var(--card); color: var(--muted); border: 1px solid var(--border-subtle);
    padding: 8px 14px; border-radius: 8px; font-size: 13px; font-weight: 600; cursor: pointer;
  }
  .tab-btn:hover { color: #fff; border-color: var(--border); }
  .tab-btn.active {
    background: rgba(212, 166, 86, 0.15); color: var(--gold); border-color: var(--gold);
  }
  .search-input {
    background: var(--card); color: var(--fg); border: 1px solid var(--border-subtle);
    padding: 8px 12px; border-radius: 8px; font-size: 13px; min-width: 200px;
  }
  .search-input:focus { outline: none; border-color: var(--gold); }
  .layout {
    display: grid; grid-template-columns: 250px minmax(0, 1fr); gap: 24px; align-items: start;
  }
  .toc {
    position: sticky; top: 18px; background: var(--card); border: 1px solid var(--border-subtle);
    border-radius: var(--radius); padding: 14px; display: flex; flex-direction: column; gap: 6px;
  }
  .toc-heading {
    font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.12em;
    color: var(--gold); margin-bottom: 4px;
  }
  .toc-link {
    color: var(--muted); text-decoration: none; font-size: 12.5px; padding: 5px 8px;
    border-radius: 6px; transition: background 0.12s, color 0.12s;
  }
  .toc-link:hover { background: var(--secondary); color: #fff; }
  .doc-card {
    background: var(--card); border: 1px solid var(--border-subtle); border-radius: var(--radius);
    padding: 28px 32px; min-width: 0;
  }
  .hidden { display: none !important; }
  .doc-card h1 { font-size: 26px; color: #fff; margin-bottom: 14px; line-height: 1.25; }
  .doc-card h2 {
    font-size: 18px; color: var(--gold); text-transform: uppercase; letter-spacing: 0.06em;
    margin: 26px 0 12px; padding-bottom: 6px; border-bottom: 1px solid var(--border-subtle);
  }
  .doc-card h3 { font-size: 15.5px; color: #fff; margin: 18px 0 8px; }
  .doc-card h4 { font-size: 14px; color: var(--teal); margin: 14px 0 6px; }
  .doc-card p { margin-bottom: 12px; color: var(--fg); font-size: 14.5px; }
  .doc-card ul, .doc-card ol { margin: 0 0 14px 20px; display: flex; flex-direction: column; gap: 6px; }
  .doc-card li { font-size: 14px; color: var(--fg); }
  .doc-card li ul { margin-top: 6px; margin-bottom: 2px; }
  .doc-card a { color: var(--teal); text-decoration: none; }
  .doc-card a:hover { text-decoration: underline; }
  .doc-card code {
    font-family: var(--font-mono); font-size: 12.5px; background: var(--secondary);
    color: #f4d28c; padding: 2px 6px; border-radius: 5px; border: 1px solid rgba(255,255,255,0.06);
  }
  .callout {
    background: rgba(212, 166, 86, 0.09); border-left: 3px solid var(--gold);
    padding: 12px 16px; border-radius: 0 8px 8px 0; margin: 12px 0 18px; font-size: 14px;
  }
  .divider { border: 0; border-top: 1px solid var(--border-subtle); margin: 22px 0; }
  .table-wrap {
    width: 100%; overflow-x: auto; margin: 12px 0 18px; border: 1px solid var(--border-subtle);
    border-radius: 8px;
  }
  table { width: 100%; border-collapse: collapse; font-size: 13.5px; }
  th {
    background: var(--secondary); color: var(--gold); font-weight: 700; font-size: 12px;
    text-transform: uppercase; letter-spacing: 0.05em; padding: 10px 12px;
    border-bottom: 1px solid var(--border);
  }
  td { padding: 10px 12px; border-bottom: 1px solid var(--border-subtle); vertical-align: top; }
  tr:last-child td { border-bottom: 0; }
  .code-block {
    background: #090b11; border: 1px solid var(--border-subtle); border-radius: 8px;
    padding: 14px; overflow-x: auto; margin: 10px 0 16px;
  }
  .code-block code { background: none; border: 0; padding: 0; color: #d5d9e8; }
  .flow-grid {
    display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 12px;
    margin: 14px 0 18px;
  }
  .flow-node {
    background: var(--secondary); border: 1px solid var(--border); border-radius: 9px;
    padding: 12px 14px; display: flex; flex-direction: column; gap: 6px;
  }
  .flow-node--win { border-color: rgba(65, 212, 209, 0.45); }
  .flow-node--loss { border-color: rgba(234, 102, 93, 0.45); }
  .flow-node-title { font-size: 13.5px; font-weight: 700; color: var(--gold); }
  .flow-node--win .flow-node-title { color: var(--teal); }
  .flow-node--loss .flow-node-title { color: var(--crimson); }
  .flow-bullet { font-size: 12.5px; color: var(--fg); }
  .flow-node-edges {
    margin-top: auto; padding-top: 6px; border-top: 1px solid var(--border-subtle);
    font-size: 11.5px; font-family: var(--font-mono); color: var(--muted);
    display: flex; flex-wrap: wrap; gap: 6px;
  }
  .flow-edge-label { color: #fff; font-weight: 600; }
  .diff-item {
    list-style: none; margin-left: -16px; padding: 8px 12px; border-radius: 7px;
    border-left: 3px solid transparent; background: rgba(255, 255, 255, 0.025);
  }
  .diff-before { border-left-color: var(--crimson); background: rgba(234, 102, 93, 0.08); }
  .diff-after { border-left-color: var(--teal); background: rgba(65, 212, 209, 0.08); }
  .diff-why { border-left-color: var(--gold); background: rgba(212, 166, 86, 0.08); }
  @media (max-width: 960px) {
    body { padding: 14px 12px 40px; }
    .layout { grid-template-columns: 1fr; gap: 14px; }
    .toc {
      position: static; flex-direction: row; flex-wrap: nowrap; overflow-x: auto;
      align-items: center; padding: 8px 10px;
    }
    .toc-heading { margin-bottom: 0; margin-right: 6px; white-space: nowrap; }
    .toc-link { white-space: nowrap; background: var(--secondary); }
    .doc-card { padding: 18px 16px; }
    .search-input { min-width: 150px; flex: 1; }
  }
</style>
</head>
<body>
<div class="shell">
  <header class="topbar">
    <div>
      <div class="kicker">Riftide · Canonical Design Specification</div>
      <div class="brand-title">Game Design Document &amp; Decision Ledger</div>
      <div class="meta-line">Auto-generated from docs/gdd.md + docs/gdd-changes.md · Run "make gdd" to rebuild</div>
    </div>
    <div class="controls">
      <button type="button" class="tab-btn active" id="btn-tab-gdd" data-tab="gdd">GDD Specification</button>
      <button type="button" class="tab-btn" id="btn-tab-changes" data-tab="changes">Change History</button>
      <input type="search" id="gdd-search" class="search-input" placeholder="Filter sections..." aria-label="Filter GDD text">
    </div>
  </header>

  <div class="layout" id="view-gdd">
    <nav class="toc" aria-label="Table of Contents">
      <div class="toc-heading">Sections</div>
      ${tocLinks}
    </nav>
    <main class="doc-card" id="gdd-content">
      ${gddRendered.html}
    </main>
  </div>

  <div id="view-changes" class="hidden">
    <main class="doc-card" id="changes-content">
      ${changesRendered.html}
    </main>
  </div>
</div>

<script>
  (() => {
    const btnGdd = document.getElementById('btn-tab-gdd');
    const btnChanges = document.getElementById('btn-tab-changes');
    const viewGdd = document.getElementById('view-gdd');
    const viewChanges = document.getElementById('view-changes');
    const searchInput = document.getElementById('gdd-search');

    function setTab(tab) {
      const isChanges = tab === 'changes';
      btnGdd.classList.toggle('active', !isChanges);
      btnChanges.classList.toggle('active', isChanges);
      viewGdd.classList.toggle('hidden', isChanges);
      viewChanges.classList.toggle('hidden', !isChanges);
    }

    btnGdd.addEventListener('click', () => setTab('gdd'));
    btnChanges.addEventListener('click', () => setTab('changes'));
    if (window.location.hash === '#changes') setTab('changes');

    searchInput.addEventListener('input', () => {
      const q = searchInput.value.trim().toLowerCase();
      const activeRoot = viewChanges.classList.contains('hidden')
        ? document.getElementById('gdd-content')
        : document.getElementById('changes-content');
      for (const el of activeRoot.children) {
        if (!q || el.tagName === 'H1') {
          el.style.display = '';
        } else {
          el.style.display = el.textContent.toLowerCase().includes(q) ? '' : 'none';
        }
      }
    });
  })();
</script>
</body>
</html>
`;
}

function main(): void {
  const args = new Set(process.argv.slice(2));
  const buildOnce = (): boolean => {
    const gddMd = fs.readFileSync(GDD_MD_PATH, 'utf8');
    const changesMd = loadChangesMarkdown();
    const nextHtml = buildGddHtmlString(gddMd, changesMd);

    // docs/gdd.html is not committed, so --check validates the sources and proves the build runs.
    if (args.has('--check')) {
      console.log(
        `OK: ${loadChangeEntries().length} change-log entries valid; docs/gdd.md builds (${Buffer.byteLength(nextHtml)} bytes)`,
      );
      return true;
    }

    fs.writeFileSync(GDD_HTML_PATH, nextHtml, 'utf8');
    console.log(`Generated ${path.relative(REPO_ROOT, GDD_HTML_PATH)} (${Buffer.byteLength(nextHtml)} bytes)`);
    return true;
  };

  const ok = buildOnce();
  if (!ok) process.exit(1);

  if (args.has('--watch')) {
    console.log('Watching docs/gdd.md, docs/gdd-changes.md and docs/gdd-changes/ for changes...');
    const rebuild = (): void => {
      try {
        buildOnce();
      } catch (err) {
        console.error('Failed rebuilding docs/gdd.html:', err);
      }
    };
    for (const target of [GDD_MD_PATH, CHANGES_MD_PATH]) {
      fs.watchFile(target, { interval: 400 }, rebuild);
    }
    fs.watch(CHANGES_DIR, rebuild);
  }
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  main();
}
