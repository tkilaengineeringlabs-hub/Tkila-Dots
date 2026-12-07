import { describe, it, expect } from 'vitest';
import {
  offices,
  furniture,
  iso,
  tileAt,
  findPath,
  cellKey,
} from '../src/client/virtual-office/world';
describe('Virtual Office', () => {
  it('round trips isometric coordinates', () => {
    for (let x = 0; x < 12; x++)
      for (let y = 0; y < 12; y++) {
        const p = iso({ x, y });
        expect(tileAt(p.x, p.y)).toEqual({ x, y });
      }
  });
  it('routes around furniture and rejects inaccessible destinations', () => {
    const blocked = new Set(['1,0', '1,1']);
    const path = findPath({ x: 0, y: 0 }, { x: 2, y: 0 }, blocked);
    expect(path.at(-1)).toEqual({ x: 2, y: 0 });
    expect(path.every((p) => !blocked.has(cellKey(p)))).toBe(true);
    expect(path.length).toBe(6);
    expect(findPath({ x: 0, y: 0 }, { x: 1, y: 0 }, blocked)).toEqual([]);
    expect(findPath({ x: 0, y: 0 }, { x: 12, y: 0 }, blocked)).toEqual([]);
  });
  it('has six distinct valid collision maps and accessible seats', () => {
    expect(new Set(offices.map((o) => JSON.stringify(furniture(o)))).size).toBe(
      6,
    );
    for (const o of offices) {
      const items = furniture(o);
      const blocked = new Set(items.map(cellKey));
      expect(blocked.size).toBe(items.length);
      for (const desk of items.slice(0, 6)) {
        const seat = { x: desk.x, y: desk.y + 1 };
        expect(blocked.has(cellKey(seat))).toBe(false);
        expect(findPath(seat, { x: 5, y: 11 }, blocked).length).toBeGreaterThan(
          0,
        );
      }
    }
  });
});
