/**
 * executivePptReportService.ts
 * Corporate Light-Theme 16:9 Native PowerPoint (.pptx) Report Generator via pptxgenjs.
 * Produces 100% editable native KPI cards, native PowerPoint charts (Bar, Doughnut, Line),
 * and structured tables for PDR, Cost, Readiness, Tableau de Bord, and 4-in-1 Global Executive Deck.
 */

import PptxGenJS from 'pptxgenjs';
import {
    buildPdrReportData,
    buildCostReportData,
    buildReadinessReportData,
    buildDashboardReportData,
    fmtMAD,
    fmtNum,
    type CustomKpiSummary,
} from './reportDataBuilder';
import type {
    SchedulingTaskData,
    PDRItem,
    ScaffoldingRecord,
    HandlingRecord,
    ShutdownParams,
} from '../types';
import type { BaseReportOptions } from './executivePdfReportService';

const HEX_PALETTE = ['0F766E', '2563EB', 'D97706', '7C3AED', '059669', 'DC2626', '0891B2', 'DB2777', '4F46E5', 'EA580C'];

const MODULE_ACCENTS = {
    pdr: 'D97706',
    cost: '0F766E',
    readiness: '059669',
    dashboard: '2563EB',
    global: '0F172A',
};

function todayFr(): string {
    return new Date().toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric' });
}

function fileDateSlug(): string {
    return new Date().toISOString().split('T')[0];
}

function createDeck(title: string): PptxGenJS {
    const pptx = new PptxGenJS();
    pptx.layout = 'LAYOUT_WIDE'; // 13.333 x 7.5 in
    pptx.author = 'PlanneX Intelligence Engine';
    pptx.company = 'PlanneX';
    pptx.subject = title;
    pptx.title = title;
    return pptx;
}

function addCorporateCoverSlide(
    pptx: PptxGenJS,
    cfg: {
        title: string;
        subtitle: string;
        category: string;
        accentHex: string;
        projectName?: string;
        meta: { label: string; value: string }[];
    }
): void {
    const slide = pptx.addSlide();
    slide.background = { color: 'FFFFFF' };

    // Left corporate navy panel
    slide.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 3.4, h: 7.5, fill: { color: '0F172A' } });
    // Accent vertical stripe
    slide.addShape(pptx.ShapeType.rect, { x: 3.4, y: 0, w: 0.12, h: 7.5, fill: { color: cfg.accentHex } });

    // Brand on left panel
    slide.addText('PlanneX', {
        x: 0.4, y: 0.7, w: 2.6, h: 0.5,
        fontFace: 'Calibri', fontSize: 26, bold: true, color: 'FFFFFF',
    });
    slide.addText('INTELLIGENCE ENGINE', {
        x: 0.4, y: 1.2, w: 2.6, h: 0.3,
        fontFace: 'Calibri', fontSize: 9, bold: true, color: cfg.accentHex, charSpacing: 2,
    });

    slide.addText(cfg.category.toUpperCase(), {
        x: 0.4, y: 3.1, w: 2.6, h: 0.8,
        fontFace: 'Calibri', fontSize: 13, bold: true, color: 'CBD5E1',
    });

    slide.addText(`Généré le ${todayFr()}\nRapport Direction — Usage Interne`, {
        x: 0.4, y: 6.4, w: 2.6, h: 0.7,
        fontFace: 'Calibri', fontSize: 9, color: '64748B',
    });

    // Main right area
    slide.addText(cfg.projectName ? cfg.projectName.toUpperCase() : 'ARRÊT INDUSTRIEL', {
        x: 4.1, y: 1.2, w: 8.6, h: 0.35,
        fontFace: 'Calibri', fontSize: 11, bold: true, color: cfg.accentHex, charSpacing: 2,
    });

    slide.addText(cfg.title, {
        x: 4.1, y: 1.65, w: 8.6, h: 1.2,
        fontFace: 'Calibri', fontSize: 34, bold: true, color: '0F172A',
    });

    slide.addShape(pptx.ShapeType.rect, { x: 4.1, y: 2.95, w: 1.6, h: 0.08, fill: { color: cfg.accentHex } });

    slide.addText(cfg.subtitle, {
        x: 4.1, y: 3.25, w: 8.4, h: 0.8,
        fontFace: 'Calibri', fontSize: 14, color: '475569',
    });

    // Metadata cards (2x2)
    cfg.meta.slice(0, 4).forEach((m, idx) => {
        const col = idx % 2;
        const row = Math.floor(idx / 2);
        const x = 4.1 + col * 4.35;
        const y = 4.5 + row * 1.15;
        slide.addShape(pptx.ShapeType.roundRect, {
            x, y, w: 4.1, h: 0.95,
            fill: { color: 'F8FAFC' },
            line: { color: 'E2E8F0', pt: 1 },
            rectRadius: 0.08,
        });
        slide.addText(m.label.toUpperCase(), {
            x: x + 0.18, y: y + 0.12, w: 3.7, h: 0.25,
            fontFace: 'Calibri', fontSize: 8.5, bold: true, color: '64748B',
        });
        slide.addText(m.value, {
            x: x + 0.18, y: y + 0.4, w: 3.7, h: 0.42,
            fontFace: 'Calibri', fontSize: 15, bold: true, color: '0F172A',
        });
    });
}

function addSectionDividerSlide(pptx: PptxGenJS, num: string, title: string, subtitle: string, accentHex: string): void {
    const slide = pptx.addSlide();
    slide.background = { color: 'F8FAFC' };
    slide.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 0.25, h: 7.5, fill: { color: accentHex } });
    slide.addText(num, {
        x: 1.0, y: 2.0, w: 2.0, h: 1.1,
        fontFace: 'Calibri', fontSize: 54, bold: true, color: accentHex,
    });
    slide.addText(title, {
        x: 1.0, y: 3.15, w: 11.0, h: 0.9,
        fontFace: 'Calibri', fontSize: 32, bold: true, color: '0F172A',
    });
    slide.addText(subtitle, {
        x: 1.0, y: 4.1, w: 10.5, h: 0.7,
        fontFace: 'Calibri', fontSize: 15, color: '475569',
    });
}

function addContentSlide(pptx: PptxGenJS, title: string, subtitle: string, accentHex: string, projectName?: string): PptxGenJS.Slide {
    const slide = pptx.addSlide();
    slide.background = { color: 'FFFFFF' };

    // Top accent bar
    slide.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 13.333, h: 0.08, fill: { color: accentHex } });

    // Header
    slide.addShape(pptx.ShapeType.rect, { x: 0.5, y: 0.32, w: 0.08, h: 0.55, fill: { color: accentHex } });
    slide.addText(title, {
        x: 0.7, y: 0.28, w: 9.5, h: 0.36,
        fontFace: 'Calibri', fontSize: 18, bold: true, color: '0F172A',
    });
    slide.addText(subtitle, {
        x: 0.7, y: 0.62, w: 9.5, h: 0.28,
        fontFace: 'Calibri', fontSize: 10, color: '64748B',
    });

    // Right brand badge
    slide.addText(projectName ? `PlanneX  |  ${projectName}` : 'PlanneX  |  Rapport Direction', {
        x: 9.2, y: 0.35, w: 3.6, h: 0.3,
        fontFace: 'Calibri', fontSize: 9, bold: true, color: '94A3B8', align: 'right',
    });

    // Subtle divider
    slide.addShape(pptx.ShapeType.line, { x: 0.5, y: 0.98, w: 12.33, h: 0, line: { color: 'E2E8F0', pt: 0.75 } });

    // Footer
    slide.addShape(pptx.ShapeType.line, { x: 0.5, y: 7.05, w: 12.33, h: 0, line: { color: 'E2E8F0', pt: 0.5 } });
    slide.addText(`Généré le ${todayFr()}  ·  PlanneX Intelligence Engine`, {
        x: 0.5, y: 7.1, w: 9.0, h: 0.25,
        fontFace: 'Calibri', fontSize: 8.5, color: '94A3B8',
    });
    slide.slideNumber = { x: 12.2, y: 7.1, fontFace: 'Calibri', fontSize: 8.5, color: '64748B' };

    return slide;
}

function addKpiCards(
    pptx: PptxGenJS,
    slide: PptxGenJS.Slide,
    cards: { label: string; value: string; sub?: string; accent?: string }[],
    y = 1.15
): void {
    const count = Math.min(cards.length, 5);
    if (count === 0) return;
    const totalW = 12.33;
    const gap = 0.2;
    const cardW = (totalW - gap * (count - 1)) / count;

    cards.slice(0, count).forEach((c, idx) => {
        const x = 0.5 + idx * (cardW + gap);
        const ac = c.accent || '0F766E';
        slide.addShape(pptx.ShapeType.roundRect, {
            x, y, w: cardW, h: 1.15,
            fill: { color: 'F8FAFC' },
            line: { color: 'E2E8F0', pt: 1 },
            rectRadius: 0.08,
        });
        slide.addShape(pptx.ShapeType.rect, { x, y, w: cardW, h: 0.08, fill: { color: ac } });
        slide.addText(c.label.toUpperCase(), {
            x: x + 0.14, y: y + 0.15, w: cardW - 0.28, h: 0.24,
            fontFace: 'Calibri', fontSize: 8.5, bold: true, color: '64748B',
        });
        slide.addText(c.value, {
            x: x + 0.14, y: y + 0.42, w: cardW - 0.28, h: 0.38,
            fontFace: 'Calibri', fontSize: 16, bold: true, color: '0F172A',
        });
        if (c.sub) {
            slide.addText(c.sub, {
                x: x + 0.14, y: y + 0.82, w: cardW - 0.28, h: 0.24,
                fontFace: 'Calibri', fontSize: 8.5, color: '475569',
            });
        }
    });
}

function addNativeTable(
    slide: PptxGenJS.Slide,
    headers: string[],
    rows: string[][],
    accentHex: string,
    opts?: { y?: number; h?: number; fontSize?: number; colW?: number[] }
): void {
    const headerRow: PptxGenJS.TableRow = headers.map(h => ({
        text: h,
        options: { bold: true, color: 'FFFFFF', fill: { color: accentHex }, fontSize: (opts?.fontSize ?? 9) },
    }));
    const bodyRows: PptxGenJS.TableRow[] = rows.map((r, rIdx) =>
        r.map(cell => ({
            text: cell,
            options: {
                color: '1E293B',
                fill: { color: rIdx % 2 === 0 ? 'FFFFFF' : 'F8FAFC' },
                fontSize: opts?.fontSize ?? 8.5,
            },
        }))
    );

    slide.addTable([headerRow, ...bodyRows], {
        x: 0.5,
        y: opts?.y ?? 1.2,
        w: 12.33,
        colW: opts?.colW,
        border: { type: 'solid', color: 'E2E8F0', pt: 0.5 },
        fontFace: 'Calibri',
        valign: 'middle',
        margin: [0.05, 0.08, 0.05, 0.08],
    });
}

// ─── Section Builders (Reusable for Single & 4-in-1 Global Deck) ─────────────

function appendPdrSlides(pptx: PptxGenJS, pdrItems: PDRItem[], opts: BaseReportOptions): void {
    const data = buildPdrReportData(pdrItems);
    const ac = MODULE_ACCENTS.pdr;

    // Slide 1: KPIs + Native Donut & Bar Charts
    const s1 = addContentSlide(
        pptx,
        'Gestion des Pièces de Rechange (PDR) — Vue d\'Ensemble',
        opts.filterSummary ? `Filtres : ${opts.filterSummary}` : 'Disponibilité, valorisation financière et répartition par statut & type',
        ac,
        opts.projectName
    );
    addKpiCards(pptx, s1, [
        { label: 'Total Références PDR', value: fmtNum(data.totalItems), sub: `${data.readyItems} prêts · ${data.pendingItems} en attente`, accent: 'D97706' },
        { label: 'Budget Total PDR', value: fmtMAD(data.totalCost), sub: 'Valorisation globale', accent: '0F766E' },
        { label: 'Disponibilité', value: `${data.readinessPct.toFixed(1)}%`, sub: 'Taux de pièces prêtes', accent: '059669' },
        { label: 'Statuts Dynamiques', value: String(data.byStatus.length), sub: `${data.byType.length} types PDR`, accent: '2563EB' },
    ]);

    if (data.byStatus.length > 0) {
        s1.addChart(pptx.ChartType.doughnut, [{
            name: 'Statuts PDR',
            labels: data.byStatus.slice(0, 8).map(s => s.status),
            values: data.byStatus.slice(0, 8).map(s => s.count),
        }], {
            x: 0.5, y: 2.5, w: 5.9, h: 4.35,
            showTitle: true, title: 'Répartition par Statut (Quantité)', titleFontSize: 12, titleColor: '0F172A',
            showLegend: true, legendPos: 'r', legendFontSize: 9,
            showPercent: true, dataLabelColor: 'FFFFFF', dataLabelFontSize: 9,
            chartColors: HEX_PALETTE.slice(0, Math.max(1, data.byStatus.length)),
        });
    }

    if (data.byType.length > 0) {
        s1.addChart(pptx.ChartType.bar, [{
            name: 'Budget (MAD)',
            labels: data.byType.slice(0, 8).map(t => t.type),
            values: data.byType.slice(0, 8).map(t => Math.round(t.cost)),
        }], {
            x: 6.7, y: 2.5, w: 6.1, h: 4.35,
            barDir: 'bar',
            showTitle: true, title: 'Budget PDR par Type (MAD)', titleFontSize: 12, titleColor: '0F172A',
            showLegend: false,
            showValue: true, dataLabelFontSize: 9, dataLabelColor: '0F172A',
            chartColors: ['D97706'],
            valGridLine: { color: 'E2E8F0', style: 'solid', size: 0.5 },
        });
    }

    // Slide 2: S-Curve + Status Summary Table
    const s2 = addContentSlide(pptx, 'PDR — Courbe en S & Synthèse par Statut', 'Suivi cumulé des échéances et répartition financière par statut', ac, opts.projectName);
    if (data.sCurve.labels.length > 1) {
        s2.addChart(pptx.ChartType.line, [
            { name: 'Planifié', labels: data.sCurve.labels, values: data.sCurve.planned },
            { name: 'Prêt / Stock', labels: data.sCurve.labels, values: data.sCurve.ready },
        ], {
            x: 0.5, y: 1.2, w: 6.3, h: 5.6,
            showTitle: true, title: 'Courbe en S — Évolution PDR', titleFontSize: 12, titleColor: '0F172A',
            showLegend: true, legendPos: 'b',
            chartColors: ['2563EB', '059669'],
            lineSize: 2.5,
            valGridLine: { color: 'E2E8F0', style: 'solid', size: 0.5 },
        });
    }
    const statusHeaders = ['Statut', 'Nb Pièces', 'Prêts', 'Part (%)', 'Budget (MAD)'];
    const statusRows = data.byStatus.slice(0, 12).map(s => [
        s.status, fmtNum(s.count), fmtNum(s.readyCount), `${s.pct.toFixed(1)}%`, fmtMAD(s.cost),
    ]);
    s2.addTable(
        [
            statusHeaders.map(h => ({ text: h, options: { bold: true, color: 'FFFFFF', fill: { color: ac }, fontSize: 9 } })),
            ...statusRows.map((r, i) => r.map(c => ({ text: c, options: { color: '1E293B', fill: { color: i % 2 === 0 ? 'FFFFFF' : 'F8FAFC' }, fontSize: 8.5 } }))),
        ],
        { x: 7.05, y: 1.2, w: 5.78, border: { type: 'solid', color: 'E2E8F0', pt: 0.5 }, fontFace: 'Calibri' }
    );

    // Slide 3: Top PDR items table (top 14 by value)
    if (data.rows.length > 0) {
        const s3 = addContentSlide(pptx, 'PDR — Principales Références (Top Valorisation)', `Top ${Math.min(14, data.rows.length)} sur ${data.rows.length} références PDR`, ac, opts.projectName);
        const topRows = [...data.rows].sort((a, b) => b.total - a.total).slice(0, 14);
        addNativeTable(
            s3,
            ['OT', 'Pièce de Rechange', 'Type', 'Qté', 'Prix U', 'Total (MAD)', 'Statut', 'Readiness'],
            topRows.map(r => [r.ot, r.sparePart.slice(0, 36), r.type, fmtNum(r.qty, 1), fmtNum(r.priceU), fmtNum(r.total), r.status, r.readiness]),
            ac,
            { y: 1.2, fontSize: 8.5 }
        );
    }
}

function appendCostSlides(
    pptx: PptxGenJS,
    tasks: SchedulingTaskData[],
    pdrItems: PDRItem[],
    scaffoldingRecords: ScaffoldingRecord[],
    handlingRecords: HandlingRecord[],
    opts: BaseReportOptions & { includeUnlinked?: boolean; customKpis?: CustomKpiSummary[] }
): void {
    const data = buildCostReportData(tasks, pdrItems, scaffoldingRecords, handlingRecords, opts.includeUnlinked ?? true, opts.customKpis || []);
    const ac = MODULE_ACCENTS.cost;

    // Slide 1: 5 KPIs + 4-pillar Donut + Top Families Bar
    const s1 = addContentSlide(
        pptx,
        'Contrôle Budgétaire — Synthèse Financière',
        opts.filterSummary ? `Filtres : ${opts.filterSummary}` : 'Répartition des 4 postes de coût : DATA + PDR + Échafaudage + Manutention',
        ac,
        opts.projectName
    );
    addKpiCards(pptx, s1, [
        { label: 'Budget Total', value: fmtMAD(data.totalBudget), sub: `${data.taskCount} tâches · ${data.uniqueOtCount} OT`, accent: '0F766E' },
        { label: 'Exécution (DATA)', value: fmtMAD(data.dataCost), sub: `${(data.totalBudget > 0 ? (data.dataCost / data.totalBudget) * 100 : 0).toFixed(1)}%`, accent: '2563EB' },
        { label: 'PDR (Pièces)', value: fmtMAD(data.pdrCost), sub: `${(data.totalBudget > 0 ? (data.pdrCost / data.totalBudget) * 100 : 0).toFixed(1)}%`, accent: 'D97706' },
        { label: 'Échafaudage', value: fmtMAD(data.scaffoldingCost), sub: `${(data.totalBudget > 0 ? (data.scaffoldingCost / data.totalBudget) * 100 : 0).toFixed(1)}%`, accent: '7C3AED' },
        { label: 'Manutention', value: fmtMAD(data.handlingCost), sub: `${(data.totalBudget > 0 ? (data.handlingCost / data.totalBudget) * 100 : 0).toFixed(1)}%`, accent: '0891B2' },
    ]);

    const nonZeroPillars = data.pillars.filter(p => p.value > 0);
    if (nonZeroPillars.length > 0) {
        s1.addChart(pptx.ChartType.doughnut, [{
            name: 'Budget',
            labels: nonZeroPillars.map(p => p.label),
            values: nonZeroPillars.map(p => Math.round(p.value)),
        }], {
            x: 0.5, y: 2.5, w: 5.8, h: 4.35,
            showTitle: true, title: 'Répartition Globale du Budget', titleFontSize: 12, titleColor: '0F172A',
            showLegend: true, legendPos: 'r', legendFontSize: 9,
            showPercent: true, dataLabelColor: 'FFFFFF', dataLabelFontSize: 9,
            chartColors: ['2563EB', 'D97706', '7C3AED', '0891B2'],
        });
    }

    if (data.byFamily.length > 0) {
        s1.addChart(pptx.ChartType.bar, [{
            name: 'Budget (MAD)',
            labels: data.byFamily.slice(0, 8).map(f => f.label),
            values: data.byFamily.slice(0, 8).map(f => Math.round(f.value)),
        }], {
            x: 6.6, y: 2.5, w: 6.2, h: 4.35,
            barDir: 'bar',
            showTitle: true, title: 'Top Familles par Budget (MAD)', titleFontSize: 12, titleColor: '0F172A',
            showLegend: false,
            showValue: true, dataLabelFontSize: 9, dataLabelColor: '0F172A',
            chartColors: ['0F766E'],
            valGridLine: { color: 'E2E8F0', style: 'solid', size: 0.5 },
        });
    }

    // Slide 2: Companies + Handling Types / Zones
    const s2 = addContentSlide(pptx, 'Contrôle Budgétaire — Entreprises & Engins / Zones', 'Ventilation par prestataire et engins de manutention', ac, opts.projectName);
    if (data.byCompany.length > 0) {
        s2.addChart(pptx.ChartType.bar, [{
            name: 'Exécution DATA (MAD)',
            labels: data.byCompany.slice(0, 8).map(c => c.label),
            values: data.byCompany.slice(0, 8).map(c => Math.round(c.value)),
        }], {
            x: 0.5, y: 1.25, w: 5.9, h: 5.5,
            barDir: 'bar',
            showTitle: true, title: 'Top Entreprises — Exécution DATA (MAD)', titleFontSize: 12, titleColor: '0F172A',
            showLegend: false, showValue: true, dataLabelFontSize: 9,
            chartColors: ['2563EB'],
            valGridLine: { color: 'E2E8F0', style: 'solid', size: 0.5 },
        });
    }
    const rightItems = data.byHandlingType.length > 0 ? data.byHandlingType : data.byZone;
    const rightTitle = data.byHandlingType.length > 0 ? 'Budget Manutention par Engin (MAD)' : 'Budget par Zone (MAD)';
    if (rightItems.length > 0) {
        s2.addChart(pptx.ChartType.bar, [{
            name: 'Budget (MAD)',
            labels: rightItems.slice(0, 8).map(i => i.label),
            values: rightItems.slice(0, 8).map(i => Math.round(i.value)),
        }], {
            x: 6.8, y: 1.25, w: 6.0, h: 5.5,
            barDir: 'bar',
            showTitle: true, title: rightTitle, titleFontSize: 12, titleColor: '0F172A',
            showLegend: false, showValue: true, dataLabelFontSize: 9,
            chartColors: ['0891B2'],
            valGridLine: { color: 'E2E8F0', style: 'solid', size: 0.5 },
        });
    }

    // Slide 3: Top Transactions Table
    if (data.transactions.length > 0) {
        const s3 = addContentSlide(pptx, 'Journal des Transactions — Top Postes Budgétaires', `Top ${Math.min(14, data.transactions.length)} sur ${data.transactions.length} tâches`, ac, opts.projectName);
        addNativeTable(
            s3,
            ['OT', 'Tâche', 'Entreprise', 'DATA', 'PDR', 'Scaff', 'Manut', 'Total (MAD)'],
            data.transactions.slice(0, 14).map(r => [
                r.ot, r.task.slice(0, 34), r.company.slice(0, 16), fmtNum(r.dataCost), fmtNum(r.pdrCost), fmtNum(r.scaffCost), fmtNum(r.handCost), fmtNum(r.total),
            ]),
            ac,
            { y: 1.2, fontSize: 8.5 }
        );
    }
}

function appendReadinessSlides(pptx: PptxGenJS, tasks: SchedulingTaskData[], pdrItems: PDRItem[], opts: BaseReportOptions): void {
    const data = buildReadinessReportData(tasks, pdrItems);
    const ac = MODULE_ACCENTS.readiness;

    // Slide 1: KPIs + Readiness % Chart + Volume Chart
    const s1 = addContentSlide(
        pptx,
        'Readiness & Préparation Arrêt — Maturité Globale',
        'Suivi dynamique : Échafaudage, Manutention, PDR et tous les Permis personnalisés',
        ac,
        opts.projectName
    );
    addKpiCards(pptx, s1, [
        { label: 'Score Global Readiness', value: `${data.globalPct.toFixed(1)}%`, sub: `${data.totalReady} / ${data.totalRequired} prêts`, accent: '059669' },
        { label: 'Total Prérequis', value: fmtNum(data.totalRequired), sub: `${data.categories.length} catégories`, accent: '2563EB' },
        { label: 'Prérequis Validés', value: fmtNum(data.totalReady), sub: 'Prêts pour exécution', accent: '0F766E' },
        { label: 'Points Bloquants', value: fmtNum(data.totalPending), sub: 'Actions avant démarrage', accent: 'DC2626' },
    ]);

    if (data.categories.length > 0) {
        s1.addChart(pptx.ChartType.bar, [{
            name: 'Readiness (%)',
            labels: data.categories.map(c => c.label),
            values: data.categories.map(c => Math.round(c.pct)),
        }], {
            x: 0.5, y: 2.5, w: 6.0, h: 4.35,
            barDir: 'bar',
            showTitle: true, title: 'Taux de Préparation par Catégorie (%)', titleFontSize: 12, titleColor: '0F172A',
            showLegend: false, showValue: true, dataLabelFontSize: 9,
            valAxisMaxVal: 100,
            chartColors: ['059669'],
            valGridLine: { color: 'E2E8F0', style: 'solid', size: 0.5 },
        });

        s1.addChart(pptx.ChartType.bar, [
            { name: 'Prêt', labels: data.categories.map(c => c.label), values: data.categories.map(c => c.ready) },
            { name: 'En Attente', labels: data.categories.map(c => c.label), values: data.categories.map(c => c.pending) },
        ], {
            x: 6.8, y: 2.5, w: 6.0, h: 4.35,
            barDir: 'col', barGrouping: 'stacked',
            showTitle: true, title: 'Volume Prêt vs En Attente', titleFontSize: 12, titleColor: '0F172A',
            showLegend: true, legendPos: 'b',
            chartColors: ['059669', 'DC2626'],
            valGridLine: { color: 'E2E8F0', style: 'solid', size: 0.5 },
        });
    }

    // Slide 2: Blocking items table
    if (data.blockingItems.length > 0) {
        const s2 = addContentSlide(
            pptx,
            'Readiness — Points Bloquants Prioritaires',
            `${data.blockingItems.length} prérequis en attente (Top 14 affichés pour revue d'arrêt)`,
            'DC2626',
            opts.projectName
        );
        addNativeTable(
            s2,
            ['Catégorie', 'OT', 'Tâche / Pièce', 'Équipement', 'Discipline / Statut', 'État'],
            data.blockingItems.slice(0, 14).map(b => [b.category, b.ot, b.task.slice(0, 38), b.equipment.slice(0, 20), b.discipline, b.status]),
            'DC2626',
            { y: 1.2, fontSize: 8.5 }
        );
    }
}

function appendDashboardSlides(pptx: PptxGenJS, tasks: SchedulingTaskData[], shutdownParams: ShutdownParams | null | undefined, opts: BaseReportOptions): void {
    const data = buildDashboardReportData(tasks, shutdownParams);
    const ac = MODULE_ACCENTS.dashboard;

    // Slide 1: KPIs + Discipline Man-Hours + Zone Donut
    const s1 = addContentSlide(
        pptx,
        'Tableau de Bord Opérationnel — Aperçu Global',
        'Volume de travaux, charges Heures-Homme, avancement planning et risques HSE',
        ac,
        opts.projectName
    );
    addKpiCards(pptx, s1, [
        { label: 'Total Tâches', value: fmtNum(data.totalTasks), sub: `${data.uniqueOts} OT uniques`, accent: '2563EB' },
        { label: 'Heures-Homme', value: `${fmtNum(data.totalManHours, 0)} H-H`, sub: 'Charge cumulée', accent: '0F766E' },
        { label: 'Durée Arrêt', value: `${data.shutdownDurationHours.toFixed(1)} H`, sub: `${data.teamsCount} équipes`, accent: '7C3AED' },
        { label: 'Planifié', value: `${data.scheduledPct.toFixed(1)}%`, sub: `${data.scheduledCount} / ${data.totalTasks}`, accent: '059669' },
        { label: 'Risque HSE', value: fmtNum(data.highRiskCount), sub: 'Tâches critiques', accent: 'DC2626' },
    ]);

    if (data.byDiscipline.length > 0) {
        s1.addChart(pptx.ChartType.bar, [{
            name: 'Heures-Homme',
            labels: data.byDiscipline.slice(0, 8).map(d => d.discipline),
            values: data.byDiscipline.slice(0, 8).map(d => Math.round(d.manHours)),
        }], {
            x: 0.5, y: 2.5, w: 6.1, h: 4.35,
            barDir: 'bar',
            showTitle: true, title: 'Charge (Heures-Homme) par Discipline', titleFontSize: 12, titleColor: '0F172A',
            showLegend: false, showValue: true, dataLabelFontSize: 9,
            chartColors: ['2563EB'],
            valGridLine: { color: 'E2E8F0', style: 'solid', size: 0.5 },
        });
    }

    if (data.byZone.length > 0) {
        s1.addChart(pptx.ChartType.doughnut, [{
            name: 'Tâches par Zone',
            labels: data.byZone.slice(0, 8).map(z => z.label),
            values: data.byZone.slice(0, 8).map(z => z.value),
        }], {
            x: 6.9, y: 2.5, w: 5.9, h: 4.35,
            showTitle: true, title: 'Répartition des Tâches par Zone', titleFontSize: 12, titleColor: '0F172A',
            showLegend: true, legendPos: 'r', legendFontSize: 9,
            showPercent: true, dataLabelColor: 'FFFFFF', dataLabelFontSize: 9,
            chartColors: HEX_PALETTE.slice(0, Math.max(1, data.byZone.length)),
        });
    }

    // Slide 2: Discipline Table + Permits Chart
    const s2 = addContentSlide(pptx, 'Tableau de Bord — Synthèse par Discipline & Permis', 'Avancement par corps de métier et exigences permis dynamiques', ac, opts.projectName);
    const dHeaders = ['Discipline', 'Tâches', 'Part %', 'H-H', 'Planifiées'];
    const dRows = data.byDiscipline.slice(0, 12).map(d => [
        d.discipline, fmtNum(d.count), `${d.pct.toFixed(1)}%`, fmtNum(d.manHours, 0), fmtNum(d.scheduled),
    ]);
    s2.addTable(
        [
            dHeaders.map(h => ({ text: h, options: { bold: true, color: 'FFFFFF', fill: { color: ac }, fontSize: 9 } })),
            ...dRows.map((r, i) => r.map(c => ({ text: c, options: { color: '1E293B', fill: { color: i % 2 === 0 ? 'FFFFFF' : 'F8FAFC' }, fontSize: 8.5 } }))),
        ],
        { x: 0.5, y: 1.25, w: 6.2, border: { type: 'solid', color: 'E2E8F0', pt: 0.5 }, fontFace: 'Calibri' }
    );

    if (data.permitsSummary.length > 0) {
        s2.addChart(pptx.ChartType.bar, [
            { name: 'Validés', labels: data.permitsSummary.map(p => p.name), values: data.permitsSummary.map(p => p.ready) },
            { name: 'En Attente', labels: data.permitsSummary.map(p => p.name), values: data.permitsSummary.map(p => p.required - p.ready) },
        ], {
            x: 7.0, y: 1.25, w: 5.8, h: 5.5,
            barDir: 'bar', barGrouping: 'stacked',
            showTitle: true, title: 'Exigences Permis (Validés vs En Attente)', titleFontSize: 12, titleColor: '0F172A',
            showLegend: true, legendPos: 'b',
            chartColors: ['059669', 'D97706'],
            valGridLine: { color: 'E2E8F0', style: 'solid', size: 0.5 },
        });
    }
}

// ─── Public Export Functions ─────────────────────────────────────────────────

export async function exportPdrReportPPT(pdrItems: PDRItem[], opts: BaseReportOptions = {}): Promise<void> {
    const pptx = createDeck('Rapport Gestion PDR');
    const data = buildPdrReportData(pdrItems);
    addCorporateCoverSlide(pptx, {
        title: 'Rapport Gestion PDR',
        subtitle: 'Suivi logistique, taux de disponibilité, valorisation financière et inventaire des pièces de rechange.',
        category: 'Logistique PDR',
        accentHex: MODULE_ACCENTS.pdr,
        projectName: opts.projectName,
        meta: [
            { label: 'Références PDR', value: fmtNum(data.totalItems) },
            { label: 'Budget Total PDR', value: fmtMAD(data.totalCost) },
            { label: 'Disponibilité', value: `${data.readinessPct.toFixed(1)}%` },
            { label: 'Filtres', value: opts.filterSummary || 'Complet' },
        ],
    });
    appendPdrSlides(pptx, pdrItems, opts);
    await pptx.writeFile({ fileName: `Rapport_PDR_${fileDateSlug()}.pptx` });
}

export async function exportCostReportPPT(
    tasks: SchedulingTaskData[],
    pdrItems: PDRItem[],
    scaffoldingRecords: ScaffoldingRecord[],
    handlingRecords: HandlingRecord[],
    opts: BaseReportOptions & { includeUnlinked?: boolean; customKpis?: CustomKpiSummary[] } = {}
): Promise<void> {
    const pptx = createDeck('Rapport Contrôle des Coûts');
    const data = buildCostReportData(tasks, pdrItems, scaffoldingRecords, handlingRecords, opts.includeUnlinked ?? true, opts.customKpis || []);
    addCorporateCoverSlide(pptx, {
        title: 'Rapport Contrôle des Coûts',
        subtitle: 'Consolidation budgétaire directe (Exécution DATA, PDR, Échafaudage, Manutention) et analyse par poste.',
        category: 'Financial Command',
        accentHex: MODULE_ACCENTS.cost,
        projectName: opts.projectName,
        meta: [
            { label: 'Budget Total', value: fmtMAD(data.totalBudget) },
            { label: 'Exécution (DATA)', value: fmtMAD(data.dataCost) },
            { label: 'PDR + Scaff + Manut', value: fmtMAD(data.pdrCost + data.scaffoldingCost + data.handlingCost) },
            { label: 'Périmètre', value: opts.filterSummary || `${data.taskCount} tâches / ${data.uniqueOtCount} OT` },
        ],
    });
    appendCostSlides(pptx, tasks, pdrItems, scaffoldingRecords, handlingRecords, opts);
    await pptx.writeFile({ fileName: `Rapport_Couts_${fileDateSlug()}.pptx` });
}

export async function exportReadinessReportPPT(tasks: SchedulingTaskData[], pdrItems: PDRItem[], opts: BaseReportOptions = {}): Promise<void> {
    const pptx = createDeck('Rapport Readiness & Prérequis');
    const data = buildReadinessReportData(tasks, pdrItems);
    addCorporateCoverSlide(pptx, {
        title: 'Rapport Readiness & Prérequis',
        subtitle: 'Maturité des prérequis techniques, logistiques et permis HSE avant démarrage de l\'arrêt.',
        category: 'Readiness',
        accentHex: MODULE_ACCENTS.readiness,
        projectName: opts.projectName,
        meta: [
            { label: 'Score Global', value: `${data.globalPct.toFixed(1)}%` },
            { label: 'Prérequis Prêts', value: `${data.totalReady} / ${data.totalRequired}` },
            { label: 'Points Bloquants', value: fmtNum(data.totalPending) },
            { label: 'Catégories', value: String(data.categories.length) },
        ],
    });
    appendReadinessSlides(pptx, tasks, pdrItems, opts);
    await pptx.writeFile({ fileName: `Rapport_Readiness_${fileDateSlug()}.pptx` });
}

export async function exportDashboardReportPPT(tasks: SchedulingTaskData[], shutdownParams?: ShutdownParams | null, opts: BaseReportOptions = {}): Promise<void> {
    const pptx = createDeck('Tableau de Bord Direction');
    const data = buildDashboardReportData(tasks, shutdownParams);
    addCorporateCoverSlide(pptx, {
        title: 'Tableau de Bord Direction',
        subtitle: 'Synthèse opérationnelle des tâches, charges Heures-Homme, disciplines, zones et permis.',
        category: 'Aperçu Global',
        accentHex: MODULE_ACCENTS.dashboard,
        projectName: opts.projectName,
        meta: [
            { label: 'Total Tâches', value: `${fmtNum(data.totalTasks)} (${data.uniqueOts} OT)` },
            { label: 'Heures-Homme', value: `${fmtNum(data.totalManHours, 0)} H-H` },
            { label: 'Avancement Planning', value: `${data.scheduledPct.toFixed(1)}%` },
            { label: 'Risque HSE', value: `${data.highRiskCount} tâches` },
        ],
    });
    appendDashboardSlides(pptx, tasks, shutdownParams, opts);
    await pptx.writeFile({ fileName: `Rapport_Tableau_de_Bord_${fileDateSlug()}.pptx` });
}

export async function exportGlobalExecutiveReportPPT(params: {
    tasks: SchedulingTaskData[];
    pdrItems: PDRItem[];
    scaffoldingRecords: ScaffoldingRecord[];
    handlingRecords: HandlingRecord[];
    shutdownParams?: ShutdownParams | null;
    projectName?: string;
}): Promise<void> {
    const pptx = createDeck('Rapport Exécutif Global (4-en-1)');
    const dash = buildDashboardReportData(params.tasks, params.shutdownParams);
    const rdy = buildReadinessReportData(params.tasks, params.pdrItems);
    const cost = buildCostReportData(params.tasks, params.pdrItems, params.scaffoldingRecords, params.handlingRecords, true);

    addCorporateCoverSlide(pptx, {
        title: 'Rapport Exécutif Global (4-en-1)',
        subtitle: 'Présentation Direction complète : Tableau de Bord Opérationnel, Readiness, Gestion PDR et Contrôle Budgétaire.',
        category: 'Direction Arrêt',
        accentHex: MODULE_ACCENTS.global,
        projectName: params.projectName,
        meta: [
            { label: 'Périmètre', value: `${fmtNum(dash.totalTasks)} tâches / ${dash.uniqueOts} OT` },
            { label: 'Readiness Global', value: `${rdy.globalPct.toFixed(1)}%` },
            { label: 'Budget Total', value: fmtMAD(cost.totalBudget) },
            { label: 'Modules Inclus', value: 'Aperçu · Readiness · PDR · Coût' },
        ],
    });

    const baseOpts: BaseReportOptions = { projectName: params.projectName };

    addSectionDividerSlide(pptx, '01', 'Tableau de Bord Opérationnel', 'Charges Heures-Homme, répartition par discipline, zones et exigences permis', MODULE_ACCENTS.dashboard);
    appendDashboardSlides(pptx, params.tasks, params.shutdownParams, baseOpts);

    addSectionDividerSlide(pptx, '02', 'Readiness & Préparation Arrêt', 'Maturité des prérequis techniques, logistiques et permis HSE', MODULE_ACCENTS.readiness);
    appendReadinessSlides(pptx, params.tasks, params.pdrItems, baseOpts);

    addSectionDividerSlide(pptx, '03', 'Gestion des Pièces de Rechange (PDR)', 'Disponibilité, suivi par statut et valorisation financière', MODULE_ACCENTS.pdr);
    appendPdrSlides(pptx, params.pdrItems, baseOpts);

    addSectionDividerSlide(pptx, '04', 'Contrôle Budgétaire (Financial Command)', 'Consolidation DATA + PDR + Échafaudage + Manutention', MODULE_ACCENTS.cost);
    appendCostSlides(pptx, params.tasks, params.pdrItems, params.scaffoldingRecords, params.handlingRecords, { ...baseOpts, includeUnlinked: true });

    await pptx.writeFile({ fileName: `Rapport_Global_Direction_${fileDateSlug()}.pptx` });
}

