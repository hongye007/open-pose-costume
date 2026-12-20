import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import worker from '../worker/models.mjs';

const vite = await createServer({
  server: { middlewareMode: true, hmr: false, ws: false },
  optimizeDeps: { noDiscovery: true, include: [] },
  appType: 'custom',
});
after(() => vite.close());
const { mergeModels, modelBase, isModelOriginal } =
  await vite.ssrLoadModule('/src/model-library.ts');
const { isLocalReferenceAsset } = await vite.ssrLoadModule('/src/custom-assets.ts');
const code = 'f0123456789';
const key = 'full/' + code + '.png';
const thumbnail = 'thumb/' + code + '.webp';
const item = {
  id: 'portrait-' + code,
  kind: 'character',
  code,
  variants: [{ id: code, original: 'https://other.example/original' }],
};
test('model merge upgrades saved IDs, retains local characters and counts only new entries', () => {
  const custom = { id: 'custom', kind: 'character' };
  const base = { items: [custom, item], stats: { characters: 2, images: 7, references: 5 } };
  const extra = {
    ...item,
    id: 'portrait-x01234567890',
    code: 'x01234567890',
    variants: [{ id: 'x01234567890' }],
  };
  const output = mergeModels(base, { items: [item, extra] });
  assert.deepEqual(output.stats, { characters: 3, images: 8, references: 6 });
  assert.equal(output.items[0], custom);
  const variant = output.items[1].variants[0];
  assert.equal(variant.thumbnail, modelBase + thumbnail);
  assert.equal(variant.image, modelBase + key);
  assert.equal(variant.original, variant.image);
  assert.equal(isLocalReferenceAsset(variant.original, 'character'), true);
  assert.equal(isModelOriginal(variant.original, 'pose'), false);
  for (const bad of [
    variant.thumbnail,
    variant.original + '?other',
    modelBase + '../api/test',
    'https://other.example/' + key,
  ])
    assert.equal(isModelOriginal(bad), false);
  assert.throws(() => mergeModels(base, { items: [item, item] }));
  assert.throws(() => mergeModels(base, { items: [{ ...item, code: '../test' }] }));
  assert.equal(base.items.length, 2);
});

function serve(path, bucket, options) {
  return worker.fetch(new Request(modelBase + path, options), { MODELS: bucket }, {});
}

test('the public route cannot list objects, read ZIPs, change byte ranges or write files', async () => {
  const blocked = { get: () => assert.fail('unexpected read') };
  for (const path of [
    '',
    'source.json',
    'manifest.json',
    'ranges.json',
    'originals-01.zip',
    'full/unknown.png',
    key + '?range=1',
    key + '%2Ftest',
  ])
    assert.equal((await serve(path, blocked)).status, 404);
  assert.equal((await serve(key, blocked, { method: 'PUT' })).status, 405);
  assert.equal(
    (await serve(key, blocked, { headers: { Origin: 'https://other.example' } })).status,
    403,
  );
});

test('each request reads only the indexed image, with CORS for the backup site', async () => {
  const reads = [];
  const bucket = {
    get: async (path, opts) => {
      reads.push([path, opts]);
      if (path.endsWith('ranges.json'))
        return {
          etag: '4a5b4385ee7a7b9b3283ec9e86cffb02',
          json: async () => ({
            compression: 'store',
            files: { 'originals-01.zip': { bytes: 100 }, 'thumbnails.zip': { bytes: 100 } },
            objects: {
              [key]: { file: 'originals-01.zip', start: 20, end: 22 },
              [thumbnail]: { file: 'thumbnails.zip', start: 9, end: 10 },
            },
          }),
        };
      return { body: path.endsWith('thumbnails.zip') ? 'ab' : 'xyz', size: 100, range: opts.range };
    },
  };
  const origin = 'https://hongye007.github.io';
  const response = await serve(thumbnail, bucket, {
    headers: { Origin: origin, Range: 'bytes=0-99' },
  });
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), origin);
  assert.equal(response.headers.get('Content-Type'), 'image/webp');
  assert.equal(await response.text(), 'ab');
  assert.equal(reads.length, 2);
  assert.deepEqual(reads[1], [
    'ai-model-database/2026-12-20/thumbnails.zip',
    { range: { offset: 9, length: 2 } },
  ]);
  const original = await serve(key, bucket);
  assert.equal(await original.text(), 'xyz');
  assert.deepEqual(reads[2], [
    'ai-model-database/2026-12-20/originals-01.zip',
    { range: { offset: 20, length: 3 } },
  ]);
  assert.equal((await serve('full/f1111111111.png', bucket)).status, 404);
  assert.equal(
    (await serve(key, { get: async () => ({ size: 100, body: 'full archive' }) })).status,
    502,
  );
  assert.equal(
    (await serve('catalog.json', { get: async () => ({ etag: 'invalid' }) })).status,
    502,
  );
});
