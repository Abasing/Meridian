// Save management UI plumbing: info, backups, export/import, restore, wipe.
import { describe, it, expect, beforeEach } from 'vitest';
import { SaveManager, MemoryStorage, computeChecksum } from '../src/sim/save';
import { freshProfile } from '../src/sim/progression';

let mgr: SaveManager;
let storage: MemoryStorage;

beforeEach(async () => {
  storage = new MemoryStorage();
  mgr = new SaveManager(storage);
});

describe('save management: export/import round-trip', () => {
  it('exports a record that imports back to the same profile', async () => {
    const p = freshProfile('Tester');
    p.credits = 4321;
    await mgr.save(p);
    const json = mgr.exportJson(p);
    const parsed = JSON.parse(json);
    expect(parsed.checksum).toBe(computeChecksum(p));

    const other = new SaveManager(new MemoryStorage()); // "another browser"
    const res = await other.importJson(json);
    expect(res.ok).toBe(true);
    expect(res.profile!.name).toBe('Tester');
    expect(res.profile!.credits).toBe(4321);
    // imported save became the current slot
    const loaded = await other.load();
    expect(loaded!.profile.credits).toBe(4321);
  });

  it('rejects corrupt JSON and checksum mismatches', async () => {
    const bad = await mgr.importJson('this is not json');
    expect(bad.ok).toBe(false);
    expect(bad.error).toContain('JSON');

    const p = freshProfile();
    const rec = JSON.parse(mgr.exportJson(p));
    rec.data.credits = 999999; // tamper
    const res = await mgr.importJson(JSON.stringify(rec));
    expect(res.ok).toBe(false);
    expect(res.error).toContain('checksum');
    // nothing was installed
    expect(await mgr.load()).toBeNull();
  });

  it('import never destroys the existing save (rotates to backup1)', async () => {
    const old = freshProfile('OldPlayer');
    old.credits = 100;
    await mgr.save(old);
    const fresh = freshProfile('NewPlayer');
    fresh.credits = 500;
    const res = await mgr.importJson(mgr.exportJson(fresh));
    expect(res.ok).toBe(true);
    expect((await mgr.load())!.profile.name).toBe('NewPlayer');
    const b1 = await storage.get('profile:backup1');
    expect(b1?.data.name).toBe('OldPlayer');
  });
});

describe('save management: restore + wipe', () => {
  it('restoreBackup(n) reinstates an older generation and preserves current as backup1', async () => {
    const a = freshProfile('Gen1');
    a.credits = 111;
    await mgr.save(a);
    const b = freshProfile('Gen2');
    b.credits = 222;
    await mgr.save(b); // now: current=b, backup1=a
    const restored = await mgr.restoreBackup(1);
    expect(restored!.name).toBe('Gen1');
    expect((await mgr.load())!.profile.name).toBe('Gen1');
    // the pre-restore current (Gen2) survived as backup1
    const b1 = await storage.get('profile:backup1');
    expect(b1?.data.name).toBe('Gen2');
  });

  it('backupCount reflects the rotation', async () => {
    expect(await mgr.backupCount()).toBe(0);
    await mgr.save(freshProfile('A'));
    expect(await mgr.backupCount()).toBe(0); // first save has no predecessor
    await mgr.save(freshProfile('B'));
    expect(await mgr.backupCount()).toBe(1);
    await mgr.save(freshProfile('C'));
    await mgr.save(freshProfile('D'));
    expect(await mgr.backupCount()).toBe(3);
  });

  it('currentInfo reports validity and timestamp', async () => {
    expect(await mgr.currentInfo()).toBeNull();
    const p = freshProfile();
    await mgr.save(p);
    const info = await mgr.currentInfo();
    expect(info?.valid).toBe(true);
    expect(info!.savedAt).toBeGreaterThan(0);
  });

  it('wipe resets progression but keeps the old save recoverable in backup1', async () => {
    const p = freshProfile('Veteran');
    p.credits = 123456;
    await mgr.save(p);
    await mgr.wipe();
    const loaded = await mgr.load();
    expect(loaded!.profile.name).toBe('Rookie');
    expect(loaded!.fromBackup).toBe(false);
    const b1 = await storage.get('profile:backup1');
    expect(b1?.data.name).toBe('Veteran');
  });
});
