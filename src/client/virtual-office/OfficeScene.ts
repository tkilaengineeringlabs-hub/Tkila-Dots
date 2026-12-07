import Phaser from 'phaser';
import {
  characters,
  furniture,
  iso,
  tileAt,
  findPath,
  cellKey,
  type Cell,
  type Office,
} from './world';
export class OfficeScene extends Phaser.Scene {
  private actors: Phaser.GameObjects.Sprite[] = [];
  private positions: Cell[] = [];
  private labels: Phaser.GameObjects.Text[] = [];
  private selected = -1;
  private bubbles: Phaser.GameObjects.Text[] = [];
  private moving = new Set<number>();
  private states: string[] = [];
  private room?: Office;
  constructor(
    private office: Office,
    private onSelect: (index: number) => void,
    initialStates: string[] = [],
  ) {
    super('office');
    this.states = initialStates;
  }
  preload() {
    for (const name of characters)
      this.load.spritesheet(name, `/virtual-office/${name.toLowerCase()}.png`, {
        frameWidth: 32,
        frameHeight: 48,
      });
    for (const name of [
      'tile',
      'desk',
      'lab',
      'plant',
      'board',
      'shelf',
      'sofa',
      'chair',
    ])
      this.load.image(name, `/virtual-office/${name}.png`);
  }
  create() {
    for (const name of characters)
      for (let d = 0; d < 4; d++)
        for (const [state, frames] of Object.entries({
          stand: [0, 1],
          walk: [1, 2, 3, 4],
          sit: [5],
          work: [6, 7],
          talk: [8, 9],
        })) {
          this.anims.create({
            key: `${name}-${state}-${d}`,
            frames: frames.map((f) => ({ key: name, frame: d * 10 + f })),
            frameRate: state === 'walk' ? 8 : 3,
            repeat: -1,
          });
        }
    this.build(this.office);
    this.select(0);
    const camera = this.cameras.main;
    camera.centerOn(0, 190);
    camera.setZoom(1.1);
    this.input.on('wheel', (_p: unknown, _o: unknown, _x: number, y: number) =>
      this.zoom(y > 0 ? -0.1 : 0.1),
    );
    this.input.on('pointermove', (p: Phaser.Input.Pointer) => {
      if (p.isDown && p.getDistance() > 6) {
        camera.scrollX -= (p.x - p.prevPosition.x) / camera.zoom;
        camera.scrollY -= (p.y - p.prevPosition.y) / camera.zoom;
      }
    });
    this.input.on(
      'pointerup',
      (p: Phaser.Input.Pointer, objects: unknown[]) => {
        if (
          p.getDistance() > 6 ||
          objects.length ||
          this.selected < 0 ||
          this.moving.has(this.selected)
        )
          return;
        const point = camera.getWorldPoint(p.x, p.y);
        this.move(this.selected, tileAt(point.x, point.y - 16));
      },
    );
  }
  build(office: Office) {
    this.tweens.killAll();
    this.moving.clear();
    this.children.removeAll(true);
    this.actors = [];
    this.labels = [];
    this.bubbles = [];
    this.positions = [];
    this.room = office;
    this.cameras.main.setBackgroundColor('#242436');
    for (let y = 0; y < 12; y++)
      for (let x = 0; x < 12; x++) {
        const p = iso({ x, y });
        this.add
          .image(p.x, p.y, 'tile')
          .setOrigin(0.5, 0)
          .setTint(Phaser.Display.Color.HexStringToColor(office.color).color)
          .setDepth(-100);
      }
    for (const item of furniture(office)) {
      const p = iso(item);
      this.add
        .image(p.x, p.y + 16, item.kind)
        .setOrigin(0.5, 1)
        .setDepth(p.y);
    }
    characters.forEach((name, i) => {
      const desk = furniture(office)[i];
      const cell = { x: desk.x, y: desk.y + 1 };
      const p = iso(cell);
      this.positions.push(cell);
      this.add
        .image(p.x, p.y + 24, 'chair')
        .setOrigin(0.5, 1)
        .setDepth(p.y);
      const actor = this.add
        .sprite(p.x, p.y + 16, name)
        .setOrigin(0.5, 1)
        .setScale(1.5)
        .setDepth(p.y + 1)
        .setInteractive({ useHandCursor: true });
      actor.on('pointerup', (pointer: Phaser.Input.Pointer) => {
        if (pointer.getDistance() < 6) {
          this.select(i);
          this.onSelect(i);
        }
      });
      this.actors.push(actor);
      this.labels.push(
        this.add
          .text(p.x, p.y + 23, name, {
            fontFamily: 'monospace',
            fontSize: '10px',
            color: '#ffffff',
            backgroundColor: '#292938',
            padding: { x: 4, y: 3 },
          })
          .setOrigin(0.5, 0)
          .setDepth(1000),
      );
      this.bubbles.push(
        this.add
          .text(p.x, p.y - 65, '...', {
            fontFamily: 'monospace',
            fontSize: '12px',
            color: '#292635',
            backgroundColor: '#f8f1df',
            padding: { x: 6, y: 4 },
          })
          .setOrigin(0.5, 1)
          .setDepth(1001)
          .setVisible(false),
      );
      actor.play(`${name}-stand-0`);
    });
    this.sync(this.states);
  }
  select(index: number) {
    this.selected = index;
    this.actors.forEach((actor, i) =>
      actor.setTint(i === index ? 0xffe1a5 : 0xffffff),
    );
  }
  update() {
    this.bubbles.forEach((bubble, i) =>
      bubble.setPosition(this.actors[i].x, this.actors[i].y - 75),
    );
  }
  zoom(delta: number) {
    const c = this.cameras.main;
    c.setZoom(Phaser.Math.Clamp(c.zoom + delta, 0.5, 2.5));
  }
  sync(states: string[]) {
    this.states = states;
    this.actors.forEach((actor, i) => {
      this.bubbles[i]
        ?.setVisible(states[i] === 'talk' || states[i] === 'work')
        .setText(states[i] === 'talk' ? '!' : '...');
      if (!this.moving.has(i))
        actor.play(`${characters[i]}-${states[i] ?? 'stand'}-0`, true);
    });
  }
  private move(i: number, end: Cell) {
    if (!this.room) return;
    const blocked = new Set(furniture(this.room).map(cellKey));
    this.positions.forEach((p, j) => {
      if (j !== i) blocked.add(cellKey(p));
    });
    const path = findPath(this.positions[i], end, blocked);
    if (!path.length) return;
    this.moving.add(i);
    const next = () => {
      const cell = path.shift();
      if (!cell) {
        this.moving.delete(i);
        this.sync(this.states);
        return;
      }
      const previous = this.positions[i];
      const direction =
        cell.x > previous.x
          ? 0
          : cell.x < previous.x
            ? 2
            : cell.y > previous.y
              ? 1
              : 3;
      this.actors[i].play(`${characters[i]}-walk-${direction}`, true);
      const p = iso(cell);
      this.tweens.add({
        targets: this.actors[i],
        x: p.x,
        y: p.y + 16,
        duration: 230,
        onUpdate: () => {
          this.actors[i].setDepth(this.actors[i].y);
          this.labels[i].setPosition(this.actors[i].x, this.actors[i].y + 7);
        },
        onComplete: () => {
          this.positions[i] = cell;
          next();
        },
      });
    };
    next();
  }
}
