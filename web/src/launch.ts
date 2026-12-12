import './ui/launch.css';
import { mapArtUrl } from './ui/art';
import { getMapTitle, isBuiltInMap, normalizeMapId } from './world/mapId';

// SPEC-0021 AC-49. The entry stays independent of Three and the simulation.
// An unavailable game chunk must leave the same way back as a failed map.
const screen = document.getElementById('launch')!;
const status = screen.querySelector('[role=status]')!;
screen.querySelector('a')?.remove();
const retry = screen.querySelector('button')!;
const setStage = (stage: string) => { status.textContent = stage; };
const offerRetry = () => { retry.hidden = false; };
retry.onclick = () => location.reload();
const slow = window.setTimeout(offerRetry, 15000);

// The title painting stays behind the destination until its image is ready.
// Custom Map Studio exports can have no painting. Never wait on art to start.
const requestedMap = new URLSearchParams(location.search).get('map')?.trim() || document.documentElement.dataset.defaultMap;
const mapId = normalizeMapId(requestedMap);
if (isBuiltInMap(mapId)) {
  const name = document.createElement('div');
  name.className = 'launch-map-name';
  name.textContent = getMapTitle(mapId);
  screen.prepend(name);

  const art = new Image();
  art.className = 'launch-map-art';
  art.alt = '';
  art.draggable = false;
  art.onload = () => {
    if (screen.isConnected) screen.prepend(art);
  };
  art.src = mapArtUrl(mapId);
}

// The HUD mounts before the first frame. Keep its global hotkeys inactive until then.
const guard = (e: KeyboardEvent) => e.stopImmediatePropagation();
window.addEventListener('keydown', guard, true);
document.getElementById('ui-root')!.inert = true;
void import('./main').then(({ bootstrap }) => bootstrap(setStage)).then(() => {
  clearTimeout(slow);
  window.removeEventListener('keydown', guard, true);
  document.getElementById('ui-root')!.inert = false;
  screen.remove();
}).catch((err) => {
  clearTimeout(slow);
  console.error('Riftide failed to initialize', err);
  screen.classList.add('failed');
  setStage('Riftide could not start. Try again.');
  offerRetry();
  retry.focus();
});
