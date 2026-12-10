/**
 * Renders a compiled map's top-down design blueprint to SVG (rooms by zone colour, walls, doorways,
 * cover pillars, chests, monster spawns, seams and squad seats). With a spawn plan beside the map
 * (web/maps/<name>.spawnplan.json) it also draws every Trios yard and Solo billet pad.
 *
 *   cd web && npx tsx tools/render_map_svg.ts rupture_valley ../docs/maps/rupture_valley.svg
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CompiledVisualManifest } from '../src/world/mapTypes';

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const name = process.argv[2] ?? 'rupture_valley';
const out = path.resolve(process.argv[3] ?? path.join(webRoot, '..', 'docs', 'maps', `${name}.svg`));
const v = JSON.parse(fs.readFileSync(path.join(webRoot, 'public', 'maps', `${name}.visual.json`), 'utf8')) as CompiledVisualManifest;
const planPath = path.join(webRoot, 'maps', `${name}.spawnplan.json`);
interface PlanSeat { x: number; z: number }
const plan = fs.existsSync(planPath)
  ? (JSON.parse(fs.readFileSync(planPath, 'utf8')) as { camps: Array<{ id: string; trioSeats: PlanSeat[]; soloPads: PlanSeat[] }> })
  : null;

const S = 4; // px per metre
const M = 40; // margin px
const { minX, maxX, minZ, maxZ } = v.bounds;
const W = (maxX - minX) * S + M * 2;
const H = (maxZ - minZ) * S + M * 2 + 70;
const px = (x: number) => ((x - minX) * S + M).toFixed(1);
const pz = (z: number) => ((z - minZ) * S + M).toFixed(1);
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

const MOB: Record<string, string> = { bellwarden: '#ff2d55', grunt_elite: '#ff7a45', remnant_bulwark: '#ff9f1c', lamplighter: '#ffd166', wretch: '#c084fc', grunt: '#f87171' };
const CHEST: Record<string, string> = { common: '#cbd5e1', rare: '#60a5fa', vault: '#facc15' };
const parts: string[] = [];
parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="Inter,Segoe UI,sans-serif">`);
parts.push(`<rect width="100%" height="100%" fill="#0b0d14"/>`);
for (const r of v.rooms) {
  parts.push(`<rect x="${px(r.minX)}" y="${pz(r.minZ)}" width="${((r.maxX - r.minX) * S).toFixed(1)}" height="${((r.maxZ - r.minZ) * S).toFixed(1)}" fill="${r.zoneColor ?? '#334155'}" fill-opacity="0.28"/>`);
}
for (const w of v.wallSegments) {
  parts.push(`<line x1="${px(w.ax)}" y1="${pz(w.az)}" x2="${px(w.bx)}" y2="${pz(w.bz)}" stroke="#e2e8f0" stroke-width="${(w.radius * 2 * S).toFixed(1)}" stroke-linecap="square" opacity="0.85"/>`);
}
for (const p of v.pillars) {
  const low = p.height < 2.5;
  parts.push(`<circle cx="${px(p.x)}" cy="${pz(p.z)}" r="${(p.radius * S).toFixed(1)}" fill="${low ? '#78716c' : '#a8a29e'}" stroke="#1c1917" stroke-width="1"${low ? ' stroke-dasharray="2 2"' : ''}/>`);
}
for (const c of v.chests) {
  parts.push(`<rect x="${(Number(px(c.x)) - 5).toFixed(1)}" y="${(Number(pz(c.z)) - 4).toFixed(1)}" width="10" height="8" rx="1.5" fill="${CHEST[c.rarity]}" stroke="#0b0d14"/>`);
}
for (const s of v.spawns) {
  const r = s.isKeeper ? 9 : 4.5;
  parts.push(`<polygon points="${px(s.x)},${(Number(pz(s.z)) - r).toFixed(1)} ${(Number(px(s.x)) + r).toFixed(1)},${(Number(pz(s.z)) + r).toFixed(1)} ${(Number(px(s.x)) - r).toFixed(1)},${(Number(pz(s.z)) + r).toFixed(1)}" fill="${MOB[s.kind] ?? '#f87171'}" stroke="#0b0d14"/>`);
}
for (const s of v.seams) {
  parts.push(`<circle cx="${px(s.x)}" cy="${pz(s.z)}" r="${1.5 * S}" fill="#41d4d1" fill-opacity="0.35" stroke="#41d4d1" stroke-width="2.5"/>`);
  parts.push(`<circle cx="${px(s.x)}" cy="${pz(s.z)}" r="${12 * S}" fill="none" stroke="#41d4d1" stroke-opacity="0.35" stroke-dasharray="6 6"/>`);
  parts.push(`<text x="${px(s.x)}" y="${(Number(pz(s.z)) - 10).toFixed(1)}" fill="#41d4d1" font-size="12" font-weight="700" text-anchor="middle">${esc(s.label)}</text>`);
}
if (plan) {
  for (const c of plan.camps) {
    for (const s of c.trioSeats) parts.push(`<circle cx="${px(s.x)}" cy="${pz(s.z)}" r="3.2" fill="#38bdf8" stroke="#0b0d14"/>`);
    for (const s of c.soloPads) parts.push(`<rect x="${(Number(px(s.x)) - 4).toFixed(1)}" y="${(Number(pz(s.z)) - 4).toFixed(1)}" width="8" height="8" fill="none" stroke="#a3e635" stroke-width="2" transform="rotate(45 ${px(s.x)} ${pz(s.z)})"/>`);
    const t = c.trioSeats[0];
    parts.push(`<text x="${px(t.x + 1.5)}" y="${(Number(pz(t.z)) + 18).toFixed(1)}" fill="#7dd3fc" font-size="11" font-weight="700" text-anchor="middle">${c.id}</text>`);
  }
} else {
  for (const sq of v.squadStarts) for (const s of sq) parts.push(`<circle cx="${px(s.x)}" cy="${pz(s.z)}" r="3.2" fill="#38bdf8"/>`);
}
for (const r of v.rooms) {
  if ((r.maxX - r.minX) * (r.maxZ - r.minZ) < 300 || r.role === 'tunnel') continue;
  const label = r.name.replace(/^(North|East|South|West) /, '').replace(/ \(.*\)$/, '');
  parts.push(`<text x="${px((r.minX + r.maxX) / 2)}" y="${(Number(pz(r.minZ)) + 13).toFixed(1)}" fill="#e2e8f0" fill-opacity="0.8" font-size="10" text-anchor="middle">${esc(label)}</text>`);
}
const ly = H - 50;
const legend: Array<[string, string]> = [
  ['#38bdf8', 'Trio seat'], ['#a3e635', 'Solo pad'], ['#41d4d1', 'Extraction seam'], ['#facc15', 'Vault chest'], ['#60a5fa', 'Rich chest'],
  ['#cbd5e1', 'Common chest'], ['#ff2d55', 'Boss (Keeper)'], ['#f87171', 'Monster'], ['#a8a29e', 'Column / tree'], ['#78716c', 'Low cover'],
];
legend.forEach(([c, t], i) => {
  const x = M + (i % 5) * 190;
  const y = ly + Math.floor(i / 5) * 22;
  parts.push(`<rect x="${x}" y="${y - 9}" width="12" height="12" fill="${c}"/><text x="${x + 18}" y="${y + 1}" fill="#cbd5e1" font-size="12">${t}</text>`);
});
parts.push(`<text x="${W - M}" y="${ly}" fill="#94a3b8" font-size="12" text-anchor="end">${esc(name)} · ${(maxX - minX).toFixed(0)} m x ${(maxZ - minZ).toFixed(0)} m · 1 grid = 2 m · north up</text>`);
parts.push('</svg>');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, parts.join('\n'), 'utf8');
console.log(`[render_map_svg] ${name} -> ${out}`);
