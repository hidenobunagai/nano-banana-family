/**
 * Family gallery, shared through the server (Vercel Blob via /api/gallery) so
 * every device sees the same artworks. The previous IndexedDB store remains
 * as the offline fallback: when the API is unreachable the gallery keeps
 * working locally, and local artworks are migrated to the shared gallery the
 * first time it answers.
 *
 * A failed IndexedDB write is reported to the caller instead of being masked by an
 * in-memory copy, which would look like a successful save but vanish on reload.
 */

export interface GalleryItem {
  id: string;
  createdAt: number;
  mode: "freestyle" | "icon" | "story";
  title?: string;
  prompt?: string;
  /** Present for locally stored items and freshly saved ones; shared items loaded from the server carry imageUrl instead. */
  imageBase64?: string;
  mimeType: string;
  /** Server URL of the image for shared items (`/api/gallery/<id>/image`). */
  imageUrl?: string;
}

/** The displayable source of a gallery item: its server URL, or its inline data. */
export function galleryItemSrc(item: GalleryItem): string {
  if (item.imageUrl) return item.imageUrl;
  return item.imageBase64 ? `data:${item.mimeType};base64,${item.imageBase64}` : "";
}

// The old name is kept on purpose: renaming the database would orphan every
// gallery the family has already saved in this browser.
const DB_NAME = "hide-nb-studio-gallery";
const STORE_NAME = "artworks";
const DB_VERSION = 1;
const MAX_GALLERY_ITEMS = 50;

// In-memory fallback
const memoryStore = new Map<string, GalleryItem>();

function isIndexedDBAvailable(): boolean {
  return typeof window !== "undefined" && Boolean(window.indexedDB);
}

/**
 * Close a connection once the operation that used it is done.
 *
 * IndexedDB keeps a connection open until it is closed, so leaving it open
 * leaks the connection (and its transactions) on every call.
 */
function closeDB(db: IDBDatabase | null): void {
  if (!db) return;
  try {
    db.close();
  } catch {
    // Closing is best effort: a failed close must not fail the operation.
  }
}

/** The in-memory fallback store, newest first. */
function memoryItems(): GalleryItem[] {
  return Array.from(memoryStore.values()).sort((a, b) => b.createdAt - a.createdAt);
}

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!isIndexedDBAvailable()) {
      reject(new Error("IndexedDB is not available"));
      return;
    }

    const request = window.indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: "id" });
        store.createIndex("createdAt", "createdAt", { unique: false });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/**
 * Delete the oldest items beyond MAX_GALLERY_ITEMS by walking the createdAt index,
 * so pruning advances one item at a time instead of loading every stored image.
 * The index has existed since the first database version, so no migration is needed.
 */
function pruneGallery(db: IDBDatabase): Promise<void> {
  return new Promise((resolve, reject) => {
    let transaction: IDBTransaction;
    try {
      transaction = db.transaction(STORE_NAME, "readwrite");
    } catch (error) {
      reject(error);
      return;
    }

    const store = transaction.objectStore(STORE_NAME);
    const countRequest = store.count();

    countRequest.onerror = () => reject(countRequest.error);
    countRequest.onsuccess = () => {
      let remainingToDelete = countRequest.result - MAX_GALLERY_ITEMS;
      if (remainingToDelete <= 0) {
        resolve();
        return;
      }

      // Oldest first: the items to drop are the first ones out of the index.
      let cursorRequest: IDBRequest<IDBCursorWithValue | null>;
      try {
        cursorRequest = store.index("createdAt").openCursor();
      } catch (error) {
        reject(error);
        return;
      }

      cursorRequest.onerror = () => reject(cursorRequest.error);
      cursorRequest.onsuccess = () => {
        const cursor = cursorRequest.result;
        if (!cursor || remainingToDelete <= 0) {
          resolve();
          return;
        }
        cursor.delete();
        remainingToDelete -= 1;
        cursor.continue();
      };
    };
  });
}

/**
 * Put one item and wait for the transaction to commit. A quota failure can be
 * reported either on the request or as an abort of the whole transaction, so
 * both are treated as a failed write.
 */
function writeItem(db: IDBDatabase, item: GalleryItem): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);

    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error("Gallery transaction aborted"));
    tx.onerror = () => reject(tx.error ?? new Error("Gallery transaction failed"));

    const putReq = store.put(item);
    putReq.onerror = () => reject(putReq.error);
  });
}

/**
 * Save an artwork to the local gallery. Prunes items beyond MAX_GALLERY_ITEMS.
 * Returns null when IndexedDB is present but the write failed, so callers can
 * tell the user the artwork was not saved.
 */
async function saveToLegacyGallery(
  item: Omit<GalleryItem, "id" | "createdAt"> & { id?: string; createdAt?: number },
): Promise<GalleryItem | null> {
  const newItem: GalleryItem = {
    ...item,
    id: item.id || `art_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    createdAt: item.createdAt || Date.now(),
  };

  if (!isIndexedDBAvailable()) {
    memoryStore.set(newItem.id, newItem);
    return newItem;
  }

  let db: IDBDatabase | null = null;
  try {
    db = await openDB();
  } catch {
    // IndexedDB was present but unusable (blocked/denied upgrade); nothing was
    // persisted, so report the failure rather than pretending to have saved.
    return null;
  }

  try {
    try {
      await writeItem(db, newItem);
    } catch {
      // QuotaExceededError and friends: the artwork is not in the database.
      return null;
    }

    try {
      await pruneGallery(db);
    } catch {
      // Pruning is best-effort; the artwork itself was saved.
    }

    return newItem;
  } finally {
    closeDB(db);
  }
}

/**
 * Load all local gallery items, newest first.
 */
async function loadFromLegacyGallery(): Promise<GalleryItem[]> {
  if (!isIndexedDBAvailable()) {
    return memoryItems();
  }

  let db: IDBDatabase | null = null;
  try {
    db = await openDB();
  } catch {
    return memoryItems();
  }

  let read: Promise<GalleryItem[]>;
  try {
    const tx = db.transaction(STORE_NAME, "readonly");
    const store = tx.objectStore(STORE_NAME);

    read = new Promise<GalleryItem[]>((resolve, reject) => {
      const req = store.getAll();
      req.onsuccess = () => {
        const results = (req.result as GalleryItem[]) || [];
        results.sort((a, b) => b.createdAt - a.createdAt);
        resolve(results);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    // The store could not be read: fall back to the in-memory store.
    closeDB(db);
    return memoryItems();
  }

  try {
    return await read;
  } finally {
    closeDB(db);
  }
}

/**
 * Delete a single local gallery item by id.
 */
async function deleteFromLegacyGallery(id: string): Promise<boolean> {
  if (!isIndexedDBAvailable()) {
    return memoryStore.delete(id);
  }

  let db: IDBDatabase | null = null;
  try {
    db = await openDB();
  } catch {
    return memoryStore.delete(id);
  }

  let deletion: Promise<boolean>;
  try {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);

    deletion = new Promise<boolean>((resolve, reject) => {
      const req = store.delete(id);
      req.onsuccess = () => resolve(true);
      req.onerror = () => reject(req.error);
    });
  } catch {
    closeDB(db);
    return memoryStore.delete(id);
  }

  try {
    return await deletion;
  } finally {
    closeDB(db);
  }
}

// ---------------------------------------------------------------------------
// Shared (server) gallery layer
// ---------------------------------------------------------------------------

const GALLERY_API = "/api/gallery";
const MIGRATION_FLAG_KEY = "nb-gallery-migrated-v1";

interface SharedGalleryItem {
  id: string;
  createdAt: number;
  mode: GalleryItem["mode"];
  title?: string;
  prompt?: string;
  mimeType: string;
  imageUrl: string;
}

async function postToSharedGallery(
  item: Omit<GalleryItem, "imageUrl"> & { imageBase64: string },
): Promise<SharedGalleryItem | null> {
  try {
    const response = await fetch(GALLERY_API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: item.id,
        createdAt: item.createdAt,
        mode: item.mode,
        title: item.title,
        prompt: item.prompt,
        imageBase64: item.imageBase64,
        mimeType: item.mimeType,
      }),
    });
    if (!response.ok) return null;
    const data: unknown = await response.json();
    if (data && typeof data === "object" && "item" in data) {
      return (data as { item: SharedGalleryItem }).item;
    }
    return null;
  } catch {
    return null;
  }
}

/** Remove every local item (used after a successful migration). */
async function clearLegacyGallery(): Promise<void> {
  memoryStore.clear();
  if (!isIndexedDBAvailable()) return;
  let db: IDBDatabase | null = null;
  try {
    db = await openDB();
    await new Promise<void>((resolve) => {
      const tx = db!.transaction(STORE_NAME, "readwrite");
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
      tx.objectStore(STORE_NAME).clear();
    });
  } catch {
    // Clearing is best effort: leftovers would simply be re-uploaded.
  } finally {
    closeDB(db);
  }
}

let migrationPromise: Promise<void> | null = null;

/**
 * Upload the artworks this browser saved locally before the shared gallery
 * existed. Runs once per browser (flag in localStorage); a partial failure
 * leaves the flag unset so the next gallery open retries the rest.
 */
function migrateLegacyGalleryOnce(): Promise<void> {
  if (migrationPromise) return migrationPromise;
  migrationPromise = (async () => {
    try {
      if (typeof window === "undefined" || window.localStorage.getItem(MIGRATION_FLAG_KEY)) {
        return;
      }
      const legacyItems = await loadFromLegacyGallery();
      if (legacyItems.length === 0) {
        window.localStorage.setItem(MIGRATION_FLAG_KEY, "1");
        return;
      }
      let allSaved = true;
      for (const item of legacyItems) {
        if (!item.imageBase64) continue;
        const saved = await postToSharedGallery({ ...item, imageBase64: item.imageBase64 });
        if (!saved) allSaved = false;
      }
      if (allSaved) {
        await clearLegacyGallery();
        window.localStorage.setItem(MIGRATION_FLAG_KEY, "1");
      }
    } catch {
      // Migration is opportunistic; the local gallery still works.
    }
  })();
  return migrationPromise;
}

/**
 * Save an artwork to the shared gallery. Falls back to the local gallery
 * when the server cannot be reached, so a save never fails just because
 * the shared store is unavailable.
 */
export async function saveToGallery(
  item: Omit<GalleryItem, "id" | "createdAt"> & { id?: string; createdAt?: number },
): Promise<GalleryItem | null> {
  const candidate: GalleryItem = {
    ...item,
    id: item.id || `art_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    createdAt: item.createdAt || Date.now(),
  };

  if (candidate.imageBase64) {
    const saved = await postToSharedGallery({ ...candidate, imageBase64: candidate.imageBase64 });
    if (saved) {
      // Keep the base64 on the returned item: the caller already has the
      // image in memory and the editors render it without another fetch.
      return { ...saved, imageBase64: candidate.imageBase64 };
    }
  }

  return saveToLegacyGallery(item);
}

/** Load the shared gallery (migrating local artworks first); local fallback on failure. */
export async function loadFromGallery(): Promise<GalleryItem[]> {
  await migrateLegacyGalleryOnce();
  try {
    const response = await fetch(GALLERY_API);
    if (response.ok) {
      const data: unknown = await response.json();
      if (data && typeof data === "object" && "items" in data) {
        return (data as { items: SharedGalleryItem[] }).items;
      }
    }
  } catch {
    // fall through to the local gallery
  }
  return loadFromLegacyGallery();
}

/** Delete from the shared gallery; falls back to the local delete when unreachable. */
export async function deleteFromGallery(id: string): Promise<boolean> {
  try {
    const response = await fetch(`${GALLERY_API}/${encodeURIComponent(id)}`, { method: "DELETE" });
    if (response.ok) return true;
    if (response.status === 404) {
      // Not on the server: it may still exist only locally.
      return deleteFromLegacyGallery(id);
    }
  } catch {
    // fall through to the local delete
  }
  return deleteFromLegacyGallery(id);
}
