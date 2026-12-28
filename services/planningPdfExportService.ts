
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { CalculationResults, ScheduledTask, AppParameters } from '../types';
import { drawProfessionalCoverPage } from './pdfCoverPageService';

interface ExportOptions {
    showChronology: boolean;
    showSubtotals: boolean;
    showDashboard?: boolean;
    dashboardOptions?: {
        kpis: boolean;
        charts: boolean;
        hse: boolean; // Retained in interface but won't be rendered
        density: boolean;
        scope: boolean; // Mapped to Maintenance Breakdown
    };
    selectedColumns: { key: string; label: string }[];
    contentFilters?: {
        maintenanceType?: string[];
        discipline?: string[];
        manpower?: number;
    };
}

// ---------------------------------------------------------------------------
// DATA CLEANING UTILITY
// ---------------------------------------------------------------------------
const cleanText = (text: string | number | null | undefined): string => {
    if (text == null) return '';
    let str = String(text);
    str = str.replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'");
    str = str.replace(/&p/g, '').replace(/&nbsp;/g, ' ');
    // eslint-disable-next-line no-control-regex
    str = str.replace(/[\x00-\x09\x0B\x0C\x0E-\x1F\x7F]/g, '');
    return str.trim();
};

const formatDate = (date: Date, withTime: boolean = true): string => {
    const options: Intl.DateTimeFormatOptions = { day: '2-digit', month: '2-digit', year: 'numeric' };
    if (withTime) { options.hour = '2-digit'; options.minute = '2-digit'; }
    return date.toLocaleString('fr-FR', options);
};

const formatHeaderDate = (date: Date): string => {
    const d = date.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' });
    const t = date.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
    return `${d} : ${t}`;
};

const formatShortDate = (date: Date): string => {
    return date.toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
};

const formatNullableDate = (date: Date | null): string => {
    if (!date || isNaN(date.getTime())) return '';
    return date.toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
};

// --- DRAWING HELPERS ---

// ── UNIFIED PDR AGGREGATOR FOR EXPORTED TASKS ───────────────────────────────
const collectPdrStatsForTasks = (exportedTasks: ScheduledTask[], results: CalculationResults) => {
    const globalPdr: any[] = (results as any).pdrItems || [];
    const uniqueMap = new Map<string, { ready: boolean }>();
    let tasksWithPdr = 0;

    exportedTasks.forEach(t => {
        const ot = String(t.ot || (t as any).OT || '').trim();
        const fromTask = Array.isArray(t.pdrItems) ? t.pdrItems : [];
        const fromGlobal =
            globalPdr.length > 0 && ot && ot !== '0' && ot !== 'null'
                ? globalPdr.filter(p => String(p.OT ?? '').trim() === ot)
                : [];
        const combined = [...fromTask, ...fromGlobal];
        const prepRaw = t.preparatifs;
        const hasPrepText = !!prepRaw && String(prepRaw).trim() !== '' && String(prepRaw).trim() !== '0';

        if (combined.length > 0 || hasPrepText) {
            tasksWithPdr++;
        }
        combined.forEach(item => {
            const desig = String(item.sparePart || item.description || '').trim().toLowerCase();
            const key = item.id || `${String(item.OT || ot).trim()}::${desig}`;
            const ready =
                item.readiness === 1 ||
                String(item.statut || '').toLowerCase() === 'disponible' ||
                item.statut === 1;
            if (!uniqueMap.has(key)) {
                uniqueMap.set(key, { ready });
            } else if (ready) {
                uniqueMap.set(key, { ready: true });
            }
        });
    });

    const list = Array.from(uniqueMap.values());
    return {
        totalPDR: list.length,
        readyPDR: list.filter(x => x.ready).length,
        tasksWithPDR: tasksWithPdr,
    };
};

// ── CORPORATE COVER PAGE (ALIGNED WITH READINESS / TABLEAU DE BORD / GANTT) ──
const drawFamilyPlanningCoverPage = (
    doc: jsPDF,
    exportedTasks: ScheduledTask[],
    results: CalculationResults,
    parameters: AppParameters,
    title: string,
    filter?: { start: Date; end: Date } | null
) => {
    const start = filter ? filter.start : new Date(parameters.shutdownStart);
    const end = filter ? filter.end : new Date(parameters.shutdownEnd);
    const fmtDate = (d: Date) =>
        d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: '2-digit' }) +
        ' ' +
        d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

    const totalTasks = exportedTasks.length;
    const totalMH = exportedTasks.reduce((s, t) => s + (t.manHours || (t.duration * (t.manpower || 0))), 0);
    const totalFamilies = new Set(exportedTasks.map(t => t.family || 'Autres')).size;
    const totalDisciplines = new Set(exportedTasks.map(t => t.discipline || 'Général')).size;
    const { totalPDR, readyPDR } = collectPdrStatsForTasks(exportedTasks, results);

    const totalHoursInt = Math.max(0, Math.round((end.getTime() - start.getTime()) / 3600000));
    const days = Math.floor(totalHoursInt / 24);
    const remHours = totalHoursInt % 24;
    const durationLabel = days > 0
        ? (remHours > 0 ? `${days}j ${remHours}h (${totalHoursInt}h)` : `${days}j (${totalHoursInt}h)`)
        : `${totalHoursInt}h`;

    const formattedMH = Math.round(totalMH).toLocaleString('fr-FR').replace(/[\u00A0\u202F]/g, ' ');

    drawProfessionalCoverPage(doc, {
        title: cleanText(title).toUpperCase(),
        category: 'PLANIFICATION & ORDONNANCEMENT',
        subcategory: 'PLANNING PAR FAMILLE',
        description: `Suivi detaille des interventions planifiees par famille d'equipements (${fmtDate(start)} au ${fmtDate(end)})`,
        accentColor: [16, 185, 129],
        classification: 'USAGE INTERNE',
        projectName: 'ARRET DE MAINTENANCE INDUSTRIELLE',
        meta: [
            { label: 'TACHES PLANIFIEES', value: String(totalTasks) },
            { label: 'FAMILLES / DISCIPLINES', value: `${totalFamilies} famille(s) / ${totalDisciplines} discipline(s)` },
            { label: 'CHARGE TOTALE', value: `${formattedMH} H-H` },
            { label: 'PDR / PREPARATION', value: totalPDR > 0 ? `${totalPDR} piece(s) (${readyPDR} disponible(s))` : '0 piece' },
            { label: 'DUREE DE LA FENETRE', value: durationLabel },
            { label: 'MODE / FORMAT', value: `${filter ? 'Plage Filtree' : 'Vue Globale'} - A3 Paysage` },
        ],
    });
};

const drawHeader = (doc: jsPDF, title: string, parameters: AppParameters, filter?: { start: Date, end: Date } | null) => {
    const pageWidth = doc.internal.pageSize.getWidth();
    doc.setFillColor(15, 23, 42); // Slate 900
    doc.rect(0, 0, pageWidth, 40, 'F');

    doc.setTextColor(255, 255, 255);
    doc.setFontSize(24);
    doc.setFont('helvetica', 'bold');
    doc.text(cleanText(title).toUpperCase(), 15, 20);

    doc.setFontSize(10);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(148, 163, 184); // Slate 400
    const dateRangeText = filter
        ? `Période du Rapport : ${formatHeaderDate(filter.start)} au ${formatHeaderDate(filter.end)}`
        : `Arrêt Complet : ${formatHeaderDate(new Date(parameters.shutdownStart))} au ${formatHeaderDate(new Date(parameters.shutdownEnd))}`;
    doc.text(dateRangeText, 15, 28);

    doc.setFontSize(12);
    doc.setTextColor(52, 211, 153); // Emerald 400
};

const drawKpiCard = (doc: jsPDF, x: number, y: number, width: number, height: number, title: string, value: string, subtext: string, accentColor: [number, number, number]) => {
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(226, 232, 240); // slate-200
    doc.roundedRect(x, y, width, height, 2, 2, 'FD');
    doc.setFillColor(accentColor[0], accentColor[1], accentColor[2]);
    doc.roundedRect(x, y, 2, height, 2, 2, 'F');
    doc.rect(x + 1, y, 1, height, 'F');

    doc.setTextColor(100, 116, 139); // slate-500
    doc.setFontSize(8);
    doc.setFont('helvetica', 'bold');
    doc.text(cleanText(title).toUpperCase(), x + 6, y + 8);

    doc.setTextColor(15, 23, 42); // slate-900
    doc.setFontSize(18);
    doc.setFont('helvetica', 'bold');
    doc.text(cleanText(value), x + 6, y + 18);

    doc.setTextColor(148, 163, 184); // slate-400
    doc.setFontSize(7);
    doc.setFont('helvetica', 'normal');
    doc.text(cleanText(subtext), x + 6, y + 24);
};

const drawPieSlice = (doc: jsPDF, cx: number, cy: number, r: number, startAngle: number, endAngle: number, color: [number, number, number]) => {
    const rad = Math.PI / 180;
    // Robust drawing using triangles for small segments to form arc
    const step = 2; // degrees
    doc.setFillColor(color[0], color[1], color[2]);
    for (let a = startAngle; a < endAngle; a += step) {
        const a2 = Math.min(a + step, endAngle);
        const sx1 = cx + r * Math.cos(-a * rad);
        const sy1 = cy + r * Math.sin(-a * rad);
        const sx2 = cx + r * Math.cos(-a2 * rad);
        const sy2 = cy + r * Math.sin(-a2 * rad);
        doc.triangle(cx, cy, sx1, sy1, sx2, sy2, 'F');
    }
};

const drawDonutChart = (doc: jsPDF, x: number, y: number, radius: number, data: { label: string, val: number, color: [number, number, number] }[], totalValue: number, totalLabel: string) => {
    let startAngle = 0;
    data.forEach(slice => {
        if (totalValue === 0) return;
        const sliceAngle = (slice.val / totalValue) * 360;
        if (sliceAngle > 0) {
            drawPieSlice(doc, x, y, radius, startAngle, startAngle + sliceAngle, slice.color);
            startAngle += sliceAngle;
        }
    });

    // Inner Circle (Hole)
    doc.setFillColor(255, 255, 255);
    doc.circle(x, y, radius * 0.6, 'F');

    // Center Text
    doc.setTextColor(15, 23, 42);
    doc.setFontSize(16);
    doc.setFont('helvetica', 'bold');
    doc.text(String(totalValue), x, y + 1, { align: 'center' });

    doc.setFontSize(7);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(148, 163, 184); // slate-400
    doc.text(totalLabel.toUpperCase(), x, y + 6, { align: 'center' });

    // Legend
    let legendY = y - radius + 5;
    const legendX = x + radius + 15;
    doc.setFontSize(8);
    doc.setFont('helvetica', 'normal');

    data.forEach(slice => {
        if (slice.val > 0) {
            doc.setFillColor(slice.color[0], slice.color[1], slice.color[2]);
            doc.rect(legendX, legendY - 3, 4, 4, 'F');
            doc.setTextColor(71, 85, 105);
            const pct = totalValue > 0 ? ((slice.val / totalValue) * 100).toFixed(0) : 0;
            // Format: PREVENTIVE : 101 (90%)
            doc.text(`${slice.label} : ${slice.val} (${pct}%)`, legendX + 6, legendY);
            legendY += 6;
        }
    });
};

const drawVerticalColumnChart = (doc: jsPDF, x: number, y: number, w: number, h: number, data: { label: string, val: number, color: [number, number, number] }[]) => {
    if (data.length === 0) return;

    const maxVal = Math.max(...data.map(d => d.val), 1);
    const yMax = maxVal * 1.1;

    const colWidth = (w / data.length) * 0.7;
    const spacing = (w / data.length) * 0.3;

    // Draw Axis
    doc.setDrawColor(203, 213, 225);
    doc.line(x, y + h, x + w, y + h); // X Axis

    data.forEach((d, i) => {
        const barH = (d.val / yMax) * h;
        const barX = x + (i * (colWidth + spacing)) + (spacing / 2);
        const barY = y + h - barH;

        // Bar
        doc.setFillColor(d.color[0], d.color[1], d.color[2]);
        doc.rect(barX, barY, colWidth, barH, 'F');

        // Value Label on Top
        doc.setFontSize(7);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(71, 85, 105);
        doc.text(d.val.toFixed(1), barX + colWidth / 2, barY - 2, { align: 'center' });

        // X Label (Discipline)
        doc.setFont('helvetica', 'normal');
        let label = d.label;
        if (doc.getTextWidth(label) > colWidth + 5) {
            label = label.substring(0, 5) + '..';
        }

        doc.text(label, barX + colWidth / 2, y + h + 4, { align: 'center' });
    });
};

const drawCapsuleHeader = (doc: jsPDF, x: number, y: number, w: number, h: number, title: string, count: number, start: Date, end: Date) => {
    doc.setFillColor(30, 41, 59); // Slate 800
    doc.roundedRect(x, y, w, h, 2, 2, 'F');

    doc.setTextColor(255, 255, 255);
    doc.setFontSize(10);
    doc.setFont('helvetica', 'bold');
    doc.text(cleanText(title).toUpperCase(), x + 4, y + (h / 2) + 1);

    const titleWidth = doc.getTextWidth(cleanText(title).toUpperCase());

    doc.setFillColor(71, 85, 105); // Slate 600
    const badgeX = x + 4 + titleWidth + 4;
    const badgeText = `${count} Tâches`;
    const badgeW = doc.getTextWidth(badgeText) + 6;
    doc.roundedRect(badgeX, y + 1.5, badgeW, h - 3, 2, 2, 'F');
    doc.setFontSize(8);
    doc.text(badgeText, badgeX + badgeW / 2, y + (h / 2) + 1, { align: 'center' });

    doc.setFont('helvetica', 'bold');
    doc.setTextColor(52, 211, 153); // Emerald 400
    const dateStr = `Début : ${formatShortDate(start)}   |   Fin : ${formatShortDate(end)}`;
    doc.text(dateStr, x + w - 4, y + (h / 2) + 1, { align: 'right' });
};

// ---------------------------------------------------------------------------
// MAIN EXPORT FUNCTION
// ---------------------------------------------------------------------------

export const exportPlanningToPDF = async (
    results: CalculationResults,
    parameters: AppParameters,
    title: string,
    familyOrder: string[],
    specialTasks: ScheduledTask[],
    filter?: { start: Date, end: Date } | null,
    options?: ExportOptions
): Promise<jsPDF> => {
    return new Promise((resolve, reject) => {
        try {
            const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a3', compress: true });
            const pageWidth = doc.internal.pageSize.getWidth();
            const pageHeight = doc.internal.pageSize.getHeight();
            const margin = 15;
            let currentY = margin;

            const showChronology = options?.showChronology ?? true;
            const showSubtotals = options?.showSubtotals ?? true;
            const showDashboard = options?.showDashboard ?? false;
            const dashboardOpts = options?.dashboardOptions || { kpis: true, charts: true, hse: true, density: true, scope: true };
            const columns = options?.selectedColumns ?? [
                { key: 'action', label: 'Action' },
                { key: 'ot', label: 'OT' },
                { key: 'equipment', label: 'Équipement' },
                { key: 'discipline', label: 'Discipline' },
                { key: 'startTime', label: 'Début' },
                { key: 'endTime', label: 'Fin' },
                { key: 'duration', label: 'Durée (h)' }
            ];

            let tasksToExport = results.scheduledTasks;
            if (filter) {
                const filterStart = filter.start.getTime();
                const filterEnd = filter.end.getTime();
                tasksToExport = tasksToExport.filter(task =>
                    task.startTime.getTime() < filterEnd && task.endTime.getTime() > filterStart
                );
            }

            if (options?.contentFilters) {
                const { maintenanceType, discipline, manpower } = options.contentFilters;
                if (maintenanceType && maintenanceType.length > 0) {
                    tasksToExport = tasksToExport.filter(t => t.maintenanceType && maintenanceType.includes(t.maintenanceType));
                }
                if (discipline && discipline.length > 0) {
                    tasksToExport = tasksToExport.filter(t => discipline.includes(t.discipline));
                }
                if (manpower !== undefined && !isNaN(manpower)) {
                    tasksToExport = tasksToExport.filter(t => t.manpower === manpower);
                }
            }

            // ── COVER PAGE (always page 1 — drawProfessionalCoverPage adds Page 2 automatically) ──
            drawFamilyPlanningCoverPage(doc, tasksToExport, results, parameters, title, filter);

            if (showDashboard) {
                drawHeader(doc, `${title} — Tableau de Bord Exécutif`, parameters, filter);
                currentY = 47;

                const fmtInt = (n: number) => Math.round(n).toLocaleString('fr-FR').replace(/[\u00A0\u202F]/g, ' ');
                const { totalPDR: totalPDRs, readyPDR: readyPDRs, tasksWithPDR } = collectPdrStatsForTasks(tasksToExport, results);

                let highRiskCount = 0;
                let permitTasksCount = 0;
                let scaffoldingCount = 0;
                let handlingCount = 0;

                const hhByDisc: Record<string, number> = {};
                const countByDisc: Record<string, number> = {};
                const teamsByDisc: Record<string, Set<string>> = {};

                const realTeamSizes = new Map<string, number>();
                const shiftIntervals: { s: number; e: number; mp: number }[] = [];

                const famMap: Record<
                    string,
                    {
                        count: number;
                        hh: number;
                        thr: number;
                        pdrTasks: number;
                        teams: Set<string>;
                        minStart: Date | null;
                        maxEnd: Date | null;
                    }
                > = {};

                const globalPdrList: any[] = (results as any).pdrItems || [];
                const otWithPdr = new Set<string>(globalPdrList.map(p => String(p.OT ?? '').trim()).filter(Boolean));

                tasksToExport.forEach(task => {
                    if (task.isHighRisk) highRiskCount++;
                    const hasAnyPermit =
                        (task.permitRecords && task.permitRecords.length > 0) ||
                        task.permisFeu === 1 ||
                        task.permisTravailHauteur === 1 ||
                        task.permisPenetration === 1 ||
                        task.permisLevage === 1 ||
                        task.permisExcavation === 1;
                    if (hasAnyPermit) permitTasksCount++;
                    if (task['Scaffolding Required'] === 1) scaffoldingCount++;
                    if (task['Handling required'] === 1) handlingCount++;

                    const disc = (task.discipline || 'Général').trim();
                    const taskHH = task.manHours || task.duration * (task.manpower || 1);
                    hhByDisc[disc] = (hhByDisc[disc] || 0) + taskHH;
                    countByDisc[disc] = (countByDisc[disc] || 0) + 1;
                    if (!teamsByDisc[disc]) teamsByDisc[disc] = new Set();

                    const stripDisc = (raw: string) => {
                        const s = String(raw || '').trim();
                        if (disc && s.toLowerCase().startsWith(disc.toLowerCase() + ' ')) return s.slice(disc.length).trim() || s;
                        return s || 'EQ1';
                    };

                    const fam = task.family || 'Sans Famille';
                    if (!famMap[fam]) {
                        famMap[fam] = { count: 0, hh: 0, thr: 0, pdrTasks: 0, teams: new Set(), minStart: null, maxEnd: null };
                    }
                    const fEntry = famMap[fam];
                    fEntry.count++;
                    fEntry.hh += taskHH;
                    if (task.isHighRisk) fEntry.thr++;

                    const taskOt = String(task.ot ?? '').trim();
                    const hasTaskPdr =
                        (taskOt && taskOt !== '0' && otWithPdr.has(taskOt)) ||
                        (task.pdrItems && task.pdrItems.length > 0) ||
                        (!!task.preparatifs && String(task.preparatifs).trim() !== '' && String(task.preparatifs).trim() !== '0');
                    if (hasTaskPdr) fEntry.pdrTasks++;

                    if (!fEntry.minStart || task.startTime < fEntry.minStart) fEntry.minStart = task.startTime;
                    if (!fEntry.maxEnd || task.endTime > fEntry.maxEnd) fEntry.maxEnd = task.endTime;

                    const mp = task.manpower || 1;
                    if (Array.isArray(task.shiftAssignments) && task.shiftAssignments.length > 0) {
                        task.shiftAssignments.forEach(sh => {
                            const cleanTm = stripDisc(sh.teamType || task.team);
                            const key = `${disc}::${cleanTm}`;
                            const sz = sh.manpower || mp;
                            realTeamSizes.set(key, Math.max(realTeamSizes.get(key) || 0, sz));
                            teamsByDisc[disc].add(cleanTm);
                            fEntry.teams.add(key);
                            const a = new Date(sh.startTime).getTime();
                            const b = new Date(sh.endTime).getTime();
                            if (!isNaN(a) && !isNaN(b) && b > a) shiftIntervals.push({ s: a, e: b, mp: sz });
                        });
                    } else {
                        const cleanTm = stripDisc(task.team);
                        const key = `${disc}::${cleanTm}`;
                        realTeamSizes.set(key, Math.max(realTeamSizes.get(key) || 0, mp));
                        teamsByDisc[disc].add(cleanTm);
                        fEntry.teams.add(key);
                        const a = task.startTime.getTime();
                        const b = task.endTime.getTime();
                        if (!isNaN(a) && !isNaN(b) && b > a) shiftIntervals.push({ s: a, e: b, mp });
                    }
                });

                const distinctTeamsCount = realTeamSizes.size;
                let totalMobilizedMp = 0;
                realTeamSizes.forEach(sz => { totalMobilizedMp += sz; });

                // Global simultaneous peak & daily peak histogram
                const calcPeakInWindow = (wStart: number, wEnd: number): number => {
                    const evs: { t: number; type: 's' | 'e'; mp: number }[] = [];
                    shiftIntervals.forEach(iv => {
                        const s = Math.max(wStart, iv.s);
                        const e = Math.min(wEnd, iv.e);
                        if (e > s) {
                            evs.push({ t: s, type: 's', mp: iv.mp });
                            evs.push({ t: e, type: 'e', mp: iv.mp });
                        }
                    });
                    if (evs.length === 0) return 0;
                    evs.sort((a, b) => a.t - b.t || (a.type === 'e' ? -1 : 1));
                    let cur = 0;
                    let pk = 0;
                    for (let i = 0; i < evs.length; i++) {
                        cur += evs[i].type === 's' ? evs[i].mp : -evs[i].mp;
                        if (i + 1 < evs.length && evs[i + 1].t === evs[i].t) continue;
                        if (cur > pk) pk = cur;
                    }
                    return pk;
                };

                const minTaskMs = tasksToExport.length > 0 ? Math.min(...tasksToExport.map(t => t.startTime.getTime())) : new Date(parameters.shutdownStart).getTime();
                const maxTaskMs = tasksToExport.length > 0 ? Math.max(...tasksToExport.map(t => t.endTime.getTime())) : new Date(parameters.shutdownEnd).getTime();
                const globalPeakMp = calcPeakInWindow(minTaskMs, maxTaskMs);

                // Backward-pass Critical Path count + Margin vs Shutdown End
                const byId = new Map<number, ScheduledTask>();
                const succs = new Map<number, number[]>();
                tasksToExport.forEach(t => { byId.set(t.id, t); succs.set(t.id, []); });
                tasksToExport.forEach(t => {
                    (t.predecessor || []).forEach(pid => {
                        if (byId.has(pid) && pid !== t.id) succs.get(pid)!.push(t.id);
                    });
                });
                const lfMap = new Map<number, number>();
                let criticalTasksCount = 0;
                [...tasksToExport]
                    .sort((a, b) => b.endTime.getTime() - a.endTime.getTime())
                    .forEach(t => {
                        const sc = succs.get(t.id) || [];
                        if (sc.length === 0) {
                            lfMap.set(t.id, maxTaskMs);
                        } else {
                            let minLS = maxTaskMs;
                            sc.forEach(sid => {
                                const st = byId.get(sid)!;
                                const sLF = lfMap.get(sid) ?? maxTaskMs;
                                const sLS = sLF - (st.endTime.getTime() - st.startTime.getTime());
                                if (sLS < minLS) minLS = sLS;
                            });
                            lfMap.set(t.id, Math.max(t.endTime.getTime(), minLS));
                        }
                        const floatH = Math.max(0, ((lfMap.get(t.id) || maxTaskMs) - t.endTime.getTime()) / 3_600_000);
                        if (floatH <= 0.5) criticalTasksCount++;
                    });

                const shutdownEndMs = new Date(parameters.shutdownEnd).getTime();
                const marginH = Math.round((shutdownEndMs - maxTaskMs) / 3_600_000);
                const endShort = new Date(maxTaskMs).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
                const marginLabel = marginH >= 0 ? `Fin ${endShort} (+${marginH}h marge)` : `Fin ${endShort} (${marginH}h depass.)`;

                const totalTasks = tasksToExport.length;
                const totalHours = tasksToExport.reduce((sum, t) => sum + (t.manHours || t.duration * (t.manpower || 1)), 0);
                const famCount = Object.keys(famMap).length;
                const discCount = Object.keys(hhByDisc).length;

                // ── ROW 1: 6 STRATEGIC EXECUTIVE KPI CARDS ────────────────────
                if (dashboardOpts.kpis) {
                    const gap = 4;
                    const kpiW = (pageWidth - margin * 2 - gap * 5) / 6;
                    const kpiH = 27;

                    drawKpiCard(doc, margin + (kpiW + gap) * 0, currentY, kpiW, kpiH, 'Charge Totale', `${fmtInt(totalHours)} H-H`, 'Volume Horaire Engage', [59, 130, 246]);
                    drawKpiCard(doc, margin + (kpiW + gap) * 1, currentY, kpiW, kpiH, 'Interventions', `${totalTasks} taches`, `${famCount} famille(s) - ${discCount} disc.`, [139, 92, 246]);
                    drawKpiCard(doc, margin + (kpiW + gap) * 2, currentY, kpiW, kpiH, 'Pic & Equipes', `${globalPeakMp} pers.`, `${distinctTeamsCount} eq. (${totalMobilizedMp}p mob.)`, [99, 102, 241]);
                    drawKpiCard(doc, margin + (kpiW + gap) * 3, currentY, kpiW, kpiH, 'Chemin Critique', `${criticalTasksCount} crit.`, marginLabel, marginH >= 0 ? [16, 185, 129] : [245, 158, 11]);
                    drawKpiCard(doc, margin + (kpiW + gap) * 4, currentY, kpiW, kpiH, 'Securite (HSE)', `${highRiskCount} THR`, `${permitTasksCount} tache(s) permis`, [239, 68, 68]);
                    drawKpiCard(doc, margin + (kpiW + gap) * 5, currentY, kpiW, kpiH, 'Readiness PDR', `${totalPDRs} pieces`, `${readyPDRs} dispo - ${tasksWithPDR} taches`, [6, 182, 212]);

                    currentY += kpiH + 7;
                }

                // ── ROW 2: DAILY PEAK HISTOGRAM (LEFT) + DISCIPLINE BREAKDOWN (RIGHT) ──
                if (dashboardOpts.charts) {
                    const panelH = 82;
                    const leftW = Math.round((pageWidth - margin * 2 - 6) * 0.58);
                    const rightW = pageWidth - margin * 2 - 6 - leftW;
                    const rightX = margin + leftW + 6;

                    // Left Card: Daily Simultaneous Manpower Histogram
                    doc.setFillColor(248, 250, 252);
                    doc.roundedRect(margin, currentY, leftW, panelH, 3, 3, 'F');
                    doc.setDrawColor(226, 232, 240);
                    doc.setLineWidth(0.3);
                    doc.roundedRect(margin, currentY, leftW, panelH, 3, 3, 'S');

                    doc.setFont('helvetica', 'bold');
                    doc.setFontSize(9.5);
                    doc.setTextColor(15, 23, 42);
                    doc.text('COURBE DE MOBILISATION JOURNALIERE (EFFECTIF PIC / JOUR)', margin + 5, currentY + 7);
                    doc.setFont('helvetica', 'normal');
                    doc.setFontSize(7);
                    doc.setTextColor(100, 116, 139);
                    doc.text(`Pic simultane maximal sur site : ${globalPeakMp} pers.`, margin + 5, currentY + 12);

                    const histStart = new Date(filter ? filter.start : parameters.shutdownStart);
                    histStart.setHours(0, 0, 0, 0);
                    const histEnd = new Date(filter ? filter.end : Math.max(new Date(parameters.shutdownEnd).getTime(), maxTaskMs));
                    histEnd.setHours(23, 59, 59, 999);

                    const dayBuckets: { label: string; peak: number }[] = [];
                    const dCursor = new Date(histStart);
                    let guard = 0;
                    while (dCursor.getTime() <= histEnd.getTime() && guard < 35) {
                        guard++;
                        const dS = new Date(dCursor.getFullYear(), dCursor.getMonth(), dCursor.getDate(), 0, 0, 0, 0).getTime();
                        const dE = dS + 24 * 3_600_000;
                        const pk = calcPeakInWindow(dS, dE);
                        dayBuckets.push({
                            label: `${String(dCursor.getDate()).padStart(2, '0')}/${String(dCursor.getMonth() + 1).padStart(2, '0')}`,
                            peak: pk,
                        });
                        dCursor.setDate(dCursor.getDate() + 1);
                    }

                    if (dayBuckets.length > 0) {
                        const plotX = margin + 8;
                        const plotY = currentY + 20;
                        const plotW = leftW - 16;
                        const plotH = panelH - 31;
                        const maxVal = Math.max(1, ...dayBuckets.map(b => b.peak));
                        const stepW = plotW / dayBuckets.length;
                        const barW = Math.min(13, Math.max(3, stepW * 0.62));

                        // Baseline & Peak guideline
                        doc.setDrawColor(203, 213, 225);
                        doc.setLineWidth(0.25);
                        doc.line(plotX, plotY + plotH, plotX + plotW, plotY + plotH);

                        dayBuckets.forEach((b, idx) => {
                            const bh = b.peak > 0 ? Math.max(2, (b.peak / maxVal) * (plotH - 6)) : 0;
                            const bx = plotX + idx * stepW + (stepW - barW) / 2;
                            const by = plotY + plotH - bh;
                            const isMax = b.peak > 0 && b.peak === globalPeakMp;

                            if (bh > 0) {
                                doc.setFillColor(...(isMax ? ([245, 158, 11] as [number, number, number]) : ([16, 185, 129] as [number, number, number])));
                                doc.roundedRect(bx, by, barW, bh, 1, 1, 'F');
                                doc.setFont('helvetica', 'bold');
                                doc.setFontSize(6.2);
                                doc.setTextColor(...(isMax ? ([180, 83, 9] as [number, number, number]) : ([15, 23, 42] as [number, number, number])));
                                doc.text(`${b.peak}p`, bx + barW / 2, by - 1.5, { align: 'center' });
                            }
                            if (dayBuckets.length <= 20 || idx % 2 === 0) {
                                doc.setFont('helvetica', 'normal');
                                doc.setFontSize(6);
                                doc.setTextColor(100, 116, 139);
                                doc.text(b.label, bx + barW / 2, plotY + plotH + 4.5, { align: 'center' });
                            }
                        });
                    }

                    // Right Card: Discipline Breakdown (H-H, %, integer tasks & teams)
                    doc.setFillColor(248, 250, 252);
                    doc.roundedRect(rightX, currentY, rightW, panelH, 3, 3, 'F');
                    doc.setDrawColor(226, 232, 240);
                    doc.setLineWidth(0.3);
                    doc.roundedRect(rightX, currentY, rightW, panelH, 3, 3, 'S');

                    doc.setFont('helvetica', 'bold');
                    doc.setFontSize(9.5);
                    doc.setTextColor(15, 23, 42);
                    doc.text('CHARGE H-H, TACHES & EQUIPES PAR DISCIPLINE', rightX + 5, currentY + 7);
                    doc.setFont('helvetica', 'normal');
                    doc.setFontSize(7);
                    doc.setTextColor(100, 116, 139);
                    const logSummary =
                        scaffoldingCount > 0 || handlingCount > 0
                            ? `Logistique : ${scaffoldingCount} echafaudage(s) · ${handlingCount} manutention(s)`
                            : `Repartition sur ${discCount} discipline(s) active(s)`;
                    doc.text(logSummary, rightX + 5, currentY + 12);

                    const discPalette: [number, number, number][] = [
                        [16, 185, 129],
                        [59, 130, 246],
                        [245, 158, 11],
                        [139, 92, 246],
                        [239, 68, 68],
                        [6, 182, 212],
                    ];
                    const sortedDiscs = Object.entries(hhByDisc)
                        .sort((a, b) => b[1] - a[1])
                        .slice(0, 5);

                    let dy = currentY + 19;
                    sortedDiscs.forEach(([dName, dHH], idx) => {
                        const pct = totalHours > 0 ? (dHH / totalHours) * 100 : 0;
                        const tCnt = countByDisc[dName] || 0;
                        const eqCnt = teamsByDisc[dName]?.size || 0;
                        const col = discPalette[idx % discPalette.length];

                        doc.setFont('helvetica', 'bold');
                        doc.setFontSize(7.5);
                        doc.setTextColor(15, 23, 42);
                        doc.text(cleanText(dName), rightX + 6, dy);

                        doc.setFont('helvetica', 'bold');
                        doc.setFontSize(7);
                        doc.setTextColor(51, 65, 85);
                        doc.text(
                            `${fmtInt(dHH)} H-H (${pct.toFixed(1)}%)  |  ${tCnt} tache${tCnt > 1 ? 's' : ''}  |  ${eqCnt} eq.`,
                            rightX + rightW - 6,
                            dy,
                            { align: 'right' }
                        );

                        const barTrackW = rightW - 12;
                        doc.setFillColor(226, 232, 240);
                        doc.roundedRect(rightX + 6, dy + 2, barTrackW, 3.8, 1, 1, 'F');
                        doc.setFillColor(...col);
                        doc.roundedRect(rightX + 6, dy + 2, Math.max(2, (barTrackW * pct) / 100), 3.8, 1, 1, 'F');

                        dy += 12;
                    });

                    currentY += panelH + 7;
                }

                // ── ROW 3: FAMILY EXECUTIVE SUMMARY TABLE ─────────────────────
                doc.setFont('helvetica', 'bold');
                doc.setFontSize(10.5);
                doc.setTextColor(15, 23, 42);
                doc.text("SYNTHESE EXECUTIVE PAR FAMILLE D'EQUIPEMENTS", margin, currentY + 4);
                currentY += 7;

                const famRows = Object.entries(famMap)
                    .sort((a, b) => b[1].hh - a[1].hh)
                    .map(([fName, st]) => {
                        const spanDays =
                            st.minStart && st.maxEnd
                                ? ((st.maxEnd.getTime() - st.minStart.getTime()) / (24 * 3_600_000)).toFixed(1)
                                : '0.0';
                        const pctHH = totalHours > 0 ? ((st.hh / totalHours) * 100).toFixed(1) + '%' : '0%';
                        return [
                            cleanText(fName),
                            String(st.count),
                            String(st.teams.size),
                            st.minStart ? formatDate(st.minStart) : '-',
                            st.maxEnd ? formatDate(st.maxEnd) : '-',
                            `${spanDays} j`,
                            `${fmtInt(st.hh)} H-H (${pctHH})`,
                            String(st.thr),
                            String(st.pdrTasks),
                        ];
                    });

                autoTable(doc, {
                    startY: currentY,
                    head: [['Famille', 'Tâches', 'Équipes', 'Début Planifié', 'Fin Planifiée', 'Amplitude', 'Charge H-H', 'THR (HSE)', 'Tâches PDR']],
                    body: famRows,
                    theme: 'grid',
                    headStyles: { fillColor: [15, 23, 42], textColor: 255, fontSize: 8.5, cellPadding: 2.5 },
                    styles: { fontSize: 8.5, cellPadding: 2.2, valign: 'middle' },
                    columnStyles: {
                        1: { halign: 'center', cellWidth: 22 },
                        2: { halign: 'center', cellWidth: 22 },
                        3: { halign: 'center', cellWidth: 38 },
                        4: { halign: 'center', cellWidth: 38 },
                        5: { halign: 'right', cellWidth: 26 },
                        6: { halign: 'right', cellWidth: 44, fontStyle: 'bold' },
                        7: { halign: 'center', cellWidth: 24 },
                        8: { halign: 'center', cellWidth: 26 },
                    },
                });

                doc.addPage();
                drawHeader(doc, title, parameters, filter);
                currentY = 50;

            } else {
                drawHeader(doc, title, parameters, filter);
                currentY = 50;
            }

            if (showChronology) {
                doc.setDrawColor(245, 158, 11);
                doc.setLineWidth(1.5);
                doc.line(margin, currentY, margin, currentY + 8);

                doc.setFontSize(18); doc.setFont('helvetica', 'bold'); doc.setTextColor(15, 23, 42);
                doc.text("CHRONOLOGIE DE L'ARRÊT", margin + 4, currentY + 6);
                currentY += 15;

                const chronologyTableBody = specialTasks.sort((a, b) => a.startTime.getTime() - b.startTime.getTime())
                    .map(task => [cleanText(task.action), formatNullableDate(task.startTime), formatNullableDate(task.endTime), task.duration.toFixed(2)]);


                autoTable(doc, {
                    startY: currentY,
                    head: [['Événement', 'Début Plan.', 'Fin Plan.', 'DURÉE (H)']],
                    body: chronologyTableBody,
                    theme: 'grid',
                    headStyles: { fillColor: [71, 85, 105], textColor: 255, fontSize: 10 },
                    styles: { fontSize: 10, cellPadding: 2.5, valign: 'middle' },
                    columnStyles: { 0: { cellWidth: 120 }, 3: { halign: 'right' } },
                    rowPageBreak: 'avoid',
                    didParseCell: (data) => { if (data.section === 'body') data.cell.text = [cleanText(data.cell.raw as string)]; }
                });

                const afterChronoY = (doc as any).lastAutoTable?.finalY || (currentY + 40);
                if (afterChronoY > pageHeight - 95) {
                    doc.addPage();
                    currentY = margin;
                } else {
                    currentY = afterChronoY + 14;
                }
            }

            doc.setDrawColor(16, 185, 129);
            doc.setLineWidth(1.5);
            doc.line(margin, currentY, margin, currentY + 8);
            doc.setFontSize(18); doc.setFont('helvetica', 'bold'); doc.setTextColor(15, 23, 42);
            doc.text("LISTE DES TRAVAUX PLANIFIÉS", margin + 4, currentY + 6);
            currentY += 15;

            const groupedByFamily: Record<string, ScheduledTask[]> = {};
            
            const taskGroups = new Map<string, ScheduledTask[]>();
            tasksToExport.forEach(task => {
                const key = (task.ot && task.action) ? `${task.ot}_${task.action}` : (task.multiDisciplineId || `single_${task.id}`);
                if (!taskGroups.has(key)) taskGroups.set(key, []);
                taskGroups.get(key)!.push(task);
            });

            const mergedTasks: ScheduledTask[] = [];
            taskGroups.forEach(group => {
                const mainTask = group[0];
                if (group.length > 1) {
                    const combinedManpower = group.reduce((sum, t) => sum + (t.manpower || 0), 0);
                    const combinedManHours = group.reduce((sum, t) => sum + (t.manHours || 0), 0);
                    const combinedDisciplines = Array.from(new Set(group.map(t => t.discipline))).join('-');
                    
                    mergedTasks.push({
                        ...mainTask,
                        discipline: combinedDisciplines,
                        manpower: combinedManpower,
                        manHours: combinedManHours
                    });
                } else {
                    mergedTasks.push(mainTask);
                }
            });

            mergedTasks.forEach(task => {
                const key = task.family || 'Autres';
                if (!groupedByFamily[key]) groupedByFamily[key] = [];
                groupedByFamily[key].push(task);
            });

            const tableHead = [columns.map(c => c.label)];
            const mapTaskToRow = (t: ScheduledTask) => columns.map(col => {
                let val = '';
                switch (col.key) {
                    case 'action': val = t.action; break;
                    case 'ot': val = t.ot || ''; break;
                    case 'avis': val = t.avis || ''; break;
                    case 'equipment': val = t.equipment; break;
                    case 'discipline': val = t.discipline; break;
                    case 'team': val = t.team; break;
                    case 'maintenanceType': val = t.maintenanceType || ''; break;
                    case 'startTime': val = formatDate(t.startTime); break;
                    case 'endTime': val = formatDate(t.endTime); break;
                    case 'manpower': val = String(t.manpower); break;
                    case 'duration': val = t.duration.toFixed(2); break;
                    case 'manHours': val = t.manHours.toFixed(2); break;
                    default: val = '';
                }
                return cleanText(val);
            });

            const columnStyles: Record<string, any> = {};
            let firstNumericColIndex = -1;

            columns.forEach((col, index) => {
                if (['duration', 'manpower', 'manHours'].includes(col.key)) {
                    columnStyles[index] = { halign: 'right' };
                    if (firstNumericColIndex === -1) firstNumericColIndex = index;
                } else if (col.key === 'action') {
                    columnStyles[index] = { cellWidth: 80 };
                } else if (col.key === 'equipment') {
                    columnStyles[index] = { cellWidth: 50 };
                }
            });

            for (const familyName of familyOrder) {
                const tasks = groupedByFamily[familyName];
                if (!tasks) continue;

                const sortedFamilyTasks = tasks.sort((a, b) => a.startTime.getTime() - b.startTime.getTime());
                const tableBody = sortedFamilyTasks.map(mapTaskToRow);

                const minStart = new Date(Math.min(...sortedFamilyTasks.map(t => t.startTime.getTime())));
                const maxEnd = new Date(Math.max(...sortedFamilyTasks.map(t => t.endTime.getTime())));

                let tableFoot = undefined;
                if (showSubtotals) {
                    const totalDuration = sortedFamilyTasks.reduce((sum, t) => sum + t.duration, 0);
                    const totalManHours = sortedFamilyTasks.reduce((sum, t) => sum + t.manHours, 0);
                    const durIdx = columns.findIndex(c => c.key === 'duration');
                    const hhIdx = columns.findIndex(c => c.key === 'manHours');
                    if (firstNumericColIndex > 0) {
                        const footerCells = [];
                        footerCells.push({ content: 'TOTAL GROUPE', colSpan: firstNumericColIndex, styles: { halign: 'center', fontStyle: 'bold' } });
                        for (let i = firstNumericColIndex; i < columns.length; i++) {
                            let content = '';
                            if (i === durIdx) content = totalDuration.toFixed(2);
                            if (i === hhIdx) content = totalManHours.toFixed(2);
                            footerCells.push({ content, styles: { halign: 'right', fontStyle: 'bold' } });
                        }
                        tableFoot = [footerCells];
                    }
                }

                if (currentY + 25 > doc.internal.pageSize.getHeight() - margin) {
                    doc.addPage();
                    currentY = margin;
                }

                const capsuleWidth = pageWidth - (margin * 2);
                drawCapsuleHeader(doc, margin, currentY, capsuleWidth, 8, familyName, sortedFamilyTasks.length, minStart, maxEnd);
                currentY += 10;

                autoTable(doc, {
                    startY: currentY,
                    head: tableHead,
                    body: tableBody,
                    foot: tableFoot,
                    theme: 'striped',
                    headStyles: { fillColor: [71, 85, 105], textColor: 255, fontSize: 10 },
                    footStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold', lineColor: [200, 200, 200], lineWidth: { top: 0.1 } },
                    styles: { fontSize: 9, cellPadding: 2, valign: 'middle', lineColor: [220, 220, 220], lineWidth: 0.1 },
                    columnStyles: columnStyles,
                    rowPageBreak: 'avoid',
                    willDrawCell: (data) => {
                        if (data.section === 'body') {
                            const rowIndex = data.row.index;
                            if (rowIndex < sortedFamilyTasks.length) {
                                const originalTask = sortedFamilyTasks[rowIndex];
                                if (originalTask) {
                                    if (originalTask.maintenanceType?.toLowerCase().includes('corrective')) {
                                        data.cell.styles.fillColor = [254, 226, 226];
                                    }
                                    if (originalTask.isHighRisk && columns[data.column.index].key === 'action') {
                                        data.cell.styles.textColor = [220, 38, 38];
                                        data.cell.styles.fontStyle = 'bold';
                                    }
                                }
                            }
                        }
                    },
                    didDrawPage: (data) => {
                        currentY = data.cursor?.y ? data.cursor.y : margin;
                    },
                    didParseCell: (data) => {
                        if (data.section === 'head' || data.section === 'foot') {
                            if (typeof data.cell.raw === 'string') {
                                data.cell.text = [cleanText(data.cell.raw)];
                            }
                        }
                    }
                });
                currentY = (doc as any).lastAutoTable.finalY + 10;
            }

            const pageCount = doc.getNumberOfPages();
            for (let i = 2; i <= pageCount; i++) {
                doc.setPage(i);
                doc.setFontSize(8);
                doc.setTextColor(150, 150, 150);
                doc.text('PlanneX - Planning par Famille', margin, pageHeight - 8, { align: 'left' });
                doc.text(`Page ${i} / ${pageCount}`, pageWidth - margin, pageHeight - 8, { align: 'right' });
            }

            resolve(doc);
        } catch (error) {
            console.error("Error during PDF generation:", error);
            reject(error);
        }
    });
};
