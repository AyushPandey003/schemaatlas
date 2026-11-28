import {
  Cardinality,
  ColumnDef,
  DiagnosticMessage,
  IndexedSqlFile,
  ParsedSchema,
  RelationEdge,
  TableNode,
} from '../types/schema';
import { isDrizzleSchemaContent, parseDrizzleFiles } from './drizzleParser';

interface StatementChunk {
  text: string;
  startLine: number;
  sourceFile?: string;
}

const SQL_KEYWORDS = new Set([
  'SELECT', 'FROM', 'WHERE', 'JOIN', 'INNER', 'LEFT', 'RIGHT', 'FULL', 'OUTER', 'CROSS',
  'ON', 'USING', 'AS', 'AND', 'OR', 'NOT', 'NULL', 'IS', 'IN', 'EXISTS', 'BETWEEN',
  'LIKE', 'ILIKE', 'GROUP', 'BY', 'HAVING', 'ORDER', 'ASC', 'DESC', 'LIMIT', 'OFFSET',
  'UNION', 'ALL', 'DISTINCT', 'CASE', 'WHEN', 'THEN', 'ELSE', 'END', 'CAST', 'COALESCE',
  'COUNT', 'SUM', 'AVG', 'MIN', 'MAX', 'WITH', 'RECURSIVE', 'INTO', 'VALUES', 'SET',
  'UPDATE', 'DELETE', 'INSERT', 'CREATE', 'TABLE', 'VIEW', 'MATERIALIZED', 'INDEX',
  'ALTER', 'ADD', 'CONSTRAINT', 'PRIMARY', 'KEY', 'FOREIGN', 'REFERENCES', 'UNIQUE',
  'CHECK', 'DEFAULT', 'TRUE', 'FALSE', 'CURRENT_TIMESTAMP', 'NOW', 'OVER', 'PARTITION',
]);

function stripCommentsPreserveLines(sql: string): string {
  let out = '';
  let i = 0;
  const n = sql.length;
  let inSingle = false;
  let inDouble = false;
  let inBacktick = false;
  let inBracket = false;
  let dollarTag: string | null = null;

  while (i < n) {
    const ch = sql[i];
    const next = sql[i + 1];

    if (dollarTag) {
      if (sql.startsWith(dollarTag, i)) {
        out += dollarTag;
        i += dollarTag.length;
        dollarTag = null;
      } else {
        out += ch;
        i++;
      }
      continue;
    }

    if (inSingle) {
      out += ch;
      if (ch === "'" && next === "'") {
        out += next;
        i += 2;
        continue;
      }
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
      if (ch === '"' && next === '"') {
        out += next;
        i += 2;
        continue;
      }
      if (ch === '"') inDouble = false;
      i++;
      continue;
    }

    if (inBacktick) {
      out += ch;
      if (ch === '`') inBacktick = false;
      i++;
      continue;
    }

    if (inBracket) {
      out += ch;
      if (ch === ']') inBracket = false;
      i++;
      continue;
    }

    if ((ch === '-' && next === '-') || ch === '#') {
      while (i < n && sql[i] !== '\n') {
        i++;
      }
      continue;
    }

    if (ch === '/' && next === '*') {
      i += 2;
      while (i < n && !(sql[i] === '*' && sql[i + 1] === '/')) {
        if (sql[i] === '\n') out += '\n';
        i++;
      }
      i += 2;
      out += ' ';
      continue;
    }

    if (ch === "'") inSingle = true;
    else if (ch === '"') inDouble = true;
    else if (ch === '`') inBacktick = true;
    else if (ch === '[') inBracket = true;
    else if (ch === '$') {
      const m = sql.slice(i).match(/^\$[A-Za-z0-9_]*\$/);
      if (m) {
        dollarTag = m[0];
        out += dollarTag;
        i += dollarTag.length;
        continue;
      }
    }

    out += ch;
    i++;
  }

  return out;
}

function splitStatements(cleanedSql: string, sourceFile?: string): StatementChunk[] {
  const chunks: StatementChunk[] = [];
  let start = 0;
  let startLine = 1;
  let currentLine = 1;

  let inSingle = false;
  let inDouble = false;
  let inBacktick = false;
  let inBracket = false;
  let dollarTag: string | null = null;
  let parenDepth = 0;

  for (let i = 0; i < cleanedSql.length; i++) {
    const ch = cleanedSql[i];
    const next = cleanedSql[i + 1];

    if (ch === '\n') currentLine++;

    if (dollarTag) {
      if (cleanedSql.startsWith(dollarTag, i)) {
        i += dollarTag.length - 1;
        dollarTag = null;
      }
      continue;
    }

    if (inSingle) {
      if (ch === "'" && next === "'") i++;
      else if (ch === '\\' && next) i++;
      else if (ch === "'") inSingle = false;
      continue;
    }
    if (inDouble) {
      if (ch === '"' && next === '"') i++;
      else if (ch === '"') inDouble = false;
      continue;
    }
    if (inBacktick) {
      if (ch === '`') inBacktick = false;
      continue;
    }
    if (inBracket) {
      if (ch === ']') inBracket = false;
      continue;
    }

    if (ch === "'") inSingle = true;
    else if (ch === '"') inDouble = true;
    else if (ch === '`') inBacktick = true;
    else if (ch === '[') inBracket = true;
    else if (ch === '$') {
      const m = cleanedSql.slice(i).match(/^\$[A-Za-z0-9_]*\$/);
      if (m) {
        dollarTag = m[0];
        i += dollarTag.length - 1;
      }
    } else if (ch === '(') {
      parenDepth++;
    } else if (ch === ')') {
      parenDepth = Math.max(0, parenDepth - 1);
    } else if (ch === ';' && parenDepth === 0) {
      const raw = cleanedSql.slice(start, i).trim();
      if (raw.length > 0) {
        chunks.push({ text: raw, startLine, sourceFile });
      }
      start = i + 1;
      startLine = currentLine;
    }
  }

  const tail = cleanedSql.slice(start).trim();
  if (tail.length > 0) {
    chunks.push({ text: tail, startLine, sourceFile });
  }

  return chunks;
}

function unquoteIdent(raw: string): string {
  const s = raw.trim();
  if (
    (s.startsWith('"') && s.endsWith('"')) ||
    (s.startsWith('`') && s.endsWith('`')) ||
    (s.startsWith('[') && s.endsWith(']'))
  ) {
    return s.slice(1, -1).trim();
  }
  return s;
}

function parseTableIdentifier(raw: string): { schema: string; name: string; id: string } {
  const parts: string[] = [];
  let cur = '';
  let inQ: string | null = null;
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (inQ) {
      if ((inQ === '[' && c === ']') || c === inQ) {
        inQ = null;
      }
      cur += c;
    } else if (c === '"' || c === '`' || c === '[') {
      inQ = c;
      cur += c;
    } else if (c === '.') {
      parts.push(unquoteIdent(cur));
      cur = '';
    } else {
      cur += c;
    }
  }
  if (cur.trim()) parts.push(unquoteIdent(cur));

  if (parts.length >= 2) {
    const schema = parts[parts.length - 2];
    const name = parts[parts.length - 1];
    return {
      schema,
      name,
      id: `${schema.toLowerCase()}.${name.toLowerCase()}`,
    };
  }
  const name = parts[0] || raw;
  return {
    schema: 'public',
    name,
    id: name.toLowerCase(),
  };
}

function extractBalancedParen(text: string, openIdx: number): { inner: string; endIdx: number } | null {
  if (text[openIdx] !== '(') return null;
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let inBacktick = false;

  for (let i = openIdx; i < text.length; i++) {
    const c = text[i];
    const next = text[i + 1];
    if (inSingle) {
      if (c === "'" && next === "'") i++;
      else if (c === '\\' && next) i++;
      else if (c === "'") inSingle = false;
      continue;
    }
    if (inDouble) {
      if (c === '"') inDouble = false;
      continue;
    }
    if (inBacktick) {
      if (c === '`') inBacktick = false;
      continue;
    }
    if (c === "'") inSingle = true;
    else if (c === '"') inDouble = true;
    else if (c === '`') inBacktick = true;
    else if (c === '(') depth++;
    else if (c === ')') {
      depth--;
      if (depth === 0) {
        return { inner: text.slice(openIdx + 1, i), endIdx: i };
      }
    }
  }
  return null;
}

function splitTopLevelCommas(body: string): string[] {
  const items: string[] = [];
  let start = 0;
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let inBacktick = false;

  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    const next = body[i + 1];
    if (inSingle) {
      if (c === "'" && next === "'") i++;
      else if (c === '\\' && next) i++;
      else if (c === "'") inSingle = false;
      continue;
    }
    if (inDouble) {
      if (c === '"') inDouble = false;
      continue;
    }
    if (inBacktick) {
      if (c === '`') inBacktick = false;
      continue;
    }
    if (c === "'") inSingle = true;
    else if (c === '"') inDouble = true;
    else if (c === '`') inBacktick = true;
    else if (c === '(') depth++;
    else if (c === ')') depth = Math.max(0, depth - 1);
    else if (c === ',' && depth === 0) {
      const part = body.slice(start, i).trim();
      if (part) items.push(part);
      start = i + 1;
    }
  }
  const tail = body.slice(start).trim();
  if (tail) items.push(tail);
  return items;
}

function parseColumnList(rawList: string): string[] {
  return splitTopLevelCommas(rawList)
    .map((c) => unquoteIdent(c.replace(/\s+(ASC|DESC)\b.*$/i, '').trim()))
    .filter(Boolean);
}

function extractLeadingIdent(str: string): { ident: string; rest: string } | null {
  const s = str.trim();
  if (!s) return null;
  if (s[0] === '"' || s[0] === '`' || s[0] === '[') {
    const close = s[0] === '[' ? ']' : s[0];
    const idx = s.indexOf(close, 1);
    if (idx !== -1) {
      return { ident: s.slice(1, idx).trim(), rest: s.slice(idx + 1).trim() };
    }
  }
  const m = s.match(/^([A-Za-z_][A-Za-z0-9_$]*)\s*([\s\S]*)$/);
  if (m) {
    return { ident: m[1], rest: m[2].trim() };
  }
  return null;
}

function extractDataType(rest: string): { dataType: string; remainder: string } {
  const constraintKeywords = new Set([
    'NOT', 'NULL', 'PRIMARY', 'UNIQUE', 'DEFAULT', 'REFERENCES', 'CHECK',
    'CONSTRAINT', 'GENERATED', 'AUTO_INCREMENT', 'AUTOINCREMENT', 'IDENTITY',
    'COLLATE', 'COMMENT', 'ON', 'AS', 'STORED', 'VIRTUAL',
  ]);

  let i = 0;
  let depth = 0;
  const tokens: string[] = [];
  let cur = '';
  let inSingle = false;

  while (i < rest.length) {
    const c = rest[i];
    if (inSingle) {
      cur += c;
      if (c === "'" && rest[i + 1] !== "'") inSingle = false;
      else if (c === "'" && rest[i + 1] === "'") {
        cur += "'";
        i++;
      }
      i++;
      continue;
    }
    if (c === "'") {
      inSingle = true;
      cur += c;
      i++;
      continue;
    }
    if (c === '(') {
      depth++;
      cur += c;
      i++;
      continue;
    }
    if (c === ')') {
      depth = Math.max(0, depth - 1);
      cur += c;
      i++;
      continue;
    }
    if (depth === 0 && /\s/.test(c)) {
      if (cur.trim()) {
        const upper = cur.trim().toUpperCase();
        if (constraintKeywords.has(upper)) {
          const prev = tokens[tokens.length - 1]?.toUpperCase();
          if (
            (upper === 'WITH' || upper === 'WITHOUT') &&
            (prev === 'TIMESTAMP' || prev === 'TIME')
          ) {
            tokens.push(cur.trim());
            cur = '';
            i++;
            continue;
          }
          break;
        }
        tokens.push(cur.trim());
        cur = '';
      }
      i++;
      continue;
    }
    cur += c;
    i++;
  }

  if (cur.trim() && !constraintKeywords.has(cur.trim().toUpperCase())) {
    tokens.push(cur.trim());
    return {
      dataType: tokens.join(' ').replace(/\s+\(/g, '('),
      remainder: rest.slice(i).trim(),
    };
  }

  const remainderStart = i - cur.length;
  return {
    dataType: tokens.join(' ').replace(/\s+\(/g, '(') || 'any',
    remainder: rest.slice(Math.max(0, remainderStart)).trim(),
  };
}

function guessDialect(sql: string): string {
  if (/\bJSONB\b|\bSERIAL\b|\bBIGSERIAL\b|\bTIMESTAMPTZ\b|\bUUID\b|::/i.test(sql)) return 'PostgreSQL';
  if (/`[A-Za-z0-9_]+`|\bAUTO_INCREMENT\b|\bENGINE\s*=\s*\w+|\bTINYINT\b/i.test(sql)) return 'MySQL';
  if (/\[dbo\]|\bNVARCHAR\b|\bIDENTITY\s*\(/i.test(sql)) return 'SQL Server';
  if (/\bAUTOINCREMENT\b|\bPRAGMA\b/i.test(sql)) return 'SQLite';
  return 'ANSI SQL';
}

function statementPriority(text: string): number {
  if (/^CREATE\s+(?:OR\s+REPLACE\s+)?(?:(?:TEMP|TEMPORARY|UNLOGGED|GLOBAL|LOCAL)\s+)?TABLE\b/i.test(text)) {
    return 0; // Phase 1: base table definitions across all files
  }
  if (/^ALTER\s+TABLE\b|^CREATE\s+(?:UNIQUE\s+)?INDEX\b/i.test(text)) {
    return 1; // Phase 2: constraints & indexes (can live in separate migration files)
  }
  if (/^CREATE\s+(?:OR\s+REPLACE\s+)?(?:MATERIALIZED\s+)?VIEW\b/i.test(text)) {
    return 2; // Phase 3: views depending on base tables
  }
  return 3; // Phase 4: queries / CTEs
}

function parseStatementsCore(
  statements: StatementChunk[],
  combinedSqlSample: string,
  emptyHint: boolean
): ParsedSchema {
  const diagnostics: DiagnosticMessage[] = [];
  const tableMap = new Map<string, TableNode>();
  const shortNameIndex = new Map<string, string[]>();
  const edges: RelationEdge[] = [];
  const edgeKeys = new Set<string>();

  const registerTable = (node: TableNode) => {
    tableMap.set(node.id, node);
    const short = node.name.toLowerCase();
    const list = shortNameIndex.get(short) || [];
    if (!list.includes(node.id)) list.push(node.id);
    shortNameIndex.set(short, list);
  };

  const resolveTableId = (rawIdent: string, preferredSchema?: string): string => {
    const parsed = parseTableIdentifier(rawIdent);
    if (tableMap.has(parsed.id)) return parsed.id;
    const short = parsed.name.toLowerCase();
    if (preferredSchema) {
      const candidate = `${preferredSchema.toLowerCase()}.${short}`;
      if (tableMap.has(candidate)) return candidate;
    }
    const candidates = shortNameIndex.get(short);
    if (candidates && candidates.length > 0) return candidates[0];
    return parsed.id;
  };

  const ensureTableExists = (
    rawIdent: string,
    kind: TableNode['kind'] = 'inferred',
    lineNumber?: number,
    sourceFile?: string
  ): TableNode => {
    const resolvedId = resolveTableId(rawIdent);
    const existing = tableMap.get(resolvedId);
    if (existing) return existing;
    const parsed = parseTableIdentifier(rawIdent);
    const created: TableNode = {
      id: parsed.id,
      name: parsed.name,
      schema: parsed.schema,
      kind,
      columns: [],
      indexes: [],
      lineNumber,
      sourceFile,
    };
    registerTable(created);
    return created;
  };

  const ensureColumnExists = (table: TableNode, colName: string, type = 'inferred'): ColumnDef => {
    const clean = unquoteIdent(colName);
    let col = table.columns.find((c) => c.name.toLowerCase() === clean.toLowerCase());
    if (!col) {
      col = {
        name: clean,
        type,
        isPrimaryKey: clean.toLowerCase() === 'id',
        isForeignKey: false,
        isUnique: false,
        isNullable: true,
      };
      table.columns.push(col);
    }
    return col;
  };

  const addEdge = (edge: Omit<RelationEdge, 'id'>) => {
    const key = `${edge.sourceTable}.${edge.sourceColumn}->${edge.targetTable}.${edge.targetColumn}:${edge.kind}`;
    if (edgeKeys.has(key)) return;
    if (edge.kind === 'join') {
      const fkForward = `${edge.sourceTable}.${edge.sourceColumn}->${edge.targetTable}.${edge.targetColumn}:foreign_key`;
      const fkReverse = `${edge.targetTable}.${edge.targetColumn}->${edge.sourceTable}.${edge.sourceColumn}:foreign_key`;
      if (edgeKeys.has(fkForward) || edgeKeys.has(fkReverse)) return;
    }
    edgeKeys.add(key);
    edges.push({
      ...edge,
      id: `edge_${edges.length + 1}_${edge.sourceTable}_${edge.sourceColumn}`,
    });
  };

  const parseQueryBlock = (
    querySql: string,
    lineNumber: number,
    sourceFile: string | undefined,
    targetViewOrCte?: TableNode
  ) => {
    let mainQuery = querySql.trim();
    const cteNames = new Set<string>();

    if (/^WITH\b/i.test(mainQuery)) {
      let pos = 4;
      if (/^\s+RECURSIVE\b/i.test(mainQuery.slice(pos))) {
        pos += mainQuery.slice(pos).match(/^\s+RECURSIVE\b/i)![0].length;
      }
      while (pos < mainQuery.length) {
        const rest = mainQuery.slice(pos).trimStart();
        pos = mainQuery.length - rest.length;

        const m = rest.match(/^([A-Za-z_"`\[][A-Za-z0-9_$"`\]]*)\s*(?:\(([^)]*)\))?\s+AS\s*\(/i);
        if (!m) break;

        const cteName = unquoteIdent(m[1]);
        cteNames.add(cteName.toLowerCase());
        const openParenIdx = pos + rest.indexOf('(', m[0].length - 1);
        const balanced = extractBalancedParen(mainQuery, openParenIdx);
        if (!balanced) break;

        const cteNode = ensureTableExists(cteName, 'cte', lineNumber, sourceFile);
        if (m[2]) {
          for (const colName of parseColumnList(m[2])) {
            ensureColumnExists(cteNode, colName, 'cte_col');
          }
        }
        parseQueryBlock(balanced.inner, lineNumber, sourceFile, cteNode);

        pos = balanced.endIdx + 1;
        const after = mainQuery.slice(pos).trimStart();
        if (after.startsWith(',')) {
          pos = mainQuery.length - after.length + 1;
        } else {
          mainQuery = after;
          break;
        }
      }
    }

    const aliasToTableId = new Map<string, string>();
    const referencedTableIds: string[] = [];

    if (targetViewOrCte) {
      const selMatch = mainQuery.match(/^\s*SELECT\s+(?:DISTINCT\s+)?([\s\S]*?)\bFROM\b/i);
      if (selMatch) {
        const projItems = splitTopLevelCommas(selMatch[1]);
        for (const item of projItems) {
          const trimmed = item.trim();
          if (trimmed === '*' || trimmed.endsWith('.*')) continue;
          const asMatch = trimmed.match(/\bAS\s+([A-Za-z_"`\[][A-Za-z0-9_$"`\]]*)$/i);
          if (asMatch) {
            ensureColumnExists(targetViewOrCte, unquoteIdent(asMatch[1]), 'projected');
          } else {
            const colRefMatch = trimmed.match(/(?:[A-Za-z_"`\[][A-Za-z0-9_$"`\]]*\.)?([A-Za-z_"`\[][A-Za-z0-9_$"`\]]*)$/);
            if (colRefMatch && !SQL_KEYWORDS.has(colRefMatch[1].toUpperCase())) {
              ensureColumnExists(targetViewOrCte, unquoteIdent(colRefMatch[1]), 'projected');
            }
          }
        }
      }
    }

    const tableRefPattern =
      /(?:^|\s)(FROM|((?:INNER|LEFT|RIGHT|FULL|CROSS|NATURAL)(?:\s+OUTER)?\s+)?JOIN|UPDATE|INTO|USING)\s+([A-Za-z_"`\[][A-Za-z0-9_$.`"\]]*)(?:\s+(?:AS\s+)?([A-Za-z_][A-Za-z0-9_]*))?/gi;

    let match: RegExpExecArray | null;
    while ((match = tableRefPattern.exec(mainQuery)) !== null) {
      const kw = match[1].toUpperCase();
      const rawTable = match[3];
      const rawAlias = match[4];

      if (!rawTable || SQL_KEYWORDS.has(rawTable.toUpperCase())) continue;

      const isCte = cteNames.has(unquoteIdent(rawTable).toLowerCase());
      const tblNode = ensureTableExists(rawTable, isCte ? 'cte' : 'inferred', lineNumber, sourceFile);
      referencedTableIds.push(tblNode.id);

      aliasToTableId.set(tblNode.name.toLowerCase(), tblNode.id);
      aliasToTableId.set(tblNode.id, tblNode.id);

      if (rawAlias && !SQL_KEYWORDS.has(rawAlias.toUpperCase())) {
        aliasToTableId.set(rawAlias.toLowerCase(), tblNode.id);
      }

      if (targetViewOrCte && targetViewOrCte.id !== tblNode.id) {
        addEdge({
          sourceTable: targetViewOrCte.id,
          sourceColumn: targetViewOrCte.columns[0]?.name || '*',
          targetTable: tblNode.id,
          targetColumn: tblNode.columns[0]?.name || '*',
          kind: 'cte_lineage',
          cardinality: '1:N',
          joinType: kw.includes('JOIN') ? kw.replace(/\s+/g, ' ') : 'SOURCE',
          sourceFile,
        });
      }
    }

    const fromCommaMatch = mainQuery.match(/\bFROM\s+([^;]+?)(?=\b(?:WHERE|JOIN|INNER|LEFT|RIGHT|FULL|CROSS|GROUP|ORDER|HAVING|LIMIT|UNION)\b|$)/i);
    if (fromCommaMatch && fromCommaMatch[1].includes(',')) {
      const commaParts = splitTopLevelCommas(fromCommaMatch[1]);
      for (const part of commaParts) {
        const m = part.trim().match(/^([A-Za-z_"`\[][A-Za-z0-9_$.`"\]]*)(?:\s+(?:AS\s+)?([A-Za-z_][A-Za-z0-9_]*))?$/i);
        if (m && !SQL_KEYWORDS.has(m[1].toUpperCase())) {
          const tblNode = ensureTableExists(m[1], 'inferred', lineNumber, sourceFile);
          if (!referencedTableIds.includes(tblNode.id)) referencedTableIds.push(tblNode.id);
          aliasToTableId.set(tblNode.name.toLowerCase(), tblNode.id);
          if (m[2] && !SQL_KEYWORDS.has(m[2].toUpperCase())) {
            aliasToTableId.set(m[2].toLowerCase(), tblNode.id);
          }
        }
      }
    }

    const joinClauseRegex =
      /((?:INNER|LEFT|RIGHT|FULL|CROSS|NATURAL)(?:\s+OUTER)?\s+)?JOIN\s+([A-Za-z_"`\[][A-Za-z0-9_$.`"\]]*)(?:\s+(?:AS\s+)?([A-Za-z_][A-Za-z0-9_]*))?\s+(?:ON\s+([\s\S]*?)(?=\b(?:INNER|LEFT|RIGHT|FULL|CROSS|NATURAL|JOIN|WHERE|GROUP|ORDER|HAVING|LIMIT|UNION)\b|$)|USING\s*\(([^)]+)\))/gi;

    while ((match = joinClauseRegex.exec(mainQuery)) !== null) {
      const joinType = (match[1] ? `${match[1].trim()} JOIN` : 'INNER JOIN').replace(/\s+/g, ' ').toUpperCase();
      const joinedRaw = match[2];
      const joinedId = resolveTableId(joinedRaw);
      const onExpr = match[4];
      const usingExpr = match[5];

      if (onExpr) {
        const eqPattern = /([A-Za-z_"`\[][A-Za-z0-9_$"`\]]*)\.([A-Za-z_"`\[][A-Za-z0-9_$"`\]]*)\s*=\s*([A-Za-z_"`\[][A-Za-z0-9_$"`\]]*)\.([A-Za-z_"`\[][A-Za-z0-9_$"`\]]*)/g;
        let eq: RegExpExecArray | null;
        while ((eq = eqPattern.exec(onExpr)) !== null) {
          const t1Ref = unquoteIdent(eq[1]).toLowerCase();
          const c1 = unquoteIdent(eq[2]);
          const t2Ref = unquoteIdent(eq[3]).toLowerCase();
          const c2 = unquoteIdent(eq[4]);

          const t1Id = aliasToTableId.get(t1Ref) || resolveTableId(t1Ref);
          const t2Id = aliasToTableId.get(t2Ref) || resolveTableId(t2Ref);
          const n1 = ensureTableExists(t1Id, 'inferred', lineNumber, sourceFile);
          const n2 = ensureTableExists(t2Id, 'inferred', lineNumber, sourceFile);
          ensureColumnExists(n1, c1, c1.toLowerCase().endsWith('_id') ? 'fk' : 'key');
          ensureColumnExists(n2, c2, c2.toLowerCase().endsWith('_id') ? 'fk' : 'key');

          addEdge({
            sourceTable: n1.id,
            sourceColumn: c1,
            targetTable: n2.id,
            targetColumn: c2,
            kind: 'join',
            cardinality: '1:N',
            joinType,
            sourceFile,
          });
        }
      } else if (usingExpr && referencedTableIds.length >= 2) {
        const cols = parseColumnList(usingExpr);
        const prevTableId = referencedTableIds.find((id) => id !== joinedId) || referencedTableIds[0];
        const n1 = tableMap.get(joinedId);
        const n2 = tableMap.get(prevTableId);
        if (n1 && n2) {
          for (const col of cols) {
            ensureColumnExists(n1, col, 'key');
            ensureColumnExists(n2, col, 'key');
            addEdge({
              sourceTable: n1.id,
              sourceColumn: col,
              targetTable: n2.id,
              targetColumn: col,
              kind: 'join',
              cardinality: '1:N',
              joinType: `${joinType} USING`,
              sourceFile,
            });
          }
        }
      }
    }

    const whereMatch = mainQuery.match(/\bWHERE\b([\s\S]*?)(?=\b(?:GROUP\s+BY|HAVING|ORDER\s+BY|LIMIT|UNION)\b|$)/i);
    if (whereMatch) {
      const eqPattern = /([A-Za-z_"`\[][A-Za-z0-9_$"`\]]*)\.([A-Za-z_"`\[][A-Za-z0-9_$"`\]]*)\s*=\s*([A-Za-z_"`\[][A-Za-z0-9_$"`\]]*)\.([A-Za-z_"`\[][A-Za-z0-9_$"`\]]*)/g;
      let eq: RegExpExecArray | null;
      while ((eq = eqPattern.exec(whereMatch[1])) !== null) {
        const t1Ref = unquoteIdent(eq[1]).toLowerCase();
        const c1 = unquoteIdent(eq[2]);
        const t2Ref = unquoteIdent(eq[3]).toLowerCase();
        const c2 = unquoteIdent(eq[4]);
        const t1Id = aliasToTableId.get(t1Ref);
        const t2Id = aliasToTableId.get(t2Ref);
        if (t1Id && t2Id && t1Id !== t2Id) {
          const n1 = tableMap.get(t1Id)!;
          const n2 = tableMap.get(t2Id)!;
          ensureColumnExists(n1, c1, 'key');
          ensureColumnExists(n2, c2, 'key');
          addEdge({
            sourceTable: n1.id,
            sourceColumn: c1,
            targetTable: n2.id,
            targetColumn: c2,
            kind: 'join',
            cardinality: '1:N',
            joinType: 'WHERE JOIN',
            sourceFile,
          });
        }
      }
    }

    const colRefRegex = /\b([A-Za-z_"`\[][A-Za-z0-9_$"`\]]*)\.([A-Za-z_"`\[][A-Za-z0-9_$"`\]]*)\b/g;
    while ((match = colRefRegex.exec(mainQuery)) !== null) {
      const tblRef = unquoteIdent(match[1]).toLowerCase();
      const colName = unquoteIdent(match[2]);
      if (colName === '*') continue;
      const resolved = aliasToTableId.get(tblRef);
      if (resolved && tableMap.has(resolved)) {
        const tbl = tableMap.get(resolved)!;
        if (tbl.kind === 'inferred' || tbl.kind === 'cte') {
          ensureColumnExists(tbl, colName, colName.toLowerCase().endsWith('_id') ? 'id / fk' : 'column');
        }
      }
    }
  };

  const orderedStatements = [...statements].sort(
    (a, b) => statementPriority(a.text) - statementPriority(b.text)
  );

  let materializedExplicitFks = false;
  const materializeExplicitFks = () => {
    if (materializedExplicitFks) return;
    materializedExplicitFks = true;
    for (const table of tableMap.values()) {
      for (const col of table.columns) {
        if (col.references) {
          const targetNode = ensureTableExists(col.references.table, 'inferred', table.lineNumber, table.sourceFile);
          const targetCol = ensureColumnExists(targetNode, col.references.column, col.type);
          const cardinality: Cardinality = col.isPrimaryKey || col.isUnique ? '1:1' : '1:N';

          addEdge({
            sourceTable: table.id,
            sourceColumn: col.name,
            targetTable: targetNode.id,
            targetColumn: targetCol.name,
            kind: 'foreign_key',
            cardinality,
            onDelete: col.references.onDelete,
            onUpdate: col.references.onUpdate,
            sourceFile: table.sourceFile,
          });
        }
      }
    }
  };

  for (const stmt of orderedStatements) {
    const text = stmt.text.trim();
    if (!text || /^SET\b|^BEGIN\b|^COMMIT\b|^USE\b|^GO\b|^PRAGMA\b|^COMMENT\b/i.test(text)) {
      continue;
    }

    if (statementPriority(text) >= 2) {
      materializeExplicitFks();
    }

    // 1. CREATE TABLE
    const createTableMatch = text.match(
      /^CREATE\s+(?:OR\s+REPLACE\s+)?(?:(?:TEMP|TEMPORARY|UNLOGGED|GLOBAL|LOCAL)\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([A-Za-z0-9_$.`"\[\]]+)\s*\(/i
    );
    if (createTableMatch) {
      const tableIdent = parseTableIdentifier(createTableMatch[1]);
      const parenIdx = text.indexOf('(', createTableMatch[0].length - 1);
      const balanced = extractBalancedParen(text, parenIdx);

      if (!balanced) {
        diagnostics.push({
          severity: 'warning',
          message: `Unclosed parenthesis in CREATE TABLE ${tableIdent.name}`,
          line: stmt.startLine,
          sourceFile: stmt.sourceFile,
        });
        continue;
      }

      const tableNode: TableNode = {
        id: tableIdent.id,
        name: tableIdent.name,
        schema: tableIdent.schema,
        kind: 'table',
        columns: [],
        indexes: [],
        lineNumber: stmt.startLine,
        sourceFile: stmt.sourceFile,
      };
      registerTable(tableNode);

      const items = splitTopLevelCommas(balanced.inner);
      const pendingTableFKs: Array<{
        cols: string[];
        refTable: string;
        refCols: string[];
        onDelete?: string;
        onUpdate?: string;
        constraintName?: string;
      }> = [];

      for (const rawItem of items) {
        const item = rawItem.trim();
        if (!item) continue;

        const constraintPrefixMatch = item.match(/^(?:CONSTRAINT\s+([A-Za-z0-9_"`\[\]]+)\s+)?(PRIMARY\s+KEY|FOREIGN\s+KEY|UNIQUE(?:\s+KEY|\s+INDEX)?|CHECK|INDEX|KEY|FULLTEXT)\b([\s\S]*)$/i);
        if (constraintPrefixMatch) {
          const constraintName = constraintPrefixMatch[1] ? unquoteIdent(constraintPrefixMatch[1]) : undefined;
          const kindUpper = constraintPrefixMatch[2].toUpperCase().replace(/\s+/g, ' ');
          const rest = constraintPrefixMatch[3].trim();

          if (kindUpper === 'PRIMARY KEY') {
            const p = rest.match(/\(([^)]+)\)/);
            if (p) {
              for (const colName of parseColumnList(p[1])) {
                const col = tableNode.columns.find((c) => c.name.toLowerCase() === colName.toLowerCase());
                if (col) {
                  col.isPrimaryKey = true;
                  col.isNullable = false;
                }
              }
            }
          } else if (kindUpper.startsWith('UNIQUE')) {
            const p = rest.match(/\(([^)]+)\)/);
            if (p) {
              const cols = parseColumnList(p[1]);
              for (const colName of cols) {
                const col = tableNode.columns.find((c) => c.name.toLowerCase() === colName.toLowerCase());
                if (col) col.isUnique = true;
              }
              tableNode.indexes.push({
                name: constraintName || `uq_${tableNode.name}_${cols.join('_')}`,
                columns: cols,
                unique: true,
              });
            }
          } else if (kindUpper === 'FOREIGN KEY') {
            const fkMatch = rest.match(
              /^\(([^)]+)\)\s*REFERENCES\s+([A-Za-z0-9_$.`"\[\]]+)\s*(?:\(([^)]+)\))?([\s\S]*)$/i
            );
            if (fkMatch) {
              const cols = parseColumnList(fkMatch[1]);
              const refTable = fkMatch[2];
              const refCols = fkMatch[3] ? parseColumnList(fkMatch[3]) : ['id'];
              const tail = fkMatch[4] || '';
              const onDelete = tail.match(/ON\s+DELETE\s+(CASCADE|SET\s+NULL|SET\s+DEFAULT|RESTRICT|NO\s+ACTION)/i)?.[1]?.toUpperCase();
              const onUpdate = tail.match(/ON\s+UPDATE\s+(CASCADE|SET\s+NULL|SET\s+DEFAULT|RESTRICT|NO\s+ACTION)/i)?.[1]?.toUpperCase();
              pendingTableFKs.push({ cols, refTable, refCols, onDelete, onUpdate, constraintName });
            }
          } else if (kindUpper === 'INDEX' || kindUpper === 'KEY') {
            const idxMatch = rest.match(/^(?:([A-Za-z0-9_"`\[\]]+)\s+)?\(([^)]+)\)/);
            if (idxMatch) {
              const cols = parseColumnList(idxMatch[2]);
              tableNode.indexes.push({
                name: idxMatch[1] ? unquoteIdent(idxMatch[1]) : `idx_${tableNode.name}_${cols.join('_')}`,
                columns: cols,
                unique: false,
              });
            }
          }
          continue;
        }

        const lead = extractLeadingIdent(item);
        if (!lead) continue;

        const { dataType, remainder } = extractDataType(lead.rest);
        const upperRem = remainder.toUpperCase();
        const isPK = /\bPRIMARY\s+KEY\b/.test(upperRem);
        const isUnique = /\bUNIQUE\b/.test(upperRem);
        const isNotNull = /\bNOT\s+NULL\b/.test(upperRem) || isPK;
        const defaultMatch = remainder.match(/\bDEFAULT\s+('(?:''|[^'])*'|\([^)]+\)|[^\s,]+)/i);
        const checkMatch = remainder.match(/\bCHECK\s*\(([^)]+)\)/i);
        const refMatch = remainder.match(
          /\bREFERENCES\s+([A-Za-z0-9_$.`"\[\]]+)\s*(?:\(([^)]+)\))?([\s\S]*)$/i
        );

        const colDef: ColumnDef = {
          name: lead.ident,
          type: dataType,
          isPrimaryKey: isPK,
          isForeignKey: Boolean(refMatch),
          isUnique,
          isNullable: !isNotNull,
          defaultValue: defaultMatch ? defaultMatch[1] : undefined,
          checkExpr: checkMatch ? checkMatch[1] : undefined,
        };

        if (refMatch) {
          const refTableRaw = refMatch[1];
          const refCol = refMatch[2] ? parseColumnList(refMatch[2])[0] || 'id' : 'id';
          const refTail = refMatch[3] || '';
          const onDelete = refTail.match(/ON\s+DELETE\s+(CASCADE|SET\s+NULL|SET\s+DEFAULT|RESTRICT|NO\s+ACTION)/i)?.[1]?.toUpperCase();
          const onUpdate = refTail.match(/ON\s+UPDATE\s+(CASCADE|SET\s+NULL|SET\s+DEFAULT|RESTRICT|NO\s+ACTION)/i)?.[1]?.toUpperCase();

          colDef.references = {
            table: refTableRaw,
            column: refCol,
            onDelete,
            onUpdate,
          };
        }

        tableNode.columns.push(colDef);
      }

      for (const fk of pendingTableFKs) {
        fk.cols.forEach((colName, idx) => {
          const col = tableNode.columns.find((c) => c.name.toLowerCase() === colName.toLowerCase());
          const targetCol = fk.refCols[idx] || fk.refCols[0] || 'id';
          if (col) {
            col.isForeignKey = true;
            col.references = {
              table: fk.refTable,
              column: targetCol,
              onDelete: fk.onDelete,
              onUpdate: fk.onUpdate,
            };
          } else {
            tableNode.columns.push({
              name: colName,
              type: 'key',
              isPrimaryKey: false,
              isForeignKey: true,
              isUnique: false,
              isNullable: true,
              references: {
                table: fk.refTable,
                column: targetCol,
                onDelete: fk.onDelete,
                onUpdate: fk.onUpdate,
              },
            });
          }
        });
      }
      continue;
    }

    // 2. ALTER TABLE
    const alterMatch = text.match(
      /^ALTER\s+TABLE\s+(?:ONLY\s+)?(?:IF\s+EXISTS\s+)?([A-Za-z0-9_$.`"\[\]]+)\s+([\s\S]+)$/i
    );
    if (alterMatch) {
      const tableNode = ensureTableExists(alterMatch[1], 'table', stmt.startLine, stmt.sourceFile);
      const actions = splitTopLevelCommas(alterMatch[2]);
      for (const action of actions) {
        const fkMatch = action.match(
          /^ADD\s+(?:CONSTRAINT\s+([A-Za-z0-9_"`\[\]]+)\s+)?FOREIGN\s+KEY\s*\(([^)]+)\)\s*REFERENCES\s+([A-Za-z0-9_$.`"\[\]]+)\s*(?:\(([^)]+)\))?([\s\S]*)$/i
        );
        if (fkMatch) {
          const constraintName = fkMatch[1] ? unquoteIdent(fkMatch[1]) : undefined;
          const cols = parseColumnList(fkMatch[2]);
          const refTable = fkMatch[3];
          const refCols = fkMatch[4] ? parseColumnList(fkMatch[4]) : ['id'];
          const tail = fkMatch[5] || '';
          const onDelete = tail.match(/ON\s+DELETE\s+(CASCADE|SET\s+NULL|SET\s+DEFAULT|RESTRICT|NO\s+ACTION)/i)?.[1]?.toUpperCase();
          const onUpdate = tail.match(/ON\s+UPDATE\s+(CASCADE|SET\s+NULL|SET\s+DEFAULT|RESTRICT|NO\s+ACTION)/i)?.[1]?.toUpperCase();

          cols.forEach((colName, idx) => {
            const col = ensureColumnExists(tableNode, colName, 'key');
            col.isForeignKey = true;
            col.references = {
              table: refTable,
              column: refCols[idx] || refCols[0] || 'id',
              onDelete,
              onUpdate,
            };
          });
          if (constraintName) {
            tableNode.indexes.push({ name: constraintName, columns: cols, unique: false });
          }
          continue;
        }

        const pkMatch = action.match(/^ADD\s+(?:CONSTRAINT\s+[A-Za-z0-9_"`\[\]]+\s+)?PRIMARY\s+KEY\s*\(([^)]+)\)/i);
        if (pkMatch) {
          for (const colName of parseColumnList(pkMatch[1])) {
            const col = ensureColumnExists(tableNode, colName, 'key');
            col.isPrimaryKey = true;
            col.isNullable = false;
          }
          continue;
        }

        const addColMatch = action.match(/^ADD\s+(?:COLUMN\s+)?(?:IF\s+NOT\s+EXISTS\s+)?([\s\S]+)$/i);
        if (addColMatch && !/^CONSTRAINT\b|^UNIQUE\b|^CHECK\b/i.test(addColMatch[1])) {
          const lead = extractLeadingIdent(addColMatch[1]);
          if (lead) {
            const { dataType, remainder } = extractDataType(lead.rest);
            const col = ensureColumnExists(tableNode, lead.ident, dataType);
            col.type = dataType;
            if (/\bNOT\s+NULL\b/i.test(remainder)) col.isNullable = false;
          }
        }
      }
      continue;
    }

    // 3. CREATE INDEX
    const idxStmt = text.match(
      /^CREATE\s+(UNIQUE\s+)?INDEX\s+(?:CONCURRENTLY\s+)?(?:IF\s+NOT\s+EXISTS\s+)?([A-Za-z0-9_"`\[\]]+)\s+ON\s+([A-Za-z0-9_$.`"\[\]]+)(?:\s+USING\s+\w+)?\s*\(([^)]+)\)/i
    );
    if (idxStmt) {
      const unique = Boolean(idxStmt[1]);
      const idxName = unquoteIdent(idxStmt[2]);
      const tableNode = ensureTableExists(idxStmt[3], 'table', stmt.startLine, stmt.sourceFile);
      const cols = parseColumnList(idxStmt[4]);
      tableNode.indexes.push({ name: idxName, columns: cols, unique });
      if (unique && cols.length === 1) {
        const col = tableNode.columns.find((c) => c.name.toLowerCase() === cols[0].toLowerCase());
        if (col) col.isUnique = true;
      }
      continue;
    }

    // 4. CREATE VIEW
    const viewStmt = text.match(
      /^CREATE\s+(?:OR\s+REPLACE\s+)?(?:MATERIALIZED\s+)?VIEW\s+(?:IF\s+NOT\s+EXISTS\s+)?([A-Za-z0-9_$.`"\[\]]+)(?:\s*\(([^)]+)\))?\s+AS\s+([\s\S]+)$/i
    );
    if (viewStmt) {
      const viewIdent = parseTableIdentifier(viewStmt[1]);
      const viewNode: TableNode = {
        id: viewIdent.id,
        name: viewIdent.name,
        schema: viewIdent.schema,
        kind: 'view',
        columns: [],
        indexes: [],
        lineNumber: stmt.startLine,
        sourceFile: stmt.sourceFile,
      };
      registerTable(viewNode);
      if (viewStmt[2]) {
        for (const c of parseColumnList(viewStmt[2])) {
          ensureColumnExists(viewNode, c, 'view_col');
        }
      }
      parseQueryBlock(viewStmt[3], stmt.startLine, stmt.sourceFile, viewNode);
      continue;
    }

    // 5. Queries
    if (/^(WITH|SELECT|INSERT|UPDATE|DELETE|MERGE)\b/i.test(text)) {
      parseQueryBlock(text, stmt.startLine, stmt.sourceFile);
    }
  }

  materializeExplicitFks();

  const allTables = Array.from(tableMap.values());
  for (const table of allTables) {
    if (table.kind !== 'table') continue;
    for (const col of table.columns) {
      if (col.isForeignKey || col.references) continue;
      const lc = col.name.toLowerCase();
      if (!lc.endsWith('_id') && !lc.endsWith('_uuid')) continue;
      const stem = lc.replace(/_(id|uuid)$/, '');
      if (!stem || stem === table.name.toLowerCase()) continue;

      const candidateNames = [stem, `${stem}s`, `${stem}es`, stem.replace(/y$/, 'ies')];
      let matchedTarget: TableNode | undefined;
      for (const cand of candidateNames) {
        const hit = allTables.find(
          (t) =>
            t.id !== table.id &&
            t.name.toLowerCase() === cand &&
            (t.schema === table.schema || cand !== stem || allTables.filter((x) => x.name.toLowerCase() === cand).length === 1)
        );
        if (hit) {
          matchedTarget = hit;
          break;
        }
      }

      if (matchedTarget) {
        const targetPk =
          matchedTarget.columns.find((c) => c.isPrimaryKey) ||
          matchedTarget.columns.find((c) => c.name.toLowerCase() === 'id') ||
          matchedTarget.columns.find((c) => c.name.toLowerCase() === lc);
        if (targetPk) {
          addEdge({
            sourceTable: table.id,
            sourceColumn: col.name,
            targetTable: matchedTarget.id,
            targetColumn: targetPk.name,
            kind: 'inferred_fk',
            cardinality: col.isUnique ? '1:1' : '1:N',
            sourceFile: table.sourceFile,
          });
        }
      }
    }
  }

  const tables = Array.from(tableMap.values());
  if (tables.length === 0 && emptyHint) {
    diagnostics.push({
      severity: 'info',
      message: 'No tables or joins detected yet. Try CREATE TABLE, ALTER TABLE, or SELECT ... JOIN.',
      line: 1,
    });
  }

  return {
    tables,
    edges,
    diagnostics,
    dialectLabel: guessDialect(combinedSqlSample),
  };
}

export function parseSqlToSchema(sqlInput: string): ParsedSchema {
  if (isDrizzleSchemaContent(sqlInput)) {
    const drizzle = parseDrizzleFiles([{ content: sqlInput }]);
    return {
      tables: drizzle.tables,
      edges: drizzle.edges,
      diagnostics: drizzle.diagnostics,
      dialectLabel: 'Drizzle TS',
    };
  }
  const cleaned = stripCommentsPreserveLines(sqlInput);
  const statements = splitStatements(cleaned);
  return parseStatementsCore(statements, sqlInput, sqlInput.trim().length > 0);
}

export function indexSqlFiles(
  rawFiles: Array<{ path: string; content: string }>
): ParsedSchema {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const allStatements: StatementChunk[] = [];
  const drizzleFiles: Array<{ path: string; content: string }> = [];
  let totalBytes = 0;
  let sampleSql = '';
  let sqlFileCount = 0;

  const normalizedFiles = [...rawFiles]
    .filter((f) => f.content.trim().length > 0)
    .sort((a, b) => a.path.localeCompare(b.path));

  for (const file of normalizedFiles) {
    totalBytes += file.content.length;
    const isTs = /\.(ts|mts|cts)$/i.test(file.path) || isDrizzleSchemaContent(file.content);
    if (isTs) {
      drizzleFiles.push(file);
    } else {
      sqlFileCount++;
      if (sampleSql.length < 16000) sampleSql += '\n' + file.content.slice(0, 4000);
      const cleaned = stripCommentsPreserveLines(file.content);
      const stmts = splitStatements(cleaned, file.path);
      allStatements.push(...stmts);
    }
  }

  const sqlParsed =
    allStatements.length > 0
      ? parseStatementsCore(allStatements, sampleSql, false)
      : { tables: [], edges: [], diagnostics: [], dialectLabel: 'ANSI SQL' };

  const drizzleParsed =
    drizzleFiles.length > 0
      ? parseDrizzleFiles(drizzleFiles)
      : { tables: [], edges: [], diagnostics: [] };

  // Merge tables cleanly (real tables override inferred stubs)
  const mergedTableMap = new Map<string, TableNode>();
  for (const t of [...sqlParsed.tables, ...drizzleParsed.tables]) {
    const existing = mergedTableMap.get(t.id);
    if (!existing || (existing.kind === 'inferred' && t.kind !== 'inferred')) {
      mergedTableMap.set(t.id, t);
    }
  }

  const mergedTables = Array.from(mergedTableMap.values());
  const mergedEdges = [...sqlParsed.edges, ...drizzleParsed.edges];
  const mergedDiagnostics = [...sqlParsed.diagnostics, ...drizzleParsed.diagnostics];

  if (mergedTables.length === 0 && normalizedFiles.length > 0) {
    mergedDiagnostics.push({
      severity: 'info',
      message: 'No SQL tables or Drizzle pgTable/mysqlTable definitions detected.',
      line: 1,
    });
  }

  const dialectLabel =
    drizzleFiles.length > 0 && sqlFileCount > 0
      ? 'SQL + Drizzle TS'
      : drizzleFiles.length > 0
      ? 'Drizzle TS'
      : sqlParsed.dialectLabel;

  // Build file index metadata mapping each file -> table IDs defined inside it
  const tablesByFile = new Map<string, string[]>();
  const schemaSet = new Set<string>();

  for (const t of mergedTables) {
    schemaSet.add(t.schema || 'public');
    if (t.sourceFile) {
      const list = tablesByFile.get(t.sourceFile) || [];
      list.push(t.id);
      tablesByFile.set(t.sourceFile, list);
    }
  }

  const indexedFiles: IndexedSqlFile[] = normalizedFiles.map((f) => {
    const parts = f.path.split('/');
    const name = parts[parts.length - 1] || f.path;
    const folder = parts.length > 1 ? parts.slice(0, -1).join('/') : '/';
    return {
      path: f.path,
      name,
      folder,
      content: f.content,
      sizeBytes: f.content.length,
      tableIds: tablesByFile.get(f.path) || [],
    };
  });

  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();

  return {
    tables: mergedTables,
    edges: mergedEdges,
    diagnostics: mergedDiagnostics,
    dialectLabel,
    files: indexedFiles,
    stats: {
      totalFiles: indexedFiles.length,
      totalBytes,
      durationMs: Math.max(1, Math.round((t1 - t0) * 10) / 10),
      schemas: Array.from(schemaSet).sort(),
    },
  };
}

