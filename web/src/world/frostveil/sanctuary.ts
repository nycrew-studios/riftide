import { GeoBuilder } from '../hollow/hollowGeo';
import { makeRng, rgb, shade, type RGB } from '../hollow/hollowPalette';
import type { CompiledVisualManifest } from '../mapTypes';

const stone = rgb('#35465e'), trim = rgb('#b08054'), frost = rgb('#d0edff');
const fire = shade(rgb('#ffb050'), 3.5), azure = shade(rgb('#65f5ff'), 2.2);

function diamond(g: GeoBuilder, x: number, y: number, z: number, r: number, h: number, color: RGB) {
  g.prism(x, y - h, z, 0.001, r, h, 5, color);
  g.prism(x, y, z, r, 0, h, 5, color);
}

export function buildSanctuary(m: CompiledVisualManifest, rock: GeoBuilder, light: GeoBuilder) {
  const rng = makeRng('Winter Court');
  const keeper = m.spawns.find(p => p.isKeeper);
  if (keeper) {
    const { x, z } = keeper;
    // The half-buried star compass is flush to the snow, with missing stones.
    for (let i = 0; i < 48; i++) {
      const a = i * Math.PI / 24;
      const dx = Math.sin(a), dz = Math.cos(a);
      if (rng() < 0.19) continue;
      rock.box(x+dx*5, 0, z+dz*5, 0.615, 0.014, 0.55, shade(stone, 1.4+rng()), frost, { yaw:a });
      rock.box(x+dx*4.64, 0, z+dz*4.64, 0.6, 0.017, 0.065, trim, trim, { yaw:a });
      if (i % 3 === 0) {
        const d = i % 6 === 0 ? 1.2 : 0.55;
        rock.tri(x+dx*4.38-dz*0.24, 0.012, z+dz*4.38+dx*0.24,
          x+dx*4.38+dz*0.24, 0.012, z+dz*4.38-dx*0.24,
          x+dx*(4.38-d), 0.012, z+dz*(4.38-d), stone, x, -1, z);
      }
    }
  }
  for (const { kind, x, z, radius: r, height: h } of m.pillars) {
    if (kind !== 'column') continue;
    const yaw = Math.PI / 8;
    rock.prism(x, 0, z, r, r*0.74, 0.65, 8, stone, frost, yaw);
    rock.prism(x, 0.62, z, r*0.69, r*0.49, h-0.64, 8, stone, frost, yaw);
    for (const y of [0.58, 0.87, h-0.6, h-0.26]) {
      rock.prism(x, y, z, r*0.78, r*0.78, 0.1, 8, trim, trim, yaw);
    }
    rock.prism(x, h-0.2, z, r*0.6, r, 0.2, 8, stone, frost, yaw);
    rock.blob(x, h, z, r*1.15, 0.25, r*1.15, frost, rng);
    diamond(light, x, h*0.55, z+r*0.55, 0.14, h*0.21, azure);
    for (let i = 0; i < 11; i++) {
      const angle = i * 2.4;
      const length = 0.25 + rng()*0.85;
      rock.prism(x+Math.cos(angle)*r*0.83, h-length, z+Math.sin(angle)*r*0.83, 0.003, 0.11, length, 4, frost);
    }
    if (h < 6 || !keeper) continue;
    // Two inward curling antlers frame the vault, without an invisible door below.
    const sign = Math.sign(keeper.x - x);
    for (let i = 0; i < 5; i++) {
      const dx = sign * (0.12*i*i);
      const leanX = sign * (0.12*(2*i+1));
      rock.box(x+dx, h-1.4+i*0.52, z, 0.82-0.11*i, 0.54, 0.7, stone, frost, { leanX });
      rock.box(x+dx, h-1.4+i*0.52, z+0.36, 0.09, 0.54, 0.04, trim, trim, { leanX });
    }
    if (sign === 1) {
      diamond(light, keeper.x, h-0.1, z, 0.48, 0.9, azure);
      diamond(light, keeper.x, h-1.38, z, 0.17, 0.26, azure);
    }
  }
  for (const { x, z } of m.braziers) {
    rock.prism(x, 0, z, 0.34, 0.18, 0.62, 6, stone);
    rock.prism(x, 0.56, z, 0.19, 0.44, 0.18, 6, trim);
    light.prism(x, 0.73, z, 0.35, 0.26, 0.22, 7, fire);
    for (let i = 0; i < 9; i++) {
      const a = i * 2.4;
      const dx = Math.sin(a)*0.22, dz = Math.cos(a)*0.22;
      light.box(x+dx, 0.79, z+dz, 0.17, 0.24+rng()*0.47, 0.16, fire, fire, { taper:0.01, leanX:0.13-dx });
      diamond(light, x+dx+0.24, 1.2+rng()*0.75, z+dz, 0.023, 0.045, fire);
    }
  }
}
