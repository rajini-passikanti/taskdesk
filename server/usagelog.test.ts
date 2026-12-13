// The usage ledger: one row per API response (the biggest output of a message id wins), the list-price cost, the
// summary per person, kind and category, and the classifier's answer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-usagelog-'));
process.env.TASKDESK_DATA = dir;
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));

const u = await import('./usagelog.ts');

const msg = (id: string, o: number, extra: Record<string, unknown> = {}) => ({
  type: 'assistant',
  parent_tool_use_id: null,
  message: { id, model: 'claude-opus-5-5', usage: { input_tokens: 10, output_tokens: o, cache_read_input_tokens: 1_000_000, cache_creation_input_tokens: 100_000, cache_creation: { ephemeral_1h_input_tokens: 0 } } },
  ...extra,
});

test('one row per message id, the largest output wins; subagents get their own kind', () => {
  u.observeUsage({ task: 'aaaaaaaa', person: 'bob', kind: 'task' }, msg('m1', 5));
  u.observeUsage({ task: 'aaaaaaaa', person: 'bob', kind: 'task' }, msg('m1', 50));
  u.observeUsage({ task: 'aaaaaaaa', person: 'bob', kind: 'task' }, msg('m1', 20));
  u.observeUsage({ task: 'aaaaaaaa', person: 'bob', kind: 'workflow' }, msg('m2', 1, { parent_tool_use_id: 'tool1' }));
  u.observeUsage({ task: 'aaaaaaaa', kind: 'task' }, { type: 'result' });
  u.observeUsage({ task: 'aaaaaaaa', kind: 'task' }, { type: 'assistant', message: { id: 'x', model: '<synthetic>', usage: {} } });
  const rows = u.loadRows(Date.now() - 60_000);
  assert.equal(rows.length, 2);
  assert.equal(rows.find((r) => r.k === 'task')?.o, 50);
  assert.equal(rows.find((r) => r.k === 'subagent')?.p, 'bob');
});

test('a reattached Codex workflow only adds missing responses, on the day each ran', () => {
  const midnight = Date.parse('2026-01-15T00:00:00Z');
  const ctx = { task: 'job-1', person: 'sam', kind: 'workflow' } as const;
  const first = { at: midnight - 1000, id: 'a', model: 'gpt-test', input: 60, cached: 30, written: 10, output: 8 };
  const next = { ...first, at: midnight + 1000, id: 'b' };
  u.recordCodexUsage(ctx, 'thread', 'turn', [first], { metered: true });
  u.flushUsage();
  u.recordCodexUsage(ctx, 'thread', 'turn', [first, next], { metered: true, replay: true });
  const rows = u.loadRows(first.at, next.at);
  assert.deepEqual(rows.map(r => [r.t, r.k, u.paidPerUse(r)]), [[first.at, 'workflow', true], [next.at, 'workflow', true]]);
  assert.equal(u.paidPerUse({ m: first.model, v: 'codex' }), false);
});

test('Antigravity prompt totals keep the owner and stay out of per-call usage', () => {
  const from = Date.now() - 60_000;
  u.observeAntigravityTurn('bob', 120);
  u.observeAntigravityTurn('bob', 120);
  u.observeAntigravityTurn('alice', 23);
  for (const invalid of [undefined, '120', -1, 0, 1.5, Infinity]) u.observeAntigravityTurn('bob', invalid);

  const readTurns = () => u.loadLedgerRows(from)
    .filter((r) => 'antigravityTokens' in r)
    .map((r) => [r.p, r.antigravityTokens]);
  assert.deepEqual(readTurns(), [['bob', 120], ['bob', 120], ['alice', 23]]);
  assert.deepEqual(readTurns(), [['bob', 120], ['bob', 120], ['alice', 23]], 'reading again does not add another turn');
  assert.equal(u.loadRows(from).length, 2, 'only the two model calls recorded above');
});

test('reading Usage mid-response still counts the message once', () => {
  const ctx = { task: 'streaming', kind: 'task' } as const;
  const from = Date.now() - 60_000;
  const outputs = () => u.loadRows(from).filter(r => r.task === ctx.task).map(r => r.o);
  u.observeUsage(ctx, msg('split', 5));
  assert.deepEqual(outputs(), [5]);
  u.observeUsage(ctx, msg('split', 50));
  assert.deepEqual(outputs(), [50]);
  u.flushUsage();
  assert.deepEqual(outputs(), [50]);
});

test('list-price cost: Opus 5.5 cache read + write + output; a model no list names costs nothing', () => {
  const r = { m: 'claude-opus-5-5', i: 0, o: 1e6, cr: 1e6, cw: 1e6, c1: 0 };
  assert.equal(Math.round(u.costOf(r) * 100) / 100, 20 + 0.2 + 5);
  assert.equal(u.costOf({ ...r, c1: 1e6 }), 20 + 0.2 + 8);
  assert.equal(u.costOf({ ...r, m: 'moonshotai/kimi-k3.1-pro' }), 0);
  assert.equal(u.family('claude-sonnet-5-5'), 'Sonnet');
});

test('summary: shares per person, kind and category, top items with a reason, big-context share', () => {
  const t = Date.parse('2026-12-01T10:00:00Z');
  const big = { m: 'claude-opus-5-5', i: 0, o: 1000, cr: 500_000, cw: 0 };
  const rows: import('./usagelog.ts').UsageRow[] = [
    { t, p: 'bob', task: 'aaaaaaaa', k: 'task', ...big },
    { t, p: 'bob', task: 'aaaaaaaa', k: 'subagent', m: 'claude-sonnet-5-5', i: 0, o: 100, cr: 20_000, cw: 0 },
    { t, p: 'alice', task: 'bbbbbbbb', k: 'workflow', m: 'claude-sonnet-5-5', i: 0, o: 100, cr: 30_000, cw: 0 },
    { t, p: 'alice', s: 'sess1', k: 'outside', ...big },
  ];
  const s = u.summarize(rows, { from: t - 86_400_000, to: t + 1000, now: t + 1000, category: (id) => (id === 'aaaaaaaa' ? 'coding' : undefined), title: (id) => ({ aaaaaaaa: 'Build it' })[id] });
  assert.equal(s.total.calls, 4);
  assert.deepEqual(s.people.map((p) => p.id).sort(), ['alice', 'bob']);
  assert.ok(Math.abs(s.people.reduce((a, p) => a + p.share, 0) - 1) < 1e-9);
  assert.equal(s.kinds.find((k) => k.id === 'outside')?.label, 'Outside Taskdesk');
  assert.ok(s.categories.find((c) => c.id === 'coding')!.share > 0.4);
  assert.ok(s.categories.some((c) => c.id === 'unsorted'));
  assert.equal(s.top[0].title, 'Build it');
  assert.match(s.top[0].why, /big context|Opus/);
  assert.equal(s.stats.over400kCalls, 0.5);
  assert.ok(s.stats.opusShare > 0.9);
  assert.equal(s.change, null);
});

test('what the cost paid for (parts) and the night share (00:00–07:00 local)', () => {
  // Local times, so the night window means the same wherever the test runs.
  const at = (h: number) => new Date(2026, 11, 1, h, 0, 0).getTime();
  const rows: import('./usagelog.ts').UsageRow[] = [
    { t: at(11), p: 'bob', task: 'aaaaaaaa', k: 'task', m: 'claude-opus-5-5', i: 1e6, o: 0, cr: 0, cw: 0 },
    { t: at(3), p: 'bob', task: 'aaaaaaaa', k: 'workflow', m: 'claude-opus-5-5', i: 0, o: 1e6, cr: 1e6, cw: 0 },
  ];
  const s = u.summarize(rows, { from: at(0) - 86_400_000, to: at(23) + 1000, now: at(23) + 1000 });
  assert.equal(s.stats.parts.input, 4); // 1M input at $4/M (Opus 5.5)
  assert.equal(s.stats.parts.output, 20); // 1M output at $20/M
  assert.equal(s.stats.parts.cacheRead, 0.2); // 1M cache read at $0.2/M
  assert.equal(s.stats.parts.cacheWrite, 0);
  const parts = s.stats.parts;
  assert.ok(Math.abs(parts.input + parts.output + parts.cacheRead + parts.cacheWrite - s.total.cost) < 1e-9, 'the parts add up to the total');
  assert.ok(Math.abs(s.stats.night - 20.2 / 24.2) < 1e-9, 'the 03:00 call is the night share');
  assert.deepEqual(u.costPartsOf({ m: 'moonshotai/kimi-k3.1-pro', i: 1e6, o: 1e6, cr: 1e6, cw: 1e6 }), { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
});

test('actually paid: calls paid per use at their list price; Claude accounts and local models cost nothing', async () => {
  const { setPriceList, parseOpenRouter } = await import('./prices.ts');
  setPriceList(parseOpenRouter({ data: [{ id: 'deepseek/deepseek-v4-pro', pricing: { prompt: '0.000001', completion: '0.000002' } }] }, 5));
  try {
    const t = Date.parse('2026-12-01T10:00:00Z');
    const rows: import('./usagelog.ts').UsageRow[] = [
      { t, p: 'bob', task: 'aaaaaaaa', k: 'task', m: 'claude-opus-5-5', i: 0, o: 1e6, cr: 0, cw: 0 },
      { t, p: 'bob', task: 'aaaaaaaa', k: 'task', m: 'deepseek/deepseek-v4-pro', i: 1e6, o: 1e6, cr: 0, cw: 0 },
      { t, p: 'bob', task: 'aaaaaaaa', k: 'task', m: 'deepseek/deepseek-v4-pro', v: 'ollama', i: 1e6, o: 0, cr: 0, cw: 0 },
      { t, p: 'bob', task: 'aaaaaaaa', k: 'task', m: 'claude-opus-5-5', v: 'anthropic', i: 1e6, o: 0, cr: 0, cw: 0 },
    ];
    assert.equal(u.paidPerUse(rows[0]), false);
    assert.equal(u.paidPerUse(rows[1]), true, 'an OpenRouter id from before the provider was recorded');
    assert.equal(u.paidPerUse(rows[2]), false, 'a local model');
    assert.equal(u.paidPerUse(rows[3]), true, 'an Anthropic API key');
    const s = u.summarize(rows, { from: t - 86_400_000, to: t + 1000, now: t + 1000 });
    assert.equal(s.total.cost, 20 + 3 + 1 + 4);
    assert.equal(s.total.paid, 3 + 4);
    assert.deepEqual(s.paid.map((p) => [p.id, p.cost]), [['claude-opus-5-5', 4], ['deepseek/deepseek-v4-pro', 3]]);
    assert.equal(s.daily[0].paid, 7);
    assert.equal(s.prices.fetched, 5);
  } finally {
    setPriceList(null);
  }
});

test('the classifier answer: only known ids and categories count', () => {
  const got = u.parseCategories('Sure: {"aaaaaaaa": "coding", "bbbbbbbb": "Watch", "cccccccc": "dancing", "zzz": "ops"}', ['aaaaaaaa', 'bbbbbbbb', 'cccccccc']);
  assert.deepEqual(got, { aaaaaaaa: 'coding', bbbbbbbb: 'watch' });
  assert.deepEqual(u.parseCategories('no json', ['a']), {});
});

test('classifier: answered tasks are saved; a task the model leaves out stays unsorted until its third miss', async () => {
  const store = await import('./store.ts');
  const t = store.createTask({ prompt: 'Fix the login button', cwd: dir, model: 'opus', title: 'Fix login' });
  const t2 = store.createTask({ prompt: 'Watch my inbox', cwd: dir, model: 'opus', title: 'Inbox watch' });
  let calls = 0;
  const fake = (async () => {
    calls++;
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ [t.id]: 'coding' }) } }] }));
  }) as typeof fetch;
  await u.classifyMissing([t.id, t2.id], 'key', fake);
  assert.equal(u.categoryOf(t.id), 'coding');
  assert.equal(u.categoryOf(t2.id), undefined);
  assert.equal(calls, 2);
  await u.classifyMissing([t2.id], 'key', fake);
  await u.classifyMissing([t2.id], 'key', fake);
  assert.equal(u.categoryOf(t2.id), 'other');
  // A seed written by another process (the import script) is read again.
  fs.writeFileSync(path.join(u.usageDir(), 'categories.json'), JSON.stringify({ ...u.categories(), 'x1': { c: 'ops', at: 1 } }));
  fs.utimesSync(path.join(u.usageDir(), 'categories.json'), new Date(), new Date(Date.now() + 5000));
  assert.equal(u.categoryOf('x1'), 'ops');
});

const diskOutputs = (task: string) => {
  const usage = u.usageDir();
  if (!fs.existsSync(usage)) return [];
  const rows: { task?: string; o?: number; t: number }[] = [];
  for (const name of fs.readdirSync(usage)) {
    if (!name.endsWith('.jsonl')) continue;
    for (const line of fs.readFileSync(path.join(usage, name), 'utf8').split('\n')) {
      if (!line) continue;
      try {
        const row = JSON.parse(line) as { task?: string; o?: number; t: number };
        if (row.task === task) rows.push(row);
      } catch {
        /* a torn line stays unreadable on purpose */
      }
    }
  }
  return rows.map((r) => r.o);
};

test('a row written while the disk refused the append is kept and written by the next flush', (t) => {
  const ctx = { task: 'full-disk', kind: 'task' } as const;
  u.flushUsage();
  const from = Date.now() - 1000;
  u.observeUsage(ctx, msg('full-1', 4));
  const append = fs.appendFileSync;
  let failed = false;
  const warnings: string[] = [];
  t.mock.method(console, 'warn', (line: string) => {
    warnings.push(String(line));
  });
  t.mock.method(fs, 'appendFileSync', (file: fs.PathOrFileDescriptor, data: string) => {
    if (!failed && String(file).endsWith('.jsonl')) {
      failed = true;
      throw Object.assign(new Error(`ENOSPC: no space left on device, open '${dir}/usage/secret.jsonl'`), { code: 'ENOSPC' });
    }
    return append(file, data);
  });
  u.flushUsage();
  assert.equal(failed, true);
  assert.deepEqual(diskOutputs(ctx.task), []);
  assert.equal(warnings.some((line) => line.includes(dir) || line.includes('secret')), false, 'the warning does not name the data path');
  assert.equal(warnings.some((line) => line.includes('ENOSPC')), true);
  t.mock.restoreAll();
  u.flushUsage();
  assert.deepEqual(diskOutputs(ctx.task), [4]);
  assert.deepEqual(u.loadRows(from).filter((r) => r.task === ctx.task).map((r) => r.o), [4]);
});

test('a complete first row stays once when the next append fails', (t) => {
  const ctx = { task: 'batch-prefix', kind: 'task' } as const;
  u.flushUsage();
  u.observeUsage(ctx, msg('prefix-1', 7));
  u.observeUsage(ctx, msg('prefix-2', 11));
  const append = fs.appendFileSync;
  let writes = 0;
  t.mock.method(console, 'warn', () => {});
  t.mock.method(fs, 'appendFileSync', (file: fs.PathOrFileDescriptor, data: string) => {
    if (!String(file).endsWith('.jsonl') || String(data) === '\n') return append(file, data);
    writes++;
    if (String(data).includes('"o":11') && writes < 3 && !String(data).includes('"o":7')) {
      throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' });
    }
    if (String(data).includes('"o":11') && String(data).includes('"o":7')) {
      const end = String(data).indexOf('\n') + 1;
      append(file, String(data).slice(0, end));
      throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' });
    }
    return append(file, data);
  });
  u.flushUsage();
  t.mock.restoreAll();
  u.flushUsage();
  assert.deepEqual(diskOutputs(ctx.task), [7, 11]);
});

test('a torn append does not glue the retried row onto the half line', (t) => {
  const ctx = { task: 'torn-line', kind: 'task' } as const;
  u.flushUsage();
  u.observeUsage(ctx, msg('torn-1', 7));
  u.observeUsage(ctx, msg('torn-2', 11));
  u.observeUsage(ctx, msg('torn-3', 19));
  const append = fs.appendFileSync;
  let writes = 0;
  t.mock.method(console, 'warn', () => {});
  t.mock.method(fs, 'appendFileSync', (file: fs.PathOrFileDescriptor, data: string) => {
    if (!String(file).endsWith('.jsonl') || String(data) === '\n') return append(file, data);
    writes++;
    if (writes === 1 && (String(data).includes('"o":11') || String(data).split('\n').filter(Boolean).length > 1)) {
      append(file, String(data).slice(0, 17));
      throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' });
    }
    if (writes === 2 && String(data).includes('"o":11')) {
      append(file, String(data).slice(0, 17));
      throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' });
    }
    return append(file, data);
  });
  u.flushUsage();
  t.mock.restoreAll();
  u.flushUsage();
  assert.deepEqual(diskOutputs(ctx.task).slice().sort((a, b) => (a ?? 0) - (b ?? 0)), [7, 11, 19]);
});

test('a row whose JSON reached disk without its newline is not written twice', (t) => {
  const ctx = { task: 'missing-newline', kind: 'task' } as const;
  u.flushUsage();
  u.observeUsage(ctx, msg('nl-1', 5));
  const append = fs.appendFileSync;
  let failed = false;
  t.mock.method(console, 'warn', () => {});
  t.mock.method(fs, 'appendFileSync', (file: fs.PathOrFileDescriptor, data: string) => {
    if (!failed && String(file).endsWith('.jsonl') && String(data).endsWith('\n') && String(data) !== '\n') {
      failed = true;
      append(file, String(data).slice(0, -1));
      throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' });
    }
    return append(file, data);
  });
  u.flushUsage();
  assert.equal(failed, true);
  t.mock.restoreAll();
  u.observeUsage(ctx, msg('nl-2', 6));
  u.flushUsage();
  assert.deepEqual(diskOutputs(ctx.task), [5, 6]);
});

test('a row whose full line reached disk before the error is not written twice', (t) => {
  const ctx = { task: 'landed-full', kind: 'task' } as const;
  u.flushUsage();
  u.observeUsage(ctx, msg('land-1', 8));
  const append = fs.appendFileSync;
  let failed = false;
  t.mock.method(console, 'warn', () => {});
  t.mock.method(fs, 'appendFileSync', (file: fs.PathOrFileDescriptor, data: string) => {
    if (!failed && String(file).endsWith('.jsonl') && String(data) !== '\n') {
      failed = true;
      append(file, data);
      throw Object.assign(new Error('EIO'), { code: 'EIO' });
    }
    return append(file, data);
  });
  u.flushUsage();
  t.mock.restoreAll();
  u.flushUsage();
  assert.deepEqual(diskOutputs(ctx.task), [8]);
});

test('a failed second day keeps the first day and retries only the missing rows', (t) => {
  const midnight = Date.parse('2026-03-02T00:00:00Z');
  const ctx = { task: 'two-days', person: 'sam', kind: 'workflow' } as const;
  const first = { at: midnight - 1000, id: 'd1', model: 'gpt-test', input: 10, cached: 0, written: 0, output: 3 };
  const second = { ...first, at: midnight + 1000, id: 'd2', output: 9 };
  u.flushUsage();
  u.recordCodexUsage(ctx, 'thread-days', 'turn-days', [first, second], {});
  const append = fs.appendFileSync;
  t.mock.method(console, 'warn', () => {});
  t.mock.method(fs, 'appendFileSync', (file: fs.PathOrFileDescriptor, data: string) => {
    if (String(file).endsWith('2026-03-02.jsonl')) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' });
    return append(file, data);
  });
  u.flushUsage();
  assert.deepEqual(diskOutputs(ctx.task), [3]);
  t.mock.restoreAll();
  u.flushUsage();
  assert.deepEqual(diskOutputs(ctx.task), [3, 9]);
});

test('held rows stop growing past the cap and the warning names only the count', (t) => {
  const ctx = { task: 'held-cap', kind: 'task' } as const;
  u.flushUsage();
  const warnings: string[] = [];
  t.mock.method(console, 'warn', (line: string) => {
    warnings.push(String(line));
  });
  t.mock.method(fs, 'appendFileSync', (file: fs.PathOrFileDescriptor, data: string) => {
    if (String(file).endsWith('.jsonl')) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' });
    return fs.appendFileSync(file, data);
  });
  for (let i = 0; i < 10_001; i++) u.observeUsage(ctx, msg(`cap-${i}`, 1));
  u.flushUsage();
  assert.equal(warnings.some((line) => line.includes('dropped 1 unsaved rows')), true);
  t.mock.restoreAll();
  u.flushUsage();
  assert.equal(diskOutputs(ctx.task).length, 10_000);
});

test('summary category: a deleted task counts as "other", an existing task without a category stays "unsorted"', async () => {
  const store = await import('./store.ts');
  const t = store.createTask({ prompt: 'Ping', cwd: dir, model: 'opus', title: 'Ping' });
  const now = Date.now();
  const row = (task: string): import('./usagelog.ts').UsageRow => ({ t: now, p: 'tim', task, k: 'task', m: 'claude-opus-5-5', i: 0, o: 1000, cr: 500_000, cw: 0 });
  const s = u.summarize([row(t.id), row('gone1234')], { from: now - 1000, to: now + 1000, now: now + 1000, category: u.categoryFor });
  assert.equal(s.categories.find((c) => c.id === 'other')?.calls, 1, 'the deleted task counts as other');
  assert.equal(s.categories.find((c) => c.id === 'unsorted')?.calls, 1, 'the existing, not-yet-classified task stays unsorted');
  assert.equal(s.top.find((x) => x.id === t.id)?.category, 'unsorted');
  assert.equal(u.categoryFor(t.id), undefined);
  assert.equal(u.categoryFor('gone1234'), 'other');
  assert.equal(u.categoryFor('k:orchestrator'), 'other');
});
