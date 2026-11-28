import { LayoutMode, NodePosition, PositionMap, RelationEdge, TableNode, TracedPath } from '../types/schema';

interface SchemaWasmExports {
  memory: WebAssembly.Memory;
  resolve_overlaps: (nodeCount: number, nodesPtr: number, padding: number, passes: number) => void;
  step_force_layout: (
    nodeCount: number,
    edgeCount: number,
    nodesPtr: number,
    edgesPtr: number,
    iterations: number,
    repulsion: number,
    springLen: number,
    springK: number,
    damping: number
  ) => void;
  bfs_shortest_path: (
    nodeCount: number,
    adjOffsetsPtr: number,
    adjTargetsPtr: number,
    startNode: number,
    endNode: number,
    queuePtr: number,
    parentPtr: number,
    visitedPtr: number
  ) => number;
}

let wasmInstancePromise: Promise<SchemaWasmExports | null> | null = null;
let wasmLoaded = false;

export function isWasmReady(): boolean {
  return wasmLoaded;
}

export async function initGraphWasm(): Promise<SchemaWasmExports | null> {
  if (wasmInstancePromise) return wasmInstancePromise;

  wasmInstancePromise = (async () => {
    try {
      const response = await fetch(import.meta.env.BASE_URL + 'wasm/schema_layout.wasm');
      if (!response.ok) return null;

      let instantiated: WebAssembly.WebAssemblyInstantiatedSource;
      if (typeof WebAssembly.instantiateStreaming === 'function') {
        try {
          instantiated = await WebAssembly.instantiateStreaming(response.clone());
        } catch {
          const buf = await response.arrayBuffer();
          instantiated = await WebAssembly.instantiate(buf);
        }
      } else {
        const buf = await response.arrayBuffer();
        instantiated = await WebAssembly.instantiate(buf);
      }

      const exports = instantiated.instance.exports as unknown as SchemaWasmExports;
      if (exports && exports.memory && typeof exports.resolve_overlaps === 'function') {
        wasmLoaded = true;
        return exports;
      }
      return null;
    } catch {
      return null;
    }
  })();

  return wasmInstancePromise;
}

export const TABLE_CARD_WIDTH = 264;
export const TABLE_HEADER_HEIGHT = 44;
export const TABLE_ROW_HEIGHT = 27;
export const TABLE_FOOTER_PADDING = 8;

export function estimateTableDimensions(table: TableNode): { width: number; height: number } {
  const longestCol = table.columns.reduce((max, c) => {
    const len = c.name.length + c.type.length;
    return len > max ? len : max;
  }, table.name.length + (table.schema ? table.schema.length + 1 : 0));

  const width = Math.min(340, Math.max(TABLE_CARD_WIDTH, 160 + longestCol * 5.2));
  const rowCount = Math.max(1, table.columns.length);
  const height = TABLE_HEADER_HEIGHT + rowCount * TABLE_ROW_HEIGHT + TABLE_FOOTER_PADDING;
  return { width: Math.round(width), height: Math.round(height) };
}

function resolveOverlapsJS(nodes: Float32Array, nodeCount: number, padding: number, passes: number): void {
  for (let p = 0; p < passes; p++) {
    for (let i = 0; i < nodeCount - 1; i++) {
      const pi = i * 6;
      const w1 = nodes[pi + 4];
      const h1 = nodes[pi + 5];
      for (let j = i + 1; j < nodeCount; j++) {
        const pj = j * 6;
        const w2 = nodes[pj + 4];
        const h2 = nodes[pj + 5];
        const dx = nodes[pj] + w2 * 0.5 - (nodes[pi] + w1 * 0.5);
        const dy = nodes[pj + 1] + h2 * 0.5 - (nodes[pi + 1] + h1 * 0.5);
        const ox = (w1 + w2) * 0.5 + padding - Math.abs(dx);
        const oy = (h1 + h2) * 0.5 + padding - Math.abs(dy);
        if (ox > 0 && oy > 0) {
          if (ox < oy) {
            const push = ox * 0.51;
            if (dx >= 0) {
              nodes[pi] -= push;
              nodes[pj] += push;
            } else {
              nodes[pi] += push;
              nodes[pj] -= push;
            }
          } else {
            const push = oy * 0.51;
            if (dy >= 0) {
              nodes[pi + 1] -= push;
              nodes[pj + 1] += push;
            } else {
              nodes[pi + 1] += push;
              nodes[pj + 1] -= push;
            }
          }
        }
      }
    }
  }
}

function buildAdjacency(tables: TableNode[], edges: RelationEdge[]) {
  const indexById = new Map<string, number>();
  tables.forEach((t, idx) => indexById.set(t.id, idx));

  const outEdges = new Map<number, number[]>();
  const inDegree = new Int32Array(tables.length);
  const undirected = Array.from({ length: tables.length }, () => new Set<number>());

  for (const e of edges) {
    const s = indexById.get(e.sourceTable);
    const t = indexById.get(e.targetTable);
    if (s === undefined || t === undefined || s === t) continue;
    undirected[s].add(t);
    undirected[t].add(s);
    // Target is parent/referenced table, source is child referencing it
    if (!outEdges.has(t)) outEdges.set(t, []);
    outEdges.get(t)!.push(s);
    inDegree[s]++;
  }

  return { indexById, outEdges, inDegree, undirected };
}

function seedHierarchicalPositions(
  tables: TableNode[],
  edges: RelationEdge[]
): NodePosition[] {
  const { outEdges, inDegree } = buildAdjacency(tables, edges);
  const n = tables.length;
  const ranks = new Int32Array(n);
  const deg = new Int32Array(inDegree);

  const queue: number[] = [];
  for (let i = 0; i < n; i++) {
    if (deg[i] === 0) queue.push(i);
  }

  let visitedCount = 0;
  let head = 0;
  while (head < queue.length) {
    const u = queue[head++];
    visitedCount++;
    const children = outEdges.get(u) || [];
    for (const v of children) {
      if (ranks[u] + 1 > ranks[v]) {
        ranks[v] = ranks[u] + 1;
      }
      deg[v]--;
      if (deg[v] === 0) queue.push(v);
    }
  }

  // Handle cycles cleanly if any remain
  if (visitedCount < n) {
    for (let i = 0; i < n; i++) {
      if (deg[i] > 0) {
        const children = outEdges.get(i) || [];
        for (const v of children) {
          if (ranks[v] <= ranks[i]) ranks[v] = Math.min(n - 1, ranks[i] + 1);
        }
      }
    }
  }

  // Group into rank columns
  const layers = new Map<number, number[]>();
  let maxRank = 0;
  for (let i = 0; i < n; i++) {
    const r = ranks[i];
    if (r > maxRank) maxRank = r;
    if (!layers.has(r)) layers.set(r, []);
    layers.get(r)!.push(i);
  }

  // Sort nodes within each layer by degree/name for tidy visual ordering
  const dims = tables.map(estimateTableDimensions);
  const positions: NodePosition[] = new Array(n);

  let currentX = 80;
  const colGap = 130;
  const rowGap = 52;

  for (let r = 0; r <= maxRank; r++) {
    const indices = layers.get(r) || [];
    if (indices.length === 0) continue;

    // Sort by total height descending or name so tall hubs sit comfortably
    indices.sort((a, b) => tables[a].name.localeCompare(tables[b].name));

    let maxColWidth = 0;
    let totalHeight = 0;
    for (const idx of indices) {
      maxColWidth = Math.max(maxColWidth, dims[idx].width);
      totalHeight += dims[idx].height;
    }
    totalHeight += Math.max(0, indices.length - 1) * rowGap;

    let currentY = Math.max(60, 320 - totalHeight * 0.5);
    for (const idx of indices) {
      positions[idx] = {
        x: currentX,
        y: currentY,
        width: dims[idx].width,
        height: dims[idx].height,
      };
      currentY += dims[idx].height + rowGap;
    }
    currentX += maxColWidth + colGap;
  }

  return positions;
}

function seedClusteredPositions(tables: TableNode[]): NodePosition[] {
  const groups = new Map<string, number[]>();
  tables.forEach((t, idx) => {
    const key = t.schema || 'default';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(idx);
  });

  const dims = tables.map(estimateTableDimensions);
  const positions: NodePosition[] = new Array(tables.length);

  const clusterEntries = Array.from(groups.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  let clusterX = 80;
  let clusterY = 80;
  let rowMaxHeight = 0;
  const maxClusterRowWidth = 1400;

  for (const [, indices] of clusterEntries) {
    const cols = Math.max(1, Math.ceil(Math.sqrt(indices.length)));
    let localX = 0;
    let localY = 0;
    let colIdx = 0;
    let lineMaxH = 0;
    let clusterWidth = 0;
    let clusterHeight = 0;

    for (const idx of indices) {
      const d = dims[idx];
      positions[idx] = {
        x: clusterX + localX,
        y: clusterY + localY,
        width: d.width,
        height: d.height,
      };
      localX += d.width + 64;
      lineMaxH = Math.max(lineMaxH, d.height);
      clusterWidth = Math.max(clusterWidth, localX);
      colIdx++;
      if (colIdx >= cols) {
        colIdx = 0;
        localX = 0;
        localY += lineMaxH + 48;
        clusterHeight = Math.max(clusterHeight, localY);
        lineMaxH = 0;
      }
    }
    clusterHeight = Math.max(clusterHeight, localY + lineMaxH);
    rowMaxHeight = Math.max(rowMaxHeight, clusterHeight);
    clusterX += clusterWidth + 100;

    if (clusterX > maxClusterRowWidth) {
      clusterX = 80;
      clusterY += rowMaxHeight + 100;
      rowMaxHeight = 0;
    }
  }

  return positions;
}

export async function computeLayoutWithWasm(
  tables: TableNode[],
  edges: RelationEdge[],
  mode: LayoutMode
): Promise<PositionMap> {
  const result: PositionMap = {};
  if (tables.length === 0) return result;

  const wasm = await initGraphWasm();
  const n = tables.length;

  let seeded: NodePosition[];
  if (mode === 'clustered') {
    seeded = seedClusteredPositions(tables);
  } else {
    seeded = seedHierarchicalPositions(tables, edges);
  }

  // Ensure WASM linear memory is big enough
  const nodesBytes = n * 24;
  const edgePairs: [number, number][] = [];
  const indexById = new Map<string, number>();
  tables.forEach((t, idx) => indexById.set(t.id, idx));
  for (const e of edges) {
    const s = indexById.get(e.sourceTable);
    const t = indexById.get(e.targetTable);
    if (s !== undefined && t !== undefined && s !== t) {
      edgePairs.push([s, t]);
    }
  }

  const nodesPtr = 0;
  const edgesPtr = Math.ceil(nodesBytes / 8) * 8 + 64;
  const totalBytesNeeded = edgesPtr + edgePairs.length * 8 + 256;

  if (wasm) {
    const curPages = wasm.memory.buffer.byteLength / 65536;
    const neededPages = Math.ceil(totalBytesNeeded / 65536);
    if (neededPages > curPages) {
      try {
        wasm.memory.grow(neededPages - curPages);
      } catch {
        // Ignore if at max pages
      }
    }

    const f32 = new Float32Array(wasm.memory.buffer, nodesPtr, n * 6);
    for (let i = 0; i < n; i++) {
      const p = seeded[i];
      f32[i * 6 + 0] = p.x;
      f32[i * 6 + 1] = p.y;
      f32[i * 6 + 2] = 0;
      f32[i * 6 + 3] = 0;
      f32[i * 6 + 4] = p.width;
      f32[i * 6 + 5] = p.height;
    }

    if (mode === 'force' && n > 1) {
      const e32 = new Int32Array(wasm.memory.buffer, edgesPtr, edgePairs.length * 2);
      for (let e = 0; e < edgePairs.length; e++) {
        e32[e * 2] = edgePairs[e][0];
        e32[e * 2 + 1] = edgePairs[e][1];
      }
      wasm.step_force_layout(
        n,
        edgePairs.length,
        nodesPtr,
        edgesPtr,
        85,
        240000.0,
        360.0,
        0.035,
        0.82
      );
    }

    wasm.resolve_overlaps(n, nodesPtr, 44.0, mode === 'force' ? 14 : 6);

    const out = new Float32Array(wasm.memory.buffer, nodesPtr, n * 6);
    for (let i = 0; i < n; i++) {
      result[tables[i].id] = {
        x: Math.round(out[i * 6 + 0]),
        y: Math.round(out[i * 6 + 1]),
        width: seeded[i].width,
        height: seeded[i].height,
      };
    }
  } else {
    const f32 = new Float32Array(n * 6);
    for (let i = 0; i < n; i++) {
      const p = seeded[i];
      f32[i * 6 + 0] = p.x;
      f32[i * 6 + 1] = p.y;
      f32[i * 6 + 4] = p.width;
      f32[i * 6 + 5] = p.height;
    }
    resolveOverlapsJS(f32, n, 44.0, 6);
    for (let i = 0; i < n; i++) {
      result[tables[i].id] = {
        x: Math.round(f32[i * 6 + 0]),
        y: Math.round(f32[i * 6 + 1]),
        width: seeded[i].width,
        height: seeded[i].height,
      };
    }
  }

  // Normalize top-left origin padding so canvas starts cleanly near (60, 60)
  let minX = Infinity;
  let minY = Infinity;
  for (const id of Object.keys(result)) {
    minX = Math.min(minX, result[id].x);
    minY = Math.min(minY, result[id].y);
  }
  if (Number.isFinite(minX) && Number.isFinite(minY)) {
    const shiftX = 80 - minX;
    const shiftY = 80 - minY;
    for (const id of Object.keys(result)) {
      result[id].x += shiftX;
      result[id].y += shiftY;
    }
  }

  return result;
}

export async function traceShortestPathWithWasm(
  tables: TableNode[],
  edges: RelationEdge[],
  startId: string,
  endId: string
): Promise<TracedPath | null> {
  const { indexById, undirected } = buildAdjacency(tables, edges);
  const startIdx = indexById.get(startId);
  const endIdx = indexById.get(endId);
  if (startIdx === undefined || endIdx === undefined) return null;

  const n = tables.length;
  const offsets = new Int32Array(n + 1);
  const targetsList: number[] = [];
  for (let i = 0; i < n; i++) {
    offsets[i] = targetsList.length;
    for (const nbr of undirected[i]) {
      targetsList.push(nbr);
    }
  }
  offsets[n] = targetsList.length;
  const targets = new Int32Array(targetsList);

  const wasm = await initGraphWasm();
  const parent = new Int32Array(n).fill(-1);
  let found = 0;

  if (wasm) {
    const basePtr = 4096;
    const offsetsPtr = basePtr;
    const targetsPtr = offsetsPtr + (n + 1) * 4;
    const queuePtr = targetsPtr + Math.max(4, targets.length * 4);
    const parentPtr = queuePtr + n * 4;
    const visitedPtr = parentPtr + n * 4;

    new Int32Array(wasm.memory.buffer, offsetsPtr, n + 1).set(offsets);
    if (targets.length > 0) {
      new Int32Array(wasm.memory.buffer, targetsPtr, targets.length).set(targets);
    }

    found = wasm.bfs_shortest_path(
      n,
      offsetsPtr,
      targetsPtr,
      startIdx,
      endIdx,
      queuePtr,
      parentPtr,
      visitedPtr
    );
    parent.set(new Int32Array(wasm.memory.buffer, parentPtr, n));
  } else {
    const visited = new Uint8Array(n);
    const queue: number[] = [startIdx];
    visited[startIdx] = 1;
    let head = 0;
    while (head < queue.length) {
      const cur = queue[head++];
      if (cur === endIdx) {
        found = 1;
        break;
      }
      for (let e = offsets[cur]; e < offsets[cur + 1]; e++) {
        const nbr = targets[e];
        if (!visited[nbr]) {
          visited[nbr] = 1;
          parent[nbr] = cur;
          queue.push(nbr);
        }
      }
    }
  }

  if (!found) return null;

  const tableIndices: number[] = [];
  let cur = endIdx;
  while (cur !== -1) {
    tableIndices.push(cur);
    if (cur === startIdx) break;
    cur = parent[cur];
  }
  tableIndices.reverse();

  const tableIds = tableIndices.map((i) => tables[i].id);
  const edgeIds: string[] = [];
  const joinClauses: string[] = [];

  const tableMap = new Map(tables.map((t) => [t.id, t]));
  const firstTable = tableMap.get(tableIds[0])!;
  const firstLabel = firstTable.schema && firstTable.schema !== 'public' ? `${firstTable.schema}.${firstTable.name}` : firstTable.name;

  for (let i = 0; i < tableIds.length - 1; i++) {
    const a = tableIds[i];
    const b = tableIds[i + 1];
    const matchingEdge = edges.find(
      (e) => (e.sourceTable === a && e.targetTable === b) || (e.sourceTable === b && e.targetTable === a)
    );
    if (matchingEdge) {
      edgeIds.push(matchingEdge.id);
      const nextTable = tableMap.get(b)!;
      const nextLabel = nextTable.schema && nextTable.schema !== 'public' ? `${nextTable.schema}.${nextTable.name}` : nextTable.name;
      const leftCol =
        matchingEdge.sourceTable === a
          ? `${tableMap.get(a)!.name}.${matchingEdge.sourceColumn}`
          : `${tableMap.get(a)!.name}.${matchingEdge.targetColumn}`;
      const rightCol =
        matchingEdge.targetTable === b
          ? `${nextTable.name}.${matchingEdge.targetColumn}`
          : `${nextTable.name}.${matchingEdge.sourceColumn}`;
      joinClauses.push(`INNER JOIN ${nextLabel}\n  ON ${leftCol} = ${rightCol}`);
    }
  }

  const sqlSnippet =
    tableIds.length === 1
      ? `SELECT *\nFROM ${firstLabel};`
      : `SELECT *\nFROM ${firstLabel}\n${joinClauses.join('\n')};`;

  return { tableIds, edgeIds, sqlSnippet };
}
