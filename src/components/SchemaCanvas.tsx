import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  GitCommitHorizontal,
  Layers,
  Maximize2,
  Minus,
  Network,
  Plus,
  Route,
  Sparkles,
} from 'lucide-react';
import {
  LayoutMode,
  PositionMap,
  RelationEdge,
  TableNode,
  TracedPath,
} from '../types/schema';
import { RawSqlFile, readSqlFilesFromDataTransfer } from '../utils/folderReader';
import { TABLE_HEADER_HEIGHT, TABLE_ROW_HEIGHT } from '../wasm/graphEngine';

interface Viewport {
  x: number;
  y: number;
  zoom: number;
}

interface SchemaCanvasProps {
  tables: TableNode[];
  edges: RelationEdge[];
  positions: PositionMap;
  onMoveTable: (tableId: string, x: number, y: number) => void;
  layoutMode: LayoutMode;
  onChangeLayoutMode: (mode: LayoutMode) => void;
  showInferred: boolean;
  onToggleShowInferred: () => void;
  selectedTableId: string | null;
  selectedEdgeId: string | null;
  onSelectTable: (tableId: string | null) => void;
  onSelectEdge: (edgeId: string | null) => void;
  traceMode: boolean;
  onToggleTraceMode: () => void;
  traceStartId: string | null;
  tracedPath: TracedPath | null;
  focusRequest: { tableId: string; nonce: number } | null;
  fitRequestNonce: number;
  onLoadSample: () => void;
  scopeBanner?: { label: string; onReset: () => void } | null;
  onDropFolderFiles?: (files: RawSqlFile[]) => void;
}

interface EdgeGeometry {
  edge: RelationEdge;
  path: string;
  labelX: number;
  labelY: number;
  sx: number;
  sy: number;
  tx: number;
  ty: number;
  exitRight: boolean;
  enterLeft: boolean;
}

export const SchemaCanvas: React.FC<SchemaCanvasProps> = ({
  tables,
  edges,
  positions,
  onMoveTable,
  layoutMode,
  onChangeLayoutMode,
  showInferred,
  onToggleShowInferred,
  selectedTableId,
  selectedEdgeId,
  onSelectTable,
  onSelectEdge,
  traceMode,
  onToggleTraceMode,
  traceStartId,
  tracedPath,
  focusRequest,
  fitRequestNonce,
  onLoadSample,
  scopeBanner,
  onDropFolderFiles,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState<Viewport>({ x: 40, y: 40, zoom: 0.92 });
  const [containerSize, setContainerSize] = useState({ width: 960, height: 680 });

  const [hoveredTableId, setHoveredTableId] = useState<string | null>(null);
  const [hoveredColumn, setHoveredColumn] = useState<{ tableId: string; column: string } | null>(null);
  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | null>(null);
  const [isDroppingFolder, setIsDroppingFolder] = useState(false);

  const dragRef = useRef<
    | { type: 'pan'; startX: number; startY: number; origX: number; origY: number }
    | { type: 'node'; tableId: string; startX: number; startY: number; origX: number; origY: number; moved: boolean }
    | null
  >(null);

  // Measure container cleanly
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setContainerSize({
          width: entry.contentRect.width,
          height: entry.contentRect.height,
        });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const visibleEdges = useMemo(
    () => (showInferred ? edges : edges.filter((e) => e.kind !== 'inferred_fk')),
    [edges, showInferred]
  );

  const tableMap = useMemo(() => new Map(tables.map((t) => [t.id, t])), [tables]);

  const fitToScreen = useCallback(() => {
    if (tables.length === 0) return;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    for (const t of tables) {
      const p = positions[t.id];
      if (!p) continue;
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x + p.width);
      maxY = Math.max(maxY, p.y + p.height);
    }
    if (!Number.isFinite(minX)) return;

    const boundsW = Math.max(200, maxX - minX);
    const boundsH = Math.max(200, maxY - minY);
    const pad = 72;
    const availW = Math.max(300, containerSize.width - pad * 2);
    const availH = Math.max(240, containerSize.height - pad * 2 - 56);
    const nextZoom = Math.min(1.15, Math.max(0.28, Math.min(availW / boundsW, availH / boundsH)));

    const centerX = (minX + maxX) * 0.5;
    const centerY = (minY + maxY) * 0.5;
    setViewport({
      zoom: nextZoom,
      x: containerSize.width * 0.5 - centerX * nextZoom,
      y: (containerSize.height - 40) * 0.5 - centerY * nextZoom,
    });
  }, [tables, positions, containerSize]);

  // Fit on explicit fit request or initial table load
  useEffect(() => {
    fitToScreen();
  }, [fitRequestNonce]);

  // Smooth pan to focused table
  useEffect(() => {
    if (!focusRequest) return;
    const pos = positions[focusRequest.tableId];
    if (!pos) return;
    const targetZoom = Math.max(viewport.zoom, 0.9);
    const cx = pos.x + pos.width * 0.5;
    const cy = pos.y + pos.height * 0.5;
    setViewport({
      zoom: targetZoom,
      x: containerSize.width * 0.5 - cx * targetZoom,
      y: containerSize.height * 0.5 - cy * targetZoom,
    });
  }, [focusRequest]);

  // Compute exact column-port cubic Bezier paths & crow's foot coordinates
  const edgeGeometries = useMemo<EdgeGeometry[]>(() => {
    const geoms: EdgeGeometry[] = [];

    for (const edge of visibleEdges) {
      const sp = positions[edge.sourceTable];
      const tp = positions[edge.targetTable];
      const st = tableMap.get(edge.sourceTable);
      const tt = tableMap.get(edge.targetTable);
      if (!sp || !tp || !st || !tt) continue;

      const sColIdx = Math.max(
        0,
        st.columns.findIndex((c) => c.name.toLowerCase() === edge.sourceColumn.toLowerCase())
      );
      const tColIdx = Math.max(
        0,
        tt.columns.findIndex((c) => c.name.toLowerCase() === edge.targetColumn.toLowerCase())
      );

      const sy = sp.y + TABLE_HEADER_HEIGHT + sColIdx * TABLE_ROW_HEIGHT + TABLE_ROW_HEIGHT * 0.5;
      const ty = tp.y + TABLE_HEADER_HEIGHT + tColIdx * TABLE_ROW_HEIGHT + TABLE_ROW_HEIGHT * 0.5;

      if (edge.sourceTable === edge.targetTable) {
        const sx = sp.x + sp.width;
        const tx = tp.x + tp.width;
        const loopW = 58;
        const path = `M ${sx} ${sy} C ${sx + loopW} ${sy - 26}, ${tx + loopW} ${ty + 26}, ${tx} ${ty}`;
        geoms.push({
          edge,
          path,
          labelX: sx + loopW * 0.78,
          labelY: (sy + ty) * 0.5,
          sx,
          sy,
          tx,
          ty,
          exitRight: true,
          enterLeft: false,
        });
        continue;
      }

      const sRight = sp.x + sp.width;
      const tRight = tp.x + tp.width;
      const gapRightToLeft = tp.x - sRight;
      const gapLeftToRight = sp.x - tRight;

      let sx: number;
      let tx: number;
      let exitRight: boolean;
      let enterLeft: boolean;

      if (gapRightToLeft >= -16) {
        sx = sRight;
        tx = tp.x;
        exitRight = true;
        enterLeft = true;
      } else if (gapLeftToRight >= -16) {
        sx = sp.x;
        tx = tRight;
        exitRight = false;
        enterLeft = false;
      } else {
        // Vertically stacked tables: connect on same side cleanly
        const sCenter = sp.x + sp.width * 0.5;
        const tCenter = tp.x + tp.width * 0.5;
        if (sCenter <= tCenter) {
          sx = sRight;
          tx = tRight;
          exitRight = true;
          enterLeft = false;
        } else {
          sx = sp.x;
          tx = tp.x;
          exitRight = false;
          enterLeft = true;
        }
      }

      const horizontalSpan = Math.abs(tx - sx);
      const verticalSpan = Math.abs(ty - sy);
      const ctrl = Math.max(48, Math.min(180, horizontalSpan * 0.45 + verticalSpan * 0.12));
      const c1x = exitRight ? sx + ctrl : sx - ctrl;
      const c2x = enterLeft ? tx - ctrl : tx + ctrl;

      const path = `M ${sx} ${sy} C ${c1x} ${sy}, ${c2x} ${ty}, ${tx} ${ty}`;
      const labelX = 0.125 * sx + 0.375 * c1x + 0.375 * c2x + 0.125 * tx;
      const labelY = 0.125 * sy + 0.375 * sy + 0.375 * ty + 0.125 * ty;

      geoms.push({
        edge,
        path,
        labelX,
        labelY,
        sx,
        sy,
        tx,
        ty,
        exitRight,
        enterLeft,
      });
    }

    return geoms;
  }, [visibleEdges, positions, tableMap]);

  // Compute active highlight sets (hovering table, column, edge, or traced path)
  const highlightState = useMemo(() => {
    const activeEdgeIds = new Set<string>();
    const activeTableIds = new Set<string>();
    const activeColumns = new Set<string>(); // "tableId::colName"

    if (tracedPath && tracedPath.tableIds.length > 0) {
      tracedPath.tableIds.forEach((id) => activeTableIds.add(id));
      tracedPath.edgeIds.forEach((id) => activeEdgeIds.add(id));
      for (const e of visibleEdges) {
        if (activeEdgeIds.has(e.id)) {
          activeColumns.add(`${e.sourceTable}::${e.sourceColumn.toLowerCase()}`);
          activeColumns.add(`${e.targetTable}::${e.targetColumn.toLowerCase()}`);
        }
      }
      return { hasFocus: true, activeEdgeIds, activeTableIds, activeColumns };
    }

    if (hoveredColumn) {
      const lc = hoveredColumn.column.toLowerCase();
      activeTableIds.add(hoveredColumn.tableId);
      activeColumns.add(`${hoveredColumn.tableId}::${lc}`);
      for (const e of visibleEdges) {
        if (
          (e.sourceTable === hoveredColumn.tableId && e.sourceColumn.toLowerCase() === lc) ||
          (e.targetTable === hoveredColumn.tableId && e.targetColumn.toLowerCase() === lc)
        ) {
          activeEdgeIds.add(e.id);
          activeTableIds.add(e.sourceTable);
          activeTableIds.add(e.targetTable);
          activeColumns.add(`${e.sourceTable}::${e.sourceColumn.toLowerCase()}`);
          activeColumns.add(`${e.targetTable}::${e.targetColumn.toLowerCase()}`);
        }
      }
      return { hasFocus: true, activeEdgeIds, activeTableIds, activeColumns };
    }

    const focusEdgeId = hoveredEdgeId || selectedEdgeId;
    if (focusEdgeId) {
      const e = visibleEdges.find((x) => x.id === focusEdgeId);
      if (e) {
        activeEdgeIds.add(e.id);
        activeTableIds.add(e.sourceTable);
        activeTableIds.add(e.targetTable);
        activeColumns.add(`${e.sourceTable}::${e.sourceColumn.toLowerCase()}`);
        activeColumns.add(`${e.targetTable}::${e.targetColumn.toLowerCase()}`);
        return { hasFocus: true, activeEdgeIds, activeTableIds, activeColumns };
      }
    }

    const focusTableId = hoveredTableId || selectedTableId;
    if (focusTableId) {
      activeTableIds.add(focusTableId);
      for (const e of visibleEdges) {
        if (e.sourceTable === focusTableId || e.targetTable === focusTableId) {
          activeEdgeIds.add(e.id);
          activeTableIds.add(e.sourceTable);
          activeTableIds.add(e.targetTable);
          activeColumns.add(`${e.sourceTable}::${e.sourceColumn.toLowerCase()}`);
          activeColumns.add(`${e.targetTable}::${e.targetColumn.toLowerCase()}`);
        }
      }
      return { hasFocus: true, activeEdgeIds, activeTableIds, activeColumns };
    }

    return { hasFocus: false, activeEdgeIds, activeTableIds, activeColumns };
  }, [
    tracedPath,
    hoveredColumn,
    hoveredEdgeId,
    selectedEdgeId,
    hoveredTableId,
    selectedTableId,
    visibleEdges,
  ]);

  // Canvas pointer & wheel handlers
  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;

    const scaleFactor = e.deltaY < 0 ? 1.09 : 0.917;
    const nextZoom = Math.min(2.0, Math.max(0.22, viewport.zoom * scaleFactor));
    const ratio = nextZoom / viewport.zoom;

    setViewport({
      zoom: nextZoom,
      x: mx - (mx - viewport.x) * ratio,
      y: my - (my - viewport.y) * ratio,
    });
  };

  const handleBackgroundPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragRef.current = {
      type: 'pan',
      startX: e.clientX,
      startY: e.clientY,
      origX: viewport.x,
      origY: viewport.y,
    };
  };

  const handleNodePointerDown = (e: React.PointerEvent, tableId: string) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const pos = positions[tableId];
    if (!pos) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragRef.current = {
      type: 'node',
      tableId,
      startX: e.clientX,
      startY: e.clientY,
      origX: pos.x,
      origY: pos.y,
      moved: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag) return;

    if (drag.type === 'pan') {
      setViewport((v) => ({
        ...v,
        x: drag.origX + (e.clientX - drag.startX),
        y: drag.origY + (e.clientY - drag.startY),
      }));
    } else if (drag.type === 'node') {
      const dx = (e.clientX - drag.startX) / viewport.zoom;
      const dy = (e.clientY - drag.startY) / viewport.zoom;
      if (Math.abs(dx) > 2 || Math.abs(dy) > 2) drag.moved = true;
      onMoveTable(drag.tableId, Math.round(drag.origX + dx), Math.round(drag.origY + dy));
    }
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag) return;
    if (drag.type === 'pan') {
      const dist = Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY);
      if (dist < 4) {
        onSelectTable(null);
        onSelectEdge(null);
      }
    } else if (drag.type === 'node' && !drag.moved) {
      onSelectTable(drag.tableId);
    }
    dragRef.current = null;
  };

  // Minimap geometry
  const minimapBounds = useMemo(() => {
    let minX = 0;
    let minY = 0;
    let maxX = 1000;
    let maxY = 700;
    if (tables.length > 0) {
      minX = Infinity;
      minY = Infinity;
      maxX = -Infinity;
      maxY = -Infinity;
      for (const t of tables) {
        const p = positions[t.id];
        if (!p) continue;
        minX = Math.min(minX, p.x);
        minY = Math.min(minY, p.y);
        maxX = Math.max(maxX, p.x + p.width);
        maxY = Math.max(maxY, p.y + p.height);
      }
    }
    const pad = 120;
    minX -= pad;
    minY -= pad;
    maxX += pad;
    maxY += pad;
    const w = Math.max(1, maxX - minX);
    const h = Math.max(1, maxY - minY);
    const mapW = 168;
    const mapH = 108;
    const scale = Math.min(mapW / w, mapH / h);
    return { minX, minY, w, h, mapW, mapH, scale };
  }, [tables, positions]);

  const handleMinimapClick = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const worldX = minimapBounds.minX + mx / minimapBounds.scale;
    const worldY = minimapBounds.minY + my / minimapBounds.scale;
    setViewport((v) => ({
      ...v,
      x: containerSize.width * 0.5 - worldX * v.zoom,
      y: containerSize.height * 0.5 - worldY * v.zoom,
    }));
  };

  if (tables.length === 0) {
    return (
      <div className="flex-1 h-full relative bg-slate-50 dark:bg-slate-950 schema-canvas-grid flex items-center justify-center p-8">
        <div className="max-w-md text-center space-y-4">
          <div className="w-11 h-11 mx-auto rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-center text-slate-700 dark:text-slate-300">
            <Network className="w-5 h-5" />
          </div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            Paste SQL to visualize table connections
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
            Supports CREATE TABLE DDL, ALTER TABLE foreign keys, views, CTEs, and arbitrary SELECT queries with JOIN clauses.
          </p>
          <button
            type="button"
            onClick={onLoadSample}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500 rounded-md transition-colors"
          >
            Load E-Commerce Sample
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      onWheel={handleWheel}
      onPointerDown={handleBackgroundPointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onDragOver={(e) => {
        if (!onDropFolderFiles) return;
        e.preventDefault();
        setIsDroppingFolder(true);
      }}
      onDragLeave={() => setIsDroppingFolder(false)}
      onDrop={async (e) => {
        if (!onDropFolderFiles) return;
        e.preventDefault();
        setIsDroppingFolder(false);
        const files = await readSqlFilesFromDataTransfer(e.dataTransfer);
        if (files.length > 0) onDropFolderFiles(files);
      }}
      className={`flex-1 h-full relative overflow-hidden bg-slate-50 dark:bg-slate-950 schema-canvas-grid select-none ${
        traceMode ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing'
      }`}
    >
      {isDroppingFolder && (
        <div className="absolute inset-4 z-40 rounded-xl border-2 border-dashed border-blue-500 bg-blue-50/80 dark:bg-blue-950/60 backdrop-blur-xs flex items-center justify-center pointer-events-none">
          <div className="text-sm font-semibold text-blue-700 dark:text-blue-300">
            Drop SQL files or schema folder to index
          </div>
        </div>
      )}

      {scopeBanner && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          className="absolute top-3.5 left-3.5 z-30 px-3 py-1.5 bg-white/95 dark:bg-slate-900/95 backdrop-blur-xs border border-slate-200 dark:border-slate-800 rounded-md shadow-xs text-xs text-slate-700 dark:text-slate-200 flex items-center gap-2.5"
        >
          <span className="tabular-nums">{scopeBanner.label}</span>
          <button
            type="button"
            onClick={scopeBanner.onReset}
            className="text-blue-600 dark:text-blue-400 font-semibold hover:underline whitespace-nowrap"
          >
            Show All
          </button>
        </div>
      )}

      {/* Trace mode instruction banner (only when active) */}
      {traceMode && (
        <div className="absolute top-3.5 left-1/2 -translate-x-1/2 z-30 px-3.5 py-1.5 bg-white dark:bg-slate-900 border border-blue-200 dark:border-blue-800 rounded-md shadow-xs text-xs text-slate-700 dark:text-slate-200 flex items-center gap-3 whitespace-nowrap">
          <span>
            {traceStartId
              ? `Select destination table to trace join path from ${tableMap.get(traceStartId)?.name || traceStartId}`
              : 'Click any starting table to trace shortest connection path'}
          </span>
          <button
            type="button"
            onClick={onToggleTraceMode}
            className="text-blue-600 dark:text-blue-400 font-semibold hover:underline"
          >
            Cancel
          </button>
        </div>
      )}

      {/* World Transform Layer */}
      <div
        style={{
          transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.zoom})`,
          transformOrigin: '0 0',
        }}
        className="absolute inset-0 pointer-events-none"
      >
        {/* SVG Edges Layer */}
        <svg
          className="overflow-visible absolute top-0 left-0 pointer-events-auto"
          width="1"
          height="1"
        >
          {edgeGeometries.map(({ edge, path, labelX, labelY, sx, sy, tx, ty, exitRight, enterLeft }) => {
            const isHighlighted =
              highlightState.hasFocus && highlightState.activeEdgeIds.has(edge.id);
            const isDimmed =
              highlightState.hasFocus && !highlightState.activeEdgeIds.has(edge.id);
            const isSelected = selectedEdgeId === edge.id || hoveredEdgeId === edge.id;
            const isTraced = tracedPath?.edgeIds.includes(edge.id);

            const strokeColor = isTraced || isSelected || isHighlighted
              ? '#2563EB'
              : edge.kind === 'inferred_fk'
              ? '#94A3B8'
              : '#64748B';

            // Crow's foot prong offsets at source (N side) and bar at target (1 side)
            const sDir = exitRight ? 1 : -1;
            const tDir = enterLeft ? -1 : 1;

            return (
              <g
                key={edge.id}
                style={{ opacity: isDimmed ? 0.18 : 1, transition: 'opacity 150ms ease' }}
                className="cursor-pointer"
                onMouseEnter={() => setHoveredEdgeId(edge.id)}
                onMouseLeave={() => setHoveredEdgeId(null)}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectEdge(edge.id);
                }}
              >
                {/* Wide invisible hit target */}
                <path d={path} fill="none" stroke="transparent" strokeWidth={14} />

                {/* Main connection curve */}
                <path
                  d={path}
                  fill="none"
                  stroke={strokeColor}
                  strokeWidth={isTraced || isHighlighted || isSelected ? 2.2 : 1.5}
                  strokeDasharray={
                    edge.kind === 'inferred_fk'
                      ? '5 4'
                      : edge.kind === 'cte_lineage'
                      ? '3 3'
                      : undefined
                  }
                />

                {/* Source endpoint (Crow's foot for N side, bar for 1:1) */}
                {edge.cardinality === '1:1' ? (
                  <line
                    x1={sx + sDir * 8}
                    y1={sy - 5}
                    x2={sx + sDir * 8}
                    y2={sy + 5}
                    stroke={strokeColor}
                    strokeWidth={1.6}
                  />
                ) : (
                  <g stroke={strokeColor} strokeWidth={1.5} strokeLinecap="round">
                    <line x1={sx + sDir * 9} y1={sy} x2={sx} y2={sy - 4.5} />
                    <line x1={sx + sDir * 9} y1={sy} x2={sx} y2={sy + 4.5} />
                  </g>
                )}

                {/* Target endpoint (1 bar marker) */}
                <line
                  x1={tx + tDir * 8}
                  y1={ty - 5}
                  x2={tx + tDir * 8}
                  y2={ty + 5}
                  stroke={strokeColor}
                  strokeWidth={1.7}
                />

                {/* Midpoint label on hover / selection / traced */}
                {(isSelected || isHighlighted || isTraced) && (
                  <g transform={`translate(${labelX}, ${labelY})`}>
                    <rect
                      x={-36}
                      y={-10}
                      width={72}
                      height={20}
                      rx={4}
                      className="fill-white dark:fill-slate-900 stroke-blue-500/50"
                      strokeWidth={1}
                    />
                    <text
                      textAnchor="middle"
                      dominantBaseline="central"
                      className="fill-blue-600 dark:fill-blue-400 font-mono text-[10px] font-semibold"
                    >
                      {edge.joinType ? edge.joinType.replace(' JOIN', '') : edge.cardinality}
                    </text>
                  </g>
                )}
              </g>
            );
          })}
        </svg>

        {/* Table Cards Layer */}
        {tables.map((table) => {
          const pos = positions[table.id];
          if (!pos) return null;

          const isSelected = selectedTableId === table.id;
          const isTraceStart = traceStartId === table.id;
          const isHighlighted =
            highlightState.hasFocus && highlightState.activeTableIds.has(table.id);
          const isDimmed =
            highlightState.hasFocus && !highlightState.activeTableIds.has(table.id);

          return (
            <div
              key={table.id}
              style={{
                transform: `translate(${pos.x}px, ${pos.y}px)`,
                width: pos.width,
                opacity: isDimmed ? 0.28 : 1,
                transition: 'opacity 150ms ease',
              }}
              onMouseEnter={() => setHoveredTableId(table.id)}
              onMouseLeave={() => setHoveredTableId(null)}
              onPointerDown={(e) => handleNodePointerDown(e, table.id)}
              className={`absolute top-0 left-0 pointer-events-auto rounded-lg bg-white dark:bg-slate-900 border shadow-xs ${
                isSelected || isTraceStart
                  ? 'border-blue-600 dark:border-blue-400 ring-2 ring-blue-600/15 dark:ring-blue-400/20 z-20'
                  : isHighlighted
                  ? 'border-blue-400 dark:border-blue-500 z-10'
                  : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
              }`}
            >
              {/* Table Header */}
              <div
                style={{ height: TABLE_HEADER_HEIGHT }}
                className="px-3 flex items-center justify-between gap-2 bg-slate-50/90 dark:bg-slate-800/55 border-b border-slate-200 dark:border-slate-800 rounded-t-lg cursor-grab active:cursor-grabbing"
              >
                <div className="min-w-0 flex items-baseline gap-1 truncate">
                  {table.schema && table.schema !== 'public' && (
                    <span className="font-mono text-[11px] text-slate-400 dark:text-slate-500 shrink-0">
                      {table.schema}.
                    </span>
                  )}
                  <span className="text-[13px] font-bold text-slate-900 dark:text-slate-100 truncate">
                    {table.name}
                  </span>
                </div>

                <span className="font-mono text-[10px] text-slate-400 dark:text-slate-500 shrink-0 tabular-nums">
                  {table.kind !== 'table' ? `${table.kind} · ` : ''}
                  {table.columns.length}
                </span>
              </div>

              {/* Column Rows */}
              <div className="py-1">
                {table.columns.length === 0 ? (
                  <div
                    style={{ height: TABLE_ROW_HEIGHT }}
                    className="px-3 flex items-center text-[11px] text-slate-400 italic"
                  >
                    No columns listed
                  </div>
                ) : (
                  table.columns.map((col) => {
                    const colKey = `${table.id}::${col.name.toLowerCase()}`;
                    const isColActive = highlightState.activeColumns.has(colKey);

                    return (
                      <div
                        key={col.name}
                        style={{ height: TABLE_ROW_HEIGHT }}
                        onMouseEnter={() => setHoveredColumn({ tableId: table.id, column: col.name })}
                        onMouseLeave={() => setHoveredColumn(null)}
                        className={`px-3 flex items-center justify-between gap-2 text-[11.5px] font-mono transition-colors ${
                          isColActive
                            ? 'bg-blue-50/90 dark:bg-blue-950/50 text-blue-800 dark:text-blue-200'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="w-5 shrink-0 text-[10px] font-semibold">
                            {col.isPrimaryKey ? (
                              <span className="text-amber-600 dark:text-amber-400">PK</span>
                            ) : col.isForeignKey ? (
                              <span className="text-blue-600 dark:text-blue-400">FK</span>
                            ) : col.isUnique ? (
                              <span className="text-violet-600 dark:text-violet-400">UQ</span>
                            ) : (
                              <span className="text-slate-300 dark:text-slate-700">·</span>
                            )}
                          </span>
                          <span className="truncate text-slate-800 dark:text-slate-200">
                            {col.name}
                            {col.isNullable && !col.isPrimaryKey ? (
                              <span className="text-slate-400 dark:text-slate-500">?</span>
                            ) : null}
                          </span>
                        </div>

                        <span className="text-[10.5px] text-slate-400 dark:text-slate-500 shrink-0 truncate max-w-[96px]">
                          {col.type}
                        </span>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Bottom Centered Canvas Toolbar */}
      <div
        onPointerDown={(e) => e.stopPropagation()}
        className="absolute bottom-4 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2 px-2.5 py-1.5 bg-white/95 dark:bg-slate-900/95 backdrop-blur-sm border border-slate-200 dark:border-slate-800 rounded-lg shadow-sm"
      >
        {/* Layout Mode Segmented Control */}
        <div className="flex items-center gap-0.5 p-0.5 bg-slate-100 dark:bg-slate-800/80 rounded-md">
          <button
            type="button"
            onClick={() => onChangeLayoutMode('hierarchical')}
            title="Hierarchical layered layout"
            className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
              layoutMode === 'hierarchical'
                ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <Layers className="w-3.5 h-3.5" aria-hidden="true" />
            Layered
          </button>
          <button
            type="button"
            onClick={() => onChangeLayoutMode('force')}
            title="WebAssembly force-directed physics layout"
            className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
              layoutMode === 'force'
                ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <Network className="w-3.5 h-3.5" aria-hidden="true" />
            Force
          </button>
          <button
            type="button"
            onClick={() => onChangeLayoutMode('clustered')}
            title="Cluster by SQL schema namespace"
            className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
              layoutMode === 'clustered'
                ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <GitCommitHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
            Clustered
          </button>
        </div>

        <div className="h-4 w-px bg-slate-200 dark:bg-slate-800" />

        {/* Inferred FK Toggle */}
        <button
          type="button"
          onClick={onToggleShowInferred}
          title="Toggle inferred *_id relationships when explicit FOREIGN KEY constraints are omitted"
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap shrink-0 transition-colors ${
            showInferred
              ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
              : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
          Inferred FKs
        </button>

        {/* Trace Shortest Join Path */}
        <button
          type="button"
          onClick={onToggleTraceMode}
          title="Click two tables to compute shortest SQL JOIN path"
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap shrink-0 transition-colors ${
            traceMode || tracedPath
              ? 'bg-blue-600 text-white'
              : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <Route className="w-3.5 h-3.5" aria-hidden="true" />
          Trace Path
        </button>

        <div className="h-4 w-px bg-slate-200 dark:bg-slate-800" />

        {/* Zoom Controls */}
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={() => setViewport((v) => ({ ...v, zoom: Math.max(0.22, v.zoom * 0.85) }))}
            aria-label="Zoom out"
            className="p-1.5 rounded text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <span className="w-11 text-center font-mono text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
            {Math.round(viewport.zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setViewport((v) => ({ ...v, zoom: Math.min(2.0, v.zoom * 1.15) }))}
            aria-label="Zoom in"
            className="p-1.5 rounded text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={fitToScreen}
            aria-label="Fit schema to viewport"
            title="Fit to screen"
            className="p-1.5 rounded text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Bottom-Right Interactive Minimap */}
      <div
        onPointerDown={(e) => e.stopPropagation()}
        className="hidden sm:block absolute bottom-4 right-4 z-20 bg-white/90 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 rounded-lg shadow-xs p-1.5"
      >
        <svg
          width={minimapBounds.mapW}
          height={minimapBounds.mapH}
          onClick={handleMinimapClick}
          className="cursor-pointer block"
        >
          {tables.map((t) => {
            const p = positions[t.id];
            if (!p) return null;
            const x = (p.x - minimapBounds.minX) * minimapBounds.scale;
            const y = (p.y - minimapBounds.minY) * minimapBounds.scale;
            const w = Math.max(4, p.width * minimapBounds.scale);
            const h = Math.max(3, p.height * minimapBounds.scale);
            const active = selectedTableId === t.id || tracedPath?.tableIds.includes(t.id);
            return (
              <rect
                key={t.id}
                x={x}
                y={y}
                width={w}
                height={h}
                rx={1.5}
                className={
                  active
                    ? 'fill-blue-600 dark:fill-blue-400'
                    : 'fill-slate-300 dark:fill-slate-700'
                }
              />
            );
          })}

          {/* Viewport indicator rectangle */}
          <rect
            x={(-viewport.x / viewport.zoom - minimapBounds.minX) * minimapBounds.scale}
            y={(-viewport.y / viewport.zoom - minimapBounds.minY) * minimapBounds.scale}
            width={(containerSize.width / viewport.zoom) * minimapBounds.scale}
            height={(containerSize.height / viewport.zoom) * minimapBounds.scale}
            fill="none"
            stroke="#2563EB"
            strokeWidth={1.2}
            rx={2}
          />
        </svg>
      </div>
    </div>
  );
};
