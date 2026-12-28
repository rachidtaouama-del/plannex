/**
 * executivePdfReportService.ts
 * Corporate Light-Theme Executive PDF Report Generator (A4 Landscape)
 * Covers: PDR, Cost Control, Readiness, Tableau de Bord, and 4-in-1 Global Executive Report.
 */

import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { drawProfessionalCoverPage } from './pdfCoverPageService';
import {
    buildPdrReportData,
    buildCostReportData,
    buildReadinessReportData,
    buildDashboardReportData,
    renderHorizontalBarChartPNG,
    renderDonutChartPNG,
    renderLineChartPNG,
    sanitizePdfText,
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

export interface BaseReportOptions {
    projectName?: string;
    filterSummary?: string;
}

const ACCENTS: Record<string, [number, number, number]> = {
    pdr: [217, 119, 6],        // Amber
    cost: [15, 118, 110],      // Teal
    readiness: [5, 150, 105],  // Emerald
    dashboard: [37, 99, 235],  // Royal Blue
    global: [15, 23, 42],      // Corporate Navy
};

function todayLabel(): string {
    return new Date().toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric' });
}

function fileDateSlug(): string {
    return new Date().toISOString().split('T')[0];
}

function addSectionHeader(doc: jsPDF, title: string, subtitle: string, accent: [number, number, number], y = 18): number {
    const pw = doc.internal.pageSize.getWidth();
    doc.setFillColor(...accent);
    doc.rect(14, y - 5, 3, 12, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.setTextColor(15, 23, 42);
    doc.text(sanitizePdfText(title), 20, y + 1);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(100, 116, 139);
    doc.text(sanitizePdfText(subtitle), 20, y + 6.5);

    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.3);
    doc.line(14, y + 10, pw - 14, y + 10);
    return y + 15;
}

function drawKpiRow(
    doc: jsPDF,
    cards: { label: string; value: string; sub?: string; accent?: [number, number, number] }[],
    y: number
): number {
    const pw = doc.internal.pageSize.getWidth();
    const margin = 14;
    const gap = 4;
    const count = Math.min(cards.length, 6);
    if (count === 0) return y;
    const cardW = (pw - margin * 2 - gap * (count - 1)) / count;
    const cardH = 24;

    cards.slice(0, count).forEach((c, idx) => {
        const x = margin + idx * (cardW + gap);
        doc.setFillColor(248, 250, 252);
        doc.setDrawColor(226, 232, 240);
        doc.setLineWidth(0.3);
        doc.roundedRect(x, y, cardW, cardH, 2.5, 2.5, 'FD');

        const ac = c.accent || [15, 118, 110];
        doc.setFillColor(...ac);
        doc.rect(x, y, cardW, 1.8, 'F');

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(6.8);
        doc.setTextColor(100, 116, 139);
        doc.text(sanitizePdfText(c.label).toUpperCase().slice(0, 24), x + 3.5, y + 7);

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(11);
        doc.setTextColor(15, 23, 42);
        doc.text(sanitizePdfText(c.value).slice(0, 22), x + 3.5, y + 15);

        if (c.sub) {
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(6.8);
            doc.setTextColor(71, 85, 105);
            doc.text(sanitizePdfText(c.sub).slice(0, 28), x + 3.5, y + 21);
        }
    });

    return y + cardH + 6;
}

function addRunningHeadersAndFooters(doc: jsPDF, reportTitle: string, projectName?: string, skipFirstPage = true): void {
    const totalPages = doc.getNumberOfPages();
    const pw = doc.internal.pageSize.getWidth();
    const ph = doc.internal.pageSize.getHeight();

    for (let i = 1; i <= totalPages; i++) {
        if (skipFirstPage && i === 1) continue;
        doc.setPage(i);
        // Subtle top header bar
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.5);
        doc.setTextColor(100, 116, 139);
        doc.text(`PLANNEX  |  ${sanitizePdfText(reportTitle)}`, 14, 9);
        if (projectName) {
            doc.setFont('helvetica', 'normal');
            doc.text(sanitizePdfText(projectName), pw - 14, 9, { align: 'right' });
        }
        doc.setDrawColor(226, 232, 240);
        doc.setLineWidth(0.25);
        doc.line(14, 11, pw - 14, 11);

        // Footer
        doc.line(14, ph - 11, pw - 14, ph - 11);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7);
        doc.setTextColor(148, 163, 184);
        doc.text(`Genere le ${sanitizePdfText(todayLabel())}  -  Rapport Direction (Usage Interne)`, 14, ph - 6.5);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(71, 85, 105);
        doc.text(`Page ${i} / ${totalPages}`, pw - 14, ph - 6.5, { align: 'right' });
    }
}

// ─── Section Renderers (Reusable for Single & 4-in-1 Global PDF) ─────────────

function appendPdrSection(doc: jsPDF, pdrItems: PDRItem[], filterSummary?: string, startOnCurrentPage = false, tasks: SchedulingTaskData[] = []): void {
    const data = buildPdrReportData(pdrItems, tasks);
    const accent = ACCENTS.pdr;

    // ── PAGE 2: SYNTHESE LOGISTIQUE, COURBE S & RISQUE FINANCIER ──
    if (!startOnCurrentPage) doc.addPage();
    let y = addSectionHeader(
        doc,
        'GESTION DES PIECES DE RECHANGE (PDR)',
        filterSummary ? `Synthese logistique & financiere  |  Filtres : ${filterSummary}` : 'Synthese logistique, disponibilite, Courbe S & budget bloque par statut',
        accent
    );

    const pendingBudgetPct = data.totalCost > 0 ? Math.round((data.pendingCost / data.totalCost) * 100) : 0;
    y = drawKpiRow(doc, [
        { label: 'Total References PDR', value: fmtNum(data.totalItems), sub: `${data.readyItems} pretes / ${data.pendingItems} manquantes`, accent: [217, 119, 6] },
        { label: 'Taux de Disponibilite', value: `${data.readinessPct.toFixed(1)}%`, sub: `${data.readyItems} / ${data.totalItems} pretes`, accent: data.readinessPct >= 80 ? [5, 150, 105] : [220, 38, 38] },
        { label: 'Budget Total PDR', value: fmtMAD(data.totalCost), sub: `${data.totalItems - data.unpricedCount} articles valorises`, accent: [15, 118, 110] },
        { label: 'Budget Non Disponible', value: fmtMAD(data.pendingCost), sub: `${pendingBudgetPct}% du budget en attente`, accent: [220, 38, 38] },
    ], y);

    // Left: Budget by Procurement Status (shows immediately where money is blocked!)
    const budgetByStatus = data.byStatus.filter(s => s.cost > 0);
    const leftChartImg = renderHorizontalBarChartPNG(
        budgetByStatus.length > 0 ? 'Budget PDR par Statut d\'Achat (MAD)' : 'Repartition par Statut (Quantite)',
        (budgetByStatus.length > 0 ? budgetByStatus : data.byStatus).map(s => ({
            label: s.status,
            value: budgetByStatus.length > 0 ? Math.round(s.cost) : s.count,
            color: s.color,
        })),
        { valueFormatter: v => (budgetByStatus.length > 0 ? fmtMAD(v) : `${v} pcs`), maxBars: 8, height: 225 }
    );

    // Right: TRUE Time-Based PDR S-Curve (or Quantity Donut if < 2 dates)
    const rightChartImg =
        data.sCurve.labels.length > 1
            ? renderLineChartPNG(
                  'Courbe S PDR - Cumul Planifie vs Disponible',
                  data.sCurve.labels,
                  [
                      { name: 'Planifie', values: data.sCurve.planned, color: '#DC2626' },
                      { name: 'Disponible', values: data.sCurve.ready, color: '#059669' },
                  ],
                  { height: 225 }
              )
            : renderDonutChartPNG(
                  'Repartition par Statut (Quantite)',
                  data.byStatus.map(s => ({ label: s.status, value: s.count, color: s.color })),
                  { centerLabel: `${data.totalItems} pcs`, height: 225 }
              );

    doc.addImage(leftChartImg, 'PNG', 14, y, 132, 60, undefined, 'FAST');
    doc.addImage(rightChartImg, 'PNG', 151, y, 132, 60, undefined, 'FAST');
    y += 64;

    // Complete Status Summary Table (ALL statuses — zero cut-off!)
    autoTable(doc, {
        startY: y,
        margin: { left: 14, right: 14, bottom: 13 },
        head: [['Statut Logistique / Achat', 'References', 'Part (%)', 'Pretes', 'En Attente', 'Budget (MAD)']],
        body: [
            ...data.byStatus.map(s => [
                sanitizePdfText(s.status),
                fmtNum(s.count),
                `${s.pct.toFixed(1)}%`,
                fmtNum(s.readyCount),
                fmtNum(s.count - s.readyCount),
                fmtMAD(s.cost),
            ]),
            [
                'TOTAL PDR',
                fmtNum(data.totalItems),
                '100.0%',
                fmtNum(data.readyItems),
                fmtNum(data.pendingItems),
                fmtMAD(data.totalCost),
            ],
        ],
        theme: 'grid',
        styles: { fontSize: 7.4, cellPadding: 1.5, textColor: [30, 41, 59], lineColor: [226, 232, 240] },
        headStyles: { fillColor: accent, textColor: [255, 255, 255], fontStyle: 'bold' },
        alternateRowStyles: { fillColor: [248, 250, 252] },
        columnStyles: {
            0: { cellWidth: 105 },
            1: { halign: 'right', cellWidth: 28 },
            2: { halign: 'right', cellWidth: 26 },
            3: { halign: 'right', cellWidth: 28 },
            4: { halign: 'right', cellWidth: 30 },
            5: { halign: 'right', fontStyle: 'bold', cellWidth: 52 },
        },
        didParseCell: hook => {
            if (hook.section === 'body' && hook.row.index === data.byStatus.length) {
                hook.cell.styles.fillColor = [226, 232, 240];
                hook.cell.styles.fontStyle = 'bold';
                hook.cell.styles.textColor = [15, 23, 42];
            }
        },
    });

    // ── PAGE 3: INVENTAIRE DETAILLE (WRAPPED TITLES + REAL START DATE + TOTAL ROW!) ──
    doc.addPage();
    y = addSectionHeader(
        doc,
        'INVENTAIRE DETAILLE DES PIECES DE RECHANGE (PDR)',
        `${data.rows.length} references (triees : manquantes & fort enjeu budgetaire en tete)  |  Total : ${fmtMAD(data.totalCost)}`,
        accent
    );
    autoTable(doc, {
        startY: y,
        margin: { left: 14, right: 14, bottom: 13 },
        head: [['OT', 'Piece de Rechange', 'Type', 'U.', 'Qte', 'Prix U', 'Total (MAD)', 'Statut', 'Readiness', 'Debut / Ech.']],
        body: [
            ...data.rows.map(r => [
                sanitizePdfText(r.ot),
                sanitizePdfText(r.sparePart),
                sanitizePdfText(r.type),
                sanitizePdfText(r.unite),
                fmtNum(r.qty, 1),
                fmtNum(r.priceU),
                fmtNum(r.total),
                sanitizePdfText(r.status),
                r.readiness,
                sanitizePdfText(r.dueDate),
            ]),
            [
                '',
                `TOTAL GENERAL (${data.rows.length} references)`,
                '',
                '',
                fmtNum(data.totalQty, 1),
                '',
                fmtNum(data.totalCost),
                `${data.readyItems} pretes / ${data.pendingItems} manq.`,
                `${data.readinessPct.toFixed(1)}%`,
                '',
            ],
        ],
        theme: 'grid',
        styles: {
            fontSize: 7,
            cellPadding: 1.4,
            textColor: [30, 41, 59],
            lineColor: [226, 232, 240],
            overflow: 'linebreak',
            valign: 'middle',
        },
        headStyles: { fillColor: accent, textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 7.2 },
        alternateRowStyles: { fillColor: [248, 250, 252] },
        columnStyles: {
            0: { cellWidth: 16, halign: 'center' },
            1: { cellWidth: 74 },
            2: { cellWidth: 14, halign: 'center' },
            3: { cellWidth: 10, halign: 'center' },
            4: { cellWidth: 14, halign: 'right' },
            5: { cellWidth: 20, halign: 'right' },
            6: { cellWidth: 26, halign: 'right', fontStyle: 'bold' },
            7: { cellWidth: 38 },
            8: { cellWidth: 28, halign: 'center', fontStyle: 'bold' },
            9: { cellWidth: 29, halign: 'center' },
        },
        didParseCell: hook => {
            if (hook.section === 'body') {
                if (hook.row.index === data.rows.length) {
                    hook.cell.styles.fillColor = [226, 232, 240];
                    hook.cell.styles.fontStyle = 'bold';
                    hook.cell.styles.textColor = [15, 23, 42];
                } else if (hook.column.index === 8) {
                    if (hook.cell.raw === 'PRET') {
                        hook.cell.styles.fillColor = [220, 252, 231];
                        hook.cell.styles.textColor = [5, 150, 105];
                    } else {
                        hook.cell.styles.fillColor = [254, 226, 226];
                        hook.cell.styles.textColor = [185, 28, 28];
                    }
                }
            }
        },
    });
}

function appendCostSection(
    doc: jsPDF,
    tasks: SchedulingTaskData[],
    pdrItems: PDRItem[],
    scaffoldingRecords: ScaffoldingRecord[],
    handlingRecords: HandlingRecord[],
    includeUnlinked = true,
    customKpis: CustomKpiSummary[] = [],
    filterSummary?: string,
    startOnCurrentPage = false
): void {
    const data = buildCostReportData(tasks, pdrItems, scaffoldingRecords, handlingRecords, includeUnlinked, customKpis);
    const accent = ACCENTS.cost;
    const topCompany = data.byCompany[0];

    // ── PAGE 2: SYNTHESE BUDGETAIRE, COURBE S & PARETO ──
    if (!startOnCurrentPage) doc.addPage();
    let y = addSectionHeader(
        doc,
        'CONTROLE BUDGETAIRE & ANALYSE DES COUTS',
        filterSummary
            ? `Synthese financiere consolidee  |  Filtres : ${filterSummary}`
            : `Consolidation directe (DATA + PDR + Echafaudage + Manutention)  |  ${data.pricedTaskCount} / ${data.taskCount} taches chiffrees`,
        accent
    );

    y = drawKpiRow(doc, [
        { label: 'Budget Total', value: fmtMAD(data.totalBudget), sub: `${data.pricedTaskCount} / ${data.taskCount} taches chiffrees`, accent: [15, 118, 110] },
        { label: 'Execution (DATA)', value: fmtMAD(data.dataCost), sub: `${(data.totalBudget > 0 ? (data.dataCost / data.totalBudget) * 100 : 0).toFixed(1)}% du budget`, accent: [37, 99, 235] },
        { label: 'PDR (Pieces)', value: fmtMAD(data.pdrCost), sub: `${(data.totalBudget > 0 ? (data.pdrCost / data.totalBudget) * 100 : 0).toFixed(1)}% du budget`, accent: [217, 119, 6] },
        { label: 'Echafaudage', value: fmtMAD(data.scaffoldingCost), sub: `${(data.totalBudget > 0 ? (data.scaffoldingCost / data.totalBudget) * 100 : 0).toFixed(1)}% du budget`, accent: [124, 58, 237] },
        { label: 'Manutention', value: fmtMAD(data.handlingCost), sub: `${(data.totalBudget > 0 ? (data.handlingCost / data.totalBudget) * 100 : 0).toFixed(1)}% du budget`, accent: [8, 145, 178] },
    ], y);

    // Executive Budget Alerts Strip
    const alerts: string[] = [];
    if (data.paretoTop2Pct > 0) alerts.push(`Pareto : Top 2 taches = ${data.paretoTop2Pct.toFixed(0)}% du budget`);
    if (topCompany) alerts.push(`Top Prestataire : ${sanitizePdfText(topCompany.label)} (${fmtMAD(topCompany.value)})`);
    if (data.unpricedTaskCount > 0) alerts.push(`${data.unpricedTaskCount} tache(s) a 0 MAD (non chiffrees)`);

    doc.setFillColor(240, 253, 250);
    doc.setDrawColor(153, 246, 228);
    doc.roundedRect(14, y, 269, 9, 2, 2, 'FD');
    doc.setFillColor(15, 118, 110);
    doc.rect(14, y, 2.5, 9, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.4);
    doc.setTextColor(15, 118, 110);
    doc.text('POINTS D\'ATTENTION :', 19, y + 5.7);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(30, 41, 59);
    doc.text(sanitizePdfText(alerts.join('   |   ')), 53, y + 5.7, { maxWidth: 226 });
    y += 12;

    // Row 1 Charts: Budget S-Curve (left) + Consolidated Company Budget (right)
    const sCurveImg =
        data.sCurve.labels.length > 1
            ? renderLineChartPNG(
                  'Courbe S Budgetaire Cumulee (MAD)',
                  data.sCurve.labels,
                  [{ name: 'Budget Cumule (MAD)', values: data.sCurve.planned, color: '#0F766E' }],
                  { height: 220 }
              )
            : renderDonutChartPNG(
                  'Repartition des 4 Postes de Cout',
                  data.pillars,
                  { centerLabel: fmtMAD(data.totalBudget), valueFormatter: v => fmtMAD(v), height: 220 }
              );

    const compImg = renderHorizontalBarChartPNG(
        'Budget Consolide par Prestataire / Entreprise (MAD)',
        data.byCompany,
        { valueFormatter: v => fmtMAD(v), maxBars: 7, height: 220 }
    );
    doc.addImage(sCurveImg, 'PNG', 14, y, 132, 57, undefined, 'FAST');
    doc.addImage(compImg, 'PNG', 151, y, 132, 57, undefined, 'FAST');
    y += 60;

    // Row 2 Charts: Top 5 Costliest Tasks Pareto (left) + 4-Pillar Donut (right)
    const paretoImg = renderHorizontalBarChartPNG(
        'Top Taches les Plus Couteuses — Pareto (MAD)',
        data.topTasks,
        { valueFormatter: v => fmtMAD(v), maxBars: 5, height: 210 }
    );
    const donutImg = renderDonutChartPNG(
        'Repartition des 4 Postes de Cout',
        data.pillars,
        { centerLabel: fmtMAD(data.totalBudget), valueFormatter: v => fmtMAD(v), height: 210 }
    );
    doc.addImage(paretoImg, 'PNG', 14, y, 132, 56, undefined, 'FAST');
    doc.addImage(donutImg, 'PNG', 151, y, 132, 56, undefined, 'FAST');

    // ── PAGE 3: JOURNAL CONSOLIDE DES TRANSACTIONS (WRAPPED + PART % + LIGNE TOTAL!) ──
    doc.addPage();
    y = addSectionHeader(
        doc,
        'JOURNAL CONSOLIDE DES TRANSACTIONS BUDGETAIRES',
        `${data.transactions.length} lignes (triees par cout decroissant)  |  Total : ${fmtMAD(data.totalBudget)}`,
        accent
    );
    autoTable(doc, {
        startY: y,
        margin: { left: 14, right: 14, bottom: 13 },
        head: [['OT', 'Intitule de la Tache', 'Entreprise', 'DATA', 'PDR', 'Echaf.', 'Manut.', 'Total (MAD)', 'Part']],
        body: [
            ...data.transactions.map(r => [
                sanitizePdfText(r.ot),
                sanitizePdfText(r.task),
                sanitizePdfText(r.company),
                fmtNum(r.dataCost),
                fmtNum(r.pdrCost),
                fmtNum(r.scaffCost),
                fmtNum(r.handCost),
                fmtNum(r.total),
                `${r.pct.toFixed(1)}%`,
            ]),
            [
                '',
                `TOTAL CONSOLIDE (${data.transactions.length} taches)`,
                '',
                fmtNum(data.dataCost),
                fmtNum(data.pdrCost),
                fmtNum(data.scaffoldingCost),
                fmtNum(data.handlingCost),
                fmtNum(data.totalBudget),
                '100.0%',
            ],
        ],
        theme: 'grid',
        styles: {
            fontSize: 7,
            cellPadding: 1.4,
            textColor: [30, 41, 59],
            lineColor: [226, 232, 240],
            overflow: 'linebreak',
            valign: 'middle',
        },
        headStyles: { fillColor: accent, textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 7.2 },
        alternateRowStyles: { fillColor: [248, 250, 252] },
        columnStyles: {
            0: { cellWidth: 16, halign: 'center' },
            1: { cellWidth: 93 },
            2: { cellWidth: 32 },
            3: { cellWidth: 20, halign: 'right' },
            4: { cellWidth: 24, halign: 'right' },
            5: { cellWidth: 18, halign: 'right' },
            6: { cellWidth: 18, halign: 'right' },
            7: { cellWidth: 30, halign: 'right', fontStyle: 'bold' },
            8: { cellWidth: 18, halign: 'right', fontStyle: 'bold' },
        },
        didParseCell: hook => {
            if (hook.section === 'body' && hook.row.index === data.transactions.length) {
                hook.cell.styles.fillColor = [226, 232, 240];
                hook.cell.styles.fontStyle = 'bold';
                hook.cell.styles.textColor = [15, 23, 42];
            }
        },
    });
}

function appendReadinessSection(doc: jsPDF, tasks: SchedulingTaskData[], pdrItems: PDRItem[], filterSummary?: string, startOnCurrentPage = false): void {
    const data = buildReadinessReportData(tasks, pdrItems);
    const accent = ACCENTS.readiness;
    const activeCategories = data.categories.filter(c => c.isApplicable);

    // ── PAGE 2: SYNTHESE GLOBALE & VRAIE COURBE S TEMPORELLE (FIT ON 1 PAGE!) ──
    if (!startOnCurrentPage) doc.addPage();
    let y = addSectionHeader(
        doc,
        'ETAT DE PREPARATION & READINESS',
        filterSummary
            ? `Verdict : ${data.decisionStatus}  |  Demarrage : ${data.startDateLabel} (${data.tMinusLabel})  |  Filtres : ${filterSummary}`
            : `Verdict : ${data.decisionStatus}  |  Demarrage : ${data.startDateLabel}${data.tMinusLabel ? ` (${data.tMinusLabel})` : ''}  |  ${activeCategories.length} module(s) actif(s)`,
        data.decisionColor
    );

    y = drawKpiRow(doc, [
        {
            label: `Verdict : ${data.decisionStatus}`,
            value: `${data.globalPct.toFixed(1)}%`,
            sub: `${data.totalReady} / ${data.totalRequired} elements prets`,
            accent: data.decisionColor,
        },
        {
            label: 'Prerequis Valides',
            value: fmtNum(data.totalReady),
            sub: `${activeCategories.length} module(s) actif(s)`,
            accent: [5, 150, 105],
        },
        {
            label: 'Points Bloquants',
            value: fmtNum(data.totalPending),
            sub: 'Actions a lever avant arret',
            accent: [220, 38, 38],
        },
        {
            label: 'Urgences Demarrage 48h',
            value: fmtNum(data.urgentBlockersCount),
            sub: 'Critiques / Demarrage J1-J2',
            accent: [217, 119, 6],
        },
    ], y);

    // Left: Active Modules Readiness Bar Chart (NO fake 100% on 0/0!)
    const barSource = activeCategories.length > 0 ? activeCategories : data.categories;
    const barPctImg = renderHorizontalBarChartPNG(
        'Taux de Preparation par Module Actif (%)',
        barSource.map(c => ({ label: c.label, value: Math.round(c.pct), color: c.color })),
        { valueFormatter: v => `${v}%`, maxBars: 10, height: 245 }
    );
    // Right: TRUE Time-Based Cumulative S-Curve (Planifie vs Pret over real dates!)
    const lineImg = renderLineChartPNG(
        'Courbe S Globale (Cumul Planifie vs Pret)',
        data.timeSCurve.labels,
        [
            { name: 'Planifie', values: data.timeSCurve.planned, color: '#DC2626' },
            { name: 'Pret', values: data.timeSCurve.ready, color: '#059669' },
        ],
        { height: 245 }
    );
    doc.addImage(barPctImg, 'PNG', 14, y, 132, 66, undefined, 'FAST');
    doc.addImage(lineImg, 'PNG', 151, y, 132, 66, undefined, 'FAST');
    y += 70;

    // Compact summary table — fits ALL categories cleanly on Page 2 (zero orphan overflow to Page 3!)
    autoTable(doc, {
        startY: y,
        margin: { left: 14, right: 14, bottom: 13 },
        head: [['Categorie / Permis', 'Requis', 'Pret / Valide', 'En Attente', 'Urgences 48h', 'Taux (%)']],
        body: data.categories.map(c => [
            sanitizePdfText(c.label),
            fmtNum(c.required),
            fmtNum(c.ready),
            fmtNum(c.pending),
            c.isApplicable ? fmtNum(c.urgentPending) : '-',
            c.isApplicable ? `${c.pct.toFixed(1)}%` : 'N/A',
        ]),
        theme: 'grid',
        styles: { fontSize: 7.5, cellPadding: 1.5, textColor: [30, 41, 59], lineColor: [226, 232, 240] },
        headStyles: { fillColor: accent, textColor: [255, 255, 255], fontStyle: 'bold' },
        alternateRowStyles: { fillColor: [248, 250, 252] },
        columnStyles: {
            0: { cellWidth: 115 },
            1: { halign: 'right', cellWidth: 28 },
            2: { halign: 'right', cellWidth: 32 },
            3: { halign: 'right', cellWidth: 30 },
            4: { halign: 'right', cellWidth: 32 },
            5: { halign: 'right', fontStyle: 'bold', cellWidth: 32 },
        },
        didParseCell: hook => {
            if (hook.section === 'body' && hook.column.index === 5) {
                const raw = String(hook.cell.raw || '');
                if (raw === 'N/A') hook.cell.styles.textColor = [148, 163, 184];
                else if (parseFloat(raw) >= 95) hook.cell.styles.textColor = [5, 150, 105];
                else if (parseFloat(raw) < 50) hook.cell.styles.textColor = [220, 38, 38];
                else hook.cell.styles.textColor = [217, 119, 6];
            }
        },
    });

    // ── PAGE 3: RESPONSABILITE PAR DISCIPLINE, MATURITE PDR & COURBES S PAR MODULE ──
    if (data.byDiscipline.length > 0 || data.pdrByStatus.length > 0 || data.moduleSCurves.length > 0) {
        doc.addPage();
        let y3 = addSectionHeader(
            doc,
            'ANALYSE PAR DISCIPLINE, MATURITE PDR & COURBES S PAR MODULE',
            'Responsabilites par corps de metier, suivi achats PDR et trajectoires individuelles',
            [37, 99, 235]
        );

        const topRowStartY = y3;
        // Left: Discipline Responsibility Table
        if (data.byDiscipline.length > 0) {
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(9);
            doc.setTextColor(30, 41, 59);
            doc.text('Readiness par Discipline (Qui doit agir ?)', 14, topRowStartY + 3);

            autoTable(doc, {
                startY: topRowStartY + 6,
                margin: { left: 14, right: 151, bottom: 14 },
                head: [['Discipline', 'Requis', 'Prets', 'Manq.', 'Taux']],
                body: data.byDiscipline.slice(0, 8).map(d => [
                    sanitizePdfText(d.discipline),
                    fmtNum(d.required),
                    fmtNum(d.ready),
                    fmtNum(d.pending),
                    `${d.pct.toFixed(0)}%`,
                ]),
                theme: 'grid',
                styles: { fontSize: 7.5, cellPadding: 1.8, textColor: [30, 41, 59], lineColor: [226, 232, 240] },
                headStyles: { fillColor: [37, 99, 235], textColor: [255, 255, 255], fontStyle: 'bold' },
                alternateRowStyles: { fillColor: [248, 250, 252] },
                columnStyles: {
                    1: { halign: 'right' },
                    2: { halign: 'right' },
                    3: { halign: 'right', fontStyle: 'bold', textColor: [220, 38, 38] },
                    4: { halign: 'right', fontStyle: 'bold' },
                },
            });
        }

        // Right: PDR Procurement Status Breakdown Bar Chart
        if (data.pdrByStatus.length > 0) {
            const pdrImg = renderHorizontalBarChartPNG(
                'Ventilation des PDR Manquantes par Statut d\'Achat',
                data.pdrByStatus,
                { maxBars: 7, height: 220 }
            );
            doc.addImage(pdrImg, 'PNG', 151, topRowStartY, 132, 62, undefined, 'FAST');
        }

        const modStartY = Math.max(topRowStartY + 68, ((doc as any).lastAutoTable?.finalY || topRowStartY + 62) + 8);
        const topModules = data.moduleSCurves.slice(0, 4);
        if (topModules.length > 0 && modStartY < 165) {
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(9);
            doc.setTextColor(30, 41, 59);
            doc.text('Courbes S Individuelles des Modules Actifs (Planifie vs Pret)', 14, modStartY);

            const cols = topModules.length >= 2 ? 2 : 1;
            const boxW = cols === 2 ? 132 : 269;
            const boxH = topModules.length > 2 ? 43 : 58;
            topModules.forEach((mod, idx) => {
                const col = idx % cols;
                const row = Math.floor(idx / cols);
                const bx = 14 + col * 137;
                const by = modStartY + 4 + row * (boxH + 4);
                const mImg = renderLineChartPNG(
                    `${sanitizePdfText(mod.label)} (${mod.ready}/${mod.required} - ${mod.pct.toFixed(0)}%)`,
                    mod.labels,
                    [
                        { name: 'Planifie', values: mod.planned, color: '#DC2626' },
                        { name: 'Pret', values: mod.readySeries, color: mod.color },
                    ],
                    { height: 175 }
                );
                doc.addImage(mImg, 'PNG', bx, by, boxW, boxH, undefined, 'FAST');
            });
        }
    }

    // ── PAGE 4: PLAN D'ACTION & POINTS BLOQUANTS TRIES PAR URGENCE (ZERO TEXTE COUPE!) ──
    if (data.blockingItems.length > 0) {
        doc.addPage();
        y = addSectionHeader(
            doc,
            'PLAN D\'ACTION & POINTS BLOQUANTS (TRIES PAR URGENCE)',
            `${data.blockingItems.length} actions a lever avant demarrage  |  ${data.urgentBlockersCount} urgence(s) demarrage 48h`,
            [220, 38, 38]
        );
        autoTable(doc, {
            startY: y,
            margin: { left: 14, right: 14, bottom: 13 },
            head: [['Priorite', 'Categorie', 'OT', 'Tache / Piece', 'Equipement', 'Discipline / Statut', 'Echeance', 'Etat']],
            body: data.blockingItems.slice(0, 200).map(b => [
                b.isUrgent48h ? 'URGENT 48H' : 'BLOQUANT',
                sanitizePdfText(b.category),
                sanitizePdfText(b.ot),
                sanitizePdfText(b.task),
                sanitizePdfText(b.equipment),
                sanitizePdfText(b.discipline),
                sanitizePdfText(b.startDate),
                b.status,
            ]),
            theme: 'grid',
            styles: {
                fontSize: 7,
                cellPadding: 1.4,
                textColor: [30, 41, 59],
                lineColor: [226, 232, 240],
                overflow: 'linebreak',
                valign: 'middle',
            },
            headStyles: { fillColor: [220, 38, 38], textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 7.2 },
            alternateRowStyles: { fillColor: [254, 242, 242] },
            columnStyles: {
                0: { cellWidth: 22, fontStyle: 'bold', halign: 'center' },
                1: { cellWidth: 32 },
                2: { cellWidth: 16, halign: 'center' },
                3: { cellWidth: 74 },
                4: { cellWidth: 34 },
                5: { cellWidth: 36 },
                6: { cellWidth: 27, halign: 'center' },
                7: { cellWidth: 28, halign: 'center', fontStyle: 'bold' },
            },
            didParseCell: hook => {
                if (hook.section === 'body' && hook.column.index === 0) {
                    if (hook.cell.raw === 'URGENT 48H') {
                        hook.cell.styles.fillColor = [254, 226, 226];
                        hook.cell.styles.textColor = [185, 28, 28];
                    } else {
                        hook.cell.styles.textColor = [100, 116, 139];
                    }
                }
            },
        });
    }
}

function appendDashboardSection(doc: jsPDF, tasks: SchedulingTaskData[], shutdownParams?: ShutdownParams | null, startOnCurrentPage = false): void {
    const data = buildDashboardReportData(tasks, shutdownParams);
    const accent = ACCENTS.dashboard;
    const topDisc = data.byDiscipline[0];

    // ── PAGE 2: VUE EXECUTIVE 360° & POINTS D'ATTENTION DIRECTION ──
    if (!startOnCurrentPage) doc.addPage();
    let y = addSectionHeader(
        doc,
        'TABLEAU DE BORD OPERATIONNEL (SYNTHESE 360)',
        `Fenetre : ${data.shutdownStartLabel} -> ${data.shutdownEndLabel} (${data.shutdownDurationDays.toFixed(1)} j / ${data.shutdownDurationHours.toFixed(0)} h)  |  ${data.teamsCount} equipes actives`,
        accent
    );

    y = drawKpiRow(doc, [
        {
            label: 'Taches & Avancement',
            value: `${data.scheduledPct.toFixed(1)}%`,
            sub: `${data.scheduledCount} / ${data.totalTasks} OT (${data.unscheduledCount} restante(s))`,
            accent: [5, 150, 105],
        },
        {
            label: 'Fenetre Arret',
            value: `${data.shutdownDurationDays.toFixed(1)} j`,
            sub: `${data.shutdownDurationHours.toFixed(0)} h (${data.shutdownStartLabel} -> ${data.shutdownEndLabel})`,
            accent: [225, 29, 72],
        },
        {
            label: 'Charge Totale',
            value: `${fmtNum(data.totalManHours, 0)} H-H`,
            sub: topDisc ? `Top: ${sanitizePdfText(topDisc.discipline)} (${topDisc.hhSharePct.toFixed(0)}%)` : 'Charge cumulee',
            accent: [217, 119, 6],
        },
        {
            label: 'Pic Simultane & Equipes',
            value: `${data.peakSimultaneousMp} pers.`,
            sub: `${data.teamsCount} eq. | Mobilise J+N: ${data.totalMobilizedMp} p.`,
            accent: [124, 58, 237],
        },
        {
            label: 'Risque HSE (THR)',
            value: `${fmtNum(data.highRiskCount)} (${data.highRiskPct.toFixed(0)}%)`,
            sub: `${data.permitsSummary.reduce((s, p) => s + p.required, 0)} permis speciaux`,
            accent: [220, 38, 38],
        },
    ], y);

    // Executive Attention Banner (Auto-detected Alerts)
    const alertItems: string[] = [];
    if (data.unscheduledCount > 0) alertItems.push(`${data.unscheduledCount} tache(s) restent a ordonnancer`);
    else alertItems.push('100% des taches ordonnancees');
    if (data.highRiskCount > 0) alertItems.push(`${data.highRiskCount} taches Haut Risque (${data.highRiskPct.toFixed(0)}%)`);
    if (data.peakSimultaneousMp > 0) alertItems.push(`Pic simultane : ${data.peakSimultaneousMp} pers.${data.peakDayLabel ? ` (${sanitizePdfText(data.peakDayLabel)})` : ''}`);
    if (topDisc) alertItems.push(`${sanitizePdfText(topDisc.discipline)} concentre ${topDisc.hhSharePct.toFixed(0)}% de la charge H-H`);

    doc.setFillColor(241, 245, 249);
    doc.setDrawColor(203, 213, 225);
    doc.roundedRect(14, y, 269, 9.5, 2, 2, 'FD');
    doc.setFillColor(37, 99, 235);
    doc.rect(14, y, 2.5, 9.5, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(30, 58, 138);
    doc.text('POINTS D\'ATTENTION :', 19, y + 6);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(30, 41, 59);
    doc.text(sanitizePdfText(alertItems.join('   |   ')), 53, y + 6, { maxWidth: 226 });
    y += 13;

    // 4 Non-Redundant Executive Charts (2x2 Grid)
    const hhImg = renderHorizontalBarChartPNG(
        'Charge (Heures-Homme) par Discipline',
        data.byDiscipline.map(d => ({ label: d.discipline, value: Math.round(d.manHours) })),
        { valueFormatter: v => `${fmtNum(v)} H-H`, maxBars: 8, height: 220 }
    );
    const advImg = renderHorizontalBarChartPNG(
        'Avancement Planning (%) par Discipline',
        data.byDiscipline.map(d => ({
            label: d.discipline,
            value: Math.round(d.advPct),
            color: d.advPct >= 100 ? '#059669' : '#D97706',
        })),
        { valueFormatter: v => `${v}%`, maxBars: 8, height: 220 }
    );
    doc.addImage(hhImg, 'PNG', 14, y, 132, 56, undefined, 'FAST');
    doc.addImage(advImg, 'PNG', 151, y, 132, 56, undefined, 'FAST');
    y += 59;

    const tasksDonutImg = renderDonutChartPNG(
        'Repartition des Taches par Discipline',
        data.byDiscipline.map((d, i) => ({
            label: d.discipline,
            value: d.count,
            pct: d.pct,
            color: ['#0F766E', '#2563EB', '#D97706', '#7C3AED', '#DC2626', '#0891B2'][i % 6],
        })),
        { centerLabel: `${data.totalTasks} OT`, height: 210 }
    );
    const hseImg = data.hseMatrix.length > 0
        ? renderHorizontalBarChartPNG(
            'Matrice HSE & Permis de Travail (Volume)',
            data.hseMatrix,
            { maxBars: 7, height: 210 }
        )
        : renderDonutChartPNG('Type de Maintenance', data.byMaintenanceType, { height: 210 });
    doc.addImage(tasksDonutImg, 'PNG', 14, y, 132, 56, undefined, 'FAST');
    doc.addImage(hseImg, 'PNG', 151, y, 132, 56, undefined, 'FAST');

    // ── PAGE 3: CHARGE, EQUIPES REELLES, DUREES & SYNTHESE COMPLETE ──
    doc.addPage();
    y = addSectionHeader(
        doc,
        'CHARGE, EQUIPES REELLES, DUREES & SYNTHESE PAR DISCIPLINE',
        `Total Mobilise J+N : ${data.totalMobilizedMp} pers. (${data.teamsCount} eq.)  |  Nature : ${data.prevCount} Preventive / ${data.corrCount} Corrective`,
        accent
    );

    const durImg = renderHorizontalBarChartPNG(
        'Duree Cumulee (h) par Discipline',
        data.byDiscipline.map(d => ({ label: d.discipline, value: Math.round(d.durationH), color: '#0284C7' })),
        { valueFormatter: v => `${fmtNum(v)} h`, maxBars: 8, height: 205 }
    );
    const teamSzImg = data.teamsBySize.length > 0
        ? renderHorizontalBarChartPNG(
            `Repartition des ${data.teamsCount} Equipes par Taille`,
            data.teamsBySize,
            { valueFormatter: v => `${v} eq.`, maxBars: 6, height: 205 }
        )
        : renderDonutChartPNG('Type de Maintenance', data.byMaintenanceType, { height: 205 });

    doc.addImage(durImg, 'PNG', 14, y, 132, 54, undefined, 'FAST');
    doc.addImage(teamSzImg, 'PNG', 151, y, 132, 54, undefined, 'FAST');
    y += 58;

    // Full Discipline Summary Table + TOTAL row
    autoTable(doc, {
        startY: y,
        margin: { left: 14, right: 14, bottom: 14 },
        head: [['Discipline', 'Taches', 'Planif.', 'Avanc.', 'Duree (h)', 'Heures-Homme', 'Part H-H', 'Equipes', 'Mobilise']],
        body: [
            ...data.byDiscipline.map(d => [
                sanitizePdfText(d.discipline),
                fmtNum(d.count),
                fmtNum(d.scheduled),
                `${d.advPct.toFixed(1)}%`,
                fmtNum(d.durationH, 1),
                fmtNum(d.manHours, 0),
                `${d.hhSharePct.toFixed(1)}%`,
                fmtNum(d.teamsCount),
                `${fmtNum(d.mobilizedMp)} p.`,
            ]),
            [
                'TOTAL ARRET',
                fmtNum(data.totalTasks),
                fmtNum(data.scheduledCount),
                `${data.scheduledPct.toFixed(1)}%`,
                fmtNum(data.totalDurationHours, 1),
                fmtNum(data.totalManHours, 0),
                '100.0%',
                fmtNum(data.teamsCount),
                `${fmtNum(data.totalMobilizedMp)} p.`,
            ],
        ],
        theme: 'grid',
        styles: { fontSize: 7.5, cellPadding: 1.6, textColor: [30, 41, 59], lineColor: [226, 232, 240] },
        headStyles: { fillColor: accent, textColor: [255, 255, 255], fontStyle: 'bold' },
        alternateRowStyles: { fillColor: [248, 250, 252] },
        columnStyles: {
            1: { halign: 'right' },
            2: { halign: 'right' },
            3: { halign: 'right', fontStyle: 'bold' },
            4: { halign: 'right' },
            5: { halign: 'right', fontStyle: 'bold' },
            6: { halign: 'right' },
            7: { halign: 'right' },
            8: { halign: 'right' },
        },
        didParseCell: hook => {
            if (hook.section === 'body' && hook.row.index === data.byDiscipline.length) {
                hook.cell.styles.fillColor = [226, 232, 240];
                hook.cell.styles.fontStyle = 'bold';
                hook.cell.styles.textColor = [15, 23, 42];
            }
        },
    });

    const afterDiscY = ((doc as any).lastAutoTable?.finalY || y + 40) + 6;
    if (data.permitsSummary.length > 0 && afterDiscY < 168) {
        autoTable(doc, {
            startY: afterDiscY,
            margin: { left: 14, right: 14, bottom: 13 },
            head: [['Type de Permis HSE', 'Taches Requises', 'Valides (Pret)', 'En Attente', 'Readiness (%)']],
            body: data.permitsSummary.map(p => [
                sanitizePdfText(p.name),
                fmtNum(p.required),
                fmtNum(p.ready),
                fmtNum(p.required - p.ready),
                `${p.pct.toFixed(1)}%`,
            ]),
            theme: 'grid',
            styles: { fontSize: 7.5, cellPadding: 1.6, textColor: [30, 41, 59], lineColor: [226, 232, 240] },
            headStyles: { fillColor: [15, 118, 110], textColor: [255, 255, 255], fontStyle: 'bold' },
            alternateRowStyles: { fillColor: [248, 250, 252] },
            columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' }, 4: { halign: 'right', fontStyle: 'bold' } },
        });
    }

    // ── PAGE 4: REGISTRE OPERATIONNEL (TACHES EN ATTENTE & HAUT RISQUE THR) ──
    if (data.unscheduledTasks.length > 0 || data.highRiskTasks.length > 0) {
        doc.addPage();
        let y4 = addSectionHeader(
            doc,
            'REGISTRE OPERATIONNEL : TACHES EN ATTENTE & HAUT RISQUE (THR)',
            `${data.unscheduledTasks.length} tache(s) a ordonnancer  |  ${data.highRiskTasks.length} tache(s) Haut Risque (THR)`,
            [220, 38, 38]
        );

        if (data.unscheduledTasks.length > 0) {
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(8.5);
            doc.setTextColor(180, 83, 9);
            doc.text(`1. TACHES RESTANTES A ORDONNANCER (${data.unscheduledTasks.length})`, 14, y4 + 2);
            autoTable(doc, {
                startY: y4 + 5,
                margin: { left: 14, right: 14, bottom: 13 },
                head: [['OT', 'Intitule de la Tache', 'Discipline', 'Equipement', 'Duree', 'Eff.', 'H-H']],
                body: data.unscheduledTasks.slice(0, 30).map(t => [
                    sanitizePdfText(t.ot),
                    sanitizePdfText(t.title),
                    sanitizePdfText(t.discipline),
                    sanitizePdfText(t.equipment),
                    `${t.durationH.toFixed(0)} h`,
                    `${t.manpower} p.`,
                    fmtNum(t.manHours, 0),
                ]),
                theme: 'grid',
                styles: { fontSize: 7.2, cellPadding: 1.5, textColor: [30, 41, 59], lineColor: [226, 232, 240], overflow: 'linebreak' },
                headStyles: { fillColor: [217, 119, 6], textColor: [255, 255, 255], fontStyle: 'bold' },
                alternateRowStyles: { fillColor: [255, 251, 235] },
                columnStyles: {
                    0: { cellWidth: 20, halign: 'center' },
                    1: { cellWidth: 112 },
                    2: { cellWidth: 36 },
                    3: { cellWidth: 48 },
                    4: { cellWidth: 18, halign: 'right' },
                    5: { cellWidth: 16, halign: 'right' },
                    6: { cellWidth: 19, halign: 'right', fontStyle: 'bold' },
                },
            });
            y4 = ((doc as any).lastAutoTable?.finalY || y4 + 24) + 8;
        }

        if (data.highRiskTasks.length > 0) {
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(8.5);
            doc.setTextColor(185, 28, 28);
            doc.text(`2. REGISTRE DES TACHES HAUT RISQUE - THR (${data.highRiskTasks.length})`, 14, y4 + 2);
            autoTable(doc, {
                startY: y4 + 5,
                margin: { left: 14, right: 14, bottom: 13 },
                head: [['OT', 'Intitule de la Tache', 'Discipline', 'Debut', 'Equipe', 'Eff.', 'H-H', 'Permis Requis']],
                body: data.highRiskTasks.slice(0, 80).map(t => [
                    sanitizePdfText(t.ot),
                    sanitizePdfText(t.title),
                    sanitizePdfText(t.discipline),
                    sanitizePdfText(t.startDate),
                    sanitizePdfText(t.team),
                    `${t.manpower}p`,
                    fmtNum(t.manHours, 0),
                    sanitizePdfText(t.permits),
                ]),
                theme: 'grid',
                styles: { fontSize: 7, cellPadding: 1.4, textColor: [30, 41, 59], lineColor: [226, 232, 240], overflow: 'linebreak' },
                headStyles: { fillColor: [220, 38, 38], textColor: [255, 255, 255], fontStyle: 'bold' },
                alternateRowStyles: { fillColor: [254, 242, 242] },
                columnStyles: {
                    0: { cellWidth: 17, halign: 'center' },
                    1: { cellWidth: 80 },
                    2: { cellWidth: 28 },
                    3: { cellWidth: 26, halign: 'center' },
                    4: { cellWidth: 24 },
                    5: { cellWidth: 14, halign: 'right' },
                    6: { cellWidth: 18, halign: 'right', fontStyle: 'bold' },
                    7: { cellWidth: 62 },
                },
            });
        }
    }
}

// ─── Public Export Functions ─────────────────────────────────────────────────

export async function exportPdrReportPDF(
    pdrItems: PDRItem[],
    opts: BaseReportOptions & { tasks?: SchedulingTaskData[] } = {}
): Promise<void> {
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4', compress: true });
    const data = buildPdrReportData(pdrItems, opts.tasks || []);

    drawProfessionalCoverPage(doc, {
        title: 'RAPPORT GESTION PDR',
        category: 'LOGISTIQUE PDR',
        subcategory: 'PIECES DE RECHANGE',
        description: 'Suivi de disponibilite, Courbe S approvisionnement, budget bloque et inventaire complet des pieces de rechange.',
        accentColor: ACCENTS.pdr,
        projectName: opts.projectName || 'Projet Arret Industriel',
        dateLabel: todayLabel(),
        docRef: `PLX-PDR-${fileDateSlug()}`,
        meta: [
            { label: 'REFERENCES PDR', value: `${fmtNum(data.totalItems)} (${data.readyItems} pretes / ${data.pendingItems} manq.)` },
            { label: 'DISPONIBILITE', value: `${data.readinessPct.toFixed(1)}%` },
            { label: 'BUDGET TOTAL PDR', value: fmtMAD(data.totalCost) },
            { label: 'BUDGET EN ATTENTE', value: fmtMAD(data.pendingCost) },
        ],
    });

    appendPdrSection(doc, pdrItems, opts.filterSummary, true, opts.tasks || []);
    addRunningHeadersAndFooters(doc, 'RAPPORT GESTION PDR', opts.projectName);
    doc.save(`Rapport_PDR_${fileDateSlug()}.pdf`);
}

export async function exportCostReportPDF(
    tasks: SchedulingTaskData[],
    pdrItems: PDRItem[],
    scaffoldingRecords: ScaffoldingRecord[],
    handlingRecords: HandlingRecord[],
    opts: BaseReportOptions & { includeUnlinked?: boolean; customKpis?: CustomKpiSummary[] } = {}
): Promise<void> {
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4', compress: true });
    const data = buildCostReportData(tasks, pdrItems, scaffoldingRecords, handlingRecords, opts.includeUnlinked ?? true, opts.customKpis || []);

    drawProfessionalCoverPage(doc, {
        title: 'RAPPORT CONTROLE DES COUTS',
        category: 'FINANCIAL COMMAND',
        subcategory: 'BUDGET & PERFORMANCE',
        description: 'Consolidation budgetaire directe (Execution DATA, PDR, Echafaudage, Manutention) et journal des transactions.',
        accentColor: ACCENTS.cost,
        projectName: opts.projectName || 'Projet Arret Industriel',
        dateLabel: todayLabel(),
        docRef: `PLX-COST-${fileDateSlug()}`,
        meta: [
            { label: 'BUDGET TOTAL', value: fmtMAD(data.totalBudget) },
            { label: 'TOP PRESTATAIRE', value: data.byCompany[0] ? `${sanitizePdfText(data.byCompany[0].label)} (${fmtMAD(data.byCompany[0].value)})` : 'N/A' },
            { label: 'TACHES CHIFFREES', value: `${data.pricedTaskCount} / ${data.taskCount} taches (${data.uniqueOtCount} OT)` },
            { label: 'CONCENTRATION PARETO', value: `Top 2 taches = ${data.paretoTop2Pct.toFixed(0)}% du budget` },
        ],
    });

    appendCostSection(doc, tasks, pdrItems, scaffoldingRecords, handlingRecords, opts.includeUnlinked ?? true, opts.customKpis || [], opts.filterSummary, true);
    addRunningHeadersAndFooters(doc, 'RAPPORT CONTROLE DES COUTS', opts.projectName);
    doc.save(`Rapport_Couts_${fileDateSlug()}.pdf`);
}

export async function exportReadinessReportPDF(
    tasks: SchedulingTaskData[],
    pdrItems: PDRItem[],
    opts: BaseReportOptions = {}
): Promise<void> {
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4', compress: true });
    const data = buildReadinessReportData(tasks, pdrItems);

    drawProfessionalCoverPage(doc, {
        title: 'RAPPORT READINESS & PREREQUIS',
        category: 'READINESS',
        subcategory: 'PREPARATION ARRET',
        description: 'Evaluation de la maturite des prerequis techniques, logistiques et permis HSE avant execution.',
        accentColor: ACCENTS.readiness,
        projectName: opts.projectName || 'Projet Arret Industriel',
        dateLabel: todayLabel(),
        docRef: `PLX-RDY-${fileDateSlug()}`,
        meta: [
            { label: 'VERDICT DIRECTION', value: data.decisionStatus },
            { label: 'SCORE GLOBAL', value: `${data.globalPct.toFixed(1)}% (${data.totalReady} / ${data.totalRequired})` },
            { label: 'POINTS BLOQUANTS', value: `${fmtNum(data.totalPending)} dont ${data.urgentBlockersCount} urgence(s) 48h` },
            { label: 'DEMARRAGE ARRET', value: `${data.startDateLabel}${data.tMinusLabel ? ` (${data.tMinusLabel})` : ''}` },
        ],
    });

    appendReadinessSection(doc, tasks, pdrItems, opts.filterSummary, true);
    addRunningHeadersAndFooters(doc, 'RAPPORT READINESS', opts.projectName);
    doc.save(`Rapport_Readiness_${fileDateSlug()}.pdf`);
}

export async function exportDashboardReportPDF(
    tasks: SchedulingTaskData[],
    shutdownParams?: ShutdownParams | null,
    opts: BaseReportOptions = {}
): Promise<void> {
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4', compress: true });
    const data = buildDashboardReportData(tasks, shutdownParams);

    drawProfessionalCoverPage(doc, {
        title: 'TABLEAU DE BORD DIRECTION',
        category: 'APERCU GLOBAL',
        subcategory: 'PILOTAGE OPERATIONNEL',
        description: 'Synthese executive des taches, charges Heures-Homme, disciplines, zones et exigences permis.',
        accentColor: ACCENTS.dashboard,
        projectName: opts.projectName || 'Projet Arret Industriel',
        dateLabel: todayLabel(),
        docRef: `PLX-DASH-${fileDateSlug()}`,
        meta: [
            { label: 'TACHES & AVANCEMENT', value: `${fmtNum(data.totalTasks)} OT (${data.scheduledPct.toFixed(1)}% - ${data.scheduledCount}/${data.totalTasks})` },
            { label: 'FENETRE ARRET', value: `${data.shutdownDurationDays.toFixed(1)} j (${data.shutdownDurationHours.toFixed(0)} h) | ${data.shutdownStartLabel} -> ${data.shutdownEndLabel}` },
            { label: 'CHARGE & EFFECTIFS', value: `${fmtNum(data.totalManHours, 0)} H-H | Pic ${data.peakSimultaneousMp} pers. (${data.teamsCount} eq.)` },
            { label: 'RISQUE HSE (THR)', value: `${data.highRiskCount} taches (${data.highRiskPct.toFixed(1)}%)` },
        ],
    });

    appendDashboardSection(doc, tasks, shutdownParams, true);
    addRunningHeadersAndFooters(doc, 'TABLEAU DE BORD', opts.projectName);
    doc.save(`Rapport_Tableau_de_Bord_${fileDateSlug()}.pdf`);
}

export async function exportGlobalExecutiveReportPDF(params: {
    tasks: SchedulingTaskData[];
    pdrItems: PDRItem[];
    scaffoldingRecords: ScaffoldingRecord[];
    handlingRecords: HandlingRecord[];
    shutdownParams?: ShutdownParams | null;
    projectName?: string;
}): Promise<void> {
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4', compress: true });
    const dash = buildDashboardReportData(params.tasks, params.shutdownParams);
    const rdy = buildReadinessReportData(params.tasks, params.pdrItems);
    const cost = buildCostReportData(params.tasks, params.pdrItems, params.scaffoldingRecords, params.handlingRecords, true);

    drawProfessionalCoverPage(doc, {
        title: 'RAPPORT EXECUTIF GLOBAL (4-EN-1)',
        category: 'DIRECTION ARRET',
        subcategory: 'SYNTHESE COMPLETE',
        description: 'Rapport consolide : Tableau de Bord Operationnel, Readiness, Gestion PDR et Controle Budgetaire.',
        accentColor: ACCENTS.global,
        projectName: params.projectName || 'Projet Arret Industriel',
        dateLabel: todayLabel(),
        docRef: `PLX-EXEC-${fileDateSlug()}`,
        meta: [
            { label: 'PERIMETRE', value: `${fmtNum(dash.totalTasks)} taches / ${dash.uniqueOts} OT` },
            { label: 'READINESS GLOBAL', value: `${rdy.globalPct.toFixed(1)}% (${rdy.totalPending} bloquants)` },
            { label: 'BUDGET TOTAL', value: fmtMAD(cost.totalBudget) },
            { label: 'MODULES INCLUS', value: 'Tableau de Bord + Readiness + PDR + Cout' },
        ],
    });

    appendDashboardSection(doc, params.tasks, params.shutdownParams, true);
    appendReadinessSection(doc, params.tasks, params.pdrItems);
    appendPdrSection(doc, params.pdrItems, undefined, false, params.tasks);
    appendCostSection(doc, params.tasks, params.pdrItems, params.scaffoldingRecords, params.handlingRecords, true);

    addRunningHeadersAndFooters(doc, 'RAPPORT EXECUTIF GLOBAL (4-EN-1)', params.projectName);
    doc.save(`Rapport_Global_Direction_${fileDateSlug()}.pdf`);
}

