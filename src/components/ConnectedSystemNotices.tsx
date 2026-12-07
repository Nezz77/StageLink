import { useEffect, useState } from 'react';
import { publicSystem, type Announcement, type MaintenanceStatus } from '../lib/connectedSystem';

export default function ConnectedSystemNotices() {
  const [maintenance, setMaintenance] = useState<MaintenanceStatus | null>(null);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);

  useEffect(() => {
    if (!publicSystem) return;
    const api = publicSystem;
    let active: AbortController | undefined;
    function refresh() {
      if (document.visibilityState !== 'visible') return;
      active?.abort();
      active = new AbortController();
      const { signal } = active;
      api.status(signal).then(result => { if (!signal.aborted) setMaintenance(result); }).catch(() => {});
      api.announcements(signal).then(result => { if (!signal.aborted) setAnnouncements(result); }).catch(() => {});
    }
    refresh();
    const interval = window.setInterval(refresh, 60_000);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('stagelink:system-updated', refresh);
    return () => {
      active?.abort();
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('stagelink:system-updated', refresh);
    };
  }, []);

  if (!maintenance?.maintenance && !announcements.length) return null;
  return <aside aria-label="StageLink notices" className="w-full px-4 pt-3">
    {maintenance?.maintenance && <div className="mg-workspace-banner mg-maintenance-banner" role="status">
      <strong>Read-only maintenance</strong>
      <p className="break-words">{maintenance.message ?? 'Some changes are temporarily unavailable. You can still browse StageLink.'}</p>
    </div>}
    {announcements.map(item => <div className="mg-workspace-banner" key={item.id}>
      <strong className="break-words">{item.title}</strong>
      <p className="whitespace-pre-wrap break-words">{item.body}</p>
    </div>)}
  </aside>;
}
