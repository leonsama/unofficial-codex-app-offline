'use strict';
const {randomUUID} = require('node:crypto');
const {readLiveProvider, appServerArgs} = require('./live-provider.cjs');

const CHANNEL = 'codex-offline-live';
const MAX_SDP_BYTES = 256 * 1024;
const RESERVATION_TTL_MS = 40000;
const RELAY_TIMEOUT_MS = 15000;
const CALL_TIMEOUT_MS = 20000;
const CALL_ID = /^(?:rtc_[\w.~-]{1,252}|[0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12})$/;
const TURN = /^turn:([\d.]+):(\d{1,5})(?:\?transport=udp)?$/i;

function plain(value) { return !!value && typeof value === 'object' && !Array.isArray(value); }
function nonempty(value) { return typeof value === 'string' && value.trim().length > 0; }

function iceServersOnly(value) {
  if (!Array.isArray(value) || value.length !== 1 || !plain(value[0])) throw Error('Invalid relay configuration');
  const entry = value[0];
  const urls = typeof entry.urls === 'string' ? [entry.urls] : entry.urls;
  const turn = Array.isArray(urls) && urls.length === 1 && nonempty(urls[0]) && TURN.exec(urls[0]);
  if (!turn || !require('node:net').isIPv4(turn[1]) || +turn[2] < 1 || +turn[2] > 65526) {
    throw Error('Invalid relay configuration');
  }
  if (!nonempty(entry.username) || !nonempty(entry.credential)) throw Error('Invalid relay configuration');
  return [{urls: [...urls], username: entry.username, credential: entry.credential}];
}

function relayOnlySdp(sdp, turn) {
  if (typeof sdp !== 'string' || !sdp.trim() || Buffer.byteLength(sdp, 'utf8') > MAX_SDP_BYTES) {
    throw Error('Invalid live offer');
  }
  const candidates = sdp.split(/\r?\n/).filter(line => /^a=candidate:/i.test(line));
  if (candidates.length === 0) throw Error('Missing relay candidate');
  for (const line of candidates) {
    const fields = line.trim().split(/\s+/);
    if (fields[2]?.toLowerCase() !== 'udp' || fields[6] !== 'typ' || fields[7]?.toLowerCase() !== 'relay') {
      throw Error('Non-relay live candidate');
    }
    if (turn && (fields[4] !== turn[1] || !/^\d+$/.test(fields[5]) ||
        +fields[5] <= +turn[2] || +fields[5] > +turn[2] + 9)) throw Error('Unexpected relay allocation');
  }
  return sdp;
}

function callIdFromLocation(value) {
  if (!nonempty(value)) return null;
  try {
    const pathname = new URL(value, 'https://live.invalid').pathname.replace(/\/+$/, '');
    const match = /^\/v1\/realtime\/calls\/([^/]+)$/.exec(pathname);
    return match && CALL_ID.test(match[1]) ? match[1] : null;
  } catch { return null; }
}

function createService(read, options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const now = options.now || Date.now;
  const openTunnel = options.openTunnel || require('./live-tunnel.cjs').openTunnel;
  const active = new Map();
  const voices = options.voices ?? require('./live-voices.cjs').createVoices({fetchImpl});
  let current = null;
  let version = null;
  let pending = null;
  let reserveController = null;
  let reserving = false;
  let reservingOwner = null;
  let lastSignature = null;
  const listeners = new Set();

  function abortReservation() {
    if (reserveController) reserveController.abort();
    reserveController = null;
    if (pending) {
      pending.controller.abort();
      pending.tunnel?.close();
      clearTimeout(pending.timer);
      pending = null;
    }
  }

  function refresh() {
    let next = null;
    try { next = read(); } catch { next = null; }
    const signature = next ? JSON.stringify([next.name, next.relayUrl, next.callsUrl, next.wsBase, next.key, next.transport]) : '';
    if (signature === lastSignature) return current;
    lastSignature = signature;
    voices.clear();
    current = next;
    version = randomUUID();
    abortReservation();
    for (const item of active.values()) cancel(item.owner, item.handle);
    reserving = false;
    for (const listener of listeners) { try { listener(); } catch {} }
    return current;
  }

  function clearPending(handle) {
    if (pending && pending.handle === handle) {
      clearTimeout(pending.timer);
      pending = null;
    }
  }

  async function reserve(owner) {
    const settings = refresh();
    if (!settings || !owner || reserving || pending || typeof fetchImpl !== 'function') throw Error('Live relay unavailable');
    reserving = true;
    const controller = new AbortController();
    reserveController = controller;
    reservingOwner = owner;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(RELAY_TIMEOUT_MS)]);
    let tunnel;
    try {
      const response = await fetchImpl(settings.relayUrl, {
        method: 'POST', headers: {Authorization: 'Bearer ' + settings.key, Accept: 'application/json',
          'X-Live-Transport': settings.transport},
        cache: 'no-store', redirect: 'error', signal,
      });
      if (!response.ok) throw Error('Live relay unavailable');
      const body = await response.json();
      if (refresh() !== settings || !plain(body) || !nonempty(body.lease) || body.iceTransportPolicy !== 'relay') {
        throw Error('Live relay unavailable');
      }
      if (!['wss', 'turn'].includes(body.transport) ||
          (settings.transport !== 'auto' && settings.transport !== body.transport)) {
        throw Error('Live relay unavailable');
      }
      const iceServers = iceServersOnly(body.iceServers);
      const handle = randomUUID();
      const expiresAt = now() + RESERVATION_TTL_MS;
      const reservation = {handle, owner, settings, lease: body.lease, expiresAt, used: false,
        turn: TURN.exec(iceServers[0].urls[0]), controller: new AbortController()};
      if (body.transport === 'wss') {
        tunnel = await openTunnel(settings, body.lease, controller.signal, () => {
          controller.abort();
          cancel(owner, handle);
        });
        reservation.tunnel = tunnel;
        iceServers[0].urls = [tunnel.url];
      }
      if (signal.aborted || refresh() !== settings || pending) throw Error('Live relay unavailable');
      reservation.timer = setTimeout(() => cancel(owner, handle), RESERVATION_TTL_MS);
      reservation.timer.unref?.();
      pending = reservation;
      return {handle, iceServers, iceTransportPolicy: 'relay', iceCandidatePoolSize: 0};
    } catch (err) {
      tunnel?.close();
      throw err;
    } finally {
      if (reserveController === controller) {
        reserveController = null;
        reservingOwner = null;
        reserving = false;
      }
    }
  }

  async function submit(owner, msg) {
    const settings = refresh();
    const handle = typeof msg?.handle === 'string' ? msg.handle : '';
    const reservation = pending;
    if (!settings || !reservation || !handle || reservation.handle !== handle || reservation.owner !== owner ||
        reservation.used || now() >= reservation.expiresAt) throw Error('Live relay unavailable');
    relayOnlySdp(msg.sdp, reservation.turn);
    reservation.used = true;
    const signal = AbortSignal.any([reservation.controller.signal, AbortSignal.timeout(CALL_TIMEOUT_MS)]);
    try {
      const url = new URL(settings.callsUrl);
      url.searchParams.set('intent', 'quicksilver');
      url.searchParams.set('architecture', 'avas');
      const session = {model: 'gpt-live-1.1-codex', delegation: {type: 'client'}, voice_session_id: randomUUID()};
      const voice = voices.callVoice(settings);
      if (voice) session.voice = voice;
      const response = await fetchImpl(url.href, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + settings.key, 'X-Live-Lease': reservation.lease,
          'Content-Type': 'application/json', Accept: 'application/sdp', 'OpenAI-Alpha': 'quicksilver=v2',
        },
        body: JSON.stringify({sdp: msg.sdp, session}), cache: 'no-store', redirect: 'error', signal,
      });
      if (!response.ok) throw Error('Live call unavailable');
      const callId = callIdFromLocation(response.headers.get('location'));
      const answerSdp = await response.text();
      if (!callId || !answerSdp.trim() || refresh() !== settings) throw Error('Live call unavailable');
      if (signal.aborted || pending !== reservation) throw Error('Live call unavailable');
      if (reservation.tunnel) active.set(handle, reservation);
      return {callId, answerSdp};
    } finally {
      clearPending(handle);
      if (!active.has(handle)) reservation.tunnel?.close();
    }
  }

  function cancel(owner, handle) {
    const item = pending?.handle === handle ? pending : active.get(handle);
    if (!item || item.owner !== owner) return false;
    active.delete(handle);
    clearPending(handle);
    item.controller.abort();
    item.tunnel?.close();
    return true;
  }

  function release(owner) {
    if (reservingOwner === owner) reserveController?.abort();
    if (pending?.owner === owner) cancel(owner, pending.handle);
    for (const item of active.values()) if (item.owner === owner) cancel(owner, item.handle);
  }
  function status() { return {available: !!refresh()} }
  function poll() { refresh(); }
  function subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); }

  refresh();
  async function voiceAction(msg) {
    const settings = refresh();
    const result = await voices.handle(settings, msg);
    return refresh() === settings ? result : null;
  }
  return {status, reserve, submit, cancel, release, poll, subscribe, voiceAction, getVersion: () => version};
}

// With microphone access Chromium may bind TURN sockets to physical adapters,
// which cannot reach the WSS endpoint on 127.0.0.1. Use OS routing from startup.
function configureLiveRouting(cli, settings) {
  if (!['auto', 'wss'].includes(settings?.transport) || !cli?.hasSwitch || !cli.appendSwitch) return;
  const key = 'webrtc-ip-handling-policy';
  if (!cli.hasSwitch(key)) cli.appendSwitch(key, 'default_public_interface_only');
}

function install(ipc, cli) {
  configureLiveRouting(cli, readLiveProvider());
  const service = createService(() => readLiveProvider());
  const tracked = new Set();
  const trusted = event => event.senderFrame && event.senderFrame === event.sender.mainFrame &&
    event.senderFrame.url.startsWith('app://-/');
  const track = owner => {
    if (tracked.has(owner)) return;
    tracked.add(owner);
    owner.once('destroyed', () => { tracked.delete(owner); service.release(owner); });
    owner.on('did-start-navigation', (_event, _url, inPlace, main) => { if (main && !inPlace) service.release(owner); });
  };
  service.subscribe(() => {
    for (const owner of tracked) if (!owner.isDestroyed()) owner.send(CHANNEL + '-change', service.status());
  });
  ipc.on(CHANNEL + '-status', event => {
    if (!trusted(event)) { event.returnValue = {available: false}; return; }
    track(event.sender);
    event.returnValue = service.status();
  });
  ipc.handle(CHANNEL, async (event, msg) => {
    if (!trusted(event)) return null;
    track(event.sender);
    try {
      if (['voices','voicePreview','selectVoice'].includes(msg?.type)) return await service.voiceAction(msg);
      if (msg?.type === 'reserve') return await service.reserve(event.sender);
      if (msg?.type === 'submit') return await service.submit(event.sender, msg);
      if (msg?.type === 'cancel') return service.cancel(event.sender, msg.handle);
      return null;
    } catch { return null; }
  });
  setInterval(service.poll, 500).unref();
  return service;
}

function currentAppServerArgs(env = process.env) { return appServerArgs(readLiveProvider(env)); }

module.exports = {CHANNEL, MAX_SDP_BYTES, createService, install, configureLiveRouting, currentAppServerArgs, relayOnlySdp, callIdFromLocation, iceServersOnly};
