import '@fontsource-variable/saira/wdth.css';
import './style.css';
import { MeshStandardMaterial, Vector3 } from 'three';
import { Sound } from './audio/sound.ts';
import type { Unit, WorldEvent } from './combat/unit.ts';
import { arenaPillars } from './combat/pillar.ts';
import { Hud } from './hud/hud.ts';
import { $, Menu, showResults, type Sortie } from './hud/menu.ts';
import { Input } from './input/input.ts';
import { GoliathModel } from './mech/goliath.ts';
import { Hangar } from './mech/hangar.ts';
import { MechModel } from './mech/model.ts';
import { FRAMES } from './mech/parts.ts';
import { FunnelModel, SeraphModel } from './mech/seraph.ts';
import { Battle } from './modes/battle.ts';
import { loadoutHash, loadSave, parseLoadoutHash, record, storeSave } from './modes/save.ts';
import { Arena } from './render/arena.ts';
import { CameraRig } from './render/camera.ts';
import { Effects } from './render/effects.ts';
import { Stage } from './render/stage.ts';
import { concrete, plating } from './render/textures.ts';

type State = 'hangar' | 'fight' | 'paused' | 'photo' | 'results';

const canvas = $<HTMLCanvasElement>('view');
const TOUCH = matchMedia('(pointer: coarse)').matches;

function start(): void {
  const save = loadSave();
  // A shared link brings its own mech.
  save.loadout = parseLoadoutHash(location.hash) ?? save.loadout;
  const rig = new CameraRig();
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  rig.steady = still;
  const metal = plating();
  const ground = concrete();
  const stage = new Stage(canvas);
  const arena = new Arena(stage.renderer, metal, ground, arenaPillars());
  const effects = new Effects(arena.scene, new MeshStandardMaterial({ color: 0x8f887d, roughness: 1, ...ground }));
  const hangar = new Hangar(metal, ground, arena.scene.environment, still);
  const input = new Input(canvas, $('touch'));
  const sound = new Sound(save.muted);
  const hud = new Hud();

  let state: State = 'hangar';
  let battle: Battle | null = null;
  const models = new Map<Unit, MechModel | FunnelModel>();
  let boss: { unit: Unit; model: GoliathModel | SeraphModel } | null = null;
  /** Time in the fight; it slows down with the action. */
  let fightTime = 0;
  let realTime = 0;
  let slow = { scale: 1, left: 0 };
  let heat = 0;

  const menu = new Menu(save, {
    change: () => {
      hangar.fit(save.loadout);
      storeSave(save);
      // The address always fits the mech once there is one in it.
      if (location.hash) history.replaceState(null, '', loadoutHash(save.loadout));
    },
    sortie: launch,
  });
  hangar.fit(save.loadout);
  addEventListener('hashchange', () => {
    const shared = parseLoadoutHash(location.hash);
    if (!shared) return;
    save.loadout = shared;
    menu.refresh();
    hangar.fit(shared);
  });

  function setState(next: State): void {
    state = next;
    const live = next === 'fight' || next === 'photo';
    input.release();
    input.active = live;
    $('hangar').hidden = next !== 'hangar';
    $('pause').hidden = next !== 'paused';
    $('results').hidden = next !== 'results';
    $('photo').hidden = next !== 'photo';
    hud.show(next === 'fight' || next === 'paused');
    $('touch').hidden = !(TOUCH && next === 'fight');
    document.body.classList.toggle('touching', TOUCH);
    if (next === 'paused' || next === 'photo') sound.suspend();
    else sound.start();
    if (next === 'hangar') stage.show(hangar.scene, hangar.camera);
    else stage.show(arena.scene, rig.camera);
    if (next === 'fight' && !TOUCH) lockPointer();
    else if (next !== 'photo' && document.pointerLockElement) document.exitPointerLock();
    const focus = next === 'paused' ? 'resume' : next === 'results' ? 'again' : null;
    if (focus) $(focus).focus();
    else (document.activeElement as HTMLElement | null)?.blur();
  }

  function lockPointer(): void {
    // The browser refuses for a second after Escape; a click on the view asks again.
    Promise.resolve(canvas.requestPointerLock?.()).catch(() => undefined);
  }

  function launch({ mode, rival, boss: bossId }: Sortie): void {
    clearFight();
    battle = new Battle({ mode, rival, boss: bossId, loadout: save.loadout });
    arena.reset();
    fightTime = heat = 0;
    slow = { scale: 1, left: 0 };
    rig.reset(battle.player);
    hud.begin(battle);
    setState('fight');
  }

  function clearFight(): void {
    for (const m of models.values()) m.dispose();
    models.clear();
    boss?.model.dispose();
    boss = null;
    effects.clear();
    battle = null;
  }

  function toHangar(): void {
    clearFight();
    menu.refresh();
    setState('hangar');
  }

  /** Gives every unit in the world a model, and removes those that are gone. */
  function syncModels(units: readonly Unit[]): void {
    for (const u of units) {
      if (u.kind === 'boss') {
        if (boss?.unit === u) continue;
        boss?.model.dispose();
        boss = { unit: u, model: u.grounded ? new GoliathModel(metal) : new SeraphModel(metal) };
        arena.scene.add(boss.model.root);
      } else if (!models.has(u)) {
        const m = u.loadout ? new MechModel(u.loadout, FRAMES[u.loadout.frame].muzzle, metal) : new FunnelModel(metal);
        models.set(u, m);
        arena.scene.add(m.root);
      }
    }
    for (const [u, m] of models) {
      if (units.includes(u)) continue;
      m.dispose();
      models.delete(u);
    }
    if (boss && !units.includes(boss.unit)) {
      boss.model.dispose();
      boss = null;
    }
  }

  function present(e: WorldEvent, b: Battle): void {
    const { player } = b;
    effects.handle(e);
    hud.handle(e, b);
    sound.play(e, player);
    const near = (at: Vector3, reach: number) => Math.max(0, 1 - at.distanceTo(player.pos) / reach);
    switch (e.type) {
      case 'shot':
        if (e.unit.kind === 'boss') boss?.model.kick();
        else models.get(e.unit)?.kick(e.side);
        if (e.unit === player) rig.shake(e.weapon === 'railgun' ? 0.5 : e.weapon === 'bazooka' ? 0.42 : 0.045);
        break;
      case 'hit':
        heat = Math.min(1, heat + e.damage / 9000);
        if (e.unit === player) rig.shake(Math.min(0.6, e.damage / 1100));
        break;
      case 'blast':
        rig.shake(near(e.at, 60) * Math.min(0.5, e.radius / 24));
        break;
      case 'dash':
        if (e.unit === player) {
          rig.punch();
          rig.shake(0.22);
        }
        break;
      case 'land':
        if (e.unit === player) rig.shake(0.3);
        break;
      case 'step':
        if (e.unit === player) rig.shake(0.05);
        break;
      case 'slash':
        if (e.unit === player) rig.shake(0.5);
        break;
      case 'ring':
      case 'ion':
      case 'overdrive':
        rig.shake(0.65);
        break;
      case 'break':
        rig.shake(0.5);
        // A beat of near-stillness sells the impact.
        slow = { scale: 0.08, left: 0.11 };
        break;
      case 'chip':
      case 'shatter': {
        const p = b.world.pillars[e.pillar]!;
        const at = e.type === 'chip' ? arena.strip(e.pillar, e.panels, e.at) : arena.fell(e.pillar);
        effects.crumble(at, new Vector3(p.x, p.height / 2, p.z));
        if (e.type === 'shatter') rig.shake(0.45);
        break;
      }
      case 'death':
        if (e.unit.kind === 'drone') break;
        if (e.unit.kind === 'boss') slow = { scale: 0.22, left: 2.6 };
        else if (b.world.enemiesOf(player).length === 0 || e.unit === player) slow = { scale: 0.3, left: 0.9 };
        break;
      case 'collapse':
        if (e.unit.kind === 'drone') break;
        rig.shake(e.unit.kind === 'boss' ? 1 : 0.6);
        if (e.unit.kind === 'boss') slow = { scale: 0.35, left: 0.8 };
        break;
    }
  }

  function fight(b: Battle, real: number): void {
    slow.left -= real;
    const dt = real * (slow.left > 0 ? slow.scale : 1);
    fightTime += dt;
    heat = Math.max(0, heat - real * 0.06);
    rig.look(input.lookX, input.lookY);
    if (input.take('target')) b.cycleTarget();
    rig.aimAt(b.player, real);
    input.drive(b.player.intent, rig.yaw);
    b.step(dt);
    draw(b, dt, real);
    if (b.finished) {
      const best = record(save, b);
      storeSave(save);
      showResults(b, best);
      setState('results');
    }
  }

  function draw(b: Battle, dt: number, real: number): void {
    const { world, player } = b;
    syncModels(world.units);
    for (const e of world.events) present(e, b);
    world.events.length = 0;
    for (const [u, m] of models) m.update(u, fightTime, dt);
    const brain = b.boss;
    boss?.model.update(boss.unit, brain, fightTime, dt);
    rig.update(player, realTime, real);
    arena.follow(player.pos);
    arena.reveal(rig.camera, player);
    effects.update(world, brain, fightTime, dt);
    hud.update(b, rig.camera, rig.yaw, rig.locked, stage.fps, real);
    sound.update(state === 'fight' ? player : null, rig.camera, heat);
  }

  const fly = new Vector3();
  function photo(real: number): void {
    const { camera } = rig;
    camera.rotation.set(
      Math.max(-1.5, Math.min(1.5, camera.rotation.x - input.lookY)), camera.rotation.y - input.lookX, 0, 'YXZ',
    );
    camera.fov = Math.max(14, Math.min(95, camera.fov + input.wheel * 3));
    camera.updateProjectionMatrix();
    const [side, ahead] = input.move;
    fly.set(side, Number(input.holds('jump')) - Number(input.holds('dash')), -ahead).multiplyScalar(26 * real);
    camera.position.add(fly.applyQuaternion(camera.quaternion));
    camera.position.y = Math.max(0.5, camera.position.y);
    if (battle) arena.reveal(camera, battle.player);
    if (input.take('save')) savePhoto();
  }

  function savePhoto(): void {
    stage.render();
    canvas.toBlob((blob) => {
      if (!blob) return;
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'titan-protocol.png';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    });
  }

  function toggleSound(): void {
    save.muted = sound.toggle();
    storeSave(save);
    $('sound').textContent = save.muted ? 'Sound: off' : 'Sound: on';
  }

  /** Moves through the buttons of the open menu with the gamepad. */
  function padMenu(): void {
    const step = Number(input.take('down')) - Number(input.take('up'));
    const dialog = document.querySelector<HTMLDialogElement>('dialog[open]');
    const root = dialog ?? (state === 'hangar' ? $('hangar') : state === 'paused' ? $('pause') : $('results'));
    const buttons = [...root.querySelectorAll<HTMLButtonElement>('button')];
    const now = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (step !== 0) buttons[(now + step + buttons.length) % buttons.length]?.focus();
    if (input.take('jump')) buttons[Math.max(0, now)]?.click();
    if (input.take('dash')) {
      if (dialog) dialog.close();
      else if (state !== 'hangar') toHangar();
    }
  }

  let last = performance.now();
  function frame(now: number): void {
    requestAnimationFrame(frame);
    const raw = (now - last) / 1000;
    last = now;
    // After a hidden tab or a hiccup the fight goes on from where it was.
    const real = Math.min(raw, 0.05);
    realTime += real;
    input.poll(real);
    if (input.take('mute')) toggleSound();
    if (state === 'hangar') {
      padMenu();
      hangar.update(realTime, real);
      sound.update(null, hangar.camera, 0);
    } else if (state === 'fight') {
      if (input.take('pause')) setState('paused');
      else if (input.take('photo')) setState('photo');
      else fight(battle!, real);
    } else if (state === 'photo') {
      if (input.take('photo') || input.take('pause')) setState('fight');
      else photo(real);
    } else {
      if (state === 'paused' && input.take('pause')) setState('fight');
      else padMenu();
    }
    input.endFrame();
    stage.render();
    if (raw < 0.5) stage.measure(raw);
  }

  function resize(): void {
    rig.camera.aspect = innerWidth / innerHeight;
    rig.camera.updateProjectionMatrix();
    stage.resize();
  }

  addEventListener('resize', resize);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && state === 'fight') setState('paused');
  });
  let locked = false;
  document.addEventListener('pointerlockchange', () => {
    // Escape leaves the pointer lock without reaching the page, so losing the lock means pause.
    if (locked && !document.pointerLockElement && state === 'fight') setState('paused');
    locked = document.pointerLockElement === canvas;
  });
  canvas.addEventListener('click', () => {
    if (!TOUCH && (state === 'fight' || state === 'photo') && !document.pointerLockElement) lockPointer();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (state === 'hangar' && e.buttons) hangar.drag(e.movementX);
  });
  addEventListener('click', () => sound.start(), { once: true });
  addEventListener('keydown', () => sound.start(), { once: true });
  $('sound').addEventListener('click', toggleSound);
  $('sound').textContent = save.muted ? 'Sound: off' : 'Sound: on';
  for (const id of ['open-controls', 'pause-controls']) $(id).addEventListener('click', () => $<HTMLDialogElement>('controls').showModal());
  $('resume').addEventListener('click', () => setState('fight'));
  const again = () => launch({ mode: battle!.mode, rival: battle!.rival, boss: battle!.bossId });
  $('restart').addEventListener('click', again);
  $('again').addEventListener('click', again);
  $('leave').addEventListener('click', toHangar);
  $('to-hangar').addEventListener('click', toHangar);
  $('photo-save').addEventListener('click', savePhoto);
  $('photo-close').addEventListener('click', () => setState('fight'));

  resize();
  stage.warm(arena.scene, rig.camera);
  setState('hangar');
  requestAnimationFrame(frame);
}

// The floor markings are drawn with the page's font, so it has to be there first.
await document.fonts.load('700 20px "Saira Variable"');
if (document.createElement('canvas').getContext('webgl2')) start();
else $('failure').hidden = false;
