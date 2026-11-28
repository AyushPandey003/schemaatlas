import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { InspectorDrawer } from './components/InspectorDrawer';
import { SchemaCanvas } from './components/SchemaCanvas';
import { SqlEditorPane } from './components/SqlEditorPane';
import { TopBar } from './components/TopBar';
import {
  SAMPLE_DRIZZLE_MODULE_FILES,
  SAMPLE_ORG_REPO_FILES,
  SQL_PRESETS,
  SqlPreset,
} from './data/presets';
import { indexSqlFiles, parseSqlToSchema } from './parser/sqlParser';
import { DiagramScope, LayoutMode, PositionMap, TracedPath } from './types/schema';
import {
  downloadSvgAsPng,
  downloadTextFile,
  generateMermaidErd,
  generateNormalizedDdl,
  generateSchemaSvg,
} from './utils/exportSchema';
import { RawSqlFile } from './utils/folderReader';
import {
  computeLayoutWithWasm,
  initGraphWasm,
  traceShortestPathWithWasm,
} from './wasm/graphEngine';

export default function App() {
  const [darkMode, setDarkMode] = useState(false);
  const [activePresetId, setActivePresetId] = useState<string | null>(SQL_PRESETS[0].id);

  // Single-editor SQL mode vs Multi-file folder index mode
  const [sql, setSql] = useState<string>(SQL_PRESETS[0].sql);
  const [debouncedSql, setDebouncedSql] = useState<string>(SQL_PRESETS[0].sql);
  const [folderFiles, setFolderFiles] = useState<RawSqlFile[] | null>(null);
  const [activeFilePath, setActiveFilePath] = useState<string | null>(null);
  const [scope, setScope] = useState<DiagramScope>({ type: 'all' });

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [requestedSidebarTab, setRequestedSidebarTab] = useState<{
    tab: 'sql' | 'tree' | 'folder';
    nonce: number;
  } | null>(null);
  const [layoutMode, setLayoutMode] = useState<LayoutMode>('hierarchical');
  const [showInferred, setShowInferred] = useState(true);

  const [positions, setPositions] = useState<PositionMap>({});
  const [selectedTableId, setSelectedTableId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);

  const [traceMode, setTraceMode] = useState(false);
  const [traceStartId, setTraceStartId] = useState<string | null>(null);
  const [tracedPath, setTracedPath] = useState<TracedPath | null>(null);

  const [focusRequest, setFocusRequest] = useState<{ tableId: string; nonce: number } | null>(null);
  const [fitRequestNonce, setFitRequestNonce] = useState(0);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const layoutSignatureRef = useRef<string>('');
  const toastTimerRef = useRef<number | null>(null);

  const notify = useCallback((msg: string) => {
    setToastMessage(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastMessage(null), 2800);
  }, []);

  useEffect(() => {
    initGraphWasm();
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
  }, [darkMode]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSql(sql);
      if (folderFiles && activeFilePath) {
        setFolderFiles((prev) =>
          prev
            ? prev.map((f) => (f.path === activeFilePath ? { ...f, content: sql } : f))
            : null
        );
      }
    }, 180);
    return () => window.clearTimeout(timer);
  }, [sql, activeFilePath]);

  const parsed = useMemo(() => {
    if (folderFiles && folderFiles.length > 0) {
      return indexSqlFiles(folderFiles);
    }
    return parseSqlToSchema(debouncedSql);
  }, [folderFiles, debouncedSql]);

  const visibleEdges = useMemo(
    () => (showInferred ? parsed.edges : parsed.edges.filter((e) => e.kind !== 'inferred_fk')),
    [parsed.edges, showInferred]
  );

  // Apply DiagramScope filtering for large org repositories
  const { scopedTables, scopedEdges, scopeBanner } = useMemo(() => {
    if (scope.type === 'all') {
      return {
        scopedTables: parsed.tables,
        scopedEdges: visibleEdges,
        scopeBanner: null,
      };
    }

    const includedIds = new Set<string>();

    if (scope.type === 'file') {
      for (const t of parsed.tables) {
        if (t.sourceFile === scope.filePath) includedIds.add(t.id);
      }
      for (const e of visibleEdges) {
        if (e.sourceFile === scope.filePath) {
          includedIds.add(e.sourceTable);
          includedIds.add(e.targetTable);
        }
      }
      if (scope.includeNeighbors) {
        const seeds = Array.from(includedIds);
        for (const e of visibleEdges) {
          if (seeds.includes(e.sourceTable)) includedIds.add(e.targetTable);
          if (seeds.includes(e.targetTable)) includedIds.add(e.sourceTable);
        }
      }
    } else if (scope.type === 'folder') {
      const filesInFolder = new Set(
        (parsed.files || [])
          .filter((f) => f.folder === scope.folderPath || f.path.startsWith(scope.folderPath + '/'))
          .map((f) => f.path)
      );
      for (const t of parsed.tables) {
        if (t.sourceFile && filesInFolder.has(t.sourceFile)) includedIds.add(t.id);
      }
      for (const e of visibleEdges) {
        if (e.sourceFile && filesInFolder.has(e.sourceFile)) {
          includedIds.add(e.sourceTable);
          includedIds.add(e.targetTable);
        }
      }
      if (scope.includeNeighbors) {
        const seeds = Array.from(includedIds);
        for (const e of visibleEdges) {
          if (seeds.includes(e.sourceTable)) includedIds.add(e.targetTable);
          if (seeds.includes(e.targetTable)) includedIds.add(e.sourceTable);
        }
      }
    } else if (scope.type === 'neighborhood') {
      includedIds.add(scope.tableId);
      let frontier = [scope.tableId];
      for (let hop = 0; hop < scope.hops; hop++) {
        const nextFrontier: string[] = [];
        for (const id of frontier) {
          for (const e of visibleEdges) {
            if (e.sourceTable === id && !includedIds.has(e.targetTable)) {
              includedIds.add(e.targetTable);
              nextFrontier.push(e.targetTable);
            }
            if (e.targetTable === id && !includedIds.has(e.sourceTable)) {
              includedIds.add(e.sourceTable);
              nextFrontier.push(e.sourceTable);
            }
          }
        }
        frontier = nextFrontier;
      }
    }

    const filteredTables = parsed.tables.filter((t) => includedIds.has(t.id));
    const filteredEdges = visibleEdges.filter(
      (e) => includedIds.has(e.sourceTable) && includedIds.has(e.targetTable)
    );

    const scopeTargetName =
      scope.type === 'file'
        ? scope.filePath.split('/').pop()
        : scope.type === 'folder'
        ? scope.folderPath
        : `${parsed.tables.find((t) => t.id === scope.tableId)?.name || scope.tableId} (${scope.hops}-hop)`;

    return {
      scopedTables: filteredTables,
      scopedEdges: filteredEdges,
      scopeBanner: {
        label: `Scope: ${scopeTargetName} · ${filteredTables.length} of ${parsed.tables.length} tables`,
        onReset: () => {
          setScope({ type: 'all' });
          layoutSignatureRef.current = '';
        },
      },
    };
  }, [parsed.tables, parsed.files, visibleEdges, scope]);

  // Recompute WASM layout when scoped topology or layoutMode changes
  useEffect(() => {
    let cancelled = false;
    const tableSig = scopedTables.map((t) => `${t.id}:${t.columns.length}`).join('|');
    const edgeSig = scopedEdges.map((e) => `${e.sourceTable}->${e.targetTable}`).join('|');
    const nextSig = `${layoutMode}::${tableSig}::${edgeSig}`;

    if (nextSig === layoutSignatureRef.current) return;
    layoutSignatureRef.current = nextSig;

    computeLayoutWithWasm(scopedTables, scopedEdges, layoutMode).then((nextPos) => {
      if (cancelled) return;
      setPositions(nextPos);
      setFitRequestNonce((n) => n + 1);
    });

    return () => {
      cancelled = true;
    };
  }, [scopedTables, scopedEdges, layoutMode]);

  const handleSelectPreset = (preset: SqlPreset) => {
    setActivePresetId(preset.id);
    setFolderFiles(null);
    setActiveFilePath(null);
    setScope({ type: 'all' });
    setSql(preset.sql);
    setDebouncedSql(preset.sql);
    setSelectedTableId(null);
    setSelectedEdgeId(null);
    setTraceMode(false);
    setTraceStartId(null);
    setTracedPath(null);
    layoutSignatureRef.current = '';
  };

  const handleIndexFolderFiles = (files: RawSqlFile[], presetId: string | null = null) => {
    if (files.length === 0) {
      notify('No .sql or .ddl files found in that folder.');
      return;
    }
    const sorted = [...files].sort((a, b) => a.path.localeCompare(b.path));
    setActivePresetId(presetId);
    setFolderFiles(sorted);
    setActiveFilePath(sorted[0].path);
    setSql(sorted[0].content);
    setDebouncedSql(sorted[0].content);
    setScope({ type: 'all' });
    setSelectedTableId(null);
    setSelectedEdgeId(null);
    setTraceMode(false);
    setTraceStartId(null);
    setTracedPath(null);
    layoutSignatureRef.current = '';
    setSidebarCollapsed(false);
    setRequestedSidebarTab((prev) => ({ tab: 'folder', nonce: (prev?.nonce || 0) + 1 }));
    notify(`Indexed ${sorted.length} schema ${sorted.length === 1 ? 'file' : 'files'}`);
  };

  const handleLoadOrgRepoPreset = () => {
    handleIndexFolderFiles(SAMPLE_ORG_REPO_FILES, 'org-repo');
  };

  const handleLoadDrizzleModulePreset = () => {
    handleIndexFolderFiles(SAMPLE_DRIZZLE_MODULE_FILES, 'drizzle-module');
  };

  const handleSelectFileToEdit = (filePath: string) => {
    if (!folderFiles) return;
    const target = folderFiles.find((f) => f.path === filePath);
    if (!target) return;
    setActiveFilePath(filePath);
    setSql(target.content);
    setDebouncedSql(target.content);
  };

  const handleOpenSourceFileFromInspector = (filePath: string) => {
    handleSelectFileToEdit(filePath);
    setSidebarCollapsed(false);
    setRequestedSidebarTab((prev) => ({ tab: 'sql', nonce: (prev?.nonce || 0) + 1 }));
  };

  const handleChangeSql = (val: string) => {
    setActivePresetId(null);
    setSql(val);
  };

  const handleUploadSqlFile = (content: string) => {
    setActivePresetId(null);
    setFolderFiles(null);
    setActiveFilePath(null);
    setScope({ type: 'all' });
    setSql(content);
    setDebouncedSql(content);
    setSelectedTableId(null);
    setSelectedEdgeId(null);
    setTracedPath(null);
    layoutSignatureRef.current = '';
    notify('Loaded SQL file');
  };

  const handleMoveTable = useCallback((tableId: string, x: number, y: number) => {
    setPositions((prev) => {
      const cur = prev[tableId];
      if (!cur) return prev;
      return {
        ...prev,
        [tableId]: { ...cur, x, y },
      };
    });
  }, []);

  const handleChangeLayoutMode = (mode: LayoutMode) => {
    layoutSignatureRef.current = '';
    setLayoutMode(mode);
  };

  const handleChangeScope = (nextScope: DiagramScope) => {
    layoutSignatureRef.current = '';
    setScope(nextScope);
  };

  const handleTraceBetween = async (startId: string, endId: string) => {
    const path = await traceShortestPathWithWasm(scopedTables, scopedEdges, startId, endId);
    if (!path) {
      notify('No foreign-key or join path connects those two tables.');
      setTracedPath(null);
      return;
    }
    setTracedPath(path);
    setSelectedTableId(null);
    setSelectedEdgeId(null);
  };

  const handleSelectTable = async (tableId: string | null) => {
    if (traceMode && tableId) {
      if (!traceStartId) {
        setTraceStartId(tableId);
        return;
      }
      if (traceStartId === tableId) {
        setTraceStartId(null);
        return;
      }
      await handleTraceBetween(traceStartId, tableId);
      setTraceMode(false);
      setTraceStartId(null);
      return;
    }

    setTracedPath(null);
    setSelectedEdgeId(null);
    setSelectedTableId(tableId);
  };

  const handleSelectEdge = (edgeId: string | null) => {
    setTracedPath(null);
    setSelectedTableId(null);
    setSelectedEdgeId(edgeId);
  };

  const handleSelectAndFocusTable = (tableId: string) => {
    setTracedPath(null);
    setSelectedEdgeId(null);
    setSelectedTableId(tableId);
    if (!scopedTables.some((t) => t.id === tableId)) {
      setScope({ type: 'all' });
      layoutSignatureRef.current = '';
    }
    setFocusRequest((prev) => ({ tableId, nonce: (prev?.nonce || 0) + 1 }));
  };

  const handleStartTraceFromTable = (tableId: string) => {
    setSelectedTableId(null);
    setSelectedEdgeId(null);
    setTracedPath(null);
    setTraceMode(true);
    setTraceStartId(tableId);
  };

  const handleToggleTraceMode = () => {
    if (tracedPath) {
      setTracedPath(null);
      setTraceMode(false);
      setTraceStartId(null);
      return;
    }
    setTraceMode((v) => !v);
    setTraceStartId(null);
  };

  const handleExport = (format: 'svg' | 'png' | 'mermaid' | 'ddl') => {
    if (format === 'svg') {
      const svg = generateSchemaSvg(scopedTables, scopedEdges, positions, darkMode);
      downloadTextFile('schema-diagram.svg', svg, 'image/svg+xml');
      notify('Downloaded schema-diagram.svg');
    } else if (format === 'png') {
      const svg = generateSchemaSvg(scopedTables, scopedEdges, positions, darkMode);
      downloadSvgAsPng('schema-diagram.png', svg);
      notify('Downloaded schema-diagram.png');
    } else if (format === 'mermaid') {
      const mermaid = generateMermaidErd(scopedTables, scopedEdges);
      navigator.clipboard?.writeText(mermaid);
      notify('Copied Mermaid erDiagram to clipboard');
    } else if (format === 'ddl') {
      const ddl = generateNormalizedDdl(scopedTables, scopedEdges);
      navigator.clipboard?.writeText(ddl);
      notify('Copied normalized SQL DDL to clipboard');
    }
  };

  return (
    <div className="h-screen w-screen overflow-hidden flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      <TopBar
        activePresetId={activePresetId}
        onSelectPreset={handleSelectPreset}
        onLoadOrgRepoPreset={handleLoadOrgRepoPreset}
        onUploadSqlFile={handleUploadSqlFile}
        onIndexFolderFiles={(files) => handleIndexFolderFiles(files, null)}
        darkMode={darkMode}
        onToggleTheme={() => setDarkMode((d) => !d)}
        onExport={handleExport}
        hasTables={scopedTables.length > 0}
      />

      <main className="flex-1 min-h-0 flex overflow-hidden relative">
        <SqlEditorPane
          sql={sql}
          onChangeSql={handleChangeSql}
          activeFilePath={activeFilePath}
          indexedFiles={parsed.files || []}
          indexStats={parsed.stats}
          onSelectFileToEdit={handleSelectFileToEdit}
          onIndexFolderFiles={(files) => handleIndexFolderFiles(files, null)}
          onLoadOrgRepoPreset={handleLoadOrgRepoPreset}
          onLoadDrizzleModulePreset={handleLoadDrizzleModulePreset}
          scope={scope}
          onChangeScope={handleChangeScope}
          tables={parsed.tables}
          edges={visibleEdges}
          diagnostics={parsed.diagnostics}
          dialectLabel={parsed.dialectLabel}
          selectedTableId={selectedTableId}
          onSelectAndFocusTable={handleSelectAndFocusTable}
          collapsed={sidebarCollapsed}
          onToggleCollapsed={() => setSidebarCollapsed((c) => !c)}
          requestedTab={requestedSidebarTab}
        />

        <SchemaCanvas
          tables={scopedTables}
          edges={scopedEdges}
          positions={positions}
          onMoveTable={handleMoveTable}
          layoutMode={layoutMode}
          onChangeLayoutMode={handleChangeLayoutMode}
          showInferred={showInferred}
          onToggleShowInferred={() => setShowInferred((v) => !v)}
          selectedTableId={selectedTableId}
          selectedEdgeId={selectedEdgeId}
          onSelectTable={handleSelectTable}
          onSelectEdge={handleSelectEdge}
          traceMode={traceMode}
          onToggleTraceMode={handleToggleTraceMode}
          traceStartId={traceStartId}
          tracedPath={tracedPath}
          focusRequest={focusRequest}
          fitRequestNonce={fitRequestNonce}
          onLoadSample={() => handleSelectPreset(SQL_PRESETS[0])}
          scopeBanner={scopeBanner}
          onDropFolderFiles={(files) => handleIndexFolderFiles(files, null)}
        />

        <InspectorDrawer
          tables={parsed.tables}
          edges={visibleEdges}
          selectedTableId={selectedTableId}
          selectedEdgeId={selectedEdgeId}
          tracedPath={tracedPath}
          onSelectAndFocusTable={handleSelectAndFocusTable}
          onStartTraceFromTable={handleStartTraceFromTable}
          onTraceBetween={handleTraceBetween}
          onOpenSourceFile={folderFiles ? handleOpenSourceFileFromInspector : undefined}
          onFocusNeighborhood={(tableId, hops) =>
            handleChangeScope({ type: 'neighborhood', tableId, hops })
          }
          onClearSelection={() => {
            setSelectedTableId(null);
            setSelectedEdgeId(null);
            setTracedPath(null);
          }}
        />

        {toastMessage && (
          <div className="absolute top-4 right-4 z-50 px-3.5 py-2 rounded-md bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 text-xs font-medium shadow-md">
            {toastMessage}
          </div>
        )}
      </main>
    </div>
  );
}
