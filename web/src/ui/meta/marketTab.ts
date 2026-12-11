import type { MetaBackend, MetaSnapshot } from '../../meta/types';
import { UI_ICONS } from '../icons';
import type { ActionOutcome, ListLedgerModel, ListRowSpec } from '../riftcut/listLedgerModel';
import { LedgerTab, type LedgerTabHost } from './ledgerTab';
import {
  buildMarketModel,
  marketUnlocked,
  runMarketAction,
  type MarketAction,
  type MarketForm,
  type MarketTabId,
} from './models/marketModel';

/**
 * Market (SPEC-0016 §3.2): Browse · Sell · My listings · Mailbox on the shared ListLedgerView.
 * The price and quantity stay number inputs (the view ignores keys while one has focus). Browse has a search by item name.
 * Without a Verified Raider or the offline sandbox, a sign-in card replaces the list (GDD §8.2).
 */
export class MarketTabView extends LedgerTab<MarketAction> {
  private form: MarketForm = {};
  private search = '';
  private readonly lock: HTMLElement;
  private readonly onOpenAuthModal?: () => void;

  constructor(backend: MetaBackend, host: LedgerTabHost, onOpenAuthModal?: () => void) {
    super(backend, host, 'meta-market-page', 'browse');
    this.onOpenAuthModal = onOpenAuthModal;
    this.lock = document.createElement('div');
    this.lock.className = 'rc-ledger meta-market-lock';
    this.lock.hidden = true;
    this.element.append(this.lock);
  }

  override render(snap: MetaSnapshot): void {
    const open = marketUnlocked(snap, this.backend.catalog);
    this.view.element.hidden = !open;
    this.lock.hidden = open;
    if (!open) {
      this.renderLock(snap);
      return;
    }
    super.render(snap);
  }

  protected build(snap: MetaSnapshot): ListLedgerModel<MarketAction> {
    return buildMarketModel(snap, this.backend.catalog, this.tab as MarketTabId, this.form, this.search);
  }

  protected run(action: MarketAction | undefined, _row: ListRowSpec<MarketAction>): ActionOutcome {
    const out = runMarketAction(this.backend, action);
    if (out.ok && action?.kind === 'list') delete this.form[action.loc];
    return out;
  }

  /** The form keeps the typed number, unclamped; an empty field clears it (the model falls back to its default). */
  protected override onInput(rowId: string, inputId: string, value: number | null): void {
    const entry = (this.form[rowId] ??= {});
    const field = inputId === 'price' ? 'price' : 'qty';
    if (value === null) delete entry[field];
    else entry[field] = value;
    this.rebuild();
  }

  protected override onSearch(text: string): void {
    this.search = text;
    this.rebuild();
  }

  protected override onExtra(id: string): void {
    if (id === 'refresh') this.backend.refreshMarket();
  }

  private renderLock(snap: MetaSnapshot): void {
    this.lock.replaceChildren();
    const head = document.createElement('div');
    head.className = 'rc-ledger__head';
    head.innerHTML = `<span class="rc-ledger__stamp">${UI_ICONS.lock(36)}</span><div><div class="rc-ledger__kicker">Market</div><h2 class="rc-ledger__title">Player Market needs a Verified Raider</h2></div>`;
    const body = document.createElement('p');
    body.className = 'rc-ledger__body';
    body.textContent = 'Link your account (Discord, Google or Email) to trade Extracted gear with other players. Offline, you can use the sandbox market.';
    this.lock.append(head, body);
    const actions = document.createElement('div');
    actions.className = 'hub-actions';
    if (this.onOpenAuthModal) {
      const sign = document.createElement('button');
      sign.type = 'button';
      sign.id = 'market-auth-upgrade-btn';
      sign.className = 'rc-btn rc-btn--cobalt';
      sign.textContent = 'Sign in / link account';
      sign.addEventListener('click', () => this.onOpenAuthModal?.());
      actions.append(sign);
    }
    if (snap.mode === 'offline') {
      const sandbox = document.createElement('button');
      sandbox.type = 'button';
      sandbox.id = 'market-sandbox-unlock-btn';
      sandbox.className = 'rc-btn rc-btn--teal';
      sandbox.textContent = 'Enable offline sandbox market';
      sandbox.addEventListener('click', () => this.backend.unlockOfflineMarketSandbox());
      actions.append(sandbox);
    }
    this.lock.append(actions);
  }
}
