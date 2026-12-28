/**
 * flowStudioExportService.ts
 * Native Vector PDF (A3 / A2 / A1 / A0 Landscape) & High-DPI Canvas PNG export engine
 * for all 3 Studio Flux views:
 *   1. Carte Métro du Flux & Chemin Critique (full wrapped task titles, Discipline + Timing, NO teams)
 *   2. Gantt Mobilité des Équipes (day-by-day timeline + daily simultaneous peak + team lanes)
 *   3. Flux par Équipement & Co-Activité (equipment swimlanes + full titles + Discipline + Timing, NO teams)
 */

import jsPDF from 'jspdf';

export type StudioExportFormat = 'png' | 'A3' | 'A2' | 'A1' | 'A0';
export type StudioExportTheme = 'dark' | 'light';

export interface ExportNetworkNode {
    id: number;
    title: string;
    discipline: string;
    equipment: string;
    startMs: number;
    endMs: number;
    durationH: number;
    manpower: number;
    floatH: number;
    isCritical: boolean;
    color: string;
    x: number;
    y: number;
}

export interface ExportNetworkEdge {
    predId: number;
    succId: number;
    relation: 'FS' | 'SS' | 'FF';
    color: string;
    isCritical: boolean;
}

export interface ExportHorizonDay {
    startMs: number;
    endMs: number;
    label: string;
    peak: number;
}

export interface ExportMobilityShift {
    taskTitle: string;
    startMs: number;
    endMs: number;
    durationH: number;
    manpower: number;
}

export interface ExportMobilityRow {
    teamDisplay: string;
    discipline: string;
    color: string;
    manpower: number;
    activeHours: number;
    shifts: ExportMobilityShift[];
}

export interface ExportEquipmentTask {
    id: number;
    title: string;
    discipline: string;
    color: string;
    startMs: number;
    endMs: number;
    durationH: number;
    manpower: number;
    isHighRisk: boolean;
}

export interface ExportEquipmentLane {
    equipment: string;
    tasks: ExportEquipmentTask[];
    hasCoActivity: boolean;
    coActivityCount: number;
}

export interface ExportCardOptions {
    showFloat: boolean;
    showDiscipline: boolean;
    showTiming: boolean;
    showDuration: boolean;
}

export interface ExportLevelingDay {
    label: string;
    beforePeak: number;
    afterPeak: number;
    byDiscipline: { discipline: string; color: string; peak: number }[];
}

export interface ExportLevelingShiftItem {
    title: string;
    discipline: string;
    oldWindow: string;
    newWindow: string;
    shiftHours: number;
}

const PAPER_MM: Record<'A3' | 'A2' | 'A1' | 'A0', [number, number]> = {
    A3: [420, 297],
    A2: [594, 420],
    A1: [841, 594],
    A0: [1189, 841],
};

function sanitizePdfText(str: string): string {
    return String(str || '')
        .replace(/→/g, '->')
        .replace(/←/g, '<-')
        .replace(/·/g, '|')
        .replace(/—/g, '-')
        .replace(/–/g, '-')
        .replace(/’/g, "'")
        .replace(/«|»/g, '"')
        .replace(/[^\x20-\x7E\xA0-\xFF]/g, '');
}

function fmtShortDT(ms: number, ascii = false): string {
    const d = new Date(ms);
    if (isNaN(d.getTime())) return '--/-- --:--';
    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const mi = String(d.getMinutes()).padStart(2, '0');
    return `${dd}/${mm} ${hh}:${mi}`;
}

function hexToRgb(hex: string): [number, number, number] {
    const clean = (hex || '#3b82f6').replace('#', '').trim();
    if (clean.length === 3) {
        return [
            parseInt(clean[0] + clean[0], 16),
            parseInt(clean[1] + clean[1], 16),
            parseInt(clean[2] + clean[2], 16),
        ];
    }
    if (clean.length === 6) {
        return [
            parseInt(clean.slice(0, 2), 16),
            parseInt(clean.slice(2, 4), 16),
            parseInt(clean.slice(4, 6), 16),
        ];
    }
    return [59, 130, 246];
}

function blendHex(hex: string, bgHex: string, alpha: number): string {
    const [r1, g1, b1] = hexToRgb(hex);
    const [r2, g2, b2] = hexToRgb(bgHex);
    const r = Math.round(r1 * alpha + r2 * (1 - alpha));
    const g = Math.round(g1 * alpha + g2 * (1 - alpha));
    const b = Math.round(b1 * alpha + b2 * (1 - alpha));
    return `#${[r, g, b].map(v => v.toString(16).padStart(2, '0')).join('')}`;
}

interface Palette {
    bg: string;
    headerBg: string;
    surface: string;
    surfaceAlt: string;
    border: string;
    textPrimary: string;
    textSecondary: string;
    textMuted: string;
    gridLine: string;
    badgeBg: string;
    critBg: string;
    critText: string;
}

function getPalette(theme: StudioExportTheme): Palette {
    if (theme === 'light') {
        return {
            bg: '#ffffff',
            headerBg: '#f1f5f9',
            surface: '#ffffff',
            surfaceAlt: '#f8fafc',
            border: '#cbd5e1',
            textPrimary: '#0f172a',
            textSecondary: '#334155',
            textMuted: '#64748b',
            gridLine: '#e2e8f0',
            badgeBg: '#e2e8f0',
            critBg: '#dc2626',
            critText: '#ffffff',
        };
    }
    return {
        bg: '#050a16',
        headerBg: '#081024',
        surface: '#0b1429',
        surfaceAlt: '#091122',
        border: '#1e293b',
        textPrimary: '#f8fafc',
        textSecondary: '#cbd5e1',
        textMuted: '#94a3b8',
        gridLine: '#152038',
        badgeBg: '#162138',
        critBg: '#ef4444',
        critText: '#ffffff',
    };
}

/** Word-wraps text into lines that strictly fit within `maxWidthPx` (NEVER truncates with '...') */
function wrapTextLines(
    text: string,
    maxWidthPx: number,
    fontSizePx: number,
    bold = false
): string[] {
    const clean = String(text || '').trim().replace(/\s+/g, ' ');
    if (!clean) return [''];
    const avgCharW = fontSizePx * (bold ? 0.57 : 0.52);
    const maxChars = Math.max(8, Math.floor(maxWidthPx / avgCharW));
    const words = clean.split(' ');
    const lines: string[] = [];
    let current = '';

    for (const word of words) {
        if (!current) {
            if (word.length > maxChars) {
                let rem = word;
                while (rem.length > maxChars) {
                    lines.push(rem.slice(0, maxChars));
                    rem = rem.slice(maxChars);
                }
                current = rem;
            } else {
                current = word;
            }
        } else if (current.length + 1 + word.length <= maxChars) {
            current += ' ' + word;
        } else {
            lines.push(current);
            current = word;
        }
    }
    if (current) lines.push(current);
    return lines;
}

/** Unified vector/raster drawing surface so PNG HD and Vector PDF (A3-A0) render identically */
interface UnifiedSurface {
    isPdf: boolean;
    fillRect(x: number, y: number, w: number, h: number, color: string): void;
    roundRect(
        x: number,
        y: number,
        w: number,
        h: number,
        r: number,
        fillColor?: string,
        strokeColor?: string,
        strokeWidth?: number
    ): void;
    line(x1: number, y1: number, x2: number, y2: number, color: string, width?: number, dashed?: boolean): void;
    polyline(pts: [number, number][], color: string, width?: number): void;
    polygon(pts: [number, number][], fillColor: string): void;
    circle(cx: number, cy: number, r: number, fillColor: string): void;
    text(
        str: string,
        x: number,
        y: number,
        opts: {
            size: number;
            color: string;
            bold?: boolean;
            align?: 'left' | 'center' | 'right';
            mono?: boolean;
        }
    ): void;
}

function createCanvasSurface(ctx: CanvasRenderingContext2D): UnifiedSurface {
    return {
        isPdf: false,
        fillRect(x, y, w, h, color) {
            ctx.fillStyle = color;
            ctx.fillRect(x, y, w, h);
        },
        roundRect(x, y, w, h, r, fillColor, strokeColor, strokeWidth = 1) {
            const rad = Math.min(r, w / 2, h / 2);
            ctx.beginPath();
            ctx.moveTo(x + rad, y);
            ctx.arcTo(x + w, y, x + w, y + h, rad);
            ctx.arcTo(x + w, y + h, x, y + h, rad);
            ctx.arcTo(x, y + h, x, y, rad);
            ctx.arcTo(x, y, x + w, y, rad);
            ctx.closePath();
            if (fillColor) {
                ctx.fillStyle = fillColor;
                ctx.fill();
            }
            if (strokeColor) {
                ctx.strokeStyle = strokeColor;
                ctx.lineWidth = strokeWidth;
                ctx.stroke();
            }
        },
        line(x1, y1, x2, y2, color, width = 1, dashed = false) {
            ctx.save();
            ctx.beginPath();
            if (dashed) ctx.setLineDash([5, 4]);
            ctx.moveTo(x1, y1);
            ctx.lineTo(x2, y2);
            ctx.strokeStyle = color;
            ctx.lineWidth = width;
            ctx.stroke();
            ctx.restore();
        },
        polyline(pts, color, width = 2) {
            if (pts.length < 2) return;
            ctx.save();
            ctx.beginPath();
            ctx.moveTo(pts[0][0], pts[0][1]);
            for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
            ctx.strokeStyle = color;
            ctx.lineWidth = width;
            ctx.lineJoin = 'round';
            ctx.lineCap = 'round';
            ctx.stroke();
            ctx.restore();
        },
        polygon(pts, fillColor) {
            if (pts.length < 3) return;
            ctx.beginPath();
            ctx.moveTo(pts[0][0], pts[0][1]);
            for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
            ctx.closePath();
            ctx.fillStyle = fillColor;
            ctx.fill();
        },
        circle(cx, cy, r, fillColor) {
            ctx.beginPath();
            ctx.arc(cx, cy, r, 0, Math.PI * 2);
            ctx.fillStyle = fillColor;
            ctx.fill();
        },
        text(str, x, y, opts) {
            ctx.save();
            const family = opts.mono ? 'Consolas, Menlo, monospace' : 'Inter, Segoe UI, Arial, sans-serif';
            ctx.font = `${opts.bold ? '700' : '500'} ${opts.size}px ${family}`;
            ctx.fillStyle = opts.color;
            ctx.textAlign = opts.align || 'left';
            ctx.textBaseline = 'top';
            ctx.fillText(str, x, y);
            ctx.restore();
        },
    };
}

function createPdfSurface(
    doc: jsPDF,
    scale: number,
    offsetX: number,
    offsetY: number
): UnifiedSurface {
    const sx = (v: number) => offsetX + v * scale;
    const sy = (v: number) => offsetY + v * scale;
    const sw = (v: number) => v * scale;
    // Convert px font size to pt for jsPDF (1 mm = 2.83465 pt)
    const toPt = (px: number) => Math.max(4, px * scale * 2.83465 * 0.94);

    return {
        isPdf: true,
        fillRect(x, y, w, h, color) {
            const [r, g, b] = hexToRgb(color);
            doc.setFillColor(r, g, b);
            doc.rect(sx(x), sy(y), sw(w), sw(h), 'F');
        },
        roundRect(x, y, w, h, rad, fillColor, strokeColor, strokeWidth = 1) {
            const rr = Math.min(sw(rad), sw(w) / 2, sw(h) / 2);
            let style = '';
            if (fillColor) {
                const [r, g, b] = hexToRgb(fillColor);
                doc.setFillColor(r, g, b);
                style += 'F';
            }
            if (strokeColor) {
                const [r, g, b] = hexToRgb(strokeColor);
                doc.setDrawColor(r, g, b);
                doc.setLineWidth(Math.max(0.15, sw(strokeWidth)));
                style += 'D';
            }
            if (style) {
                doc.roundedRect(sx(x), sy(y), sw(w), sw(h), rr, rr, style as any);
            }
        },
        line(x1, y1, x2, y2, color, width = 1) {
            const [r, g, b] = hexToRgb(color);
            doc.setDrawColor(r, g, b);
            doc.setLineWidth(Math.max(0.15, sw(width)));
            doc.line(sx(x1), sy(y1), sx(x2), sy(y2));
        },
        polyline(pts, color, width = 2) {
            if (pts.length < 2) return;
            const [r, g, b] = hexToRgb(color);
            doc.setDrawColor(r, g, b);
            doc.setLineWidth(Math.max(0.2, sw(width)));
            for (let i = 1; i < pts.length; i++) {
                doc.line(sx(pts[i - 1][0]), sy(pts[i - 1][1]), sx(pts[i][0]), sy(pts[i][1]));
            }
        },
        polygon(pts, fillColor) {
            if (pts.length < 3) return;
            const [r, g, b] = hexToRgb(fillColor);
            doc.setFillColor(r, g, b);
            const [x0, y0] = pts[0];
            const lines: [number, number][] = [];
            for (let i = 1; i < pts.length; i++) {
                lines.push([sw(pts[i][0] - pts[i - 1][0]), sw(pts[i][1] - pts[i - 1][1])]);
            }
            doc.lines(lines, sx(x0), sy(y0), [1, 1], 'F', true);
        },
        circle(cx, cy, r, fillColor) {
            const [cr, cg, cb] = hexToRgb(fillColor);
            doc.setFillColor(cr, cg, cb);
            doc.circle(sx(cx), sy(cy), sw(r), 'F');
        },
        text(str, x, y, opts) {
            const safe = sanitizePdfText(str);
            const [r, g, b] = hexToRgb(opts.color);
            doc.setTextColor(r, g, b);
            doc.setFont(opts.mono ? 'courier' : 'helvetica', opts.bold ? 'bold' : 'normal');
            doc.setFontSize(toPt(opts.size));
            // Top-aligned approximation: add ~0.78 * size to y
            const baselineY = sy(y + opts.size * 0.78);
            doc.text(safe, sx(x), baselineY, { align: opts.align || 'left' });
        },
    };
}

function finalizeExport(
    worldW: number,
    worldH: number,
    format: StudioExportFormat,
    theme: StudioExportTheme,
    filenameBase: string,
    drawFn: (s: UnifiedSurface) => void
): void {
    const pal = getPalette(theme);
    const dateStamp = new Date().toISOString().slice(0, 10);

    if (format === 'png') {
        const dpr = Math.min(2.5, Math.max(1.5, 4200 / Math.max(worldW, worldH)));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(worldW * dpr);
        canvas.height = Math.round(worldH * dpr);
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.scale(dpr, dpr);
        ctx.fillStyle = pal.bg;
        ctx.fillRect(0, 0, worldW, worldH);
        drawFn(createCanvasSurface(ctx));
        const link = document.createElement('a');
        link.download = `${filenameBase}_${dateStamp}.png`;
        link.href = canvas.toDataURL('image/png');
        link.click();
        return;
    }

    const [pageW, pageH] = PAPER_MM[format];
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: [pageW, pageH] });
    const [br, bg, bb] = hexToRgb(pal.bg);
    doc.setFillColor(br, bg, bb);
    doc.rect(0, 0, pageW, pageH, 'F');

    const margin = Math.max(8, Math.min(16, pageW * 0.015));
    const usableW = pageW - margin * 2;
    const usableH = pageH - margin * 2;
    const scale = Math.min(usableW / worldW, usableH / worldH);
    const offsetX = margin + (usableW - worldW * scale) / 2;
    const offsetY = margin + (usableH - worldH * scale) / 2;

    drawFn(createPdfSurface(doc, scale, offsetX, offsetY));
    doc.save(`${filenameBase}_${format}_${dateStamp}.pdf`);
}

function drawExecutiveHeaderAndFooter(
    s: UnifiedSurface,
    worldW: number,
    worldH: number,
    headerH: number,
    footerH: number,
    pal: Palette,
    title: string,
    subtitle: string,
    rightMeta: string,
    legendItems: { label: string; color: string }[]
) {
    // Header bar
    s.fillRect(0, 0, worldW, headerH, pal.headerBg);
    s.line(0, headerH, worldW, headerH, pal.border, 1.5);
    s.text('PLANNEX — STUDIO FLUX LOGIQUE & CHEMIN CRITIQUE', 28, 14, {
        size: 10,
        color: '#06b6d4',
        bold: true,
    });
    s.text(title, 28, 30, { size: 22, color: pal.textPrimary, bold: true });
    s.text(subtitle, 28, 56, { size: 11, color: pal.textMuted });
    s.text(rightMeta, worldW - 28, 36, {
        size: 11,
        color: pal.textSecondary,
        bold: true,
        align: 'right',
    });

    // Footer bar with discipline legend
    const fy = worldH - footerH;
    s.fillRect(0, fy, worldW, footerH, pal.headerBg);
    s.line(0, fy, worldW, fy, pal.border, 1.2);
    let lx = 28;
    const ly = fy + footerH / 2;
    for (const item of legendItems) {
        s.circle(lx + 5, ly, 5, item.color);
        s.text(item.label, lx + 15, ly - 6, { size: 11, color: pal.textSecondary, bold: true });
        lx += 28 + item.label.length * 7.2;
        if (lx > worldW - 220) break;
    }
    s.text(`Exporté le ${new Date().toLocaleDateString('fr-FR')}`, worldW - 28, ly - 6, {
        size: 10,
        color: pal.textMuted,
        align: 'right',
    });
}

// ═══════════════════════════════════════════════════════════════════════════════
// 1. EXPORT CARTE MÉTRO DU FLUX & CHEMIN CRITIQUE (FULL TITLES, NO TEAMS!)
// ═══════════════════════════════════════════════════════════════════════════════
export function exportFlowNetworkStudio(params: {
    nodes: ExportNetworkNode[];
    edges: ExportNetworkEdge[];
    format: StudioExportFormat;
    theme: StudioExportTheme;
    shutdownWindowLabel?: string;
    cardOptions?: ExportCardOptions;
}): void {
    const { nodes, edges, format, theme, shutdownWindowLabel } = params;
    const opts: ExportCardOptions = params.cardOptions || {
        showFloat: true,
        showDiscipline: true,
        showTiming: true,
        showDuration: true,
    };
    if (nodes.length === 0) return;

    const pal = getPalette(theme);
    const CARD_W = 288;
    const PAD_X = 36;
    const HEADER_H = 82;
    const FOOTER_H = 44;
    const PAD_Y = 30;
    const TITLE_FONT = 12;
    const LINE_H = 16;

    // 1. Compute dynamic card height for EVERY card so full task title NEVER truncates!
    const computed = nodes.map(n => {
        const rightReserve = opts.showFloat || n.isCritical ? 98 : 34;
        const titleLines = wrapTextLines(n.title, CARD_W - rightReserve, TITLE_FONT, true);
        const discH = opts.showDiscipline ? 18 : 0;
        const footH = opts.showTiming || opts.showDuration ? 24 : 6;
        const cardH = Math.max(76, 16 + titleLines.length * LINE_H + 8 + discH + footH);
        return { ...n, titleLines, h: cardH };
    });

    // Normalize coordinates relative to tight bounding box
    const minX = Math.min(...computed.map(c => c.x));
    const minY = Math.min(...computed.map(c => c.y));

    // Scale horizontal spacing slightly if original cards were narrower (252 -> 284)
    const xScale = 284 / 252;
    const placed = computed.map(c => ({
        ...c,
        ex: Math.round(PAD_X + (c.x - minX) * xScale),
        ey: Math.round(HEADER_H + PAD_Y + (c.y - minY)),
    }));

    // Resolve any vertical overlap caused by taller multi-line cards (keep column structure intact!)
    placed.sort((a, b) => a.ex - b.ex || a.ey - b.ey);
    for (let iter = 0; iter < 12; iter++) {
        let moved = false;
        for (let i = 0; i < placed.length; i++) {
            for (let j = i + 1; j < placed.length; j++) {
                const a = placed[i];
                const b = placed[j];
                const overlapX = a.ex < b.ex + CARD_W + 18 && a.ex + CARD_W + 18 > b.ex;
                const overlapY = a.ey < b.ey + b.h + 14 && a.ey + a.h + 14 > b.ey;
                if (overlapX && overlapY) {
                    b.ey = a.ey + a.h + 18;
                    moved = true;
                }
            }
        }
        if (!moved) break;
    }

    const byId = new Map(placed.map(p => [p.id, p]));
    const maxRight = Math.max(...placed.map(p => p.ex + CARD_W));
    const maxBottom = Math.max(...placed.map(p => p.ey + p.h));
    const worldW = Math.max(1080, maxRight + PAD_X);
    const worldH = Math.max(640, maxBottom + PAD_Y + FOOTER_H);

    const critCount = placed.filter(p => p.isCritical).length;
    const discLegend = Array.from(new Map(placed.map(p => [p.discipline, p.color])).entries()).map(
        ([label, color]) => ({ label, color })
    );

    finalizeExport(worldW, worldH, format, theme, 'Plannex_Carte_Metro_Flux', s => {
        drawExecutiveHeaderAndFooter(
            s,
            worldW,
            worldH,
            HEADER_H,
            FOOTER_H,
            pal,
            'Carte Métro du Flux & Chemin Critique',
            shutdownWindowLabel
                ? `Fenêtre d'arrêt : ${shutdownWindowLabel} · Titres complets, Discipline & Timing`
                : 'Organigramme logique des dépendances · Titres complets, Discipline & Timing',
            `${placed.length} tâches · ${critCount} critique(s) · ${format === 'png' ? 'PNG HD' : `PDF ${format}`}`,
            discLegend
        );

        // 2. Draw ALL arrows UNDERNEATH cards so arrows never cut across card text
        for (const edge of edges) {
            const p = byId.get(edge.predId);
            const t = byId.get(edge.succId);
            if (!p || !t) continue;
            const x1 = edge.relation === 'SS' ? p.ex : p.ex + CARD_W;
            const y1 = p.ey + p.h / 2;
            const x2 = edge.relation === 'FF' ? t.ex + CARD_W : t.ex;
            const y2 = t.ey + t.h / 2;

            let pts: [number, number][];
            if (x2 >= x1 + 24) {
                const midX = x1 + Math.min(34, (x2 - x1) / 2);
                pts = [
                    [x1, y1],
                    [midX, y1],
                    [midX, y2],
                    [x2 - 8, y2],
                ];
            } else {
                const detourY = Math.max(p.ey + p.h, t.ey + t.h) + 12;
                pts = [
                    [x1, y1],
                    [x1 + 18, y1],
                    [x1 + 18, detourY],
                    [x2 - 18, detourY],
                    [x2 - 18, y2],
                    [x2 - 8, y2],
                ];
            }
            s.polyline(pts, edge.color, edge.isCritical ? 2.6 : 1.9);
            // Crisp arrowhead pointing into target port
            const tipX = edge.relation === 'FF' ? x2 : x2;
            const dir = edge.relation === 'FF' ? -1 : 1;
            s.polygon(
                [
                    [tipX, y2],
                    [tipX - dir * 9, y2 - 4.5],
                    [tipX - dir * 9, y2 + 4.5],
                ],
                edge.color
            );
            if (edge.relation !== 'FS') {
                const mx = (x1 + x2) / 2;
                const my = (y1 + y2) / 2;
                s.roundRect(mx - 14, my - 9, 28, 18, 5, pal.bg, edge.color, 1.2);
                s.text(edge.relation, mx, my - 5, {
                    size: 9,
                    color: pal.textPrimary,
                    bold: true,
                    align: 'center',
                });
            }
        }

        // 3. Draw Cards ON TOP (Full multi-line title + User-selected fields — NO teams!)
        for (const card of placed) {
            const fillBg = theme === 'dark' ? blendHex(card.color, pal.bg, 0.14) : blendHex(card.color, '#ffffff', 0.06);
            s.roundRect(card.ex, card.ey, CARD_W, card.h, 12, fillBg, card.color, 1.5);
            // Left color accent bar
            s.roundRect(card.ex, card.ey, 6, card.h, 4, card.color);

            // Top-right badge: CRIT or Marge +Xh (user-controlled!)
            if (card.isCritical || opts.showFloat) {
                const badgeLabel = card.isCritical ? 'CRIT' : `Marge +${card.floatH.toFixed(0)}h`;
                const badgeW = Math.max(38, badgeLabel.length * 6.2 + 12);
                s.roundRect(
                    card.ex + CARD_W - badgeW - 10,
                    card.ey + 10,
                    badgeW,
                    18,
                    5,
                    card.isCritical ? pal.critBg : pal.badgeBg
                );
                s.text(badgeLabel, card.ex + CARD_W - badgeW / 2 - 10, card.ey + 14, {
                    size: 8.5,
                    color: card.isCritical ? pal.critText : pal.textSecondary,
                    bold: true,
                    align: 'center',
                    mono: true,
                });
            }

            // Dot + FULL wrapped Task Title
            s.circle(card.ex + 18, card.ey + 19, 4, card.color);
            card.titleLines.forEach((line, idx) => {
                s.text(line, card.ex + 28, card.ey + 12 + idx * LINE_H, {
                    size: TITLE_FONT,
                    color: pal.textPrimary,
                    bold: true,
                });
            });

            // Discipline pill (optional)
            if (opts.showDiscipline) {
                const discY = card.ey + 16 + card.titleLines.length * LINE_H + 3;
                s.text(card.discipline.toUpperCase(), card.ex + 16, discY, {
                    size: 9.5,
                    color: card.color,
                    bold: true,
                });
            }

            // Divider + Timing & Duration row (optional)
            if (opts.showTiming || opts.showDuration) {
                const footY = card.ey + card.h - 24;
                s.line(card.ex + 12, footY - 4, card.ex + CARD_W - 12, footY - 4, pal.border, 0.8);
                if (opts.showTiming) {
                    const timingStr = `${fmtShortDT(card.startMs)} → ${fmtShortDT(card.endMs)}`;
                    s.text(timingStr, card.ex + 14, footY + 2, {
                        size: 10,
                        color: pal.textSecondary,
                        mono: true,
                    });
                }
                if (opts.showDuration) {
                    s.text(`${card.durationH.toFixed(0)}h`, card.ex + CARD_W - 14, footY + 2, {
                        size: 10.5,
                        color: pal.textPrimary,
                        bold: true,
                        align: 'right',
                        mono: true,
                    });
                }
            }
        }
    });
}

// ═══════════════════════════════════════════════════════════════════════════════
// 2. EXPORT GANTT MOBILITÉ DES ÉQUIPES
// ═══════════════════════════════════════════════════════════════════════════════
export function exportTeamMobilityStudio(params: {
    rows: ExportMobilityRow[];
    days: ExportHorizonDay[];
    minMs: number;
    maxMs: number;
    format: StudioExportFormat;
    theme: StudioExportTheme;
}): void {
    const { rows, days, minMs, maxMs, format, theme } = params;
    if (rows.length === 0) return;

    const pal = getPalette(theme);
    const HEADER_H = 82;
    const FOOTER_H = 44;
    const LEFT_W = 240;
    const DAY_AXIS_H = 48;
    const ROW_H = 44;
    const spanMs = Math.max(3_600_000, maxMs - minMs);
    const timelineW = Math.max(980, days.length * 88);
    const worldW = LEFT_W + timelineW + 36;
    const worldH = HEADER_H + DAY_AXIS_H + rows.length * ROW_H + FOOTER_H + 24;

    const discLegend = Array.from(new Map(rows.map(r => [r.discipline, r.color])).entries()).map(
        ([label, color]) => ({ label, color })
    );
    const toX = (ms: number) => LEFT_W + ((ms - minMs) / spanMs) * timelineW;

    finalizeExport(worldW, worldH, format, theme, 'Plannex_Mobilite_Equipes', s => {
        drawExecutiveHeaderAndFooter(
            s,
            worldW,
            worldH,
            HEADER_H,
            FOOTER_H,
            pal,
            'Gantt de Mobilité des Équipes',
            `Chronologie complète jour par jour & pic simultané sur chantier`,
            `${rows.length} équipes · ${days.length} jours · ${format === 'png' ? 'PNG HD' : `PDF ${format}`}`,
            discLegend
        );

        const axisY = HEADER_H;
        s.fillRect(0, axisY, worldW, DAY_AXIS_H, pal.surfaceAlt);
        s.line(0, axisY + DAY_AXIS_H, worldW, axisY + DAY_AXIS_H, pal.border, 1.2);
        s.text('ÉQUIPE / DISCIPLINE', 18, axisY + 17, { size: 10, color: pal.textMuted, bold: true });

        // Day headers + vertical gridlines + daily simultaneous peak
        for (const day of days) {
            const x1 = toX(day.startMs);
            const x2 = toX(day.endMs);
            const cx = (x1 + x2) / 2;
            s.line(x1, axisY, x1, worldH - FOOTER_H, pal.gridLine, 0.9);
            s.text(day.label.toUpperCase(), cx, axisY + 8, {
                size: 9.5,
                color: pal.textPrimary,
                bold: true,
                align: 'center',
            });
            s.text(`Pic ${day.peak}p`, cx, axisY + 24, {
                size: 9,
                color: day.peak > 0 ? '#06b6d4' : pal.textMuted,
                bold: true,
                align: 'center',
                mono: true,
            });
        }

        // Team rows — merge consecutive shifts of the SAME mission into readable mission bars + show idle gaps!
        rows.forEach((row, idx) => {
            const ry = axisY + DAY_AXIS_H + idx * ROW_H;
            if (idx % 2 === 1) s.fillRect(0, ry, worldW, ROW_H, pal.surfaceAlt);
            s.line(0, ry + ROW_H, worldW, ry + ROW_H, pal.gridLine, 0.7);
            s.circle(18, ry + ROW_H / 2, 4.5, row.color);
            s.text(`${row.discipline} · ${row.teamDisplay}`, 30, ry + 8, { size: 11, color: pal.textPrimary, bold: true });
            s.text(`${row.manpower} pers. · ${row.activeHours.toFixed(0)}h travaillées`, 30, ry + 24, {
                size: 9,
                color: pal.textMuted,
            });

            // Group consecutive shifts of same taskTitle (within 26h of each other) into 1 continuous mission bar
            const sortedShifts = [...row.shifts].sort((a, b) => a.startMs - b.startMs);
            const missionBars: {
                taskTitle: string;
                startMs: number;
                endMs: number;
                durationH: number;
                shiftCount: number;
            }[] = [];
            for (const sh of sortedShifts) {
                const last = missionBars[missionBars.length - 1];
                if (last && last.taskTitle === sh.taskTitle && sh.startMs - last.endMs <= 26 * 3_600_000) {
                    last.endMs = Math.max(last.endMs, sh.endMs);
                    last.durationH += sh.durationH;
                    last.shiftCount += 1;
                } else {
                    missionBars.push({
                        taskTitle: sh.taskTitle,
                        startMs: sh.startMs,
                        endMs: sh.endMs,
                        durationH: sh.durationH,
                        shiftCount: 1,
                    });
                }
            }

            // Draw amber idle gap bars between missions
            for (let m = 0; m < missionBars.length - 1; m++) {
                const gS = missionBars[m].endMs;
                const gE = missionBars[m + 1].startMs;
                const gH = (gE - gS) / 3_600_000;
                if (gH >= 12) {
                    const gx1 = Math.max(LEFT_W, toX(gS));
                    const gx2 = Math.min(LEFT_W + timelineW, toX(gE));
                    const gw = gx2 - gx1;
                    if (gw >= 18) {
                        const gapFill = theme === 'dark' ? '#1f1708' : '#fef3c7';
                        s.roundRect(gx1 + 2, ry + 13, gw - 4, ROW_H - 26, 4, gapFill, '#d97706', 0.9);
                        if (gw >= 42) {
                            s.text(`Pause ${gH.toFixed(0)}h`, (gx1 + gx2) / 2, ry + 17, {
                                size: 8,
                                color: '#f59e0b',
                                bold: true,
                                align: 'center',
                                mono: true,
                            });
                        }
                    }
                }
            }

            // Draw merged mission bars with readable task names + hours
            for (const mb of missionBars) {
                const bx1 = Math.max(LEFT_W, toX(mb.startMs));
                const bx2 = Math.min(LEFT_W + timelineW, toX(mb.endMs));
                const bw = Math.max(20, bx2 - bx1);
                const fill = theme === 'dark' ? blendHex(row.color, pal.bg, 0.34) : blendHex(row.color, '#ffffff', 0.18);
                s.roundRect(bx1, ry + 5, bw, ROW_H - 10, 6, fill, row.color, 1.4);
                const maxCh = Math.max(6, Math.floor((bw - 12) / 5.3));
                const lbl = mb.taskTitle.length > maxCh ? mb.taskTitle.slice(0, maxCh - 1) + '…' : mb.taskTitle;
                if (bw >= 36) {
                    s.text(lbl, bx1 + 6, ry + 9, { size: 9, color: pal.textPrimary, bold: true });
                    s.text(`${mb.durationH.toFixed(0)}h (${mb.shiftCount}p)`, bx1 + 6, ry + 23, {
                        size: 8,
                        color: pal.textSecondary,
                        mono: true,
                    });
                }
            }
        });
    });
}

// ═══════════════════════════════════════════════════════════════════════════════
// 3. EXPORT FLUX PAR ÉQUIPEMENT & CO-ACTIVITÉ (FULL TITLES, NO TEAMS!)
// ═══════════════════════════════════════════════════════════════════════════════
export function exportEquipmentFlowStudio(params: {
    lanes: ExportEquipmentLane[];
    format: StudioExportFormat;
    theme: StudioExportTheme;
}): void {
    const { lanes, format, theme } = params;
    if (lanes.length === 0) return;

    const pal = getPalette(theme);
    const HEADER_H = 82;
    const FOOTER_H = 44;
    const PAD = 28;
    const CARD_W = 290;
    const GAP_X = 18;
    const GAP_Y = 14;
    const PER_ROW = 4;
    const TITLE_FONT = 11.5;
    const LINE_H = 15.5;

    // Pre-compute heights of every card & lane (zero title truncation!)
    const laneLayouts: {
        lane: ExportEquipmentLane;
        y: number;
        h: number;
        cards: { task: ExportEquipmentTask; lines: string[]; x: number; y: number; h: number }[];
    }[] = [];

    let curY = HEADER_H + 20;
    const allDiscs = new Map<string, string>();

    for (const lane of lanes) {
        const sorted = [...lane.tasks].sort((a, b) => a.startMs - b.startMs);
        const cards: { task: ExportEquipmentTask; lines: string[]; x: number; y: number; h: number }[] = [];
        let rowY = curY + 42;
        for (let r = 0; r < sorted.length; r += PER_ROW) {
            const slice = sorted.slice(r, r + PER_ROW);
            let maxRowH = 84;
            const rowPrepared = slice.map((t, cIdx) => {
                allDiscs.set(t.discipline, t.color);
                const lines = wrapTextLines(t.title, CARD_W - 34, TITLE_FONT, true);
                const ch = Math.max(84, 14 + lines.length * LINE_H + 22 + 24);
                if (ch > maxRowH) maxRowH = ch;
                return { task: t, lines, x: PAD + 16 + cIdx * (CARD_W + GAP_X), y: rowY, h: ch };
            });
            rowPrepared.forEach(p => {
                p.h = maxRowH;
                cards.push(p);
            });
            rowY += maxRowH + GAP_Y;
        }
        const laneH = Math.max(120, rowY - curY + 8);
        laneLayouts.push({ lane, y: curY, h: laneH, cards });
        curY += laneH + 18;
    }

    const worldW = PAD * 2 + 32 + PER_ROW * CARD_W + (PER_ROW - 1) * GAP_X;
    const worldH = Math.max(600, curY + FOOTER_H + 12);
    const totalTasks = lanes.reduce((sum, l) => sum + l.tasks.length, 0);
    const discLegend = Array.from(allDiscs.entries()).map(([label, color]) => ({ label, color }));

    finalizeExport(worldW, worldH, format, theme, 'Plannex_Flux_Equipements', s => {
        drawExecutiveHeaderAndFooter(
            s,
            worldW,
            worldH,
            HEADER_H,
            FOOTER_H,
            pal,
            'Flux par Équipement & Co-Activité',
            'Interventions regroupées par actif · Titres complets, Discipline & Timing (sans équipes)',
            `${lanes.length} équipement(s) · ${totalTasks} tâches · ${format === 'png' ? 'PNG HD' : `PDF ${format}`}`,
            discLegend
        );

        for (const ll of laneLayouts) {
            s.roundRect(PAD, ll.y, worldW - PAD * 2, ll.h, 14, pal.surfaceAlt, pal.border, 1.2);
            s.text(ll.lane.equipment.toUpperCase(), PAD + 16, ll.y + 12, {
                size: 13,
                color: pal.textPrimary,
                bold: true,
            });
            const meta = ll.lane.hasCoActivity
                ? `${ll.lane.tasks.length} tâches · CO-ACTIVITÉ (${ll.lane.coActivityCount})`
                : `${ll.lane.tasks.length} tâches`;
            s.text(meta, worldW - PAD - 16, ll.y + 14, {
                size: 10.5,
                color: ll.lane.hasCoActivity ? '#f59e0b' : pal.textMuted,
                bold: true,
                align: 'right',
            });

            for (const c of ll.cards) {
                const fill =
                    theme === 'dark' ? blendHex(c.task.color, pal.bg, 0.14) : blendHex(c.task.color, '#ffffff', 0.06);
                s.roundRect(c.x, c.y, CARD_W, c.h, 10, fill, c.task.color, 1.3);
                s.roundRect(c.x, c.y, 5, c.h, 3, c.task.color);

                c.lines.forEach((line, idx) => {
                    s.text(line, c.x + 14, c.y + 10 + idx * LINE_H, {
                        size: TITLE_FONT,
                        color: pal.textPrimary,
                        bold: true,
                    });
                });

                const discY = c.y + 14 + c.lines.length * LINE_H + 2;
                s.text(c.task.discipline.toUpperCase(), c.x + 14, discY, {
                    size: 9.5,
                    color: c.task.color,
                    bold: true,
                });

                const footY = c.y + c.h - 22;
                s.line(c.x + 10, footY - 4, c.x + CARD_W - 10, footY - 4, pal.border, 0.7);
                s.text(`${fmtShortDT(c.task.startMs)} → ${fmtShortDT(c.task.endMs)}`, c.x + 14, footY + 1, {
                    size: 9.5,
                    color: pal.textSecondary,
                    mono: true,
                });
                s.text(`${c.task.durationH.toFixed(0)}h`, c.x + CARD_W - 12, footY + 1, {
                    size: 10,
                    color: pal.textPrimary,
                    bold: true,
                    align: 'right',
                    mono: true,
                });
            }
        }
    });
}


// ═══════════════════════════════════════════════════════════════════════════════
// 4. EXPORT LISSAGE & HISTOGRAMME DE CHARGE (RESOURCE LEVELING — PRIMAVERA STYLE)
// ═══════════════════════════════════════════════════════════════════════════════
export function exportResourceLevelingStudio(params: {
    days: ExportLevelingDay[];
    ceiling: number;
    peakBefore: number;
    peakAfter: number;
    overloadedBefore: number;
    overloadedAfter: number;
    shiftedTasks: ExportLevelingShiftItem[];
    format: StudioExportFormat;
    theme: StudioExportTheme;
}): void {
    const {
        days,
        ceiling,
        peakBefore,
        peakAfter,
        overloadedBefore,
        overloadedAfter,
        shiftedTasks,
        format,
        theme,
    } = params;
    if (days.length === 0) return;

    const pal = getPalette(theme);
    const HEADER_H = 82;
    const FOOTER_H = 44;
    const PAD = 32;
    const KPI_H = 74;
    const CHART_H = 340;
    const TABLE_ROW_H = 26;
    const tableH = shiftedTasks.length > 0 ? 48 + Math.min(20, shiftedTasks.length) * TABLE_ROW_H : 0;
    const worldW = Math.max(1160, PAD * 2 + days.length * 76 + 80);
    const worldH = HEADER_H + KPI_H + CHART_H + tableH + FOOTER_H + 64;

    const maxVal = Math.max(ceiling * 1.2, peakBefore * 1.15, 20);
    const discLegendMap = new Map<string, string>();
    days.forEach(d => d.byDiscipline.forEach(bd => discLegendMap.set(bd.discipline, bd.color)));
    const legend = Array.from(discLegendMap.entries()).map(([label, color]) => ({ label, color }));

    finalizeExport(worldW, worldH, format, theme, 'Plannex_Histogramme_Lissage_Charge', s => {
        drawExecutiveHeaderAndFooter(
            s,
            worldW,
            worldH,
            HEADER_H,
            FOOTER_H,
            pal,
            'Histogramme de Charge & Lissage des Ressources',
            `Plafond cible : ${ceiling} pers. · Optimisation sans retarder la fin d'arrêt (0h de dépassement)`,
            `Pic : ${peakBefore}p → ${peakAfter}p · ${format === 'png' ? 'PNG HD' : `PDF ${format}`}`,
            legend
        );

        // KPI Strip
        const kpiY = HEADER_H + 16;
        const kpiW = (worldW - PAD * 2 - 36) / 4;
        const kpis = [
            { lbl: 'PIC ACTUEL (AVANT)', val: `${peakBefore} pers.`, clr: '#f59e0b' },
            { lbl: 'PIC LISSÉ (APRÈS)', val: `${peakAfter} pers.`, clr: '#10b981' },
            { lbl: 'PLAFOND CIBLE', val: `${ceiling} pers.`, clr: '#38bdf8' },
            { lbl: 'JOURS EN SURCHARGE', val: `${overloadedBefore} → ${overloadedAfter}`, clr: overloadedAfter === 0 ? '#10b981' : '#ef4444' },
        ];
        kpis.forEach((k, idx) => {
            const kx = PAD + idx * (kpiW + 12);
            s.roundRect(kx, kpiY, kpiW, KPI_H - 12, 12, pal.surfaceAlt, pal.border, 1);
            s.text(k.lbl, kx + 16, kpiY + 12, { size: 9.5, color: pal.textMuted, bold: true });
            s.text(k.val, kx + 16, kpiY + 30, { size: 20, color: k.clr, bold: true, mono: true });
        });

        // Stacked Histogram Chart
        const chartTop = kpiY + KPI_H + 14;
        const chartLeft = PAD + 52;
        const chartRight = worldW - PAD;
        const chartBottom = chartTop + CHART_H - 54;
        const chartW = chartRight - chartLeft;
        const chartH = chartBottom - chartTop;

        s.roundRect(PAD, chartTop - 10, worldW - PAD * 2, CHART_H, 14, pal.surfaceAlt, pal.border, 1);

        // Horizontal Y gridlines
        for (let step = 0; step <= 4; step++) {
            const v = Math.round((maxVal * step) / 4);
            const gy = chartBottom - (v / maxVal) * chartH;
            s.line(chartLeft, gy, chartRight - 10, gy, pal.gridLine, 0.8);
            s.text(`${v}p`, chartLeft - 8, gy - 5, {
                size: 9,
                color: pal.textMuted,
                align: 'right',
                mono: true,
            });
        }

        // Daily bars
        const slotW = (chartW - 20) / days.length;
        const barW = Math.min(48, Math.max(18, slotW * 0.62));
        days.forEach((d, idx) => {
            const cx = chartLeft + 10 + idx * slotW + slotW / 2;
            const bx = cx - barW / 2;
            const activeVal = d.afterPeak;
            const isOver = activeVal > ceiling;

            // Ghost outline of BEFORE peak if reduced
            if (d.beforePeak > activeVal) {
                const bhBefore = (d.beforePeak / maxVal) * chartH;
                s.roundRect(bx - 2, chartBottom - bhBefore, barW + 4, bhBefore, 5, undefined, '#f59e0b', 1.2);
            }

            // Stacked segments (or single bar if no discipline split)
            const sumDisc = d.byDiscipline.reduce((a, b) => a + b.peak, 0);
            if (sumDisc > 0 && activeVal > 0) {
                let stackY = chartBottom;
                d.byDiscipline.forEach(seg => {
                    if (seg.peak <= 0) return;
                    const segH = ((seg.peak / sumDisc) * activeVal / maxVal) * chartH;
                    stackY -= segH;
                    s.fillRect(bx, stackY, barW, segH, isOver ? '#ef4444' : seg.color);
                });
            } else if (activeVal > 0) {
                const bh = (activeVal / maxVal) * chartH;
                s.roundRect(bx, chartBottom - bh, barW, bh, 5, isOver ? '#ef4444' : '#10b981');
            }

            // Value label on top
            const topY = chartBottom - (Math.max(activeVal, d.beforePeak) / maxVal) * chartH - 15;
            s.text(`${activeVal}p`, cx, Math.max(chartTop, topY), {
                size: 9.5,
                color: isOver ? '#ef4444' : pal.textPrimary,
                bold: true,
                align: 'center',
                mono: true,
            });

            // X-axis day label
            s.text(d.label, cx, chartBottom + 8, {
                size: 8.5,
                color: pal.textSecondary,
                bold: true,
                align: 'center',
            });
        });

        // Ceiling line
        const ceilY = chartBottom - (ceiling / maxVal) * chartH;
        s.line(chartLeft, ceilY, chartRight - 10, ceilY, '#ef4444', 2, true);
        s.roundRect(chartRight - 128, ceilY - 18, 118, 18, 5, '#ef4444');
        s.text(`PLAFOND ${ceiling} PERS.`, chartRight - 69, ceilY - 14, {
            size: 8.5,
            color: '#ffffff',
            bold: true,
            align: 'center',
        });

        // Shifted tasks summary table (if leveling was run)
        if (shiftedTasks.length > 0) {
            const ty = chartTop + CHART_H + 16;
            s.text(`PLAN DE LISSAGE — ${shiftedTasks.length} TÂCHE(S) DÉCALÉE(S) DANS LEUR MARGE`, PAD, ty, {
                size: 11,
                color: pal.textPrimary,
                bold: true,
            });
            const rowsToDraw = shiftedTasks.slice(0, 20);
            rowsToDraw.forEach((st, i) => {
                const ry = ty + 24 + i * TABLE_ROW_H;
                if (i % 2 === 0) s.fillRect(PAD, ry, worldW - PAD * 2, TABLE_ROW_H, pal.surfaceAlt);
                s.text(st.title, PAD + 12, ry + 7, { size: 9.5, color: pal.textPrimary, bold: true });
                s.text(st.discipline, PAD + 480, ry + 7, { size: 9, color: pal.textMuted, bold: true });
                s.text(`${st.oldWindow} → ${st.newWindow}`, worldW - PAD - 120, ry + 7, {
                    size: 9.5,
                    color: '#06b6d4',
                    align: 'right',
                    mono: true,
                });
                s.text(`+${st.shiftHours}h`, worldW - PAD - 16, ry + 7, {
                    size: 9.5,
                    color: '#10b981',
                    bold: true,
                    align: 'right',
                    mono: true,
                });
            });
        }
    });
}
