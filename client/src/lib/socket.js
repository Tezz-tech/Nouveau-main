import { useEffect, useState } from 'react';
import { io } from 'socket.io-client';
import { getAccessToken, refreshSession } from './api.js';

/**
 * On serverless hosting (Vercel) the API cannot hold a live connection open. The site is built with
 * VITE_REALTIME=off, the socket becomes an inert stand-in, and pages keep themselves current by
 * re-reading their data every few seconds instead (see POLL_MS).
 */
export const REALTIME = import.meta.env.VITE_REALTIME !== 'off';
/** How often screens re-read their data when there is no live connection. */
export const POLL_MS = REALTIME ? false : 20_000;
const inert = {
  connected: false,
  on() {},
  off() {},
  connect() {},
  disconnect() {},
};

let socket = null;

/** One authenticated socket for the user namespace. The token is read on every (re)connect. */
export function getSocket() {
  if (!REALTIME) return inert;
  if (socket) return socket;
  socket = io(`${import.meta.env.VITE_SOCKET_URL ?? ''}/user`, {
    autoConnect: false,
    auth: (cb) => cb({ token: getAccessToken() }),
    reconnectionDelayMax: 10_000,
  });
  // The access token expires after 15 minutes. If a reconnect is refused for that reason, get a
  // fresh token (single-flight) and try once more.
  let retrying = false;
  socket.on('connect_error', async (err) => {
    if (err.message !== 'unauthenticated' || retrying) return;
    retrying = true;
    if (await refreshSession()) socket.connect();
    retrying = false;
  });
  return socket;
}

export function disconnectSocket() {
  socket?.disconnect();
  socket = null;
}

/**
 * Connect while mounted; returns whether the live connection is up, or null when there is no live
 * connection by design (so nothing claims to be "Live" or "Offline").
 */
export function useLiveConnection() {
  const [live, setLive] = useState(false);
  useEffect(() => {
    if (!REALTIME) return undefined;
    const s = getSocket();
    const up = () => setLive(true);
    const down = () => setLive(false);
    s.on('connect', up);
    s.on('disconnect', down);
    s.on('connect_error', down);
    if (!s.connected) s.connect();
    else setLive(true);
    return () => {
      s.off('connect', up);
      s.off('disconnect', down);
      s.off('connect_error', down);
    };
  }, []);
  return REALTIME ? live : null;
}

/** Subscribe to a socket event for the lifetime of the component. */
export function useSocketEvent(event, handler) {
  useEffect(() => {
    const s = getSocket();
    s.on(event, handler);
    return () => s.off(event, handler);
  }, [event, handler]);
}
