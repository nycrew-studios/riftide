// Touch controls (844×390 landscape): the left move stick, the USE button, and the right thumb arc. The arc is the kit bar
// itself (`.touch-arc`): Light is a 76 px aim-and-attack stick (`.stick-right`), the other five plates are 48 px chips.
import './hud.css';
import type { UnifiedInput } from '../../sim/input';
import type { KitBar } from './kitBar';
import { el } from './dom';

/** Dead-centre travel of a stick knob, in px. */
export const STICK_MAX_R = 36;

/** Pure: a pointer offset from the stick centre, clamped to `maxR`, as a knob offset and a -1..1 vector. */
export function stickVector(dx: number, dy: number, maxR: number = STICK_MAX_R): { x: number; y: number; nx: number; ny: number } {
  const d = Math.hypot(dx, dy);
  const k = d > maxR ? maxR / d : 1;
  const x = dx * k;
  const y = dy * k;
  return { x, y, nx: x / maxR, ny: y / maxR };
}

function wireStick(pad: HTMLElement, knob: HTMLElement, cb: (nx: number, nz: number, active: boolean) => void): void {
  let activeId: number | null = null;
  const update = (clientX: number, clientY: number) => {
    const rect = pad.getBoundingClientRect();
    const v = stickVector(clientX - (rect.left + rect.width / 2), clientY - (rect.top + rect.height / 2));
    knob.style.transform = `translate(${v.x}px, ${v.y}px)`;
    cb(v.nx, v.ny, true);
  };
  pad.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    activeId = e.pointerId;
    pad.setPointerCapture(e.pointerId);
    pad.classList.add('is-drag');
    update(e.clientX, e.clientY);
  });
  pad.addEventListener('pointermove', (e) => {
    if (e.pointerId !== activeId) return;
    update(e.clientX, e.clientY);
  });
  const end = (e: PointerEvent) => {
    if (e.pointerId !== activeId) return;
    activeId = null;
    pad.classList.remove('is-drag');
    knob.style.transform = 'translate(0px, 0px)';
    cb(0, 0, false);
  };
  pad.addEventListener('pointerup', end);
  pad.addEventListener('pointercancel', end);
}

/** Builds the touch layer. Not touch: an empty hidden layer, so `#touch-controls` always exists. */
export function buildTouchControls(input: UnifiedInput, kit: KitBar): HTMLElement {
  const layer = el('div', 'touch-layer');
  layer.id = 'touch-controls';
  if (!input.isTouchMode) {
    layer.classList.add('hidden');
    return layer;
  }

  // Left virtual move stick
  const movePad = el('div', 'stick-pad stick-left');
  const moveKnob = el('div', 'stick-knob');
  movePad.append(moveKnob);
  wireStick(movePad, moveKnob, (nx, nz) => input.setTouchMove(nx, nz));

  // Right: Light is the aim stick and the attack. Its knob is a small ring over the plate.
  const light = kit.plateEl('light');
  light.classList.add('stick-right');
  const aimKnob = el('span', 'stick-knob aim-knob');
  aimKnob.setAttribute('aria-hidden', 'true');
  light.append(aimKnob);
  wireStick(light, aimKnob, (nx, nz, active) => {
    input.setTouchAim(nx, nz, active);
    input.setTouchAttack(active);
  });
  kit.element.classList.add('touch-arc');

  // USE: F on touch (open a chest, revive, step into a rift). 46 px, always in reach of the right thumb.
  const use = el('button', 'rc-btn hud-touchact tb-use', 'USE');
  use.type = 'button';
  use.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    use.classList.add('pressed');
    input.setTouchInteract(true);
  });
  const release = () => {
    use.classList.remove('pressed');
    input.setTouchInteract(false);
  };
  use.addEventListener('pointerup', release);
  use.addEventListener('pointercancel', release);

  layer.append(movePad, use);
  return layer;
}
