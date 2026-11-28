import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Code2,
  FileCode2,
  Filter,
  Folder,
  FolderOpen,
  FolderTree,
  Search,
  Trash2,
  Wand2,
} from 'lucide-react';
import {
  DiagnosticMessage,
  DiagramScope,
  IndexedSqlFile,
  RelationEdge,
  SchemaIndexStats,
  TableNode,
} from '../types/schema';
import { RawSqlFile, readSqlFilesFromDataTransfer, readSqlFilesFromFileList } from '../utils/folderReader';

interface SqlEditorPaneProps {
  sql: string;
  onChangeSql: (val: string) => void;
  activeFilePath: string | null;
  indexedFiles: IndexedSqlFile[];
  indexStats?: SchemaIndexStats;
  onSelectFileToEdit: (filePath: string) => void;
  onIndexFolderFiles: (files: RawSqlFile[]) => void;
  onLoadOrgRepoPreset: () => void;
  onLoadDrizzleModulePreset?: () => void;
  scope: DiagramScope;
  onChangeScope: (scope: DiagramScope) => void;
  tables: TableNode[];
  edges: RelationEdge[];
  diagnostics: DiagnosticMessage[];
  dialectLabel: string;
  selectedTableId: string | null;
  onSelectAndFocusTable: (tableId: string) => void;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  requestedTab?: { tab: 'sql' | 'tree' | 'folder'; nonce: number } | null;
}

export const SqlEditorPane: React.FC<SqlEditorPaneProps> = ({
  sql,
  onChangeSql,
  activeFilePath,
  indexedFiles,
  indexStats,
  onSelectFileToEdit,
  onIndexFolderFiles,
  onLoadOrgRepoPreset,
  onLoadDrizzleModulePreset,
  scope,
  onChangeScope,
  tables,
  edges,
  diagnostics,
  dialectLabel,
  selectedTableId,
  onSelectAndFocusTable,
  collapsed,
  onToggleCollapsed,
  requestedTab,
}) => {
  const [activeTab, setActiveTab] = useState<'sql' | 'tree' | 'folder'>('sql');
  const [searchQuery, setSearchQuery] = useState('');
  const [fileSearch, setFileSearch] = useState('');
  const [isDragOver, setIsDragOver] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (requestedTab) {
      setActiveTab(requestedTab.tab);
    }
  }, [requestedTab]);

  useEffect(() => {
    if (folderInputRef.current) {
      folderInputRef.current.setAttribute('webkitdirectory', '');
      folderInputRef.current.setAttribute('directory', '');
    }
  }, [activeTab]);

  const lineCount = useMemo(() => Math.max(1, sql.split('\n').length), [sql]);

  const handleScroll = () => {
    if (textareaRef.current && gutterRef.current) {
      gutterRef.current.scrollTop = textareaRef.current.scrollTop;
    }
  };

  const handleFormatSql = () => {
    const formatted = sql
      .replace(/\r\n/g, '\n')
      .replace(/;\s*/g, ';\n\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    onChangeSql(formatted + '\n');
  };

  const handleFolderDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
    const files = await readSqlFilesFromDataTransfer(e.dataTransfer);
    if (files.length > 0) {
      onIndexFolderFiles(files);
    }
  };

  const handleFolderInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const parsed = await readSqlFilesFromFileList(files);
    onIndexFolderFiles(parsed);
    e.target.value = '';
  };

  const groupedTables = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = tables.filter((t) => {
      if (!q) return true;
      if (
        t.name.toLowerCase().includes(q) ||
        t.schema.toLowerCase().includes(q) ||
        (t.sourceFile && t.sourceFile.toLowerCase().includes(q))
      ) {
        return true;
      }
      return t.columns.some((c) => c.name.toLowerCase().includes(q) || c.type.toLowerCase().includes(q));
    });

    const groups = new Map<string, TableNode[]>();
    for (const t of filtered) {
      const key = t.schema || 'public';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(t);
    }
    return Array.from(groups.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [tables, searchQuery]);

  const groupedFiles = useMemo(() => {
    const q = fileSearch.trim().toLowerCase();
    const filtered = indexedFiles.filter((f) => {
      if (!q) return true;
      return f.path.toLowerCase().includes(q);
    });
    const groups = new Map<string, IndexedSqlFile[]>();
    for (const f of filtered) {
      if (!groups.has(f.folder)) groups.set(f.folder, []);
      groups.get(f.folder)!.push(f);
    }
    return Array.from(groups.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [indexedFiles, fileSearch]);

  if (collapsed) {
    return (
      <aside className="w-11 shrink-0 bg-white dark:bg-slate-950 border-r border-slate-200 dark:border-slate-800 flex flex-col items-center py-3 gap-3 z-20">
        <button
          type="button"
          onClick={onToggleCollapsed}
          aria-label="Expand SQL & Schema sidebar"
          className="p-2 rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-slate-800 transition-colors"
        >
          <ChevronRight className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => {
            setActiveTab('sql');
            onToggleCollapsed();
          }}
          aria-label="Open SQL editor"
          className="p-2 rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-slate-800 transition-colors"
        >
          <Code2 className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => {
            setActiveTab('tree');
            onToggleCollapsed();
          }}
          aria-label="Open schema navigator"
          className="p-2 rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-slate-800 transition-colors"
        >
          <FolderTree className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => {
            setActiveTab('folder');
            onToggleCollapsed();
          }}
          aria-label="Open folder index"
          className="p-2 rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-slate-800 transition-colors"
        >
          <FolderOpen className="w-4 h-4" />
        </button>
      </aside>
    );
  }

  return (
    <aside className="w-80 md:w-88 lg:w-96 shrink-0 bg-white dark:bg-slate-950 border-r border-slate-200 dark:border-slate-800 flex flex-col h-full z-20">
      {/* Segmented Control Tabs + Collapse */}
      <div className="h-11 px-3 flex items-center justify-between border-b border-slate-200 dark:border-slate-800 shrink-0">
        <div className="flex items-center gap-0.5 p-0.5 bg-slate-100 dark:bg-slate-900 rounded-md">
          <button
            type="button"
            onClick={() => setActiveTab('sql')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
              activeTab === 'sql'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <Code2 className="w-3.5 h-3.5" aria-hidden="true" />
            Editor
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('tree')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
              activeTab === 'tree'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <FolderTree className="w-3.5 h-3.5" aria-hidden="true" />
            Navigator
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('folder')}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
              activeTab === 'folder'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <FolderOpen className="w-3.5 h-3.5" aria-hidden="true" />
            Folder
          </button>
        </div>

        <button
          type="button"
          onClick={onToggleCollapsed}
          aria-label="Collapse sidebar"
          className="p-1.5 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>
      </div>

      {/* Summary line: clean unboxed metadata */}
      <div className="px-3.5 py-2 border-b border-slate-100 dark:border-slate-900 flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400 shrink-0">
        <div className="flex items-center gap-1.5 tabular-nums truncate">
          <span className="font-medium text-slate-700 dark:text-slate-300">{dialectLabel}</span>
          <span aria-hidden="true">·</span>
          <span>{tables.length} {tables.length === 1 ? 'table' : 'tables'}</span>
          <span aria-hidden="true">·</span>
          <span>{edges.length} {edges.length === 1 ? 'link' : 'links'}</span>
          {indexStats && indexStats.totalFiles > 1 && (
            <>
              <span aria-hidden="true">·</span>
              <span>{indexStats.totalFiles} files</span>
            </>
          )}
        </div>

        {activeTab === 'sql' && (
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={handleFormatSql}
              title="Clean whitespace"
              className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              aria-label="Format SQL spacing"
            >
              <Wand2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onChangeSql('')}
              title="Clear SQL"
              className="p-1 rounded text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              aria-label="Clear SQL input"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Active file indicator when inspecting a file from a multi-file folder */}
      {activeTab === 'sql' && activeFilePath && (
        <div className="px-3.5 py-1.5 border-b border-slate-100 dark:border-slate-900 bg-slate-50/70 dark:bg-slate-900/50 flex items-center justify-between gap-2 text-[11px] shrink-0">
          <span className="font-mono text-slate-600 dark:text-slate-300 truncate">
            {activeFilePath}
          </span>
          <button
            type="button"
            onClick={() => setActiveTab('folder')}
            className="text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap shrink-0"
          >
            All Files
          </button>
        </div>
      )}

      {/* Tab Body */}
      {activeTab === 'sql' && (
        <div className="flex-1 min-h-0 flex flex-col">
          <div className="flex-1 min-h-0 flex relative bg-slate-50/50 dark:bg-slate-900/40">
            <div
              ref={gutterRef}
              aria-hidden="true"
              className="w-10 py-3 pr-2 text-right font-mono text-[11px] leading-[1.65] text-slate-400 dark:text-slate-600 select-none overflow-hidden border-r border-slate-200/70 dark:border-slate-800/80 tabular-nums shrink-0"
            >
              {Array.from({ length: lineCount }, (_, idx) => (
                <div key={idx}>{idx + 1}</div>
              ))}
            </div>

            <textarea
              ref={textareaRef}
              value={sql}
              onChange={(e) => onChangeSql(e.target.value)}
              onScroll={handleScroll}
              spellCheck={false}
              aria-label="SQL or Drizzle TypeScript Schema Input"
              placeholder="Paste SQL (CREATE TABLE, ALTER TABLE, SELECT ... JOIN) or Drizzle ORM TypeScript (pgTable, mysqlTable, relations)..."
              className="flex-1 w-full h-full resize-none bg-transparent py-3 px-3 font-mono text-[12px] leading-[1.65] text-slate-800 dark:text-slate-200 placeholder:text-slate-400 dark:placeholder:text-slate-600 focus:outline-none thin-scrollbar"
            />
          </div>

          {diagnostics.length > 0 && (
            <div className="px-3.5 py-2.5 border-t border-slate-200 dark:border-slate-800 bg-amber-50/70 dark:bg-amber-950/20 text-xs text-amber-800 dark:text-amber-300 space-y-1 shrink-0">
              {diagnostics.map((d, idx) => (
                <div key={idx} className="flex items-start gap-2">
                  {d.line && <span className="font-mono text-[11px] opacity-75 tabular-nums">L{d.line}</span>}
                  <span>{d.message}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {activeTab === 'tree' && (
        <div className="flex-1 min-h-0 flex flex-col">
          <div className="p-3 border-b border-slate-100 dark:border-slate-900 shrink-0">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search tables, columns, or files..."
                className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md text-slate-800 dark:text-slate-200 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto thin-scrollbar p-2 space-y-4">
            {groupedTables.length === 0 ? (
              <div className="px-3 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                No matching tables or columns.
              </div>
            ) : (
              groupedTables.map(([schemaName, schemaTables]) => (
                <div key={schemaName}>
                  <div className="px-2 pb-1.5 text-[11px] font-semibold tracking-wide text-slate-400 dark:text-slate-500 flex items-center justify-between">
                    <span>{schemaName}</span>
                    <span className="tabular-nums font-normal">{schemaTables.length}</span>
                  </div>
                  <div className="space-y-0.5">
                    {schemaTables.map((t) => {
                      const isSelected = selectedTableId === t.id;
                      const relCount = edges.filter(
                        (e) => e.sourceTable === t.id || e.targetTable === t.id
                      ).length;
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => onSelectAndFocusTable(t.id)}
                          className={`w-full text-left px-2.5 py-2 rounded-md flex items-center justify-between gap-2 transition-colors ${
                            isSelected
                              ? 'bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                              : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100/80 dark:hover:bg-slate-900'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-medium truncate">{t.name}</div>
                            <div className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums truncate">
                              {t.kind !== 'table' ? `${t.kind} · ` : ''}
                              {t.columns.length} cols · {relCount} {relCount === 1 ? 'rel' : 'rels'}
                              {t.sourceFile ? ` · ${t.sourceFile.split('/').pop()}` : ''}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {activeTab === 'folder' && (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragOver(true);
          }}
          onDragLeave={() => setIsDragOver(false)}
          onDrop={handleFolderDrop}
          className="flex-1 min-h-0 flex flex-col"
        >
          <input
            ref={folderInputRef}
            type="file"
            multiple
            onChange={handleFolderInputChange}
            className="hidden"
            aria-label="Choose organization schema folder"
          />

          {/* Folder dropzone / picker */}
          <div className="p-3 border-b border-slate-100 dark:border-slate-900 space-y-2.5 shrink-0">
            <div
              className={`p-3 rounded-lg border border-dashed text-center space-y-2 transition-colors ${
                isDragOver
                  ? 'border-blue-500 bg-blue-50/70 dark:bg-blue-950/30'
                  : 'border-slate-300 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-900/40'
              }`}
            >
              <p className="text-xs text-slate-600 dark:text-slate-300">
                Drop a schema folder here or browse to index <span className="font-mono">.sql</span>, <span className="font-mono">.ddl</span>, and Drizzle <span className="font-mono">.ts</span> files across modules.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-1.5">
                <button
                  type="button"
                  onClick={() => folderInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500 rounded-md whitespace-nowrap shrink-0 transition-colors"
                >
                  <FolderOpen className="w-3.5 h-3.5" aria-hidden="true" />
                  Select Folder
                </button>
                <button
                  type="button"
                  onClick={onLoadOrgRepoPreset}
                  className="px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800 rounded-md whitespace-nowrap shrink-0 transition-colors"
                >
                  SQL Repo
                </button>
                {onLoadDrizzleModulePreset && (
                  <button
                    type="button"
                    onClick={onLoadDrizzleModulePreset}
                    className="px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800 rounded-md whitespace-nowrap shrink-0 transition-colors"
                  >
                    Drizzle (.ts)
                  </button>
                )}
              </div>
            </div>

            {indexedFiles.length > 0 && (
              <>
                {indexStats && (
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums flex items-center justify-between px-0.5">
                    <span>
                      Indexed {indexStats.totalFiles} files · {indexStats.schemas.length} schemas
                    </span>
                    <span>{indexStats.durationMs}ms</span>
                  </div>
                )}

                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={fileSearch}
                    onChange={(e) => setFileSearch(e.target.value)}
                    placeholder="Filter indexed files or folders..."
                    className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md text-slate-800 dark:text-slate-200 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
              </>
            )}
          </div>

          {/* Indexed File Tree */}
          <div className="flex-1 overflow-y-auto thin-scrollbar p-2 space-y-3">
            {indexedFiles.length === 0 ? (
              <div className="px-4 py-8 text-center text-xs text-slate-400 dark:text-slate-500 leading-relaxed">
                No folder indexed yet. Cross-file <span className="font-mono">ALTER TABLE</span> foreign keys, views, and schemas are resolved automatically across files.
              </div>
            ) : (
              groupedFiles.map(([folderPath, dirFiles]) => {
                const isFolderFiltered =
                  scope.type === 'folder' && scope.folderPath === folderPath;
                return (
                  <div key={folderPath} className="space-y-1">
                    <div className="px-2 py-1 flex items-center justify-between gap-2 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <Folder className="w-3.5 h-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                        <span className="truncate font-mono">{folderPath}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          onChangeScope(
                            isFolderFiltered
                              ? { type: 'all' }
                              : { type: 'folder', folderPath, includeNeighbors: true }
                          )
                        }
                        title={isFolderFiltered ? 'Show full schema' : 'Filter diagram to this folder'}
                        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10.5px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                          isFolderFiltered
                            ? 'bg-blue-600 text-white'
                            : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        <Filter className="w-2.5 h-2.5" aria-hidden="true" />
                        {isFolderFiltered ? 'Focused' : 'Focus'}
                      </button>
                    </div>

                    <div className="space-y-0.5 pl-2">
                      {dirFiles.map((file) => {
                        const isEditing = activeFilePath === file.path;
                        const isFileFiltered =
                          scope.type === 'file' && scope.filePath === file.path;
                        return (
                          <div
                            key={file.path}
                            className={`group rounded-md flex items-center justify-between gap-1 pr-1.5 transition-colors ${
                              isEditing
                                ? 'bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                                : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100/80 dark:hover:bg-slate-900'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                onSelectFileToEdit(file.path);
                                setActiveTab('sql');
                              }}
                              className="flex-1 min-w-0 text-left px-2 py-1.5 flex items-center gap-2"
                            >
                              <FileCode2 className="w-3.5 h-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                              <div className="min-w-0">
                                <div className="font-mono text-[11.5px] truncate">{file.name}</div>
                                <div className="text-[10.5px] text-slate-400 dark:text-slate-500 tabular-nums">
                                  {file.tableIds.length} {file.tableIds.length === 1 ? 'table' : 'tables'} ·{' '}
                                  {(file.sizeBytes / 1024).toFixed(1)} KB
                                </div>
                              </div>
                            </button>

                            <button
                              type="button"
                              onClick={() =>
                                onChangeScope(
                                  isFileFiltered
                                    ? { type: 'all' }
                                    : { type: 'file', filePath: file.path, includeNeighbors: true }
                                )
                              }
                              title={isFileFiltered ? 'Show full schema' : 'Isolate this file in diagram'}
                              className={`p-1.5 rounded transition-colors ${
                                isFileFiltered
                                  ? 'text-blue-600 dark:text-blue-400 bg-blue-100/80 dark:bg-blue-900/50'
                                  : 'text-slate-400 opacity-0 group-hover:opacity-100 hover:text-slate-700 dark:hover:text-slate-200'
                              }`}
                              aria-label={`Filter diagram to ${file.name}`}
                            >
                              <Filter className="w-3 h-3" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </aside>
  );
};
