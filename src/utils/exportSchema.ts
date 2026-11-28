import { PositionMap, RelationEdge, TableNode } from '../types/schema';
import { TABLE_HEADER_HEIGHT, TABLE_ROW_HEIGHT } from '../wasm/graphEngine';

function escXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function generateMermaidErd(tables: TableNode[], edges: RelationEdge[]): string {
  const lines: string[] = ['erDiagram'];
  const cleanId = (s: string) => s.replace(/[^A-Za-z0-9_]/g, '_');

  for (const t of tables) {
    lines.push(`  ${cleanId(t.id)} {`);
    for (const col of t.columns) {
      const safeType = col.type.replace(/\s+/g, '_').replace(/[^A-Za-z0-9_()]/g, '') || 'any';
      const safeName = cleanId(col.name);
      const flags = [
        col.isPrimaryKey ? 'PK' : '',
        col.isForeignKey ? 'FK' : '',
        col.isUnique && !col.isPrimaryKey ? 'UK' : '',
      ]
        .filter(Boolean)
        .join(',');
      lines.push(`    ${safeType} ${safeName}${flags ? ` ${flags}` : ''}`);
    }
    lines.push('  }');
  }

  for (const e of edges) {
    const relSymbol = e.cardinality === '1:1' ? '||--||' : '}o--||';
    const label = e.joinType || `${e.sourceColumn} -> ${e.targetColumn}`;
    lines.push(`  ${cleanId(e.sourceTable)} ${relSymbol} ${cleanId(e.targetTable)} : "${label}"`);
  }

  return lines.join('\n');
}

export function generateNormalizedDdl(tables: TableNode[], edges: RelationEdge[]): string {
  const blocks: string[] = [];

  for (const t of tables) {
    const fq = t.schema && t.schema !== 'public' ? `${t.schema}.${t.name}` : t.name;
    const colLines: string[] = [];
    const pks = t.columns.filter((c) => c.isPrimaryKey).map((c) => c.name);

    for (const c of t.columns) {
      const parts = [`  ${c.name}`, c.type === 'inferred' ? 'TEXT' : c.type];
      if (!c.isNullable && !c.isPrimaryKey) parts.push('NOT NULL');
      if (c.isUnique && !c.isPrimaryKey) parts.push('UNIQUE');
      if (c.defaultValue) parts.push(`DEFAULT ${c.defaultValue}`);
      colLines.push(parts.join(' '));
    }

    if (pks.length > 0) {
      colLines.push(`  PRIMARY KEY (${pks.join(', ')})`);
    }

    const outEdges = edges.filter((e) => e.sourceTable === t.id && e.kind === 'foreign_key');
    for (const e of outEdges) {
      const targetTable = tables.find((x) => x.id === e.targetTable);
      const targetFq = targetTable && targetTable.schema !== 'public'
        ? `${targetTable.schema}.${targetTable.name}`
        : targetTable?.name || e.targetTable;
      let fk = `  FOREIGN KEY (${e.sourceColumn}) REFERENCES ${targetFq} (${e.targetColumn})`;
      if (e.onDelete) fk += ` ON DELETE ${e.onDelete}`;
      if (e.onUpdate) fk += ` ON UPDATE ${e.onUpdate}`;
      colLines.push(fk);
    }

    blocks.push(`CREATE TABLE ${fq} (\n${colLines.join(',\n')}\n);`);
  }

  return blocks.join('\n\n');
}

export function generateSchemaSvg(
  tables: TableNode[],
  edges: RelationEdge[],
  positions: PositionMap,
  darkMode: boolean
): string {
  if (tables.length === 0) return '<svg xmlns="http://www.w3.org/2000/svg"></svg>';

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const t of tables) {
    const pos = positions[t.id];
    if (!pos) continue;
    minX = Math.min(minX, pos.x);
    minY = Math.min(minY, pos.y);
    maxX = Math.max(maxX, pos.x + pos.width);
    maxY = Math.max(maxY, pos.y + pos.height);
  }

  const pad = 64;
  const vbX = Math.floor(minX - pad);
  const vbY = Math.floor(minY - pad);
  const vbW = Math.ceil(maxX - minX + pad * 2);
  const vbH = Math.ceil(maxY - minY + pad * 2);

  const bg = darkMode ? '#0B0F17' : '#F8FAFC';
  const cardBg = darkMode ? '#111827' : '#FFFFFF';
  const headerBg = darkMode ? '#1E293B' : '#F1F5F9';
  const borderCol = darkMode ? '#1F2937' : '#E2E8F0';
  const textPrimary = darkMode ? '#F1F5F9' : '#0F172A';
  const textMuted = darkMode ? '#94A3B8' : '#64748B';
  const edgeCol = darkMode ? '#475569' : '#94A3B8';

  const edgeSvgs: string[] = [];
  for (const e of edges) {
    const sp = positions[e.sourceTable];
    const tp = positions[e.targetTable];
    const st = tables.find((t) => t.id === e.sourceTable);
    const tt = tables.find((t) => t.id === e.targetTable);
    if (!sp || !tp || !st || !tt) continue;

    const sIdx = Math.max(0, st.columns.findIndex((c) => c.name.toLowerCase() === e.sourceColumn.toLowerCase()));
    const tIdx = Math.max(0, tt.columns.findIndex((c) => c.name.toLowerCase() === e.targetColumn.toLowerCase()));
    const sy = sp.y + TABLE_HEADER_HEIGHT + sIdx * TABLE_ROW_HEIGHT + TABLE_ROW_HEIGHT * 0.5;
    const ty = tp.y + TABLE_HEADER_HEIGHT + tIdx * TABLE_ROW_HEIGHT + TABLE_ROW_HEIGHT * 0.5;

    let d = '';
    if (e.sourceTable === e.targetTable) {
      const sx = sp.x + sp.width;
      d = `M ${sx} ${sy} C ${sx + 56} ${sy - 20}, ${sx + 56} ${ty + 20}, ${sx} ${ty}`;
    } else {
      const sCenter = sp.x + sp.width * 0.5;
      const tCenter = tp.x + tp.width * 0.5;
      const exitRight = sCenter <= tCenter;
      const sx = exitRight ? sp.x + sp.width : sp.x;
      const tx = exitRight ? tp.x : tp.x + tp.width;
      const dx = Math.max(52, Math.abs(tx - sx) * 0.45);
      const c1x = exitRight ? sx + dx : sx - dx;
      const c2x = exitRight ? tx - dx : tx + dx;
      d = `M ${sx} ${sy} C ${c1x} ${sy}, ${c2x} ${ty}, ${tx} ${ty}`;
    }
    const dash = e.kind === 'inferred_fk' ? ' stroke-dasharray="5 4"' : '';
    edgeSvgs.push(`<path d="${d}" fill="none" stroke="${edgeCol}" stroke-width="1.6"${dash} />`);
  }

  const tableSvgs: string[] = [];
  for (const t of tables) {
    const pos = positions[t.id];
    if (!pos) continue;
    const rows = t.columns
      .map((c, idx) => {
        const y = pos.y + TABLE_HEADER_HEIGHT + idx * TABLE_ROW_HEIGHT + 18;
        const badge = c.isPrimaryKey ? 'PK' : c.isForeignKey ? 'FK' : c.isUnique ? 'UQ' : '';
        const badgeColor = c.isPrimaryKey ? '#D97706' : c.isForeignKey ? '#2563EB' : '#7C3AED';
        return `
          <text x="${pos.x + 12}" y="${y}" font-family="JetBrains Mono, monospace" font-size="10" font-weight="600" fill="${badgeColor}">${badge}</text>
          <text x="${pos.x + 36}" y="${y}" font-family="JetBrains Mono, monospace" font-size="11.5" fill="${textPrimary}">${escXml(c.name)}</text>
          <text x="${pos.x + pos.width - 12}" y="${y}" text-anchor="end" font-family="JetBrains Mono, monospace" font-size="10.5" fill="${textMuted}">${escXml(c.type)}</text>
        `;
      })
      .join('');

    const titleLabel = t.schema && t.schema !== 'public' ? `${t.schema}.${t.name}` : t.name;
    tableSvgs.push(`
      <g>
        <rect x="${pos.x}" y="${pos.y}" width="${pos.width}" height="${pos.height}" rx="8" fill="${cardBg}" stroke="${borderCol}" stroke-width="1.2" />
        <path d="M ${pos.x} ${pos.y + 8} a 8 8 0 0 1 8 -8 h ${pos.width - 16} a 8 8 0 0 1 8 8 v ${TABLE_HEADER_HEIGHT - 8} h -${pos.width} z" fill="${headerBg}" />
        <line x1="${pos.x}" y1="${pos.y + TABLE_HEADER_HEIGHT}" x2="${pos.x + pos.width}" y2="${pos.y + TABLE_HEADER_HEIGHT}" stroke="${borderCol}" stroke-width="1" />
        <text x="${pos.x + 12}" y="${pos.y + 27}" font-family="Plus Jakarta Sans, sans-serif" font-size="13" font-weight="700" fill="${textPrimary}">${escXml(titleLabel)}</text>
        ${rows}
      </g>
    `);
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vbX} ${vbY} ${vbW} ${vbH}" width="${vbW}" height="${vbH}">
  <rect x="${vbX}" y="${vbY}" width="${vbW}" height="${vbH}" fill="${bg}" />
  ${edgeSvgs.join('\n')}
  ${tableSvgs.join('\n')}
</svg>`;
}

export function downloadTextFile(filename: string, content: string, mime = 'text/plain'): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadSvgAsPng(filename: string, svgString: string): void {
  const parser = new DOMParser();
  const doc = parser.parseFromString(svgString, 'image/svg+xml');
  const svgEl = doc.documentElement;
  const width = Number(svgEl.getAttribute('width')) || 1200;
  const height = Number(svgEl.getAttribute('height')) || 800;

  const scale = Math.min(2, 4096 / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const blob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const img = new Image();
  img.onload = () => {
    ctx.scale(scale, scale);
    ctx.drawImage(img, 0, 0);
    URL.revokeObjectURL(url);
    canvas.toBlob((pngBlob) => {
      if (!pngBlob) return;
      const pngUrl = URL.createObjectURL(pngBlob);
      const a = document.createElement('a');
      a.href = pngUrl;
      a.download = filename;
      a.click();
      setTimeout(() => URL.revokeObjectURL(pngUrl), 1000);
    }, 'image/png');
  };
  img.src = url;
}
