// MERIDIAN - game/input.ts
// Keyboard input state (EnhancedInput-equivalent for browser).

export class InputState {
  private keys = new Set<string>();
  onAction?: (name: string) => void;

  attach(target: HTMLElement | Window = window): void {
    const kd = (e: Event) => {
      const ke = e as KeyboardEvent;
      if (ke.repeat) return;
      this.keys.add(ke.code);
      const a = ACTION_MAP[ke.code];
      if (a) this.onAction?.(a);
    };
    const ku = (e: Event) => this.keys.delete((e as KeyboardEvent).code);
    const blur = () => this.keys.clear();
    target.addEventListener('keydown', kd);
    target.addEventListener('keyup', ku);
    window.addEventListener('blur', blur);
  }

  private pressed(code: string): boolean { return this.keys.has(code); }

  get throttle(): number { return this.pressed('KeyW') || this.pressed('ArrowUp') ? 1 : 0; }
  get brake(): number { return this.pressed('KeyS') || this.pressed('ArrowDown') ? 1 : 0; }
  get steer(): number {
    let s = 0;
    if (this.pressed('KeyA') || this.pressed('ArrowLeft')) s += 1;
    if (this.pressed('KeyD') || this.pressed('ArrowRight')) s -= 1;
    return s;
  }
  get handbrake(): boolean { return this.pressed('Space'); }
  get brakes(): boolean { return this.pressed('KeyB'); }
  // flight axes
  get pitch(): number {
    let p = 0;
    if (this.pressed('ArrowUp')) p += 1;
    if (this.pressed('ArrowDown')) p -= 1;
    return p;
  }
  get roll(): number {
    let r = 0;
    if (this.pressed('KeyA')) r += 1;
    if (this.pressed('KeyD')) r -= 1;
    return r;
  }
  get rudder(): number {
    let r = 0;
    if (this.pressed('KeyQ')) r += 1;
    if (this.pressed('KeyE')) r -= 1;
    return r;
  }
  get throttleUp(): boolean { return this.pressed('KeyW'); }
  get throttleDown(): boolean { return this.pressed('KeyS'); }
  get freeLook(): boolean { return this.pressed('KeyC'); }
  get resetHeld(): boolean { return this.pressed('KeyR'); }
  // on-foot (tank controls, camera follows heading)
  get footForward(): number { return (this.pressed('KeyW') ? 1 : 0) - (this.pressed('KeyS') ? 1 : 0); }
  get footTurn(): number { return (this.pressed('KeyA') ? 1 : 0) - (this.pressed('KeyD') ? 1 : 0); }
  get sprint(): boolean { return this.pressed('ShiftLeft') || this.pressed('ShiftRight'); }
  // photo mode orbit
  get photoOrbit(): number { return (this.pressed('ArrowLeft') || this.pressed('KeyA') ? 1 : 0) - (this.pressed('ArrowRight') || this.pressed('KeyD') ? 1 : 0); }
  get photoHeight(): number { return (this.pressed('ArrowUp') ? 1 : 0) - (this.pressed('ArrowDown') ? 1 : 0); }
  get photoZoom(): number { return (this.pressed('KeyW') ? 1 : 0) - (this.pressed('KeyS') ? 1 : 0); }
}

const ACTION_MAP: Record<string, string> = {
  'KeyC': 'camera',
  'KeyR': 'reset',
  'Escape': 'pause',
  'KeyG': 'gear',
  'KeyX': 'exit-vehicle',
  'KeyP': 'photo',
  'KeyH': 'winch',
  'KeyT': 'replay',
  'Enter': 'capture',
};
