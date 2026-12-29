// MERIDIAN - sim/save.ts
// Persistence: versioned profile, checksum integrity, transactional writes,
// 3 rotating backup generations, migration chain. Storage backends:
// IndexedDB (browser, via idb) with an in-memory fallback (tests/node).
// Corruption recovery: if the current slot fails checksum, fall back to the
// newest valid backup; a load NEVER wipes existing data.

import { openDB, type IDBPDatabase } from 'idb';
import { hash64 } from './math';
import { freshProfile, type Profile } from './progression';

const DB_NAME = 'meridian';
const DB_VERSION = 1;
const STORE = 'saves';
const CURRENT = 'profile:current';
const BACKUP = (n: number) => `profile:backup${n}`;
const BACKUPS = 3;

export interface SaveRecord {
  /** schema version of `data`. */
  version: number;
  data: Profile;
  savedAt: number;
  /** FNV-1a over canonical JSON of data. */
  checksum: string;
}

export interface SaveStorage {
  get(key: string): Promise<SaveRecord | undefined>;
  set(key: string, rec: SaveRecord): Promise<void>;
  /**
   * Atomically: current -> backup1, backup(n-1) -> backup(n), record -> current.
   * Both backends implement the same rotation semantics.
   */
  pushCurrent(rec: SaveRecord): Promise<void>;
}

// ---------------------------------------------------------------- backends

class IdbStorage implements SaveStorage {
  private db: Promise<IDBPDatabase>;
  constructor() {
    this.db = openDB(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      },
    });
  }
  async get(key: string): Promise<SaveRecord | undefined> {
    const db = await this.db;
    return db.get(STORE, key) as Promise<SaveRecord | undefined>;
  }
  async set(key: string, rec: SaveRecord): Promise<void> {
    const db = await this.db;
    await db.put(STORE, rec, key);
  }

  async pushCurrent(rec: SaveRecord): Promise<void> {
    const db = await this.db;
    // IndexedDB transactions auto-close when you await mid-transaction —
    // read everything FIRST, then write all rotations in one sync block.
    const [b1, b2, cur] = await Promise.all([
      db.get(STORE, BACKUP(1)),
      db.get(STORE, BACKUP(2)),
      db.get(STORE, CURRENT),
    ]);
    const tx = db.transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);
    // rotate: backup3 := backup2, backup2 := backup1, backup1 := current
    if (b2) store.put(b2, BACKUP(3));
    if (b1) store.put(b1, BACKUP(2));
    if (cur) store.put(cur, BACKUP(1));
    store.put(rec, CURRENT);
    await tx.done;
  }
}

export class MemoryStorage implements SaveStorage {
  private map = new Map<string, SaveRecord>();
  async get(key: string): Promise<SaveRecord | undefined> { return this.map.get(key); }
  async set(key: string, rec: SaveRecord): Promise<void> { this.map.set(key, rec); }
  async pushCurrent(rec: SaveRecord): Promise<void> {
    for (let i = BACKUPS; i > 1; i--) {
      const prev = this.map.get(BACKUP(i - 1));
      if (prev) this.map.set(BACKUP(i), prev);
    }
    const cur = this.map.get(CURRENT);
    if (cur) this.map.set(BACKUP(1), cur);
    this.map.set(CURRENT, rec);
  }
}

export async function createStorage(): Promise<SaveStorage> {
  if (typeof indexedDB !== 'undefined') {
    try {
      const s = new IdbStorage();
      await s.get(CURRENT); // probe
      return s;
    } catch {
      // fall through to memory
    }
  }
  return new MemoryStorage();
}

// ---------------------------------------------------------------- serialization

export function computeChecksum(p: Profile): string {
  return hash64(JSON.stringify(p)).toString(16);
}

function makeRecord(p: Profile): SaveRecord {
  // DEEP COPY: the game keeps mutating its live profile object; storing it by
  // reference would let later mutations corrupt backups retroactively.
  const snapshot = JSON.parse(JSON.stringify(p)) as Profile;
  return { version: snapshot.version, data: snapshot, savedAt: Date.now(), checksum: computeChecksum(snapshot) };
}

function isValidRecord(rec: SaveRecord | undefined): rec is SaveRecord {
  return !!rec && !!rec.data && typeof rec.data === 'object' && rec.checksum === computeChecksum(rec.data);
}

// ---------------------------------------------------------------- migrations

type Migration = (p: Record<string, unknown>) => Record<string, unknown>;

/** Additive migrations: vN -> vN+1. Unknown fields are preserved by spread. */
const MIGRATIONS: Record<number, Migration> = {
  // example (future): 1 -> 2 adds an `equipment.tools` default
  // 1: (p) => ({ ...p, version: 2, equipment: { winch: false, fuelTank: false, tires: false, tools: false, ...((p.equipment as object) ?? {}) } }),
};

export function migrateProfile(raw: Record<string, unknown>): Profile {
  let p = raw;
  let v = typeof p.version === 'number' ? p.version : 1;
  while (MIGRATIONS[v]) {
    p = MIGRATIONS[v](p);
    v = typeof p.version === 'number' ? p.version : v + 1;
  }
  // merge over a fresh profile so any field introduced after this save exists
  const base = freshProfile(typeof p.name === 'string' ? p.name : 'Rookie');
  const merged = deepMerge(base as unknown as Record<string, unknown>, p) as unknown as Profile;
  merged.version = 1;
  return merged;
}

function deepMerge(base: Record<string, unknown>, over: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(over)) {
    const bv = base[k];
    if (v && typeof v === 'object' && !Array.isArray(v) && bv && typeof bv === 'object' && !Array.isArray(bv)) {
      out[k] = deepMerge(bv as Record<string, unknown>, v as Record<string, unknown>);
    } else if (v !== undefined) {
      out[k] = v;
    }
  }
  return out;
}

// ---------------------------------------------------------------- SaveManager

export class SaveManager {
  private storage: SaveStorage;
  private lastAutosave = -Infinity;
  autosaveIntervalS = 45;

  constructor(storage: SaveStorage) {
    this.storage = storage;
  }

  static async create(): Promise<SaveManager> {
    return new SaveManager(await createStorage());
  }

  /** Transactional save with backup rotation: record validated on load. */
  async save(profile: Profile): Promise<void> {
    await this.storage.pushCurrent(makeRecord(profile));
  }

  /**
   * Load with corruption recovery: try current slot, then newest→oldest
   * backups. Returns null only if nothing valid exists anywhere.
   */
  async load(): Promise<{ profile: Profile; fromBackup: boolean } | null> {
    const cur = await this.storage.get(CURRENT);
    if (isValidRecord(cur)) {
      return { profile: migrateProfile(cur.data as unknown as Record<string, unknown>), fromBackup: false };
    }
    for (let i = 1; i <= BACKUPS; i++) {
      const rec = await this.storage.get(BACKUP(i));
      if (isValidRecord(rec)) {
        return { profile: migrateProfile(rec.data as unknown as Record<string, unknown>), fromBackup: true };
      }
    }
    return null;
  }

  maybeAutosave(profile: Profile, nowS: number): boolean {
    if (nowS - this.lastAutosave >= this.autosaveIntervalS) {
      this.lastAutosave = nowS;
      void this.save(profile);
      return true;
    }
    return false;
  }

  /** Explicit save on quit (also called by visibilitychange handlers). */
  async saveOnExit(profile: Profile): Promise<void> {
    await this.save(profile);
  }

  /** Generic key/value persistence for settings etc. (same store, own keys). */
  async setExtra(key: string, value: unknown): Promise<void> {
    const snapshot = JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
    await this.storage.set(key, {
      version: 1,
      data: snapshot as unknown as Profile,
      savedAt: Date.now(),
      checksum: 'kv',
    });
  }

  async getExtra<T>(key: string): Promise<T | null> {
    const rec = await this.storage.get(key);
    if (!rec || !rec.data) return null;
    return rec.data as unknown as T;
  }
}
