import { getSkinById } from '../../meta/skinsCatalog';
import type { MetaBackend, MetaSnapshot, ServerClassId } from '../../meta/types';
import type { ActionOutcome, ListLedgerModel, ListRowSpec, SkinCellSpec } from '../riftcut/listLedgerModel';
import { LedgerTab, type LedgerTabHost } from './ledgerTab';
import { buildClassModel, runClassAction, type ClassAction } from './models/classModel';

export interface ClassTabOptions {
  /** A skin was equipped (the shell plays the confirm sound). */
  onSkinEquipped?: (skinId: string) => void;
}

/**
 * Class (SPEC-0016 §3.3): the three heroes with Class Mastery and the unlock track, and the selected hero's skin picker.
 * Enter = Make active. A picker tile equips an owned skin, opens the Store for a Store skin, or explains an earn-only one.
 * No passive or skill tree appears here (port plan §6 decision 2).
 */
export class ClassTabView extends LedgerTab<ClassAction> {
  private readonly opts: ClassTabOptions;
  private lastActive: ServerClassId | undefined;

  constructor(backend: MetaBackend, host: LedgerTabHost, opts: ClassTabOptions = {}) {
    super(backend, host, 'meta-class-page');
    this.opts = opts;
  }

  protected build(snap: MetaSnapshot): ListLedgerModel<ClassAction> {
    return buildClassModel(snap, this.backend.catalog);
  }

  override render(snap: MetaSnapshot): void {
    const switched = this.lastActive !== snap.save.classId;
    this.lastActive = snap.save.classId;
    super.render(snap);
    // Follow a switch made on another tab. A purchase or equip keeps the browsed hero.
    if (switched && this.view.selectedRow?.id !== this.lastActive) this.selectRow(this.lastActive);
  }

  protected run(action: ClassAction | undefined, _row: ListRowSpec<ClassAction>): ActionOutcome {
    return runClassAction(this.backend, action);
  }

  protected override runAux(cell: SkinCellSpec<ClassAction>): ActionOutcome {
    const out = runClassAction(this.backend, cell.action);
    if (out.ok && cell.action.kind === 'equipSkin') this.opts.onSkinEquipped?.(cell.action.skinId);
    return out;
  }

  /** Deep link from the Store: select the hero, and focus the skin in its picker when the link names one (SPEC-0016 §3.4). */
  focusOn(classId: ServerClassId | undefined, skinId?: string): void {
    const hero = getSkinById(skinId)?.classId ?? classId;
    if (!hero) return;
    this.selectRow(hero);
    if (!skinId || !this.focusAux(skinId)) this.view.focusSelectedRow();
  }
}
