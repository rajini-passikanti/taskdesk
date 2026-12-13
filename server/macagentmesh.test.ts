// The Mac computer channel and a server on the Taskdesk network (#1468): the service follows the mesh proxy
// saved in server.json, sends the proxy secret, moves when that proxy's port changes, and retries when the
// channel stays "connecting" without an answer.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { until } from './testuntil.ts';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { WebSocketServer } from 'ws';
import type { AddressInfo } from 'node:net';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-macmesh-'));
const data = path.join(dir, 'data');
fs.mkdirSync(data, { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
delete process.env.TASKDESK_MAC_CHANNEL_URL;
delete process.env.TASKDESK_MAC_CHANNEL;

const agent = await import('./macagent.ts');
const { meshHeaders } = await import('./private.ts');

const appDir = path.join(dir, 'Library/Application Support/Taskdesk');
fs.mkdirSync(appDir, { recursive: true });

const saveMesh = (port: number) =>
  fs.writeFileSync(path.join(appDir, 'server.json'), JSON.stringify({ url: `http://127.0.0.1:${port}`, mesh: { control: 'https://mesh.example.com', target: 'taskdesk.mesh.internal:80', port } }));

const saveLive = (port: number, secret: string) =>
  fs.writeFileSync(path.join(appDir, 'mesh-live.json'), JSON.stringify({ url: `http://127.0.0.1:${port}`, secret, pid: process.pid }));

type Proxy = { port: number; upgrades: number; secrets: (string | null)[]; close: () => void };

async function meshProxy(opts: { answer?: boolean; hang?: boolean } = {}): Promise<Proxy> {
  const state: Proxy = { port: 0, upgrades: 0, secrets: [], close: () => {} };
  const server = http.createServer((_q, r) => r.end());
  const held: import('node:stream').Duplex[] = [];
  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (req, socket, head) => {
    state.upgrades++;
    const secret = req.headers['x-taskdesk-net'];
    state.secrets.push(typeof secret === 'string' ? secret : null);
    if (opts.hang) {
      held.push(socket);
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.on('message', (raw) => {
        const m = JSON.parse(String(raw)) as { t?: string };
        if (m.t === 'hello' && opts.answer !== false) ws.send(JSON.stringify({ t: 'pending' }));
      });
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  state.port = (server.address() as AddressInfo).port;
  state.close = () => {
    for (const s of held) s.destroy();
    wss.close();
    server.close();
  };
  return state;
}

after(() => {
  agent.stopMacAgent();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a mesh server saved after the service started is picked up, with the proxy secret', async () => {
  const proxy = await meshProxy();
  try {
    agent._setServerWait(40);
    agent.startMacAgent();
    assert.equal(agent.macAgentStatus().state, 'off');
    assert.equal(agent.macAgentStatus().server, null);
    const secret = 'ab'.repeat(32);
    saveMesh(proxy.port);
    saveLive(proxy.port, secret);
    await until('the channel reaches the mesh proxy', () => proxy.upgrades > 0);
    assert.equal(agent.macAgentStatus().server, `http://127.0.0.1:${proxy.port}`);
    assert.equal(proxy.secrets[0], secret);
    await until('the server can ask this computer to wait for an OK', () => agent.macAgentStatus().state === 'waiting-for-ok');
  } finally {
    agent.stopMacAgent();
    proxy.close();
  }
});

test('a mesh proxy that never answers the channel is tried again', async () => {
  const proxy = await meshProxy({ answer: false });
  try {
    const secret = 'cd'.repeat(32);
    saveMesh(proxy.port);
    saveLive(proxy.port, secret);
    agent._setServerWait(40);
    agent._setConnectLimit(250);
    agent.startMacAgent();
    await until('the unanswered channel is tried again', () => proxy.upgrades >= 2, 8_000);
    assert.ok(proxy.secrets.length >= 2);
    assert.ok(proxy.secrets.every((s) => s === secret));
    assert.notEqual(agent.macAgentStatus().state, 'connected');
  } finally {
    agent.stopMacAgent();
    agent._setConnectLimit(45_000);
    proxy.close();
  }
});

test('a mesh proxy port saved while the channel is up is followed without a restart', async () => {
  const first = await meshProxy();
  const second = await meshProxy();
  try {
    saveMesh(first.port);
    saveLive(first.port, 'ef'.repeat(32));
    agent._setServerWait(40);
    agent.startMacAgent();
    await until('the channel reaches the first proxy', () => first.upgrades > 0);
    const nextSecret = '11'.repeat(32);
    saveMesh(second.port);
    saveLive(second.port, nextSecret);
    await until('the channel moves to the new proxy port', () => second.upgrades > 0);
    assert.equal(agent.macAgentStatus().server, `http://127.0.0.1:${second.port}`);
    assert.equal(second.secrets[0], nextSecret);
  } finally {
    agent.stopMacAgent();
    first.close();
    second.close();
  }
});

test('the proxy secret is sent only to the matching loopback proxy', () => {
  const secret = '22'.repeat(32);
  saveLive(41234, secret);
  assert.deepEqual(meshHeaders('http://127.0.0.1:41234', dir), { 'X-Taskdesk-Net': secret });
  assert.deepEqual(meshHeaders('http://127.0.0.1:41235', dir), {});
  assert.deepEqual(meshHeaders('https://mesh.example.com', dir), {});
});
