import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '../..');
const posesDir = path.join(repoRoot, 'poses');
const outFile = path.join(repoRoot, 'web/public/poses-bundle.json');

function readText(relPath: string): string {
  return fs.readFileSync(path.join(posesDir, relPath), 'utf8');
}

function readOptionalText(relPath: string): string | undefined {
  const full = path.join(posesDir, relPath);
  if (!fs.existsSync(full)) {
    return undefined;
  }
  return fs.readFileSync(full, 'utf8');
}

function readJsonDir(subDir: string, exclude: Set<string> = new Set()): Record<string, string> {
  const dir = path.join(posesDir, subDir);
  const result: Record<string, string> = {};
  if (!fs.existsSync(dir)) {
    return result;
  }
  const names = fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isFile() && d.name.endsWith('.json') && !exclude.has(d.name))
    .map((d) => d.name)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  for (const name of names) {
    result[name] = fs.readFileSync(path.join(dir, name), 'utf8');
  }
  return result;
}

const bundle: Record<string, unknown> = {
  moves: readJsonDir('moves'),
  reactions: readText('reactions.json'),
  actors: readText('actors.json'),
  arena: readText('arena.json'),
  rules: readText('dungeon/rules.json'),
};

const optionalFields: Array<[string, string]> = [
  ['sides', 'sides.json'],
  ['items', 'items.json'],
  ['raid', 'raid.json'],
  ['net', 'net.json'],
  ['progression', 'progression.json'],
  ['skill_rules', 'skills/rules.json'],
  ['classes', 'expedition/classes.json'],
  ['balance', 'balance.json'],
  ['merchants', 'merchants.json'],
  ['contracts', 'contracts.json'],
  ['tasks', 'tasks.json'],
  ['market', 'market.json'],
  ['stash', 'stash.json'],
  ['durability', 'durability.json'],
  ['save', 'save.json'],
];

for (const [key, relPath] of optionalFields) {
  const text = readOptionalText(relPath);
  if (text !== undefined) {
    bundle[key] = text;
  }
}

const skills = readJsonDir('skills', new Set(['rules.json']));
if (Object.keys(skills).length > 0) {
  bundle.skills = skills;
}

fs.mkdirSync(path.dirname(outFile), { recursive: true });
const serialized = JSON.stringify(bundle);
fs.writeFileSync(outFile, serialized, 'utf8');

const moveCount = Object.keys(bundle.moves as Record<string, string>).length;
const skillCount = Object.keys(skills).length;
console.log(
  `Packed poses bundle -> ${path.relative(repoRoot, outFile)} (${moveCount} moves, ${skillCount} skill trees, ${(serialized.length / 1024).toFixed(1)} KiB)`
);
