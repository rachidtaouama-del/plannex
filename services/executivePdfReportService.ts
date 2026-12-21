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

function appendPdrSection(doc: jsPDF, pdrItems: PDRItem[], filterSummary?: string): void {
    const data = buildPdrReportData(pdrItems);
    const accent = ACCENTS.pdr;

    // Page 1: KPIs + Charts
    doc.addPage();
    let y = addSectionHeader(
        doc,
        'GESTION DES PIECES DE RECHANGE (PDR)',
        filterSummary ? `Synthese logistique & financiere  |  Filtres : ${filterSummary}` : 'Synthese logistique, disponibilite & budget PDR',
        accent
    );

    y = drawKpiRow(doc, [
        { label: 'Total References PDR', value: fmtNum(data.totalItems), sub: `${data.readyItems} prets / ${data.pendingItems} en attente`, accent: [217, 119, 6] },
        { label: 'Budget Total PDR', value: fmtMAD(data.totalCost), sub: 'Valorisation globale', accent: [15, 118, 110] },
        { label: 'Taux de Disponibilite', value: `${data.readinessPct.toFixed(1)}%`, sub: `${data.readyItems} / ${data.totalItems} prets`, accent: [5, 150, 105] },
        { label: 'Statuts Actifs', value: String(data.byStatus.length), sub: `${data.byType.length} types PDR`, accent: [37, 99, 235] },
    ], y);

    // Dynamic status cards row (up to 6 statuses)
    if (data.byStatus.length > 0) {
        y = drawKpiRow(
            doc,
            data.byStatus.slice(0, 6).map(s => ({
                label: s.status,
                value: `${s.count} pcs`,
                sub: `${fmtMAD(s.cost)} (${s.pct.toFixed(0)}%)`,
                accent: [100, 116, 139],
            })),
            y
        );
    }

    // Charts side by side
    const donutImg = renderDonutChartPNG(
        'Repartition par Statut (Quantite)',
        data.byStatus.map(s => ({ label: s.status, value: s.count, color: s.color })),
        { centerLabel: `${data.totalItems} pcs` }
    );
    const barImg = renderHorizontalBarChartPNG(
        'Budget PDR par Type (MAD)',
        data.byType.map(t => ({ label: t.type, value: t.cost, color: t.color })),
        { valueFormatter: v => fmtMAD(v), maxBars: 7 }
    );

    const chartW = 132;
    const chartH = 62;
    doc.addImage(donutImg, 'PNG', 14, y, chartW, chartH);
    doc.addImage(barImg, 'PNG', 151, y, chartW, chartH);
    y += chartH + 5;

    if (data.sCurve.labels.length > 1) {
        const lineImg = renderLineChartPNG(
            'Courbe en S - Evolution Cumulee PDR (Planifie vs Pret)',
            data.sCurve.labels,
            [
                { name: 'Planifie', values: data.sCurve.planned, color: '#2563EB' },
                { name: 'Pret / En Stock', values: data.sCurve.ready, color: '#059669' },
            ],
            { width: 880, height: 185 }
        );
        doc.addImage(lineImg, 'PNG', 14, y, 269, 46);
    }

    // Page 2+: Complete PDR Table
    doc.addPage();
    y = addSectionHeader(doc, 'INVENTAIRE DETAILLE DES PIECES DE RECHANGE (PDR)', `${data.rows.length} references au total`, accent);
    autoTable(doc, {
        startY: y,
        margin: { left: 14, right: 14, bottom: 16 },
        head: [['OT', 'Piece de Rechange', 'Type', 'Unite', 'Qte', 'Prix U', 'Total (MAD)', 'Statut', 'Readiness', 'Echeance']],
        body: data.rows.map(r => [
            sanitizePdfText(r.ot),
            sanitizePdfText(r.sparePart).slice(0, 42),
            sanitizePdfText(r.type),
            sanitizePdfText(r.unite),
            fmtNum(r.qty, 1),
            fmtNum(r.priceU),
            fmtNum(r.total),
            sanitizePdfText(r.status),
            r.readiness,
            sanitizePdfText(r.dueDate),
        ]),
        theme: 'grid',
        styles: { fontSize: 7.5, cellPadding: 2, textColor: [30, 41, 59], lineColor: [226, 232, 240] },
        headStyles: { fillColor: accent, textColor: [255, 255, 255], fontStyle: 'bold' },
        alternateRowStyles: { fillColor: [248, 250, 252] },
        columnStyles: {
            4: { halign: 'right' },
            5: { halign: 'right' },
            6: { halign: 'right', fontStyle: 'bold' },
            8: { halign: 'center', fontStyle: 'bold' },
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
    filterSummary?: string
): void {
    const data = buildCostReportData(tasks, pdrItems, scaffoldingRecords, handlingRecords, includeUnlinked, customKpis);
    const accent = ACCENTS.cost;

    doc.addPage();
    let y = addSectionHeader(
        doc,
        'CONTROLE BUDGETAIRE & ANALYSE DES COUTS',
        filterSummary ? `Synthese financiere directe  |  Filtres : ${filterSummary}` : 'Synthese budgetaire consolidee (DATA + PDR + Echafaudage + Manutention)',
        accent
    );

    y = drawKpiRow(doc, [
        { label: 'Budget Total', value: fmtMAD(data.totalBudget), sub: `${data.taskCount} taches / ${data.uniqueOtCount} OT`, accent: [15, 118, 110] },
        { label: 'Execution (DATA)', value: fmtMAD(data.dataCost), sub: `${(data.totalBudget > 0 ? (data.dataCost / data.totalBudget) * 100 : 0).toFixed(1)}% du budget`, accent: [37, 99, 235] },
        { label: 'PDR (Pieces)', value: fmtMAD(data.pdrCost), sub: `${(data.totalBudget > 0 ? (data.pdrCost / data.totalBudget) * 100 : 0).toFixed(1)}% du budget`, accent: [217, 119, 6] },
        { label: 'Echafaudage', value: fmtMAD(data.scaffoldingCost), sub: `${(data.totalBudget > 0 ? (data.scaffoldingCost / data.totalBudget) * 100 : 0).toFixed(1)}% du budget`, accent: [124, 58, 237] },
        { label: 'Manutention', value: fmtMAD(data.handlingCost), sub: `${(data.totalBudget > 0 ? (data.handlingCost / data.totalBudget) * 100 : 0).toFixed(1)}% du budget`, accent: [8, 145, 178] },
    ], y);

    if (data.customKpis.length > 0) {
        y = drawKpiRow(
            doc,
            data.customKpis.slice(0, 5).map(k => ({
                label: k.title,
                value: k.value,
                sub: k.subtext,
                accent: [79, 70, 229],
            })),
            y
        );
    }

    const donutImg = renderDonutChartPNG(
        'Repartition des 4 Postes de Cout',
        data.pillars,
        { centerLabel: fmtMAD(data.totalBudget), valueFormatter: v => fmtMAD(v) }
    );
    const famImg = renderHorizontalBarChartPNG(
        'Top Familles par Budget (MAD)',
        data.byFamily,
        { valueFormatter: v => fmtMAD(v), maxBars: 7 }
    );
    doc.addImage(donutImg, 'PNG', 14, y, 132, 62);
    doc.addImage(famImg, 'PNG', 151, y, 132, 62);
    y += 67;

    const compImg = renderHorizontalBarChartPNG(
        'Top Entreprises - Execution DATA (MAD)',
        data.byCompany,
        { valueFormatter: v => fmtMAD(v), maxBars: 6, height: 195 }
    );
    const zoneOrHandImg = data.byHandlingType.length > 0
        ? renderHorizontalBarChartPNG('Budget Manutention par Engin (MAD)', data.byHandlingType, { valueFormatter: v => fmtMAD(v), maxBars: 6, height: 195 })
        : renderHorizontalBarChartPNG('Budget par Zone (MAD)', data.byZone, { valueFormatter: v => fmtMAD(v), maxBars: 6, height: 195 });
    doc.addImage(compImg, 'PNG', 14, y, 132, 54);
    doc.addImage(zoneOrHandImg, 'PNG', 151, y, 132, 54);

    // Page 2+: Transactions Table
    doc.addPage();
    y = addSectionHeader(doc, 'JOURNAL DES TRANSACTIONS BUDGETAIRES', `${data.transactions.length} lignes (triees par cout decroissant)`, accent);
    autoTable(doc, {
        startY: y,
        margin: { left: 14, right: 14, bottom: 16 },
        head: [['OT', 'Tache', 'Entreprise', 'Unite', 'Qte', 'Prix U', 'DATA', 'PDR', 'Scaff', 'Manut', 'Total (MAD)']],
        body: data.transactions.map(r => [
            sanitizePdfText(r.ot),
            sanitizePdfText(r.task).slice(0, 38),
            sanitizePdfText(r.company).slice(0, 16),
            sanitizePdfText(r.unite),
            fmtNum(r.qty, 1),
            fmtNum(r.priceU),
            fmtNum(r.dataCost),
            fmtNum(r.pdrCost),
            fmtNum(r.scaffCost),
            fmtNum(r.handCost),
            fmtNum(r.total),
        ]),
        theme: 'grid',
        styles: { fontSize: 7.2, cellPadding: 1.8, textColor: [30, 41, 59], lineColor: [226, 232, 240] },
        headStyles: { fillColor: accent, textColor: [255, 255, 255], fontStyle: 'bold' },
        alternateRowStyles: { fillColor: [248, 250, 252] },
        columnStyles: {
            4: { halign: 'right' },
            5: { halign: 'right' },
            6: { halign: 'right' },
            7: { halign: 'right' },
            8: { halign: 'right' },
            9: { halign: 'right' },
            10: { halign: 'right', fontStyle: 'bold' },
        },
    });
}

function appendReadinessSection(doc: jsPDF, tasks: SchedulingTaskData[], pdrItems: PDRItem[], filterSummary?: string): void {
    const data = buildReadinessReportData(tasks, pdrItems);
    const accent = ACCENTS.readiness;

    doc.addPage();
    let y = addSectionHeader(
        doc,
        'ETAT DE PREPARATION & READINESS',
        filterSummary ? `Preparation prerequis & permis  |  Filtres : ${filterSummary}` : 'Preparation globale (Echafaudage, Manutention, PDR & Permis dynamiques)',
        accent
    );

    y = drawKpiRow(doc, [
        { label: 'Score Global Readiness', value: `${data.globalPct.toFixed(1)}%`, sub: `${data.totalReady} / ${data.totalRequired} prets`, accent: [5, 150, 105] },
        { label: 'Total Prerequis', value: fmtNum(data.totalRequired), sub: `${data.categories.length} categories suivies`, accent: [37, 99, 235] },
        { label: 'Prerequis Valides', value: fmtNum(data.totalReady), sub: 'Prets pour execution', accent: [15, 118, 110] },
        { label: 'Points Bloquants', value: fmtNum(data.totalPending), sub: 'Actions requises avant arret', accent: [220, 38, 38] },
    ], y);

    const barPctImg = renderHorizontalBarChartPNG(
        'Taux de Preparation par Categorie & Permis (%)',
        data.categories.map(c => ({ label: c.label, value: Math.round(c.pct), color: c.color })),
        { valueFormatter: v => `${v}%`, maxBars: 10, height: 260 }
    );
    const lineImg = renderLineChartPNG(
        'Volume Requis vs Valide par Categorie',
        data.sCurve.labels,
        [
            { name: 'Requis', values: data.sCurve.planned, color: '#2563EB' },
            { name: 'Pret', values: data.sCurve.ready, color: '#059669' },
        ],
        { height: 260 }
    );
    doc.addImage(barPctImg, 'PNG', 14, y, 132, 74);
    doc.addImage(lineImg, 'PNG', 151, y, 132, 74);
    y += 79;

    // Summary table on same page
    autoTable(doc, {
        startY: y,
        margin: { left: 14, right: 14, bottom: 16 },
        head: [['Categorie / Permis', 'Requis', 'Pret / Valide', 'En Attente', 'Taux (%)']],
        body: data.categories.map(c => [
            sanitizePdfText(c.label),
            fmtNum(c.required),
            fmtNum(c.ready),
            fmtNum(c.pending),
            `${c.pct.toFixed(1)}%`,
        ]),
        theme: 'grid',
        styles: { fontSize: 8, cellPadding: 2.2, textColor: [30, 41, 59], lineColor: [226, 232, 240] },
        headStyles: { fillColor: accent, textColor: [255, 255, 255], fontStyle: 'bold' },
        alternateRowStyles: { fillColor: [248, 250, 252] },
        columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' }, 4: { halign: 'right', fontStyle: 'bold' } },
    });

    // Blocking items page
    if (data.blockingItems.length > 0) {
        doc.addPage();
        y = addSectionHeader(doc, 'LISTE DES POINTS BLOQUANTS / EN ATTENTE', `${data.blockingItems.length} actions a lever avant demarrage`, [220, 38, 38]);
        autoTable(doc, {
            startY: y,
            margin: { left: 14, right: 14, bottom: 16 },
            head: [['Categorie', 'OT', 'Tache / Piece', 'Equipement / Type', 'Discipline / Statut', 'Zone / Echeance', 'Etat']],
            body: data.blockingItems.slice(0, 200).map(b => [
                sanitizePdfText(b.category),
                sanitizePdfText(b.ot),
                sanitizePdfText(b.task).slice(0, 45),
                sanitizePdfText(b.equipment).slice(0, 24),
                sanitizePdfText(b.discipline),
                sanitizePdfText(b.zone),
                b.status,
            ]),
            theme: 'grid',
            styles: { fontSize: 7.5, cellPadding: 2, textColor: [30, 41, 59], lineColor: [226, 232, 240] },
            headStyles: { fillColor: [220, 38, 38], textColor: [255, 255, 255], fontStyle: 'bold' },
            alternateRowStyles: { fillColor: [254, 242, 242] },
        });
    }
}

function appendDashboardSection(doc: jsPDF, tasks: SchedulingTaskData[], shutdownParams?: ShutdownParams | null): void {
    const data = buildDashboardReportData(tasks, shutdownParams);
    const accent = ACCENTS.dashboard;

    doc.addPage();
    let y = addSectionHeader(doc, 'TABLEAU DE BORD OPERATIONNEL (APERCU)', 'Synthese globale des taches, charges, disciplines, zones et permis', accent);

    y = drawKpiRow(doc, [
        { label: 'Total Taches', value: fmtNum(data.totalTasks), sub: `${data.uniqueOts} OT uniques`, accent: [37, 99, 235] },
        { label: 'Heures-Homme', value: `${fmtNum(data.totalManHours, 0)} H-H`, sub: 'Charge cumulee', accent: [15, 118, 110] },
        { label: 'Duree Arret', value: `${data.shutdownDurationHours.toFixed(1)} H`, sub: `${data.teamsCount} equipes actives`, accent: [124, 58, 237] },
        { label: 'Avancement Planning', value: `${data.scheduledPct.toFixed(1)}%`, sub: `${data.scheduledCount} / ${data.totalTasks} planifiees`, accent: [5, 150, 105] },
        { label: 'Taches Risque HSE', value: fmtNum(data.highRiskCount), sub: 'Vigilance renforcee', accent: [220, 38, 38] },
    ], y);

    const discImg = renderHorizontalBarChartPNG(
        'Charge (Heures-Homme) par Discipline',
        data.byDiscipline.map(d => ({ label: d.discipline, value: Math.round(d.manHours) })),
        { valueFormatter: v => `${fmtNum(v)} H-H`, maxBars: 8 }
    );
    const zoneImg = renderDonutChartPNG(
        'Repartition des Taches par Zone',
        data.byZone,
        { centerLabel: `${data.totalTasks} taches` }
    );
    doc.addImage(discImg, 'PNG', 14, y, 132, 65);
    doc.addImage(zoneImg, 'PNG', 151, y, 132, 65);
    y += 70;

    const famImg = renderHorizontalBarChartPNG(
        'Top Familles d\'Equipements (Nb Taches)',
        data.byFamily,
        { maxBars: 6, height: 195 }
    );
    const permImg = data.permitsSummary.length > 0
        ? renderHorizontalBarChartPNG(
            'Permis Requis (Volume par Type)',
            data.permitsSummary.map(p => ({ label: p.name, value: p.required })),
            { maxBars: 6, height: 195 }
        )
        : renderDonutChartPNG('Type de Maintenance', data.byMaintenanceType, { height: 195 });
    doc.addImage(famImg, 'PNG', 14, y, 132, 54);
    doc.addImage(permImg, 'PNG', 151, y, 132, 54);

    // Page 2: Discipline & Permit Summary tables
    doc.addPage();
    y = addSectionHeader(doc, 'SYNTHESE PAR DISCIPLINE & PERMIS', 'Detail des charges et avancement par corps de metier', accent);
    autoTable(doc, {
        startY: y,
        margin: { left: 14, right: 14, bottom: 16 },
        head: [['Discipline', 'Total Taches', 'Part (%)', 'Heures-Homme', 'Planifiees', 'Avancement (%)']],
        body: data.byDiscipline.map(d => [
            sanitizePdfText(d.discipline),
            fmtNum(d.count),
            `${d.pct.toFixed(1)}%`,
            fmtNum(d.manHours, 1),
            fmtNum(d.scheduled),
            `${(d.count > 0 ? (d.scheduled / d.count) * 100 : 0).toFixed(1)}%`,
        ]),
        theme: 'grid',
        styles: { fontSize: 8, cellPadding: 2.2, textColor: [30, 41, 59], lineColor: [226, 232, 240] },
        headStyles: { fillColor: accent, textColor: [255, 255, 255], fontStyle: 'bold' },
        alternateRowStyles: { fillColor: [248, 250, 252] },
        columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' }, 4: { halign: 'right' }, 5: { halign: 'right', fontStyle: 'bold' } },
    });

    if (data.permitsSummary.length > 0) {
        const nextY = ((doc as any).lastAutoTable?.finalY || y + 40) + 10;
        autoTable(doc, {
            startY: nextY,
            margin: { left: 14, right: 14, bottom: 16 },
            head: [['Type de Permis', 'Taches Requises', 'Valides (Pret)', 'En Attente', 'Readiness (%)']],
            body: data.permitsSummary.map(p => [
                sanitizePdfText(p.name),
                fmtNum(p.required),
                fmtNum(p.ready),
                fmtNum(p.required - p.ready),
                `${p.pct.toFixed(1)}%`,
            ]),
            theme: 'grid',
            styles: { fontSize: 8, cellPadding: 2.2, textColor: [30, 41, 59], lineColor: [226, 232, 240] },
            headStyles: { fillColor: [15, 118, 110], textColor: [255, 255, 255], fontStyle: 'bold' },
            alternateRowStyles: { fillColor: [248, 250, 252] },
            columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' }, 4: { halign: 'right', fontStyle: 'bold' } },
        });
    }
}

// ─── Public Export Functions ─────────────────────────────────────────────────

export async function exportPdrReportPDF(
    pdrItems: PDRItem[],
    opts: BaseReportOptions = {}
): Promise<void> {
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
    const data = buildPdrReportData(pdrItems);

    drawProfessionalCoverPage(doc, {
        title: 'RAPPORT GESTION PDR',
        category: 'LOGISTIQUE PDR',
        subcategory: 'PIECES DE RECHANGE',
        description: 'Suivi de disponibilite, valorisation financiere et inventaire complet des pieces de rechange.',
        accentColor: ACCENTS.pdr,
        projectName: opts.projectName || 'Projet Arret Industriel',
        dateLabel: todayLabel(),
        docRef: `PLX-PDR-${fileDateSlug()}`,
        meta: [
            { label: 'REFERENCES PDR', value: fmtNum(data.totalItems) },
            { label: 'BUDGET PDR', value: fmtMAD(data.totalCost) },
            { label: 'DISPONIBILITE', value: `${data.readinessPct.toFixed(1)}%` },
            { label: 'FILTRES', value: opts.filterSummary || 'Aucun (Complet)' },
        ],
    });

    appendPdrSection(doc, pdrItems, opts.filterSummary);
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
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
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
            { label: 'EXECUTION (DATA)', value: fmtMAD(data.dataCost) },
            { label: 'PDR + SCAFF + MANUT', value: fmtMAD(data.pdrCost + data.scaffoldingCost + data.handlingCost) },
            { label: 'PERIMETRE', value: opts.filterSummary || `${data.taskCount} taches / ${data.uniqueOtCount} OT` },
        ],
    });

    appendCostSection(doc, tasks, pdrItems, scaffoldingRecords, handlingRecords, opts.includeUnlinked ?? true, opts.customKpis || [], opts.filterSummary);
    addRunningHeadersAndFooters(doc, 'RAPPORT CONTROLE DES COUTS', opts.projectName);
    doc.save(`Rapport_Couts_${fileDateSlug()}.pdf`);
}

export async function exportReadinessReportPDF(
    tasks: SchedulingTaskData[],
    pdrItems: PDRItem[],
    opts: BaseReportOptions = {}
): Promise<void> {
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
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
            { label: 'SCORE GLOBAL', value: `${data.globalPct.toFixed(1)}%` },
            { label: 'PREREQUIS PRETS', value: `${data.totalReady} / ${data.totalRequired}` },
            { label: 'POINTS BLOQUANTS', value: fmtNum(data.totalPending) },
            { label: 'CATEGORIES', value: String(data.categories.length) },
        ],
    });

    appendReadinessSection(doc, tasks, pdrItems, opts.filterSummary);
    addRunningHeadersAndFooters(doc, 'RAPPORT READINESS', opts.projectName);
    doc.save(`Rapport_Readiness_${fileDateSlug()}.pdf`);
}

export async function exportDashboardReportPDF(
    tasks: SchedulingTaskData[],
    shutdownParams?: ShutdownParams | null,
    opts: BaseReportOptions = {}
): Promise<void> {
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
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
            { label: 'TOTAL TACHES', value: `${fmtNum(data.totalTasks)} (${data.uniqueOts} OT)` },
            { label: 'HEURES-HOMME', value: `${fmtNum(data.totalManHours, 0)} H-H` },
            { label: 'AVANCEMENT', value: `${data.scheduledPct.toFixed(1)}%` },
            { label: 'RISQUE HSE', value: `${data.highRiskCount} taches` },
        ],
    });

    appendDashboardSection(doc, tasks, shutdownParams);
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
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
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

    appendDashboardSection(doc, params.tasks, params.shutdownParams);
    appendReadinessSection(doc, params.tasks, params.pdrItems);
    appendPdrSection(doc, params.pdrItems);
    appendCostSection(doc, params.tasks, params.pdrItems, params.scaffoldingRecords, params.handlingRecords, true);

    addRunningHeadersAndFooters(doc, 'RAPPORT EXECUTIF GLOBAL (4-EN-1)', params.projectName);
    doc.save(`Rapport_Global_Direction_${fileDateSlug()}.pdf`);
}

