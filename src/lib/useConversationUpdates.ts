import { useEffect, useEffectEvent, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { configuredSessionApi, type AccountRole } from './apiSession';

const channels = {
  booking: { id: 'bookingId', join: 'chat:join', changed: 'chat:changed' },
  support: { id: 'caseId', join: 'support:join', changed: 'support:changed' },
  inbox: { id: null, join: 'notifications:subscribe', changed: 'notifications:changed' },
} as const;

function identifies(value: unknown, field: string | null, id: string): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return field === null ? Object.keys(value).length === 0 : (value as Record<string, unknown>)[field] === id;
}

function useUpdates(
  kind: keyof typeof channels,
  id: string,
  actorId: string | undefined,
  role: AccountRole | undefined,
  onChange: () => void,
) {
  const [live, setLive] = useState(false);
  const catchUp = useEffectEvent(onChange);

  useEffect(() => {
    const session = configuredSessionApi;
    if (!session || !actorId || !role) return;
    const topic = channels[kind];
    let stopped = false;
    let socket: Socket | null = null;
    let connectedWith: string | null = null;
    let refresh: number | undefined;
    setLive(false);

    function scheduleCatchUp() {
      if (stopped || refresh !== undefined) return;
      refresh = window.setTimeout(() => {
        refresh = undefined;
        catchUp();
      }, 180);
    }

    function sync() {
      if (!socket || stopped) return;
      const current = session?.snapshot();
      const token = current && current.user.id === actorId && current.user.activeRole === role ? current.accessToken : null;
      if (token === connectedWith) return;
      socket.disconnect();
      setLive(false);
      connectedWith = token;
      if (token) {
        socket.auth = { accessToken: token };
        socket.connect();
      } else socket.auth = {};
    }

    void import('socket.io-client').then(({ io }) => {
      if (stopped) return;
      const client = io(session.origin, {
        path: '/api/v1/chat/socket.io',
        transports: ['websocket'],
        autoConnect: false,
        timeout: 5_000,
        reconnectionAttempts: 4,
      });
      socket = client;
      client.on('connect', () => {
        const connectionId = client.id;
        const payload = topic.id === null ? {} : { [topic.id]: id };
        void client.timeout(5_000).emitWithAck(topic.join, payload).then((reply: unknown) => {
          if (stopped || client.id !== connectionId || !reply || typeof reply !== 'object' ||
            !('ok' in reply) || reply.ok !== true || !('data' in reply) || !identifies(reply.data, topic.id, id)) return;
          setLive(true);
          scheduleCatchUp();
        }).catch(() => { /* The periodic authenticated refresh remains available. */ });
      });
      client.on('disconnect', () => { if (!stopped) setLive(false); });
      client.on('connect_error', () => { if (!stopped) setLive(false); });
      client.on(topic.changed, (change: unknown) => {
        if (!identifies(change, topic.id, id)) return;
        if (kind === 'booking' && (change.kind !== 'message' || typeof change.messageId !== 'string' ||
          !/^[1-9]\d{0,18}$/.test(change.messageId))) return;
        scheduleCatchUp();
      });
      sync();
    }).catch(() => { /* Keep the conversation available through HTTP if the client chunk fails. */ });
    const unsubscribe = session.subscribe(sync);
    return () => {
      stopped = true;
      unsubscribe();
      window.clearTimeout(refresh);
      socket?.removeAllListeners();
      socket?.disconnect();
      if (socket) socket.auth = {};
    };
  }, [actorId, id, kind, role]);

  return live;
}

export function useConversationUpdates(
  kind: 'booking' | 'support', id: string, actorId: string | undefined, role: AccountRole | undefined, onChange: () => void,
) {
  return useUpdates(kind, id, actorId, role, onChange);
}

export function useNotificationUpdates(actorId: string, role: AccountRole, onChange: () => void) {
  return useUpdates('inbox', '', actorId, role, onChange);
}
