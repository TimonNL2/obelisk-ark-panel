import { WebSocketServer } from 'ws';
import { sessionUser, findSession, sessionEvents } from './auth.js';
import { audit } from './audit.js';
import { getServer } from './db.js';
import { hub } from './consoleHub.js';
import { sendCommand } from './serverManager.js';

/**
 * WebSocket endpoint for live consoles.
 * client -> { type: 'subscribe', serverId } | { type: 'unsubscribe', serverId } | { type: 'command', serverId, command }
 * server -> { type: 'history', serverId, lines } | { type: 'lines', serverId, lines } | { type: 'error', message }
 */
export function attachWebsocket(httpServer) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });

  // This handler runs outside Express, so an exception here would not become a 500
  // response but crash the whole process. Treat every failure as a rejected request.
  httpServer.on('upgrade', (req, socket, head) => {
    socket.on('error', () => socket.destroy());
    try {
      handleUpgrade(req, socket, head);
    } catch (err) {
      console.error('[ws] Rejected upgrade:', err.message);
      try { socket.write('HTTP/1.1 400 Bad Request\r\n\r\n'); } catch { /* ignore */ }
      socket.destroy();
    }
  });

  function handleUpgrade(req, socket, head) {
    if (!req.url || !req.url.startsWith('/ws')) return socket.destroy();
    // Only accept connections from the panel's own pages (blocks cross-site WebSocket hijacking).
    const origin = req.headers.origin;
    if (origin) {
      let host = null;
      try { host = new URL(origin).host; } catch { /* invalid */ }
      const expected = req.headers['x-forwarded-host'] || req.headers.host;
      if (!host || host !== expected) {
        socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
        return socket.destroy();
      }
    }
    const found = sessionUser(req.headers.cookie);
    if (!found) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      return socket.destroy();
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.user = found.user;
      ws.sessionHash = found.session.hash;
      ws.ip = req.socket.remoteAddress;
      wss.emit('connection', ws, req);
    });
  }

  wss.on('error', (err) => console.error('[ws] Server error:', err.message));

  wss.on('connection', (ws) => {
    const subs = new Map();
    // Invalid frames (bad UTF-8, too large, ...) emit 'error'; without a listener that would crash the process.
    ws.on('error', () => ws.terminate());
    ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });
    const send = (msg) => { if (ws.readyState === 1) ws.send(JSON.stringify(msg)); };

    ws.on('message', async (raw) => {
      let msg;
      // The session may have ended since the connection opened (logout, password change,
      // user deleted): then this connection may not do anything anymore.
      if (!findSession(ws.sessionHash)) { ws.close(4001, 'Session ended'); return; }
      try { msg = JSON.parse(raw.toString()); } catch { return; }
      if (!msg || typeof msg !== 'object') return;
      const id = String(msg.serverId || '');
      if (!getServer(id)) return send({ type: 'error', message: 'Server not found' });
      if (msg.type === 'subscribe' && !subs.has(id)) {
        hub.pollNow(id);
        send({ type: 'history', serverId: id, lines: hub.history(id) });
        subs.set(id, hub.subscribe(id, (lines) => send({ type: 'lines', serverId: id, lines }), { viewer: true }));
      } else if (msg.type === 'unsubscribe') {
        subs.get(id)?.();
        subs.delete(id);
      } else if (msg.type === 'command') {
        let ok = true;
        try { await sendCommand(id, msg.command); } catch (err) { ok = false; send({ type: 'error', serverId: id, message: err.message }); }
        audit({ user: ws.user.username, ip: ws.ip, action: 'console command', target: getServer(id)?.name || id, ok, details: { command: String(msg.command || '').slice(0, 200) } });
      }
    });
    ws.on('close', () => { for (const off of subs.values()) off(); subs.clear(); });
  });

  // Close connections right away when their session is removed (logout, password change, ...)
  const closeEnded = () => {
    for (const ws of wss.clients) if (!findSession(ws.sessionHash)) ws.close(4001, 'Session ended');
  };
  sessionEvents.on('changed', closeEnded);

  const ping = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.isAlive) { ws.terminate(); continue; }
      if (!findSession(ws.sessionHash)) { ws.close(4001, 'Session ended'); continue; }
      ws.isAlive = false;
      ws.ping();
    }
  }, 30000);
  ping.unref();
  return wss;
}
