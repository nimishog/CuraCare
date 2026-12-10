import { useEffect, useRef } from 'react';
import { auth } from './firebase.js';
import { API_URL } from './api.js';

// WebSocket URL: API Gateway WebSocket stage URL in production, the local dev
// server (ws://localhost:5000/ws) otherwise.
const WS_URL = import.meta.env.VITE_WS_URL || `${API_URL.replace(/^http/, 'ws')}/ws`;
const PING_MS = 5 * 60_000; // keeps API Gateway's 10 min idle timeout away

/**
 * Live events from the API. Authenticates with the Firebase ID token in the
 * first message (never in the URL), reconnects with backoff, and re-subscribes.
 * onEvent(event, data) is called for each server event.
 */
export function useRealtime(onEvent, { enabled = true, sessionIds = [] } = {}) {
  const handler = useRef(onEvent);
  handler.current = onEvent;
  const subscriptions = sessionIds.join(',');

  useEffect(() => {
    if (!enabled) return undefined;
    let ws;
    let closed = false;
    let retry = 0;
    let pingTimer;
    let reconnectTimer;

    const connect = () => {
      ws = new WebSocket(WS_URL);
      ws.onopen = async () => {
        retry = 0;
        const token = await auth.currentUser?.getIdToken();
        if (!token || ws.readyState !== WebSocket.OPEN) return;
        ws.send(JSON.stringify({ action: 'auth', token }));
        pingTimer = setInterval(() => ws.readyState === WebSocket.OPEN && ws.send('{"action":"ping"}'), PING_MS);
      };
      ws.onmessage = (msg) => {
        let payload;
        try {
          payload = JSON.parse(msg.data);
        } catch {
          return;
        }
        if (payload.type === 'auth_ok') {
          for (const sessionId of subscriptions.split(',').filter(Boolean)) {
            ws.send(JSON.stringify({ action: 'subscribe', sessionId }));
          }
          handler.current?.('connected', payload);
        } else if (payload.type === 'event') {
          handler.current?.(payload.event, payload.data);
        }
      };
      ws.onclose = () => {
        clearInterval(pingTimer);
        if (closed) return;
        handler.current?.('disconnected');
        reconnectTimer = setTimeout(connect, Math.min(30_000, 1000 * 2 ** retry++));
      };
    };

    connect();
    return () => {
      closed = true;
      clearInterval(pingTimer);
      clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, [enabled, subscriptions]);
}
