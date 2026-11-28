import React, { useEffect, useRef, useState } from 'react';
import { Download, FolderOpen, Moon, Sun, Upload } from 'lucide-react';
import { SQL_PRESETS, SqlPreset } from '../data/presets';
import { RawSqlFile, readSqlFilesFromFileList } from '../utils/folderReader';

interface TopBarProps {
  activePresetId: string | null;
  onSelectPreset: (preset: SqlPreset) => void;
  onLoadOrgRepoPreset: () => void;
  onUploadSqlFile: (sql: string) => void;
  onIndexFolderFiles: (files: RawSqlFile[]) => void;
  darkMode: boolean;
  onToggleTheme: () => void;
  onExport: (format: 'svg' | 'png' | 'mermaid' | 'ddl') => void;
  hasTables: boolean;
}

export const TopBar: React.FC<TopBarProps> = ({
  activePresetId,
  onSelectPreset,
  onLoadOrgRepoPreset,
  onUploadSqlFile,
  onIndexFolderFiles,
  darkMode,
  onToggleTheme,
  onExport,
  hasTables,
}) => {
  const [exportOpen, setExportOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setExportOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  useEffect(() => {
    if (folderInputRef.current) {
      folderInputRef.current.setAttribute('webkitdirectory', '');
      folderInputRef.current.setAttribute('directory', '');
    }
  }, []);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        onUploadSqlFile(reader.result);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleFolderChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const sqlFiles = await readSqlFilesFromFileList(files);
    onIndexFolderFiles(sqlFiles);
    e.target.value = '';
  };

  return (
    <header className="h-13 shrink-0 flex items-center justify-between gap-8 px-5 bg-white dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 z-30">
      {/* Zone 1: Single-element Brand Wordmark */}
      <a
        href="#top"
        onClick={(e) => {
          e.preventDefault();
          onSelectPreset(SQL_PRESETS[0]);
        }}
        className="text-base font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded"
      >
        SchemaAtlas
      </a>

      {/* Zone 2: Clean single-line sample & folder indexing actions */}
      <nav aria-label="Schema sources" className="hidden md:flex items-center gap-5 overflow-x-auto thin-scrollbar">
        {SQL_PRESETS.slice(0, 3).map((preset) => {
          const isActive = activePresetId === preset.id;
          return (
            <button
              key={preset.id}
              type="button"
              onClick={() => onSelectPreset(preset)}
              className={`relative py-3.5 text-sm font-medium whitespace-nowrap shrink-0 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded ${
                isActive
                  ? 'text-slate-900 dark:text-slate-100'
                  : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              {preset.label}
              {isActive && (
                <span className="absolute inset-x-0 bottom-0 h-0.5 bg-blue-600 dark:bg-blue-400" />
              )}
            </button>
          );
        })}

        <button
          type="button"
          onClick={onLoadOrgRepoPreset}
          className={`relative py-3.5 text-sm font-medium whitespace-nowrap shrink-0 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded ${
            activePresetId === 'org-repo'
              ? 'text-slate-900 dark:text-slate-100'
              : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
          }`}
        >
          Org Repo
          {activePresetId === 'org-repo' && (
            <span className="absolute inset-x-0 bottom-0 h-0.5 bg-blue-600 dark:bg-blue-400" />
          )}
        </button>

        <button
          type="button"
          onClick={() => folderInputRef.current?.click()}
          className="inline-flex items-center gap-1.5 py-2 text-sm font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200 whitespace-nowrap shrink-0 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded"
        >
          <FolderOpen className="w-3.5 h-3.5" aria-hidden="true" />
          Index Folder
        </button>

        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="inline-flex items-center gap-1.5 py-2 text-sm font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200 whitespace-nowrap shrink-0 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded"
        >
          <Upload className="w-3.5 h-3.5" aria-hidden="true" />
          Import File
        </button>

        <input
          ref={folderInputRef}
          type="file"
          multiple
          onChange={handleFolderChange}
          className="hidden"
          aria-label="Index schema folder"
        />
        <input
          ref={fileInputRef}
          type="file"
          accept=".sql,.ddl,.psql,.ts,.mts,.cts,.txt"
          onChange={handleFileChange}
          className="hidden"
          aria-label="Import SQL or Drizzle TS file"
        />
      </nav>

      {/* Zone 3: Theme switch & Primary Export action */}
      <div className="flex items-center gap-3 shrink-0" ref={menuRef}>
        <button
          type="button"
          onClick={onToggleTheme}
          aria-label={darkMode ? 'Switch to light theme' : 'Switch to dark theme'}
          className="p-2 rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-slate-800/80 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
        >
          {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
        </button>

        <div className="relative">
          <button
            type="button"
            disabled={!hasTables}
            onClick={() => setExportOpen((v) => !v)}
            className="inline-flex items-center gap-2 px-4 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500 disabled:opacity-40 disabled:pointer-events-none rounded-md whitespace-nowrap shrink-0 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            Export
          </button>

          {exportOpen && (
            <div className="absolute right-0 mt-2 w-48 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg shadow-lg z-50">
              <button
                type="button"
                onClick={() => {
                  onExport('svg');
                  setExportOpen(false);
                }}
                className="w-full text-left px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors"
              >
                Download Vector SVG
              </button>
              <button
                type="button"
                onClick={() => {
                  onExport('png');
                  setExportOpen(false);
                }}
                className="w-full text-left px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors"
              >
                Download High-Res PNG
              </button>
              <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
              <button
                type="button"
                onClick={() => {
                  onExport('mermaid');
                  setExportOpen(false);
                }}
                className="w-full text-left px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors"
              >
                Copy Mermaid ERD
              </button>
              <button
                type="button"
                onClick={() => {
                  onExport('ddl');
                  setExportOpen(false);
                }}
                className="w-full text-left px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors"
              >
                Copy Normalized DDL
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
};
