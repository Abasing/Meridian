// MERIDIAN - game/ui.ts
// DOM-based UI: main menu, garage (buy/sell/repair/upgrade), events board,
// world map (canvas), expedition journal, race HUD, results screen, settings.
// Dark, minimal, high-contrast — one overlay system.

import type { Profile } from '../sim/progression';
import { LICENSE_REQS, levelOf, reputationTier, sellValue, repairCost, type LicenseId } from '../sim/progression';
import { upgradeCost } from '../sim/vehicleCatalog';
import { VEHICLE_ECONOMY, VEHICLE_SPECS, UPGRADE_KEYS, MAX_UPGRADE_LEVEL, applyUpgrades } from '../sim/vehicleCatalog';
import { AIRCRAFT, AIRCRAFT_ECONOMY } from '../sim/aircraftCatalog';
import { CHAMPIONSHIPS, seriesProgress } from '../sim/championships';
import { ACHIEVEMENTS } from '../sim/achievements';
import { EQUIPMENT_SHOP, PAINT_OPTIONS, PROPERTIES } from '../sim/progression';
import { EVENTS, DISCOVERIES, AIRFIELDS, ROADS, CONTRACTS, type EventDef } from '../sim/worldgen';
import { todaysContracts, dayOf } from '../sim/dynamicContracts';
import { tireName } from '../sim/surface';

export type UIScreen = 'none' | 'menu' | 'garage' | 'hangar' | 'events' | 'map' | 'journal' | 'results' | 'licenses' | 'contracts' | 'settings' | 'championships' | 'achievements' | 'outfitter' | 'properties' | 'saves';

export interface UICallbacks {
  onResume(): void;
  onBuyAircraft(id: string): void;
  onFly(id: string): void;
  onBuyVehicle(id: string): void;
  onSellVehicle(index: number): void;
  onRepairVehicle(index: number): void;
  onUpgrade(index: number, key: string): void;
  onSelectVehicle(index: number): void;
  onStartEvent(event: EventDef): void;
  onStartContract(c: import('../sim/worldgen').ContractDef): void;
  onBuyLicense(id: LicenseId): void;
  onToggleAudio(): void;
  onQuitToMenu(): void;
  onSetQualityPreset(preset: 'low' | 'medium' | 'high' | 'ultra'): void;
  onRepaint(paint: number): void;
  onBuyEquipment(id: string): void;
  onClaimChampionship(id: string): void;
  onSetQualityField(field: string, delta: number): void;
  onToggleBenchmark(): void;
  onOpenSettings(): void;
  onWatchReplay(): void;
  onBuyProperty(id: string): void;
  onTravelProperty(id: string): void;
  onShowSaves(): void;
  onSaveNow(): void;
  onExportSave(): void;
  onImportSave(file: File): void;
  onRestoreBackup(n: number): void;
  onWipeSave(): void;
}

const PANEL_CSS = `
#ui-root { position: fixed; inset: 0; z-index: 20; display: none; pointer-events: none; }
#ui-root.open { display: block; pointer-events: auto; }
.ui-scrim { position: absolute; inset: 0; background: rgba(5,7,10,0.72); backdrop-filter: blur(8px); }
.ui-panel {
  position: absolute; top: 6vh; left: 50%; transform: translateX(-50%);
  width: min(920px, 92vw); max-height: 86vh; overflow-y: auto;
  background: rgba(12,15,20,0.94); border: 1px solid rgba(255,255,255,0.08);
  border-radius: 10px; padding: 26px 30px; color: #e8e6e0;
  font-family: "Segoe UI", Inter, system-ui, sans-serif;
}
.ui-panel h2 { font-weight: 300; letter-spacing: 0.3em; font-size: 20px; margin: 0 0 4px; color: #fff; }
.ui-panel h2 .accent { color: #e0a13a; }
.ui-sub { color: #8a8f98; font-size: 12px; letter-spacing: 0.12em; margin-bottom: 18px; text-transform: uppercase; }
.ui-row { display: flex; align-items: center; justify-content: space-between; gap: 12px;
  padding: 12px 14px; border: 1px solid rgba(255,255,255,0.06); border-radius: 6px;
  margin-bottom: 10px; background: rgba(255,255,255,0.02); }
.ui-row:hover { border-color: rgba(224,161,58,0.35); }
.ui-row .t { font-size: 14px; }
.ui-row .d { color: #8a8f98; font-size: 12px; margin-top: 3px; }
.ui-btn {
  pointer-events: auto; cursor: pointer; background: rgba(224,161,58,0.14); color: #e0a13a;
  border: 1px solid rgba(224,161,58,0.4); border-radius: 5px; padding: 7px 14px;
  font-size: 12px; letter-spacing: 0.1em; text-transform: uppercase; white-space: nowrap;
}
.ui-btn:hover { background: rgba(224,161,58,0.28); }
.ui-btn:disabled { opacity: 0.35; cursor: default; }
.ui-btn.danger { color: #d06050; border-color: rgba(208,96,80,0.4); background: rgba(208,96,80,0.12); }
.ui-money { color: #e0a13a; font-size: 15px; }
.ui-close { position: absolute; top: 16px; right: 18px; background: none; border: none;
  color: #8a8f98; font-size: 20px; cursor: pointer; }
#race-hud { position: fixed; top: 70px; left: 50%; transform: translateX(-50%); z-index: 15;
  display: none; text-align: center; pointer-events: none;
  font-family: "Segoe UI", Inter, system-ui, sans-serif; }
#race-hud .panel { background: rgba(12,15,20,0.82); border: 1px solid rgba(255,255,255,0.08);
  border-radius: 8px; padding: 10px 22px; display: inline-block; }
#race-hud .pos { font-size: 30px; font-weight: 200; color: #e0a13a; }
#race-hud .meta { font-size: 12px; color: #8a8f98; letter-spacing: 0.12em; }
#race-hud .count { font-size: 64px; font-weight: 200; color: #fff; }
#race-hud .cd-panel { background: none; border: none; }
`;

export class UI {
  root: HTMLDivElement;
  raceHud: HTMLDivElement;
  screen: UIScreen = 'none';
  private cb: UICallbacks;
  private mapCanvas: HTMLCanvasElement | null = null;

  constructor(cb: UICallbacks) {
    this.cb = cb;
    const style = document.createElement('style');
    style.textContent = PANEL_CSS;
    document.head.appendChild(style);
    this.root = document.createElement('div');
    this.root.id = 'ui-root';
    document.body.appendChild(this.root);
    this.raceHud = document.createElement('div');
    this.raceHud.id = 'race-hud';
    document.body.appendChild(this.raceHud);
  }

  show(screen: UIScreen): void {
    this.screen = screen;
    this.root.classList.toggle('open', screen !== 'none');
    if (screen === 'none') { this.root.innerHTML = ''; return; }
    this.root.innerHTML = '';
    const scrim = document.createElement('div');
    scrim.className = 'ui-scrim';
    this.root.appendChild(scrim);
  }

  private panel(title: string, sub: string): HTMLDivElement {
    const p = document.createElement('div');
    p.className = 'ui-panel';
    p.innerHTML = `<h2>${title.replace(' ', ' <span class="accent">')}</h2><div class="ui-sub">${sub}</div>`;
    const close = document.createElement('button');
    close.className = 'ui-close';
    close.textContent = '×';
    close.onclick = () => this.cb.onResume();
    p.appendChild(close);
    this.root.appendChild(p);
    return p;
  }

  private row(parent: HTMLElement, html: string): HTMLDivElement {
    const r = document.createElement('div');
    r.className = 'ui-row';
    r.innerHTML = html;
    parent.appendChild(r);
    return r;
  }

  private btn(parent: HTMLElement, label: string, onClick: () => void, disabled = false, danger = false): void {
    const b = document.createElement('button');
    b.className = 'ui-btn' + (danger ? ' danger' : '');
    b.textContent = label;
    b.disabled = disabled;
    b.onclick = onClick;
    parent.appendChild(b);
  }

  // ------------------------------------------------------------------ menu

  renderMenu(profile: Profile, paused: boolean): void {
    void paused;
    this.show('menu');
    const p = this.panel('MERIDIAN', `Pilot: ${profile.name} · ₡${profile.credits.toLocaleString()}`);
    const items: Array<[string, string, () => void]> = [
      ['Resume', 'Back to Vantara', () => this.cb.onResume()],
      ['Garage', 'Vehicles · upgrades · repairs', () => { this.renderGarage(profile); }],
      ['Hangar', 'Aircraft · flight', () => { this.renderHangar(profile); }],
      ['Events', 'Races · rallies · challenges', () => { this.renderEvents(profile); }],
      ['Licenses', 'Certifications', () => { this.renderLicenses(profile); }],
      ['Map', 'World of Vantara', () => { this.renderMap(profile); }],
      ['Journal', 'Expedition discoveries', () => { this.renderJournal(profile); }],
      ['Contracts', 'Expedition work', () => { this.renderContracts(profile); }],
      ['Championships', 'Series progress', () => { this.renderChampionships(profile); }],
      ['Achievements', `${(profile.achievements ?? []).length} unlocked`, () => { this.renderAchievements(profile); }],
      ['Outfitter', 'Expedition equipment', () => { this.renderOutfitter(profile); }],
      ['Properties', `${(profile.properties ?? []).length} owned · facilities & rent`, () => { this.renderProperties(profile); }],
      ['Settings', 'Quality · benchmark', () => { this.cb.onOpenSettings(); }],
      ['Audio', 'Toggle sound', () => this.cb.onToggleAudio()],
      ['Saves', 'Save · export · backups', () => { this.cb.onShowSaves(); }],
    ];
    for (const [t, d, fn] of items) {
      const r = this.row(p, `<div><div class="t">${t}</div><div class="d">${d}</div></div>`);
      this.btn(r, 'Open', fn);
    }
  }

  // ------------------------------------------------------------------ settings

  renderSettings(q: import('./settings').QualitySettings): void {
    this.show('settings');
    const p = this.panel('SETTINGS', 'Quality · rendering · benchmark');
    // presets
    const presetRow = this.row(p, `<div><div class="t">Quality preset</div><div class="d">named budgets, Low → Ultra</div></div>`);
    for (const name of ['low', 'medium', 'high', 'ultra'] as const) {
      const b = document.createElement('button');
      b.className = 'ui-btn';
      b.textContent = q.preset === name ? `● ${name}` : name;
      b.onclick = () => this.cb.onSetQualityPreset(name);
      presetRow.appendChild(b);
    }
    const custom = document.createElement('span');
    custom.style.cssText = 'color:#8a8f98;font-size:11px;align-self:center;margin-left:8px';
    custom.textContent = q.preset === 'custom' ? 'custom' : '';
    presetRow.appendChild(custom);

    const fields: Array<[string, string, number, number, number, number]> = [
      ['Shadows', 'directional shadow map (0 = off)', q.shadowRes, 0, 4096, 1024],
      ['View distance', 'fog far + draw distance (m)', q.viewDistance, 1000, 4000, 200],
      ['Cloud steps', 'volumetric raymarch (0 = off)', q.cloudSteps, 0, 64, 8],
      ['Particles', 'precipitation density', q.particles, 0.05, 1, 0.15],
      ['Vegetation', 'props density multiplier', q.vegetation, 0.4, 1.4, 0.3],
      ['Pixel ratio', 'render scale cap', q.pixelRatio, 0.75, 2, 0.25],
      ['Chunk budget', 'terrain builds per frame', q.terrainBudget, 1, 10, 1],
    ];
    for (const [label, desc, val, min, max, step] of fields) {
      const r = this.row(p, `<div><div class="t">${label}</div><div class="d">${desc}</div></div>`);
      const wrap = document.createElement('div');
      wrap.style.cssText = 'display:flex;align-items:center;gap:8px';
      const dec = document.createElement('button'); dec.className = 'ui-btn'; dec.textContent = '−';
      dec.onclick = () => this.cb.onSetQualityField(label, -step);
      dec.disabled = val <= min + 1e-9;
      const readout = document.createElement('span');
      readout.style.cssText = 'min-width:64px;text-align:center;font-size:13px;color:#e8e6e0';
      readout.textContent = val >= 10 ? String(Math.round(val)) : val.toFixed(2).replace(/\.?0+$/, '');
      const inc = document.createElement('button'); inc.className = 'ui-btn'; inc.textContent = '+';
      inc.onclick = () => this.cb.onSetQualityField(label, step);
      inc.disabled = val >= max - 1e-9;
      wrap.append(dec, readout, inc);
      r.appendChild(wrap);
    }
    const benchRow = this.row(p, `<div><div class="t">Benchmark overlay</div><div class="d">fps · draw calls · triangles · physics ms (F3)</div></div>`);
    this.btn(benchRow, 'Toggle', () => this.cb.onToggleBenchmark());
  }

  // ------------------------------------------------------------------ garage

  renderGarage(profile: Profile): void {
    this.show('garage');
    const p = this.panel('GARAGE', `₡${profile.credits.toLocaleString()} · click a row to select`);
    // owned vehicles
    const ownedHead = document.createElement('div');
    ownedHead.className = 'ui-sub';
    ownedHead.textContent = 'owned';
    ownedHead.style.marginTop = '6px';
    p.appendChild(ownedHead);
    profile.vehicles.forEach((v, i) => {
      const spec = VEHICLE_SPECS.get(v.id);
      const eco = VEHICLE_ECONOMY.get(v.id);
      const r = this.row(p, `
        <div><div class="t">${spec?.name ?? v.id} ${i === profile.activeVehicle ? '<span style="color:#e0a13a">· ACTIVE</span>' : ''}</div>
        <div class="d">${eco?.blurb ?? ''} · ${(v.odometerKm / 1000).toFixed(1)}k km · cond ${(v.condition.tires * 100).toFixed(0)}% tires</div></div>`);
      this.btn(r, 'Select', () => this.cb.onSelectVehicle(i), i === profile.activeVehicle);
      this.btn(r, `Repair ₡${repairCost(v).toLocaleString()}`, () => this.cb.onRepairVehicle(i), profile.credits < repairCost(v) || repairCost(v) <= 120);
      this.btn(r, `Sell ₡${sellValue(v).toLocaleString()}`, () => this.cb.onSellVehicle(i), sellValue(v) <= 0 || (profile.vehicles.length === 1 && i === 0), true);
    });
    // paint shop for the active vehicle (spec: "New customization")
    const activeCar = profile.vehicles[profile.activeVehicle];
    {
      const head = document.createElement('div');
      head.className = 'ui-sub';
      head.textContent = 'paint shop — ₡800 per respray';
      head.style.marginTop = '16px';
      p.appendChild(head);
      const r = this.row(p, `<div><div class="t">Respray</div><div class="d">Pick a color for your ${VEHICLE_SPECS.get(activeCar.id)?.name ?? 'car'}.</div></div>`);
      const swatches = document.createElement('div');
      swatches.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap;';
      for (const paint of PAINT_OPTIONS) {
        const sw = document.createElement('button');
        sw.title = `repaint #${paint.toString(16)}`;
        sw.style.cssText = `width:26px;height:26px;border-radius:5px;border:2px solid ${activeCar.paint === paint ? '#e0a13a' : 'rgba(255,255,255,0.25)'};background:#${paint.toString(16).padStart(6, '0')};cursor:pointer;`;
        sw.onclick = () => this.cb.onRepaint(paint);
        swatches.appendChild(sw);
      }
      r.appendChild(swatches);
    }

    // upgrades for active vehicle
    const active = profile.vehicles[profile.activeVehicle];
    const spec = VEHICLE_SPECS.get(active.id);
    if (spec) {
      const upHead = document.createElement('div');
      upHead.className = 'ui-sub';
      upHead.textContent = `tuning — ${spec.name}`;
      upHead.style.marginTop = '16px';
      p.appendChild(upHead);
      const tuned = applyUpgrades(spec, active.upgrades);
      for (const key of UPGRADE_KEYS) {
        const lvl = active.upgrades[key];
        const cost = upgradeCost(spec, key, lvl);
        const r = this.row(p, `
          <div><div class="t">${key.toUpperCase()} <span style="color:#e0a13a">${'▮'.repeat(lvl)}${'▯'.repeat(MAX_UPGRADE_LEVEL - lvl)}</span></div>
          <div class="d">${upgradeEffectText(key, lvl, tuned, spec)}</div></div>`);
        this.btn(r, lvl >= MAX_UPGRADE_LEVEL ? 'MAX' : `₡${cost.toLocaleString()}`,
          () => this.cb.onUpgrade(profile.activeVehicle, key),
          lvl >= MAX_UPGRADE_LEVEL || profile.credits < cost);
      }
    }
    // showroom
    const shopHead = document.createElement('div');
    shopHead.className = 'ui-sub';
    shopHead.textContent = 'showroom';
    shopHead.style.marginTop = '16px';
    p.appendChild(shopHead);
    for (const [id, eco] of VEHICLE_ECONOMY) {
      if (eco.price === 0) continue;
      const owned = profile.vehicles.some((v) => v.id === id);
      const vspec = VEHICLE_SPECS.get(id);
      const r = this.row(p, `
        <div><div class="t">${vspec?.name ?? id} — ₡${eco.price.toLocaleString()}</div>
        <div class="d">${eco.blurb} · ${vspec?.drivetrain.toUpperCase() ?? ''} · ${vspec ? tireName(vspec.defaultTires) : ''}</div></div>`);
      this.btn(r, owned ? 'OWNED' : 'BUY', () => this.cb.onBuyVehicle(id), owned || !canBuySimple(profile, id));
    }
  }

  // ------------------------------------------------------------------ hangar

  renderHangar(profile: Profile): void {
    this.show('hangar');
    const p = this.panel('HANGAR', `air licenses held: ${Object.entries(profile.licenses).filter(([k, v]) => k.startsWith('air') && v).map(([k]) => k.replace('air_', '')).join(', ') || 'none'}`);
    const ownedIds = new Set(profile.aircraft.map((a) => a.id));
    for (const [id, eco] of AIRCRAFT_ECONOMY) {
      const spec = AIRCRAFT.get(id)!;
      const owned = ownedIds.has(id);
      const r = this.row(p, `
        <div><div class="t">${spec.name} — ₡${eco.price.toLocaleString()} <span style="color:#8a8f98;font-size:11px">· ${spec.jet ? 'JET' : 'PROP'} · ${Math.round(spec.vneKmh)} km/h VNE</span></div>
        <div class="d">${eco.blurb} · needs ${eco.licenseReq.replace('air_', '')}</div></div>`);
      if (owned) this.btn(r, 'FLY', () => this.cb.onFly(id));
      else this.btn(r, 'BUY', () => this.cb.onBuyAircraft(id), profile.credits < eco.price || !(profile.licenses as Record<string, boolean>)[eco.licenseReq]);
    }
    const d = document.createElement('div');
    d.className = 'ui-sub';
    d.textContent = 'fly: W/S throttle · arrows pitch · A/D roll · Q/E rudder · G gear · B brakes · X land back';
    d.style.marginTop = '12px';
    p.appendChild(d);
  }

  // ------------------------------------------------------------------ events

  renderEvents(profile: Profile): void {
    this.show('events');
    const p = this.panel('EVENTS', 'Vantara motorsport calendar');
    for (const e of EVENTS) {
      const r = this.row(p, `
        <div><div class="t">${e.name} <span style="color:#8a8f98;font-size:11px">· ${e.type.toUpperCase()} · ${e.laps || 'P2P'} · tier ${e.rewardTier}</span></div>
        <div class="d">${e.description} · ${e.aiCount} rivals</div></div>`);
      this.btn(r, 'Start', () => this.cb.onStartEvent(e), e.licenseReq !== 'none' && !licenseSatisfied(profile, e.licenseReq));
    }
  }

  renderLicenses(profile: Profile): void {
    this.show('licenses');
    const p = this.panel('LICENSES', `ground lvl ${levelOf(profile.xp.ground)} · air lvl ${levelOf(profile.xp.air)} · rep tier ${reputationTier(profile.reputation.racer + profile.reputation.pilot + profile.reputation.explorer)}`);
    for (const [id, req] of Object.entries(LICENSE_REQS) as Array<[LicenseId, typeof LICENSE_REQS[LicenseId]]>) {
      const owned = profile.licenses[id];
      const r = this.row(p, `
        <div><div class="t">${id.replace('air_', 'air · ').replace('_', ' ').toUpperCase()}</div>
        <div class="d">requires ${req.xpTrack} level ${req.minLevel} · fee ₡${req.fee.toLocaleString()}</div></div>`);
      this.btn(r, owned ? 'HELD' : `BUY ₡${req.fee.toLocaleString()}`, () => this.cb.onBuyLicense(id), owned || profile.credits < req.fee);
    }
  }

  // ------------------------------------------------------------------ contracts

  renderContracts(profile: Profile): void {
    this.show('contracts');
    // static board + the daily procedural rotation (same for every player
    // on a given day; expedition contracts chain three waypoints)
    const day = dayOf(profile.playtimeS);
    const daily = todaysContracts(day);
    const p = this.panel('CONTRACTS', `haul · recover · photograph · day ${day + 1} rotation`);
    const head = document.createElement('div');
    head.className = 'ui-sub';
    head.textContent = 'standing contracts';
    p.appendChild(head);
    for (const c of CONTRACTS) {
      const r = this.row(p, `
        <div><div class="t">${c.title} <span style="color:#e0a13a;font-size:12px">₡${c.pay.toLocaleString()}</span></div>
        <div class="d">${c.description}</div></div>`);
      this.btn(r, 'Accept', () => this.cb.onStartContract(c));
    }
    const dailyHead = document.createElement('div');
    dailyHead.className = 'ui-sub';
    dailyHead.textContent = `daily rotation · day ${day + 1}`;
    dailyHead.style.marginTop = '14px';
    p.appendChild(dailyHead);
    for (const c of daily) {
      const legs = c.waypoints ? ` · ${c.waypoints.length} stops` : '';
      const r = this.row(p, `
        <div><div class="t">${c.title} <span style="color:#e0a13a;font-size:12px">₡${c.pay.toLocaleString()}</span></div>
        <div class="d">${c.description}${legs}</div></div>`);
      this.btn(r, 'Accept', () => this.cb.onStartContract(c));
    }
  }

  // ------------------------------------------------------------------ championships

  renderChampionships(profile: Profile): void {
    this.show('championships');
    const p = this.panel('CHAMPIONSHIPS', 'finish every stage of a series to claim the purse');
    for (const c of CHAMPIONSHIPS) {
      const prog = seriesProgress(profile, c.id);
      const bar = '▮'.repeat(prog.done) + '▯'.repeat(prog.total - prog.done);
      const r = this.row(p, `
        <div><div class="t">${c.name} <span style="color:#e0a13a">${bar}</span></div>
        <div class="d">${c.blurb} · purse ₡${c.bonusCredits.toLocaleString()} + ${c.bonusRep} rep</div></div>`);
      this.btn(r, prog.claimed ? 'CLAIMED' : prog.done >= prog.total ? `CLAIM ₡${c.bonusCredits.toLocaleString()}` : `${prog.done}/${prog.total}`,
        () => this.cb.onClaimChampionship(c.id), prog.claimed || prog.done < prog.total);
    }
  }

  // ------------------------------------------------------------------ achievements

  renderAchievements(profile: Profile): void {
    this.show('achievements');
    const unlocked = new Set(profile.achievements ?? []);
    const p = this.panel('ACHIEVEMENTS', `${unlocked.size} / ${ACHIEVEMENTS.length} unlocked`);
    for (const a of ACHIEVEMENTS) {
      const got = unlocked.has(a.id);
      this.row(p, `
        <div><div class="t" style="${got ? 'color:#e0a13a' : 'opacity:0.45'}">${got ? '★' : '☆'} ${a.name}</div>
        <div class="d">${a.desc}</div></div>`);
    }
  }

  // ------------------------------------------------------------------ outfitter

  renderOutfitter(profile: Profile): void {
    this.show('outfitter');
    const p = this.panel('OUTFITTER', 'expedition equipment — permanent, fleet-wide');
    for (const item of EQUIPMENT_SHOP) {
      const owned = profile.equipment[item.id as keyof typeof profile.equipment];
      const r = this.row(p, `
        <div><div class="t">${item.name} — ₡${item.price.toLocaleString()}</div>
        <div class="d">${item.blurb}</div></div>`);
      this.btn(r, owned ? 'OWNED' : 'BUY', () => this.cb.onBuyEquipment(item.id),
        owned || profile.credits < item.price);
    }
  }

  // ------------------------------------------------------------------ map

  renderMap(profile: Profile): void {
    this.show('map');
    const p = this.panel('VANTARA', 'known roads · events · discoveries');
    const wrap = document.createElement('div');
    const size = 560;
    wrap.innerHTML = `<canvas width="${size}" height="${size}" style="width:100%;border:1px solid rgba(255,255,255,0.08);border-radius:8px;background:#0b1219"></canvas>`;
    p.appendChild(wrap);
    this.mapCanvas = wrap.querySelector('canvas');
    this.drawMap(profile, size);
  }

  private drawMap(profile: Profile, size: number): void {
    if (!this.mapCanvas) return;
    const ctx = this.mapCanvas.getContext('2d')!;
    const S = 4000; // world half-extent
    const toPx = (x: number, z: number): [number, number] => [(x + S) / (2 * S) * size, (z + S) / (2 * S) * size];
    ctx.clearRect(0, 0, size, size);
    // regions
    ctx.fillStyle = 'rgba(120,150,120,0.08)';
    for (const r of [[-2600, 900, 1900], [-200, 3100, 2300], [2900, 300, 2100], [-800, -2800, 1800]] as const) {
      const [px, py] = toPx(r[0], r[1]);
      ctx.beginPath();
      ctx.arc(px, py, (r[2] / (2 * S)) * size, 0, Math.PI * 2);
      ctx.fill();
    }
    // roads
    ctx.lineWidth = 1.6;
    for (const road of ROADS) {
      ctx.strokeStyle = road.id.startsWith('rally') ? 'rgba(160,130,80,0.8)' : 'rgba(200,205,215,0.8)';
      ctx.beginPath();
      road.ctrl.forEach(([x, z], i) => {
        const [px, py] = toPx(x, z);
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      });
      if (road.closed) ctx.closePath();
      ctx.stroke();
    }
    // events
    for (const e of EVENTS) {
      const road = ROADS.find((r) => r.id === e.routeId)!;
      const [px, py] = toPx(road.ctrl[0][0], road.ctrl[0][1]);
      ctx.fillStyle = '#e0a13a';
      ctx.beginPath(); ctx.arc(px, py, 3.5, 0, Math.PI * 2); ctx.fill();
    }
    // discoveries (found ones brighter)
    for (const d of DISCOVERIES) {
      const found = profile.discoveries.includes(d.id);
      const [px, py] = toPx(d.pos.x, d.pos.y);
      ctx.fillStyle = found ? '#7fd070' : 'rgba(127,208,112,0.35)';
      ctx.fillRect(px - 2, py - 2, 4, 4);
    }
    // airfields
    for (const af of AIRFIELDS) {
      const [px, py] = toPx(af.center.x, af.center.y);
      ctx.strokeStyle = 'rgba(140,180,220,0.9)';
      ctx.strokeRect(px - 5, py - 2, 10, 4);
    }
    // properties (bright when owned)
    for (const prop of PROPERTIES) {
      const owned = (profile.properties ?? []).includes(prop.id);
      const [px, py] = toPx(prop.pos.x, prop.pos.z);
      ctx.fillStyle = owned ? '#e0a13a' : 'rgba(224,161,58,0.35)';
      ctx.beginPath();
      ctx.moveTo(px, py - 5); ctx.lineTo(px + 4, py); ctx.lineTo(px, py + 5); ctx.lineTo(px - 4, py);
      ctx.closePath(); ctx.fill();
    }
    // player
    const [px, py] = toPx(profile.pos.x, profile.pos.z);
    ctx.fillStyle = '#fff';
    ctx.beginPath(); ctx.arc(px, py, 4, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#e0a13a';
    ctx.beginPath(); ctx.arc(px, py, 8, 0, Math.PI * 2); ctx.stroke();
  }

  // ------------------------------------------------------------------ properties

  renderProperties(profile: Profile): void {
    this.show('properties');
    const owned = profile.properties ?? [];
    const p = this.panel('PROPERTIES', `₡${profile.credits.toLocaleString()} · ${(profile.rentBank ?? 0).toFixed(0)} ₡ rent waiting · visit a facility to collect`);
    for (const def of PROPERTIES) {
      const mine = owned.includes(def.id);
      const r = this.row(p,
        `<div><div class="t">${def.name}${mine ? ' <span style="color:#7fd070">· owned</span>' : ''}</div>` +
        `<div class="d">${def.blurb} · repair −${Math.round(def.repairDiscount * 100)}% · rent ₡${def.rentPer10km}/10km</div></div>`);
      if (mine) {
        this.btn(r, 'Fast travel', () => this.cb.onTravelProperty(def.id));
      } else {
        this.btn(r, `Buy ₡${def.price.toLocaleString()}`, () => this.cb.onBuyProperty(def.id), profile.credits < def.price);
      }
    }
  }

  // ------------------------------------------------------------------ saves

  renderSaves(info: { savedAt: number | null; valid: boolean | null; backups: number; hasSave: boolean }): void {
    this.show('saves');
    const when = info.savedAt ? new Date(info.savedAt).toLocaleString() : 'never';
    const p = this.panel('SAVE MANAGEMENT',
      `${info.hasSave ? `last saved ${when}` : 'no save yet'} · ${info.backups} backup generation${info.backups === 1 ? '' : 's'}${info.valid === false ? ' · ⚠ current slot failed checksum (backups hold the good data)' : ''}`);
    const actions = this.row(p, `<div><div class="t">Save now</div><div class="d">transactional write · previous save rotates to backup</div></div>`);
    this.btn(actions, 'Save', () => this.cb.onSaveNow());

    const io = this.row(p, `<div><div class="t">Export / import</div><div class="d">move progress between browsers or keep an offline copy</div></div>`);
    this.btn(io, 'Export .json', () => this.cb.onExportSave());
    const fileBtn = document.createElement('button');
    fileBtn.className = 'ui-btn';
    fileBtn.textContent = 'Import…';
    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = '.json,application/json';
    fileInput.style.display = 'none';
    fileInput.onchange = () => {
      const f = fileInput.files?.[0];
      if (f) this.cb.onImportSave(f);
    };
    fileBtn.onclick = () => fileInput.click();
    io.appendChild(fileBtn);
    io.appendChild(fileInput);

    const bHead = document.createElement('div');
    bHead.className = 'ui-sub';
    bHead.textContent = 'backup generations (1 = newest)';
    bHead.style.marginTop = '10px';
    p.appendChild(bHead);
    for (let i = 1; i <= 3; i++) {
      const n = i;
      const r = this.row(p, `<div><div class="t">Backup ${i}</div><div class="d">restore replaces the current save — the pre-restore save rotates into the backups first</div></div>`);
      this.btn(r, 'Restore', () => this.cb.onRestoreBackup(n), i > info.backups);
    }
    const wipe = this.row(p, `<div><div class="t">Wipe</div><div class="d">fresh Rookie profile — the old save still rotates into backup 1, so this is recoverable</div></div>`);
    this.btn(wipe, 'Wipe save', () => this.cb.onWipeSave(), false, true);
  }

  // ------------------------------------------------------------------ journal

  renderJournal(profile: Profile): void {
    this.show('journal');
    const found = DISCOVERIES.filter((d) => profile.discoveries.includes(d.id));
    const p = this.panel('JOURNAL', `${found.length} / ${DISCOVERIES.length} discoveries · ${profile.photos.length} photos · explorer rep ${profile.reputation.explorer}`);
    for (const d of found) {
      this.row(p, `<div><div class="t">${d.name}</div><div class="d">${d.blurb}</div></div>`);
    }
    if (!found.length) {
      this.row(p, `<div><div class="t">Nothing recorded yet.</div><div class="d">Vantara hides ruins, wrecks and viewpoints off every main road. Drive out and look.</div></div>`);
    }
    // photo gallery (P in free roam, ENTER captures)
    if (profile.photos.length) {
      const head = document.createElement('div');
      head.className = 'ui-sub';
      head.textContent = 'field photos';
      head.style.marginTop = '14px';
      p.appendChild(head);
      const grid = document.createElement('div');
      grid.style.cssText = 'display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:10px';
      for (const ph of [...profile.photos].reverse()) {
        const cell = document.createElement('div');
        cell.style.cssText = 'border:1px solid rgba(255,255,255,0.1);border-radius:6px;overflow:hidden;background:rgba(255,255,255,0.02)';
        const img = document.createElement('img');
        img.src = ph.data;
        img.style.cssText = 'width:100%;display:block;aspect-ratio:16/9;object-fit:cover';
        img.alt = ph.label;
        const cap = document.createElement('div');
        cap.style.cssText = 'padding:6px 8px;font-size:10px;color:#8a8f98;letter-spacing:0.08em';
        const hh = Math.floor(ph.timeH), mm = Math.floor((ph.timeH % 1) * 60);
        cap.textContent = `${ph.label} · ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')} · ${ph.x},${ph.z}`;
        cell.append(img, cap);
        grid.appendChild(cell);
      }
      p.appendChild(grid);
    }
  }

  // ------------------------------------------------------------------ race HUD

  showRaceHud(): void {
    this.raceHud.style.display = 'block';
  }

  hideRaceHud(): void {
    this.raceHud.style.display = 'none';
  }

  updateRaceHud(data: { phase: string; countdown?: number; pos?: number; total?: number; lap?: number; laps?: number; timeMs?: number }): void {
    if (data.phase === 'countdown') {
      this.raceHud.innerHTML = `<div class="panel cd-panel"><div class="count">${Math.ceil(data.countdown ?? 0)}</div><div class="meta">GET READY</div></div>`;
    } else {
      const t = ((data.timeMs ?? 0) / 1000).toFixed(1);
      this.raceHud.innerHTML = `<div class="panel"><div class="pos">P${data.pos ?? 1}<span style="font-size:14px;color:#8a8f98">/${data.total ?? 1}</span></div>
        <div class="meta">LAP ${data.lap ?? 1}/${data.laps ?? 1} · ${t}s</div></div>`;
    }
  }

  renderResults(data: { eventName: string; position: number; total: number; timeMs: number; credits: number; xp: number; rep: number; newRecord: boolean; scoreLine?: string }): void {
    this.show('results');
    const p = this.panel(data.scoreLine ? 'DRIFT RUN COMPLETE' : 'RACE COMPLETE', data.eventName);
    const mins = Math.floor(data.timeMs / 60000);
    const secs = ((data.timeMs % 60000) / 1000).toFixed(2);
    if (data.scoreLine) {
      this.row(p, `<div class="t">Score</div><div class="ui-money">${data.scoreLine}</div>`);
    } else {
      this.row(p, `<div class="t">Position</div><div class="ui-money">P${data.position} / ${data.total}</div>`);
      this.row(p, `<div class="t">Time</div><div>${mins}:${secs}</div>`);
    }
    this.row(p, `<div class="t">Rewards</div><div class="ui-money">+₡${data.credits.toLocaleString()} · +${data.xp} XP · +${data.rep} rep</div>`);
    if (data.newRecord) this.row(p, `<div class="t" style="color:#e0a13a">New personal record!</div><div></div>`);
    const r = this.row(p, `<div></div>`);
    this.btn(r, 'Watch replay', () => this.cb.onWatchReplay());
    this.btn(r, 'Continue', () => this.cb.onResume());
  }
}

function canBuySimple(profile: Profile, id: string): boolean {
  const eco = VEHICLE_ECONOMY.get(id);
  if (!eco) return false;
  return profile.credits >= eco.price;
}

function licenseSatisfied(profile: Profile, req: string): boolean {
  if (req === 'none') return true;
  return (profile.licenses as Record<string, boolean>)[req] === true;
}

function upgradeEffectText(key: string, lvl: number, tuned: { engine: { peakTorqueNm: number; redlineRpm: number; turbo: { maxBoostBar: number } | null }; suspension: { stiffness: number }; brakeTorque: number; downforceCoeff: number; massKg: number; gearbox: { shiftTimeS: number } }, base: typeof tuned): string {
  void lvl;
  switch (key) {
    case 'engine': return `${Math.round(tuned.engine.peakTorqueNm)} Nm · ${tuned.engine.redlineRpm} rpm (base ${Math.round(base.engine.peakTorqueNm)} Nm)`;
    case 'turbo': return tuned.engine.turbo ? `boost ${tuned.engine.turbo.maxBoostBar.toFixed(2)} bar` : 'naturally aspirated';
    case 'trans': return `shift ${tuned.gearbox.shiftTimeS.toFixed(2)}s`;
    case 'diff': return 'traction split tuning';
    case 'susp': return `spring rate ${Math.round(tuned.suspension.stiffness)}`;
    case 'brakes': return `${Math.round(tuned.brakeTorque)} Nm total`;
    case 'tires': return 'compound ladder (grip varies by surface)';
    case 'aero': return `downforce ${tuned.downforceCoeff.toFixed(2)} N/(m/s)²`;
    case 'weight': return `${tuned.massKg} kg`;
    case 'cooling': return 'heat tolerance +';
    default: return '';
  }
}
