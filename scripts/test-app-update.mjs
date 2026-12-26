import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installRelease, releaseStatus } from '../src/lib/appUpdate.ts';

test('旧发布没有清单时显示真实版本，不向低版本降级或绕过签名', () => {
  assert.match(releaseStatus('0.1.15','v0.1.8',false), /高于/);
  assert.equal(releaseStatus('0.1.15','v0.1.15',true), '已是最新版本');
  assert.match(releaseStatus('0.1.15','v0.2.0',false), /尚未提供/);
  assert.match(releaseStatus('0.1.15','v0.2.0',true), /重试/);
  assert.match(releaseStatus('0.1.15','invalid',false), /无法识别/);
});

test('one click downloads, saves and starts the installer in order', async () => {
  const calls = [], states = [];
  await installRelease({
    async download(send) {
      calls.push('download');
      send({ event:'Started', data:{ contentLength:200 } });
      send({ event:'Progress', data:{ chunkLength:50 } });
      send({ event:'Progress', data:{ chunkLength:150 } });
      send({ event:'Finished' });
    },
    async install(opts) { assert.equal(opts.restartAfterInstall,true); calls.push('install'); }
  }, async () => { calls.push('save'); }, p => states.push(p.percent));
  assert.deepEqual(calls,['download','save','install']);
  assert.deepEqual(states,[undefined,25,100,100,100]);
});

test('no content length still shows received bytes, a failed save stops installation', async () => {
  const states = [];
  let installed = false;
  await assert.rejects(installRelease({
    async download(send) { send({ event:'Progress', data:{ chunkLength:1048576 } }); },
    async install() { installed = true; }
  }, async () => { throw Error(); }, p => states.push(p.label)), /保存失败/);
  assert.equal(installed,false);
  assert.match(states[1],/1.00 MB/);
});

test('a rejected download never reaches the installer', async () => {
  const calls = [];
  await assert.rejects(installRelease({
    async download() { throw Error('invalid signature'); },
    async install() { calls.push('install'); }
  }, async () => { calls.push('save'); }, () => {}), /验证失败/);
  assert.deepEqual(calls,[]);
});
