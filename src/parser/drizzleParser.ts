import {
  ColumnDef,
  DiagnosticMessage,
  RelationEdge,
  TableNode,
} from '../types/schema';

export interface DrizzleSourceFile {
  path?: string;
  content: string;
}

interface PendingDrizzleFk {
  sourceTableId: string;
  sourceColumn: string;
  targetSymbol: string;
  targetProp: string;
  onDelete?: string;
  onUpdate?: string;
  sourceFile?: string;
  fromRelation?: boolean;
}

interface DrizzleTableMeta {
  tableNode: TableNode;
  symbolName: string;
  propToSqlCol: Map<string, string>;
}

const DRIZZLE_SIGNATURES = /\b(pgTable|mysqlTable|sqliteTable|singlestoreTable|pgSchema|mysqlSchema|relations)\s*\(/;

export function isDrizzleSchemaContent(content: string): boolean {
  return DRIZZLE_SIGNATURES.test(content);
}

function stripTsCommentsPreserveLines(code: string): string {
  let out = '';
  let i = 0;
  const n = code.length;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;

  while (i < n) {
    const ch = code[i];
    const next = code[i + 1];

    if (inSingle) {
      out += ch;
      if (ch === '\\' && next) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === "'") inSingle = false;
      i++;
      continue;
    }

    if (inDouble) {
      out += ch;
      if (ch === '\\' && next) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === '"') inDouble = false;
      i++;
      continue;
    }

    if (inTemplate) {
      out += ch;
      if (ch === '\\' && next) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === '`') inTemplate = false;
      i++;
      continue;
    }

    if (ch === '/' && next === '/') {
      while (i < n && code[i] !== '\n') i++;
      continue;
    }

    if (ch === '/' && next === '*') {
      i += 2;
      while (i < n && !(code[i] === '*' && code[i + 1] === '/')) {
        if (code[i] === '\n') out += '\n';
        i++;
      }
      i += 2;
      out += ' ';
      continue;
    }

    if (ch === "'") inSingle = true;
    else if (ch === '"') inDouble = true;
    else if (ch === '`') inTemplate = true;

    out += ch;
    i++;
  }

  return out;
}

function extractBalanced(
  text: string,
  openIdx: number,
  openChar: '(' | '{' | '[',
  closeChar: ')' | '}' | ']'
): { inner: string; endIdx: number } | null {
  if (text[openIdx] !== openChar) return null;
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;

  for (let i = openIdx; i < text.length; i++) {
    const c = text[i];
    const next = text[i + 1];
    if (inSingle) {
      if (c === '\\' && next) i++;
      else if (c === "'") inSingle = false;
      continue;
    }
    if (inDouble) {
      if (c === '\\' && next) i++;
      else if (c === '"') inDouble = false;
      continue;
    }
    if (inTemplate) {
      if (c === '\\' && next) i++;
      else if (c === '`') inTemplate = false;
      continue;
    }
    if (c === "'") inSingle = true;
    else if (c === '"') inDouble = true;
    else if (c === '`') inTemplate = true;
    else if (c === openChar) depth++;
    else if (c === closeChar) {
      depth--;
      if (depth === 0) {
        return { inner: text.slice(openIdx + 1, i), endIdx: i };
      }
    }
  }
  return null;
}

function splitTopLevel(body: string, sep = ','): string[] {
  const items: string[] = [];
  let start = 0;
  let paren = 0;
  let brace = 0;
  let bracket = 0;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;

  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    const next = body[i + 1];
    if (inSingle) {
      if (c === '\\' && next) i++;
      else if (c === "'") inSingle = false;
      continue;
    }
    if (inDouble) {
      if (c === '\\' && next) i++;
      else if (c === '"') inDouble = false;
      continue;
    }
    if (inTemplate) {
      if (c === '\\' && next) i++;
      else if (c === '`') inTemplate = false;
      continue;
    }
    if (c === "'") inSingle = true;
    else if (c === '"') inDouble = true;
    else if (c === '`') inTemplate = true;
    else if (c === '(') paren++;
    else if (c === ')') paren = Math.max(0, paren - 1);
    else if (c === '{') brace++;
    else if (c === '}') brace = Math.max(0, brace - 1);
    else if (c === '[') bracket++;
    else if (c === ']') bracket = Math.max(0, bracket - 1);
    else if (c === sep && paren === 0 && brace === 0 && bracket === 0) {
      const part = body.slice(start, i).trim();
      if (part) items.push(part);
      start = i + 1;
    }
  }

  const tail = body.slice(start).trim();
  if (tail) items.push(tail);
  return items;
}

function splitFirstColon(propEntry: string): { key: string; value: string } | null {
  let paren = 0;
  let brace = 0;
  let bracket = 0;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;

  for (let i = 0; i < propEntry.length; i++) {
    const c = propEntry[i];
    const next = propEntry[i + 1];
    if (inSingle) {
      if (c === '\\' && next) i++;
      else if (c === "'") inSingle = false;
      continue;
    }
    if (inDouble) {
      if (c === '\\' && next) i++;
      else if (c === '"') inDouble = false;
      continue;
    }
    if (inTemplate) {
      if (c === '\\' && next) i++;
      else if (c === '`') inTemplate = false;
      continue;
    }
    if (c === "'") inSingle = true;
    else if (c === '"') inDouble = true;
    else if (c === '`') inTemplate = true;
    else if (c === '(') paren++;
    else if (c === ')') paren = Math.max(0, paren - 1);
    else if (c === '{') brace++;
    else if (c === '}') brace = Math.max(0, brace - 1);
    else if (c === '[') bracket++;
    else if (c === ']') bracket = Math.max(0, bracket - 1);
    else if (c === ':' && paren === 0 && brace === 0 && bracket === 0) {
      const rawKey = propEntry.slice(0, i).trim().replace(/^['"`]|['"`]$/g, '');
      const value = propEntry.slice(i + 1).trim();
      if (rawKey) return { key: rawKey, value };
      return null;
    }
  }
  return null;
}

function unquoteJsString(s: string): string {
  const t = s.trim();
  if (
    (t.startsWith('"') && t.endsWith('"')) ||
    (t.startsWith("'") && t.endsWith("'")) ||
    (t.startsWith('`') && t.endsWith('`'))
  ) {
    return t.slice(1, -1);
  }
  return t;
}

function toSnakeCase(str: string): string {
  return str
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[-\s]+/g, '_')
    .toLowerCase();
}

function inferSchemaFromImportPath(importPath: string): string {
  const parts = importPath.replace(/\\/g, '/').split('/').filter(Boolean);
  // e.g. "../core/Company" -> "core"
  if (parts.length >= 2) {
    const parent = parts[parts.length - 2];
    if (parent !== '.' && parent !== '..' && parent !== 'schema' && parent !== 'schemas') {
      return parent;
    }
  }
  return 'external';
}

function formatDrizzleType(builderName: string, argsInner: string): { sqlColName: string | null; sqlType: string } {
  const args = splitTopLevel(argsInner);
  let sqlColName: string | null = null;
  let optsArg = '';

  if (args.length > 0 && /^['"`]/.test(args[0].trim())) {
    sqlColName = unquoteJsString(args[0]);
    optsArg = args[1] || '';
  } else if (args.length > 0) {
    optsArg = args[0];
  }

  const lengthMatch = optsArg.match(/\blength\s*:\s*(\d+)/);
  const precisionMatch = optsArg.match(/\bprecision\s*:\s*(\d+)/);
  const scaleMatch = optsArg.match(/\bscale\s*:\s*(\d+)/);

  const b = builderName.toLowerCase();
  let sqlType = builderName;
  if (b === 'varchar' || b === 'char') {
    sqlType = lengthMatch ? `${b}(${lengthMatch[1]})` : b;
  } else if (b === 'numeric' || b === 'decimal') {
    if (precisionMatch && scaleMatch) sqlType = `${b}(${precisionMatch[1]},${scaleMatch[1]})`;
    else if (precisionMatch) sqlType = `${b}(${precisionMatch[1]})`;
    else sqlType = b;
  } else if (b === 'doubleprecision') {
    sqlType = 'double precision';
  } else if (b === 'timestamp' && /withTimezone\s*:\s*true/.test(optsArg)) {
    sqlType = 'timestamptz';
  }

  return { sqlColName, sqlType };
}

function countLineNumber(text: string, index: number): number {
  let lines = 1;
  for (let i = 0; i < index && i < text.length; i++) {
    if (text[i] === '\n') lines++;
  }
  return lines;
}

export function parseDrizzleFiles(files: DrizzleSourceFile[]): {
  tables: TableNode[];
  edges: RelationEdge[];
  diagnostics: DiagnosticMessage[];
} {
  const diagnostics: DiagnosticMessage[] = [];
  const tableMetas: DrizzleTableMeta[] = [];
  const symbolToMeta = new Map<string, DrizzleTableMeta>();
  const tableIdToMeta = new Map<string, DrizzleTableMeta>();
  const pendingFks: PendingDrizzleFk[] = [];
  const importedSymbols = new Map<string, { originalName: string; importPath: string }>();

  for (const file of files) {
    const cleaned = stripTsCommentsPreserveLines(file.content);

    // 1. Collect ES imports: import { Company, Foo as Bar } from "../core/Company"
    const importRegex = /import\s+\{([^}]+)\}\s+from\s+['"]([^'"]+)['"]/g;
    let impMatch: RegExpExecArray | null;
    while ((impMatch = importRegex.exec(cleaned)) !== null) {
      const importPath = impMatch[2];
      if (importPath.startsWith('drizzle-') || importPath === 'zod') continue;
      const specifiers = impMatch[1].split(',');
      for (const spec of specifiers) {
        const trimmed = spec.trim();
        if (!trimmed) continue;
        const asParts = trimmed.split(/\s+as\s+/);
        const originalName = asParts[0].trim();
        const localName = (asParts[1] || asParts[0]).trim();
        if (localName && !importedSymbols.has(localName)) {
          importedSymbols.set(localName, { originalName, importPath });
        }
      }
    }

    // Also default imports: import Company from "../core/Company"
    const defaultImportRegex = /import\s+([A-Za-z_$][A-Za-z0-9_$]*)\s+from\s+['"]([^'"]+)['"]/g;
    while ((impMatch = defaultImportRegex.exec(cleaned)) !== null) {
      const localName = impMatch[1];
      const importPath = impMatch[2];
      if (importPath.startsWith('drizzle-') || importPath === 'zod') continue;
      if (!importedSymbols.has(localName)) {
        importedSymbols.set(localName, { originalName: localName, importPath });
      }
    }

    // 2. Collect Drizzle schema declarations: const billing = pgSchema("billing")
    const schemaVarMap = new Map<string, string>();
    const schemaDeclRegex = /(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*(?:pgSchema|mysqlSchema|singlestoreSchema)\s*\(\s*(['"`][^'"`]+['"`])\s*\)/g;
    let schMatch: RegExpExecArray | null;
    while ((schMatch = schemaDeclRegex.exec(cleaned)) !== null) {
      schemaVarMap.set(schMatch[1], unquoteJsString(schMatch[2]));
    }

    // 3. Find table declarations: export const Foo = pgTable("foo", { ... }, ...) or schemaVar.table("foo", { ... })
    const tableDeclRegex =
      /(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*(?:(pgTable|mysqlTable|sqliteTable|singlestoreTable)|([A-Za-z_$][A-Za-z0-9_$]*)\.table)\s*\(/g;

    let tblMatch: RegExpExecArray | null;
    while ((tblMatch = tableDeclRegex.exec(cleaned)) !== null) {
      const symbolName = tblMatch[1];
      const schemaVar = tblMatch[3];
      const schemaName = schemaVar ? schemaVarMap.get(schemaVar) || schemaVar : 'public';
      const openParenIdx = tblMatch.index + tblMatch[0].length - 1;
      const callBalanced = extractBalanced(cleaned, openParenIdx, '(', ')');
      if (!callBalanced) {
        diagnostics.push({
          severity: 'warning',
          message: `Unclosed parenthesis in Drizzle table ${symbolName}`,
          line: countLineNumber(cleaned, tblMatch.index),
          sourceFile: file.path,
        });
        continue;
      }

      const callArgs = splitTopLevel(callBalanced.inner);
      if (callArgs.length < 2) continue;

      const sqlTableName = unquoteJsString(callArgs[0]);
      const colsArg = callArgs[1].trim();
      const extraArg = callArgs[2]?.trim();

      if (!colsArg.startsWith('{')) continue;
      const colsBalanced = extractBalanced(colsArg, 0, '{', '}');
      if (!colsBalanced) continue;

      const tableId =
        schemaName !== 'public'
          ? `${schemaName.toLowerCase()}.${sqlTableName.toLowerCase()}`
          : sqlTableName.toLowerCase();

      const tableNode: TableNode = {
        id: tableId,
        name: sqlTableName,
        schema: schemaName,
        kind: 'table',
        columns: [],
        indexes: [],
        lineNumber: countLineNumber(cleaned, tblMatch.index),
        sourceFile: file.path,
      };

      const propToSqlCol = new Map<string, string>();
      const colEntries = splitTopLevel(colsBalanced.inner);

      for (const entry of colEntries) {
        const kv = splitFirstColon(entry);
        if (!kv) continue;
        const propName = kv.key;
        const chain = kv.value;

        // Match initial column builder call: e.g. serial("contact_id") or varchar("code", { length: 255 }) or myEnum("status")
        const builderMatch = chain.match(/^([A-Za-z_$][A-Za-z0-9_$]*)\s*\(/);
        let sqlColName = toSnakeCase(propName);
        let sqlType = 'any';

        if (builderMatch) {
          const bOpenIdx = chain.indexOf('(', builderMatch[1].length);
          const bArgs = extractBalanced(chain, bOpenIdx, '(', ')');
          const parsedType = formatDrizzleType(builderMatch[1], bArgs ? bArgs.inner : '');
          if (parsedType.sqlColName) sqlColName = parsedType.sqlColName;
          sqlType = parsedType.sqlType;
        }

        propToSqlCol.set(propName, sqlColName);

        const isPK = /\.primaryKey\s*\(/.test(chain);
        const isUnique = /\.unique\s*\(/.test(chain);
        const isNotNull = /\.notNull\s*\(/.test(chain) || isPK;

        let defaultValue: string | undefined;
        if (/\.defaultNow\s*\(/.test(chain)) defaultValue = 'now()';
        else if (/\.defaultRandom\s*\(/.test(chain)) defaultValue = 'gen_random_uuid()';
        else {
          const defIdx = chain.search(/\.default\s*\(/);
          if (defIdx !== -1) {
            const pIdx = chain.indexOf('(', defIdx);
            const defBal = extractBalanced(chain, pIdx, '(', ')');
            if (defBal) defaultValue = defBal.inner.trim();
          }
        }

        // Parse .references(() => Target.prop, { onDelete: "cascade" })
        let isFK = false;
        const refIdx = chain.search(/\.references\s*\(/);
        if (refIdx !== -1) {
          const pIdx = chain.indexOf('(', refIdx);
          const refBal = extractBalanced(chain, pIdx, '(', ')');
          if (refBal) {
            const refArgs = splitTopLevel(refBal.inner);
            const fnExpr = refArgs[0] || '';
            const optsExpr = refArgs[1] || '';
            const targetMatch = fnExpr.match(/([A-Za-z_$][A-Za-z0-9_$]*)\.([A-Za-z_$][A-Za-z0-9_$]*)/);
            if (targetMatch) {
              isFK = true;
              const onDelete = optsExpr.match(/onDelete\s*:\s*['"]([^'"]+)['"]/i)?.[1]?.toUpperCase();
              const onUpdate = optsExpr.match(/onUpdate\s*:\s*['"]([^'"]+)['"]/i)?.[1]?.toUpperCase();
              pendingFks.push({
                sourceTableId: tableId,
                sourceColumn: sqlColName,
                targetSymbol: targetMatch[1],
                targetProp: targetMatch[2],
                onDelete,
                onUpdate,
                sourceFile: file.path,
              });
            }
          }
        }

        const colDef: ColumnDef = {
          name: sqlColName,
          type: sqlType,
          isPrimaryKey: isPK,
          isForeignKey: isFK,
          isUnique,
          isNullable: !isNotNull,
          defaultValue,
        };
        tableNode.columns.push(colDef);
      }

      // Parse 3rd argument extra table config (composite PKs, indexes, foreignKey({...}))
      if (extraArg) {
        // primaryKey({ columns: [t.a, t.b] })
        const cpkRegex = /primaryKey\s*\(\s*\{[^}]*columns\s*:\s*\[([^\]]+)\]/g;
        let cpk: RegExpExecArray | null;
        while ((cpk = cpkRegex.exec(extraArg)) !== null) {
          const refs = cpk[1].match(/\.\s*([A-Za-z_$][A-Za-z0-9_$]*)/g) || [];
          for (const r of refs) {
            const prop = r.slice(1).trim();
            const sqlCol = propToSqlCol.get(prop) || toSnakeCase(prop);
            const col = tableNode.columns.find((c) => c.name === sqlCol);
            if (col) {
              col.isPrimaryKey = true;
              col.isNullable = false;
            }
          }
        }

        // index("name").on(t.col1, t.col2) / uniqueIndex("name").on(...)
        const idxRegex = /(uniqueIndex|index|unique)\s*\(\s*(['"`][^'"`]+['"`])?\s*\)\s*\.on\s*\(([^)]+)\)/g;
        let idxM: RegExpExecArray | null;
        while ((idxM = idxRegex.exec(extraArg)) !== null) {
          const isUq = idxM[1] !== 'index';
          const idxName = idxM[2] ? unquoteJsString(idxM[2]) : `${isUq ? 'uq' : 'idx'}_${sqlTableName}`;
          const cols = (idxM[3].match(/\.\s*([A-Za-z_$][A-Za-z0-9_$]*)/g) || []).map(
            (r) => propToSqlCol.get(r.slice(1).trim()) || toSnakeCase(r.slice(1).trim())
          );
          if (cols.length > 0) {
            tableNode.indexes.push({ name: idxName, columns: cols, unique: isUq });
            if (isUq && cols.length === 1) {
              const col = tableNode.columns.find((c) => c.name === cols[0]);
              if (col) col.isUnique = true;
            }
          }
        }

        // foreignKey({ columns: [t.a], foreignColumns: [Other.b] })
        const fkObjRegex = /foreignKey\s*\(\s*\{([\s\S]*?)\}\s*\)/g;
        let fkM: RegExpExecArray | null;
        while ((fkM = fkObjRegex.exec(extraArg)) !== null) {
          const body = fkM[1];
          const srcCols = body.match(/columns\s*:\s*\[([^\]]+)\]/)?.[1];
          const dstCols = body.match(/foreignColumns\s*:\s*\[([^\]]+)\]/)?.[1];
          if (srcCols && dstCols) {
            const srcProp = srcCols.match(/\.\s*([A-Za-z_$][A-Za-z0-9_$]*)/)?.[1];
            const dstPair = dstCols.match(/([A-Za-z_$][A-Za-z0-9_$]*)\.([A-Za-z_$][A-Za-z0-9_$]*)/);
            if (srcProp && dstPair) {
              const sqlCol = propToSqlCol.get(srcProp) || toSnakeCase(srcProp);
              const col = tableNode.columns.find((c) => c.name === sqlCol);
              if (col) col.isForeignKey = true;
              pendingFks.push({
                sourceTableId: tableId,
                sourceColumn: sqlCol,
                targetSymbol: dstPair[1],
                targetProp: dstPair[2],
                sourceFile: file.path,
              });
            }
          }
        }
      }

      const meta: DrizzleTableMeta = { tableNode, symbolName, propToSqlCol };
      tableMetas.push(meta);
      symbolToMeta.set(symbolName, meta);
      tableIdToMeta.set(tableId, meta);
    }
  }

  // 4. Parse Drizzle `relations(SourceTable, ({ one, many }) => ({ ... }))` across all files
  for (const file of files) {
    const cleaned = stripTsCommentsPreserveLines(file.content);
    const relRegex = /\brelations\s*\(\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*,/g;
    let relMatch: RegExpExecArray | null;

    while ((relMatch = relRegex.exec(cleaned)) !== null) {
      const sourceSym = relMatch[1];
      const openIdx = relMatch.index + relMatch[0].indexOf('(');
      const relCall = extractBalanced(cleaned, openIdx, '(', ')');
      if (!relCall) continue;

      const srcMeta = symbolToMeta.get(sourceSym);
      if (!srcMeta) continue;

      // Match every `one(TargetSym, { fields: [Src.prop], references: [Dst.prop] })`
      const oneRegex = /\bone\s*\(\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*,\s*\{/g;
      let oneM: RegExpExecArray | null;
      while ((oneM = oneRegex.exec(relCall.inner)) !== null) {
        const targetSym = oneM[1];
        const objOpenIdx = oneM.index + oneM[0].length - 1;
        const objBal = extractBalanced(relCall.inner, objOpenIdx, '{', '}');
        if (!objBal) continue;

        const fieldsMatch = objBal.inner.match(/fields\s*:\s*\[\s*([A-Za-z_$][A-Za-z0-9_$]*)\.([A-Za-z_$][A-Za-z0-9_$]*)/);
        const refsMatch = objBal.inner.match(/references\s*:\s*\[\s*([A-Za-z_$][A-Za-z0-9_$]*)\.([A-Za-z_$][A-Za-z0-9_$]*)/);

        if (fieldsMatch && refsMatch) {
          const srcProp = fieldsMatch[2];
          const dstSym = refsMatch[1] || targetSym;
          const dstProp = refsMatch[2];
          const srcSqlCol = srcMeta.propToSqlCol.get(srcProp) || toSnakeCase(srcProp);

          const col = srcMeta.tableNode.columns.find((c) => c.name === srcSqlCol);
          if (col) col.isForeignKey = true;

          pendingFks.push({
            sourceTableId: srcMeta.tableNode.id,
            sourceColumn: srcSqlCol,
            targetSymbol: dstSym,
            targetProp: dstProp,
            sourceFile: file.path,
            fromRelation: true,
          });
        }
      }
    }
  }

  // 5. Materialize all FKs and create stub nodes for imported cross-module tables not present in folder
  const edges: RelationEdge[] = [];
  const edgeKeys = new Set<string>();

  for (const fk of pendingFks) {
    let targetMeta = symbolToMeta.get(fk.targetSymbol);

    if (!targetMeta) {
      // Target table was imported from an outside module (e.g. `import { Company } from "../core/Company"`)
      const imp = importedSymbols.get(fk.targetSymbol);
      const stubSchema = imp ? inferSchemaFromImportPath(imp.importPath) : 'external';
      const stubSqlName = toSnakeCase(fk.targetSymbol);
      const stubId = stubSchema !== 'public' ? `${stubSchema}.${stubSqlName}` : stubSqlName;

      targetMeta = tableIdToMeta.get(stubId);
      if (!targetMeta) {
        const stubNode: TableNode = {
          id: stubId,
          name: fk.targetSymbol,
          schema: stubSchema,
          kind: 'inferred',
          columns: [],
          indexes: [],
          sourceFile: imp ? imp.importPath : undefined,
        };
        targetMeta = {
          tableNode: stubNode,
          symbolName: fk.targetSymbol,
          propToSqlCol: new Map(),
        };
        tableMetas.push(targetMeta);
        symbolToMeta.set(fk.targetSymbol, targetMeta);
        tableIdToMeta.set(stubId, targetMeta);
      }
    }

    const targetSqlCol =
      targetMeta.propToSqlCol.get(fk.targetProp) || toSnakeCase(fk.targetProp);

    // Ensure referenced column exists on stub/inferred target tables
    if (!targetMeta.tableNode.columns.some((c) => c.name === targetSqlCol)) {
      targetMeta.tableNode.columns.push({
        name: targetSqlCol,
        type: 'key',
        isPrimaryKey: targetSqlCol === 'id' || targetSqlCol.endsWith('_id'),
        isForeignKey: false,
        isUnique: true,
        isNullable: false,
      });
    }

    const srcMeta = tableIdToMeta.get(fk.sourceTableId);
    const srcCol = srcMeta?.tableNode.columns.find((c) => c.name === fk.sourceColumn);
    const cardinality = srcCol && (srcCol.isPrimaryKey || srcCol.isUnique) ? '1:1' : '1:N';

    const key = `${fk.sourceTableId}.${fk.sourceColumn}->${targetMeta.tableNode.id}.${targetSqlCol}`;
    if (edgeKeys.has(key)) {
      // Upgrade onDelete/onUpdate if an inline .references() provided it and a relations() block duplicated it
      const existing = edges.find(
        (e) =>
          e.sourceTable === fk.sourceTableId &&
          e.sourceColumn === fk.sourceColumn &&
          e.targetTable === targetMeta!.tableNode.id &&
          e.targetColumn === targetSqlCol
      );
      if (existing && !existing.onDelete && fk.onDelete) existing.onDelete = fk.onDelete;
      if (existing && !existing.onUpdate && fk.onUpdate) existing.onUpdate = fk.onUpdate;
      continue;
    }

    edgeKeys.add(key);
    edges.push({
      id: `drizzle_edge_${edges.length + 1}_${fk.sourceTableId}_${fk.sourceColumn}`,
      sourceTable: fk.sourceTableId,
      sourceColumn: fk.sourceColumn,
      targetTable: targetMeta.tableNode.id,
      targetColumn: targetSqlCol,
      kind: 'foreign_key',
      cardinality,
      onDelete: fk.onDelete,
      onUpdate: fk.onUpdate,
      sourceFile: fk.sourceFile,
    });
  }

  return {
    tables: tableMetas.map((m) => m.tableNode),
    edges,
    diagnostics,
  };
}
