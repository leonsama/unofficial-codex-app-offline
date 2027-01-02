'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {createService, relayOnlySdp, callIdFromLocation} = require('../desktop-patches/live-relay.cjs');

const settings = {
  name: 'lb', transport: 'auto', relayUrl: 'https://lb.test/backend-api/codex/realtime/relay',
  callsUrl: 'https://lb.test/backend-api/codex/realtime/calls', wsBase: 'wss://lb.test/v1', key: 'mock-provider-key',
};
const offer = 'v=0\r\na=candidate:1 1 udp 2122260223 192.0.2.1 50001 typ relay raddr 0.0.0.0 rport 0\r\n';
const response = ({ok = true, body, answer = '', location} = {}) => ({
  ok, json: async () => body, text: async () => answer,
  headers: {get: name => name.toLowerCase() === 'location' ? location : null},
});

test('relay reservations keep auth and lease in the host and expose only temporary ICE data', async () => {
  const requests = [];
  const service = createService(() => settings, {fetchImpl: async (url, init) => {
    requests.push({url, init});
    return response({body: {lease: 'one-time-lease', transport: 'turn', iceTransportPolicy: 'relay', iceServers: [{
      urls: ['turn:192.0.2.1:50000?transport=udp'], username: 'temporary-user', credential: 'temporary-pass',
    }]}});
  }});
  assert.deepEqual(service.status(), {available: true});
  const reserved = await service.reserve('window');
  assert.equal(reserved.iceTransportPolicy, 'relay');
  assert.equal(reserved.iceCandidatePoolSize, 0);
  assert.equal(requests[0].url, settings.relayUrl);
  assert.equal(requests[0].init.headers.Authorization, 'Bearer mock-provider-key');
  assert.equal(requests[0].init.redirect, 'error');
  assert.ok(!JSON.stringify(reserved).includes('mock-provider-key'));
  assert.ok(!JSON.stringify(reserved).includes('one-time-lease'));
  assert.ok(!JSON.stringify(reserved).includes('lb.test'));
  await assert.rejects(() => service.reserve('window'), /Live relay unavailable/);
  assert.equal(service.cancel('window', reserved.handle), true);
});

test('one lease creates exactly one call and carries the same provider key', async () => {
  const requests = [];
  const service = createService(() => settings, {fetchImpl: async (url, init) => {
    requests.push({url, init});
    if (url === settings.relayUrl) return response({body: {lease: 'one-time-lease', transport: 'turn', iceTransportPolicy: 'relay', iceServers: [{
      urls: ['turn:192.0.2.1:50000'], username: 'u', credential: 'p',
    }]}});
    return response({answer: 'v=0\r\nanswer', location: 'https://lb.test/v1/realtime/calls/rtc_live_1'});
  }});
  const reserved = await service.reserve('window');
  const result = await service.submit('window', {handle: reserved.handle, sdp: offer});
  assert.deepEqual(result, {callId: 'rtc_live_1', answerSdp: 'v=0\r\nanswer'});
  const call = requests[1];
  assert.equal(call.url, settings.callsUrl + '?intent=quicksilver&architecture=avas');
  assert.equal(call.init.headers.Authorization, 'Bearer mock-provider-key');
  assert.equal(call.init.headers['X-Live-Lease'], 'one-time-lease');
  assert.equal(call.init.headers['Content-Type'], 'application/json');
  assert.equal(call.init.headers['OpenAI-Alpha'], 'quicksilver=v2');
  const {sdp, session} = JSON.parse(call.init.body);
  assert.equal(sdp, offer);
  assert.equal(session.model, 'gpt-live-1.1-codex');
  assert.deepEqual(session.delegation, {type: 'client'});
  assert.match(session.voice_session_id, /^[a-f0-9-]{36}$/);
  assert.ok(!call.init.body.includes('one-time-lease'));
  assert.equal(call.init.redirect, 'error');
  await assert.rejects(() => service.submit('window', {handle: reserved.handle, sdp: offer}), /Live relay unavailable/);
  assert.equal(requests.filter(request => request.url.startsWith(settings.callsUrl)).length, 1);
});

test('non-relay candidates are rejected before the lease is submitted', async () => {
  let calls = 0;
  const service = createService(() => settings, {fetchImpl: async url => {
    if (url.startsWith(settings.callsUrl)) calls++;
    return response({body: {lease: 'lease', transport: 'turn', iceTransportPolicy: 'relay', iceServers: [{urls: ['turn:192.0.2.1:50000'], username: 'u', credential: 'p'}]}});
  }});
  const reservation = await service.reserve('window');
  for (const bad of [offer.replace('50001', '50010'), offer.replace('192.0.2.1', '192.0.2.2')]) {
    await assert.rejects(() => service.submit('window', {handle: reservation.handle, sdp: bad}), /relay/);
  }
  await assert.rejects(() => service.submit('window', {handle: reservation.handle, sdp: offer.replace('typ relay', 'typ host')}), /Non-relay/);
  assert.equal(calls, 0);
  service.cancel('window', reservation.handle);
  for (const bad of ['', 'v=0', offer.replace(' udp ', ' tcp ')]) assert.throws(() => relayOnlySdp(bad));
});

test('configuration changes invalidate an outstanding reservation', async () => {
  let current = settings;
  const service = createService(() => current, {fetchImpl: async () => response({body: {
    lease: 'lease', transport: 'turn', iceTransportPolicy: 'relay', iceServers: [{urls: ['turn:192.0.2.1:50000'], username: 'u', credential: 'p'}],
  }})});
  const reservation = await service.reserve('window');
  current = null;
  assert.deepEqual(service.status(), {available: false});
  await assert.rejects(() => service.submit('window', {handle: reservation.handle, sdp: offer}), /Live relay unavailable/);
});

test('call IDs and relay errors fail closed', async () => {
  assert.equal(callIdFromLocation('/v1/realtime/calls/rtc_abc'), 'rtc_abc');
  assert.equal(callIdFromLocation('/v1/realtime/calls/rtc_abc%2Fextra'), null);
  assert.equal(callIdFromLocation('https://lb.test/v1/realtime/calls/00000000-0000-0000-0000-000000000000?x=1'), '00000000-0000-0000-0000-000000000000');
  for (const value of ['', '/v1/realtime/calls/garbage', '/other/rtc_abc', 'https://x.test/v1/realtime/calls/rtc_a/extra']) assert.equal(callIdFromLocation(value), null);
  const service = createService(() => settings, {fetchImpl: async () => ({ok: false, json: async () => ({}), text: async () => '', headers: {get: () => null}})});
  await assert.rejects(() => service.reserve('window'), /Live relay unavailable/);
});

test('negotiation rejects legacy and mismatched responses, never falls back on failure', async () => {
  for (const [request,selected] of [['auto',undefined],['turn','wss'],['wss','turn'],['auto','wss']]) {
    let posts = 0;
    const service = createService(() => ({...settings, transport: request}), {
      fetchImpl: async (_, init) => {
        posts++;
        assert.equal(init.headers['X-Live-Transport'], request);
        return response({body: {lease: 'lease', transport: selected, iceTransportPolicy: 'relay',
          iceServers: [{urls:['turn:192.0.2.1:50000'], username:'u', credential:'p'}]}});
      },
      openTunnel: async () => { throw Error('WSS failed'); },
    });
    await assert.rejects(service.reserve('window'), /Live relay unavailable|WSS failed/);
    assert.equal(posts, 1);
  }
});

test('loopback WSS retains public candidate checks and lives until hangup', async () => {
  let closes = 0;
  const service = createService(() => settings, {
    fetchImpl: async url => url === settings.relayUrl
      ? response({body: {lease: 'opaque', transport: 'wss', iceTransportPolicy: 'relay',
        iceServers: [{urls: ['turn:192.0.2.1:50000'], username:'u', credential:'p'}]}})
      : response({answer: 'answer', location: '/v1/realtime/calls/rtc_call'}),
    openTunnel: async (provider, lease) => {
      assert.equal(provider, settings);
      assert.equal(lease, 'opaque');
      return {url: 'turn:127.0.0.1:41000?transport=udp', close: () => closes++};
    },
  });
  const {handle, iceServers} = await service.reserve('owner');
  assert.deepEqual(iceServers[0].urls, ['turn:127.0.0.1:41000?transport=udp']);
  await assert.rejects(service.submit('owner', {handle, sdp: offer.replace('192.0.2.1','127.0.0.1')}), /Unexpected/);
  await service.submit('owner', {handle, sdp: offer});
  assert.equal(service.cancel('other',handle), false);
  assert.equal(closes, 0);
  service.release('owner');
  assert.equal(closes, 1);
  assert.equal(service.cancel('owner',handle), false);
});

test('binary tunnel keeps audio and data separate and closes on socket loss', {timeout: 5000}, async t => {
  const {once} = require('node:events');
  const {createSocket} = require('node:dgram');
  const {WebSocketServer} = require('../../web-gateway/node_modules/ws');
  const {openTunnel} = require('../desktop-patches/live-tunnel.cjs');
  const server = new WebSocketServer({port: 0, host: '127.0.0.1'});
  t.after(() => server.close());
  await once(server,'listening');
  const frames = [];
  server.on('connection',(socket,request) => {
    assert.equal(request.url, '/v1/live-media');
    assert.equal(request.headers['x-live-lease'], 'lease');
    assert.equal(request.headers.authorization, 'Bearer mock-provider-key');
    socket.on('message',(frame,binary) => {
      assert.ok(binary);
      frames.push(frame[0]);
      socket.send(frame);
    });
  });
  const lost = Promise.withResolvers();
  const tunnel = await openTunnel({...settings, wsBase: 'ws://127.0.0.1:' + server.address().port + '/v1'},
    'lease', new AbortController().signal, lost.resolve);
  t.after(tunnel.close);
  const clients = [createSocket('udp4'),createSocket('udp4')];
  t.after(() => clients.forEach(s => s.close()));
  for (const index of [0,1,0]) {
    const source = clients[index];
    const answer = once(source, 'message');
    const data = Buffer.from([0,255,index,1]);
    source.send(data, +tunnel.url.split(':')[2].split('?')[0], '127.0.0.1');
    assert.deepEqual((await answer)[0],data);
  }
  assert.deepEqual(frames,[0,1,0]);
  for (const socket of server.clients) socket.terminate();
  await lost.promise;
});

test('WSS and automatic mode select the OS route on startup, respecting explicit policies', () => {
  const {configureLiveRouting} = require('../desktop-patches/live-relay.cjs');
  const switches = new Map();
  const cli = {
    hasSwitch: key => switches.has(key),
    appendSwitch: (key, value) => switches.set(key, value),
  };
  const key = 'webrtc-ip-handling-policy';
  configureLiveRouting(cli, null);
  configureLiveRouting(cli, {...settings, transport: 'turn'});
  assert.equal(switches.size, 0);
  for (const transport of ['auto','wss']) {
    switches.clear();
    configureLiveRouting(cli, {...settings, transport});
    assert.equal(switches.get(key), 'default_public_interface_only');
    switches.set(key, 'disable_non_proxied_udp');
    configureLiveRouting(cli, {...settings, transport});
    assert.equal(switches.get(key), 'disable_non_proxied_udp');
  }
});
