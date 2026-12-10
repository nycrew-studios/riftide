import { CANONICAL_CLASS_LABELS, type CanonicalClassId } from '../shared/phase1Contract';

export type FeedbackCategory = 'bug' | 'balance' | 'performance' | 'ux' | 'other';
export type FeedbackSeverity = 'low' | 'medium' | 'high' | 'critical';

export interface FeedbackContext {
  callsign?: string;
  classId?: CanonicalClassId | string;
  mapId?: string;
  queueMode?: 'solos' | 'trios' | 'custom';
  raidId?: number;
  fpsAvg?: number;
  clientVersion?: string;
  accessToken?: string;
  metadata?: Record<string, unknown>;
}

export interface FeedbackSubmission {
  category: FeedbackCategory;
  severity: FeedbackSeverity;
  summary: string;
  details: string;
  context?: FeedbackContext;
}

export interface FeedbackModalOptions {
  endpointOrigin?: string;
  getContext?: () => FeedbackContext;
  fetchImpl?: typeof fetch;
  onSubmitted?: (id: string, payload: FeedbackSubmission) => void;
  onClose?: () => void;
}

export interface FeedbackModalController {
  readonly element: HTMLElement;
  open: () => void;
  close: () => void;
  isOpen: () => boolean;
  destroy: () => void;
}

const STYLE_ID = 'riftide-feedback-modal-styles';

function ensureStyles(): void {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
.riftide-fb-backdrop{position:fixed;inset:0;z-index:900;background:rgba(8,10,14,.74);backdrop-filter:blur(4px);display:flex;align-items:center;justify-content:center;padding:16px}
.riftide-fb-backdrop.hidden{display:none}
.riftide-fb-card{width:min(520px,100%);background:#131720;border:1px solid #303a4d;border-radius:12px;color:#edf1f7;font-family:system-ui,-apple-system,sans-serif;padding:18px 20px;box-shadow:0 20px 60px rgba(0,0,0,.6)}
.riftide-fb-head{display:flex;align-items:center;justify-content:space-between;margin-bottom:12px}
.riftide-fb-title{font-size:16px;font-weight:700;letter-spacing:.02em;margin:0}
.riftide-fb-close{background:transparent;border:1px solid #303a4d;color:#b8c2d3;border-radius:6px;padding:4px 9px;cursor:pointer}
.riftide-fb-ctx{font-size:12px;color:#8fa0b8;background:#0d1017;border:1px solid #242b38;border-radius:6px;padding:6px 10px;margin-bottom:12px}
.riftide-fb-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:10px}
.riftide-fb-field{display:flex;flex-direction:column;gap:5px;margin-bottom:10px}
.riftide-fb-field label{font-size:12px;color:#a9b4c7;font-weight:600}
.riftide-fb-field input,.riftide-fb-field select,.riftide-fb-field textarea{background:#0d1017;border:1px solid #2d3647;border-radius:7px;color:#edf1f7;padding:8px 10px;font-size:13px;font-family:inherit}
.riftide-fb-field textarea{min-height:96px;resize:vertical}
.riftide-fb-foot{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:6px}
.riftide-fb-status{font-size:12px;min-height:16px;color:#93c5fd}
.riftide-fb-status.err{color:#fca5a5}
.riftide-fb-submit{background:#3b82f6;border:none;border-radius:7px;color:#fff;font-weight:600;padding:8px 14px;cursor:pointer}
.riftide-fb-submit:disabled{opacity:.55;cursor:not-allowed}
`;
  document.head.append(style);
}

export function resolveFeedbackEndpoint(endpointOrigin?: string): string {
  if (endpointOrigin && endpointOrigin.trim()) {
    return `${endpointOrigin.trim().replace(/\/+$/, '')}/api/feedback`;
  }
  if (typeof window !== 'undefined' && window.location?.origin) {
    return `${window.location.origin}/api/feedback`;
  }
  return '/api/feedback';
}

export async function submitFeedback(
  submission: FeedbackSubmission,
  opts: { endpointOrigin?: string; fetchImpl?: typeof fetch } = {}
): Promise<{ ok: boolean; id?: string; error?: string }> {
  const fetchFn = opts.fetchImpl ?? globalThis.fetch;
  const summary = submission.summary.trim();
  if (summary.length < 3 || summary.length > 160) {
    return { ok: false, error: 'Summary must be between 3 and 160 characters.' };
  }
  const ctx = submission.context ?? {};
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (ctx.accessToken) {
    headers.Authorization = `Bearer ${ctx.accessToken}`;
  }
  const res = await fetchFn(resolveFeedbackEndpoint(opts.endpointOrigin), {
    method: 'POST',
    headers,
    body: JSON.stringify({
      category: submission.category,
      severity: submission.severity,
      summary,
      details: submission.details.slice(0, 4000),
      callsign: ctx.callsign,
      mapId: ctx.mapId,
      queueMode: ctx.queueMode,
      raidId: ctx.raidId,
      fpsAvg: ctx.fpsAvg,
      clientVersion: ctx.clientVersion,
      metadata: {
        ...(ctx.metadata ?? {}),
        ...(ctx.classId ? { classId: ctx.classId } : {}),
      },
    }),
  });
  const data = (await res.json().catch(() => ({}))) as { ok?: boolean; id?: string; error?: string };
  if (!res.ok || !data.ok) {
    return { ok: false, error: data.error || `Request failed (${res.status})` };
  }
  return { ok: true, id: data.id };
}

export function mountFeedbackModal(
  root: HTMLElement,
  opts: FeedbackModalOptions = {}
): FeedbackModalController {
  ensureStyles();

  const backdrop = document.createElement('div');
  backdrop.className = 'riftide-fb-backdrop hidden';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-label', 'Send Feedback or Report Bug');

  const card = document.createElement('form');
  card.className = 'riftide-fb-card';

  const head = document.createElement('div');
  head.className = 'riftide-fb-head';
  const title = document.createElement('h2');
  title.className = 'riftide-fb-title';
  title.textContent = 'Send Feedback / Report Bug';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'riftide-fb-close';
  closeBtn.textContent = 'Close';
  head.append(title, closeBtn);

  const ctxLine = document.createElement('div');
  ctxLine.className = 'riftide-fb-ctx';

  const grid = document.createElement('div');
  grid.className = 'riftide-fb-grid';

  const catWrap = document.createElement('div');
  catWrap.className = 'riftide-fb-field';
  const catLbl = document.createElement('label');
  catLbl.textContent = 'Category';
  const catSel = document.createElement('select');
  for (const [val, label] of [
    ['bug', 'Bug Report'],
    ['performance', 'Performance / FPS'],
    ['balance', 'Combat / Balance'],
    ['ux', 'UI / Controls'],
    ['other', 'Other'],
  ] as const) {
    const o = document.createElement('option');
    o.value = val;
    o.textContent = label;
    catSel.append(o);
  }
  catWrap.append(catLbl, catSel);

  const sevWrap = document.createElement('div');
  sevWrap.className = 'riftide-fb-field';
  const sevLbl = document.createElement('label');
  sevLbl.textContent = 'Severity';
  const sevSel = document.createElement('select');
  for (const [val, label] of [
    ['low', 'Low'],
    ['medium', 'Medium'],
    ['high', 'High'],
    ['critical', 'Critical / Crash'],
  ] as const) {
    const o = document.createElement('option');
    o.value = val;
    o.textContent = label;
    sevSel.append(o);
  }
  sevSel.value = 'medium';
  sevWrap.append(sevLbl, sevSel);
  grid.append(catWrap, sevWrap);

  const sumWrap = document.createElement('div');
  sumWrap.className = 'riftide-fb-field';
  const sumLbl = document.createElement('label');
  sumLbl.textContent = 'Short Summary (3–160 chars)';
  const sumInput = document.createElement('input');
  sumInput.type = 'text';
  sumInput.required = true;
  sumInput.minLength = 3;
  sumInput.maxLength = 160;
  sumInput.placeholder = 'e.g. Desync or FPS drop near Sunken Vault bridge';
  sumWrap.append(sumLbl, sumInput);

  const detWrap = document.createElement('div');
  detWrap.className = 'riftide-fb-field';
  const detLbl = document.createElement('label');
  detLbl.textContent = 'Details & Reproduction Steps (optional)';
  const detInput = document.createElement('textarea');
  detInput.maxLength = 4000;
  detInput.placeholder = 'What happened, what class/skill you used, and how to reproduce it...';
  detWrap.append(detLbl, detInput);

  const foot = document.createElement('div');
  foot.className = 'riftide-fb-foot';
  const statusEl = document.createElement('span');
  statusEl.className = 'riftide-fb-status';
  const submitBtn = document.createElement('button');
  submitBtn.type = 'submit';
  submitBtn.className = 'riftide-fb-submit';
  submitBtn.textContent = 'Submit Report';
  foot.append(statusEl, submitBtn);

  card.append(head, ctxLine, grid, sumWrap, detWrap, foot);
  backdrop.append(card);
  root.append(backdrop);

  const refreshContext = () => {
    const ctx = opts.getContext ? opts.getContext() : {};
    const parts: string[] = [];
    if (ctx.callsign) parts.push(`Raider: ${ctx.callsign}`);
    if (ctx.classId) {
      const lbl = CANONICAL_CLASS_LABELS[ctx.classId as CanonicalClassId] ?? ctx.classId;
      parts.push(`Class: ${lbl}`);
    }
    if (ctx.mapId) parts.push(`Map: ${ctx.mapId}`);
    if (ctx.queueMode) parts.push(`Queue: ${ctx.queueMode}`);
    if (ctx.raidId) parts.push(`Raid #${ctx.raidId}`);
    if (typeof ctx.fpsAvg === 'number' && Number.isFinite(ctx.fpsAvg)) {
      parts.push(`Avg FPS: ${ctx.fpsAvg.toFixed(0)}`);
    }
    ctxLine.textContent = parts.length > 0 ? parts.join(' · ') : 'Context: Local / Sanctuary';
  };

  const close = () => {
    backdrop.classList.add('hidden');
    opts.onClose?.();
  };

  const open = () => {
    refreshContext();
    statusEl.textContent = '';
    statusEl.className = 'riftide-fb-status';
    backdrop.classList.remove('hidden');
    sumInput.focus();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
    }
  };

  card.addEventListener('keydown', onKeyDown);
  closeBtn.addEventListener('click', close);
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
  });

  card.addEventListener('submit', async (e) => {
    e.preventDefault();
    submitBtn.disabled = true;
    statusEl.className = 'riftide-fb-status';
    statusEl.textContent = 'Sending...';
    const ctx = opts.getContext ? opts.getContext() : {};
    const submission: FeedbackSubmission = {
      category: catSel.value as FeedbackCategory,
      severity: sevSel.value as FeedbackSeverity,
      summary: sumInput.value,
      details: detInput.value,
      context: ctx,
    };
    try {
      const res = await submitFeedback(submission, {
        endpointOrigin: opts.endpointOrigin,
        fetchImpl: opts.fetchImpl,
      });
      if (!res.ok) {
        statusEl.className = 'riftide-fb-status err';
        statusEl.textContent = res.error ?? 'Failed to send feedback.';
        return;
      }
      statusEl.textContent = `Submitted (${res.id ?? 'ok'}). Thank you!`;
      sumInput.value = '';
      detInput.value = '';
      opts.onSubmitted?.(res.id ?? '', submission);
    } catch (err) {
      statusEl.className = 'riftide-fb-status err';
      statusEl.textContent = err instanceof Error ? err.message : 'Network error';
    } finally {
      submitBtn.disabled = false;
    }
  });

  return {
    element: backdrop,
    open,
    close,
    isOpen: () => !backdrop.classList.contains('hidden'),
    destroy: () => {
      card.removeEventListener('keydown', onKeyDown);
      backdrop.remove();
    },
  };
}
