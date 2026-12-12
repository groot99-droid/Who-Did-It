// R13.4d (docs/round13/walk-match.md): which area of the index holds your seat. A scene with one area is that area;
// the village, cut into sections that share its coordinates, is the section with a spawn nearest the seat (every
// section's edge has seam arrivals 1.65 m inside it, so the nearest spawn falls in the section the seat stands in).
import type { IndexArea, WalkIndex } from '../areas';

export function areaForSeat(index: WalkIndex, sceneId: string, x: number, z: number): IndexArea | null {
  const areas = index.areas.filter((a) => a.scene === sceneId);
  if (areas.length <= 1) return areas[0] ?? null;
  let best: IndexArea | null = null;
  let bestD = Infinity;
  for (const a of areas)
    for (const s of a.spawns) {
      if (!s.position) continue;
      const d = (s.position[0] - x) ** 2 + (s.position[2] - z) ** 2;
      if (d < bestD) {
        bestD = d;
        best = a;
      }
    }
  return best ?? areas[0]!;
}
