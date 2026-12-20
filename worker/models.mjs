// The public surface is a normalized catalog and individual images only.
const version = '2026-12-20';
const prefix = 'ai-model-database/' + version + '/';
const route = '/models/' + version + '/';
const origins = new Set([
  'https://omilic.com',
  'https://www.omilic.com',
  'https://hongye007.github.io',
]);
const imagePath = /^(?:full\/[a-z0-9]{11,12}\.png|thumb\/[a-z0-9]{11,12}\.webp)$/;
const etags = {
  'ranges.json': '4a5b4385ee7a7b9b3283ec9e86cffb02',
  'catalog.json': 'af366f2b1fc6c9edeba04f5c9d0f4fd1',
};
let index;

function fail(status) {
  return new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });
}

async function readImage(bucket, key) {
  if (!index) {
    const object = await bucket.get(prefix + 'ranges.json');
    if (!object || object.etag !== etags['ranges.json']) throw Error('Unexpected index');
    const data = await object.json();
    if (data.compression !== 'store' || !data.objects || !data.files) throw Error('Invalid index');
    index = data;
  }
  const range = index.objects[key];
  if (!range) return null;
  const { file, start, end } = range;
  const length = end - start + 1;
  const thumb = key.startsWith('thumb/');
  if (
    !(thumb ? file === 'thumbnails.zip' : /^originals-\d{2}\.zip$/.test(file)) ||
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 0 ||
    length < 1 ||
    length > 16 * 1024 * 1024 ||
    !(end < index.files[file]?.bytes)
  )
    throw Error('Invalid range');
  const object = await bucket.get(prefix + file, { range: { offset: start, length } });
  if (
    !object ||
    object.size !== index.files[file].bytes ||
    object.range?.offset !== start ||
    object.range?.length !== length
  )
    throw Error('Wrong object range');
  return new Response(object.body, {
    headers: {
      'Content-Type': thumb ? 'image/webp' : 'image/png',
      'Content-Length': String(length),
    },
  });
}

async function readCatalog(bucket) {
  const object = await bucket.get(prefix + 'catalog.json');
  if (!object || object.etag !== etags['catalog.json']) throw Error('Unexpected catalog');
  return new Response(object.body, {
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

export default {
  async fetch(request, env, ctx) {
    const { pathname, search, origin } = new URL(request.url);
    if (!pathname.startsWith(route) || search) return fail(404);
    const key = pathname.slice(route.length);
    if (key !== 'catalog.json' && !imagePath.test(key)) return fail(404);
    if (!['GET', 'HEAD'].includes(request.method)) return fail(405);
    const caller = request.headers.get('Origin');
    if (caller && !origins.has(caller)) return fail(403);

    // Ignore caller-supplied ranges and cache a complete image under its canonical URL.
    const cacheKey = new Request(origin + pathname);
    const cache = globalThis.caches?.default;
    try {
      let response = await cache?.match(cacheKey);
      if (!response) {
        response =
          key === 'catalog.json' ? await readCatalog(env.MODELS) : await readImage(env.MODELS, key);
        if (!response) return fail(404);
        response.headers.set('Cache-Control', 'public, max-age=604800, immutable');
        response.headers.set('X-Content-Type-Options', 'nosniff');
        if (cache && request.method === 'GET')
          ctx.waitUntil(cache.put(cacheKey, response.clone()).catch(() => {}));
      }
      const headers = new Headers(response.headers);
      headers.set('Vary', 'Origin');
      if (caller) headers.set('Access-Control-Allow-Origin', caller);
      if (request.method === 'HEAD') await response.body?.cancel();
      return new Response(request.method === 'HEAD' ? null : response.body, { headers });
    } catch {
      return fail(502);
    }
  },
};
