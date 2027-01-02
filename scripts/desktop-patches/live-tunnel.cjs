'use strict';
const dgram = require('node:dgram');
const path = require('node:path');
const {createRequire} = require('node:module');

const LOOPBACK = '127.0.0.1';
const MAX_PACKET = 16384;
const MAX_FLOWS = 8;

function websocketClass() {
  const packaged = process.resourcesPath || path.basename(path.dirname(__dirname)) === 'app';
  const runtime = path.resolve(__dirname, '../../', packaged ? 'web' : 'web-gateway');
  return createRequire(path.join(runtime, 'package.json'))('ws');
}

// One loopback endpoint per reservation. Keep separate UDP source ports for
// each Chromium allocation, including audio and data before BUNDLE completes.
function openTunnel(settings, lease, signal, disconnected) {
  return new Promise((resolve, reject) => {
    const WebSocket = websocketClass();
    const ws = new WebSocket(settings.wsBase + '/live-media', {
      headers: { Authorization: 'Bearer ' + settings.key, 'X-Live-Lease': lease },
      handshakeTimeout: 10000, followRedirects: false, perMessageDeflate: false,
      maxPayload: MAX_PACKET + 1,
    });
    const udp = dgram.createSocket('udp4');
    const sources = [];
    let closed = false;
    let ready = false;

    function close() {
      if (closed) return;
      closed = true;
      signal.removeEventListener('abort', close);
      try { udp.close(); } catch { /* Socket may have failed before binding. */ }
      ws.terminate();
      if (!ready) reject(Error('Live media tunnel unavailable'));
    }
    function fail() {
      if (closed) return;
      close();
      if (ready) disconnected();
    }
    ws.on('error', fail);
    ws.once('close', fail);
    udp.on('error', fail);
    signal.addEventListener('abort', close, {once: true});
    if (signal.aborted) return close();
    ws.once('open', () => {
      if (closed) return;
      udp.bind(0, LOOPBACK, () => {
        if (closed) return;
        ready = true;
        resolve({url: 'turn:' + LOOPBACK + ':' + udp.address().port + '?transport=udp', close});
      });
    });
    udp.on('message', (packet, source) => {
      if (closed || !ready || !packet.length || packet.length > MAX_PACKET ||
          ws.readyState !== WebSocket.OPEN || ws.bufferedAmount > 65536) return;
      let index = sources.findIndex(s => s.address === source.address && s.port === source.port);
      if (index < 0) {
        if (sources.length >= MAX_FLOWS) return;
        index = sources.push(source) - 1;
      }
      ws.send(Buffer.concat([Buffer.from([index]), packet]), {binary: true}, err => { if (err) fail(); });
    });
    ws.on('message', (frame, binary) => {
      if (closed) return;
      const target = sources[frame[0]];
      if (!binary || !target || frame.length < 2) return fail();
      if (udp.getSendQueueSize() < 65536) {
        udp.send(frame.subarray(1), target.port, target.address, err => { if (err) fail(); });
      }
    });
  });
}

module.exports = {openTunnel};
