/**
 * reportDataBuilder.ts
 * Shared analytics builders + HiDPI corporate light-theme canvas chart renderers
 * for PDR, Cost, Readiness, Dashboard, and 4-in-1 Global Executive Reports (PDF & PPTX).
 */

import type {
    SchedulingTaskData,
    PDRItem,
    ScaffoldingRecord,
    HandlingRecord,
    ShutdownParams,
} from '../types';
import {
    getUniquePermitNames,
    taskHasPermit,
    getTaskPermitReadiness,
} from './permitUtils';

export const CORPORATE_PALETTE = [
    '#0F766E', // Teal
    '#2563EB', // Royal Blue
    '#D97706', // Amber
    '#7C3AED', // Violet
    '#059669', // Emerald
    '#DC2626', // Crimson
    '#0891B2', // Cyan
    '#DB2777', // Pink
    '#4F46E5', // Indigo
    '#EA580C', // Orange
];

export interface ChartItem {
    label: string;
    value: number;
    color?: string;
    pct?: number;
}

export interface LineSeries {
    name: string;
    values: number[];
    color: string;
}

export interface CustomKpiSummary {
    title: string;
    value: string;
    subtext?: string;
}

export interface PdrReportData {
    totalItems: number;
    readyItems: number;
    pendingItems: number;
    readinessPct: number;
    totalCost: number;
    pendingCost: number;
    readyCost: number;
    totalQty: number;
    unpricedCount: number;
    byStatus: { status: string; count: number; cost: number; readyCount: number; pct: number; color: string }[];
    byType: { type: string; count: number; cost: number; pct: number; color: string }[];
    sCurve: { labels: string[]; planned: number[]; ready: number[] };
    rows: {
        ot: string;
        sparePart: string;
        type: string;
        unite: string;
        qty: number;
        priceU: number;
        total: number;
        status: string;
        readiness: string;
        isReady: boolean;
        dueDate: string;
    }[];
}

export interface CostReportData {
    totalBudget: number;
    dataCost: number;
    pdrCost: number;
    scaffoldingCost: number;
    handlingCost: number;
    taskCount: number;
    uniqueOtCount: number;
    pricedTaskCount: number;
    unpricedTaskCount: number;
    paretoTop2Pct: number;
    pillars: ChartItem[];
    byFamily: ChartItem[];
    byZone: ChartItem[];
    byCompany: ChartItem[];
    byHandlingType: ChartItem[];
    topTasks: ChartItem[];
    sCurve: { labels: string[]; planned: number[] };
    customKpis: CustomKpiSummary[];
    transactions: {
        ot: string;
        task: string;
        company: string;
        zone: string;
        family: string;
        unite: string;
        qty: number;
        priceU: number;
        addCost: number;
        dataCost: number;
        pdrCost: number;
        scaffCost: number;
        handCost: number;
        total: number;
        pct: number;
    }[];
}

export interface ReadinessCategorySummary {
    id: string;
    label: string;
    required: number;
    ready: number;
    pending: number;
    pct: number;
    color: string;
    isApplicable: boolean;
    urgentPending: number;
}

export interface ReadinessModuleSCurve {
    id: string;
    label: string;
    color: string;
    required: number;
    ready: number;
    pct: number;
    labels: string[];
    planned: number[];
    readySeries: number[];
}

export interface ReadinessDisciplineSummary {
    discipline: string;
    required: number;
    ready: number;
    pending: number;
    pct: number;
}

export interface ReadinessReportData {
    globalPct: number;
    totalRequired: number;
    totalReady: number;
    totalPending: number;
    urgentBlockersCount: number;
    decisionStatus: 'GO ARRET' | 'VIGILANCE' | 'NO-GO' | 'AUCUN PREREQUIS';
    decisionColor: [number, number, number];
    startDateLabel: string;
    tMinusLabel: string;
    categories: ReadinessCategorySummary[];
    sCurve: { labels: string[]; planned: number[]; ready: number[] };
    timeSCurve: { labels: string[]; planned: number[]; ready: number[] };
    moduleSCurves: ReadinessModuleSCurve[];
    byDiscipline: ReadinessDisciplineSummary[];
    pdrByStatus: ChartItem[];
    blockingItems: {
        category: string;
        ot: string;
        task: string;
        equipment: string;
        discipline: string;
        zone: string;
        startDate: string;
        startMs: number;
        isUrgent48h: boolean;
        status: string;
    }[];
}

export interface DashboardTaskSnapshot {
    ot: string;
    title: string;
    discipline: string;
    equipment: string;
    durationH: number;
    manpower: number;
    manHours: number;
    startDate: string;
    team: string;
    permits: string;
}

export interface DashboardReportData {
    totalTasks: number;
    uniqueOts: number;
    totalManHours: number;
    totalDurationHours: number;
    shutdownDurationHours: number;
    shutdownDurationDays: number;
    shutdownStartLabel: string;
    shutdownEndLabel: string;
    scheduledCount: number;
    unscheduledCount: number;
    scheduledPct: number;
    highRiskCount: number;
    highRiskPct: number;
    teamsCount: number;
    totalMobilizedMp: number;
    peakSimultaneousMp: number;
    peakDayLabel: string;
    prevCount: number;
    corrCount: number;
    otherMaintCount: number;
    byDiscipline: {
        discipline: string;
        count: number;
        manHours: number;
        hhSharePct: number;
        durationH: number;
        scheduled: number;
        advPct: number;
        teamsCount: number;
        mobilizedMp: number;
        pct: number;
    }[];
    byZone: ChartItem[];
    byFamily: ChartItem[];
    byFamilyDetailed: {
        family: string;
        count: number;
        scheduled: number;
        durationH: number;
        manHours: number;
        hhPct: number;
        teamsCount: number;
        mobilizedMp: number;
    }[];
    byMaintenanceType: ChartItem[];
    teamsBySize: ChartItem[];
    hseMatrix: ChartItem[];
    permitsSummary: { name: string; required: number; ready: number; pct: number }[];
    unscheduledTasks: DashboardTaskSnapshot[];
    highRiskTasks: DashboardTaskSnapshot[];
}

// ─── Formatting & Sanitization ───────────────────────────────────────────────

export function sanitizePdfText(str: any): string {
    if (str === null || str === undefined) return '';
    return String(str)
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^\x20-\x7E]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

export function fmtMAD(val: number): string {
    const n = Math.round(Number(val) || 0);
    return `${n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} MAD`;
}

export function fmtNum(val: number, decimals = 0): string {
    const n = Number(val) || 0;
    const fixed = n.toFixed(decimals);
    const parts = fixed.split('.');
    parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
    return parts.join('.');
}

function parseFlexDate(val: any): number | null {
    if (!val) return null;
    if (val instanceof Date) return isNaN(val.getTime()) ? null : val.getTime();
    if (typeof val === 'number' && val > 20000) {
        const d = new Date((val - 25569) * 86400 * 1000);
        return isNaN(d.getTime()) ? null : d.getTime();
    }
    const s = String(val).trim();
    if (!s) return null;
    const d1 = new Date(s);
    if (!isNaN(d1.getTime())) return d1.getTime();
    const parts = s.split(/[-/]/);
    if (parts.length === 3) {
        let yr = parseInt(parts[2], 10);
        if (yr < 100) yr += 2000;
        const d2 = new Date(yr, parseInt(parts[1], 10) - 1, parseInt(parts[0], 10));
        if (!isNaN(d2.getTime())) return d2.getTime();
    }
    return null;
}

function fmtShortDate(ts: number): string {
    const d = new Date(ts);
    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    return `${dd}/${mm}`;
}

// ─── 1. PDR Data Builder ─────────────────────────────────────────────────────

export function buildPdrReportData(pdrItems: PDRItem[], tasks: SchedulingTaskData[] = []): PdrReportData {
    const items = pdrItems || [];
    const totalItems = items.length;
    const readyItems = items.filter(p => Number(p.readiness) === 1).length;
    const pendingItems = totalItems - readyItems;
    const readinessPct = totalItems > 0 ? (readyItems / totalItems) * 100 : 0;

    // Map OT -> earliest linked task start timestamp so PDR inherits real planned start when dueDate is N/A
    const otStartMap = new Map<string, number>();
    (tasks || []).forEach(t => {
        if (t.OT && t['START DATE']) {
            const ms = new Date(t['START DATE']).getTime();
            if (!isNaN(ms)) {
                const key = String(t.OT).trim();
                const prev = otStartMap.get(key);
                if (prev === undefined || ms < prev) otStartMap.set(key, ms);
            }
        }
    });

    let totalCost = 0;
    let pendingCost = 0;
    let readyCost = 0;
    let totalQty = 0;
    let unpricedCount = 0;
    const statusMap = new Map<string, { count: number; cost: number; readyCount: number }>();
    const typeMap = new Map<string, { count: number; cost: number }>();

    const datedPoints: { ts: number; ready: boolean }[] = [];

    const rows = items.map(p => {
        const qty = Number(p.qty) || 0;
        const priceU = Number(p.priceU) || 0;
        const total = qty * priceU;
        const isReady = Number(p.readiness) === 1;
        totalCost += total;
        totalQty += qty;
        if (isReady) readyCost += total;
        else pendingCost += total;
        if (total <= 0) unpricedCount++;

        const st = (p.status || 'En attente').trim() || 'En attente';
        const prevSt = statusMap.get(st) || { count: 0, cost: 0, readyCount: 0 };
        prevSt.count += 1;
        prevSt.cost += total;
        if (isReady) prevSt.readyCount += 1;
        statusMap.set(st, prevSt);

        const tp = (p.type || 'PDR').trim() || 'PDR';
        const prevTp = typeMap.get(tp) || { count: 0, cost: 0 };
        prevTp.count += 1;
        prevTp.cost += total;
        typeMap.set(tp, prevTp);

        const otStr = String(p.OT || '').trim();
        const dueTs = parseFlexDate(p.dueDate);
        const linkedTaskTs = otStr ? otStartMap.get(otStr) ?? null : null;
        const effectiveTs = dueTs ?? linkedTaskTs;
        if (effectiveTs !== null) {
            datedPoints.push({ ts: effectiveTs, ready: isReady });
        }

        const effectiveDateLabel =
            dueTs !== null
                ? fmtShortDate(dueTs)
                : linkedTaskTs !== null
                  ? fmtShortDate(linkedTaskTs)
                  : p.dueDate && String(p.dueDate).trim() !== '' && String(p.dueDate).trim().toUpperCase() !== 'N/A'
                    ? String(p.dueDate).trim()
                    : 'Non planifiee';

        return {
            ot: otStr || '-',
            sparePart: String(p.sparePart || '-').trim() || '-',
            type: tp,
            unite: String(p.unite || '-'),
            qty,
            priceU,
            total,
            status: st,
            readiness: isReady ? 'PRET' : 'EN ATTENTE',
            isReady,
            dueDate: effectiveDateLabel,
        };
    });

    // Sort inventory: Missing first -> highest budget first
    rows.sort((a, b) => {
        if (a.isReady !== b.isReady) return a.isReady ? 1 : -1;
        return b.total - a.total;
    });

    const byStatus = Array.from(statusMap.entries())
        .sort((a, b) => b[1].cost - a[1].cost || b[1].count - a[1].count)
        .map(([status, v], i) => ({
            status,
            count: v.count,
            cost: v.cost,
            readyCount: v.readyCount,
            pct: totalItems > 0 ? (v.count / totalItems) * 100 : 0,
            color: CORPORATE_PALETTE[i % CORPORATE_PALETTE.length],
        }));

    const byType = Array.from(typeMap.entries())
        .sort((a, b) => b[1].cost - a[1].cost)
        .map(([type, v], i) => ({
            type,
            count: v.count,
            cost: v.cost,
            pct: totalCost > 0 ? (v.cost / totalCost) * 100 : 0,
            color: CORPORATE_PALETTE[i % CORPORATE_PALETTE.length],
        }));

    // Build TRUE cumulative S-curve from dueDate or linked task start date
    datedPoints.sort((a, b) => a.ts - b.ts);
    const bucketMap = new Map<string, { planned: number; ready: number }>();
    datedPoints.forEach(d => {
        const lbl = fmtShortDate(d.ts);
        const b = bucketMap.get(lbl) || { planned: 0, ready: 0 };
        b.planned += 1;
        if (d.ready) b.ready += 1;
        bucketMap.set(lbl, b);
    });

    const labels: string[] = [];
    const planned: number[] = [];
    const ready: number[] = [];
    let cumP = 0;
    let cumR = 0;
    Array.from(bucketMap.entries()).slice(0, 18).forEach(([lbl, b]) => {
        cumP += b.planned;
        cumR += b.ready;
        labels.push(lbl);
        planned.push(cumP);
        ready.push(cumR);
    });

    return {
        totalItems,
        readyItems,
        pendingItems,
        readinessPct,
        totalCost,
        pendingCost,
        readyCost,
        totalQty,
        unpricedCount,
        byStatus,
        byType,
        sCurve: { labels, planned, ready },
        rows,
    };
}

// ─── 2. Cost Data Builder ────────────────────────────────────────────────────

export function buildCostReportData(
    tasks: SchedulingTaskData[],
    pdrItems: PDRItem[] = [],
    scaffoldingRecords: ScaffoldingRecord[] = [],
    handlingRecords: HandlingRecord[] = [],
    includeUnlinked = true,
    customKpis: CustomKpiSummary[] = []
): CostReportData {
    const taskList = tasks || [];

    // Pre-group PDR, Scaffolding, Handling by OT
    const pdrByOt = new Map<string, number>();
    pdrItems.forEach(p => {
        const ot = String(p.OT || '').trim();
        if (!ot || ot === '0' || ot === 'NA') return;
        pdrByOt.set(ot, (pdrByOt.get(ot) || 0) + ((Number(p.qty) || 0) * (Number(p.priceU) || 0)));
    });

    const scaffByOt = new Map<string, number>();
    scaffoldingRecords.forEach(r => {
        const ot = String(r.OT || '').trim();
        if (!ot || ot === '0' || ot === 'NA') return;
        const c = Number(r.totalPrice) || (((Number(r.QT) || 0) * (Number(r.priceU) || 0)) + (Number(r.additionalCost) || 0));
        scaffByOt.set(ot, (scaffByOt.get(ot) || 0) + c);
    });

    const handByOt = new Map<string, number>();
    const handTypeMap = new Map<string, number>();
    handlingRecords.forEach(r => {
        const ot = String(r.OT || '').trim();
        const c = Number(r.totalPrice) || (((Number(r.QT ?? r.hours) || 0) * (Number(r.priceU) || 0)) + (Number(r.additionalCost) || 0));
        if (ot && ot !== '0' && ot !== 'NA') {
            handByOt.set(ot, (handByOt.get(ot) || 0) + c);
        }
        const ht = (r.handlingType || 'Autre Engin').trim() || 'Autre Engin';
        handTypeMap.set(ht, (handTypeMap.get(ht) || 0) + c);
    });

    const seenOts = new Set<string>();
    const uniqueOts = new Set<string>();
    const familyMap = new Map<string, number>();
    const zoneMap = new Map<string, number>();
    const companyMap = new Map<string, number>();
    const dateCostByDayTs = new Map<number, number>();

    let dataCostTotal = 0;
    let pdrCostTotal = 0;
    let scaffCostTotal = 0;
    let handCostTotal = 0;

    const rawTransactions = taskList.map(t => {
        const ot = String(t.OT || '').trim();
        const validOt = ot !== '' && ot !== '0' && ot !== 'NA' && ot !== 'null';
        if (validOt) uniqueOts.add(ot);
        const isLead = validOt && !seenOts.has(ot);
        if (validOt) seenOts.add(ot);

        const qty = Number(t.QT) || 0;
        const priceU = Number(t['Prix U']) || 0;
        const addCost = Number(t['Additional Cost']) || 0;
        const dataCost = t['DATA_COST'] !== undefined ? Number(t['DATA_COST']) || 0 : (qty * priceU) + addCost;

        const pdrCost = isLead ? (pdrByOt.has(ot) ? pdrByOt.get(ot)! : (Number(t['PDR COST']) || 0)) : 0;
        const scaffCost = isLead ? (scaffByOt.has(ot) ? scaffByOt.get(ot)! : (Number(t['SCAFFOLDING COST']) || 0)) : 0;
        const handCost = isLead ? (handByOt.has(ot) ? handByOt.get(ot)! : (Number(t['HANDLING COST']) || 0)) : 0;
        const total = dataCost + pdrCost + scaffCost + handCost;

        dataCostTotal += dataCost;
        pdrCostTotal += pdrCost;
        scaffCostTotal += scaffCost;
        handCostTotal += handCost;

        const fam = (t.FAMILLE || 'Sans Famille').trim() || 'Sans Famille';
        const zn = (t.ZONE || 'Sans Zone').trim() || 'Sans Zone';
        const comp = (t.COMPANY || 'Non Assigne').trim() || 'Non Assigne';
        familyMap.set(fam, (familyMap.get(fam) || 0) + total);
        zoneMap.set(zn, (zoneMap.get(zn) || 0) + total);
        companyMap.set(comp, (companyMap.get(comp) || 0) + total);

        const ts = parseFlexDate(t['START DATE']);
        if (ts) {
            const dObj = new Date(ts);
            dObj.setHours(0, 0, 0, 0);
            const dayTs = dObj.getTime();
            dateCostByDayTs.set(dayTs, (dateCostByDayTs.get(dayTs) || 0) + total);
        }

        return {
            ot: ot || '-',
            task: String(t['GLOBAL TASKS'] || '-'),
            company: comp,
            zone: zn,
            family: fam,
            unite: String(t.Unite || '-'),
            qty,
            priceU,
            addCost,
            dataCost,
            pdrCost,
            scaffCost,
            handCost,
            total,
        };
    });

    // Include unlinked PDR / Scaffolding / Handling when unfiltered (Option A)
    if (includeUnlinked) {
        pdrByOt.forEach((cost, ot) => {
            if (!seenOts.has(ot)) pdrCostTotal += cost;
        });
        pdrItems.forEach(p => {
            const ot = String(p.OT || '').trim();
            if (!ot || ot === '0' || ot === 'NA') {
                pdrCostTotal += (Number(p.qty) || 0) * (Number(p.priceU) || 0);
            }
        });
        scaffByOt.forEach((cost, ot) => {
            if (!seenOts.has(ot)) scaffCostTotal += cost;
        });
        handByOt.forEach((cost, ot) => {
            if (!seenOts.has(ot)) handCostTotal += cost;
        });
    }

    const totalBudget = dataCostTotal + pdrCostTotal + scaffCostTotal + handCostTotal;

    const transactions = rawTransactions
        .map(r => ({
            ...r,
            pct: totalBudget > 0 ? (r.total / totalBudget) * 100 : 0,
        }))
        .sort((a, b) => b.total - a.total);

    const pricedTaskCount = transactions.filter(r => r.total > 0).length;
    const unpricedTaskCount = transactions.length - pricedTaskCount;
    const top2Sum = transactions.slice(0, 2).reduce((s, r) => s + r.total, 0);
    const paretoTop2Pct = totalBudget > 0 ? (top2Sum / totalBudget) * 100 : 0;

    const topTasks: ChartItem[] = transactions
        .filter(r => r.total > 0)
        .slice(0, 6)
        .map((r, i) => ({
            label: `${r.ot !== '-' ? `#${r.ot} ` : ''}${r.task}`,
            value: r.total,
            pct: r.pct,
            color: CORPORATE_PALETTE[i % CORPORATE_PALETTE.length],
        }));

    const toItems = (map: Map<string, number>, limit = 10): ChartItem[] =>
        Array.from(map.entries())
            .filter(([, v]) => v > 0)
            .sort((a, b) => b[1] - a[1])
            .slice(0, limit)
            .map(([label, value], i) => ({
                label,
                value,
                pct: totalBudget > 0 ? (value / totalBudget) * 100 : 0,
                color: CORPORATE_PALETTE[i % CORPORATE_PALETTE.length],
            }));

    const pillars: ChartItem[] = [
        { label: 'Execution (DATA)', value: dataCostTotal, color: '#2563EB', pct: totalBudget > 0 ? (dataCostTotal / totalBudget) * 100 : 0 },
        { label: 'PDR (Pieces)', value: pdrCostTotal, color: '#D97706', pct: totalBudget > 0 ? (pdrCostTotal / totalBudget) * 100 : 0 },
        { label: 'Echafaudage', value: scaffCostTotal, color: '#7C3AED', pct: totalBudget > 0 ? (scaffCostTotal / totalBudget) * 100 : 0 },
        { label: 'Manutention', value: handCostTotal, color: '#0891B2', pct: totalBudget > 0 ? (handCostTotal / totalBudget) * 100 : 0 },
    ];

    const sLabels: string[] = [];
    const sPlanned: number[] = [];
    let cum = 0;
    Array.from(dateCostByDayTs.entries())
        .sort((a, b) => a[0] - b[0])
        .slice(0, 24)
        .forEach(([dayTs, val]) => {
            cum += val;
            sLabels.push(fmtShortDate(dayTs));
            sPlanned.push(Math.round(cum));
        });

    return {
        totalBudget,
        dataCost: dataCostTotal,
        pdrCost: pdrCostTotal,
        scaffoldingCost: scaffCostTotal,
        handlingCost: handCostTotal,
        taskCount: taskList.length,
        uniqueOtCount: uniqueOts.size,
        pricedTaskCount,
        unpricedTaskCount,
        paretoTop2Pct,
        pillars,
        byFamily: toItems(familyMap, 10),
        byZone: toItems(zoneMap, 10),
        byCompany: toItems(companyMap, 10),
        byHandlingType: toItems(handTypeMap, 10),
        topTasks,
        sCurve: { labels: sLabels, planned: sPlanned },
        customKpis,
        transactions,
    };
}

// ─── 3. Readiness Data Builder ───────────────────────────────────────────────

export function buildReadinessReportData(
    tasks: SchedulingTaskData[],
    pdrItems: PDRItem[] = []
): ReadinessReportData {
    const taskList = tasks || [];
    const categories: ReadinessCategorySummary[] = [];
    const blockingItems: ReadinessReportData['blockingItems'] = [];

    const checkFlag = (v: any) =>
        typeof v === 'string'
            ? v.trim() !== '' && v.trim() !== '0' && v.toLowerCase() !== 'non'
            : v === 1 || v === true;

    const getTaskStartMs = (t: SchedulingTaskData): number => {
        if (!t['START DATE']) return Number.MAX_SAFE_INTEGER;
        const ms = new Date(t['START DATE']).getTime();
        return isNaN(ms) ? Number.MAX_SAFE_INTEGER : ms;
    };

    const fmtStartShort = (ms: number): string => {
        if (!ms || ms === Number.MAX_SAFE_INTEGER) return 'Non planifiee';
        return new Date(ms).toLocaleString('fr-FR', {
            day: '2-digit',
            month: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
        });
    };

    const validStarts = taskList
        .map(getTaskStartMs)
        .filter(ms => ms !== Number.MAX_SAFE_INTEGER);
    const minStartMs = validStarts.length > 0 ? Math.min(...validStarts) : null;
    const maxStartMs = validStarts.length > 0 ? Math.max(...validStarts) : null;

    const startDateLabel = minStartMs
        ? new Date(minStartMs).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' })
        : 'N/A';
    const tMinusLabel = minStartMs
        ? (() => {
              const diffDays = Math.ceil((minStartMs - Date.now()) / 86_400_000);
              return diffDays > 0 ? `J-${diffDays}` : diffDays === 0 ? 'J0' : `J+${Math.abs(diffDays)}`;
          })()
        : '';

    const isTaskUrgent48h = (t: SchedulingTaskData): boolean => {
        if (t.isCritical || t.isKeyEvent) return true;
        if (!minStartMs) return false;
        const ms = getTaskStartMs(t);
        return ms !== Number.MAX_SAFE_INTEGER && ms <= minStartMs + 48 * 3_600_000;
    };

    // Map OT -> Task metadata (discipline + startMs) so PDR items inherit discipline & urgency when linked
    const otTaskMap = new Map<string, { discipline: string; startMs: number; urgent: boolean }>();
    taskList.forEach(t => {
        if (t.OT) {
            const key = String(t.OT).trim();
            const sms = getTaskStartMs(t);
            const prev = otTaskMap.get(key);
            if (!prev || sms < prev.startMs) {
                otTaskMap.set(key, {
                    discipline: String(t.DISCIPLINE || 'Autre'),
                    startMs: sms,
                    urgent: isTaskUrgent48h(t),
                });
            }
        }
    });

    const discAcc: Record<string, { required: number; ready: number }> = {};
    const addDiscStat = (disc: string, isReady: boolean) => {
        const key = disc && disc !== '-' ? disc : 'Non affecte';
        if (!discAcc[key]) discAcc[key] = { required: 0, ready: 0 };
        discAcc[key].required++;
        if (isReady) discAcc[key].ready++;
    };

    let urgentBlockersCount = 0;

    // 1. Scaffolding
    const scaffReq = taskList.filter(t => checkFlag(t['Scaffolding Required']));
    const scaffReady = scaffReq.filter(t => checkFlag(t['Scaffolding Readiness']));
    let scaffUrgent = 0;
    scaffReq.forEach(t => {
        const rdy = checkFlag(t['Scaffolding Readiness']);
        addDiscStat(String(t.DISCIPLINE || 'Autre'), rdy);
        if (!rdy) {
            const urg = isTaskUrgent48h(t);
            if (urg) {
                scaffUrgent++;
                urgentBlockersCount++;
            }
            const sms = getTaskStartMs(t);
            blockingItems.push({
                category: 'Echafaudage',
                ot: String(t.OT || '-'),
                task: String(t['GLOBAL TASKS'] || '-'),
                equipment: String(t['Nom Equipement'] || '-'),
                discipline: String(t.DISCIPLINE || '-'),
                zone: String(t.ZONE || '-'),
                startDate: fmtStartShort(sms),
                startMs: sms,
                isUrgent48h: urg,
                status: 'EN ATTENTE',
            });
        }
    });
    categories.push({
        id: 'scaffolding',
        label: 'Echafaudage',
        required: scaffReq.length,
        ready: scaffReady.length,
        pending: scaffReq.length - scaffReady.length,
        pct: scaffReq.length > 0 ? (scaffReady.length / scaffReq.length) * 100 : 0,
        color: '#D97706',
        isApplicable: scaffReq.length > 0,
        urgentPending: scaffUrgent,
    });

    // 2. Handling
    const handReq = taskList.filter(t => checkFlag(t['Handling required']));
    const handReady = handReq.filter(t => checkFlag(t['Handling Readiness']));
    let handUrgent = 0;
    handReq.forEach(t => {
        const rdy = checkFlag(t['Handling Readiness']);
        addDiscStat(String(t.DISCIPLINE || 'Autre'), rdy);
        if (!rdy) {
            const urg = isTaskUrgent48h(t);
            if (urg) {
                handUrgent++;
                urgentBlockersCount++;
            }
            const sms = getTaskStartMs(t);
            blockingItems.push({
                category: 'Manutention',
                ot: String(t.OT || '-'),
                task: String(t['GLOBAL TASKS'] || '-'),
                equipment: String(t['Nom Equipement'] || '-'),
                discipline: String(t.DISCIPLINE || '-'),
                zone: String(t.ZONE || '-'),
                startDate: fmtStartShort(sms),
                startMs: sms,
                isUrgent48h: urg,
                status: 'EN ATTENTE',
            });
        }
    });
    categories.push({
        id: 'handling',
        label: 'Manutention',
        required: handReq.length,
        ready: handReady.length,
        pending: handReq.length - handReady.length,
        pct: handReq.length > 0 ? (handReady.length / handReq.length) * 100 : 0,
        color: '#059669',
        isApplicable: handReq.length > 0,
        urgentPending: handUrgent,
    });

    // 3. PDR
    const pdrReadyCount = pdrItems.filter(p => Number(p.readiness) === 1).length;
    const pdrStatusCounts: Record<string, number> = {};
    let pdrUrgent = 0;
    pdrItems.forEach(p => {
        const rdy = Number(p.readiness) === 1;
        const otKey = String(p.otRef || p.OT || '').trim();
        const linked = otKey ? otTaskMap.get(otKey) : undefined;
        if (linked) addDiscStat(linked.discipline, rdy);
        if (!rdy) {
            const stLbl = String(p.status || 'En attente').trim() || 'En attente';
            pdrStatusCounts[stLbl] = (pdrStatusCounts[stLbl] || 0) + 1;
            const urg = linked?.urgent ?? false;
            if (urg) {
                pdrUrgent++;
                urgentBlockersCount++;
            }
            const sms = linked?.startMs ?? Number.MAX_SAFE_INTEGER;
            blockingItems.push({
                category: 'PDR',
                ot: otKey || '-',
                task: String(p.sparePart || '-'),
                equipment: String(p.type || 'PDR'),
                discipline: stLbl,
                zone: String(p.dueDate && p.dueDate !== 'N/A' ? p.dueDate : fmtStartShort(sms)),
                startDate: linked ? fmtStartShort(sms) : (p.dueDate && p.dueDate !== 'N/A' ? String(p.dueDate) : 'Non planifiee'),
                startMs: sms,
                isUrgent48h: urg,
                status: 'NON DISPONIBLE',
            });
        }
    });
    categories.push({
        id: 'pdr',
        label: 'PDR (Pieces)',
        required: pdrItems.length,
        ready: pdrReadyCount,
        pending: pdrItems.length - pdrReadyCount,
        pct: pdrItems.length > 0 ? (pdrReadyCount / pdrItems.length) * 100 : 0,
        color: '#0891B2',
        isApplicable: pdrItems.length > 0,
        urgentPending: pdrUrgent,
    });

    // 4. Dynamic Permits
    const permitNames = getUniquePermitNames(taskList);
    permitNames.forEach((pName, idx) => {
        const req = taskList.filter(t => taskHasPermit(t, pName));
        const rdy = req.filter(t => getTaskPermitReadiness(t, pName) === 1);
        let permUrgent = 0;
        req.forEach(t => {
            const isOk = getTaskPermitReadiness(t, pName) === 1;
            addDiscStat(String(t.DISCIPLINE || 'Autre'), isOk);
            if (!isOk) {
                const urg = isTaskUrgent48h(t);
                if (urg) {
                    permUrgent++;
                    urgentBlockersCount++;
                }
                const sms = getTaskStartMs(t);
                blockingItems.push({
                    category: pName,
                    ot: String(t.OT || '-'),
                    task: String(t['GLOBAL TASKS'] || '-'),
                    equipment: String(t['Nom Equipement'] || '-'),
                    discipline: String(t.DISCIPLINE || '-'),
                    zone: String(t.ZONE || '-'),
                    startDate: fmtStartShort(sms),
                    startMs: sms,
                    isUrgent48h: urg,
                    status: 'NON VALIDE',
                });
            }
        });
        categories.push({
            id: `permit_${idx}`,
            label: pName,
            required: req.length,
            ready: rdy.length,
            pending: req.length - rdy.length,
            pct: req.length > 0 ? (rdy.length / req.length) * 100 : 0,
            color: CORPORATE_PALETTE[(idx + 3) % CORPORATE_PALETTE.length],
            isApplicable: req.length > 0,
            urgentPending: permUrgent,
        });
    });

    // Sort blocking items: Urgent 48h first, then earliest Start Date, then non-PDR/PDR cleanly
    blockingItems.sort((a, b) => {
        if (a.isUrgent48h !== b.isUrgent48h) return a.isUrgent48h ? -1 : 1;
        return a.startMs - b.startMs;
    });

    const totalRequired = categories.reduce((s, c) => s + c.required, 0);
    const totalReady = categories.reduce((s, c) => s + c.ready, 0);
    const totalPending = totalRequired - totalReady;
    const globalPct = totalRequired > 0 ? (totalReady / totalRequired) * 100 : 0;

    let decisionStatus: ReadinessReportData['decisionStatus'] = 'NO-GO';
    let decisionColor: [number, number, number] = [220, 38, 38];
    if (totalRequired === 0) {
        decisionStatus = 'AUCUN PREREQUIS';
        decisionColor = [100, 116, 139];
    } else if (globalPct >= 95 && urgentBlockersCount === 0) {
        decisionStatus = 'GO ARRET';
        decisionColor = [5, 150, 105];
    } else if (globalPct >= 70) {
        decisionStatus = 'VIGILANCE';
        decisionColor = [217, 119, 6];
    }

    // ── TRUE TIME-BASED S-CURVES (GLOBAL + PER ACTIVE MODULE) ──
    const dayBuckets: number[] = [];
    if (minStartMs !== null && maxStartMs !== null) {
        const cur = new Date(minStartMs);
        cur.setHours(23, 59, 59, 999);
        const endLimit = maxStartMs + 86_400_000;
        let guard = 0;
        while (cur.getTime() <= endLimit && guard < 45) {
            dayBuckets.push(cur.getTime());
            cur.setDate(cur.getDate() + 1);
            guard++;
        }
    }
    if (dayBuckets.length === 0) {
        dayBuckets.push(Date.now());
    }

    const timeLabels = dayBuckets.map(ts =>
        new Date(ts).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' })
    );
    const globalPlannedSeries: number[] = [];
    const globalReadySeries: number[] = [];

    const modulePlannedMap: Record<string, number[]> = {};
    const moduleReadyMap: Record<string, number[]> = {};
    categories.forEach(c => {
        modulePlannedMap[c.id] = [];
        moduleReadyMap[c.id] = [];
    });

    dayBuckets.forEach(ts => {
        let gP = 0;
        let gR = 0;

        // Scaffolding
        const scP = scaffReq.filter(t => getTaskStartMs(t) <= ts).length;
        const scR = scaffReady.filter(t => getTaskStartMs(t) <= ts).length;
        modulePlannedMap['scaffolding'].push(scP);
        moduleReadyMap['scaffolding'].push(scR);
        gP += scP;
        gR += scR;

        // Handling
        const hdP = handReq.filter(t => getTaskStartMs(t) <= ts).length;
        const hdR = handReady.filter(t => getTaskStartMs(t) <= ts).length;
        modulePlannedMap['handling'].push(hdP);
        moduleReadyMap['handling'].push(hdR);
        gP += hdP;
        gR += hdR;

        // PDR (cumulated by linked OT start date, or included from Day 1 if unlinked)
        const pdrP = pdrItems.filter(p => {
            const otKey = String(p.otRef || p.OT || '').trim();
            const linked = otKey ? otTaskMap.get(otKey) : undefined;
            return !linked || linked.startMs === Number.MAX_SAFE_INTEGER || linked.startMs <= ts;
        }).length;
        const pdrR = pdrItems.filter(p => {
            if (Number(p.readiness) !== 1) return false;
            const otKey = String(p.otRef || p.OT || '').trim();
            const linked = otKey ? otTaskMap.get(otKey) : undefined;
            return !linked || linked.startMs === Number.MAX_SAFE_INTEGER || linked.startMs <= ts;
        }).length;
        modulePlannedMap['pdr'].push(pdrP);
        moduleReadyMap['pdr'].push(pdrR);
        gP += pdrP;
        gR += pdrR;

        // Dynamic Permits
        permitNames.forEach((pName, idx) => {
            const cid = `permit_${idx}`;
            const pReq = taskList.filter(t => taskHasPermit(t, pName) && getTaskStartMs(t) <= ts);
            const pRdy = pReq.filter(t => getTaskPermitReadiness(t, pName) === 1);
            modulePlannedMap[cid].push(pReq.length);
            moduleReadyMap[cid].push(pRdy.length);
            gP += pReq.length;
            gR += pRdy.length;
        });

        globalPlannedSeries.push(gP);
        globalReadySeries.push(gR);
    });

    const moduleSCurves: ReadinessModuleSCurve[] = categories
        .filter(c => c.isApplicable)
        .sort((a, b) => b.pending - a.pending || b.required - a.required)
        .map(c => ({
            id: c.id,
            label: c.label,
            color: c.color,
            required: c.required,
            ready: c.ready,
            pct: c.pct,
            labels: timeLabels,
            planned: modulePlannedMap[c.id] || [],
            readySeries: moduleReadyMap[c.id] || [],
        }));

    const byDiscipline: ReadinessDisciplineSummary[] = Object.entries(discAcc)
        .map(([discipline, s]) => ({
            discipline,
            required: s.required,
            ready: s.ready,
            pending: s.required - s.ready,
            pct: s.required > 0 ? (s.ready / s.required) * 100 : 100,
        }))
        .sort((a, b) => b.pending - a.pending || b.required - a.required);

    const pdrByStatus: ChartItem[] = Object.entries(pdrStatusCounts)
        .map(([label, value], idx) => ({
            label,
            value,
            color: CORPORATE_PALETTE[idx % CORPORATE_PALETTE.length],
        }))
        .sort((a, b) => b.value - a.value);

    // Keep legacy sCurve populated with true timeSCurve for PPT/consumers
    return {
        globalPct,
        totalRequired,
        totalReady,
        totalPending,
        urgentBlockersCount,
        decisionStatus,
        decisionColor,
        startDateLabel,
        tMinusLabel,
        categories,
        sCurve: { labels: timeLabels, planned: globalPlannedSeries, ready: globalReadySeries },
        timeSCurve: { labels: timeLabels, planned: globalPlannedSeries, ready: globalReadySeries },
        moduleSCurves,
        byDiscipline,
        pdrByStatus,
        blockingItems,
    };
}

// ─── 4. Dashboard Data Builder ───────────────────────────────────────────────

export function buildDashboardReportData(
    tasks: SchedulingTaskData[],
    shutdownParams?: ShutdownParams | null
): DashboardReportData {
    const taskList = tasks || [];
    const totalTasks = taskList.length;
    const uniqueOts = new Set(
        taskList.map(t => String(t.OT || '').trim()).filter(ot => ot && ot !== '0' && ot !== 'NA' && ot !== 'null')
    ).size;

    const cleanTeamLbl = (raw: string, disc: string) => {
        const t = String(raw || '').trim();
        const d = String(disc || '').trim();
        if (!d || !t) return t || 'Equipe';
        if (t.toLowerCase().startsWith(d.toLowerCase() + ' ')) {
            const s = t.slice(d.length).trim();
            if (s) return s;
        }
        return t;
    };

    const fmtShortDate = (raw?: string | Date | null) => {
        if (!raw) return 'Non planifiee';
        const d = raw instanceof Date ? raw : new Date(raw);
        if (isNaN(d.getTime())) return 'Non planifiee';
        return d.toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    };

    let totalManHours = 0;
    let totalDurationHours = 0;
    let scheduledCount = 0;
    let highRiskCount = 0;
    let prevCount = 0;
    let corrCount = 0;
    let otherMaintCount = 0;

    const globalTeams = new Map<string, number>();
    const allShifts: { startMs: number; endMs: number; manpower: number }[] = [];

    const discMap = new Map<
        string,
        { count: number; manHours: number; durationH: number; scheduled: number; teams: Map<string, number> }
    >();
    const zoneMap = new Map<string, number>();
    const famMap = new Map<string, number>();
    const famDetailedMap = new Map<
        string,
        { count: number; scheduled: number; durationH: number; manHours: number; teams: Map<string, number> }
    >();
    const maintMap = new Map<string, number>();

    const permitNames = getUniquePermitNames(taskList);
    const unscheduledTasks: DashboardTaskSnapshot[] = [];
    const highRiskTasks: DashboardTaskSnapshot[] = [];

    taskList.forEach(t => {
        const dur = Number(t.DUREE) || 0;
        const mp = Number(t.EFFECTIF) || 1;
        const hh = t['Heures-Homme'] && Number(t['Heures-Homme']) > 0 ? Number(t['Heures-Homme']) : dur * mp;
        totalManHours += hh;
        totalDurationHours += dur;

        const isSched = !!(t.isScheduled && t['START DATE'] && t['END DATE']);
        if (isSched) scheduledCount++;

        // FIX: Check BOTH THR === 1 AND COMMENTAIRE HSE === 1!
        const isHighRisk = Number(t.THR) === 1 || Number(t['COMMENTAIRE HSE']) === 1;
        if (isHighRisk) highRiskCount++;

        const disc = (t.DISCIPLINE || 'Sans Discipline').trim() || 'Sans Discipline';
        const dPrev = discMap.get(disc) || { count: 0, manHours: 0, durationH: 0, scheduled: 0, teams: new Map() };
        dPrev.count++;
        dPrev.manHours += hh;
        dPrev.durationH += dur;
        if (isSched) dPrev.scheduled++;

        const fam = (t.FAMILLE || 'Sans Famille').trim() || 'Sans Famille';
        const fPrev = famDetailedMap.get(fam) || { count: 0, scheduled: 0, durationH: 0, manHours: 0, teams: new Map() };
        fPrev.count++;
        if (isSched) fPrev.scheduled++;
        fPrev.durationH += dur;
        fPrev.manHours += hh;

        const taskTeamLabels: string[] = [];
        if (isSched) {
            if (Array.isArray(t.shiftAssignments) && t.shiftAssignments.length > 0) {
                t.shiftAssignments.forEach(s => {
                    const lbl = cleanTeamLbl(s.teamType || t["TYPE D'EQUIPE"] || `${disc} EQ1`, disc);
                    const key = `${disc}::${lbl}`;
                    const sz = s.manpower || mp;
                    globalTeams.set(key, Math.max(globalTeams.get(key) || 0, sz));
                    dPrev.teams.set(key, Math.max(dPrev.teams.get(key) || 0, sz));
                    fPrev.teams.set(key, Math.max(fPrev.teams.get(key) || 0, sz));
                    if (!taskTeamLabels.includes(lbl)) taskTeamLabels.push(lbl);

                    const st = s.startTime instanceof Date ? s.startTime : new Date(s.startTime);
                    const et = s.endTime instanceof Date ? s.endTime : new Date(s.endTime);
                    if (!isNaN(st.getTime()) && !isNaN(et.getTime()) && et.getTime() > st.getTime()) {
                        allShifts.push({ startMs: st.getTime(), endMs: et.getTime(), manpower: sz });
                    }
                });
            } else if (t["TYPE D'EQUIPE"]) {
                const lbl = cleanTeamLbl(t["TYPE D'EQUIPE"], disc);
                const key = `${disc}::${lbl}`;
                globalTeams.set(key, Math.max(globalTeams.get(key) || 0, mp));
                dPrev.teams.set(key, Math.max(dPrev.teams.get(key) || 0, mp));
                fPrev.teams.set(key, Math.max(fPrev.teams.get(key) || 0, mp));
                taskTeamLabels.push(lbl);

                const st = t['START DATE'] instanceof Date ? t['START DATE'] : new Date(t['START DATE']!);
                const et = t['END DATE'] instanceof Date ? t['END DATE'] : new Date(t['END DATE']!);
                if (!isNaN(st.getTime()) && !isNaN(et.getTime()) && et.getTime() > st.getTime()) {
                    allShifts.push({ startMs: st.getTime(), endMs: et.getTime(), manpower: mp });
                }
            }
        }

        discMap.set(disc, dPrev);
        famDetailedMap.set(fam, fPrev);

        const zn = (t.ZONE || 'Sans Zone').trim() || 'Sans Zone';
        zoneMap.set(zn, (zoneMap.get(zn) || 0) + 1);
        famMap.set(fam, (famMap.get(fam) || 0) + 1);

        const mt = (t['Type de Maintenance'] || 'Non Specifie').trim() || 'Non Specifie';
        maintMap.set(mt, (maintMap.get(mt) || 0) + 1);
        const mtLow = mt.toLowerCase();
        if (mtLow.includes('prev') || mtLow.includes('préventiv')) prevCount++;
        else if (mtLow.includes('corr')) corrCount++;
        else otherMaintCount++;

        const taskPermits = permitNames.filter(pn => taskHasPermit(t, pn)).join(', ') || '-';
        const snap: DashboardTaskSnapshot = {
            ot: String(t.OT || '-'),
            title: String(t['GLOBAL TASKS'] || `Tache #${t.id}`),
            discipline: disc,
            equipment: String(t['Nom Equipement'] || '-'),
            durationH: dur,
            manpower: mp,
            manHours: hh,
            startDate: fmtShortDate(t['START DATE']),
            team: taskTeamLabels.join(' / ') || '-',
            permits: taskPermits,
        };
        if (!isSched) unscheduledTasks.push(snap);
        if (isHighRisk) highRiskTasks.push(snap);
    });

    // Compute true simultaneous peak via sweep-line
    let peakSimultaneousMp = 0;
    let peakMs: number | null = null;
    if (allShifts.length > 0) {
        const evs: { t: number; type: 's' | 'e'; mp: number }[] = [];
        allShifts.forEach(s => {
            evs.push({ t: s.startMs, type: 's', mp: s.manpower });
            evs.push({ t: s.endMs, type: 'e', mp: s.manpower });
        });
        evs.sort((a, b) => a.t - b.t || (a.type === 'e' ? -1 : 1));
        let cur = 0;
        for (let i = 0; i < evs.length; i++) {
            cur += evs[i].type === 's' ? evs[i].mp : -evs[i].mp;
            if (i + 1 < evs.length && evs[i + 1].t === evs[i].t) continue;
            if (cur > peakSimultaneousMp) {
                peakSimultaneousMp = cur;
                peakMs = evs[i].t;
            }
        }
    }
    const peakDayLabel = peakMs
        ? new Date(peakMs).toLocaleDateString('fr-FR', { weekday: 'short', day: '2-digit', month: '2-digit' })
        : '';

    let totalMobilizedMp = 0;
    const sizeBuckets = new Map<number, number>();
    globalTeams.forEach(sz => {
        totalMobilizedMp += sz;
        sizeBuckets.set(sz, (sizeBuckets.get(sz) || 0) + 1);
    });
    const teamsBySize: ChartItem[] = Array.from(sizeBuckets.entries())
        .sort((a, b) => b[0] - a[0])
        .map(([sz, count], idx) => ({
            label: `Equipes de ${sz} pers.`,
            value: count,
            color: CORPORATE_PALETTE[(idx + 2) % CORPORATE_PALETTE.length],
        }));

    let shutdownDurationHours = 0;
    let shutdownStartLabel = '-';
    let shutdownEndLabel = '-';
    if (shutdownParams?.shutdownStart && shutdownParams?.shutdownEnd) {
        const s = new Date(shutdownParams.shutdownStart);
        const e = new Date(shutdownParams.shutdownEnd);
        if (!isNaN(s.getTime()) && !isNaN(e.getTime()) && e.getTime() > s.getTime()) {
            shutdownDurationHours = (e.getTime() - s.getTime()) / (1000 * 60 * 60);
            shutdownStartLabel = s.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: '2-digit' });
            shutdownEndLabel = e.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: '2-digit' });
        }
    }

    const byDiscipline = Array.from(discMap.entries())
        .sort((a, b) => b[1].manHours - a[1].manHours)
        .map(([discipline, v]) => {
            let mob = 0;
            v.teams.forEach(sz => {
                mob += sz;
            });
            return {
                discipline,
                count: v.count,
                manHours: v.manHours,
                hhSharePct: totalManHours > 0 ? (v.manHours / totalManHours) * 100 : 0,
                durationH: v.durationH,
                scheduled: v.scheduled,
                advPct: v.count > 0 ? (v.scheduled / v.count) * 100 : 0,
                teamsCount: v.teams.size,
                mobilizedMp: mob,
                pct: totalTasks > 0 ? (v.count / totalTasks) * 100 : 0,
            };
        });

    const byFamilyDetailed = Array.from(famDetailedMap.entries())
        .sort((a, b) => b[1].manHours - a[1].manHours)
        .map(([family, v]) => {
            let mob = 0;
            v.teams.forEach(sz => {
                mob += sz;
            });
            return {
                family,
                count: v.count,
                scheduled: v.scheduled,
                durationH: v.durationH,
                manHours: v.manHours,
                hhPct: totalManHours > 0 ? (v.manHours / totalManHours) * 100 : 0,
                teamsCount: v.teams.size,
                mobilizedMp: mob,
            };
        });

    const mapToChart = (m: Map<string, number>, limit = 10): ChartItem[] =>
        Array.from(m.entries())
            .sort((a, b) => b[1] - a[1])
            .slice(0, limit)
            .map(([label, value], i) => ({
                label,
                value,
                pct: totalTasks > 0 ? (value / totalTasks) * 100 : 0,
                color: CORPORATE_PALETTE[i % CORPORATE_PALETTE.length],
            }));

    const permitsSummary = permitNames.map(name => {
        const req = taskList.filter(t => taskHasPermit(t, name));
        const rdy = req.filter(t => getTaskPermitReadiness(t, name) === 1);
        return {
            name,
            required: req.length,
            ready: rdy.length,
            pct: req.length > 0 ? (rdy.length / req.length) * 100 : 100,
        };
    });

    const hseMatrix: ChartItem[] = [
        ...(highRiskCount > 0 ? [{ label: 'Haut Risque (THR)', value: highRiskCount, color: '#DC2626' }] : []),
        ...permitsSummary
            .filter(p => p.required > 0)
            .map((p, idx) => ({
                label: p.name,
                value: p.required,
                color: CORPORATE_PALETTE[(idx + 1) % CORPORATE_PALETTE.length],
            })),
    ].sort((a, b) => b.value - a.value);

    return {
        totalTasks,
        uniqueOts,
        totalManHours,
        totalDurationHours,
        shutdownDurationHours,
        shutdownDurationDays: shutdownDurationHours / 24,
        shutdownStartLabel,
        shutdownEndLabel,
        scheduledCount,
        unscheduledCount: Math.max(0, totalTasks - scheduledCount),
        scheduledPct: totalTasks > 0 ? (scheduledCount / totalTasks) * 100 : 0,
        highRiskCount,
        highRiskPct: totalTasks > 0 ? (highRiskCount / totalTasks) * 100 : 0,
        teamsCount: globalTeams.size,
        totalMobilizedMp,
        peakSimultaneousMp,
        peakDayLabel,
        prevCount,
        corrCount,
        otherMaintCount,
        byDiscipline,
        byZone: mapToChart(zoneMap, 10),
        byFamily: mapToChart(famMap, 10),
        byFamilyDetailed,
        byMaintenanceType: mapToChart(maintMap, 6),
        teamsBySize,
        hseMatrix,
        permitsSummary,
        unscheduledTasks,
        highRiskTasks,
    };
}

// ─── HiDPI Corporate Canvas Chart Renderers (for PDF) ────────────────────────

function createHiDPICanvas(width: number, height: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
    const scale = 2.5;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const ctx = canvas.getContext('2d')!;
    ctx.scale(scale, scale);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);
    return { canvas, ctx };
}

export function renderHorizontalBarChartPNG(
    title: string,
    items: ChartItem[],
    options?: { width?: number; height?: number; valueFormatter?: (v: number) => string; maxBars?: number }
): string {
    const width = options?.width ?? 520;
    const maxBars = options?.maxBars ?? 8;
    const data = items.slice(0, maxBars);
    const height = options?.height ?? Math.max(210, 62 + data.length * 28);
    const { canvas, ctx } = createHiDPICanvas(width, height);

    // Card border
    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 1;
    ctx.strokeRect(0.5, 0.5, width - 1, height - 1);

    // Title
    ctx.fillStyle = '#0F172A';
    ctx.font = 'bold 13px Helvetica, Arial, sans-serif';
    ctx.fillText(sanitizePdfText(title), 16, 26);

    if (data.length === 0) {
        ctx.fillStyle = '#94A3B8';
        ctx.font = '11px Helvetica, Arial, sans-serif';
        ctx.fillText('Aucune donnee disponible', 16, height / 2);
        return canvas.toDataURL('image/png');
    }

    const maxVal = Math.max(...data.map(d => d.value), 1);
    const labelW = 140;
    const rightPad = 95;
    const barAreaW = width - labelW - rightPad - 16;
    const startY = 46;
    const rowH = (height - startY - 14) / data.length;
    const barH = Math.min(16, rowH * 0.62);
    const fmtVal = options?.valueFormatter || ((v: number) => fmtNum(v));

    data.forEach((item, idx) => {
        const y = startY + idx * rowH;
        const barW = Math.max(3, (item.value / maxVal) * barAreaW);

        // Label
        ctx.fillStyle = '#334155';
        ctx.font = 'bold 10px Helvetica, Arial, sans-serif';
        const lbl = sanitizePdfText(item.label);
        ctx.fillText(lbl.length > 20 ? lbl.slice(0, 19) + '.' : lbl, 16, y + barH * 0.78);

        // Track
        ctx.fillStyle = '#F1F5F9';
        ctx.fillRect(labelW, y, barAreaW, barH);

        // Bar
        ctx.fillStyle = item.color || CORPORATE_PALETTE[idx % CORPORATE_PALETTE.length];
        ctx.fillRect(labelW, y, barW, barH);

        // Value
        ctx.fillStyle = '#0F172A';
        ctx.font = 'bold 10px Helvetica, Arial, sans-serif';
        ctx.fillText(sanitizePdfText(fmtVal(item.value)), labelW + barAreaW + 8, y + barH * 0.78);
    });

    return canvas.toDataURL('image/png');
}

export function renderDonutChartPNG(
    title: string,
    items: ChartItem[],
    options?: { width?: number; height?: number; centerLabel?: string; valueFormatter?: (v: number) => string }
): string {
    const width = options?.width ?? 520;
    const height = options?.height ?? 240;
    const { canvas, ctx } = createHiDPICanvas(width, height);

    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 1;
    ctx.strokeRect(0.5, 0.5, width - 1, height - 1);

    ctx.fillStyle = '#0F172A';
    ctx.font = 'bold 13px Helvetica, Arial, sans-serif';
    ctx.fillText(sanitizePdfText(title), 16, 26);

    const data = items.filter(i => i.value > 0).slice(0, 8);
    const total = data.reduce((s, d) => s + d.value, 0);
    if (total <= 0) {
        ctx.fillStyle = '#94A3B8';
        ctx.font = '11px Helvetica, Arial, sans-serif';
        ctx.fillText('Aucune donnee disponible', 16, height / 2);
        return canvas.toDataURL('image/png');
    }

    const cx = 115;
    const cy = 135;
    const outerR = 76;
    const innerR = 46;
    let startAngle = -Math.PI / 2;

    data.forEach((item, idx) => {
        const sliceAngle = (item.value / total) * Math.PI * 2;
        ctx.beginPath();
        ctx.arc(cx, cy, outerR, startAngle, startAngle + sliceAngle);
        ctx.arc(cx, cy, innerR, startAngle + sliceAngle, startAngle, true);
        ctx.closePath();
        ctx.fillStyle = item.color || CORPORATE_PALETTE[idx % CORPORATE_PALETTE.length];
        ctx.fill();
        startAngle += sliceAngle;
    });

    // Center label
    ctx.fillStyle = '#0F172A';
    ctx.font = 'bold 12px Helvetica, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(sanitizePdfText(options?.centerLabel || fmtNum(total)), cx, cy + 4);
    ctx.textAlign = 'left';

    // Legend on right
    const fmtVal = options?.valueFormatter || ((v: number) => fmtNum(v));
    const legX = 225;
    let legY = 58;
    data.forEach((item, idx) => {
        const pct = ((item.value / total) * 100).toFixed(1);
        ctx.fillStyle = item.color || CORPORATE_PALETTE[idx % CORPORATE_PALETTE.length];
        ctx.fillRect(legX, legY - 8, 10, 10);
        ctx.fillStyle = '#1E293B';
        ctx.font = 'bold 10px Helvetica, Arial, sans-serif';
        const lbl = sanitizePdfText(item.label);
        ctx.fillText(lbl.length > 22 ? lbl.slice(0, 21) + '.' : lbl, legX + 16, legY);
        ctx.fillStyle = '#64748B';
        ctx.font = '10px Helvetica, Arial, sans-serif';
        ctx.fillText(`${sanitizePdfText(fmtVal(item.value))} (${pct}%)`, legX + 145, legY);
        legY += 22;
    });

    return canvas.toDataURL('image/png');
}

export function renderLineChartPNG(
    title: string,
    labels: string[],
    series: LineSeries[],
    options?: { width?: number; height?: number; valueFormatter?: (v: number) => string }
): string {
    const width = options?.width ?? 520;
    const height = options?.height ?? 240;
    const { canvas, ctx } = createHiDPICanvas(width, height);

    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 1;
    ctx.strokeRect(0.5, 0.5, width - 1, height - 1);

    ctx.fillStyle = '#0F172A';
    ctx.font = 'bold 13px Helvetica, Arial, sans-serif';
    ctx.fillText(sanitizePdfText(title), 16, 26);

    if (labels.length === 0 || series.length === 0) {
        ctx.fillStyle = '#94A3B8';
        ctx.font = '11px Helvetica, Arial, sans-serif';
        ctx.fillText('Donnees insuffisantes pour la courbe', 16, height / 2);
        return canvas.toDataURL('image/png');
    }

    // Legend top-right
    let lx = width - 16;
    ctx.font = 'bold 9px Helvetica, Arial, sans-serif';
    [...series].reverse().forEach(s => {
        const txt = sanitizePdfText(s.name);
        const tw = ctx.measureText(txt).width;
        lx -= tw;
        ctx.fillStyle = '#334155';
        ctx.fillText(txt, lx, 25);
        lx -= 14;
        ctx.fillStyle = s.color;
        ctx.fillRect(lx, 17, 10, 10);
        lx -= 12;
    });

    const padL = 58;
    const padR = 20;
    const padT = 44;
    const padB = 34;
    const plotW = width - padL - padR;
    const plotH = height - padT - padB;
    const allVals = series.flatMap(s => s.values);
    const maxVal = Math.max(...allVals, 1);
    const fmtVal = options?.valueFormatter || ((v: number) => fmtNum(v));

    // Horizontal gridlines
    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 1;
    ctx.font = '9px Helvetica, Arial, sans-serif';
    ctx.fillStyle = '#64748B';
    for (let i = 0; i <= 4; i++) {
        const y = padT + (plotH * i) / 4;
        const val = maxVal * (1 - i / 4);
        ctx.beginPath();
        ctx.moveTo(padL, y);
        ctx.lineTo(padL + plotW, y);
        ctx.stroke();
        ctx.fillText(sanitizePdfText(fmtVal(val)), 6, y + 3);
    }

    // X labels
    const step = Math.max(1, Math.ceil(labels.length / 8));
    labels.forEach((lbl, idx) => {
        if (idx % step !== 0 && idx !== labels.length - 1) return;
        const x = labels.length === 1 ? padL + plotW / 2 : padL + (idx / (labels.length - 1)) * plotW;
        ctx.fillStyle = '#64748B';
        ctx.textAlign = 'center';
        ctx.fillText(sanitizePdfText(lbl).slice(0, 10), x, height - 12);
    });
    ctx.textAlign = 'left';

    // Series lines
    series.forEach(s => {
        if (s.values.length === 0) return;
        ctx.beginPath();
        s.values.forEach((v, idx) => {
            const x = labels.length === 1 ? padL + plotW / 2 : padL + (idx / (labels.length - 1)) * plotW;
            const y = padT + plotH - (v / maxVal) * plotH;
            if (idx === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
        });
        ctx.strokeStyle = s.color;
        ctx.lineWidth = 2.5;
        ctx.stroke();

        // Points
        ctx.fillStyle = s.color;
        s.values.forEach((v, idx) => {
            const x = labels.length === 1 ? padL + plotW / 2 : padL + (idx / (labels.length - 1)) * plotW;
            const y = padT + plotH - (v / maxVal) * plotH;
            ctx.beginPath();
            ctx.arc(x, y, 3, 0, Math.PI * 2);
            ctx.fill();
        });
    });

    return canvas.toDataURL('image/png');
}

