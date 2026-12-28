import React, { useState, useMemo } from 'react';
import type { SchedulingTaskData, PDRItem } from '../types';
import {
    ComposedChart,
    Area,
    Line,
    XAxis,
    YAxis,
    CartesianGrid,
    Tooltip,
    ResponsiveContainer,
    BarChart,
    Bar,
    Cell,
    LabelList,
} from 'recharts';
import { ReportExportMenu } from './ReportExportMenu';
import { exportPdrReportPDF } from '../services/executivePdfReportService';
import { exportPdrReportPPT } from '../services/executivePptReportService';

interface PreparatifManagementProps {
    pdrItems: PDRItem[];
    tasks: SchedulingTaskData[];
    onUpdatePDR: (pdrItems: PDRItem[]) => void;
    projectName?: string;
    onExportGlobalPDF?: () => Promise<void>;
    onExportGlobalPPT?: () => Promise<void>;
}

const STATUS_COLORS = [
    '#f59e0b',
    '#0ea5e9',
    '#8b5cf6',
    '#10b981',
    '#ec4899',
    '#06b6d4',
    '#f97316',
    '#84cc16',
    '#6366f1',
    '#ef4444',
];

const DEFAULT_STATUS_SUGGESTIONS = [
    'Prêt',
    'Livraison attendue',
    'Offres attendues',
    'Commande à créer',
    'AT en validation',
    'NC en traitement',
    'En attente',
];

function parseFlexDate(val: any): number | null {
    if (!val) return null;
    if (val instanceof Date) return isNaN(val.getTime()) ? null : val.getTime();
    if (typeof val === 'number') {
        const d = new Date((val - 25569) * 86400 * 1000);
        return isNaN(d.getTime()) ? null : d.getTime();
    }
    const s = String(val).trim();
    if (!s || s.toUpperCase() === 'N/A' || s === '-') return null;
    const d1 = new Date(s);
    if (!isNaN(d1.getTime())) return d1.getTime();
    const parts = s.split(/[-/]/);
    if (parts.length === 3) {
        let year = parseInt(parts[2], 10);
        if (year < 100) year += 2000;
        const d2 = new Date(year, parseInt(parts[1], 10) - 1, parseInt(parts[0], 10));
        if (!isNaN(d2.getTime())) return d2.getTime();
    }
    return null;
}

function normalizeStatus(val?: string | null): string {
    const cleaned = String(val ?? '').trim().replace(/\s+/g, ' ');
    if (!cleaned || cleaned.toLowerCase() === 'awaiting process') return 'En attente';
    return cleaned;
}

function fmtMoney(n: number, sym: string) {
    return `${Math.round(n || 0).toLocaleString('fr-FR')} ${sym}`;
}

export const PreparatifManagement: React.FC<PreparatifManagementProps> = ({
    pdrItems,
    tasks,
    onUpdatePDR,
    projectName,
    onExportGlobalPDF,
    onExportGlobalPPT,
}) => {
    const [activeTab, setActiveTab] = useState<'matrix' | 'analytics'>('matrix');
    const [currency, setCurrency] = useState<'MAD' | '€' | '$'>('MAD');
    const [searchQuery, setSearchQuery] = useState('');
    const [readinessFilter, setReadinessFilter] = useState<'ALL' | 'READY' | 'MISSING'>('ALL');
    const [statusFilter, setStatusFilter] = useState<string>('ALL');
    const [typeFilter, setTypeFilter] = useState<string>('ALL');
    const [urgentOnly, setUrgentOnly] = useState<boolean>(false);
    const [sortBy, setSortBy] = useState<'default' | 'budget' | 'date' | 'status'>('default');
    const [selectedIds, setSelectedIds] = useState<string[]>([]);
    const [batchStatusValue, setBatchStatusValue] = useState<string>('Livraison attendue');
    const [scurveResHours, setScurveResHours] = useState<number>(24);

    // Map OT -> earliest scheduled task start date & discipline
    const otTaskMap = useMemo(() => {
        const m = new Map<string, { startMs: number; startLabel: string; discipline: string }>();
        tasks.forEach(t => {
            if (!t.OT || !t['START DATE']) return;
            const ms = new Date(t['START DATE']).getTime();
            if (isNaN(ms)) return;
            const key = String(t.OT).trim();
            const prev = m.get(key);
            if (!prev || ms < prev.startMs) {
                m.set(key, {
                    startMs: ms,
                    startLabel: new Date(ms).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: '2-digit' }),
                    discipline: t.DISCIPLINE || 'Autre',
                });
            }
        });
        return m;
    }, [tasks]);

    const earliestShutdownMs = useMemo(() => {
        const vals = Array.from(otTaskMap.values()).map(v => v.startMs);
        return vals.length > 0 ? Math.min(...vals) : null;
    }, [otTaskMap]);

    // Enriched PDR list with computed total, normalized status, linked task start & urgency
    const enrichedItems = useMemo(() => {
        return pdrItems.map(item => {
            const qty = Number(item.qty) || 0;
            const priceU = Number(item.priceU) || 0;
            const total = qty * priceU;
            const isReady = Number(item.readiness) === 1;
            const statusNorm = normalizeStatus(item.status);
            const otStr = String(item.OT || '').trim();
            const linked = otStr ? otTaskMap.get(otStr) : undefined;
            const dueTs = parseFlexDate(item.dueDate);
            const effectiveStartMs = linked?.startMs ?? dueTs ?? null;
            const isManualCritical = Number(item.criticity) === 1;
            const isNearTermUrgent =
                !isReady &&
                (isManualCritical ||
                    (earliestShutdownMs !== null &&
                        linked !== undefined &&
                        linked.startMs <= earliestShutdownMs + 96 * 3_600_000) ||
                    total >= 100_000);
            return {
                item,
                qty,
                priceU,
                total,
                isReady,
                statusNorm,
                otStr,
                linked,
                effectiveStartMs,
                isManualCritical,
                isUrgent: isNearTermUrgent,
            };
        });
    }, [pdrItems, otTaskMap, earliestShutdownMs]);

    // Global KPIs + Status Pipeline + Types
    const summary = useMemo(() => {
        const totalCount = enrichedItems.length;
        const readyCount = enrichedItems.filter(e => e.isReady).length;
        const missingCount = totalCount - readyCount;
        const readinessPct = totalCount > 0 ? Math.round((readyCount / totalCount) * 100) : 0;
        const totalBudget = enrichedItems.reduce((s, e) => s + e.total, 0);
        const blockedBudget = enrichedItems.filter(e => !e.isReady).reduce((s, e) => s + e.total, 0);
        const urgentCount = enrichedItems.filter(e => e.isUrgent).length;
        const unpricedCount = enrichedItems.filter(e => e.total <= 0).length;
        const unplannedCount = enrichedItems.filter(e => e.effectiveStartMs === null).length;

        const byStatusMap = new Map<string, { count: number; budget: number; ready: number }>();
        const typeSet = new Set<string>();
        enrichedItems.forEach(e => {
            const prev = byStatusMap.get(e.statusNorm) || { count: 0, budget: 0, ready: 0 };
            prev.count++;
            prev.budget += e.total;
            if (e.isReady) prev.ready++;
            byStatusMap.set(e.statusNorm, prev);
            if (e.item.type) typeSet.add(String(e.item.type).trim());
        });

        const pipeline = Array.from(byStatusMap.entries())
            .sort((a, b) => b[1].budget - a[1].budget || b[1].count - a[1].count)
            .map(([status, v], idx) => ({
                status,
                count: v.count,
                budget: v.budget,
                ready: v.ready,
                missing: v.count - v.ready,
                pct: totalCount > 0 ? Math.round((v.count / totalCount) * 100) : 0,
                color: status.toLowerCase().includes('prêt') || status.toLowerCase().includes('pret')
                    ? '#10b981'
                    : STATUS_COLORS[idx % STATUS_COLORS.length],
            }));

        const topBlockedStatus = pipeline.find(p => p.budget > 0 && p.missing > 0) || null;
        const topCostlyItems = [...enrichedItems].filter(e => e.total > 0).sort((a, b) => b.total - a.total).slice(0, 6);

        return {
            totalCount,
            readyCount,
            missingCount,
            readinessPct,
            totalBudget,
            blockedBudget,
            urgentCount,
            unpricedCount,
            unplannedCount,
            pipeline,
            types: Array.from(typeSet).sort(),
            topBlockedStatus,
            topCostlyItems,
        };
    }, [enrichedItems]);

    // Clean 2-Line S-Curve (Demande Planifiée vs PDR Disponibles)
    const sCurveData = useMemo(() => {
        const dated = enrichedItems.filter(e => e.effectiveStartMs !== null);
        if (dated.length === 0) return [];
        const minMs = Math.min(...dated.map(e => e.effectiveStartMs!));
        const maxMs = Math.max(...dated.map(e => e.effectiveStartMs!));
        const stepMs = scurveResHours * 3_600_000;
        const points: { label: string; planned: number; ready: number; gap: number }[] = [];
        for (let ts = minMs; ts <= maxMs + stepMs; ts += stepMs) {
            const p = dated.filter(e => e.effectiveStartMs! <= ts).length;
            const r = dated.filter(e => e.effectiveStartMs! <= ts && e.isReady).length;
            points.push({
                label:
                    new Date(ts).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' }) +
                    (scurveResHours < 24
                        ? ' ' + new Date(ts).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
                        : ''),
                planned: p,
                ready: r,
                gap: Math.max(0, p - r),
            });
            if (points.length > 60) break;
        }
        return points;
    }, [enrichedItems, scurveResHours]);

    // Filtered & Sorted Matrix Rows
    const filteredRows = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        const list = enrichedItems.filter(e => {
            if (readinessFilter === 'READY' && !e.isReady) return false;
            if (readinessFilter === 'MISSING' && e.isReady) return false;
            if (statusFilter !== 'ALL' && e.statusNorm !== statusFilter) return false;
            if (typeFilter !== 'ALL' && String(e.item.type || '').trim() !== typeFilter) return false;
            if (urgentOnly && !e.isUrgent) return false;
            if (
                q &&
                !String(e.item.sparePart || '').toLowerCase().includes(q) &&
                !e.otStr.toLowerCase().includes(q) &&
                !e.statusNorm.toLowerCase().includes(q) &&
                !String(e.item.comment || '').toLowerCase().includes(q)
            ) {
                return false;
            }
            return true;
        });

        if (sortBy === 'budget') return [...list].sort((a, b) => b.total - a.total);
        if (sortBy === 'date') {
            return [...list].sort(
                (a, b) => (a.effectiveStartMs ?? Number.MAX_SAFE_INTEGER) - (b.effectiveStartMs ?? Number.MAX_SAFE_INTEGER)
            );
        }
        if (sortBy === 'status') return [...list].sort((a, b) => a.statusNorm.localeCompare(b.statusNorm, 'fr'));
        return list;
    }, [enrichedItems, searchQuery, readinessFilter, statusFilter, typeFilter, urgentOnly, sortBy]);

    // CRUD & Batch Handlers
    const updateSinglePdr = (id: string, patch: Partial<PDRItem>) => {
        onUpdatePDR(
            pdrItems.map(p => {
                if (p.id !== id) return p;
                const next = { ...p, ...patch };
                next.totalPrice = (Number(next.qty) || 0) * (Number(next.priceU) || 0);
                return next;
            })
        );
    };

    const handleAddPdr = () => {
        const newItem: PDRItem = {
            id: `pdr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            OT: '',
            sparePart: 'Nouvelle pièce de rechange',
            unite: 'U',
            type: 'PDR',
            qty: 1,
            priceU: 0,
            totalPrice: 0,
            readiness: 0,
            dueDate: null,
            status: 'Commande à créer',
            comment: '',
            criticity: 0,
        };
        onUpdatePDR([newItem, ...pdrItems]);
    };

    const handleDeletePdr = (id: string) => {
        onUpdatePDR(pdrItems.filter(p => p.id !== id));
        setSelectedIds(prev => prev.filter(x => x !== id));
    };

    const handleBatchReadiness = (val: 0 | 1) => {
        if (selectedIds.length === 0) return;
        const set = new Set(selectedIds);
        onUpdatePDR(
            pdrItems.map(p =>
                set.has(p.id)
                    ? { ...p, readiness: val, status: val === 1 ? 'Prêt' : p.status === 'Prêt' ? 'En attente' : p.status }
                    : p
            )
        );
        setSelectedIds([]);
    };

    const handleBatchStatus = () => {
        if (selectedIds.length === 0) return;
        const set = new Set(selectedIds);
        const isReadySt = batchStatusValue.toLowerCase().includes('prêt') || batchStatusValue.toLowerCase().includes('pret');
        onUpdatePDR(
            pdrItems.map(p =>
                set.has(p.id) ? { ...p, status: batchStatusValue, readiness: isReadySt ? 1 : p.readiness } : p
            )
        );
        setSelectedIds([]);
    };

    const toggleSelectAll = () => {
        if (selectedIds.length === filteredRows.length && filteredRows.length > 0) {
            setSelectedIds([]);
        } else {
            setSelectedIds(filteredRows.map(r => r.item.id));
        }
    };

    const statusOptions = useMemo(() => {
        const set = new Set<string>(DEFAULT_STATUS_SUGGESTIONS);
        summary.pipeline.forEach(p => set.add(p.status));
        return Array.from(set);
    }, [summary.pipeline]);

    const activeFilterSummary = useMemo(() => {
        const parts: string[] = [];
        if (statusFilter !== 'ALL') parts.push(`Statut: ${statusFilter}`);
        if (typeFilter !== 'ALL') parts.push(`Type: ${typeFilter}`);
        if (readinessFilter !== 'ALL') parts.push(readinessFilter === 'READY' ? 'Disponibles' : 'Manquantes');
        if (urgentOnly) parts.push('Urgentes');
        return parts.join(' · ') || undefined;
    }, [statusFilter, typeFilter, readinessFilter, urgentOnly]);

    return (
        <div className="p-5 sm:p-7 flex flex-col gap-6 w-full min-h-screen bg-[#060911] text-slate-200">
            {/* ── UNIFIED HEADER + 2 TABS + ACTIONS ─────────────────────────── */}
            <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 pb-5 border-b border-white/[0.07]">
                <div className="flex items-center gap-4">
                    <div className="w-1.5 h-12 rounded-full bg-gradient-to-b from-amber-400 via-orange-400 to-cyan-400 shadow-[0_0_14px_rgba(245,158,11,0.5)]" />
                    <div>
                        <span className="text-[10px] font-black uppercase tracking-[0.28em] text-amber-400">
                            PlanneX · Approvisionnement &amp; Magasin
                        </span>
                        <h1 className="text-2xl sm:text-3xl font-black text-white tracking-tight uppercase mt-0.5">
                            Gestion PDR{' '}
                            <span className="text-transparent bg-clip-text bg-gradient-to-r from-amber-300 to-cyan-300">
                                — Pièces de Rechange
                            </span>
                        </h1>
                    </div>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                    {/* 2 Clean Tabs */}
                    <div className="flex items-center bg-[#04070e] p-1 rounded-2xl border border-white/10 gap-1">
                        {[
                            { id: 'matrix' as const, label: '📦 Pilotage & Matrice PDR' },
                            { id: 'analytics' as const, label: '📈 Courbe S & Finance' },
                        ].map(tab => (
                            <button
                                key={tab.id}
                                type="button"
                                onClick={() => setActiveTab(tab.id)}
                                className={`px-3.5 py-2 rounded-xl text-xs font-black transition-all ${
                                    activeTab === tab.id
                                        ? 'bg-gradient-to-r from-amber-500 to-orange-500 text-slate-950 shadow-lg'
                                        : 'text-slate-300 hover:text-white hover:bg-white/[0.05]'
                                }`}
                            >
                                {tab.label}
                            </button>
                        ))}
                    </div>

                    {/* Currency Switcher */}
                    <div className="flex items-center bg-black/40 p-1 rounded-xl border border-white/10">
                        {(['MAD', '€', '$'] as const).map(cur => (
                            <button
                                key={cur}
                                type="button"
                                onClick={() => setCurrency(cur)}
                                className={`px-2.5 py-1 rounded-lg text-[10px] font-black ${
                                    currency === cur ? 'bg-cyan-500 text-slate-950' : 'text-slate-400 hover:text-white'
                                }`}
                            >
                                {cur}
                            </button>
                        ))}
                    </div>

                    <button
                        type="button"
                        onClick={handleAddPdr}
                        className="px-3.5 py-2 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/35 border border-emerald-400/45 text-emerald-200 hover:text-white text-xs font-black transition-all"
                    >
                        + Ajouter PDR
                    </button>

                    <ReportExportMenu
                        accent="amber"
                        onExportPDF={() =>
                            exportPdrReportPDF(
                                filteredRows.map(r => r.item),
                                { projectName, filterSummary: activeFilterSummary, tasks }
                            )
                        }
                        onExportPPT={() =>
                            exportPdrReportPPT(
                                filteredRows.map(r => r.item),
                                { projectName, filterSummary: activeFilterSummary }
                            )
                        }
                        onExportGlobalPDF={onExportGlobalPDF}
                        onExportGlobalPPT={onExportGlobalPPT}
                    />
                </div>
            </div>

            {/* ── 4 EXECUTIVE KPI CARDS ─────────────────────────────────────── */}
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                <div className="rounded-2xl border border-cyan-500/25 bg-gradient-to-br from-cyan-500/[0.09] to-[#0a1020] p-4">
                    <span className="text-[10px] font-black uppercase tracking-widest text-cyan-300">Total Références PDR</span>
                    <div className="flex items-baseline gap-2 mt-2">
                        <span className="text-3xl font-black text-white tabular-nums">{summary.totalCount}</span>
                        <span className="text-xs font-bold text-slate-400">pièces</span>
                    </div>
                    <p className="text-[11px] text-slate-400 mt-1">
                        <strong className="text-emerald-300">{summary.readyCount}</strong> disponible(s) ·{' '}
                        <strong className="text-red-300">{summary.missingCount}</strong> manquante(s)
                    </p>
                </div>

                <div className="rounded-2xl border border-emerald-500/25 bg-gradient-to-br from-emerald-500/[0.09] to-[#0a1020] p-4">
                    <span className="text-[10px] font-black uppercase tracking-widest text-emerald-300">Taux de Disponibilité</span>
                    <div className="flex items-baseline gap-2 mt-2">
                        <span
                            className={`text-3xl font-black tabular-nums ${
                                summary.readinessPct >= 80
                                    ? 'text-emerald-300'
                                    : summary.readinessPct >= 40
                                      ? 'text-amber-300'
                                      : 'text-red-300'
                            }`}
                        >
                            {summary.readinessPct}%
                        </span>
                        <span className="text-xs font-bold text-slate-400">en stock</span>
                    </div>
                    <div className="h-1.5 w-full bg-slate-800 rounded-full overflow-hidden mt-3">
                        <div
                            className="h-full bg-gradient-to-r from-red-500 via-amber-400 to-emerald-400 rounded-full transition-all duration-700"
                            style={{ width: `${summary.readinessPct}%` }}
                        />
                    </div>
                </div>

                <div className="rounded-2xl border border-amber-500/25 bg-gradient-to-br from-amber-500/[0.09] to-[#0a1020] p-4">
                    <span className="text-[10px] font-black uppercase tracking-widest text-amber-300">Valorisation &amp; Bloqué</span>
                    <div className="flex items-baseline gap-2 mt-2">
                        <span className="text-2xl sm:text-3xl font-black text-white tabular-nums">
                            {fmtMoney(summary.totalBudget, currency)}
                        </span>
                    </div>
                    <p className="text-[11px] text-slate-400 mt-1">
                        Non disponible : <strong className="text-amber-200">{fmtMoney(summary.blockedBudget, currency)}</strong>
                    </p>
                </div>

                <button
                    type="button"
                    onClick={() => {
                        setActiveTab('matrix');
                        setUrgentOnly(v => !v);
                    }}
                    className={`text-left rounded-2xl border p-4 transition-all ${
                        urgentOnly
                            ? 'border-red-400 bg-red-500/20'
                            : 'border-red-500/25 bg-gradient-to-br from-red-500/[0.09] to-[#0a1020] hover:border-red-400/60'
                    }`}
                >
                    <div className="flex items-center justify-between">
                        <span className="text-[10px] font-black uppercase tracking-widest text-red-300">Urgences &amp; Enjeux</span>
                        <span className="text-[10px] font-bold text-red-200">{urgentOnly ? 'Filtre actif' : 'Cliquer pour filtrer'}</span>
                    </div>
                    <div className="flex items-baseline gap-2 mt-2">
                        <span className="text-3xl font-black text-red-300 tabular-nums">{summary.urgentCount}</span>
                        <span className="text-xs font-bold text-slate-400">prioritaire(s)</span>
                    </div>
                    <p className="text-[11px] text-slate-400 mt-1">
                        Début proche, critique ou ≥ 100k {currency}
                    </p>
                </button>
            </div>

            {/* ═══════════════════════════════════════════════════════════════
               TAB 1: 📦 PILOTAGE & MATRICE PDR
               ═══════════════════════════════════════════════════════════════ */}
            {activeTab === 'matrix' && (
                <div className="space-y-5">
                    {/* ⚡ ALERTES APPROVISIONNEMENT */}
                    <div className="rounded-2xl border border-white/[0.08] bg-[#0a1020] p-3.5 flex flex-wrap items-center gap-2.5 text-xs">
                        <span className="text-[10px] font-black uppercase tracking-widest text-amber-300 mr-1">
                            ⚡ Alertes Appro :
                        </span>
                        {summary.topBlockedStatus && (
                            <button
                                type="button"
                                onClick={() =>
                                    setStatusFilter(prev =>
                                        prev === summary.topBlockedStatus!.status ? 'ALL' : summary.topBlockedStatus!.status
                                    )
                                }
                                className="px-3 py-1 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 text-amber-200 font-bold"
                            >
                                💰 {fmtMoney(summary.topBlockedStatus.budget, currency)} bloqués en « {summary.topBlockedStatus.status} »
                            </button>
                        )}
                        {summary.unpricedCount > 0 && (
                            <span className="px-3 py-1 rounded-xl bg-white/[0.05] border border-white/10 text-slate-300 font-bold">
                                🏷️ {summary.unpricedCount} référence(s) sans prix unitaire (0 {currency})
                            </span>
                        )}
                        {summary.unplannedCount > 0 && (
                            <span className="px-3 py-1 rounded-xl bg-white/[0.05] border border-white/10 text-slate-300 font-bold">
                                📅 {summary.unplannedCount} pièce(s) sans date planifiée / échéance
                            </span>
                        )}
                    </div>

                    {/* COMPACT CLICKABLE PROCUREMENT PIPELINE (REPLACES 8 GIANT CARDS!) */}
                    <div className="rounded-2xl border border-white/[0.08] bg-[#0b1120] p-4">
                        <div className="flex items-center justify-between mb-3">
                            <span className="text-[11px] font-black uppercase tracking-wider text-slate-300">
                                🔄 Pipeline d&apos;Approvisionnement par Statut (cliquez pour filtrer)
                            </span>
                            {statusFilter !== 'ALL' && (
                                <button
                                    type="button"
                                    onClick={() => setStatusFilter('ALL')}
                                    className="text-[11px] font-black text-cyan-300 hover:text-white"
                                >
                                    ↺ Afficher tous les statuts
                                </button>
                            )}
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-2.5">
                            {summary.pipeline.map(st => {
                                const isActive = statusFilter === st.status;
                                return (
                                    <button
                                        key={st.status}
                                        type="button"
                                        onClick={() => setStatusFilter(isActive ? 'ALL' : st.status)}
                                        style={{
                                            borderColor: isActive ? st.color : 'rgba(255,255,255,0.08)',
                                            backgroundColor: isActive ? `${st.color}1e` : 'rgba(255,255,255,0.025)',
                                        }}
                                        className="text-left p-3 rounded-xl border transition-all hover:border-white/25"
                                    >
                                        <div className="flex items-center justify-between gap-1.5">
                                            <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: st.color }} />
                                            <span className="text-[11px] font-black text-white truncate flex-1">{st.status}</span>
                                            <span className="text-xs font-mono font-black" style={{ color: st.color }}>
                                                {st.count}
                                            </span>
                                        </div>
                                        <div className="flex items-center justify-between text-[10px] font-mono text-slate-400 mt-1.5">
                                            <span>{st.pct}%</span>
                                            <span className="text-slate-200 font-bold truncate ml-1">
                                                {fmtMoney(st.budget, currency)}
                                            </span>
                                        </div>
                                    </button>
                                );
                            })}
                        </div>
                    </div>

                    {/* FILTER & BATCH ACTION BAR */}
                    <div className="rounded-2xl border border-white/[0.08] bg-[#0b1120] p-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                            <input
                                type="search"
                                value={searchQuery}
                                onChange={e => setSearchQuery(e.target.value)}
                                placeholder="Rechercher par OT, désignation, statut ou commentaire..."
                                className="w-full sm:w-80 bg-[#050914] border border-white/10 rounded-xl px-3.5 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-amber-400"
                            />
                            <div className="flex flex-wrap items-center gap-2">
                                <div className="flex items-center bg-black/40 p-0.5 rounded-xl border border-white/10">
                                    {[
                                        { id: 'ALL' as const, label: `Tous (${summary.totalCount})` },
                                        { id: 'MISSING' as const, label: `Manquants (${summary.missingCount})` },
                                        { id: 'READY' as const, label: `Prêts (${summary.readyCount})` },
                                    ].map(f => (
                                        <button
                                            key={f.id}
                                            type="button"
                                            onClick={() => setReadinessFilter(f.id)}
                                            className={`px-2.5 py-1 rounded-lg text-[11px] font-black ${
                                                readinessFilter === f.id ? 'bg-cyan-500 text-slate-950' : 'text-slate-400 hover:text-white'
                                            }`}
                                        >
                                            {f.label}
                                        </button>
                                    ))}
                                </div>

                                <select
                                    value={typeFilter}
                                    onChange={e => setTypeFilter(e.target.value)}
                                    className="bg-[#050914] border border-white/10 rounded-xl px-3 py-1.5 text-xs text-slate-200"
                                >
                                    <option value="ALL">Tous types</option>
                                    {summary.types.map(tp => (
                                        <option key={tp} value={tp}>
                                            {tp}
                                        </option>
                                    ))}
                                </select>

                                <select
                                    value={sortBy}
                                    onChange={e => setSortBy(e.target.value as any)}
                                    className="bg-[#050914] border border-white/10 rounded-xl px-3 py-1.5 text-xs text-slate-200"
                                >
                                    <option value="default">Tri : Par défaut</option>
                                    <option value="budget">Tri : Budget ↓</option>
                                    <option value="date">Tri : Début planifié ↑</option>
                                    <option value="status">Tri : Statut A–Z</option>
                                </select>
                            </div>
                        </div>

                        {/* Batch Actions Bar when checkboxes are selected */}
                        {selectedIds.length > 0 && (
                            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 rounded-xl bg-cyan-500/15 border border-cyan-400/40">
                                <span className="text-xs font-black text-cyan-200">
                                    ☑️ {selectedIds.length} pièce(s) sélectionnée(s)
                                </span>
                                <div className="flex flex-wrap items-center gap-2">
                                    <button
                                        type="button"
                                        onClick={() => handleBatchReadiness(1)}
                                        className="px-3 py-1 rounded-lg bg-emerald-500 text-slate-950 text-[11px] font-black"
                                    >
                                        ✅ Marquer Disponible
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => handleBatchReadiness(0)}
                                        className="px-3 py-1 rounded-lg bg-red-500/25 border border-red-400/50 text-red-200 text-[11px] font-black"
                                    >
                                        ✗ Marquer Manquant
                                    </button>
                                    <select
                                        value={batchStatusValue}
                                        onChange={e => setBatchStatusValue(e.target.value)}
                                        className="bg-[#050914] border border-white/15 rounded-lg px-2.5 py-1 text-[11px] text-white"
                                    >
                                        {statusOptions.map(s => (
                                            <option key={s} value={s}>
                                                {s}
                                            </option>
                                        ))}
                                    </select>
                                    <button
                                        type="button"
                                        onClick={handleBatchStatus}
                                        className="px-2.5 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-[11px] font-black text-white"
                                    >
                                        Appliquer Statut
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setSelectedIds([])}
                                        className="px-2 py-1 text-xs text-slate-300 hover:text-white"
                                    >
                                        ✕
                                    </button>
                                </div>
                            </div>
                        )}
                    </div>

                    {/* CLEAN, READABLE MATRICE PDR */}
                    <div className="rounded-3xl border border-white/[0.08] bg-[#0b1120] overflow-hidden shadow-xl">
                        <div className="px-5 py-3.5 border-b border-white/[0.07] flex items-center justify-between">
                            <h3 className="text-xs font-black uppercase tracking-widest text-slate-200">
                                Matrice PDR — {filteredRows.length} article(s) affiché(s) sur {summary.totalCount}
                            </h3>
                            <span className="text-xs font-mono font-black text-amber-300">
                                Sous-total affiché :{' '}
                                {fmtMoney(
                                    filteredRows.reduce((s, r) => s + r.total, 0),
                                    currency
                                )}
                            </span>
                        </div>
                        <div className="overflow-x-auto">
                            <table className="w-full text-xs text-left">
                                <thead className="bg-[#070d1c] text-[10px] font-black uppercase tracking-wider text-slate-400 border-b border-white/[0.06]">
                                    <tr>
                                        <th className="px-3 py-3 w-8">
                                            <input
                                                type="checkbox"
                                                checked={filteredRows.length > 0 && selectedIds.length === filteredRows.length}
                                                onChange={toggleSelectAll}
                                                className="rounded cursor-pointer"
                                            />
                                        </th>
                                        <th className="px-3 py-3">Disponibilité</th>
                                        <th className="px-2 py-3 text-center">Crit.</th>
                                        <th className="px-3 py-3">OT</th>
                                        <th className="px-3 py-3 min-w-[240px]">Désignation</th>
                                        <th className="px-3 py-3">Statut Logistique</th>
                                        <th className="px-3 py-3 text-right">Qté</th>
                                        <th className="px-3 py-3 text-right">Prix U.</th>
                                        <th className="px-3 py-3 text-right">Total</th>
                                        <th className="px-3 py-3">Début Planifié</th>
                                        <th className="px-3 py-3">Échéance</th>
                                        <th className="px-3 py-3">Commentaire</th>
                                        <th className="px-2 py-3 w-8" />
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-white/[0.05]">
                                    {filteredRows.map(({ item, qty, priceU, total, isReady, statusNorm, otStr, linked, isManualCritical, isUrgent }) => {
                                        const isChecked = selectedIds.includes(item.id);
                                        return (
                                            <tr
                                                key={item.id}
                                                className={`transition-colors ${
                                                    isChecked
                                                        ? 'bg-cyan-500/[0.08]'
                                                        : isReady
                                                          ? 'bg-emerald-500/[0.03] hover:bg-emerald-500/[0.06]'
                                                          : 'hover:bg-white/[0.03]'
                                                }`}
                                            >
                                                <td className="px-3 py-2.5">
                                                    <input
                                                        type="checkbox"
                                                        checked={isChecked}
                                                        onChange={() =>
                                                            setSelectedIds(prev =>
                                                                prev.includes(item.id)
                                                                    ? prev.filter(x => x !== item.id)
                                                                    : [...prev, item.id]
                                                            )
                                                        }
                                                        className="rounded cursor-pointer"
                                                    />
                                                </td>
                                                <td className="px-3 py-2.5">
                                                    <button
                                                        type="button"
                                                        onClick={() =>
                                                            updateSinglePdr(item.id, {
                                                                readiness: isReady ? 0 : 1,
                                                                status: !isReady ? 'Prêt' : item.status === 'Prêt' ? 'En attente' : item.status,
                                                            })
                                                        }
                                                        className={`px-2.5 py-1 rounded-lg text-[10px] font-black border transition-all whitespace-nowrap ${
                                                            isReady
                                                                ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/40 hover:bg-emerald-500/30'
                                                                : 'bg-red-500/15 text-red-300 border-red-400/35 hover:bg-emerald-500/20 hover:text-emerald-200'
                                                        }`}
                                                    >
                                                        {isReady ? '✓ Disponible' : '● Manquante'}
                                                    </button>
                                                </td>
                                                <td className="px-2 py-2.5 text-center">
                                                    <button
                                                        type="button"
                                                        onClick={() => updateSinglePdr(item.id, { criticity: isManualCritical ? 0 : 1 })}
                                                        className={`text-sm transition-transform hover:scale-125 ${
                                                            isManualCritical ? 'text-red-400' : isUrgent ? 'text-amber-400' : 'text-slate-600'
                                                        }`}
                                                        title={isManualCritical ? 'Critique (cliquer pour retirer)' : 'Marquer critique'}
                                                    >
                                                        {isManualCritical ? '★' : isUrgent ? '🔥' : '☆'}
                                                    </button>
                                                </td>
                                                <td className="px-3 py-2.5 font-mono text-[11px] text-cyan-300 whitespace-nowrap">
                                                    <input
                                                        type="text"
                                                        value={otStr}
                                                        onChange={e => updateSinglePdr(item.id, { OT: e.target.value })}
                                                        placeholder="OT"
                                                        className="w-20 bg-transparent border border-transparent hover:border-white/15 focus:border-cyan-400 rounded px-1.5 py-0.5 text-cyan-300 font-mono focus:outline-none"
                                                    />
                                                </td>
                                                <td className="px-3 py-2.5">
                                                    <input
                                                        type="text"
                                                        value={item.sparePart || ''}
                                                        onChange={e => updateSinglePdr(item.id, { sparePart: e.target.value })}
                                                        className="w-full bg-transparent border border-transparent hover:border-white/15 focus:border-cyan-400 rounded px-1.5 py-0.5 text-white font-bold focus:outline-none"
                                                    />
                                                </td>
                                                <td className="px-3 py-2.5">
                                                    <select
                                                        value={statusNorm}
                                                        onChange={e => {
                                                            const nextSt = e.target.value;
                                                            const isRdy = nextSt.toLowerCase().includes('prêt') || nextSt.toLowerCase().includes('pret');
                                                            updateSinglePdr(item.id, { status: nextSt, readiness: isRdy ? 1 : item.readiness });
                                                        }}
                                                        className="bg-[#050914] border border-white/10 rounded-lg px-2 py-1 text-[11px] font-bold text-amber-200 focus:outline-none focus:border-amber-400"
                                                    >
                                                        {statusOptions.map(s => (
                                                            <option key={s} value={s}>
                                                                {s}
                                                            </option>
                                                        ))}
                                                    </select>
                                                </td>
                                                <td className="px-3 py-2.5 text-right">
                                                    <input
                                                        type="number"
                                                        min={0}
                                                        value={qty}
                                                        onChange={e => updateSinglePdr(item.id, { qty: Number(e.target.value) || 0 })}
                                                        className="w-16 text-right bg-[#050914] border border-white/10 rounded-lg px-2 py-1 font-mono text-white focus:outline-none focus:border-cyan-400"
                                                    />
                                                </td>
                                                <td className="px-3 py-2.5 text-right">
                                                    <input
                                                        type="number"
                                                        min={0}
                                                        value={priceU}
                                                        onChange={e => updateSinglePdr(item.id, { priceU: Number(e.target.value) || 0 })}
                                                        className="w-24 text-right bg-[#050914] border border-white/10 rounded-lg px-2 py-1 font-mono text-slate-200 focus:outline-none focus:border-cyan-400"
                                                    />
                                                </td>
                                                <td className="px-3 py-2.5 text-right font-mono font-black text-amber-300 whitespace-nowrap">
                                                    {total > 0 ? fmtMoney(total, currency) : <span className="text-slate-600">—</span>}
                                                </td>
                                                <td className="px-3 py-2.5 font-mono text-[11px] whitespace-nowrap">
                                                    {linked ? (
                                                        <span className="text-emerald-300">📅 {linked.startLabel}</span>
                                                    ) : (
                                                        <span className="text-slate-600">Non liée</span>
                                                    )}
                                                </td>
                                                <td className="px-3 py-2.5">
                                                    <input
                                                        type="date"
                                                        value={
                                                            item.dueDate && /^\d{4}-\d{2}-\d{2}/.test(String(item.dueDate))
                                                                ? String(item.dueDate).slice(0, 10)
                                                                : ''
                                                        }
                                                        onChange={e => updateSinglePdr(item.id, { dueDate: e.target.value || null })}
                                                        className="bg-[#050914] border border-white/10 rounded-lg px-2 py-1 text-[11px] text-slate-300 focus:outline-none focus:border-cyan-400"
                                                    />
                                                </td>
                                                <td className="px-3 py-2.5">
                                                    <input
                                                        type="text"
                                                        value={item.comment || ''}
                                                        onChange={e => updateSinglePdr(item.id, { comment: e.target.value })}
                                                        placeholder="Observation..."
                                                        className="w-36 bg-[#050914] border border-white/10 rounded-lg px-2 py-1 text-[11px] text-slate-200 placeholder-slate-600 focus:outline-none focus:border-cyan-400"
                                                    />
                                                </td>
                                                <td className="px-2 py-2.5 text-center">
                                                    <button
                                                        type="button"
                                                        onClick={() => handleDeletePdr(item.id)}
                                                        className="text-slate-500 hover:text-red-400 text-xs font-black"
                                                        title="Supprimer cette ligne PDR"
                                                    >
                                                        ✕
                                                    </button>
                                                </td>
                                            </tr>
                                        );
                                    })}
                                    {filteredRows.length === 0 && (
                                        <tr>
                                            <td colSpan={13} className="px-6 py-10 text-center text-xs text-slate-500">
                                                Aucune pièce de rechange ne correspond à vos filtres.
                                            </td>
                                        </tr>
                                    )}
                                </tbody>
                            </table>
                        </div>
                    </div>
                </div>
            )}

            {/* ═══════════════════════════════════════════════════════════════
               TAB 2: 📈 COURBE S & ANALYSE FINANCIÈRE
               ═══════════════════════════════════════════════════════════════ */}
            {activeTab === 'analytics' && (
                <div className="space-y-6">
                    {/* CLEAN 2-LINE S-CURVE */}
                    <div className="rounded-3xl border border-white/[0.08] bg-[#0b1120] p-6">
                        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                            <div>
                                <h3 className="text-xs font-black uppercase tracking-widest text-slate-200 flex items-center gap-2">
                                    <span className="w-2 h-2 rounded-full bg-emerald-400" />
                                    Courbe S d&apos;Approvisionnement PDR (Planifié vs Disponible)
                                </h3>
                                <p className="text-[11px] text-slate-400 mt-0.5">
                                    {summary.totalCount - summary.unplannedCount} pièce(s) datée(s)
                                    {summary.unplannedCount > 0
                                        ? ` · ⚠️ ${summary.unplannedCount} pièce(s) sans date planifiée (non affichées sur l'axe temps)`
                                        : ''}
                                </p>
                            </div>
                            <div className="flex items-center gap-1 bg-black/40 p-0.5 rounded-xl border border-white/10">
                                {[
                                    { l: '6H', v: 6 },
                                    { l: '12H', v: 12 },
                                    { l: '1J', v: 24 },
                                    { l: '1S', v: 168 },
                                ].map(r => (
                                    <button
                                        key={r.v}
                                        type="button"
                                        onClick={() => setScurveResHours(r.v)}
                                        className={`px-2.5 py-1 rounded-lg text-[10px] font-black ${
                                            scurveResHours === r.v ? 'bg-amber-500 text-slate-950' : 'text-slate-400 hover:text-white'
                                        }`}
                                    >
                                        {r.l}
                                    </button>
                                ))}
                            </div>
                        </div>

                        {sCurveData.length === 0 ? (
                            <div className="py-12 text-center text-xs text-slate-400">
                                Aucune pièce liée à une date planifiée ou d&apos;échéance pour tracer la Courbe S.
                            </div>
                        ) : (
                            <div className="h-[270px] w-full">
                                <ResponsiveContainer width="100%" height="100%">
                                    <ComposedChart data={sCurveData} margin={{ top: 10, right: 16, left: -12, bottom: 4 }}>
                                        <defs>
                                            <linearGradient id="pdrGapGrad" x1="0" y1="0" x2="0" y2="1">
                                                <stop offset="0%" stopColor="#ef4444" stopOpacity={0.22} />
                                                <stop offset="100%" stopColor="#ef4444" stopOpacity={0.02} />
                                            </linearGradient>
                                            <linearGradient id="pdrOkGrad" x1="0" y1="0" x2="0" y2="1">
                                                <stop offset="0%" stopColor="#10b981" stopOpacity={0.18} />
                                                <stop offset="100%" stopColor="#10b981" stopOpacity={0.02} />
                                            </linearGradient>
                                        </defs>
                                        <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.10)" vertical={false} />
                                        <XAxis dataKey="label" tick={{ fill: '#94a3b8', fontSize: 10, fontWeight: 700 }} axisLine={false} tickLine={false} />
                                        <YAxis allowDecimals={false} tick={{ fill: '#94a3b8', fontSize: 10 }} axisLine={false} tickLine={false} />
                                        <Tooltip
                                            contentStyle={{
                                                backgroundColor: '#081022',
                                                border: '1px solid rgba(255,255,255,0.15)',
                                                borderRadius: '12px',
                                                fontSize: '12px',
                                            }}
                                        />
                                        <Area type="monotone" dataKey="gap" name="Écart" fill="url(#pdrGapGrad)" stroke="none" />
                                        <Area type="monotone" dataKey="ready" name="Disponible" fill="url(#pdrOkGrad)" stroke="none" />
                                        <Line type="monotone" dataKey="planned" name="Demande Planifiée" stroke="#ef4444" strokeWidth={2.5} strokeDasharray="6 4" dot={false} />
                                        <Line type="monotone" dataKey="ready" name="PDR Disponibles" stroke="#10b981" strokeWidth={3.5} dot={false} />
                                    </ComposedChart>
                                </ResponsiveContainer>
                            </div>
                        )}
                    </div>

                    {/* BUDGET BY PROCUREMENT STATUS + TOP 6 COSTLIEST PDR */}
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                        <div className="rounded-3xl border border-white/[0.08] bg-[#0b1120] p-6">
                            <h3 className="text-xs font-black uppercase tracking-widest text-slate-200 flex items-center gap-2 mb-4">
                                <span className="w-2 h-2 rounded-full bg-amber-400" />
                                Budget ({currency}) par Statut d&apos;Achat
                            </h3>
                            <div className="h-[260px] w-full">
                                <ResponsiveContainer width="100%" height="100%">
                                    <BarChart
                                        data={summary.pipeline.filter(p => p.budget > 0)}
                                        layout="vertical"
                                        margin={{ top: 4, right: 64, left: 8, bottom: 4 }}
                                    >
                                        <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.10)" horizontal={false} />
                                        <XAxis type="number" tick={{ fill: '#94a3b8', fontSize: 10 }} axisLine={false} tickLine={false} />
                                        <YAxis
                                            type="category"
                                            dataKey="status"
                                            width={140}
                                            tick={{ fill: '#e2e8f0', fontSize: 11, fontWeight: 700 }}
                                            axisLine={false}
                                            tickLine={false}
                                        />
                                        <Tooltip
                                            formatter={(v: any) => fmtMoney(Number(v), currency)}
                                            contentStyle={{
                                                backgroundColor: '#081022',
                                                border: '1px solid rgba(255,255,255,0.15)',
                                                borderRadius: '12px',
                                                fontSize: '12px',
                                            }}
                                        />
                                        <Bar dataKey="budget" name="Budget" radius={[0, 8, 8, 0]} maxBarSize={28}>
                                            {summary.pipeline
                                                .filter(p => p.budget > 0)
                                                .map(p => (
                                                    <Cell key={p.status} fill={p.color} />
                                                ))}
                                            <LabelList
                                                dataKey="budget"
                                                position="right"
                                                fill="#f8fafc"
                                                fontSize={10}
                                                fontWeight={800}
                                                formatter={(v: any) => fmtMoney(Number(v), currency)}
                                            />
                                        </Bar>
                                    </BarChart>
                                </ResponsiveContainer>
                            </div>
                        </div>

                        <div className="rounded-3xl border border-white/[0.08] bg-[#0b1120] p-6">
                            <h3 className="text-xs font-black uppercase tracking-widest text-slate-200 flex items-center gap-2 mb-4">
                                <span className="w-2 h-2 rounded-full bg-rose-400" />
                                Top Références PDR par Enjeu Financier
                            </h3>
                            <div className="space-y-2.5">
                                {summary.topCostlyItems.length === 0 ? (
                                    <p className="text-xs text-slate-500 py-8 text-center">Aucune pièce valorisée.</p>
                                ) : (
                                    summary.topCostlyItems.map((e, idx) => (
                                        <div
                                            key={e.item.id}
                                            className="flex items-center justify-between gap-3 p-3 rounded-2xl bg-white/[0.03] border border-white/[0.06]"
                                        >
                                            <div className="min-w-0">
                                                <p className="text-xs font-black text-white truncate">
                                                    #{idx + 1} · {e.item.sparePart}
                                                </p>
                                                <p className="text-[11px] text-slate-400 mt-0.5">
                                                    OT {e.otStr || '—'} · <span className="text-amber-200 font-bold">{e.statusNorm}</span>
                                                </p>
                                            </div>
                                            <div className="text-right shrink-0">
                                                <p className="text-xs font-mono font-black text-amber-300">
                                                    {fmtMoney(e.total, currency)}
                                                </p>
                                                <span
                                                    className={`text-[9px] font-black ${
                                                        e.isReady ? 'text-emerald-300' : 'text-red-300'
                                                    }`}
                                                >
                                                    {e.isReady ? 'Disponible' : 'Manquante'}
                                                </span>
                                            </div>
                                        </div>
                                    ))
                                )}
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};
