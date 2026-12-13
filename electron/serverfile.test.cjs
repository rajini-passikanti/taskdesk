// A server.json that does not read is kept as server.json.broken-<time>, never saved over by the next join.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const server = require('./server.cjs');

function tempFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-serverfile-'));
  return { dir, file: path.join(dir, 'server.json') };
}

function brokenNames(dir) {
  return fs.readdirSync(dir).filter((f) => f.startsWith('server.json.broken-'));
}

function hosts(file) {
  return server.savedServers(file).list.map((s) => s.host);
}

test('a readable server.json keeps every saved server across the next join', () => {
  const { dir, file } = tempFile();
  try {
    server.write(file, 'https://a.example.com');
    server.write(file, 'https://b.example.com');
    server.write(file, 'https://c.example.com');
    assert.deepEqual(hosts(file), ['a.example.com', 'b.example.com', 'c.example.com']);
    assert.deepEqual(brokenNames(dir), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a missing server.json is a first start and is not kept aside', () => {
  const { dir, file } = tempFile();
  try {
    assert.deepEqual(server.savedServers(file).list, []);
    assert.equal(server.migrate(file), false);
    assert.equal(fs.existsSync(file), false);
    server.write(file, 'https://a.example.com');
    assert.deepEqual(hosts(file), ['a.example.com']);
    assert.deepEqual(brokenNames(dir), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a cut-off server.json is kept, and the next join does not replace those bytes', () => {
  const { dir, file } = tempFile();
  try {
    server.write(file, 'https://a.example.com');
    server.write(file, 'https://b.example.com');
    const damaged = fs.readFileSync(file, 'utf8').slice(0, 30);
    fs.writeFileSync(file, damaged);
    server.write(file, 'https://c.example.com');
    const kept = brokenNames(dir);
    assert.equal(kept.length, 1);
    assert.equal(fs.readFileSync(path.join(dir, kept[0]), 'utf8'), damaged);
    assert.deepEqual(hosts(file), ['c.example.com']);
    assert.equal(path.dirname(path.join(dir, kept[0])), dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('JSON that is not an object is kept aside', () => {
  for (const body of ['null', '[]', '42', '"https://a.example.com"', 'true']) {
    const { dir, file } = tempFile();
    try {
      fs.writeFileSync(file, body);
      server.write(file, 'https://c.example.com');
      const kept = brokenNames(dir);
      assert.equal(kept.length, 1, body);
      assert.equal(fs.readFileSync(path.join(dir, kept[0]), 'utf8'), body);
      assert.deepEqual(hosts(file), ['c.example.com']);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('mesh writes, rename, switch, remove and migration keep a damaged file', () => {
  const cases = [
    (file) => server.writeMesh(file, { control: 'https://mesh.example.com', target: 'taskdesk.mesh.internal:80', port: 31234 }),
    (file) => server.nameCurrent(file, 'Office'),
    (file) => server.switchSaved(file, 'https://a.example.com'),
    (file) => server.removeSaved(file, 'https://a.example.com'),
    (file) => server.migrate(file, { local: true }),
    (file) => server.savedServers(file),
  ];
  for (const act of cases) {
    const { dir, file } = tempFile();
    try {
      server.write(file, 'https://a.example.com');
      server.write(file, 'https://b.example.com');
      const damaged = '{';
      fs.writeFileSync(file, damaged);
      act(file);
      const kept = brokenNames(dir);
      assert.equal(kept.length, 1);
      assert.equal(fs.readFileSync(path.join(dir, kept[0]), 'utf8'), damaged);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('the kept copy stays in the same folder and keeps its mode', { skip: process.platform === 'win32' }, () => {
  const { dir, file } = tempFile();
  try {
    fs.writeFileSync(file, '{', { mode: 0o600 });
    fs.chmodSync(file, 0o600);
    server.write(file, 'https://c.example.com');
    const kept = brokenNames(dir);
    assert.equal(kept.length, 1);
    assert.equal(fs.statSync(path.join(dir, kept[0])).mode & 0o777, 0o600);
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.ok(kept[0].startsWith('server.json.broken-'));
    assert.equal(kept[0].includes('/') || kept[0].includes('..'), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the log line names the failure kind and does not quote the file', () => {
  const { dir, file } = tempFile();
  const lines = [];
  const original = console.error;
  console.error = (line) => lines.push(String(line));
  try {
    fs.writeFileSync(file, '{"url":"https://secret-host.example.com"');
    server.write(file, 'https://c.example.com');
    assert.equal(lines.length, 1);
    assert.match(lines[0], /server\.json does not read \(SyntaxError\); kept as server\.json\.broken-/);
    assert.equal(lines[0].includes('secret-host'), false);
    assert.equal(lines[0].includes(dir), false);
  } finally {
    console.error = original;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a second damaged file does not replace an earlier kept copy', () => {
  const { dir, file } = tempFile();
  try {
    fs.writeFileSync(file, '{one');
    server.write(file, 'https://a.example.com');
    const first = brokenNames(dir);
    assert.equal(first.length, 1);
    const firstBytes = fs.readFileSync(path.join(dir, first[0]), 'utf8');
    fs.writeFileSync(file, '{two');
    server.write(file, 'https://b.example.com');
    const kept = brokenNames(dir);
    assert.equal(kept.length, 2);
    assert.equal(kept.map((name) => fs.readFileSync(path.join(dir, name), 'utf8')).sort().join('|'), ['{one', '{two'].sort().join('|'));
    assert.equal(firstBytes, '{one');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a dangling server.json symlink is kept aside', { skip: process.platform === 'win32' }, () => {
  const { dir, file } = tempFile();
  try {
    fs.symlinkSync(path.join(dir, 'missing-target'), file);
    server.write(file, 'https://c.example.com');
    const kept = brokenNames(dir);
    assert.equal(kept.length, 1);
    assert.equal(fs.lstatSync(path.join(dir, kept[0])).isSymbolicLink(), true);
    assert.equal(fs.lstatSync(file).isSymbolicLink(), false);
    assert.deepEqual(hosts(file), ['c.example.com']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('an unreadable server.json is kept aside', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, () => {
  const { dir, file } = tempFile();
  try {
    server.write(file, 'https://a.example.com');
    fs.chmodSync(file, 0o000);
    server.write(file, 'https://c.example.com');
    const kept = brokenNames(dir);
    assert.equal(kept.length, 1);
    assert.equal(fs.statSync(path.join(dir, kept[0])).mode & 0o777, 0o000);
    assert.deepEqual(hosts(file), ['c.example.com']);
  } finally {
    try { fs.chmodSync(path.join(dir, brokenNames(dir)[0] || 'server.json'), 0o600); } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a damaged file that cannot be moved stays in place and the write fails', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, () => {
  const { dir, file } = tempFile();
  try {
    fs.writeFileSync(file, '{');
    fs.chmodSync(dir, 0o500);
    assert.throws(() => server.write(file, 'https://c.example.com'));
    assert.equal(fs.readFileSync(file, 'utf8'), '{');
    assert.deepEqual(brokenNames(dir), []);
  } finally {
    fs.chmodSync(dir, 0o700);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
