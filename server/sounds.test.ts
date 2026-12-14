import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { addSound, audioType, listSounds, removeSound, soundFile, soundName } from './sounds.ts';

const mp3 = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(200)]);

test('audioType reads the first bytes, not the name', () => {
  assert.equal(audioType(mp3), 'audio/mpeg');
  assert.equal(audioType(Buffer.concat([Buffer.from('RIFF\0\0\0\0WAVE'), Buffer.alloc(8)])), 'audio/wav');
  assert.equal(audioType(Buffer.from('<html><script>alert(1)</script>')), null);
});

test('soundName: file name without extension, dashes as spaces, no markup', () => {
  assert.equal(soundName('fahhhh.mp3'), 'fahhhh');
  assert.equal(soundName('../nyc-subway_door.wav'), 'nyc subway door');
  assert.equal(soundName('<b>.mp3'), 'b');
  assert.equal(soundName('.mp3'), 'My sound');
});

test('add, list, read and remove a shared sound; only its owner or an admin removes it', () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'td-sounds-'));
  const s = addSound(mp3, 'fahhhh.mp3', 'alice', data);
  assert.deepEqual(listSounds(data).map((x) => [x.name, x.by, x.type]), [['fahhhh', 'alice', 'audio/mpeg']]);
  assert.equal(soundFile(s.id, data)?.type, 'audio/mpeg');
  assert.equal(soundFile('../index', data), null);
  assert.throws(() => addSound(Buffer.from('not audio at all'), 'x.mp3', 'alice', data), /not a sound/);
  assert.throws(() => addSound(Buffer.concat([mp3, Buffer.alloc(1_000_001)]), 'big.mp3', 'alice', data), /at most/);
  assert.throws(() => removeSound(s.id, { person: 'bob', admin: false }, data), /Only the person/);
  removeSound(s.id, { person: 'carol', admin: true }, data);
  assert.deepEqual(listSounds(data), []);
  assert.equal(fs.existsSync(path.join(data, 'sounds', `${s.id}.bin`)), false);
  fs.rmSync(data, { recursive: true });
});

test('a list of sounds that does not read is set aside, and the next add starts a new one', () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'td-sounds-'));
  addSound(mp3, 'door.mp3', 'alice', data);
  const index = path.join(data, 'sounds', 'index.json');
  fs.writeFileSync(index, '[{"id":"s-');
  assert.deepEqual(listSounds(data), []);
  assert.equal(fs.readdirSync(path.join(data, 'sounds')).filter((f) => f.startsWith('index.json.broken-')).length, 1);
  addSound(mp3, 'bell.mp3', 'bob', data);
  assert.equal(listSounds(data).length, 1);
  fs.rmSync(data, { recursive: true });
});

test('no list of sounds yet: empty, and the first add makes it', () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'td-sounds-'));
  assert.deepEqual(listSounds(data), []);
  addSound(mp3, 'door.mp3', 'alice', data);
  assert.equal(listSounds(data).length, 1);
  fs.rmSync(data, { recursive: true });
});
