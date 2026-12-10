import {
  canLearnNode,
  canUnlearnNode,
  formatSkillMod,
  spentPointsInTree,
  xpProgressInLevel,
} from '../../meta/catalog';
import type {
  MetaBackend,
  MetaSnapshot,
  ServerClassId,
  SkillNodeDef,
} from '../../meta/types';
import { hasSkillArt, heroPortraitUrl, skillArtImg } from '../art';
import { UI_ICONS } from '../icons';

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const NODE_TYPE_GLYPH: Record<string, string> = {
  active: UI_ICONS.skillActive(13),
  upgrade: UI_ICONS.skillUpgrade(13),
  passive: UI_ICONS.skillPassive(13),
  ultimate: UI_ICONS.skillUltimate(13),
};

export class SkillsTabView {
  readonly element: HTMLElement;
  private readonly backend: MetaBackend;
  private selectedNodeId: string | null = null;
  private activeSubTreeIdx = 0;
  private lastSig = '';

  constructor(backend: MetaBackend) {
    this.backend = backend;
    this.element = el('div', 'meta-page meta-skills-page');
  }

  render(snap: MetaSnapshot): void {
    const tree = this.backend.catalog.skillTrees[snap.save.classId];
    if (this.activeSubTreeIdx >= tree.trees.length) this.activeSubTreeIdx = 0;
    if (!this.selectedNodeId || !tree.nodes.some((n) => n.id === this.selectedNodeId)) {
      this.selectedNodeId = tree.nodes[0]?.id ?? null;
    }

    const sig = `${snap.save.rev}|${snap.save.classId}|${snap.save.xp}|${snap.save.level}|${snap.save.skillPoints}|${this.activeSubTreeIdx}|${this.selectedNodeId ?? ''}|${snap.save.skills.join(',')}|${snap.save.skillBar.join(',')}`;
    if (sig === this.lastSig) return;
    this.lastSig = sig;

    this.element.innerHTML = '';

    // Top bar: Class Picker + XP/Level Progression + Q/E/R Skill Bar Binding
    const topStrip = el('div', 'skills-top-strip');

    // Class Picker
    const classBox = el('div', 'meta-card skills-class-picker');
    classBox.append(el('div', 'meta-card-head', 'CLASS PICKER (3 LAUNCH CLASSES)'));
    const clsRow = el('div', 'skills-class-btns');
    for (const cid of ['sword', 'archer', 'wizard'] as ServerClassId[]) {
      const cdef = this.backend.catalog.classes[cid];
      const active = snap.save.classId === cid;
      const btn = el('button', `skills-cls-btn${active ? ' active' : ''}`);
      btn.type = 'button';
      btn.dataset.serverClass = cid;
      btn.innerHTML = `<img class="skills-cls-portrait" src="${heroPortraitUrl(cid)}" alt="" draggable="false" /><span class="skills-cls-text"><strong>${cdef.label}</strong><span>${cdef.tagline}</span></span>`;
      btn.addEventListener('click', () => {
        this.selectedNodeId = null;
        this.activeSubTreeIdx = 0;
        this.backend.setClass(cid);
      });
      clsRow.append(btn);
    }
    classBox.append(clsRow);

    // XP & Points Card
    const xp = xpProgressInLevel(snap.save.xp, this.backend.catalog.progression);
    const progBox = el('div', 'meta-card skills-prog-box');
    const progHead = el('div', 'meta-card-head-row');
    progHead.append(el('span', 'meta-card-head', `LEVEL ${xp.level} · ${snap.save.skillPoints} PTS FREE`));
    const resetBtn = el('button', 'pill-btn danger-btn', 'Reset Tree');
    resetBtn.type = 'button';
    resetBtn.id = 'skills-reset-btn';
    resetBtn.disabled = snap.save.skills.length === 0;
    resetBtn.addEventListener('click', () => this.backend.resetSkills());
    progHead.append(resetBtn);
    progBox.append(progHead);
    progBox.append(
      el(
        'div',
        'skills-xp-meta',
        xp.isMax ? `Max Level (${snap.save.xp} XP)` : `${xp.current} / ${xp.needed} XP to Level ${xp.level + 1} (${snap.save.xp} total)`
      )
    );
    const xpTrack = el('div', 'hh-xp-bar');
    xpTrack.innerHTML = `<div style="width:${xp.pct}%"></div>`;
    progBox.append(xpTrack);

    // Q / E / R Skill Bar Binding
    const barBox = el('div', 'meta-card skills-bar-box');
    barBox.append(el('div', 'meta-card-head', 'ACTIVE SKILL BAR (Q / E / R)'));
    const barRow = el('div', 'skill-bind-row');
    const learnedActives = tree.nodes.filter(
      (n) => n.type === 'active' && snap.save.skills.includes(n.id)
    );
    const keys: Array<{ idx: 0 | 1 | 2; label: string }> = [
      { idx: 0, label: 'Q' },
      { idx: 1, label: 'E' },
      { idx: 2, label: 'R' },
    ];
    for (const k of keys) {
      const slotWrap = el('div', 'skill-bind-slot');
      slotWrap.append(el('span', 'sk-bind-key', k.label));
      const select = document.createElement('select');
      select.className = 'online-select';
      select.dataset.bindSlot = String(k.idx);
      const noneOpt = document.createElement('option');
      noneOpt.value = '';
      noneOpt.textContent = '— Default / Empty —';
      select.append(noneOpt);
      for (const act of learnedActives) {
        const opt = document.createElement('option');
        opt.value = act.id;
        opt.textContent = act.name;
        if (snap.save.skillBar[k.idx] === act.id) opt.selected = true;
        select.append(opt);
      }
      select.addEventListener('change', () => {
        this.backend.bindSkillBar(k.idx, select.value);
      });
      slotWrap.append(select);
      barRow.append(slotWrap);
    }
    barBox.append(barRow);

    topStrip.append(classBox, progBox, barBox);
    this.element.append(topStrip);

    // Main Area: Sub-Tree Canvas (Left) + Node Inspector (Right)
    const body = el('div', 'skills-main-grid');
    const learnedSet = new Set(snap.save.skills);

    // Sub-tree selector & interactive node grid
    const canvasCard = el('div', 'meta-card skills-canvas-card');
    const subTabs = el('div', 'skills-subtabs');
    tree.trees.forEach((st, idx) => {
      const spent = spentPointsInTree(tree, learnedSet, st.id, this.backend.catalog.skillRules.nodePoints);
      const btn = el('button', `pill-btn${idx === this.activeSubTreeIdx ? ' active' : ''}`, `${st.name} (${spent} pts)`);
      btn.type = 'button';
      btn.addEventListener('click', () => {
        this.activeSubTreeIdx = idx;
        const firstInTree = tree.nodes.find((n) => n.tree === st.id);
        this.selectedNodeId = firstInTree?.id ?? this.selectedNodeId;
        this.lastSig = '';
        this.render(this.backend.getSnapshot());
      });
      subTabs.append(btn);
    });
    const activeSub = tree.trees[this.activeSubTreeIdx];
    canvasCard.append(subTabs);
    if (activeSub) {
      canvasCard.append(el('div', 'meta-card-sub', `${activeSub.identity} · Row gates require a learned node in the row above; Ultimate requires ${this.backend.catalog.skillRules.ultimateGatePoints} pts in tree.`));
    }

    const treeNodes = tree.nodes.filter((n) => n.tree === activeSub?.id);
    const maxRow = treeNodes.reduce((m, n) => Math.max(m, n.row), 0);
    const maxCol = Math.max(4, treeNodes.reduce((m, n) => Math.max(m, n.col), 0));

    const gridWrap = el('div', 'skill-tree-grid');
    gridWrap.style.gridTemplateColumns = `repeat(${maxCol + 1}, minmax(100px, 1fr))`;

    for (let r = 0; r <= maxRow; r++) {
      for (let c = 0; c <= maxCol; c++) {
        const node = treeNodes.find((n) => n.row === r && n.col === c);
        if (!node) {
          gridWrap.append(el('div', 'skill-cell-spacer'));
          continue;
        }
        const learned = learnedSet.has(node.id);
        const learnCheck = canLearnNode(this.backend.catalog, snap.save, node.id);
        const stateCls = learned ? 'learned' : learnCheck.ok ? 'available' : 'locked';
        const isSel = this.selectedNodeId === node.id;
        const boundIdx = snap.save.skillBar.indexOf(node.id);
        const boundTag = boundIdx >= 0 ? `<span class="sn-bound">${['Q', 'E', 'R'][boundIdx]}</span>` : '';

        const btn = el(
          'button',
          `skill-node-btn type-${node.type} ${stateCls}${isSel ? ' selected' : ''}`
        );
        btn.type = 'button';
        btn.dataset.nodeId = node.id;
        const nodeArt = hasSkillArt(node.id);
        if (nodeArt) btn.classList.add('has-art');
        btn.innerHTML = `
          ${nodeArt ? skillArtImg(node.id, 34, 'sn-art') : ''}
          <div class="sn-top">
            <span class="sn-glyph">${NODE_TYPE_GLYPH[node.type] ?? '●'}</span>
            <span class="sn-type">${node.type.toUpperCase()}</span>
            ${boundTag}
          </div>
          <div class="sn-name">${node.name}</div>
          <div class="sn-row-tag">R${node.row + 1}${node.cdProposed ? ` · ${node.cdProposed}s` : ''}</div>
        `;
        btn.addEventListener('click', () => {
          this.selectedNodeId = node.id;
          this.lastSig = '';
          this.render(this.backend.getSnapshot());
        });
        btn.addEventListener('dblclick', () => {
          if (learned) this.backend.unlearnSkill(node.id);
          else this.backend.learnSkill(node.id);
        });
        gridWrap.append(btn);
      }
    }
    canvasCard.append(gridWrap);

    // Node Detail Inspector
    const detailCard = el('div', 'meta-card skills-detail-card');
    const selectedNode: SkillNodeDef | undefined = tree.nodes.find((n) => n.id === this.selectedNodeId);
    if (selectedNode) {
      const learned = learnedSet.has(selectedNode.id);
      const learnChk = canLearnNode(this.backend.catalog, snap.save, selectedNode.id);
      const unlearnChk = canUnlearnNode(this.backend.catalog, snap.save, selectedNode.id);
      const parentNode = selectedNode.parent
        ? tree.nodes.find((n) => n.id === selectedNode.parent)
        : undefined;

      const detailHead = el('div', 'sd-head');
      if (hasSkillArt(selectedNode.id)) {
        detailHead.innerHTML = skillArtImg(selectedNode.id, 56, 'sd-art');
      }
      const detailTitles = el('div', 'sd-head-text');
      detailTitles.append(
        el('div', 'meta-card-head', selectedNode.name.toUpperCase()),
        el(
          'div',
          'sd-badges',
          `${selectedNode.type.toUpperCase()} · ROW ${selectedNode.row + 1}${selectedNode.cdProposed ? ` · COOLDOWN ${selectedNode.cdProposed}s` : ''}${parentNode ? ` · UPGRADES ${parentNode.name}` : ''}`
        )
      );
      detailHead.append(detailTitles);
      detailCard.append(detailHead, el('p', 'sd-desc', selectedNode.text));

      if (selectedNode.mods.length > 0) {
        const modList = el('ul', 'sd-mods');
        for (const mod of selectedNode.mods) {
          const phrase = formatSkillMod(
            mod,
            this.backend.catalog.skillRules,
            tree.counters,
            parentNode?.name
          );
          modList.append(el('li', '', phrase));
        }
        detailCard.append(modList);
      }

      const actions = el('div', 'sd-actions');
      if (!learned) {
        const learnBtn = el('button', 'action-btn', `Learn Node (${this.backend.catalog.skillRules.nodePoints} pt)`);
        learnBtn.type = 'button';
        learnBtn.id = 'skill-learn-btn';
        learnBtn.disabled = !learnChk.ok;
        learnBtn.addEventListener('click', () => this.backend.learnSkill(selectedNode.id));
        actions.append(learnBtn);
        if (!learnChk.ok && learnChk.reason) {
          actions.append(el('div', 'sd-reason', learnChk.reason));
        }
      } else {
        const unlearnBtn = el('button', 'pill-btn danger-btn', 'Unlearn & Refund Point');
        unlearnBtn.type = 'button';
        unlearnBtn.id = 'skill-unlearn-btn';
        unlearnBtn.disabled = !unlearnChk.ok;
        unlearnBtn.addEventListener('click', () => this.backend.unlearnSkill(selectedNode.id));
        actions.append(unlearnBtn);
        if (!unlearnChk.ok && unlearnChk.reason) {
          actions.append(el('div', 'sd-reason', unlearnChk.reason));
        }

        if (selectedNode.type === 'active') {
          const quickBind = el('div', 'sd-quick-bind');
          quickBind.append(el('span', 'meta-lbl', 'BIND TO BAR:'));
          ([0, 1, 2] as Array<0 | 1 | 2>).forEach((slotIdx) => {
            const k = ['Q', 'E', 'R'][slotIdx];
            const b = el(
              'button',
              `pill-btn${snap.save.skillBar[slotIdx] === selectedNode.id ? ' active' : ''}`,
              `Slot ${k}`
            );
            b.type = 'button';
            b.addEventListener('click', () => this.backend.bindSkillBar(slotIdx, selectedNode.id));
            quickBind.append(b);
          });
          actions.append(quickBind);
        }
      }
      detailCard.append(actions);

      // Base Kit Moves Reference
      const baseKit = el('div', 'sd-base-kit');
      baseKit.append(el('div', 'meta-card-head', `${tree.root.name.toUpperCase()} · BASE MOVES`));
      for (const mv of tree.root.moves) {
        const row = el('div', 'sd-base-row');
        row.innerHTML = `<span class="sd-base-key">${mv.key}</span><span><strong>${mv.name}:</strong> ${mv.text}</span>`;
        baseKit.append(row);
      }
      detailCard.append(baseKit);
    }

    body.append(canvasCard, detailCard);
    this.element.append(body);
  }
}
