import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Bell, Check, MessageCircle, Ticket, X } from 'lucide-react';
import { configuredSessionApi, type ApiAccount } from '../lib/apiSession';
import {
  connectedNotifications, notificationDestination, notificationTitle,
  type NotificationItem, type NotificationPage,
} from '../lib/connectedNotifications';
import { useNotificationUpdates } from '../lib/useConversationUpdates';
import { requestDashboardNavigation } from './DashboardUI';

type Operation = { controller: AbortController; type: 'background' | 'load' | 'write' };
type Page = NotificationPage & { head: NotificationItem[] };

function sameHead(left: NotificationItem[], right: NotificationItem[]) {
  return left.length === right.length && left.every((item, index) =>
    item.id === right[index].id && item.readAt === right[index].readAt);
}

export default function ConnectedNotificationCenter({ account }: { account: ApiAccount }) {
  const [open, setOpen] = useState(false);
  const [onlyUnread, setOnlyUnread] = useState(true);
  const [page, setPage] = useState<Page | null>(null);
  const [busy, setBusy] = useState(false);
  const [writing, setWriting] = useState(false);
  const [error, setError] = useState('');
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const operation = useRef<Operation | null>(null);
  const panelId = useId();

  const currentAccount = useCallback(() => {
    const user = configuredSessionApi?.snapshot()?.user;
    return user?.id === account.id && user.activeRole === account.activeRole;
  }, [account.id, account.activeRole]);

  const load = useCallback(async (background = false, before?: string) => {
    if (!connectedNotifications || !currentAccount()) return;
    if (operation.current && (operation.current.type !== 'background' || background)) return;
    operation.current?.controller.abort();
    const controller = new AbortController();
    operation.current = { controller, type: background ? 'background' : 'load' };
    if (!background) { setBusy(true); setError(''); }
    try {
      const result = await connectedNotifications.page(onlyUnread, before, controller.signal);
      if (controller.signal.aborted || !currentAccount()) return;
      setPage(previous => {
        if (before && previous?.nextCursor === before) {
          const loaded = new Set(previous.items.map(item => item.id));
          return { ...result, head: previous.head, items: [...previous.items, ...result.items.filter(item => !loaded.has(item.id))] };
        }
        if (!before && background && previous && previous.unread === result.unread && sameHead(previous.head, result.items)) return previous;
        return { ...result, head: result.items };
      });
      setError('');
    } catch {
      if (!controller.signal.aborted && !background) setError('Notifications could not be loaded. Try again.');
    } finally {
      if (operation.current?.controller === controller) { operation.current = null; setBusy(false); }
    }
  }, [currentAccount, onlyUnread]);

  useEffect(() => {
    void load();
    const refresh = () => { if (document.visibilityState === 'visible') void load(true); };
    const timer = window.setInterval(refresh, 15_000);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      operation.current?.controller.abort(); operation.current = null;
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [load]);
  useNotificationUpdates(account.id, account.activeRole, () => void load(true));

  function close() {
    setOpen(false);
    trigger.current?.focus();
  }
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && root.current?.contains(event.target as Node)) {
        event.preventDefault();
        close();
      }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  async function write(run: (api: NonNullable<typeof connectedNotifications>, signal: AbortSignal) => Promise<void>) {
    if (!currentAccount() || !connectedNotifications || operation.current?.type === 'write') return false;
    operation.current?.controller.abort();
    const controller = new AbortController();
    operation.current = { controller, type: 'write' };
    setBusy(false);
    setWriting(true);
    setError('');
    try { await run(connectedNotifications, controller.signal); return !controller.signal.aborted && currentAccount(); }
    catch {
      if (!controller.signal.aborted) setError('Read status could not be saved. Try again.');
      return false;
    } finally {
      if (operation.current?.controller === controller) { operation.current = null; setWriting(false); }
    }
  }

  async function openItem(item: NotificationItem) {
    if (!currentAccount() || operation.current?.type === 'write') return;
    const destination = notificationDestination(item);
    if (item.readAt === null && !await write(async (api, signal) => { await api.markRead(item, signal); })) return;
    if (!currentAccount()) return;
    if (!destination) {
      trigger.current?.focus();
      void load();
      return;
    }
    close();
    window.dispatchEvent(new CustomEvent('stagelink:open-connected-notification', {
      detail: { ...destination, accountId: account.id, role: account.activeRole },
    }));
  }

  async function markAll() {
    const newestLoaded = page?.items[0]?.id;
    if (newestLoaded && await write(async (api, signal) => { await api.markThrough(newestLoaded, signal); })) {
      trigger.current?.focus();
      void load();
    }
  }

  function chooseFilter(unread: boolean) {
    if (unread === onlyUnread) return;
    setPage(previous => previous && { items: [], head: [], nextCursor: null, unread: previous.unread });
    setOnlyUnread(unread);
  }

  const count = page?.unread;
  const disabled = busy || writing;
  return <div className="pw-notifications" ref={root}>
    <button type="button" ref={trigger} className="pw-icon pw-bell"
      aria-label={count === undefined ? 'Notifications' : `Notifications, ${count} unread updates`}
      aria-expanded={open} aria-controls={open ? panelId : undefined} onClick={() => { if (!open) void load(); setOpen(!open); }}>
      <Bell size={17} aria-hidden="true" />{count !== undefined && count > 0 && <span aria-hidden="true">{count > 99 ? '99+' : count}</span>}
    </button>
    {open && <section className="pw-notification-panel" id={panelId} aria-label="Notifications">
      <header><h2>Behind the scenes</h2><button type="button" className="pw-icon" aria-label="Close notifications" onClick={close}><X size={15} aria-hidden="true" /></button></header>
      <div className="pw-notification-tools">
        <div className="pw-chat-filters">
          <button type="button" disabled={writing} aria-pressed={onlyUnread} className={onlyUnread ? 'active' : ''} onClick={() => chooseFilter(true)}>Unread</button>
          <button type="button" disabled={writing} aria-pressed={!onlyUnread} className={!onlyUnread ? 'active' : ''} onClick={() => chooseFilter(false)}>All updates</button>
        </div>
        {!!count && !!page?.items.length && <button type="button" disabled={disabled} className="pw-text-button" onClick={() => void markAll()}>Mark all as read</button>}
      </div>
      <div className="pw-notification-list" aria-busy={disabled}>
        {error && <p className="pw-notification-empty" role="alert">{error} <button type="button" disabled={disabled} className="pw-text-button" onClick={() => void load()}>Refresh</button></p>}
        {busy && !page?.items.length && <p className="pw-notification-empty" role="status">Loading notifications…</p>}
        {page?.items.map(item => {
          const Icon = item.kind === 'support' || item.kind === 'quotation' ? MessageCircle : Ticket;
          const activate = () => void openItem(item);
          return <button type="button" disabled={writing} className={`pw-notification-item${item.readAt !== null ? ' is-read' : ''}`} key={item.id}
            onClick={() => notificationDestination(item) ? requestDashboardNavigation(activate) : activate()}>
            <Icon size={18} aria-hidden="true" /><span><strong>{notificationTitle(item)}</strong>
              <time dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</time></span>
            {item.readAt !== null && <Check size={14} role="img" aria-label="Read" />}
          </button>;
        })}
        {!busy && !error && page && !page.items.length && <p className="pw-notification-empty">
          {onlyUnread ? 'You’re all caught up.' : 'You have no updates yet.'} Booking, payment and support updates will appear here.
        </p>}
        {page?.nextCursor && <button type="button" className="pw-text-button" disabled={disabled}
          onClick={() => void load(false, page.nextCursor!)}>Load more updates</button>}
      </div>
      <footer>Saved to your StageLink account</footer>
    </section>}
  </div>;
}
