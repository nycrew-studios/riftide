#!/usr/bin/env python3
"""Riftide UI art generator (hero splash art, ability icons, item icons, map cards, backdrops).

Reads prompts from `web/tools/ui_art_manifest.json`, renders each asset through the OpenAI
Images API, and writes web-ready `.webp` files into `web/public/ui/`. Raw full-resolution
PNGs are cached in `web/ui-art-raw/` (gitignored) so post-processing can be re-run for free.

Usage (from repo root, key supplied via environment only — never commit it):
    OPENAI_API_KEY=... python web/tools/generate_ui_art.py                 # everything missing
    OPENAI_API_KEY=... python web/tools/generate_ui_art.py --only hero_sword,skill_sword_q
    python web/tools/generate_ui_art.py --post-only                        # re-crop / re-encode from raw cache
    python web/tools/generate_ui_art.py --list
"""
from __future__ import annotations

import argparse
import base64
import io
import json
import os
import sys
import time
import urllib.error
import urllib.request
import uuid
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

from PIL import Image

REPO_ROOT = Path(__file__).resolve().parents[2]
MANIFEST_PATH = Path(__file__).with_name('ui_art_manifest.json')
RAW_DIR = REPO_ROOT / 'web' / 'ui-art-raw'
OUT_DIR = REPO_ROOT / 'web' / 'public' / 'ui'
API_BASE = 'https://api.openai.com/v1'


def load_manifest() -> dict:
    return json.loads(MANIFEST_PATH.read_text(encoding='utf-8'))


def build_prompt(manifest: dict, asset: dict) -> str:
    style = manifest['styles'][asset['style']]
    return f"{asset['prompt'].strip()}\n\n{style.strip()}"


def _post(url: str, body: bytes, content_type: str, api_key: str, timeout: int = 600) -> dict:
    req = urllib.request.Request(
        url,
        data=body,
        method='POST',
        headers={'Authorization': f'Bearer {api_key}', 'Content-Type': content_type},
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode('utf-8'))
    except urllib.error.HTTPError as err:
        detail = err.read().decode('utf-8', errors='replace')
        raise RuntimeError(f'HTTP {err.code}: {detail[:600]}') from None


def _multipart(fields: dict[str, str], files: list[tuple[str, str, bytes]]) -> tuple[bytes, str]:
    boundary = f'----riftide{uuid.uuid4().hex}'
    buf = io.BytesIO()
    for name, value in fields.items():
        buf.write(f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n{value}\r\n'.encode())
    for name, filename, data in files:
        buf.write(
            f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"; filename="{filename}"\r\n'
            f'Content-Type: image/png\r\n\r\n'.encode()
        )
        buf.write(data)
        buf.write(b'\r\n')
    buf.write(f'--{boundary}--\r\n'.encode())
    return buf.getvalue(), f'multipart/form-data; boundary={boundary}'


def request_image(manifest: dict, asset: dict, model: str, api_key: str) -> bytes:
    """Returns raw PNG bytes for one asset (reference-guided edit when `refs` is set)."""
    params = {
        'model': model,
        'prompt': build_prompt(manifest, asset),
        'size': asset.get('size', '1024x1024'),
        'quality': asset.get('quality', 'medium'),
        'n': 1,
    }
    if asset.get('transparent'):
        params['background'] = 'transparent'
        params['output_format'] = 'png'

    refs = asset.get('refs') or []
    if refs:
        files = []
        for ref in refs:
            ref_path = REPO_ROOT / ref
            files.append(('image[]', ref_path.name, ref_path.read_bytes()))
        body, ctype = _multipart({k: str(v) for k, v in params.items()}, files)
        payload = _post(f'{API_BASE}/images/edits', body, ctype, api_key)
    else:
        payload = _post(
            f'{API_BASE}/images/generations', json.dumps(params).encode('utf-8'), 'application/json', api_key
        )

    entry = payload['data'][0]
    if entry.get('b64_json'):
        return base64.b64decode(entry['b64_json'])
    with urllib.request.urlopen(entry['url'], timeout=300) as resp:
        return resp.read()


def cover_crop(img: Image.Image, width: int, height: int, focus: tuple[float, float]) -> Image.Image:
    """Scale-to-cover then crop around a normalized focus point (0..1, 0..1)."""
    scale = max(width / img.width, height / img.height)
    resized = img.resize((max(width, round(img.width * scale)), max(height, round(img.height * scale))), Image.LANCZOS)
    max_x, max_y = resized.width - width, resized.height - height
    left = min(max_x, max(0, round(resized.width * focus[0] - width / 2)))
    top = min(max_y, max(0, round(resized.height * focus[1] - height / 2)))
    return resized.crop((left, top, left + width, top + height))


def fit_alpha_square(img: Image.Image, size: int, pad: float) -> Image.Image:
    """Trim transparent margins, then center the subject on a square transparent canvas."""
    rgba = img.convert('RGBA')
    bbox = rgba.getchannel('A').point(lambda a: 255 if a > 12 else 0).getbbox()
    if bbox:
        rgba = rgba.crop(bbox)
    inner = max(1, round(size * (1 - 2 * pad)))
    scale = min(inner / rgba.width, inner / rgba.height)
    rgba = rgba.resize((max(1, round(rgba.width * scale)), max(1, round(rgba.height * scale))), Image.LANCZOS)
    canvas = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    canvas.paste(rgba, ((size - rgba.width) // 2, (size - rgba.height) // 2), rgba)
    return canvas


def post_process(asset: dict) -> list[Path]:
    """Converts the cached raw PNG into every web-ready output declared on the asset."""
    raw_path = RAW_DIR / f"{asset['id']}.png"
    src = Image.open(raw_path)
    written: list[Path] = []
    for out in asset['outputs']:
        dest = OUT_DIR / out['file']
        dest.parent.mkdir(parents=True, exist_ok=True)
        img = src
        region = out.get('region')
        if region:  # normalized [left, top, right, bottom] sub-rectangle of the raw image
            img = img.crop(
                (
                    round(region[0] * src.width),
                    round(region[1] * src.height),
                    round(region[2] * src.width),
                    round(region[3] * src.height),
                )
            )
        if asset.get('transparent'):
            img = fit_alpha_square(img, out['w'], out.get('pad', 0.04))
        else:
            img = cover_crop(img.convert('RGB'), out['w'], out['h'], tuple(out.get('focus', (0.5, 0.5))))
        img.save(dest, 'WEBP', quality=out.get('q', 84), method=6)
        written.append(dest)
    return written


def render_asset(manifest: dict, asset: dict, model: str, api_key: str, force: bool) -> str:
    raw_path = RAW_DIR / f"{asset['id']}.png"
    if force or not raw_path.exists():
        last_err: Exception | None = None
        for attempt in range(3):
            try:
                data = request_image(manifest, asset, model, api_key)
                RAW_DIR.mkdir(parents=True, exist_ok=True)
                raw_path.write_bytes(data)
                last_err = None
                break
            except Exception as err:  # noqa: BLE001 - retry transient API failures
                last_err = err
                time.sleep(4 * (attempt + 1))
        if last_err is not None:
            return f"FAIL  {asset['id']}: {last_err}"
        status = 'gen '
    else:
        status = 'skip'
    outs = post_process(asset)
    total_kb = sum(p.stat().st_size for p in outs) / 1024
    return f"{status}  {asset['id']} -> {', '.join(p.name for p in outs)} ({total_kb:.0f} KB)"


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--only', default='', help='Comma-separated asset ids or id prefixes (e.g. "hero_,skill_sword_q")')
    ap.add_argument('--model', default='', help='Override the manifest image model')
    ap.add_argument('--force', action='store_true', help='Re-render even when a raw PNG is cached')
    ap.add_argument('--post-only', action='store_true', help='Only re-run crop/encode from the raw cache')
    ap.add_argument('--raw-suffix', default='', help='Write raw output as <id><suffix>.png only (model A/B tests)')
    ap.add_argument('--workers', type=int, default=4)
    ap.add_argument('--list', action='store_true')
    args = ap.parse_args()

    manifest = load_manifest()
    assets = manifest['assets']
    if args.only:
        wanted = [w.strip() for w in args.only.split(',') if w.strip()]
        assets = [a for a in assets if any(a['id'] == w or a['id'].startswith(w) for w in wanted)]
    if args.list:
        for a in assets:
            print(f"{a['id']:28s} {a.get('size', '1024x1024'):10s} {a.get('quality', 'medium'):7s} {a['style']}")
        print(f'{len(assets)} assets')
        return 0

    if args.post_only:
        for a in assets:
            if (RAW_DIR / f"{a['id']}.png").exists():
                print('post ', a['id'], '->', ', '.join(p.name for p in post_process(a)))
            else:
                print('MISSING raw for', a['id'])
        return 0

    api_key = os.environ.get('OPENAI_API_KEY', '')
    if not api_key:
        print('OPENAI_API_KEY is not set in the environment.', file=sys.stderr)
        return 2
    model = args.model or manifest['model']

    if args.raw_suffix:  # A/B probe: raw PNG only, never touches web/public/ui
        RAW_DIR.mkdir(parents=True, exist_ok=True)
        for a in assets:
            t0 = time.time()
            data = request_image(manifest, a, model, api_key)
            dest = RAW_DIR / f"{a['id']}{args.raw_suffix}.png"
            dest.write_bytes(data)
            print(f'probe {dest.name} via {model} in {time.time() - t0:.0f}s ({len(data) / 1024:.0f} KB)')
        return 0

    failures = 0
    with ThreadPoolExecutor(max_workers=max(1, args.workers)) as pool:
        futures = [pool.submit(render_asset, manifest, a, model, api_key, args.force) for a in assets]
        for fut in as_completed(futures):
            line = fut.result()
            failures += line.startswith('FAIL')
            print(line, flush=True)
    print(f'done: {len(assets) - failures}/{len(assets)} ok via {model}')
    return 1 if failures else 0


if __name__ == '__main__':
    sys.exit(main())
