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
    pillars: ChartItem[];
    byFamily: ChartItem[];
    byZone: ChartItem[];
    byCompany: ChartItem[];
    byHandlingType: ChartItem[];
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
}

export interface ReadinessReportData {
    globalPct: number;
    totalRequired: number;
    totalReady: number;
    totalPending: number;
    categories: ReadinessCategorySummary[];
    sCurve: { labels: string[]; planned: number[]; ready: number[] };
    blockingItems: {
        category: string;
        ot: string;
        task: string;
        equipment: string;
        discipline: string;
        zone: string;
        status: string;
    }[];
}

export interface DashboardReportData {
    totalTasks: number;
    uniqueOts: number;
    totalManHours: number;
    shutdownDurationHours: number;
    scheduledCount: number;
    scheduledPct: number;
    highRiskCount: number;
    teamsCount: number;
    byDiscipline: { discipline: string; count: number; manHours: number; scheduled: number; pct: number }[];
    byZone: ChartItem[];
    byFamily: ChartItem[];
    byMaintenanceType: ChartItem[];
    permitsSummary: { name: string; required: number; ready: number; pct: number }[];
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

export function buildPdrReportData(pdrItems: PDRItem[]): PdrReportData {
    const items = pdrItems || [];
    const totalItems = items.length;
    const readyItems = items.filter(p => Number(p.readiness) === 1).length;
    const pendingItems = totalItems - readyItems;
    const readinessPct = totalItems > 0 ? (readyItems / totalItems) * 100 : 0;

    let totalCost = 0;
    const statusMap = new Map<string, { count: number; cost: number; readyCount: number }>();
    const typeMap = new Map<string, { count: number; cost: number }>();

    const rows = items.map(p => {
        const qty = Number(p.qty) || 0;
        const priceU = Number(p.priceU) || 0;
        const total = qty * priceU;
        totalCost += total;

        const st = (p.status || 'Non defini').trim() || 'Non defini';
        const prevSt = statusMap.get(st) || { count: 0, cost: 0, readyCount: 0 };
        prevSt.count += 1;
        prevSt.cost += total;
        if (Number(p.readiness) === 1) prevSt.readyCount += 1;
        statusMap.set(st, prevSt);

        const tp = (p.type || 'Autre').trim() || 'Autre';
        const prevTp = typeMap.get(tp) || { count: 0, cost: 0 };
        prevTp.count += 1;
        prevTp.cost += total;
        typeMap.set(tp, prevTp);

        return {
            ot: String(p.OT || '-'),
            sparePart: String(p.sparePart || '-'),
            type: tp,
            unite: String(p.unite || '-'),
            qty,
            priceU,
            total,
            status: st,
            readiness: Number(p.readiness) === 1 ? 'PRET' : 'EN ATTENTE',
            dueDate: String(p.dueDate || '-'),
        };
    });

    const byStatus = Array.from(statusMap.entries())
        .sort((a, b) => b[1].count - a[1].count)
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

    // Build S-curve by dueDate
    const dated = items
        .map(p => ({ ts: parseFlexDate(p.dueDate), ready: Number(p.readiness) === 1 }))
        .filter(d => d.ts !== null) as { ts: number; ready: boolean }[];
    dated.sort((a, b) => a.ts - b.ts);

    const bucketMap = new Map<string, { planned: number; ready: number }>();
    dated.forEach(d => {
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
    const dateCostMap = new Map<string, number>();

    let dataCostTotal = 0;
    let pdrCostTotal = 0;
    let scaffCostTotal = 0;
    let handCostTotal = 0;

    const transactions = taskList.map(t => {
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
        companyMap.set(comp, (companyMap.get(comp) || 0) + dataCost);

        const ts = parseFlexDate(t['START DATE']);
        if (ts) {
            const lbl = fmtShortDate(ts);
            dateCostMap.set(lbl, (dateCostMap.get(lbl) || 0) + total);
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
        // Also PDR items with empty/NA OT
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

    // S-curve cumulative budget
    const sLabels: string[] = [];
    const sPlanned: number[] = [];
    let cum = 0;
    Array.from(dateCostMap.entries()).slice(0, 18).forEach(([lbl, val]) => {
        cum += val;
        sLabels.push(lbl);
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
        pillars,
        byFamily: toItems(familyMap, 10),
        byZone: toItems(zoneMap, 10),
        byCompany: toItems(companyMap, 10),
        byHandlingType: toItems(handTypeMap, 10),
        sCurve: { labels: sLabels, planned: sPlanned },
        customKpis,
        transactions: transactions.sort((a, b) => b.total - a.total),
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
            ? (v.trim() !== '' && v.trim() !== '0' && v.toLowerCase() !== 'non')
            : (v === 1 || v === true);

    // 1. Scaffolding
    const scaffReq = taskList.filter(t => checkFlag(t['Scaffolding Required']));
    const scaffReady = scaffReq.filter(t => checkFlag(t['Scaffolding Readiness']));
    categories.push({
        id: 'scaffolding',
        label: 'Echafaudage',
        required: scaffReq.length,
        ready: scaffReady.length,
        pending: scaffReq.length - scaffReady.length,
        pct: scaffReq.length > 0 ? (scaffReady.length / scaffReq.length) * 100 : 100,
        color: '#D97706',
    });
    scaffReq.filter(t => !checkFlag(t['Scaffolding Readiness'])).forEach(t => {
        blockingItems.push({
            category: 'Echafaudage',
            ot: String(t.OT || '-'),
            task: String(t['GLOBAL TASKS'] || '-'),
            equipment: String(t['Nom Equipement'] || '-'),
            discipline: String(t.DISCIPLINE || '-'),
            zone: String(t.ZONE || '-'),
            status: 'EN ATTENTE',
        });
    });

    // 2. Handling
    const handReq = taskList.filter(t => checkFlag(t['Handling required']));
    const handReady = handReq.filter(t => checkFlag(t['Handling Readiness']));
    categories.push({
        id: 'handling',
        label: 'Manutention',
        required: handReq.length,
        ready: handReady.length,
        pending: handReq.length - handReady.length,
        pct: handReq.length > 0 ? (handReady.length / handReq.length) * 100 : 100,
        color: '#059669',
    });
    handReq.filter(t => !checkFlag(t['Handling Readiness'])).forEach(t => {
        blockingItems.push({
            category: 'Manutention',
            ot: String(t.OT || '-'),
            task: String(t['GLOBAL TASKS'] || '-'),
            equipment: String(t['Nom Equipement'] || '-'),
            discipline: String(t.DISCIPLINE || '-'),
            zone: String(t.ZONE || '-'),
            status: 'EN ATTENTE',
        });
    });

    // 3. PDR
    const pdrReadyCount = pdrItems.filter(p => Number(p.readiness) === 1).length;
    categories.push({
        id: 'pdr',
        label: 'PDR (Pieces)',
        required: pdrItems.length,
        ready: pdrReadyCount,
        pending: pdrItems.length - pdrReadyCount,
        pct: pdrItems.length > 0 ? (pdrReadyCount / pdrItems.length) * 100 : 100,
        color: '#0891B2',
    });
    pdrItems.filter(p => Number(p.readiness) !== 1).slice(0, 60).forEach(p => {
        blockingItems.push({
            category: 'PDR',
            ot: String(p.OT || '-'),
            task: String(p.sparePart || '-'),
            equipment: String(p.type || '-'),
            discipline: String(p.status || '-'),
            zone: String(p.dueDate || '-'),
            status: 'NON DISPONIBLE',
        });
    });

    // 4. Dynamic Permits
    const permitNames = getUniquePermitNames(taskList);
    permitNames.forEach((pName, idx) => {
        const req = taskList.filter(t => taskHasPermit(t, pName));
        const rdy = req.filter(t => getTaskPermitReadiness(t, pName) === 1);
        categories.push({
            id: `permit_${idx}`,
            label: pName,
            required: req.length,
            ready: rdy.length,
            pending: req.length - rdy.length,
            pct: req.length > 0 ? (rdy.length / req.length) * 100 : 100,
            color: CORPORATE_PALETTE[(idx + 3) % CORPORATE_PALETTE.length],
        });
        req.filter(t => getTaskPermitReadiness(t, pName) !== 1).forEach(t => {
            blockingItems.push({
                category: pName,
                ot: String(t.OT || '-'),
                task: String(t['GLOBAL TASKS'] || '-'),
                equipment: String(t['Nom Equipement'] || '-'),
                discipline: String(t.DISCIPLINE || '-'),
                zone: String(t.ZONE || '-'),
                status: 'NON VALIDE',
            });
        });
    });

    const totalRequired = categories.reduce((s, c) => s + c.required, 0);
    const totalReady = categories.reduce((s, c) => s + c.ready, 0);
    const totalPending = totalRequired - totalReady;
    const globalPct = totalRequired > 0 ? (totalReady / totalRequired) * 100 : 100;

    // Simple readiness S-curve across categories
    const sLabels = categories.map(c => sanitizePdfText(c.label).slice(0, 14));
    const sPlanned = categories.map(c => c.required);
    const sReady = categories.map(c => c.ready);

    return {
        globalPct,
        totalRequired,
        totalReady,
        totalPending,
        categories,
        sCurve: { labels: sLabels, planned: sPlanned, ready: sReady },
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

    let totalManHours = 0;
    let scheduledCount = 0;
    let highRiskCount = 0;
    const uniqueTeams = new Set<string>();

    const discMap = new Map<string, { count: number; manHours: number; scheduled: number }>();
    const zoneMap = new Map<string, number>();
    const famMap = new Map<string, number>();
    const maintMap = new Map<string, number>();

    taskList.forEach(t => {
        const hh = (Number(t.DUREE) || 0) * (Number(t.EFFECTIF) || 1);
        totalManHours += hh;
        const isSched = !!(t.isScheduled && t['START DATE'] && t['END DATE']);
        if (isSched) scheduledCount++;
        if (Number(t['COMMENTAIRE HSE']) === 1) highRiskCount++;

        if (t.shiftAssignments && t.shiftAssignments.length > 0) {
            t.shiftAssignments.forEach(s => {
                if (s.teamType) uniqueTeams.add(`${t.DISCIPLINE} ${s.teamType}`);
            });
        } else if (t["TYPE D'EQUIPE"]) {
            uniqueTeams.add(`${t.DISCIPLINE} ${t["TYPE D'EQUIPE"]}`);
        }

        const disc = (t.DISCIPLINE || 'Sans Discipline').trim() || 'Sans Discipline';
        const dPrev = discMap.get(disc) || { count: 0, manHours: 0, scheduled: 0 };
        dPrev.count++;
        dPrev.manHours += hh;
        if (isSched) dPrev.scheduled++;
        discMap.set(disc, dPrev);

        const zn = (t.ZONE || 'Sans Zone').trim() || 'Sans Zone';
        zoneMap.set(zn, (zoneMap.get(zn) || 0) + 1);

        const fam = (t.FAMILLE || 'Sans Famille').trim() || 'Sans Famille';
        famMap.set(fam, (famMap.get(fam) || 0) + 1);

        const mt = (t['Type de Maintenance'] || 'Non Specifie').trim() || 'Non Specifie';
        maintMap.set(mt, (maintMap.get(mt) || 0) + 1);
    });

    let shutdownDurationHours = 0;
    if (shutdownParams?.shutdownStart && shutdownParams?.shutdownEnd) {
        const s = new Date(shutdownParams.shutdownStart).getTime();
        const e = new Date(shutdownParams.shutdownEnd).getTime();
        if (!isNaN(s) && !isNaN(e) && e > s) {
            shutdownDurationHours = (e - s) / (1000 * 60 * 60);
        }
    }

    const byDiscipline = Array.from(discMap.entries())
        .sort((a, b) => b[1].count - a[1].count)
        .map(([discipline, v]) => ({
            discipline,
            count: v.count,
            manHours: v.manHours,
            scheduled: v.scheduled,
            pct: totalTasks > 0 ? (v.count / totalTasks) * 100 : 0,
        }));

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

    const permitNames = getUniquePermitNames(taskList);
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

    return {
        totalTasks,
        uniqueOts,
        totalManHours,
        shutdownDurationHours,
        scheduledCount,
        scheduledPct: totalTasks > 0 ? (scheduledCount / totalTasks) * 100 : 0,
        highRiskCount,
        teamsCount: uniqueTeams.size,
        byDiscipline,
        byZone: mapToChart(zoneMap, 10),
        byFamily: mapToChart(famMap, 10),
        byMaintenanceType: mapToChart(maintMap, 6),
        permitsSummary,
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

