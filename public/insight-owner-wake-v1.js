// A broadcast only asks the caller to check its authenticated queue.
(() => {
  'use strict';
  if (globalThis.InsightOwnerWake) return;
  const endpoint = 'wss://xxhaerjvrgmnadxjqetz.supabase.co/realtime/v1/websocket';
  const topicPattern = /^insight-owner-[a-f0-9]{64}$/;
  function publicKey(key) {
    if (typeof key !== 'string' || key.length > 4096) return false;
    if (/^sb_publishable_[A-Za-z0-9_-]+$/.test(key)) return true;
    const parts = key.split('.');
    if (parts.length !== 3) return false;
    try { return JSON.parse(atob(parts[1].replace(/-/g,'+').replace(/_/g,'/'))).role === 'anon'; }
    catch { return false; }
  }
  function listen(event, callback, onLost) {
    let connected = false, lastReply = 0;
    // Background suspension can park both the heartbeat and close callback.
    // Never grant a queued receiver indefinite priority on a stale join.
    const stale = () => event==='queued' && connected &&
      (Date.now()<lastReply || Date.now()-lastReply>=90000 || socket?.readyState>=2);
    let config, socket, retry, heartbeat, deadline, deferred;
    let failures = 0, stopped = false, lastHint = -Infinity;
    function disconnect() {
      connected = false;
      clearTimeout(retry); clearTimeout(deadline); clearInterval(heartbeat); clearTimeout(deferred);
      deferred = undefined;
      if (!socket) return;
      const old = socket;
      socket = undefined;
      old.onclose = old.onerror = old.onopen = old.onmessage = null;
      try { old.close(); } catch { /* Socket may already be closed. */ }
    }
    function reconnect() {
      const lost = connected;
      disconnect();
      if (lost && !stopped) onLost?.();
      if (!stopped && config) retry = setTimeout(connect,Math.min(30000,1000 * 2 ** Math.min(failures++,5)));
    }
    function hint() {
      // The worker coalesces overlapping claims itself. Even a trailing push
      // must wake it without timers when several clicks arrive in one burst.
      if (event==='queued') { callback(); return; }
      const delay = lastHint + 100 - Date.now();
      if (delay <= 0) {
        clearTimeout(deferred); deferred = undefined;
        lastHint = Date.now();
        callback();
      } else if (deferred === undefined) {
        deferred = setTimeout(() => {
          deferred = undefined; lastHint = Date.now();
          callback();
        },delay);
      }
    }
    function connect() {
      if (stopped || !config || typeof WebSocket !== 'function') return;
      const channel = 'realtime:' + config.topic;
      let ws;
      try { ws = new WebSocket(endpoint + '?apikey=' + encodeURIComponent(config.apiKey) + '&vsn=1.0.0'); }
      catch { reconnect(); return; }
      socket = ws;
      let ref = 0, joined = false, joinRef, heartbeatRef;
      const send = (topic,event,payload) => {
        const id = String(++ref);
        ws.send(JSON.stringify({topic,event,payload,ref:id,join_ref:topic === 'phoenix' ? null : joinRef}));
        return id;
      };
      deadline = setTimeout(reconnect,10000);
      ws.onopen = () => {
        if (socket !== ws) return;
        joinRef = String(ref + 1);
        try {
          send(channel,'phx_join',{config:{broadcast:{ack:false,self:false},presence:{enabled:false},private:false}});
        } catch { reconnect(); }
      };
      ws.onclose = ws.onerror = () => { if (socket === ws) reconnect(); };
      ws.onmessage = ({data}) => {
        if (ws !== socket || typeof data !== 'string' || data.length > 16384) return;
        let frame;
        try { frame = JSON.parse(data); } catch { return; }
        if (frame?.topic === 'phoenix' && frame.event === 'phx_reply' && frame.ref === heartbeatRef) {
          if (heartbeatRef && frame.payload?.status==='ok') lastReply=Date.now();
          heartbeatRef = undefined; return;
        }
        if (frame?.topic !== channel) return;
        if (frame.event === 'phx_error' || frame.event === 'phx_close') { reconnect(); return; }
        if (!joined && frame.event === 'phx_reply' && joinRef && frame.ref === joinRef) {
          if (frame.payload?.status !== 'ok') { reconnect(); return; }
          clearTimeout(deadline); joined = true; connected = true; lastReply=Date.now(); failures = 0;
          heartbeat = setInterval(() => {
            if (heartbeatRef) { reconnect(); return; }
            try { heartbeatRef = send('phoenix','heartbeat',{}); } catch { reconnect(); }
          },25000);
          // Catch up after reconnect without delaying the next real broadcast.
          lastHint = -Infinity;
          callback();
        } else if (joined && frame.event === 'broadcast' && frame.payload?.event === event) { lastReply=Date.now(); hint(); }
      };
    }
    return {
      connected: () => connected && !stopped && !stale(),
      update(value) {
        if (stopped || !['queued','settled'].includes(event) || typeof callback !== 'function') return;
        const valid = value && typeof value.topic === 'string' && topicPattern.test(value.topic) && publicKey(value.apiKey);
        if (valid && config?.topic === value.topic && config.apiKey === value.apiKey && !stale()) return;
        disconnect(); failures = 0; lastHint = -Infinity;
        config = valid ? {topic:value.topic,apiKey:value.apiKey} : undefined;
        if (config) connect();
      },
      stop() { stopped = true; config = undefined; disconnect(); }
    };
  }
  globalThis.InsightOwnerWake = {listen};
})();
