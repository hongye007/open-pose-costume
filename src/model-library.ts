import type { Catalog, Kind, Reference } from './types';

export const modelBase = 'https://omilic.com/models/2026-12-20/';
const codePattern = /^[a-z0-9]{11,12}$/;

export function isModelOriginal(value: string, kind?: Kind) {
  return (
    (!kind || kind === 'character') &&
    value.startsWith(modelBase) &&
    /^full\/[a-z0-9]{11,12}\.png$/.test(value.slice(modelBase.length))
  );
}

export function mergeModels(base: Catalog, models: Catalog): Catalog {
  const ids = new Set<string>();
  const additions = models.items.map((item): Reference => {
    const { id, code, variants } = item;
    if (
      item.kind !== 'character' ||
      !codePattern.test(code) ||
      id !== 'portrait-' + code ||
      ids.has(id) ||
      variants.length !== 1 ||
      variants[0].id !== code
    )
      throw Error('Invalid model');
    ids.add(id);
    const original = modelBase + 'full/' + code + '.png';
    return {
      ...item,
      variants: [
        {
          ...variants[0],
          thumbnail: modelBase + 'thumb/' + code + '.webp',
          image: original,
          original,
        },
      ],
    };
  });
  const items = base.items.filter((item) => !ids.has(item.id));
  items.push(...additions);
  const added = items.length - base.items.length;
  const stats = { ...base.stats };
  for (const field of ['characters', 'references', 'images'] as const) stats[field] += added;
  return { items, stats };
}

export async function loadModels(signal: AbortSignal): Promise<Catalog | null> {
  if (!['omilic.com', 'www.omilic.com', 'hongye007.github.io'].includes(location.hostname))
    return null;
  try {
    const response = await fetch(modelBase + 'catalog.json', {
      credentials: 'omit',
      signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
    });
    if (!response.ok) return null;
    const models: Catalog = await response.json();
    return models.items?.length === 5096 ? models : null;
  } catch {
    return null;
  }
}
