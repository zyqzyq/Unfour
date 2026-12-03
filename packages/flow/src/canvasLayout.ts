import type { Edge, XYPosition } from "@xyflow/react";

export type CanvasLayout = Record<string, XYPosition>;

// The domain guarantees forward links. An incomplete link in a draft should
// still leave every card on screen while its target is being edited.
export function arrangeCanvas(ids: string[], edges: Edge[], pinned: CanvasLayout): CanvasLayout {
  const indices = new Map(ids.map((id, index) => [id, index]));
  const outgoing = ids.map(() => new Map<string, number>());
  for (const edge of edges) {
    const source = indices.get(edge.source);
    const target = indices.get(edge.target);
    if (source !== undefined && target !== undefined && target > source) {
      outgoing[source].set(edge.sourceHandle ?? "next", target);
    }
  }

  // Longest-path columns put each join strictly after both of its arms.
  const columns = ids.map(() => 0);
  outgoing.forEach((ports, source) => {
    for (const target of ports.values()) columns[target] = Math.max(columns[target], columns[source] + 1);
  });

  const rows = ids.map(() => 0);
  const reachable = ids.map((_, index) => new Set([index]));
  for (let source = ids.length - 1; source >= 0; source--) {
    const ports = outgoing[source];
    for (const target of ports.values()) {
      for (const node of reachable[target]) reachable[source].add(node);
    }
    const upper = ports.get("true");
    const lower = ports.get("false");
    if (upper === undefined || lower === undefined || upper === lower) continue;
    // Keep shared successors on the parent lane. Working from right to left
    // makes room for the full height of nested branches already laid out.
    const above = [...reachable[upper]].filter((node) => !reachable[lower].has(node));
    const below = [...reachable[lower]].filter((node) => !reachable[upper].has(node));
    const up = 0.5 + Math.max(0, ...above.map((node) => rows[node]));
    const down = 0.5 - Math.min(0, ...below.map((node) => rows[node]));
    for (const node of above) rows[node] -= up;
    for (const node of below) rows[node] += down;
  }

  const positions = new Map(Object.entries(pinned).filter(([id]) => indices.has(id)));
  const card = (id: string, point: XYPosition) => {
    const virtual = id === ids[0] || id === ids[ids.length - 1];
    return { ...point, width: virtual ? 152 : 204, height: virtual ? 60 : 144 };
  };
  const occupied = [...positions].map(([id, point]) => card(id, point));
  const bottomRow = Math.max(...rows) + 1;
  ids.forEach((id, index) => {
    if (positions.has(id)) return;
    const column = columns[index];
    const row = reachable[0].has(index) ? rows[index] : rows[index] + bottomRow;
    const x = column === 0 ? 0 : 216 + (column - 1) * 280;
    const virtual = index === 0 || index === ids.length - 1;
    const bounds = card(id, { x, y: row * 208 + (virtual ? 24 : 0) });
    // A hand-placed card can occupy another lane or column. Only move the
    // automatic card, leaving a gutter for the ports and edge controls.
    const direction = row < 0 ? -1 : 1;
    while (occupied.some((p) => p.x < x + bounds.width + 16 && p.x + p.width + 16 > x &&
      p.y < bounds.y + bounds.height + 16 && p.y + p.height + 16 > bounds.y)) bounds.y += direction * 208;
    positions.set(id, { x, y: bounds.y });
    occupied.push(bounds);
  });
  return Object.fromEntries(positions);
}

export function readPinnedLayout(key: string | null): CanvasLayout {
  if (!key) return {};
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "{}") as CanvasLayout;
    return Object.fromEntries(Object.entries(saved).filter(([, point]) => Number.isFinite(point?.x) && Number.isFinite(point?.y)));
  } catch {
    return {};
  }
}
