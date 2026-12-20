import { isModelOriginal } from './model-library';
import type { Catalog, Kind } from './types';

export function siteBase(): URL | undefined {
  return typeof location === 'undefined'
    ? undefined
    : new URL(import.meta.env.BASE_URL, location.origin);
}

/** Only shipped custom image files on this installation may join gallery references. */
export function isCustomAsset(value: string, kind?: Kind, base = siteBase()): boolean {
  if (!base) return false;
  try {
    const url = new URL(value);
    if (
      url.origin !== base.origin ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      !['http:', 'https:'].includes(url.protocol)
    )
      return false;
    const path = url.pathname.slice(base.pathname.length);
    return (
      url.pathname.startsWith(base.pathname) &&
      new RegExp(
        `^custom/${kind || '(pose|costume|character)'}/(originals|images|thumbnails)/[a-zA-Z0-9_-]+\\.(png|jpg|webp)$`,
      ).test(path)
    );
  } catch {
    return false;
  }
}

export function resolveCustomAssets(catalog: Catalog, base = siteBase()): Catalog {
  if (!base) return catalog;
  return {
    ...catalog,
    items: catalog.items.map((item) =>
      item.collection !== 'custom'
        ? item
        : {
            ...item,
            variants: item.variants.map((variant) => {
              const asset = (value: string) => {
                const url = new URL(value, base).href;
                if (!isCustomAsset(url, item.kind, base)) throw Error('Invalid custom asset');
                return url;
              };
              return {
                ...variant,
                thumbnail: asset(variant.thumbnail),
                image: asset(variant.image),
                original: asset(variant.original),
                ...(variant.depth
                  ? {
                      depth: {
                        thumbnail: asset(variant.depth.thumbnail),
                        image: asset(variant.depth.image),
                        original: asset(variant.depth.original),
                      },
                    }
                  : {}),
              };
            }),
          },
    ),
  };
}

export function isLocalReferenceAsset(value: string, kind?: Kind, base = siteBase()): boolean {
  if (isCustomAsset(value, kind, base) || isModelOriginal(value, kind)) return true;
  if (
    !import.meta.env.DEV ||
    !base ||
    base.hostname !== '127.0.0.1' ||
    (kind && kind !== 'character')
  )
    return false;
  return (
    value.startsWith(base.href) &&
    /^__opc-model\/full\/[a-z0-9_-]+\.png$/i.test(value.slice(base.href.length))
  );
}
