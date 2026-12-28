import React, { useMemo, useState, useEffect } from 'react';
import type { SchedulingTaskData, PDRItem } from '../types';
import {
    getUniquePermitNames,
    taskHasPermit,
    getTaskPermitReadiness,
    getPermitVisual,
    LEGACY_PERMITS,
    normalizePermitName,
} from '../services/permitUtils';
import {
    XAxis,
    YAxis,
    Tooltip as RechartsTooltip,
    ResponsiveContainer,
    ComposedChart,
    Line,
    Area,
    CartesianGrid,
} from 'recharts';
import { ReportExportMenu } from './ReportExportMenu';
import { exportReadinessReportPDF } from '../services/executivePdfReportService';
import { exportReadinessReportPPT } from '../services/executivePptReportService';

interface ReadinessDashboardProps {
    tasks: SchedulingTaskData[];
    pdrItems?: PDRItem[];
    onTaskUpdate?: (taskId: number, updates: Partial<SchedulingTaskData>) => void;
    projectName?: string;
    onExportGlobalPDF?: () => Promise<void>;
    onExportGlobalPPT?: () => Promise<void>;
}

interface KPIConfig {
    id: string;
    reqField?: string;
    readField?: string;
    permitName?: string;
    isPdr?: boolean;
    label: string;
    color: string;
    icon: string;
}

const DISC_PALETTE = [
    '#f59e0b',
    '#10b981',
    '#3b82f6',
    '#8b5cf6',
    '#ec4899',
    '#06b6d4',
    '#84cc16',
    '#f97316',
    '#14b8a6',
    '#6366f1',
];

const BASE_KPI_CONFIGS: KPIConfig[] = [
    {
        id: 'pdr',
        isPdr: true,
        label: 'Pièces de Rechange (PDR)',
        color: '#0ea5e9',
        icon: 'M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4',
    },
    {
        id: 'scaffolding',
        reqField: 'Scaffolding Required',
        readField: 'Scaffolding Readiness',
        label: 'Échafaudage',
        color: '#f59e0b',
        icon: 'M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10',
    },
    {
        id: 'handling',
        reqField: 'Handling required',
        readField: 'Handling Readiness',
        label: 'Manutention / Levage',
        color: '#10b981',
        icon: 'M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4',
    },
];

const PERMIT_ICON_PATH =
    'M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z';

const naturalCompare = (a: string, b: string) =>
    a.localeCompare(b, 'fr', { numeric: true, sensitivity: 'base' });

const isTaskRequiredForKPI = (t: SchedulingTaskData, cfg: KPIConfig): boolean => {
    if (cfg.isPdr) return false;
    if (cfg.permitName) return taskHasPermit(t, cfg.permitName);
    const reqVal = t[cfg.reqField as keyof SchedulingTaskData];
    return typeof reqVal === 'string'
        ? reqVal.trim() !== '' && reqVal.trim() !== '0' && reqVal.toLowerCase() !== 'non'
        : reqVal === 1 || reqVal === true;
};

const isTaskReadyForKPI = (t: SchedulingTaskData, cfg: KPIConfig): boolean => {
    if (cfg.isPdr) return false;
    if (cfg.permitName) return getTaskPermitReadiness(t, cfg.permitName) === 1;
    const readVal = t[cfg.readField as keyof SchedulingTaskData];
    return readVal === 1 || readVal === true || String(readVal).toLowerCase() === 'true' || String(readVal) === '1';
};

const fmtShortDT = (raw?: string | Date | null) => {
    if (!raw) return 'Non planifiée';
    const d = raw instanceof Date ? raw : new Date(raw);
    if (isNaN(d.getTime())) return 'Non planifiée';
    return d.toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
};

export const ReadinessDashboard: React.FC<ReadinessDashboardProps> = ({
    tasks,
    pdrItems = [],
    onTaskUpdate,
    projectName,
    onExportGlobalPDF,
    onExportGlobalPPT,
}) => {
    const [disciplineFilter, setDisciplineFilter] = useState<string>('ALL');
    const [showNotApplicable, setShowNotApplicable] = useState<boolean>(false);
    const [scurveResolution, setScurveResolution] = useState<number>(24); // 6, 12, 24, 168
    const [showModuleScurve, setShowModuleScurve] = useState<boolean>(false);
    const [actionFilter, setActionFilter] = useState<'ALL' | 'MISSING' | 'URGENT' | 'READY'>('MISSING');
    const [actionSearch, setActionSearch] = useState<string>('');
    const [briefCopied, setBriefCopied] = useState<boolean>(false);

    // Build dynamic KPI modules (PDR + Échafaudage + Manutention + Dynamic Permits)
    const kpiConfigs = useMemo<KPIConfig[]>(() => {
        const permitNames = getUniquePermitNames(tasks);
        const dynamicPermitKPIs: KPIConfig[] = permitNames.map((name, idx) => ({
            id: `permit_${idx}`,
            permitName: name,
            label: name,
            color: getPermitVisual(name, idx).hex,
            icon: PERMIT_ICON_PATH,
        }));
        return [...BASE_KPI_CONFIGS, ...dynamicPermitKPIs];
    }, [tasks]);

    // Earliest shutdown start timestamp (for T-Minus countdown & 48h Urgency Detection!)
    const shutdownAnchorMs = useMemo(() => {
        const starts = tasks
            .map(t => (t['START DATE'] ? new Date(t['START DATE']).getTime() : NaN))
            .filter(ms => !isNaN(ms));
        return starts.length > 0 ? Math.min(...starts) : null;
    }, [tasks]);

    const tMinusInfo = useMemo(() => {
        if (!shutdownAnchorMs) return null;
        const diffDays = Math.ceil((shutdownAnchorMs - Date.now()) / 86_400_000);
        const startLabel = new Date(shutdownAnchorMs).toLocaleDateString('fr-FR', {
            day: '2-digit',
            month: '2-digit',
            year: 'numeric',
        });
        return {
            startLabel,
            badge: diffDays > 0 ? `J-${diffDays}` : diffDays === 0 ? 'J0 · Aujourd’hui' : `J+${Math.abs(diffDays)}`,
        };
    }, [shutdownAnchorMs]);

    const isTaskUrgent48h = (t: SchedulingTaskData): boolean => {
        if (t.isCritical || t.isKeyEvent) return true;
        if (!shutdownAnchorMs || !t['START DATE']) return false;
        const ms = new Date(t['START DATE']).getTime();
        return !isNaN(ms) && ms <= shutdownAnchorMs + 48 * 3_600_000;
    };

    // Map OT -> Discipline so PDR items can also be filtered by discipline when linked!
    const otToDiscipline = useMemo(() => {
        const m = new Map<string, string>();
        tasks.forEach(t => {
            if (t.OT) m.set(String(t.OT).trim(), t.DISCIPLINE || 'Autre');
        });
        return m;
    }, [tasks]);

    // Per-discipline readiness summary for the "Qui doit agir ?" filter strip
    const disciplineSummaries = useMemo(() => {
        const discs = Array.from(new Set(tasks.map(t => t.DISCIPLINE || 'Autre'))).sort(naturalCompare);
        return discs.map((d, idx) => {
            let req = 0;
            let rdy = 0;
            const dTasks = tasks.filter(t => (t.DISCIPLINE || 'Autre') === d);
            dTasks.forEach(t => {
                kpiConfigs.forEach(cfg => {
                    if (cfg.isPdr) return;
                    if (isTaskRequiredForKPI(t, cfg)) {
                        req++;
                        if (isTaskReadyForKPI(t, cfg)) rdy++;
                    }
                });
            });
            pdrItems.forEach(p => {
                const pDisc = p.otRef ? otToDiscipline.get(String(p.otRef).trim()) : undefined;
                if (pDisc === d) {
                    req++;
                    if (p.readiness === 1) rdy++;
                }
            });
            return {
                name: d,
                color: DISC_PALETTE[idx % DISC_PALETTE.length],
                required: req,
                ready: rdy,
                missing: req - rdy,
                pct: req > 0 ? Math.round((rdy / req) * 100) : 100,
            };
        });
    }, [tasks, pdrItems, kpiConfigs, otToDiscipline]);

    // Filtered tasks & PDR items according to active Discipline filter
    const filteredTasks = useMemo(
        () => (disciplineFilter === 'ALL' ? tasks : tasks.filter(t => (t.DISCIPLINE || 'Autre') === disciplineFilter)),
        [tasks, disciplineFilter]
    );

    const filteredPdrItems = useMemo(() => {
        if (disciplineFilter === 'ALL') return pdrItems;
        return pdrItems.filter(p => {
            const d = p.otRef ? otToDiscipline.get(String(p.otRef).trim()) : undefined;
            return d === disciplineFilter;
        });
    }, [pdrItems, disciplineFilter, otToDiscipline]);

    // ── COMPUTE METRICS PER MODULE + GLOBAL GO/NO-GO ─────────────────────────
    const kpiStats = useMemo(() => {
        let globalRequired = 0;
        let globalReady = 0;
        let urgentBlockers = 0;

        const series = kpiConfigs.map(config => {
            if (config.isPdr) {
                const required = filteredPdrItems.length;
                const ready = filteredPdrItems.filter(p => p.readiness === 1).length;
                const missing = required - ready;
                globalRequired += required;
                globalReady += ready;
                return {
                    ...config,
                    required,
                    ready,
                    missing,
                    urgentMissing: 0,
                    percent: required > 0 ? Math.round((ready / required) * 100) : -1,
                    isApplicable: required > 0,
                };
            }

            let required = 0;
            let ready = 0;
            let urgentMissing = 0;

            filteredTasks.forEach(t => {
                if (isTaskRequiredForKPI(t, config)) {
                    required++;
                    globalRequired++;
                    const isReady = isTaskReadyForKPI(t, config);
                    if (isReady) {
                        ready++;
                        globalReady++;
                    } else if (isTaskUrgent48h(t)) {
                        urgentMissing++;
                        urgentBlockers++;
                    }
                }
            });

            return {
                ...config,
                required,
                ready,
                missing: required - ready,
                urgentMissing,
                percent: required > 0 ? Math.round((ready / required) * 100) : -1,
                isApplicable: required > 0,
            };
        });

        const globalPercent = globalRequired > 0 ? Math.round((globalReady / globalRequired) * 100) : 100;
        const globalMissing = Math.max(0, globalRequired - globalReady);
        const activeModulesCount = series.filter(s => s.isApplicable).length;

        return {
            globalRequired,
            globalReady,
            globalMissing,
            globalPercent,
            urgentBlockers,
            activeModulesCount,
            series,
        };
    }, [filteredTasks, filteredPdrItems, kpiConfigs, shutdownAnchorMs]);

    // Auto-select the MOST CRITICAL active module (highest missing count) — NEVER open an empty 0/0 module!
    const [selectedKPI, setSelectedKPI] = useState<string>('');
    useEffect(() => {
        const currentStat = kpiStats.series.find(s => s.id === selectedKPI);
        if (currentStat && currentStat.isApplicable) return;
        const activeSorted = [...kpiStats.series]
            .filter(s => s.isApplicable)
            .sort((a, b) => b.missing - a.missing || b.required - a.required);
        if (activeSorted.length > 0) {
            setSelectedKPI(activeSorted[0].id);
        } else if (kpiConfigs.length > 0) {
            setSelectedKPI(kpiConfigs[0].id);
        }
    }, [kpiStats.series, selectedKPI, kpiConfigs]);

    // GO / NO-GO Executive Decision Status
    const decisionStatus = useMemo(() => {
        if (kpiStats.globalRequired === 0) {
            return { label: 'AUCUN PRÉREQUIS', color: '#94a3b8', bg: 'bg-slate-500/15', border: 'border-slate-500/30', icon: '⚪' };
        }
        if (kpiStats.globalPercent >= 95 && kpiStats.urgentBlockers === 0) {
            return { label: 'GO ARRÊT', color: '#10b981', bg: 'bg-emerald-500/15', border: 'border-emerald-500/40', icon: '🟢' };
        }
        if (kpiStats.globalPercent >= 70) {
            return { label: 'VIGILANCE', color: '#f59e0b', bg: 'bg-amber-500/15', border: 'border-amber-500/40', icon: '🟡' };
        }
        return { label: 'NO-GO', color: '#ef4444', bg: 'bg-red-500/15', border: 'border-red-500/40', icon: '🔴' };
    }, [kpiStats.globalPercent, kpiStats.urgentBlockers, kpiStats.globalRequired]);

    // ── S-CURVE ENGINE ───────────────────────────────────────────────────────
    const globalScurve = useMemo(() => {
        const datePoints: number[] = [];
        filteredTasks.forEach(t => {
            if (t['START DATE']) {
                const ms = new Date(t['START DATE']).getTime();
                if (!isNaN(ms)) datePoints.push(ms);
            }
        });
        if (datePoints.length === 0) return [];

        const minDate = Math.min(...datePoints);
        const maxDate = Math.max(...datePoints);
        const resMs = scurveResolution * 3_600_000;
        const timeline: number[] = [];
        for (let ts = minDate; ts <= maxDate + resMs; ts += resMs) timeline.push(ts);

        return timeline.map(ts => {
            const point: Record<string, any> = {
                timestamp: ts,
                dateLabel:
                    new Date(ts).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' }) +
                    (scurveResolution < 24
                        ? ' ' + new Date(ts).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
                        : ''),
                planned: 0,
                ready: 0,
            };
            kpiConfigs.forEach(cfg => {
                point[`${cfg.id}_planned`] = 0;
                point[`${cfg.id}_ready`] = 0;
            });

            filteredTasks.forEach(t => {
                if (!t['START DATE']) return;
                const stMs = new Date(t['START DATE']).getTime();
                if (isNaN(stMs) || stMs > ts) return;
                kpiConfigs.forEach(cfg => {
                    if (cfg.isPdr) return;
                    if (isTaskRequiredForKPI(t, cfg)) {
                        point[`${cfg.id}_planned`]++;
                        point.planned++;
                        if (isTaskReadyForKPI(t, cfg)) {
                            point[`${cfg.id}_ready`]++;
                            point.ready++;
                        }
                    }
                });
            });

            filteredPdrItems.forEach(p => {
                point['pdr_planned']++;
                point.planned++;
                if (p.readiness === 1) {
                    point['pdr_ready']++;
                    point.ready++;
                }
            });

            point.gap = Math.max(0, point.planned - point.ready);
            point.readinessPct = point.planned > 0 ? Math.round((point.ready / point.planned) * 100) : 0;
            return point;
        });
    }, [filteredTasks, filteredPdrItems, kpiConfigs, scurveResolution]);

    // Active Module Tasks (sorted by Urgency: Missing first, then earliest START DATE!)
    const activeConfig = kpiConfigs.find(c => c.id === selectedKPI) || kpiConfigs[0];
    const activeStat = kpiStats.series.find(s => s.id === selectedKPI);

    const activeModuleTasks = useMemo(() => {
        if (!activeConfig || activeConfig.isPdr) return [];
        const q = actionSearch.trim().toLowerCase();
        return filteredTasks
            .filter(t => isTaskRequiredForKPI(t, activeConfig))
            .map(t => {
                const isReady = isTaskReadyForKPI(t, activeConfig);
                const urgent = isTaskUrgent48h(t);
                const startMs = t['START DATE'] ? new Date(t['START DATE']).getTime() : Number.MAX_SAFE_INTEGER;
                return { ...t, isReady, urgent, startMs };
            })
            .filter(t => {
                if (actionFilter === 'MISSING' && t.isReady) return false;
                if (actionFilter === 'READY' && !t.isReady) return false;
                if (actionFilter === 'URGENT' && (!t.urgent || t.isReady)) return false;
                if (
                    q &&
                    !(t['GLOBAL TASKS'] || '').toLowerCase().includes(q) &&
                    !(t.FAMILLE || '').toLowerCase().includes(q) &&
                    !(t.DISCIPLINE || '').toLowerCase().includes(q) &&
                    !String(t.OT || '').toLowerCase().includes(q)
                ) {
                    return false;
                }
                return true;
            })
            .sort((a, b) => {
                if (a.isReady !== b.isReady) return a.isReady ? 1 : -1; // Missing FIRST
                if (a.urgent !== b.urgent) return a.urgent ? -1 : 1; // Urgent 48h FIRST
                return a.startMs - b.startMs; // Earliest start date FIRST
            });
    }, [filteredTasks, activeConfig, actionFilter, actionSearch, shutdownAnchorMs]);

    const activeModulePdrItems = useMemo(() => {
        if (!activeConfig?.isPdr) return [];
        const q = actionSearch.trim().toLowerCase();
        return filteredPdrItems
            .filter(p => {
                const isReady = p.readiness === 1;
                if (actionFilter === 'MISSING' && isReady) return false;
                if (actionFilter === 'READY' && !isReady) return false;
                if (
                    q &&
                    !String(p.sparePart || '').toLowerCase().includes(q) &&
                    !String(p.OT || p.otRef || '').toLowerCase().includes(q)
                ) {
                    return false;
                }
                return true;
            })
            .sort((a, b) => (a.readiness === 1 ? 1 : 0) - (b.readiness === 1 ? 1 : 0));
    }, [filteredPdrItems, activeConfig, actionFilter, actionSearch]);

    // 1-Click Readiness Toggle (Single Task)
    const toggleTaskReadiness = (taskId: number, forceValue?: 0 | 1) => {
        if (!activeConfig || activeConfig.isPdr || !onTaskUpdate) return;
        const task = tasks.find(t => t.id === taskId);
        if (!task) return;

        const currentIsReady = isTaskReadyForKPI(task, activeConfig);
        const nextVal: 0 | 1 = forceValue !== undefined ? forceValue : currentIsReady ? 0 : 1;

        if (activeConfig.permitName) {
            const targetLow = normalizePermitName(activeConfig.permitName).toLowerCase();
            const existing = Array.isArray(task.permitRecords) ? [...task.permitRecords] : [];
            const idx = existing.findIndex(pr => normalizePermitName(pr.permitName).toLowerCase() === targetLow);
            if (idx >= 0) {
                existing[idx] = { ...existing[idx], readiness: nextVal };
            } else {
                existing.push({ OT: String(task.OT || '').trim(), permitName: activeConfig.permitName, readiness: nextVal });
            }
            const updates: Partial<SchedulingTaskData> = { permitRecords: existing };
            const lp = LEGACY_PERMITS.find(l => l.match(targetLow));
            if (lp) (updates as any)[lp.readField] = nextVal;
            onTaskUpdate(taskId, updates);
            return;
        }

        if (activeConfig.readField) {
            onTaskUpdate(taskId, { [activeConfig.readField]: nextVal });
        }
    };

    // Batch Validate All Missing Tasks in Active Module
    const handleValidateAllMissing = () => {
        if (!activeConfig || activeConfig.isPdr || !onTaskUpdate) return;
        activeModuleTasks.forEach(t => {
            if (!t.isReady) toggleTaskReadiness(t.id, 1);
        });
    };

    // Copy Executive WhatsApp / Email Brief in 1 Click
    const handleCopyBrief = async () => {
        const lines: string[] = [
            `${decisionStatus.icon} BRIEF READINESS ARRÊT${projectName ? ` — ${projectName}` : ''}`,
            `Statut : ${decisionStatus.label} (${kpiStats.globalPercent}% prêt · ${kpiStats.globalReady}/${kpiStats.globalRequired})`,
            tMinusInfo ? `Démarrage : ${tMinusInfo.startLabel} (${tMinusInfo.badge})` : '',
            kpiStats.urgentBlockers > 0 ? `🔥 Urgences démarrage (48h / Critiques) : ${kpiStats.urgentBlockers} bloquant(s)` : '',
            '',
            '📌 Détail des manquants par module :',
            ...kpiStats.series
                .filter(s => s.isApplicable && s.missing > 0)
                .sort((a, b) => b.missing - a.missing)
                .map(s => `• ${s.label} : ${s.missing} manquant(s) (${s.ready}/${s.required} · ${s.percent}%)`),
        ].filter(Boolean);
        try {
            await navigator.clipboard.writeText(lines.join('\n'));
            setBriefCopied(true);
            setTimeout(() => setBriefCopied(false), 2500);
        } catch {
            // Fallback silent
        }
    };

    const visibleModules = useMemo(() => {
        const list = kpiStats.series.filter(s => showNotApplicable || s.isApplicable);
        return list.sort((a, b) => {
            if (a.isApplicable !== b.isApplicable) return a.isApplicable ? -1 : 1;
            return b.missing - a.missing || b.required - a.required;
        });
    }, [kpiStats.series, showNotApplicable]);

    const hiddenNaCount = kpiStats.series.filter(s => !s.isApplicable).length;

    // Family breakdown for active module
    const familyBreakdown = useMemo(() => {
        if (!activeConfig || activeConfig.isPdr) return [];
        const map: Record<string, { family: string; required: number; ready: number; missing: number }> = {};
        filteredTasks.forEach(t => {
            if (!isTaskRequiredForKPI(t, activeConfig)) return;
            const fam = t.FAMILLE || 'Non classé';
            if (!map[fam]) map[fam] = { family: fam, required: 0, ready: 0, missing: 0 };
            map[fam].required++;
            if (isTaskReadyForKPI(t, activeConfig)) map[fam].ready++;
            else map[fam].missing++;
        });
        return Object.values(map).sort((a, b) => b.missing - a.missing || b.required - a.required);
    }, [filteredTasks, activeConfig]);

    return (
        <div className="p-5 sm:p-7 flex flex-col gap-6 w-full min-h-screen bg-[#060911] text-slate-200">
            {/* ── EXECUTIVE HEADER + GO/NO-GO CARD ───────────────────────────── */}
            <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-5 pb-5 border-b border-white/[0.07]">
                <div className="flex items-start gap-4">
                    <div
                        className="w-1.5 h-14 rounded-full shrink-0 mt-0.5"
                        style={{
                            backgroundColor: decisionStatus.color,
                            boxShadow: `0 0 18px ${decisionStatus.color}80`,
                        }}
                    />
                    <div>
                        <div className="flex flex-wrap items-center gap-2.5">
                            <span className="text-[10px] font-black uppercase tracking-[0.28em] text-emerald-400">
                                PlanneX · Préparation Avant-Arrêt
                            </span>
                            {tMinusInfo && (
                                <span className="text-[10px] font-mono font-black px-2 py-0.5 rounded-md bg-white/[0.06] border border-white/10 text-cyan-300">
                                    📅 {tMinusInfo.startLabel} ({tMinusInfo.badge})
                                </span>
                            )}
                        </div>
                        <h1 className="text-2xl sm:text-3xl font-black text-white tracking-tight uppercase mt-0.5">
                            Centre de Préparation{' '}
                            <span className="text-transparent bg-clip-text bg-gradient-to-r from-emerald-400 to-cyan-400">
                                (Readiness)
                            </span>
                        </h1>
                        <p className="text-xs text-slate-400 mt-1">
                            Pilotage en temps réel des permis, pièces de rechange (PDR) et prérequis de démarrage.
                        </p>
                    </div>
                </div>

                {/* Right: Copy Brief + Export + GO/NO-GO Decision Card */}
                <div className="flex flex-wrap items-center gap-3">
                    <button
                        type="button"
                        onClick={handleCopyBrief}
                        className="px-3.5 py-2.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.11] border border-white/15 text-xs font-black text-slate-100 transition-all flex items-center gap-2"
                        title="Copier un résumé prêt à envoyer par Email ou WhatsApp"
                    >
                        <span>{briefCopied ? '✅ Brief copié !' : '📋 Copier Brief'}</span>
                    </button>

                    <ReportExportMenu
                        accent="emerald"
                        onExportPDF={() => exportReadinessReportPDF(tasks, pdrItems, { projectName })}
                        onExportPPT={() => exportReadinessReportPPT(tasks, pdrItems, { projectName })}
                        onExportGlobalPDF={onExportGlobalPDF}
                        onExportGlobalPPT={onExportGlobalPPT}
                    />

                    {/* GO / NO-GO Decision Badge Card */}
                    <div
                        className={`flex items-center gap-4 px-5 py-3 rounded-2xl border ${decisionStatus.border} bg-[#0b1120] shadow-xl`}
                    >
                        <div className="relative w-14 h-14 shrink-0">
                            <svg viewBox="0 0 36 36" className="w-14 h-14 -rotate-90" fill="none">
                                <circle cx="18" cy="18" r="15" stroke="rgba(255,255,255,0.08)" strokeWidth="3.5" />
                                <circle
                                    cx="18"
                                    cy="18"
                                    r="15"
                                    stroke={decisionStatus.color}
                                    strokeWidth="3.5"
                                    strokeLinecap="round"
                                    strokeDasharray={`${(kpiStats.globalPercent / 100) * 94.2} 94.2`}
                                    style={{ transition: 'stroke-dasharray 0.8s ease' }}
                                />
                            </svg>
                            <div className="absolute inset-0 flex items-center justify-center">
                                <span className="text-xs font-black text-white font-mono">{kpiStats.globalPercent}%</span>
                            </div>
                        </div>
                        <div>
                            <div className="flex items-center gap-1.5">
                                <span className="text-xs">{decisionStatus.icon}</span>
                                <span
                                    className="text-lg font-black tracking-tight leading-none"
                                    style={{ color: decisionStatus.color }}
                                >
                                    {decisionStatus.label}
                                </span>
                            </div>
                            <p className="text-[11px] text-slate-300 font-bold mt-1">
                                {kpiStats.globalReady} / {kpiStats.globalRequired} prêts ·{' '}
                                <span className="text-red-300">{kpiStats.globalMissing} manquant(s)</span>
                            </p>
                            {kpiStats.urgentBlockers > 0 && (
                                <p className="text-[10px] font-black text-amber-300 mt-0.5">
                                    🔥 {kpiStats.urgentBlockers} bloquant(s) démarrage 48h
                                </p>
                            )}
                        </div>
                    </div>
                </div>
            </div>

            {/* ── DISCIPLINE FILTER & SCORE BAR ("QUI DOIT AGIR ?") ──────────── */}
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[10px] font-black uppercase tracking-widest text-slate-400 mr-1">
                        👥 Filtrer par discipline :
                    </span>
                    <button
                        type="button"
                        onClick={() => setDisciplineFilter('ALL')}
                        className={`px-3 py-1.5 rounded-xl text-xs font-black border transition-all ${
                            disciplineFilter === 'ALL'
                                ? 'bg-white text-slate-950 border-white'
                                : 'bg-white/[0.04] text-slate-300 border-white/10 hover:text-white'
                        }`}
                    >
                        Toutes ({kpiStats.globalPercent}%)
                    </button>
                    {disciplineSummaries.map(d => (
                        <button
                            key={d.name}
                            type="button"
                            onClick={() => setDisciplineFilter(d.name)}
                            className={`px-3 py-1.5 rounded-xl text-xs font-black border transition-all flex items-center gap-2 ${
                                disciplineFilter === d.name
                                    ? 'bg-white/15 text-white border-white/40'
                                    : 'bg-white/[0.03] text-slate-300 border-white/10 hover:text-white'
                            }`}
                        >
                            <span className="w-2 h-2 rounded-full" style={{ backgroundColor: d.color }} />
                            <span>{d.name}</span>
                            <span
                                className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${
                                    d.missing === 0
                                        ? 'bg-emerald-500/20 text-emerald-300'
                                        : 'bg-red-500/20 text-red-300'
                                }`}
                            >
                                {d.required > 0 ? `${d.pct}%` : '—'}
                            </span>
                        </button>
                    ))}
                </div>

                {hiddenNaCount > 0 && (
                    <button
                        type="button"
                        onClick={() => setShowNotApplicable(v => !v)}
                        className="px-3 py-1.5 rounded-xl bg-white/[0.04] hover:bg-white/[0.09] border border-white/10 text-[11px] font-bold text-slate-300"
                    >
                        {showNotApplicable
                            ? '🙈 Masquer les modules N/A'
                            : `👁️ Afficher ${hiddenNaCount} module(s) non requis (N/A)`}
                    </button>
                )}
            </div>

            {/* ── GLOBAL S-CURVE (COMPACT, FRENCH, REAL PARAMETER COUNT) ─────── */}
            <div className="rounded-3xl border border-white/[0.08] bg-[#0b1120] p-5 sm:p-6 shadow-xl">
                <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                    <div>
                        <h3 className="text-xs font-black uppercase tracking-widest text-slate-200 flex items-center gap-2">
                            <span className="w-2 h-2 rounded-full bg-emerald-400" />
                            Courbe S Globale de Préparation
                        </h3>
                        <p className="text-[11px] text-slate-400 mt-0.5">
                            {kpiStats.activeModulesCount} module(s) actif(s) · Cumul Planifié vs Prêt
                            {disciplineFilter !== 'ALL' ? ` — Filtre : ${disciplineFilter}` : ''}
                        </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-4">
                        <div className="flex items-center gap-4 text-[11px] font-bold text-slate-300">
                            <span className="flex items-center gap-1.5">
                                <span className="w-5 border-t-2 border-dashed border-red-400 inline-block" /> Planifié
                            </span>
                            <span className="flex items-center gap-1.5">
                                <span className="w-5 border-t-2 border-emerald-400 inline-block" /> Prêt
                            </span>
                            <span className="flex items-center gap-1.5">
                                <span className="w-3 h-3 rounded bg-red-500/25 border border-red-400/40 inline-block" /> Écart
                            </span>
                        </div>
                        <div className="flex items-center gap-1 bg-black/40 border border-white/10 rounded-xl p-0.5">
                            {[
                                { label: '6H', val: 6 },
                                { label: '12H', val: 12 },
                                { label: '1J', val: 24 },
                                { label: '1S', val: 168 },
                            ].map(r => (
                                <button
                                    key={r.val}
                                    type="button"
                                    onClick={() => setScurveResolution(r.val)}
                                    className={`px-2.5 py-1 rounded-lg text-[10px] font-black transition-all ${
                                        scurveResolution === r.val
                                            ? 'bg-emerald-500 text-slate-950'
                                            : 'text-slate-400 hover:text-white'
                                    }`}
                                >
                                    {r.label}
                                </button>
                            ))}
                        </div>
                    </div>
                </div>

                <div className="h-[240px] w-full">
                    <ResponsiveContainer width="100%" height="100%">
                        <ComposedChart data={globalScurve} margin={{ top: 8, right: 16, bottom: 4, left: -12 }}>
                            <defs>
                                <linearGradient id="readinessGapGrad" x1="0" y1="0" x2="0" y2="1">
                                    <stop offset="0%" stopColor="#ef4444" stopOpacity={0.22} />
                                    <stop offset="100%" stopColor="#ef4444" stopOpacity={0.02} />
                                </linearGradient>
                                <linearGradient id="readinessOkGrad" x1="0" y1="0" x2="0" y2="1">
                                    <stop offset="0%" stopColor="#10b981" stopOpacity={0.18} />
                                    <stop offset="100%" stopColor="#10b981" stopOpacity={0.02} />
                                </linearGradient>
                            </defs>
                            <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.10)" vertical={false} />
                            <XAxis
                                dataKey="dateLabel"
                                axisLine={false}
                                tickLine={false}
                                tick={{ fill: '#94a3b8', fontSize: 10, fontWeight: 700 }}
                                interval={Math.max(0, Math.floor(globalScurve.length / 10) - 1)}
                            />
                            <YAxis axisLine={false} tickLine={false} tick={{ fill: '#94a3b8', fontSize: 10 }} allowDecimals={false} />
                            <RechartsTooltip
                                content={({ active, payload, label }) => {
                                    if (!active || !payload?.length) return null;
                                    const d = payload[0].payload;
                                    return (
                                        <div className="bg-[#081022]/95 border border-white/15 rounded-xl p-3.5 shadow-2xl text-xs min-w-[210px]">
                                            <p className="font-black text-white mb-2">{label}</p>
                                            <div className="space-y-1 font-mono">
                                                <div className="flex justify-between">
                                                    <span className="text-red-300">Planifié :</span>
                                                    <span className="font-black text-white">{d.planned}</span>
                                                </div>
                                                <div className="flex justify-between">
                                                    <span className="text-emerald-300">Prêt :</span>
                                                    <span className="font-black text-emerald-300">{d.ready}</span>
                                                </div>
                                                <div className="flex justify-between border-t border-white/10 pt-1">
                                                    <span className="text-amber-300">Écart :</span>
                                                    <span className="font-black text-amber-300">
                                                        {d.gap} ({d.readinessPct}%)
                                                    </span>
                                                </div>
                                            </div>
                                        </div>
                                    );
                                }}
                            />
                            <Area type="monotone" dataKey="gap" name="Écart" fill="url(#readinessGapGrad)" stroke="none" />
                            <Area type="monotone" dataKey="ready" name="Prêt" fill="url(#readinessOkGrad)" stroke="none" />
                            <Line
                                type="monotone"
                                dataKey="planned"
                                name="Planifié"
                                stroke="#ef4444"
                                strokeWidth={2.5}
                                strokeDasharray="6 4"
                                dot={false}
                            />
                            <Line type="monotone" dataKey="ready" name="Prêt" stroke="#10b981" strokeWidth={3.5} dot={false} />
                        </ComposedChart>
                    </ResponsiveContainer>
                </div>
            </div>

            {/* ── UNIFIED INTERACTIVE MODULE GRID (INCLUDES PDR, NO DUPLICATES!) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3.5">
                {visibleModules.map(kpi => {
                    const isActive = selectedKPI === kpi.id;
                    const statusColor =
                        kpi.percent === -1
                            ? '#475569'
                            : kpi.percent === 100
                              ? '#10b981'
                              : kpi.percent >= 70
                                ? '#3b82f6'
                                : kpi.percent >= 35
                                  ? '#f59e0b'
                                  : '#ef4444';
                    return (
                        <button
                            key={kpi.id}
                            type="button"
                            onClick={() => setSelectedKPI(kpi.id)}
                            style={{
                                borderColor: isActive ? kpi.color : 'rgba(255,255,255,0.08)',
                                boxShadow: isActive ? `0 0 28px ${kpi.color}30` : undefined,
                            }}
                            className={`text-left rounded-2xl border p-4 transition-all flex flex-col justify-between gap-3 ${
                                isActive
                                    ? 'bg-[#10192f] -translate-y-0.5'
                                    : 'bg-[#0b1120] hover:bg-[#0e1629] hover:border-white/20'
                            } ${!kpi.isApplicable ? 'opacity-50' : ''}`}
                        >
                            <div className="flex items-start justify-between gap-2">
                                <div className="flex items-center gap-2 min-w-0">
                                    <div
                                        className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0 border"
                                        style={{
                                            backgroundColor: `${kpi.color}18`,
                                            borderColor: `${kpi.color}40`,
                                        }}
                                    >
                                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke={kpi.color} strokeWidth="2.4">
                                            <path strokeLinecap="round" strokeLinejoin="round" d={kpi.icon} />
                                        </svg>
                                    </div>
                                    <span className="text-xs font-black text-white leading-tight line-clamp-2">
                                        {kpi.label}
                                    </span>
                                </div>
                                {kpi.missing > 0 && (
                                    <span className="text-[10px] font-mono font-black px-1.5 py-0.5 rounded bg-red-500/20 text-red-300 border border-red-500/30 shrink-0">
                                        -{kpi.missing}
                                    </span>
                                )}
                                {kpi.isApplicable && kpi.missing === 0 && (
                                    <span className="text-[10px] font-black px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 shrink-0">
                                        ✓
                                    </span>
                                )}
                            </div>

                            <div className="flex items-baseline justify-between">
                                <span className="text-3xl font-black font-mono leading-none" style={{ color: statusColor }}>
                                    {kpi.percent === -1 ? 'N/A' : `${kpi.percent}%`}
                                </span>
                                <span className="text-[11px] font-mono text-slate-400">
                                    {kpi.ready} / {kpi.required} prêts
                                </span>
                            </div>

                            <div className="space-y-1.5">
                                <div className="h-1.5 w-full bg-slate-800 rounded-full overflow-hidden">
                                    <div
                                        className="h-full rounded-full transition-all duration-700"
                                        style={{
                                            width: `${kpi.percent === -1 ? 0 : kpi.percent}%`,
                                            backgroundColor: statusColor,
                                        }}
                                    />
                                </div>
                                {kpi.urgentMissing > 0 && (
                                    <p className="text-[10px] font-bold text-amber-300">
                                        🔥 {kpi.urgentMissing} urgence(s) 48h
                                    </p>
                                )}
                            </div>
                        </button>
                    );
                })}
            </div>

            {/* ── ACTION PANEL FOR SELECTED MODULE (ALWAYS USEFUL, NEVER 0/0!) ── */}
            {activeConfig && activeStat && (
                <div
                    className="rounded-3xl border bg-[#0b1120] overflow-hidden shadow-2xl"
                    style={{ borderColor: `${activeConfig.color}40` }}
                >
                    {/* Panel Header */}
                    <div
                        className="px-6 py-4 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-4"
                        style={{ background: `linear-gradient(90deg, ${activeConfig.color}18, transparent)` }}
                    >
                        <div className="flex items-center gap-3.5">
                            <div
                                className="w-10 h-10 rounded-xl flex items-center justify-center border"
                                style={{
                                    backgroundColor: `${activeConfig.color}20`,
                                    borderColor: `${activeConfig.color}50`,
                                }}
                            >
                                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke={activeConfig.color} strokeWidth="2.4">
                                    <path strokeLinecap="round" strokeLinejoin="round" d={activeConfig.icon} />
                                </svg>
                            </div>
                            <div>
                                <p className="text-[10px] font-black uppercase tracking-widest" style={{ color: activeConfig.color }}>
                                    Plan d&apos;Action du Module
                                </p>
                                <h3 className="text-lg font-black text-white">{activeConfig.label}</h3>
                            </div>
                            <div className="flex items-center gap-4 ml-2 pl-4 border-l border-white/10 text-xs font-mono">
                                <div>
                                    <span className="text-slate-400">Requis : </span>
                                    <strong className="text-white">{activeStat.required}</strong>
                                </div>
                                <div>
                                    <span className="text-slate-400">Prêts : </span>
                                    <strong className="text-emerald-300">{activeStat.ready}</strong>
                                </div>
                                <div>
                                    <span className="text-slate-400">Manquants : </span>
                                    <strong className="text-red-300">{activeStat.missing}</strong>
                                </div>
                            </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                            <button
                                type="button"
                                onClick={() => setShowModuleScurve(v => !v)}
                                className={`px-3 py-1.5 rounded-xl text-xs font-black border transition-all ${
                                    showModuleScurve
                                        ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-200'
                                        : 'bg-white/[0.05] border-white/10 text-slate-300 hover:text-white'
                                }`}
                            >
                                📈 {showModuleScurve ? 'Masquer Courbe S' : 'Voir Courbe S'}
                            </button>

                            {!activeConfig.isPdr && onTaskUpdate && activeStat.missing > 0 && (
                                <button
                                    type="button"
                                    onClick={handleValidateAllMissing}
                                    className="px-3.5 py-1.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/35 border border-emerald-400/50 text-emerald-200 hover:text-white text-xs font-black transition-all"
                                >
                                    ✅ Tout valider ({activeStat.missing})
                                </button>
                            )}
                        </div>
                    </div>

                    {/* Optional Compact Module S-Curve (Collapsed by default so actions are immediately visible!) */}
                    {showModuleScurve && (
                        <div className="px-6 pt-5 pb-2 border-b border-white/[0.06] bg-black/20">
                            <div className="h-[190px] w-full">
                                <ResponsiveContainer width="100%" height="100%">
                                    <ComposedChart
                                        data={globalScurve.map(pt => ({
                                            ...pt,
                                            mod_planned: pt[`${activeConfig.id}_planned`] ?? 0,
                                            mod_ready: pt[`${activeConfig.id}_ready`] ?? 0,
                                        }))}
                                        margin={{ top: 6, right: 12, left: -14, bottom: 0 }}
                                    >
                                        <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.10)" vertical={false} />
                                        <XAxis dataKey="dateLabel" axisLine={false} tickLine={false} tick={{ fill: '#94a3b8', fontSize: 10 }} />
                                        <YAxis axisLine={false} tickLine={false} tick={{ fill: '#94a3b8', fontSize: 10 }} allowDecimals={false} />
                                        <RechartsTooltip />
                                        <Line type="monotone" dataKey="mod_planned" name="Planifié" stroke="#ef4444" strokeWidth={2} strokeDasharray="5 3" dot={false} />
                                        <Line type="monotone" dataKey="mod_ready" name="Prêt" stroke={activeConfig.color} strokeWidth={3} dot={false} />
                                    </ComposedChart>
                                </ResponsiveContainer>
                            </div>
                        </div>
                    )}

                    {/* Filter Toolbar */}
                    <div className="px-6 py-3.5 border-b border-white/[0.06] flex flex-wrap items-center justify-between gap-3 bg-[#080e1d]">
                        <div className="flex flex-wrap items-center gap-1.5">
                            {[
                                { id: 'MISSING' as const, label: `🔴 Manquants (${activeStat.missing})` },
                                ...(!activeConfig.isPdr
                                    ? [{ id: 'URGENT' as const, label: `🔥 Urgences 48h (${activeStat.urgentMissing})` }]
                                    : []),
                                { id: 'READY' as const, label: `✅ Prêts (${activeStat.ready})` },
                                { id: 'ALL' as const, label: `Tous (${activeStat.required})` },
                            ].map(f => (
                                <button
                                    key={f.id}
                                    type="button"
                                    onClick={() => setActionFilter(f.id)}
                                    className={`px-3 py-1.5 rounded-xl text-[11px] font-black transition-all ${
                                        actionFilter === f.id
                                            ? 'bg-cyan-500 text-slate-950'
                                            : 'bg-white/[0.04] text-slate-300 hover:text-white'
                                    }`}
                                >
                                    {f.label}
                                </button>
                            ))}
                        </div>
                        <input
                            type="search"
                            value={actionSearch}
                            onChange={e => setActionSearch(e.target.value)}
                            placeholder={
                                activeConfig.isPdr
                                    ? 'Rechercher une pièce ou un OT...'
                                    : 'Rechercher une tâche, OT, discipline ou famille...'
                            }
                            className="w-full sm:w-72 bg-[#050914] border border-white/10 rounded-xl px-3.5 py-1.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400"
                        />
                    </div>

                    {/* Body: Action List + Optional Family Summary */}
                    <div className={`p-5 grid grid-cols-1 ${familyBreakdown.length > 0 ? 'xl:grid-cols-12' : ''} gap-5`}>
                        {/* Main Actionable List */}
                        <div className={`${familyBreakdown.length > 0 ? 'xl:col-span-8' : ''} space-y-2 max-h-[420px] overflow-y-auto custom-scrollbar pr-1`}>
                            {activeConfig.isPdr ? (
                                activeModulePdrItems.length === 0 ? (
                                    <div className="py-10 text-center text-xs text-slate-400">
                                        Aucune pièce de rechange dans ce filtre.
                                    </div>
                                ) : (
                                    activeModulePdrItems.map((p, idx) => {
                                        const isReady = p.readiness === 1;
                                        return (
                                            <div
                                                key={`${p.id ?? idx}`}
                                                className="flex items-center justify-between gap-3 px-4 py-3 rounded-2xl bg-white/[0.025] border border-white/[0.06]"
                                            >
                                                <div className="min-w-0">
                                                    <p className="text-xs font-black text-white truncate">{p.sparePart || 'Pièce sans nom'}</p>
                                                    <p className="text-[11px] text-slate-400 font-mono mt-0.5">
                                                        OT : {p.otRef || '—'} · Qté : {p.qty || '—'} {p.unite || ''}
                                                    </p>
                                                </div>
                                                <span
                                                    className={`px-2.5 py-1 rounded-lg text-[10px] font-black shrink-0 ${
                                                        isReady
                                                            ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                                                            : 'bg-red-500/20 text-red-300 border border-red-500/30'
                                                    }`}
                                                >
                                                    {isReady ? '✓ Disponible' : '✗ Manquante'}
                                                </span>
                                            </div>
                                        );
                                    })
                                )
                            ) : activeModuleTasks.length === 0 ? (
                                <div className="py-10 text-center text-xs text-slate-400">
                                    {actionFilter === 'MISSING'
                                        ? '✅ Tous les éléments de ce module sont validés !'
                                        : 'Aucune tâche correspondante dans ce filtre.'}
                                </div>
                            ) : (
                                activeModuleTasks.map(t => (
                                    <div
                                        key={t.id}
                                        className={`flex items-center justify-between gap-3 px-4 py-3 rounded-2xl border transition-all ${
                                            t.isReady
                                                ? 'bg-emerald-500/[0.04] border-emerald-500/20'
                                                : t.urgent
                                                  ? 'bg-amber-500/[0.06] border-amber-500/30'
                                                  : 'bg-white/[0.025] border-white/[0.07]'
                                        }`}
                                    >
                                        <div className="flex items-start gap-3 min-w-0">
                                            <span
                                                className={`w-2.5 h-2.5 rounded-full mt-1.5 shrink-0 ${
                                                    t.isReady ? 'bg-emerald-400' : 'bg-red-500 animate-pulse'
                                                }`}
                                            />
                                            <div className="min-w-0">
                                                <div className="flex items-center gap-2 flex-wrap">
                                                    <p className="text-xs font-black text-white leading-snug">
                                                        {t['GLOBAL TASKS'] || `Tâche #${t.id}`}
                                                    </p>
                                                    {!t.isReady && t.urgent && (
                                                        <span className="text-[9px] font-black px-1.5 py-0.5 rounded bg-amber-500/25 text-amber-200 border border-amber-400/40">
                                                            🔥 Urgence 48h
                                                        </span>
                                                    )}
                                                </div>
                                                <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400 mt-1 font-mono">
                                                    <span className="text-cyan-300 font-sans font-bold">{t.DISCIPLINE}</span>
                                                    <span>·</span>
                                                    <span>📅 {fmtShortDT(t['START DATE'])}</span>
                                                    {t.FAMILLE && (
                                                        <>
                                                            <span>·</span>
                                                            <span className="font-sans text-slate-300">{t.FAMILLE}</span>
                                                        </>
                                                    )}
                                                    {t.OT && (
                                                        <>
                                                            <span>·</span>
                                                            <span>OT {t.OT}</span>
                                                        </>
                                                    )}
                                                </div>
                                            </div>
                                        </div>

                                        {onTaskUpdate && (
                                            <button
                                                type="button"
                                                onClick={() => toggleTaskReadiness(t.id)}
                                                className={`px-3.5 py-1.5 rounded-xl text-[11px] font-black border shrink-0 transition-all ${
                                                    t.isReady
                                                        ? 'bg-white/[0.06] hover:bg-red-500/20 border-white/15 hover:border-red-400/40 text-slate-200 hover:text-red-200'
                                                        : 'bg-emerald-500/20 hover:bg-emerald-500 text-emerald-200 hover:text-slate-950 border-emerald-400/50'
                                                }`}
                                            >
                                                {t.isReady ? '↺ Annuler' : '✓ Valider'}
                                            </button>
                                        )}
                                    </div>
                                ))
                            )}
                        </div>

                        {/* Compact Family Breakdown Sidebar */}
                        {familyBreakdown.length > 0 && (
                            <div className="xl:col-span-4 rounded-2xl border border-white/[0.07] bg-[#080e1d] p-4 space-y-3 h-fit">
                                <h4 className="text-[11px] font-black uppercase tracking-wider text-slate-300">
                                    Répartition par Famille ({familyBreakdown.length})
                                </h4>
                                <div className="space-y-2.5 max-h-[340px] overflow-y-auto custom-scrollbar pr-1">
                                    {familyBreakdown.map(f => {
                                        const pct = f.required > 0 ? Math.round((f.ready / f.required) * 100) : 100;
                                        return (
                                            <div key={f.family} className="space-y-1">
                                                <div className="flex items-center justify-between text-xs">
                                                    <span className="font-bold text-slate-200 truncate">{f.family}</span>
                                                    <span className="font-mono text-[11px] text-slate-400 shrink-0 ml-2">
                                                        {f.ready}/{f.required} ({pct}%)
                                                    </span>
                                                </div>
                                                <div className="h-1.5 w-full bg-slate-800 rounded-full overflow-hidden">
                                                    <div
                                                        className="h-full rounded-full transition-all"
                                                        style={{
                                                            width: `${pct}%`,
                                                            backgroundColor: pct === 100 ? '#10b981' : activeConfig.color,
                                                        }}
                                                    />
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
};
