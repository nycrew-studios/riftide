import { serverClassToClassId } from '../../sim/onlineClient';
import { CLASS_META } from '../../sim/types';
import { toCanonicalClassId } from '../../meta/catalog';
import type { MetaBackend, MetaSnapshot } from '../../meta/types';
import type { ServerAuthInfo } from '../../sim/supabaseAuth';
import type { OnlineAuthBar } from '../onlineAuthBar';

export type PartyMemberStatusKind = 'in_raid' | 'queued' | 'ready' | 'not_ready';

export interface PartyMemberStatusBadge {
  kind: PartyMemberStatusKind;
  label: string;
  cssClass: string;
}

export function isSquadActivelyQueued(
  squad: ReadonlyArray<{ ready: boolean }>,
  connectionStatus?: string
): boolean {
  if (connectionStatus === 'in_raid' || connectionStatus === 'reconnecting_raid') return false;
  return squad.length > 0 && squad.every((m) => m.ready);
}

export function resolvePartyMemberStatus(
  ready: boolean,
  squadQueued: boolean,
  connectionStatus?: string
): PartyMemberStatusBadge {
  if (connectionStatus === 'in_raid' || connectionStatus === 'reconnecting_raid') {
    return { kind: 'in_raid', label: 'IN RAID', cssClass: 'status-in-raid' };
  }
  if (squadQueued && ready) {
    return { kind: 'queued', label: 'QUEUED', cssClass: 'status-queued' };
  }
  if (ready) {
    return { kind: 'ready', label: 'READY', cssClass: 'status-ready' };
  }
  return { kind: 'not_ready', label: 'NOT READY', cssClass: 'status-not-ready' };
}

export interface DiveOnlinePanelOptions {
  backend: MetaBackend;
  snap: MetaSnapshot;
  authBar: OnlineAuthBar;
  serverAuth: ServerAuthInfo;
  onlineExpanded: boolean;
  serverUrlDraft: string;
  joinCodeDraft: string;
  authBusy: boolean;
  onlineError: string;
  onlineNotice: string;
  invalidOnlineField: 'url' | 'code' | null;
  invitedTargets: Set<string>;
  onToggleExpanded: () => void;
  onServerUrlInput: (val: string) => void;
  onJoinCodeInput: (val: string) => void;
  onClearValidation: () => void;
  onSubmitConnect: (serverUrl: string, joinCode: string) => Promise<void>;
  onDisconnect: () => void;
  onInviteSent: (targetLower: string) => void;
}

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

/**
 * Renders the collapsible Online Squad & Auth card embedded in the Dive tab.
 */
export function buildDiveOnlinePanel(opts: DiveOnlinePanelOptions): HTMLElement {
  const { backend, snap, authBar } = opts;
  const panel = el('div', 'online-panel meta-card');
  panel.id = 'online-panel';
  const header = el('div', 'online-panel-head');
  const toggleBtn = el(
    'button',
    'pill-btn online-toggle-btn',
    opts.onlineExpanded ? 'Close online panel ▲' : 'Play online ▼'
  );
  toggleBtn.type = 'button';
  toggleBtn.id = 'online-toggle-btn';
  toggleBtn.setAttribute('aria-expanded', String(opts.onlineExpanded));
  toggleBtn.addEventListener('click', () => opts.onToggleExpanded());
  header.append(toggleBtn);

  const body = el('div', `online-panel-body${opts.onlineExpanded ? '' : ' hidden'}`);
  authBar.refresh();
  body.append(authBar.element);

  const connected =
    snap.connectionStatus === 'connected' ||
    snap.connectionStatus === 'in_raid' ||
    snap.connectionStatus === 'reconnecting_raid';
  const activeError = opts.onlineError || snap.lastError;
  const codeInvalid =
    opts.invalidOnlineField === 'code' ||
    (!opts.onlineError && snap.lastError.toLowerCase().includes('join code'));

  const urlInput = el('input', `online-input${opts.invalidOnlineField === 'url' ? ' invalid' : ''}`);
  urlInput.id = 'online-url-input';
  urlInput.type = 'text';
  urlInput.placeholder = 'ws://localhost:8080/ws/lobby';
  urlInput.value = opts.serverUrlDraft || snap.serverUrl;
  urlInput.disabled = connected;
  urlInput.addEventListener('input', () => {
    opts.onServerUrlInput(urlInput.value);
    opts.onClearValidation();
  });

  const codeRow = el('div', 'friends-add-row');
  const isSupabaseMode = opts.serverAuth.mode === 'supabase';
  const codeInput = el('input', `online-input${codeInvalid ? ' invalid' : ''}${isSupabaseMode ? ' hidden' : ''}`);
  codeInput.id = 'online-code-input';
  codeInput.type = 'text';
  codeInput.placeholder = 'Join Code *';
  codeInput.required = !isSupabaseMode;
  codeInput.value = opts.joinCodeDraft;
  codeInput.disabled = connected || opts.authBusy;
  codeInput.addEventListener('input', () => {
    opts.onJoinCodeInput(codeInput.value);
    opts.onClearValidation();
  });

  const triggerConnect = () => void opts.onSubmitConnect(urlInput.value.trim(), codeInput.value.trim());
  for (const input of [urlInput, codeInput]) {
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !connected) {
        e.preventDefault();
        triggerConnect();
      }
    });
  }

  const connBtn = el(
    'button',
    'pill-btn active',
    opts.authBusy
      ? 'Authenticating…'
      : connected
        ? 'Disconnect'
        : snap.connectionStatus === 'connecting'
          ? 'Connecting…'
          : 'Connect'
  );
  connBtn.type = 'button';
  connBtn.id = 'online-connect-btn';
  connBtn.disabled = opts.authBusy;
  connBtn.addEventListener('click', () => {
    if (connected) opts.onDisconnect();
    else triggerConnect();
  });
  codeRow.append(codeInput, connBtn);

  const statusCls = activeError ? 'error' : connected || opts.onlineNotice ? 'ok' : '';
  const statusTxt = activeError
    ? `⚠ ${activeError}`
    : connected
      ? `Connected as ${snap.save.callsign} (Save rev ${snap.save.rev})`
      : opts.onlineNotice
        ? `✓ ${opts.onlineNotice}`
        : 'Offline mode active. Authenticate & connect to sync Shared Vault.';
  const statusLine = el('div', `online-status-line${statusCls ? ` ${statusCls}` : ''}`, statusTxt);
  body.append(urlInput, codeRow, statusLine);

  if (connected) {
    const selfName = snap.save.callsign.trim().toLowerCase();
    const squadQueued = isSquadActivelyQueued(snap.squad, snap.connectionStatus);
    const partyMembers =
      snap.squad.length > 0
        ? snap.squad
        : [
            {
              name: snap.save.callsign,
              ready: false,
              leader: true,
              classId: snap.save.classId,
            },
          ];
    const readyCount = partyMembers.filter((m) => m.ready).length;
    const roster = el('div', 'party-roster-box');
    roster.id = 'online-party-roster';
    const rosterHead = el('div', 'party-roster-head');
    const summaryLabel =
      snap.connectionStatus === 'in_raid' || snap.connectionStatus === 'reconnecting_raid'
        ? 'IN RAID'
        : squadQueued
          ? `QUEUED · ${snap.queueSecondsLeft}s`
          : `${readyCount}/${partyMembers.length} READY`;
    const summaryClass =
      snap.connectionStatus === 'in_raid' || snap.connectionStatus === 'reconnecting_raid'
        ? 'status-in-raid'
        : squadQueued
          ? 'status-queued'
          : readyCount === partyMembers.length
            ? 'status-ready'
            : 'status-not-ready';
    rosterHead.append(
      el('span', 'online-col-head', `PARTY ROSTER (${partyMembers.length}/3)`),
      el('span', `party-status-badge ${summaryClass}`, summaryLabel)
    );
    roster.append(rosterHead);

    const memberList = el('div', 'online-list');
    for (const m of partyMembers) {
      const isSelf = m.name.trim().toLowerCase() === selfName;
      const cid = toCanonicalClassId(m.classId || (isSelf ? snap.save.classId : 'sword'));
      const clsTitle = CLASS_META[serverClassToClassId(cid)]?.title ?? cid;
      const st = resolvePartyMemberStatus(m.ready, squadQueued, snap.connectionStatus);
      const row = el('div', `online-member-row ${st.cssClass}`);
      const left = el('div', 'party-member-meta');
      left.append(
        el('strong', 'party-member-name', `${m.leader ? '★ ' : ''}${m.name}${isSelf ? ' (You)' : ''}`),
        el('small', 'party-member-class', clsTitle)
      );
      row.append(left, el('span', `party-status-badge ${st.cssClass}`, st.label));
      memberList.append(row);
    }
    roster.append(memberList);
    body.append(roster);

    for (const from of snap.invites) {
      const row = el('div', 'online-invite-row');
      row.append(el('span', '', `Squad invite from ${from}`));
      const acc = el('button', 'pill-btn active', 'Accept');
      acc.type = 'button';
      acc.addEventListener('click', () => backend.acceptSquadInvite(from));
      const dec = el('button', 'pill-btn', 'Decline');
      dec.type = 'button';
      dec.addEventListener('click', () => backend.declineSquadInvite(from));
      row.append(acc, dec);
      body.append(row);
    }
    const squadNames = new Set(snap.squad.map((m) => m.name.toLowerCase()));
    const list = el('div', 'online-col');
    const others = snap.onlineRaiders.filter((n) => n.toLowerCase() !== selfName);
    list.append(el('div', 'online-col-head', `ONLINE RAIDERS (${others.length})`));
    if (others.length === 0) list.append(el('div', 'online-dim', 'No other players online yet'));
    for (const name of others) {
      const row = el('div', 'online-row');
      row.append(el('span', '', name));
      if (squadNames.has(name.toLowerCase())) {
        row.append(el('span', 'online-badge ready', 'IN SQUAD'));
      } else {
        const sent = opts.invitedTargets.has(name.toLowerCase());
        const invBtn = el('button', `pill-btn${sent ? ' active' : ''}`, sent ? 'Invited ✓' : 'Invite');
        invBtn.type = 'button';
        invBtn.addEventListener('click', () => {
          if (backend.inviteToSquad(name).ok) opts.onInviteSent(name.toLowerCase());
        });
        row.append(invBtn);
      }
      list.append(row);
    }
    body.append(list);
  }

  panel.append(header, body);
  return panel;
}
