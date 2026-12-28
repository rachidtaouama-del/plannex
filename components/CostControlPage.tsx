import React, { useMemo, useState } from 'react';
import {
    ResponsiveContainer,
    PieChart,
    Pie,
    Cell,
    Tooltip,
    BarChart,
    Bar,
    XAxis,
    YAxis,
    CartesianGrid,
    ComposedChart,
    Line,
    Area,
    LabelList,
} from 'recharts';
import type {
    SchedulingTaskData,
    CompanyCost,
    EvaluationData,
    ScaffoldingRecord,
    HandlingRecord,
    PDRItem,
} from '../types';
import { ReportExportMenu } from './ReportExportMenu';
import { exportCostReportPDF } from '../services/executivePdfReportService';
import { exportCostReportPPT } from '../services/executivePptReportService';

interface CostControlPageProps {
    tasks: SchedulingTaskData[];
    costData: CompanyCost[];
    evaluationData?: EvaluationData | null;
    costHubEntries?: any[];
    scaffoldingRecords?: ScaffoldingRecord[];
    handlingRecords?: HandlingRecord[];
    pdrItems?: PDRItem[];
    onBack: () => void;
    projectName?: string;
    onExportGlobalPDF?: () => Promise<void>;
    onExportGlobalPPT?: () => Promise<void>;
}

const PALETTE = ['#10b981', '#3b82f6', '#f59e0b', '#8b5cf6', '#ef4444', '#06b6d4', '#ec4899', '#6366f1'];

const fmtMoney = (v: number, cur: string) => `${Math.round(v || 0).toLocaleString('fr-FR')} ${cur}`;
const fmtCompact = (v: number) =>
    v >= 1_000_000 ? `${(v / 1_000_000).toFixed(2)}M` : v >= 1_000 ? `${Math.round(v / 1_000)}k` : String(Math.round(v));

export const CostControlPage: React.FC<CostControlPageProps> = ({
    tasks,
    scaffoldingRecords = [],
    handlingRecords = [],
    pdrItems = [],
    onBack,
    projectName,
    onExportGlobalPDF,
    onExportGlobalPPT,
}) => {
    const [activeTab, setActiveTab] = useState<'overview' | 'journal'>('overview');
    const [currency, setCurrency] = useState<'MAD' | '€' | '$'>('MAD');
    const [pillarFilter, setPillarFilter] = useState<'ALL' | 'DATA' | 'PDR' | 'SCAFF' | 'MANUT'>('ALL');
    const [disciplineFilter, setDisciplineFilter] = useState<string>('ALL');
    const [companyFilter, setCompanyFilter] = useState<string>('ALL');
    const [familyFilter, setFamilyFilter] = useState<string>('ALL');
    const [hideZeroRows, setHideZeroRows] = useState<boolean>(false);
    const [searchQuery, setSearchQuery] = useState<string>('');
    const [sortBy, setSortBy] = useState<'total' | 'ot' | 'company'>('total');
    const [scurveResHours, setScurveResHours] = useState<number>(24);

    // ── CONSOLIDATED 4-PILLAR FINANCIAL ENGINE (100% SYNCHRONIZED WITH PDF) ──
    const consolidated = useMemo(() => {
        const pdrByOt = new Map<string, number>();
        pdrItems.forEach(p => {
            const ot = String(p.OT || '').trim();
            if (!ot || ot === '0' || ot === 'NA') return;
            pdrByOt.set(ot, (pdrByOt.get(ot) || 0) + (Number(p.qty) || 0) * (Number(p.priceU) || 0));
        });

        const scaffByOt = new Map<string, number>();
        scaffoldingRecords.forEach(r => {
            const ot = String(r.OT || '').trim();
            if (!ot || ot === '0' || ot === 'NA') return;
            const c =
                Number(r.totalPrice) || (Number(r.QT) || 0) * (Number(r.priceU) || 0) + (Number(r.additionalCost) || 0);
            scaffByOt.set(ot, (scaffByOt.get(ot) || 0) + c);
        });

        const handByOt = new Map<string, number>();
        handlingRecords.forEach(r => {
            const ot = String(r.OT || '').trim();
            if (!ot || ot === '0' || ot === 'NA') return;
            const c =
                Number(r.totalPrice) ||
                (Number(r.QT ?? r.hours) || 0) * (Number(r.priceU) || 0) + (Number(r.additionalCost) || 0);
            handByOt.set(ot, (handByOt.get(ot) || 0) + c);
        });

        const seenOts = new Set<string>();
        let dataTotal = 0;
        let pdrTotal = 0;
        let scaffTotal = 0;
        let handTotal = 0;

        const rows = tasks.map(t => {
            const ot = String(t.OT || '').trim();
            const validOt = ot !== '' && ot !== '0' && ot !== 'NA' && ot !== 'null';
            const isLead = validOt && !seenOts.has(ot);
            if (validOt) seenOts.add(ot);

            const qty = Number(t.QT) || 0;
            const priceU = Number(t['Prix U']) || 0;
            const addCost = Number(t['Additional Cost']) || 0;
            const dataCost = t['DATA_COST'] !== undefined ? Number(t['DATA_COST']) || 0 : qty * priceU + addCost;
            const pdrCost = isLead ? (pdrByOt.has(ot) ? pdrByOt.get(ot)! : Number(t['PDR COST']) || 0) : 0;
            const scaffCost = isLead ? (scaffByOt.has(ot) ? scaffByOt.get(ot)! : Number(t['SCAFFOLDING COST']) || 0) : 0;
            const handCost = isLead ? (handByOt.has(ot) ? handByOt.get(ot)! : Number(t['HANDLING COST']) || 0) : 0;
            const total = dataCost + pdrCost + scaffCost + handCost;

            dataTotal += dataCost;
            pdrTotal += pdrCost;
            scaffTotal += scaffCost;
            handTotal += handCost;

            const startMs = t['START DATE'] ? new Date(t['START DATE']).getTime() : NaN;

            return {
                id: t.id,
                ot: ot || '-',
                title: String(t['GLOBAL TASKS'] || `Tâche #${t.id}`),
                discipline: (t.DISCIPLINE || 'Autre').trim() || 'Autre',
                company: (t.COMPANY || 'Non assigné').trim() || 'Non assigné',
                family: (t.FAMILLE || 'Sans Famille').trim() || 'Sans Famille',
                zone: (t.ZONE || 'Sans Zone').trim() || 'Sans Zone',
                startMs: isNaN(startMs) ? null : startMs,
                dataCost,
                pdrCost,
                scaffCost,
                handCost,
                total,
            };
        });

        // Unlinked PDR / Scaff / Hand
        pdrByOt.forEach((c, ot) => {
            if (!seenOts.has(ot)) pdrTotal += c;
        });
        pdrItems.forEach(p => {
            const ot = String(p.OT || '').trim();
            if (!ot || ot === '0' || ot === 'NA') pdrTotal += (Number(p.qty) || 0) * (Number(p.priceU) || 0);
        });
        scaffByOt.forEach((c, ot) => {
            if (!seenOts.has(ot)) scaffTotal += c;
        });
        handByOt.forEach((c, ot) => {
            if (!seenOts.has(ot)) handTotal += c;
        });

        const totalBudget = dataTotal + pdrTotal + scaffTotal + handTotal;

        const companyMap = new Map<string, number>();
        const discMap = new Map<string, number>();
        const famMap = new Map<string, number>();

        const enrichedRows = rows.map(r => {
            companyMap.set(r.company, (companyMap.get(r.company) || 0) + r.total);
            discMap.set(r.discipline, (discMap.get(r.discipline) || 0) + r.total);
            famMap.set(r.family, (famMap.get(r.family) || 0) + r.total);
            return { ...r, pct: totalBudget > 0 ? (r.total / totalBudget) * 100 : 0 };
        });

        const toRanked = (m: Map<string, number>) =>
            Array.from(m.entries())
                .filter(([, v]) => v > 0)
                .sort((a, b) => b[1] - a[1])
                .map(([name, value], i) => ({
                    name,
                    value: Math.round(value),
                    pct: totalBudget > 0 ? Number(((value / totalBudget) * 100).toFixed(1)) : 0,
                    color: PALETTE[i % PALETTE.length],
                }));

        const sortedByCost = [...enrichedRows].sort((a, b) => b.total - a.total);
        const pricedCount = enrichedRows.filter(r => r.total > 0).length;
        const unpricedCount = enrichedRows.length - pricedCount;
        const top2Sum = sortedByCost.slice(0, 2).reduce((s, r) => s + r.total, 0);
        const paretoTop2Pct = totalBudget > 0 ? Math.round((top2Sum / totalBudget) * 100) : 0;

        const pillars = [
            { id: 'DATA' as const, name: 'Exécution (DATA)', value: dataTotal, color: '#3b82f6' },
            { id: 'PDR' as const, name: 'PDR (Pièces)', value: pdrTotal, color: '#f59e0b' },
            { id: 'SCAFF' as const, name: 'Échafaudage', value: scaffTotal, color: '#8b5cf6' },
            { id: 'MANUT' as const, name: 'Manutention', value: handTotal, color: '#06b6d4' },
        ];

        const disciplines = Array.from(new Set(enrichedRows.map(r => r.discipline))).sort();
        const companies = Array.from(new Set(enrichedRows.map(r => r.company))).sort();
        const families = Array.from(new Set(enrichedRows.map(r => r.family))).sort();

        return {
            totalBudget,
            dataTotal,
            pdrTotal,
            scaffTotal,
            handTotal,
            rows: enrichedRows,
            topTasks: sortedByCost.filter(r => r.total > 0).slice(0, 7),
            pricedCount,
            unpricedCount,
            paretoTop2Pct,
            pillars,
            activePillars: pillars.filter(p => p.value > 0),
            byCompany: toRanked(companyMap),
            byDiscipline: toRanked(discMap),
            byFamily: toRanked(famMap),
            disciplines,
            companies,
            families,
        };
    }, [tasks, pdrItems, scaffoldingRecords, handlingRecords]);

    // Clean Chronological Budget S-Curve
    const sCurveData = useMemo(() => {
        const dated = consolidated.rows.filter(r => r.startMs !== null && r.total > 0);
        if (dated.length === 0) return [];
        const minMs = Math.min(...dated.map(r => r.startMs!));
        const maxMs = Math.max(...dated.map(r => r.startMs!));
        const stepMs = scurveResHours * 3_600_000;
        const pts: { label: string; planned: number }[] = [];
        for (let ts = minMs; ts <= maxMs + stepMs; ts += stepMs) {
            const cum = dated.filter(r => r.startMs! <= ts).reduce((s, r) => s + r.total, 0);
            pts.push({
                label:
                    new Date(ts).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' }) +
                    (scurveResHours < 24
                        ? ' ' + new Date(ts).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
                        : ''),
                planned: Math.round(cum),
            });
            if (pts.length > 50) break;
        }
        return pts;
    }, [consolidated.rows, scurveResHours]);

    // Filtered Journal Rows
    const filteredJournal = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        const list = consolidated.rows.filter(r => {
            if (hideZeroRows && r.total <= 0) return false;
            if (pillarFilter === 'DATA' && r.dataCost <= 0) return false;
            if (pillarFilter === 'PDR' && r.pdrCost <= 0) return false;
            if (pillarFilter === 'SCAFF' && r.scaffCost <= 0) return false;
            if (pillarFilter === 'MANUT' && r.handCost <= 0) return false;
            if (disciplineFilter !== 'ALL' && r.discipline !== disciplineFilter) return false;
            if (companyFilter !== 'ALL' && r.company !== companyFilter) return false;
            if (familyFilter !== 'ALL' && r.family !== familyFilter) return false;
            if (
                q &&
                !r.title.toLowerCase().includes(q) &&
                !r.ot.toLowerCase().includes(q) &&
                !r.company.toLowerCase().includes(q) &&
                !r.discipline.toLowerCase().includes(q)
            ) {
                return false;
            }
            return true;
        });

        if (sortBy === 'ot') return [...list].sort((a, b) => a.ot.localeCompare(b.ot, 'fr', { numeric: true }));
        if (sortBy === 'company') return [...list].sort((a, b) => a.company.localeCompare(b.company, 'fr'));
        return [...list].sort((a, b) => b.total - a.total);
    }, [consolidated.rows, hideZeroRows, pillarFilter, disciplineFilter, companyFilter, familyFilter, searchQuery, sortBy]);

    const journalTotals = useMemo(
        () => ({
            data: filteredJournal.reduce((s, r) => s + r.dataCost, 0),
            pdr: filteredJournal.reduce((s, r) => s + r.pdrCost, 0),
            scaff: filteredJournal.reduce((s, r) => s + r.scaffCost, 0),
            hand: filteredJournal.reduce((s, r) => s + r.handCost, 0),
            total: filteredJournal.reduce((s, r) => s + r.total, 0),
        }),
        [filteredJournal]
    );

    const topCompany = consolidated.byCompany[0] || null;

    return (
        <div className="p-5 sm:p-7 flex flex-col gap-6 w-full min-h-screen bg-[#060911] text-slate-200">
            {/* ── EXECUTIVE HEADER + 2 TABS ─────────────────────────────────── */}
            <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 pb-5 border-b border-white/[0.07]">
                <div className="flex items-center gap-4">
                    <button
                        type="button"
                        onClick={onBack}
                        className="w-10 h-10 rounded-xl bg-white/[0.05] hover:bg-white/[0.12] border border-white/10 flex items-center justify-center text-slate-200 text-sm font-black transition-all"
                        title="Retour"
                    >
                        ←
                    </button>
                    <div className="w-1.5 h-12 rounded-full bg-gradient-to-b from-emerald-400 via-teal-400 to-cyan-400 shadow-[0_0_14px_rgba(16,185,129,0.5)]" />
                    <div>
                        <span className="text-[10px] font-black uppercase tracking-[0.28em] text-emerald-400">
                            PlanneX · Pilotage Budgétaire
                        </span>
                        <h1 className="text-2xl sm:text-3xl font-black text-white tracking-tight uppercase mt-0.5">
                            Contrôle des Coûts{' '}
                            <span className="text-transparent bg-clip-text bg-gradient-to-r from-emerald-300 to-cyan-300">
                                &amp; Budget
                            </span>
                        </h1>
                    </div>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                    <div className="flex items-center bg-[#04070e] p-1 rounded-2xl border border-white/10 gap-1">
                        {[
                            { id: 'overview' as const, label: '💰 Synthèse & Courbe S' },
                            { id: 'journal' as const, label: `📋 Journal des Transactions (${consolidated.rows.length})` },
                        ].map(tab => (
                            <button
                                key={tab.id}
                                type="button"
                                onClick={() => setActiveTab(tab.id)}
                                className={`px-3.5 py-2 rounded-xl text-xs font-black transition-all ${
                                    activeTab === tab.id
                                        ? 'bg-gradient-to-r from-emerald-500 to-teal-500 text-slate-950 shadow-lg'
                                        : 'text-slate-300 hover:text-white hover:bg-white/[0.05]'
                                }`}
                            >
                                {tab.label}
                            </button>
                        ))}
                    </div>

                    <div className="flex items-center bg-black/40 p-1 rounded-xl border border-white/10">
                        {(['MAD', '€', '$'] as const).map(cur => (
                            <button
                                key={cur}
                                type="button"
                                onClick={() => setCurrency(cur)}
                                className={`px-2.5 py-1 rounded-lg text-[10px] font-black ${
                                    currency === cur ? 'bg-emerald-500 text-slate-950' : 'text-slate-400 hover:text-white'
                                }`}
                            >
                                {cur}
                            </button>
                        ))}
                    </div>

                    <ReportExportMenu
                        accent="emerald"
                        onExportPDF={() =>
                            exportCostReportPDF(tasks, pdrItems, scaffoldingRecords, handlingRecords, {
                                projectName,
                                includeUnlinked: true,
                            })
                        }
                        onExportPPT={() =>
                            exportCostReportPPT(tasks, pdrItems, scaffoldingRecords, handlingRecords, {
                                projectName,
                                includeUnlinked: true,
                            })
                        }
                        onExportGlobalPDF={onExportGlobalPDF}
                        onExportGlobalPPT={onExportGlobalPPT}
                    />
                </div>
            </div>

            {/* ── 5 CLICKABLE PILLAR KPI CARDS ──────────────────────────────── */}
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-4">
                {[
                    {
                        id: 'ALL' as const,
                        label: 'Budget Total',
                        val: consolidated.totalBudget,
                        sub: `${consolidated.pricedCount} / ${consolidated.rows.length} tâches chiffrées`,
                        color: '#10b981',
                    },
                    {
                        id: 'DATA' as const,
                        label: 'Exécution (DATA)',
                        val: consolidated.dataTotal,
                        sub: `${consolidated.totalBudget > 0 ? ((consolidated.dataTotal / consolidated.totalBudget) * 100).toFixed(1) : '0.0'}% du budget`,
                        color: '#3b82f6',
                    },
                    {
                        id: 'PDR' as const,
                        label: 'PDR (Pièces)',
                        val: consolidated.pdrTotal,
                        sub: `${consolidated.totalBudget > 0 ? ((consolidated.pdrTotal / consolidated.totalBudget) * 100).toFixed(1) : '0.0'}% du budget`,
                        color: '#f59e0b',
                    },
                    {
                        id: 'SCAFF' as const,
                        label: 'Échafaudage',
                        val: consolidated.scaffTotal,
                        sub: `${consolidated.totalBudget > 0 ? ((consolidated.scaffTotal / consolidated.totalBudget) * 100).toFixed(1) : '0.0'}% du budget`,
                        color: '#8b5cf6',
                    },
                    {
                        id: 'MANUT' as const,
                        label: 'Manutention',
                        val: consolidated.handTotal,
                        sub: `${consolidated.totalBudget > 0 ? ((consolidated.handTotal / consolidated.totalBudget) * 100).toFixed(1) : '0.0'}% du budget`,
                        color: '#06b6d4',
                    },
                ].map(kpi => {
                    const isSelected = pillarFilter === kpi.id && activeTab === 'journal';
                    return (
                        <button
                            key={kpi.id}
                            type="button"
                            onClick={() => {
                                setPillarFilter(kpi.id);
                                if (kpi.id !== 'ALL') {
                                    setActiveTab('journal');
                                    setHideZeroRows(true);
                                }
                            }}
                            style={{
                                borderColor: isSelected ? kpi.color : `${kpi.color}40`,
                            }}
                            className="text-left rounded-2xl border bg-[#0b1120] hover:bg-[#0f172a] p-4 transition-all"
                        >
                            <div className="flex items-center justify-between mb-1.5">
                                <span className="text-[10px] font-black uppercase tracking-widest" style={{ color: kpi.color }}>
                                    {kpi.label}
                                </span>
                                <span className="w-2 h-2 rounded-full" style={{ backgroundColor: kpi.color }} />
                            </div>
                            <p className="text-xl sm:text-2xl font-black text-white font-mono tabular-nums">
                                {fmtMoney(kpi.val, currency)}
                            </p>
                            <p className="text-[11px] text-slate-400 mt-1">{kpi.sub}</p>
                        </button>
                    );
                })}
            </div>

            {/* ═══════════════════════════════════════════════════════════════
               TAB 1: 💰 SYNTHÈSE FINANCIÈRE & COURBE S (ZERO EMPTY CARDS!)
               ═══════════════════════════════════════════════════════════════ */}
            {activeTab === 'overview' && (
                <div className="space-y-6">
                    {/* ⚡ ALERTES BUDGÉTAIRES */}
                    <div className="rounded-2xl border border-white/[0.08] bg-[#0a1020] p-3.5 flex flex-wrap items-center gap-2.5 text-xs">
                        <span className="text-[10px] font-black uppercase tracking-widest text-emerald-300 mr-1">
                            ⚡ Alertes Budgétaires :
                        </span>
                        {consolidated.paretoTop2Pct > 0 && (
                            <span className="px-3 py-1 rounded-xl bg-amber-500/15 border border-amber-500/35 text-amber-200 font-bold">
                                🔥 Pareto : Top 2 tâches concentrent {consolidated.paretoTop2Pct}% du budget total
                            </span>
                        )}
                        {topCompany && (
                            <button
                                type="button"
                                onClick={() => {
                                    setCompanyFilter(topCompany.name);
                                    setHideZeroRows(true);
                                    setActiveTab('journal');
                                }}
                                className="px-3 py-1 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/35 text-cyan-200 font-bold"
                            >
                                🏢 Top Prestataire : {topCompany.name} ({fmtMoney(topCompany.value, currency)}) → Voir
                            </button>
                        )}
                        {consolidated.unpricedCount > 0 && (
                            <button
                                type="button"
                                onClick={() => {
                                    setHideZeroRows(false);
                                    setActiveTab('journal');
                                }}
                                className="px-3 py-1 rounded-xl bg-white/[0.05] hover:bg-white/[0.10] border border-white/10 text-slate-300 font-bold"
                            >
                                ⚠️ {consolidated.unpricedCount} tâche(s) à 0 {currency} (non chiffrées)
                            </button>
                        )}
                    </div>

                    {/* BUDGET S-CURVE */}
                    <div className="rounded-3xl border border-white/[0.08] bg-[#0b1120] p-6">
                        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                            <div>
                                <h3 className="text-xs font-black uppercase tracking-widest text-slate-200 flex items-center gap-2">
                                    <span className="w-2 h-2 rounded-full bg-emerald-400" />
                                    Courbe S — Budget Cumulé Planifié ({currency})
                                </h3>
                                <p className="text-[11px] text-slate-400 mt-0.5">
                                    Décaissement cumulé planifié sur la fenêtre d&apos;arrêt ({consolidated.pricedCount} tâches valorisées)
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
                                            scurveResHours === r.v ? 'bg-emerald-500 text-slate-950' : 'text-slate-400 hover:text-white'
                                        }`}
                                    >
                                        {r.l}
                                    </button>
                                ))}
                            </div>
                        </div>

                        {sCurveData.length === 0 ? (
                            <p className="py-10 text-center text-xs text-slate-500">
                                Aucune tâche chiffrée avec date de début planifiée pour tracer la Courbe S.
                            </p>
                        ) : (
                            <div className="h-[245px] w-full">
                                <ResponsiveContainer width="100%" height="100%">
                                    <ComposedChart data={sCurveData} margin={{ top: 10, right: 20, left: 6, bottom: 4 }}>
                                        <defs>
                                            <linearGradient id="costCurveGrad" x1="0" y1="0" x2="0" y2="1">
                                                <stop offset="0%" stopColor="#10b981" stopOpacity={0.25} />
                                                <stop offset="100%" stopColor="#10b981" stopOpacity={0.01} />
                                            </linearGradient>
                                        </defs>
                                        <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.10)" vertical={false} />
                                        <XAxis dataKey="label" tick={{ fill: '#94a3b8', fontSize: 10, fontWeight: 700 }} axisLine={false} tickLine={false} />
                                        <YAxis tickFormatter={fmtCompact} tick={{ fill: '#94a3b8', fontSize: 10 }} axisLine={false} tickLine={false} />
                                        <Tooltip
                                            formatter={(v: any) => fmtMoney(Number(v), currency)}
                                            contentStyle={{
                                                backgroundColor: '#081022',
                                                border: '1px solid rgba(255,255,255,0.15)',
                                                borderRadius: '12px',
                                                fontSize: '12px',
                                            }}
                                        />
                                        <Area type="monotone" dataKey="planned" name="Budget Cumulé" fill="url(#costCurveGrad)" stroke="none" />
                                        <Line type="monotone" dataKey="planned" name="Budget Cumulé" stroke="#10b981" strokeWidth={3} dot={false} />
                                    </ComposedChart>
                                </ResponsiveContainer>
                            </div>
                        )}
                    </div>

                    {/* ROW 2: CONSOLIDATED COMPANY BUDGET + TOP TASKS PARETO (ZERO EMPTY BOXES!) */}
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                        {/* Consolidated Budget by Contractor/Company */}
                        <div className="rounded-3xl border border-white/[0.08] bg-[#0b1120] p-6">
                            <div className="flex items-center justify-between mb-4">
                                <h3 className="text-xs font-black uppercase tracking-widest text-slate-200 flex items-center gap-2">
                                    <span className="w-2 h-2 rounded-full bg-cyan-400" />
                                    Budget Consolidé par Prestataire / Entreprise
                                </h3>
                                <span className="text-[10px] text-slate-400 font-bold">DATA + PDR + Échaf. + Manut.</span>
                            </div>
                            {consolidated.byCompany.length === 0 ? (
                                <p className="py-10 text-center text-xs text-slate-500">Aucun coût affecté à une entreprise.</p>
                            ) : (
                                <div style={{ height: `${Math.max(190, consolidated.byCompany.length * 46)}px` }}>
                                    <ResponsiveContainer width="100%" height="100%">
                                        <BarChart
                                            data={consolidated.byCompany}
                                            layout="vertical"
                                            margin={{ top: 4, right: 86, left: 8, bottom: 4 }}
                                        >
                                            <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.10)" horizontal={false} />
                                            <XAxis type="number" tickFormatter={fmtCompact} tick={{ fill: '#94a3b8', fontSize: 10 }} axisLine={false} tickLine={false} />
                                            <YAxis
                                                type="category"
                                                dataKey="name"
                                                width={110}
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
                                            <Bar dataKey="value" name="Budget" radius={[0, 8, 8, 0]} maxBarSize={28}>
                                                {consolidated.byCompany.map(c => (
                                                    <Cell key={c.name} fill={c.color} />
                                                ))}
                                                <LabelList
                                                    dataKey="value"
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
                            )}
                        </div>

                        {/* Top Tasks Pareto */}
                        <div className="rounded-3xl border border-white/[0.08] bg-[#0b1120] p-6">
                            <div className="flex items-center justify-between mb-4">
                                <h3 className="text-xs font-black uppercase tracking-widest text-slate-200 flex items-center gap-2">
                                    <span className="w-2 h-2 rounded-full bg-amber-400" />
                                    Top Tâches par Enjeu Budgétaire (Pareto)
                                </h3>
                                <span className="text-[10px] font-mono text-amber-300 font-black">
                                    {consolidated.topTasks.length} poste(s) chiffré(s)
                                </span>
                            </div>
                            <div className="space-y-2.5">
                                {consolidated.topTasks.length === 0 ? (
                                    <p className="py-10 text-center text-xs text-slate-500">Aucune tâche valorisée.</p>
                                ) : (
                                    consolidated.topTasks.map((t, idx) => (
                                        <div
                                            key={t.id}
                                            className="p-3 rounded-2xl bg-white/[0.03] border border-white/[0.06] space-y-1.5"
                                        >
                                            <div className="flex items-center justify-between gap-2">
                                                <p className="text-xs font-black text-white truncate">
                                                    #{idx + 1} · {t.title}
                                                </p>
                                                <span className="text-xs font-mono font-black text-amber-300 shrink-0">
                                                    {fmtMoney(t.total, currency)}
                                                </span>
                                            </div>
                                            <div className="flex items-center gap-2">
                                                <div className="flex-1 h-1.5 bg-slate-800 rounded-full overflow-hidden">
                                                    <div
                                                        className="h-full bg-gradient-to-r from-amber-500 to-emerald-400 rounded-full"
                                                        style={{ width: `${Math.min(100, t.pct)}%` }}
                                                    />
                                                </div>
                                                <span className="text-[10px] font-mono text-slate-400 w-24 text-right">
                                                    {t.company} · {t.pct.toFixed(1)}%
                                                </span>
                                            </div>
                                        </div>
                                    ))
                                )}
                            </div>
                        </div>
                    </div>

                    {/* ROW 3: ACTIVE PILLARS DONUT + DISCIPLINE BREAKDOWN (ONLY IF > 0!) */}
                    {consolidated.activePillars.length > 0 && (
                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                            <div className="rounded-3xl border border-white/[0.08] bg-[#0b1120] p-6">
                                <h3 className="text-xs font-black uppercase tracking-widest text-slate-200 flex items-center gap-2 mb-4">
                                    <span className="w-2 h-2 rounded-full bg-emerald-400" />
                                    Répartition des Postes de Coût Actifs
                                </h3>
                                <div className="flex flex-col sm:flex-row items-center gap-6">
                                    <div className="w-48 h-48 shrink-0">
                                        <ResponsiveContainer width="100%" height="100%">
                                            <PieChart>
                                                <Pie
                                                    data={consolidated.activePillars}
                                                    dataKey="value"
                                                    nameKey="name"
                                                    cx="50%"
                                                    cy="50%"
                                                    innerRadius="55%"
                                                    outerRadius="85%"
                                                    stroke="#0b1120"
                                                    strokeWidth={3}
                                                >
                                                    {consolidated.activePillars.map(p => (
                                                        <Cell key={p.id} fill={p.color} />
                                                    ))}
                                                </Pie>
                                                <Tooltip formatter={(v: any) => fmtMoney(Number(v), currency)} />
                                            </PieChart>
                                        </ResponsiveContainer>
                                    </div>
                                    <div className="flex-1 space-y-2.5 w-full">
                                        {consolidated.pillars.map(p => {
                                            const pct = consolidated.totalBudget > 0 ? (p.value / consolidated.totalBudget) * 100 : 0;
                                            return (
                                                <div key={p.id} className="flex items-center justify-between text-xs">
                                                    <div className="flex items-center gap-2">
                                                        <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: p.color }} />
                                                        <span className={p.value > 0 ? 'font-bold text-white' : 'text-slate-500'}>
                                                            {p.name}
                                                        </span>
                                                    </div>
                                                    <span className="font-mono font-bold text-slate-300">
                                                        {fmtMoney(p.value, currency)} ({pct.toFixed(1)}%)
                                                    </span>
                                                </div>
                                            );
                                        })}
                                    </div>
                                </div>
                            </div>

                            <div className="rounded-3xl border border-white/[0.08] bg-[#0b1120] p-6">
                                <h3 className="text-xs font-black uppercase tracking-widest text-slate-200 flex items-center gap-2 mb-4">
                                    <span className="w-2 h-2 rounded-full bg-violet-400" />
                                    Budget par Discipline
                                </h3>
                                <div className="space-y-3">
                                    {consolidated.byDiscipline.length === 0 ? (
                                        <p className="py-10 text-center text-xs text-slate-500">Aucun budget ventilé par discipline.</p>
                                    ) : (
                                        consolidated.byDiscipline.map(d => (
                                            <div key={d.name} className="space-y-1">
                                                <div className="flex items-center justify-between text-xs">
                                                    <span className="font-black text-white">{d.name}</span>
                                                    <span className="font-mono text-slate-200">
                                                        {fmtMoney(d.value, currency)} ({d.pct}%)
                                                    </span>
                                                </div>
                                                <div className="h-2 w-full bg-slate-800 rounded-full overflow-hidden">
                                                    <div
                                                        className="h-full rounded-full"
                                                        style={{ width: `${Math.min(100, d.pct)}%`, backgroundColor: d.color }}
                                                    />
                                                </div>
                                            </div>
                                        ))
                                    )}
                                </div>
                            </div>
                        </div>
                    )}
                </div>
            )}

            {/* ═══════════════════════════════════════════════════════════════
               TAB 2: 📋 JOURNAL DES TRANSACTIONS & FILTRES
               ═══════════════════════════════════════════════════════════════ */}
            {activeTab === 'journal' && (
                <div className="space-y-4">
                    {/* Filter Bar */}
                    <div className="rounded-2xl border border-white/[0.08] bg-[#0b1120] p-4 flex flex-wrap items-center justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-2">
                            <input
                                type="search"
                                value={searchQuery}
                                onChange={e => setSearchQuery(e.target.value)}
                                placeholder="Rechercher OT, tâche, entreprise..."
                                className="w-64 bg-[#050914] border border-white/10 rounded-xl px-3.5 py-1.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-emerald-400"
                            />
                            <select
                                value={pillarFilter}
                                onChange={e => setPillarFilter(e.target.value as any)}
                                className="bg-[#050914] border border-white/10 rounded-xl px-3 py-1.5 text-xs text-slate-200"
                            >
                                <option value="ALL">Tous postes</option>
                                <option value="DATA">Exécution (DATA)</option>
                                <option value="PDR">PDR (Pièces)</option>
                                <option value="SCAFF">Échafaudage</option>
                                <option value="MANUT">Manutention</option>
                            </select>
                            <select
                                value={companyFilter}
                                onChange={e => setCompanyFilter(e.target.value)}
                                className="bg-[#050914] border border-white/10 rounded-xl px-3 py-1.5 text-xs text-slate-200"
                            >
                                <option value="ALL">Tous prestataires</option>
                                {consolidated.companies.map(c => (
                                    <option key={c} value={c}>
                                        {c}
                                    </option>
                                ))}
                            </select>
                            <select
                                value={disciplineFilter}
                                onChange={e => setDisciplineFilter(e.target.value)}
                                className="bg-[#050914] border border-white/10 rounded-xl px-3 py-1.5 text-xs text-slate-200"
                            >
                                <option value="ALL">Toutes disciplines</option>
                                {consolidated.disciplines.map(d => (
                                    <option key={d} value={d}>
                                        {d}
                                    </option>
                                ))}
                            </select>
                            <select
                                value={familyFilter}
                                onChange={e => setFamilyFilter(e.target.value)}
                                className="bg-[#050914] border border-white/10 rounded-xl px-3 py-1.5 text-xs text-slate-200"
                            >
                                <option value="ALL">Toutes familles</option>
                                {consolidated.families.map(f => (
                                    <option key={f} value={f}>
                                        {f}
                                    </option>
                                ))}
                            </select>
                        </div>

                        <div className="flex items-center gap-2">
                            <button
                                type="button"
                                onClick={() => setHideZeroRows(v => !v)}
                                className={`px-3 py-1.5 rounded-xl text-xs font-black border transition-all ${
                                    hideZeroRows
                                        ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200'
                                        : 'bg-white/[0.04] border-white/10 text-slate-300 hover:text-white'
                                }`}
                            >
                                {hideZeroRows ? '👁️ Lignes à 0 masquées' : '👁️ Masquer les 0'}
                            </button>
                            <select
                                value={sortBy}
                                onChange={e => setSortBy(e.target.value as any)}
                                className="bg-[#050914] border border-white/10 rounded-xl px-3 py-1.5 text-xs text-slate-200"
                            >
                                <option value="total">Tri : Coût ↓</option>
                                <option value="ot">Tri : OT</option>
                                <option value="company">Tri : Prestataire</option>
                            </select>
                        </div>
                    </div>

                    {/* Transactions Table */}
                    <div className="rounded-3xl border border-white/[0.08] bg-[#0b1120] overflow-hidden shadow-xl">
                        <div className="px-5 py-3.5 border-b border-white/[0.07] flex items-center justify-between">
                            <h3 className="text-xs font-black uppercase tracking-widest text-slate-200">
                                Journal des Transactions — {filteredJournal.length} ligne(s) affichée(s)
                            </h3>
                            <span className="text-xs font-mono font-black text-emerald-300">
                                Total affiché : {fmtMoney(journalTotals.total, currency)}
                            </span>
                        </div>
                        <div className="overflow-x-auto">
                            <table className="w-full text-xs text-left">
                                <thead className="bg-[#070d1c] text-[10px] font-black uppercase tracking-wider text-slate-400 border-b border-white/[0.06]">
                                    <tr>
                                        <th className="px-4 py-3">OT</th>
                                        <th className="px-4 py-3 min-w-[260px]">Intitulé de la Tâche</th>
                                        <th className="px-4 py-3">Prestataire</th>
                                        <th className="px-4 py-3">Discipline</th>
                                        <th className="px-4 py-3 text-right">DATA</th>
                                        <th className="px-4 py-3 text-right">PDR</th>
                                        <th className="px-4 py-3 text-right">Échaf.</th>
                                        <th className="px-4 py-3 text-right">Manut.</th>
                                        <th className="px-4 py-3 text-right">Total</th>
                                        <th className="px-4 py-3 text-right">Part %</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-white/[0.05]">
                                    {filteredJournal.map(r => (
                                        <tr
                                            key={r.id}
                                            className={`transition-colors ${
                                                r.total > 0 ? 'hover:bg-white/[0.04]' : 'opacity-55 hover:opacity-90 hover:bg-white/[0.02]'
                                            }`}
                                        >
                                            <td className="px-4 py-2.5 font-mono text-cyan-300 whitespace-nowrap">{r.ot}</td>
                                            <td className="px-4 py-2.5 font-bold text-white leading-snug">{r.title}</td>
                                            <td className="px-4 py-2.5 text-slate-300 whitespace-nowrap">{r.company}</td>
                                            <td className="px-4 py-2.5 text-slate-400 whitespace-nowrap">{r.discipline}</td>
                                            <td className="px-4 py-2.5 text-right font-mono text-blue-300 whitespace-nowrap">
                                                {r.dataCost > 0 ? fmtMoney(r.dataCost, currency) : '—'}
                                            </td>
                                            <td className="px-4 py-2.5 text-right font-mono text-amber-300 whitespace-nowrap">
                                                {r.pdrCost > 0 ? fmtMoney(r.pdrCost, currency) : '—'}
                                            </td>
                                            <td className="px-4 py-2.5 text-right font-mono text-violet-300 whitespace-nowrap">
                                                {r.scaffCost > 0 ? fmtMoney(r.scaffCost, currency) : '—'}
                                            </td>
                                            <td className="px-4 py-2.5 text-right font-mono text-cyan-300 whitespace-nowrap">
                                                {r.handCost > 0 ? fmtMoney(r.handCost, currency) : '—'}
                                            </td>
                                            <td className="px-4 py-2.5 text-right font-mono font-black text-white whitespace-nowrap">
                                                {r.total > 0 ? fmtMoney(r.total, currency) : <span className="text-slate-600">0</span>}
                                            </td>
                                            <td className="px-4 py-2.5 text-right font-mono text-emerald-300 whitespace-nowrap">
                                                {r.pct > 0 ? `${r.pct.toFixed(1)}%` : '—'}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                                <tfoot className="bg-[#070d1c] border-t border-white/15 font-mono font-black text-white">
                                    <tr>
                                        <td colSpan={4} className="px-4 py-3 uppercase text-[11px]">
                                            TOTAL CONSOLIDÉ ({filteredJournal.length} tâches)
                                        </td>
                                        <td className="px-4 py-3 text-right text-blue-300">{fmtMoney(journalTotals.data, currency)}</td>
                                        <td className="px-4 py-3 text-right text-amber-300">{fmtMoney(journalTotals.pdr, currency)}</td>
                                        <td className="px-4 py-3 text-right text-violet-300">{fmtMoney(journalTotals.scaff, currency)}</td>
                                        <td className="px-4 py-3 text-right text-cyan-300">{fmtMoney(journalTotals.hand, currency)}</td>
                                        <td className="px-4 py-3 text-right text-emerald-300">{fmtMoney(journalTotals.total, currency)}</td>
                                        <td className="px-4 py-3 text-right text-emerald-300">
                                            {consolidated.totalBudget > 0
                                                ? `${((journalTotals.total / consolidated.totalBudget) * 100).toFixed(1)}%`
                                                : '—'}
                                        </td>
                                    </tr>
                                </tfoot>
                            </table>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default CostControlPage;

