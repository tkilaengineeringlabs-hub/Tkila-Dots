export const characters = [
  'YEVRA',
  'LOBO',
  'TESLA',
  'ALBERT',
  'CURIE',
  'EDISON',
] as const;
export type Cell = { x: number; y: number };
export type Furnishing = Cell & { kind: string };
export const offices = [
  {
    id: 'classic',
    name: 'Classic Office',
    color: '#bca8b6',
    furniture: 'desk',
  },
  { id: 'cyber', name: 'Cyber Office', color: '#787bc8', furniture: 'desk' },
  { id: 'science', name: 'Science Lab', color: '#84bcba', furniture: 'lab' },
  {
    id: 'engineering',
    name: 'Engineering Lab',
    color: '#bca378',
    furniture: 'lab',
  },
  {
    id: 'executive',
    name: 'Executive Office',
    color: '#9c859f',
    furniture: 'desk',
  },
  {
    id: 'creative',
    name: 'Creative Studio',
    color: '#c8999f',
    furniture: 'desk',
  },
] as const;
export type Office = (typeof offices)[number];
export function furniture(office: Office): Furnishing[] {
  const index = offices.indexOf(office);
  const desks = Array.from({ length: 6 }, (_, i) => ({
    x: 2 + (i % 3) * 3,
    y: 3 + Math.floor(i / 3) * 4,
    kind: office.furniture,
  }));
  return [
    ...desks.map((d) => ({
      ...d,
      x: index % 2 ? 10 - d.x : d.x,
      y: index === 4 ? d.y + 1 : d.y,
    })),
    { x: 1, y: 1, kind: 'plant' },
    { x: 10, y: 1, kind: 'plant' },
    { x: 4 + (index % 3), y: 0, kind: 'board' },
    { x: 8, y: 0, kind: 'shelf' },
    { x: index % 2 ? 1 : 10, y: 10, kind: 'sofa' },
    { x: index % 2 ? 2 : 9, y: 10, kind: index > 1 ? 'lab' : 'plant' },
  ];
}
export const iso = ({ x, y }: Cell) => ({ x: (x - y) * 32, y: (x + y) * 16 });
export function tileAt(x: number, y: number): Cell {
  return { x: Math.round(x / 64 + y / 32), y: Math.round(y / 32 - x / 64) };
}
export const cellKey = (p: Cell) => `${p.x},${p.y}`;
export function findPath(start: Cell, end: Cell, blocked: Set<string>): Cell[] {
  const valid = (p: Cell) =>
    p.x >= 0 && p.y >= 0 && p.x < 12 && p.y < 12 && !blocked.has(cellKey(p));
  if (!valid(end)) return [];
  const open = [{ ...start, g: 0, path: [] as Cell[] }];
  const best = new Map<string, number>();
  while (open.length) {
    open.sort(
      (a, b) =>
        a.g +
        Math.abs(a.x - end.x) +
        Math.abs(a.y - end.y) -
        b.g -
        Math.abs(b.x - end.x) -
        Math.abs(b.y - end.y),
    );
    const current = open.shift()!;
    if (cellKey(current) === cellKey(end)) return current.path;
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const p = { x: current.x + dx, y: current.y + dy };
      const g = current.g + 1;
      if (!valid(p) || (best.get(cellKey(p)) ?? Infinity) <= g) continue;
      best.set(cellKey(p), g);
      open.push({ ...p, g, path: [...current.path, p] });
    }
  }
  return [];
}
