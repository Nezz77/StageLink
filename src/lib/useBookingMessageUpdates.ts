import { useEffect, useEffectEvent, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { configuredSessionApi, type AccountRole } from './apiSession';

function confirmedJoin(response: unknown, bookingId: string) {
  if (!response || typeof response !== 'object' || !('ok' in response) || response.ok !== true || !('data' in response)) return false;
  const data = response.data;
  return Boolean(data && typeof data === 'object' && 'bookingId' in data && data.bookingId === bookingId);
}

function messageChanged(response: unknown, bookingId: string) {
  return Boolean(response && typeof response === 'object' &&
    'kind' in response && response.kind === 'message' &&
    'bookingId' in response && response.bookingId === bookingId &&
    'messageId' in response && typeof response.messageId === 'string' && /^[1-9]\d{0,18}$/.test(response.messageId));
}

export function useBookingMessageUpdates(
  bookingId: string,
  actorId: string | undefined,
  role: AccountRole | undefined,
  onChange: () => void,
) {
  const [live, setLive] = useState(false);
  const catchUp = useEffectEvent(onChange);

  useEffect(() => {
    const session = configuredSessionApi;
    if (!session || !actorId || !role) return;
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
        void client.timeout(5_000).emitWithAck('chat:join', { bookingId }).then((reply: unknown) => {
          if (stopped || client.id !== connectionId || !confirmedJoin(reply, bookingId)) return;
          setLive(true);
          scheduleCatchUp();
        }).catch(() => { /* The periodic authenticated refresh remains available. */ });
      });
      client.on('disconnect', () => { if (!stopped) setLive(false); });
      client.on('connect_error', () => { if (!stopped) setLive(false); });
      client.on('chat:changed', (change: unknown) => {
        if (messageChanged(change, bookingId)) scheduleCatchUp();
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
  }, [actorId, bookingId, role]);

  return live;
}
