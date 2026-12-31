import type { Bucket } from '@google-cloud/storage';

/** Where image bytes live. Objects are never overwritten: each upload has its own key. */
export interface BlobStore {
  put(key: string, bytes: Buffer, contentType: string): Promise<void>;
  /** Null when there is no such object. */
  get(key: string): Promise<Buffer | null>;
  remove(key: string): Promise<void>;
}

export function createGcsBlobStore(bucket: Pick<Bucket, 'file'>): BlobStore {
  return {
    async put(key, bytes, contentType) {
      await bucket.file(key).save(bytes, { contentType, resumable: false, preconditionOpts: { ifGenerationMatch: 0 } });
    },
    async get(key) {
      try {
        return (await bucket.file(key).download())[0];
      } catch (error) {
        if ((error as { code?: unknown }).code === 404) return null;
        throw error;
      }
    },
    async remove(key) {
      await bucket.file(key).delete({ ignoreNotFound: true });
    },
  };
}

/** For tests and local development. */
export function createMemoryBlobStore(): BlobStore & { objects: Map<string, { bytes: Buffer; contentType: string }> } {
  const objects = new Map<string, { bytes: Buffer; contentType: string }>();
  return {
    objects,
    async put(key, bytes, contentType) {
      if (objects.has(key)) throw new Error(`the object ${key} is already there`);
      objects.set(key, { bytes, contentType });
    },
    async get(key) { return objects.get(key)?.bytes ?? null; },
    async remove(key) { objects.delete(key); },
  };
}
