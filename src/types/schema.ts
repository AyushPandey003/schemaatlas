export type NodeKind = 'table' | 'view' | 'cte' | 'inferred';

export type EdgeKind = 'foreign_key' | 'join' | 'cte_lineage' | 'inferred_fk';

export type Cardinality = '1:N' | '1:1' | 'N:1' | 'N:M';

export type LayoutMode = 'hierarchical' | 'force' | 'clustered';

export interface ColumnReference {
  table: string;
  column: string;
  onDelete?: string;
  onUpdate?: string;
}

export interface ColumnDef {
  name: string;
  type: string;
  isPrimaryKey: boolean;
  isForeignKey: boolean;
  isUnique: boolean;
  isNullable: boolean;
  defaultValue?: string;
  checkExpr?: string;
  references?: ColumnReference;
}

export interface IndexDef {
  name: string;
  columns: string[];
  unique: boolean;
}

export interface TableNode {
  id: string;
  name: string;
  schema: string;
  kind: NodeKind;
  columns: ColumnDef[];
  indexes: IndexDef[];
  lineNumber?: number;
  sourceFile?: string;
}

export interface RelationEdge {
  id: string;
  sourceTable: string;
  sourceColumn: string;
  targetTable: string;
  targetColumn: string;
  kind: EdgeKind;
  cardinality: Cardinality;
  joinType?: string;
  onDelete?: string;
  onUpdate?: string;
  constraintName?: string;
  sourceFile?: string;
}

export interface DiagnosticMessage {
  severity: 'error' | 'warning' | 'info';
  message: string;
  line?: number;
  sourceFile?: string;
}

export interface IndexedSqlFile {
  path: string;
  name: string;
  folder: string;
  content: string;
  sizeBytes: number;
  tableIds: string[];
}

export interface SchemaIndexStats {
  totalFiles: number;
  totalBytes: number;
  durationMs: number;
  schemas: string[];
}

export interface ParsedSchema {
  tables: TableNode[];
  edges: RelationEdge[];
  diagnostics: DiagnosticMessage[];
  dialectLabel: string;
  files?: IndexedSqlFile[];
  stats?: SchemaIndexStats;
}

export interface NodePosition {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type PositionMap = Record<string, NodePosition>;

export interface TracedPath {
  tableIds: string[];
  edgeIds: string[];
  sqlSnippet: string;
}

export type DiagramScope =
  | { type: 'all' }
  | { type: 'file'; filePath: string; includeNeighbors: boolean }
  | { type: 'folder'; folderPath: string; includeNeighbors: boolean }
  | { type: 'neighborhood'; tableId: string; hops: 1 | 2 };
