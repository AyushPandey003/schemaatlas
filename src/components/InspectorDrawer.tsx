import React, { useState } from 'react';
import { ArrowRight, Check, Copy, Route, X } from 'lucide-react';
import { RelationEdge, TableNode, TracedPath } from '../types/schema';

interface InspectorDrawerProps {
  tables: TableNode[];
  edges: RelationEdge[];
  selectedTableId: string | null;
  selectedEdgeId: string | null;
  tracedPath: TracedPath | null;
  onSelectAndFocusTable: (tableId: string) => void;
  onStartTraceFromTable: (tableId: string) => void;
  onTraceBetween: (startId: string, endId: string) => void;
  onOpenSourceFile?: (filePath: string) => void;
  onFocusNeighborhood?: (tableId: string, hops: 1 | 2) => void;
  onClearSelection: () => void;
}

export const InspectorDrawer: React.FC<InspectorDrawerProps> = ({
  tables,
  edges,
  selectedTableId,
  selectedEdgeId,
  tracedPath,
  onSelectAndFocusTable,
  onStartTraceFromTable,
  onTraceBetween,
  onOpenSourceFile,
  onFocusNeighborhood,
  onClearSelection,
}) => {
  const [copied, setCopied] = useState(false);
  const [pathStart, setPathStart] = useState<string>('');
  const [pathEnd, setPathEnd] = useState<string>('');

  const tableMap = new Map(tables.map((t) => [t.id, t]));
  const selectedTable = selectedTableId ? tableMap.get(selectedTableId) : null;
  const selectedEdge = selectedEdgeId ? edges.find((e) => e.id === selectedEdgeId) : null;

  if (!selectedTable && !selectedEdge && !tracedPath) {
    return null;
  }

  const copyText = (txt: string) => {
    navigator.clipboard?.writeText(txt);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  return (
    <aside className="w-80 shrink-0 bg-white dark:bg-slate-950 border-l border-slate-200 dark:border-slate-800 flex flex-col h-full z-20">
      <div className="h-11 px-4 flex items-center justify-between border-b border-slate-200 dark:border-slate-800 shrink-0">
        <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
          {tracedPath
            ? 'Join Path Tracer'
            : selectedEdge
            ? 'Connection Details'
            : 'Table Inspector'}
        </span>
        <button
          type="button"
          onClick={onClearSelection}
          aria-label="Close inspector"
          className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto thin-scrollbar p-4 space-y-5">
        {/* Path Tracer View */}
        {tracedPath && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-2">
              <label className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                From Table
                <select
                  value={pathStart || tracedPath.tableIds[0] || ''}
                  onChange={(e) => {
                    const nextStart = e.target.value;
                    setPathStart(nextStart);
                    const target = pathEnd || tracedPath.tableIds[tracedPath.tableIds.length - 1];
                    if (nextStart && target) onTraceBetween(nextStart, target);
                  }}
                  className="mt-1 w-full px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md text-slate-800 dark:text-slate-200"
                >
                  {tables.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.schema !== 'public' ? `${t.schema}.${t.name}` : t.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                To Table
                <select
                  value={pathEnd || tracedPath.tableIds[tracedPath.tableIds.length - 1] || ''}
                  onChange={(e) => {
                    const nextEnd = e.target.value;
                    setPathEnd(nextEnd);
                    const start = pathStart || tracedPath.tableIds[0];
                    if (start && nextEnd) onTraceBetween(start, nextEnd);
                  }}
                  className="mt-1 w-full px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md text-slate-800 dark:text-slate-200"
                >
                  {tables.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.schema !== 'public' ? `${t.schema}.${t.name}` : t.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="space-y-1.5">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 tabular-nums">
                Shortest Path · {Math.max(0, tracedPath.tableIds.length - 1)}{' '}
                {tracedPath.tableIds.length - 1 === 1 ? 'hop' : 'hops'}
              </div>
              <div className="space-y-1">
                {tracedPath.tableIds.map((id, idx) => {
                  const t = tableMap.get(id);
                  if (!t) return null;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => onSelectAndFocusTable(id)}
                      className="w-full text-left px-2.5 py-1.5 rounded-md border border-slate-200 dark:border-slate-800 hover:border-blue-400 dark:hover:border-blue-600 text-xs font-mono text-slate-800 dark:text-slate-200 flex items-center justify-between transition-colors"
                    >
                      <span>{t.name}</span>
                      <span className="text-[10px] text-slate-400 tabular-nums">Step {idx + 1}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Generated Join SQL
                </span>
                <button
                  type="button"
                  onClick={() => copyText(tracedPath.sqlSnippet)}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline"
                >
                  {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                  {copied ? 'Copied' : 'Copy'}
                </button>
              </div>
              <pre className="p-3 rounded-md bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 font-mono text-[11px] leading-relaxed text-slate-800 dark:text-slate-200 overflow-x-auto thin-scrollbar">
                {tracedPath.sqlSnippet}
              </pre>
            </div>
          </div>
        )}

        {/* Edge Details View */}
        {!tracedPath && selectedEdge && (
          <div className="space-y-4">
            <div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                {selectedEdge.kind === 'foreign_key'
                  ? 'Foreign Key Constraint'
                  : selectedEdge.kind === 'inferred_fk'
                  ? 'Inferred Relationship'
                  : selectedEdge.kind === 'cte_lineage'
                  ? 'View / CTE Lineage'
                  : 'Query Join'}
              </div>
              <div className="mt-1.5 font-mono text-xs text-slate-900 dark:text-slate-100 space-y-1">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onSelectAndFocusTable(selectedEdge.sourceTable)}
                    className="text-blue-600 dark:text-blue-400 hover:underline font-medium"
                  >
                    {tableMap.get(selectedEdge.sourceTable)?.name}.{selectedEdge.sourceColumn}
                  </button>
                </div>
                <div className="text-slate-400 pl-2">↓ {selectedEdge.cardinality}</div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onSelectAndFocusTable(selectedEdge.targetTable)}
                    className="text-blue-600 dark:text-blue-400 hover:underline font-medium"
                  >
                    {tableMap.get(selectedEdge.targetTable)?.name}.{selectedEdge.targetColumn}
                  </button>
                </div>
              </div>
            </div>

            {(selectedEdge.onDelete || selectedEdge.onUpdate || selectedEdge.joinType) && (
              <div className="pt-3 border-t border-slate-100 dark:border-slate-900 space-y-1.5 text-xs">
                {selectedEdge.joinType && (
                  <div className="flex justify-between">
                    <span className="text-slate-500">Join Type</span>
                    <span className="font-mono text-slate-800 dark:text-slate-200">{selectedEdge.joinType}</span>
                  </div>
                )}
                {selectedEdge.onDelete && (
                  <div className="flex justify-between">
                    <span className="text-slate-500">On Delete</span>
                    <span className="font-mono text-slate-800 dark:text-slate-200">{selectedEdge.onDelete}</span>
                  </div>
                )}
                {selectedEdge.onUpdate && (
                  <div className="flex justify-between">
                    <span className="text-slate-500">On Update</span>
                    <span className="font-mono text-slate-800 dark:text-slate-200">{selectedEdge.onUpdate}</span>
                  </div>
                )}
              </div>
            )}

            <div className="pt-3 border-t border-slate-100 dark:border-slate-900 space-y-2">
              {(() => {
                const sName = tableMap.get(selectedEdge.sourceTable)?.name || selectedEdge.sourceTable;
                const tName = tableMap.get(selectedEdge.targetTable)?.name || selectedEdge.targetTable;
                const joinSql = `SELECT *\nFROM ${tName}\nINNER JOIN ${sName}\n  ON ${sName}.${selectedEdge.sourceColumn} = ${tName}.${selectedEdge.targetColumn};`;
                return (
                  <>
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        SQL Join Snippet
                      </span>
                      <button
                        type="button"
                        onClick={() => copyText(joinSql)}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline"
                      >
                        {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                        {copied ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                    <pre className="p-3 rounded-md bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 font-mono text-[11px] leading-relaxed text-slate-800 dark:text-slate-200 overflow-x-auto">
                      {joinSql}
                    </pre>
                  </>
                );
              })()}
            </div>
          </div>
        )}

        {/* Table Inspector View */}
        {!tracedPath && !selectedEdge && selectedTable && (
          <div className="space-y-5">
            <div className="space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {selectedTable.schema} · {selectedTable.kind}
                  </div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 truncate">
                    {selectedTable.name}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => onStartTraceFromTable(selectedTable.id)}
                  title="Trace shortest path from this table"
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40 rounded-md whitespace-nowrap shrink-0 transition-colors"
                >
                  <Route className="w-3.5 h-3.5" aria-hidden="true" />
                  Trace
                </button>
              </div>

              {selectedTable.sourceFile && (
                <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                  <span className="font-mono truncate">
                    {selectedTable.sourceFile}
                    {selectedTable.lineNumber ? `:${selectedTable.lineNumber}` : ''}
                  </span>
                  {onOpenSourceFile && (
                    <button
                      type="button"
                      onClick={() => onOpenSourceFile(selectedTable.sourceFile!)}
                      className="text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap shrink-0"
                    >
                      View SQL
                    </button>
                  )}
                </div>
              )}

              {onFocusNeighborhood && (
                <div className="flex items-center gap-1.5 pt-1">
                  <button
                    type="button"
                    onClick={() => onFocusNeighborhood(selectedTable.id, 1)}
                    className="px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-300 bg-slate-100 hover:bg-slate-200/80 dark:bg-slate-900 dark:hover:bg-slate-800 rounded-md whitespace-nowrap transition-colors"
                  >
                    Isolate 1-Hop
                  </button>
                  <button
                    type="button"
                    onClick={() => onFocusNeighborhood(selectedTable.id, 2)}
                    className="px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-300 bg-slate-100 hover:bg-slate-200/80 dark:bg-slate-900 dark:hover:bg-slate-800 rounded-md whitespace-nowrap transition-colors"
                  >
                    Isolate 2-Hop
                  </button>
                </div>
              )}
            </div>

            {/* Columns List */}
            <div className="space-y-2">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 tabular-nums">
                Columns ({selectedTable.columns.length})
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-900 border border-slate-200 dark:border-slate-800 rounded-md">
                {selectedTable.columns.map((col) => (
                  <div key={col.name} className="px-3 py-2 text-xs space-y-0.5">
                    <div className="flex items-center justify-between gap-2 font-mono">
                      <span className="font-medium text-slate-900 dark:text-slate-100 truncate">
                        {col.name}
                      </span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                        {col.type}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap gap-x-2">
                      {col.isPrimaryKey && <span className="text-amber-600 dark:text-amber-400 font-medium">PRIMARY KEY</span>}
                      {col.isForeignKey && <span className="text-blue-600 dark:text-blue-400 font-medium">FOREIGN KEY</span>}
                      {col.isUnique && !col.isPrimaryKey && <span className="text-violet-600 dark:text-violet-400 font-medium">UNIQUE</span>}
                      <span>{col.isNullable ? 'NULL' : 'NOT NULL'}</span>
                      {col.defaultValue && <span className="font-mono">DEFAULT {col.defaultValue}</span>}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Connected Tables */}
            {(() => {
              const related = edges.filter(
                (e) => e.sourceTable === selectedTable.id || e.targetTable === selectedTable.id
              );
              if (related.length === 0) return null;

              return (
                <div className="space-y-2">
                  <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 tabular-nums">
                    Connections ({related.length})
                  </div>
                  <div className="space-y-1">
                    {related.map((e) => {
                      const isOutgoing = e.sourceTable === selectedTable.id;
                      const peerId = isOutgoing ? e.targetTable : e.sourceTable;
                      const peer = tableMap.get(peerId);
                      if (!peer) return null;
                      return (
                        <button
                          key={e.id}
                          type="button"
                          onClick={() => onSelectAndFocusTable(peer.id)}
                          className="w-full text-left px-3 py-2 rounded-md border border-slate-200 dark:border-slate-800 hover:border-blue-400 dark:hover:border-blue-600 flex items-center justify-between gap-2 transition-colors"
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate">
                              {peer.name}
                            </div>
                            <div className="font-mono text-[10.5px] text-slate-500 truncate">
                              {isOutgoing
                                ? `${e.sourceColumn} → ${peer.name}.${e.targetColumn}`
                                : `${peer.name}.${e.sourceColumn} → ${e.targetColumn}`}
                            </div>
                          </div>
                          <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })()}

            {/* Indexes */}
            {selectedTable.indexes.length > 0 && (
              <div className="space-y-2">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 tabular-nums">
                  Indexes ({selectedTable.indexes.length})
                </div>
                <div className="space-y-1.5">
                  {selectedTable.indexes.map((idx) => (
                    <div
                      key={idx.name}
                      className="px-3 py-2 rounded-md bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 font-mono text-[11px]"
                    >
                      <div className="text-slate-800 dark:text-slate-200 font-medium truncate">
                        {idx.name}
                      </div>
                      <div className="text-slate-500 dark:text-slate-400 truncate">
                        ({idx.columns.join(', ')}) {idx.unique ? '· UNIQUE' : ''}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
};
