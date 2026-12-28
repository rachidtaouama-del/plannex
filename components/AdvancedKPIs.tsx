import React, { useMemo, useState } from 'react';
import {
    BarChart,
    Bar,
    XAxis,
    YAxis,
    CartesianGrid,
    Tooltip as RechartsTooltip,
    Legend,
    ResponsiveContainer,
    PieChart,
    Pie,
    Cell,
    LabelList,
} from 'recharts';
import { SchedulingTaskData, ShutdownParams } from '../types';
import { getUniquePermitNames, taskHasPermit, getPermitVisual } from '../services/permitUtils';

interface AdvancedKPIsProps {
    tasks: SchedulingTaskData[];
    shutdownParams: ShutdownParams;
    headerRight?: React.ReactNode;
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

const naturalCompare = (a: string, b: string) =>
    a.localeCompare(b, 'fr', { numeric: true, sensitivity: 'base' });

const cleanTeamLabel = (rawTeam: string, discipline: string): string => {
    const t = String(rawTeam || '').trim();
    const d = String(discipline || '').trim();
    if (!d || !t) return t || 'Équipe';
    if (t.toLowerCase().startsWith(d.toLowerCase() + ' ')) {
        const stripped = t.slice(d.length).trim();
        if (stripped) return stripped;
    }
    return t;
};

/** Extract true teams & shifts from a task (respecting 24H multi-team shiftAssignments!) */
function extractTaskTeamsAndShifts(t: SchedulingTaskData) {
    const disc = t.DISCIPLINE || 'Sans Discipline';
    const mp = t.EFFECTIF || 1;
    const teams: { key: string; label: string; size: number }[] = [];
    const shifts: { startMs: number; endMs: number; manpower: number }[] = [];

    if (!t.isScheduled) return { teams, shifts };

    if (Array.isArray(t.shiftAssignments) && t.shiftAssignments.length > 0) {
        const seen = new Map<string, number>();
        t.shiftAssignments.forEach(s => {
            const label = cleanTeamLabel(s.teamType || t["TYPE D'EQUIPE"] || `${disc} EQ1`, disc);
            const key = `${disc}::${label}`;
            const size = s.manpower || mp;
            seen.set(key, Math.max(seen.get(key) || 0, size));
            const st = s.startTime instanceof Date ? s.startTime : new Date(s.startTime);
            const et = s.endTime instanceof Date ? s.endTime : new Date(s.endTime);
            if (!isNaN(st.getTime()) && !isNaN(et.getTime()) && et.getTime() > st.getTime()) {
                shifts.push({ startMs: st.getTime(), endMs: et.getTime(), manpower: size });
            }
        });
        seen.forEach((size, key) => {
            teams.push({ key, label: key.split('::')[1] || key, size });
        });
    } else if (t["TYPE D'EQUIPE"]) {
        const label = cleanTeamLabel(t["TYPE D'EQUIPE"], disc);
        teams.push({ key: `${disc}::${label}`, label, size: mp });
        if (t['START DATE'] && t['END DATE']) {
            const st = t['START DATE'] instanceof Date ? t['START DATE'] : new Date(t['START DATE']);
            const et = t['END DATE'] instanceof Date ? t['END DATE'] : new Date(t['END DATE']);
            if (!isNaN(st.getTime()) && !isNaN(et.getTime()) && et.getTime() > st.getTime()) {
                shifts.push({ startMs: st.getTime(), endMs: et.getTime(), manpower: mp });
            }
        }
    }
    return { teams, shifts };
}

function computeSimultaneousPeak(shifts: { startMs: number; endMs: number; manpower: number }[]) {
    if (shifts.length === 0) return { peak: 0, peakMs: null as number | null };
    const evs: { t: number; type: 's' | 'e'; mp: number }[] = [];
    shifts.forEach(s => {
        if (s.endMs > s.startMs && s.manpower > 0) {
            evs.push({ t: s.startMs, type: 's', mp: s.manpower });
            evs.push({ t: s.endMs, type: 'e', mp: s.manpower });
        }
    });
    if (evs.length === 0) return { peak: 0, peakMs: null as number | null };
    evs.sort((a, b) => a.t - b.t || (a.type === 'e' ? -1 : 1));
    let cur = 0;
    let peak = 0;
    let peakMs: number | null = null;
    for (let i = 0; i < evs.length; i++) {
        cur += evs[i].type === 's' ? evs[i].mp : -evs[i].mp;
        if (i + 1 < evs.length && evs[i + 1].t === evs[i].t) continue;
        if (cur > peak) {
            peak = cur;
            peakMs = evs[i].t;
        }
    }
    return { peak, peakMs };
}

const fmtShortDate = (raw?: string | Date) => {
    if (!raw) return '—';
    const d = raw instanceof Date ? raw : new Date(raw);
    if (isNaN(d.getTime())) return '—';
    return d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: '2-digit' });
};

const CustomTooltip = ({ active, payload, label }: any) => {
    if (!active || !payload || !payload.length) return null;
    const visible = payload.filter((p: any) => p.value !== 0);
    if (visible.length === 0) return null;
    return (
        <div className="bg-[#0b1327]/95 border border-white/15 p-3.5 rounded-xl shadow-2xl text-xs backdrop-blur-xl">
            {label && <p className="font-black text-white mb-2 tracking-wide">{label}</p>}
            {visible.map((entry: any, index: number) => (
                <div key={`item-${index}`} className="flex items-center gap-2.5 mb-1 last:mb-0">
                    <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: entry.color || entry.fill }} />
                    <span className="text-slate-300 font-semibold">{entry.name}:</span>
                    <span className="text-white font-black font-mono ml-auto">
                        {typeof entry.value === 'number'
                            ? Number.isInteger(entry.value)
                                ? entry.value.toLocaleString('fr-FR')
                                : entry.value.toFixed(1)
                            : entry.value}
                    </span>
                </div>
            ))}
        </div>
    );
};

interface DrilldownState {
    title: string;
    subtitle: string;
    accentColor: string;
    tasks: SchedulingTaskData[];
}

export const AdvancedKPIs: React.FC<AdvancedKPIsProps> = ({ tasks, shutdownParams, headerRight }) => {
    const [activeTab, setActiveTab] = useState<'overview' | 'resources' | 'hse'>('overview');
    const [hideZeroHse, setHideZeroHse] = useState<boolean>(true);
    const [familleSearch, setFamilleSearch] = useState('');
    const [familleSort, setFamilleSort] = useState<'HH' | 'Taches' | 'Duree' | 'Equipes' | 'Personnes'>('HH');
    const [drilldown, setDrilldown] = useState<DrilldownState | null>(null);
    const [drillSearch, setDrillSearch] = useState('');

    // Unified Discipline Color Map (matches SchedulingPage & ShutdownFlowStudioModal!)
    const disciplines = useMemo(
        () => Array.from(new Set(tasks.map(t => t.DISCIPLINE || 'Sans Discipline'))).sort(naturalCompare),
        [tasks]
    );
    const discColorMap = useMemo(() => {
        const m: Record<string, string> = {};
        disciplines.forEach((d, i) => {
            m[d] = DISC_PALETTE[i % DISC_PALETTE.length];
        });
        return m;
    }, [disciplines]);

    // ── MASTER ANALYTICS ENGINE (100% SYNCHRONIZED WITH SHIFT ASSIGNMENTS) ───
    const metrics = useMemo(() => {
        const scheduledTasks = tasks.filter(t => t.isScheduled && t['START DATE'] && t['END DATE']);
        const unscheduledTasks = tasks.filter(t => !(t.isScheduled && t['START DATE'] && t['END DATE']));
        const globalAdvancement = tasks.length > 0 ? (scheduledTasks.length / tasks.length) * 100 : 0;

        // Shutdown window
        const start = new Date(shutdownParams.shutdownStart);
        const end = new Date(shutdownParams.shutdownEnd);
        const dureeArretHours = Math.max(0, (end.getTime() - start.getTime()) / 3_600_000) || 0;
        const dureeArretDays = dureeArretHours / 24;

        // True unique teams (from shiftAssignments!), simultaneous peak, total HH
        const globalTeams = new Map<string, number>();
        const allShifts: { startMs: number; endMs: number; manpower: number }[] = [];
        let totalManHours = 0;

        const discMap: Record<
            string,
            {
                total: number;
                sched: number;
                hh: number;
                duree: number;
                teams: Map<string, number>;
            }
        > = {};

        const familleMap: Record<
            string,
            {
                taches: number;
                sched: number;
                duree: number;
                hh: number;
                teams: Map<string, number>;
            }
        > = {};

        let prevCount = 0;
        let corrCount = 0;
        let otherMaintCount = 0;

        tasks.forEach(t => {
            const d = t.DISCIPLINE || 'Sans Discipline';
            const f = t.FAMILLE || 'Sans Famille';
            const hh = t['Heures-Homme'] && t['Heures-Homme'] > 0 ? t['Heures-Homme'] : (t.DUREE || 0) * (t.EFFECTIF || 1);
            totalManHours += hh;

            if (!discMap[d]) discMap[d] = { total: 0, sched: 0, hh: 0, duree: 0, teams: new Map() };
            discMap[d].total++;
            discMap[d].hh += hh;
            discMap[d].duree += t.DUREE || 0;

            if (!familleMap[f]) familleMap[f] = { taches: 0, sched: 0, duree: 0, hh: 0, teams: new Map() };
            familleMap[f].taches++;
            familleMap[f].duree += t.DUREE || 0;
            familleMap[f].hh += hh;

            const isSched = Boolean(t.isScheduled && t['START DATE'] && t['END DATE']);
            if (isSched) {
                discMap[d].sched++;
                familleMap[f].sched++;
            }

            const { teams, shifts } = extractTaskTeamsAndShifts(t);
            teams.forEach(tm => {
                globalTeams.set(tm.key, Math.max(globalTeams.get(tm.key) || 0, tm.size));
                discMap[d].teams.set(tm.key, Math.max(discMap[d].teams.get(tm.key) || 0, tm.size));
                familleMap[f].teams.set(tm.key, Math.max(familleMap[f].teams.get(tm.key) || 0, tm.size));
            });
            shifts.forEach(s => allShifts.push(s));

            const mType = (t['Type de Maintenance'] || '').toString().toLowerCase();
            if (mType.includes('prev') || mType.includes('préventiv')) prevCount++;
            else if (mType.includes('corr')) corrCount++;
            else otherMaintCount++;
        });

        let totalMobilizedMp = 0;
        globalTeams.forEach(sz => {
            totalMobilizedMp += sz;
        });

        const { peak: peakSimultaneousMp, peakMs } = computeSimultaneousPeak(allShifts);
        const peakDayLabel = peakMs
            ? new Date(peakMs).toLocaleDateString('fr-FR', { weekday: 'short', day: '2-digit', month: '2-digit' })
            : null;

        const disciplineRows = Object.entries(discMap)
            .map(([name, s]) => {
                let mobilized = 0;
                s.teams.forEach(sz => {
                    mobilized += sz;
                });
                return {
                    name,
                    total: s.total,
                    sched: s.sched,
                    remaining: s.total - s.sched,
                    advPct: s.total > 0 ? Number(((s.sched / s.total) * 100).toFixed(1)) : 0,
                    HH: Number(s.hh.toFixed(0)),
                    hhSharePct: totalManHours > 0 ? Number(((s.hh / totalManHours) * 100).toFixed(1)) : 0,
                    Duree: Number(s.duree.toFixed(1)),
                    Equipes: s.teams.size,
                    Personnes: mobilized,
                };
            })
            .sort((a, b) => b.HH - a.HH);

        // Teams by discipline & size (using TRUE shiftAssignments teams!)
        const teamSizeKeysSet = new Set<string>();
        const teamsBySizeData = Object.entries(discMap)
            .map(([name, s]) => {
                const row: Record<string, any> = { name };
                s.teams.forEach(sz => {
                    const k = `${sz} pers.`;
                    teamSizeKeysSet.add(k);
                    row[k] = (row[k] || 0) + 1;
                });
                return row;
            })
            .filter(r => Object.keys(r).length > 1)
            .sort((a, b) => naturalCompare(a.name, b.name));

        const teamSizeKeys = Array.from(teamSizeKeysSet).sort((a, b) => parseInt(a) - parseInt(b));

        const familleRows = Object.entries(familleMap).map(([name, s]) => {
            let pers = 0;
            s.teams.forEach(sz => {
                pers += sz;
            });
            return {
                name,
                Taches: s.taches,
                Sched: s.sched,
                Duree: Number(s.duree.toFixed(1)),
                HH: Number(s.hh.toFixed(0)),
                hhPct: totalManHours > 0 ? Number(((s.hh / totalManHours) * 100).toFixed(1)) : 0,
                Equipes: s.teams.size,
                Personnes: pers,
            };
        });

        return {
            totalTasks: tasks.length,
            scheduledCount: scheduledTasks.length,
            unscheduledTasks,
            globalAdvancement,
            dureeArretHours,
            dureeArretDays,
            totalManHours,
            totalTeams: globalTeams.size,
            totalMobilizedMp,
            peakSimultaneousMp,
            peakDayLabel,
            disciplineRows,
            teamsBySizeData,
            teamSizeKeys,
            familleRows,
            prevCount,
            corrCount,
            otherMaintCount,
        };
    }, [tasks, shutdownParams]);

    // ── UNIFIED HSE & REQUIREMENTS ENGINE ────────────────────────────────────
    const dynamicPermitNames = useMemo(() => getUniquePermitNames(tasks), [tasks]);

    const hseMatrix = useMemo(() => {
        const total = tasks.length || 1;
        const thrTasks = tasks.filter(t => t.THR === 1 || t['COMMENTAIRE HSE'] === 1);
        const scafTasks = tasks.filter(t => t['Scaffolding Required'] === 1);
        const handTasks = tasks.filter(t => t['Handling required'] === 1);
        const pdrTasks = tasks.filter(t => t.pdrItems && t.pdrItems.length > 0);

        const items: {
            id: string;
            name: string;
            shortName: string;
            count: number;
            pct: number;
            color: string;
            icon: string;
            tasks: SchedulingTaskData[];
        }[] = [
            {
                id: 'thr',
                name: 'Tâches Haut Risque (THR)',
                shortName: 'Haut Risque (THR)',
                count: thrTasks.length,
                pct: Number(((thrTasks.length / total) * 100).toFixed(1)),
                color: '#ef4444',
                icon: '🔴',
                tasks: thrTasks,
            },
            {
                id: 'scaf',
                name: 'Échafaudage Requis',
                shortName: 'Échafaudage',
                count: scafTasks.length,
                pct: Number(((scafTasks.length / total) * 100).toFixed(1)),
                color: '#10b981',
                icon: '🏗️',
                tasks: scafTasks,
            },
            {
                id: 'hand',
                name: 'Manutention / Levage',
                shortName: 'Manutention',
                count: handTasks.length,
                pct: Number(((handTasks.length / total) * 100).toFixed(1)),
                color: '#f59e0b',
                icon: '🦾',
                tasks: handTasks,
            },
            ...dynamicPermitNames.map((pn, idx) => {
                const matched = tasks.filter(t => taskHasPermit(t, pn));
                const visual = getPermitVisual(pn, idx);
                return {
                    id: `permit_${pn}`,
                    name: pn,
                    shortName: pn.length > 26 ? pn.slice(0, 24) + '…' : pn,
                    count: matched.length,
                    pct: Number(((matched.length / total) * 100).toFixed(1)),
                    color: visual.hex,
                    icon: '🛡️',
                    tasks: matched,
                };
            }),
        ];

        items.sort((a, b) => b.count - a.count || naturalCompare(a.name, b.name));

        // Requirements stacked by discipline
        const reqByDisc: Record<string, Record<string, number>> = {};
        tasks.forEach(t => {
            const d = t.DISCIPLINE || 'Sans Discipline';
            if (!reqByDisc[d]) {
                reqByDisc[d] = { 'Pièces (PDR)': 0, Échafaudage: 0, Manutention: 0, THR: 0 };
                dynamicPermitNames.forEach(pn => {
                    reqByDisc[d][pn] = 0;
                });
            }
            if (t.pdrItems && t.pdrItems.length > 0) reqByDisc[d]['Pièces (PDR)']++;
            if (t['Scaffolding Required'] === 1) reqByDisc[d]['Échafaudage']++;
            if (t['Handling required'] === 1) reqByDisc[d]['Manutention']++;
            if (t.THR === 1 || t['COMMENTAIRE HSE'] === 1) reqByDisc[d]['THR']++;
            dynamicPermitNames.forEach(pn => {
                if (taskHasPermit(t, pn)) reqByDisc[d][pn]++;
            });
        });

        const requirementsByDiscipline = Object.entries(reqByDisc).map(([name, vals]) => ({
            name,
            ...vals,
        }));

        const totalPermitTriggers = items
            .filter(i => i.id.startsWith('permit_'))
            .reduce((s, i) => s + i.count, 0);

        return {
            items,
            thrTasks,
            pdrTasks,
            totalPermitTriggers,
            requirementsByDiscipline,
        };
    }, [tasks, dynamicPermitNames]);

    const visibleHseItems = useMemo(
        () => (hideZeroHse ? hseMatrix.items.filter(i => i.count > 0) : hseMatrix.items),
        [hseMatrix.items, hideZeroHse]
    );

    const filteredFamilleRows = useMemo(() => {
        const q = familleSearch.trim().toLowerCase();
        return [...metrics.familleRows]
            .filter(r => !q || r.name.toLowerCase().includes(q))
            .sort((a, b) => b[familleSort] - a[familleSort]);
    }, [metrics.familleRows, familleSearch, familleSort]);

    // Dominant discipline for executive alert
    const topDisc = metrics.disciplineRows[0] || null;

    // Drill-down filtered tasks
    const filteredDrillTasks = useMemo(() => {
        if (!drilldown) return [];
        const q = drillSearch.trim().toLowerCase();
        if (!q) return drilldown.tasks;
        return drilldown.tasks.filter(
            t =>
                (t['GLOBAL TASKS'] || '').toLowerCase().includes(q) ||
                (t.DISCIPLINE || '').toLowerCase().includes(q) ||
                String(t.OT || '').toLowerCase().includes(q)
        );
    }, [drilldown, drillSearch]);

    const openDrilldown = (title: string, subtitle: string, accentColor: string, list: SchedulingTaskData[]) => {
        setDrillSearch('');
        setDrilldown({ title, subtitle, accentColor, tasks: list });
    };

    const totalMaint = Math.max(1, metrics.prevCount + metrics.corrCount + metrics.otherMaintCount);
    const prevPct = Math.round((metrics.prevCount / totalMaint) * 100);
    const corrPct = Math.round((metrics.corrCount / totalMaint) * 100);

    return (
        <div className="space-y-6 bg-[#060911] p-5 sm:p-7 rounded-[2rem] shadow-[0_0_50px_rgba(0,0,0,0.55)] border border-white/[0.08] relative">
            {/* ── UNIFIED EXECUTIVE COMMAND HEADER ────────────────────────────── */}
            <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 pb-5 border-b border-white/[0.07]">
                <div className="flex items-center gap-4">
                    <div className="w-1.5 h-12 rounded-full bg-gradient-to-b from-emerald-400 via-cyan-400 to-indigo-500 shadow-[0_0_14px_rgba(34,211,238,0.5)]" />
                    <div>
                        <div className="flex items-center gap-2.5 flex-wrap">
                            <span className="text-[10px] font-black text-cyan-400 uppercase tracking-[0.28em]">
                                PlanneX · Salle de Contrôle
                            </span>
                            <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-md bg-white/[0.06] border border-white/10 text-slate-300">
                                📅 {fmtShortDate(shutdownParams.shutdownStart)} → {fmtShortDate(shutdownParams.shutdownEnd)}
                            </span>
                        </div>
                        <h2 className="text-2xl sm:text-3xl font-black text-transparent bg-clip-text bg-gradient-to-r from-emerald-300 via-cyan-200 to-indigo-300 tracking-tight uppercase mt-0.5">
                            Tableau de Bord Expert
                        </h2>
                    </div>
                </div>

                {/* 3 Master Tabs + Export Slot */}
                <div className="flex flex-wrap items-center gap-3">
                    <div className="flex items-center bg-[#04070e] p-1 rounded-2xl border border-white/10 gap-1">
                        {[
                            { id: 'overview' as const, label: '📊 Synthèse 360°' },
                            { id: 'resources' as const, label: '⚙️ Charge & Ressources' },
                            {
                                id: 'hse' as const,
                                label: '🛡️ HSE & Prérequis',
                                badge: hseMatrix.thrTasks.length > 0 ? `${hseMatrix.thrTasks.length}` : undefined,
                            },
                        ].map(tab => (
                            <button
                                key={tab.id}
                                type="button"
                                onClick={() => setActiveTab(tab.id)}
                                className={`px-3.5 py-2 rounded-xl text-xs font-black transition-all flex items-center gap-2 ${
                                    activeTab === tab.id
                                        ? 'bg-gradient-to-r from-cyan-500 to-emerald-500 text-slate-950 shadow-lg shadow-cyan-500/20'
                                        : 'text-slate-300 hover:text-white hover:bg-white/[0.06]'
                                }`}
                            >
                                <span>{tab.label}</span>
                                {tab.badge && (
                                    <span
                                        className={`text-[10px] font-mono px-1.5 py-0.5 rounded-md ${
                                            activeTab === tab.id
                                                ? 'bg-black/20 text-slate-950'
                                                : 'bg-red-500/20 text-red-300 border border-red-500/30'
                                        }`}
                                    >
                                        {tab.badge}
                                    </span>
                                )}
                            </button>
                        ))}
                    </div>

                    {headerRight && <div className="flex items-center gap-2">{headerRight}</div>}
                </div>
            </div>

            {/* ── ROW 1: 5 SYNCHRONIZED EXECUTIVE KPI CARDS (CLICKABLE!) ──────── */}
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-4">
                {/* KPI 1: Tâches & Planification */}
                <button
                    type="button"
                    onClick={() =>
                        openDrilldown(
                            metrics.unscheduledTasks.length > 0 ? 'Tâches en Attente d’Ordonnancement' : 'Toutes les Tâches',
                            metrics.unscheduledTasks.length > 0
                                ? `${metrics.unscheduledTasks.length} tâche(s) restent à planifier sur ${metrics.totalTasks}`
                                : `100% des ${metrics.totalTasks} tâches sont planifiées`,
                            '#06b6d4',
                            metrics.unscheduledTasks.length > 0 ? metrics.unscheduledTasks : tasks
                        )
                    }
                    className="text-left rounded-2xl border border-cyan-500/25 bg-gradient-to-br from-cyan-500/[0.09] to-[#0a1020] p-4 hover:border-cyan-400/60 transition-all group"
                >
                    <div className="flex items-center justify-between mb-2">
                        <span className="text-[10px] font-black uppercase tracking-widest text-cyan-300">Tâches &amp; Avancement</span>
                        <span className="text-[10px] font-mono font-black px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300">
                            {metrics.globalAdvancement.toFixed(1)}%
                        </span>
                    </div>
                    <div className="flex items-baseline gap-1.5">
                        <span className="text-3xl font-black text-white tabular-nums">{metrics.totalTasks}</span>
                        <span className="text-xs font-bold text-slate-400">OT</span>
                    </div>
                    <p className="text-[11px] text-slate-400 mt-1">
                        <strong className="text-emerald-300">{metrics.scheduledCount}</strong> planifiées ·{' '}
                        <strong className={metrics.unscheduledTasks.length > 0 ? 'text-amber-300' : 'text-slate-400'}>
                            {metrics.unscheduledTasks.length}
                        </strong>{' '}
                        restante(s)
                    </p>
                    <div className="h-1.5 w-full bg-slate-800 rounded-full overflow-hidden mt-3">
                        <div
                            className="h-full bg-gradient-to-r from-cyan-400 to-emerald-400 rounded-full transition-all duration-700"
                            style={{ width: `${Math.min(100, metrics.globalAdvancement)}%` }}
                        />
                    </div>
                </button>

                {/* KPI 2: Fenêtre d'Arrêt (Jours + Heures) */}
                <div className="rounded-2xl border border-rose-500/25 bg-gradient-to-br from-rose-500/[0.09] to-[#0a1020] p-4">
                    <div className="flex items-center justify-between mb-2">
                        <span className="text-[10px] font-black uppercase tracking-widest text-rose-300">Fenêtre d&apos;Arrêt</span>
                        <span className="text-[10px] font-mono font-bold text-rose-300/80">{metrics.dureeArretHours.toFixed(0)} h</span>
                    </div>
                    <div className="flex items-baseline gap-1.5">
                        <span className="text-3xl font-black text-white tabular-nums">{metrics.dureeArretDays.toFixed(1)}</span>
                        <span className="text-xs font-bold text-slate-400">jours</span>
                    </div>
                    <p className="text-[11px] text-slate-400 mt-1 font-mono">
                        {fmtShortDate(shutdownParams.shutdownStart)} → {fmtShortDate(shutdownParams.shutdownEnd)}
                    </p>
                    <div className="h-1.5 w-full bg-slate-800 rounded-full overflow-hidden mt-3">
                        <div className="h-full w-full bg-gradient-to-r from-rose-500 to-pink-400 rounded-full opacity-75" />
                    </div>
                </div>

                {/* KPI 3: Charge Totale (H-H) */}
                <button
                    type="button"
                    onClick={() => setActiveTab('resources')}
                    className="text-left rounded-2xl border border-amber-500/25 bg-gradient-to-br from-amber-500/[0.09] to-[#0a1020] p-4 hover:border-amber-400/60 transition-all"
                >
                    <div className="flex items-center justify-between mb-2">
                        <span className="text-[10px] font-black uppercase tracking-widest text-amber-300">Charge Totale</span>
                        <span className="text-[10px] font-mono font-bold text-amber-300/80">H-H</span>
                    </div>
                    <div className="flex items-baseline gap-1.5">
                        <span className="text-3xl font-black text-white tabular-nums">
                            {Math.round(metrics.totalManHours).toLocaleString('fr-FR')}
                        </span>
                    </div>
                    <p className="text-[11px] text-slate-400 mt-1 truncate">
                        {topDisc ? (
                            <>
                                Top : <strong className="text-amber-200">{topDisc.name}</strong> ({topDisc.hhSharePct}%)
                            </>
                        ) : (
                            'Aucune charge calculée'
                        )}
                    </p>
                    <div className="h-1.5 w-full bg-slate-800 rounded-full overflow-hidden mt-3">
                        <div
                            className="h-full bg-gradient-to-r from-amber-500 to-yellow-400 rounded-full"
                            style={{ width: `${topDisc ? Math.min(100, topDisc.hhSharePct) : 0}%` }}
                        />
                    </div>
                </button>

                {/* KPI 4: Pic Simultané & Vraies Équipes (SYNCHRONISÉ!) */}
                <button
                    type="button"
                    onClick={() => setActiveTab('resources')}
                    className="text-left rounded-2xl border border-violet-500/25 bg-gradient-to-br from-violet-500/[0.10] to-[#0a1020] p-4 hover:border-violet-400/60 transition-all"
                >
                    <div className="flex items-center justify-between mb-2">
                        <span className="text-[10px] font-black uppercase tracking-widest text-violet-300">Pic Simultané &amp; Équipes</span>
                        <span className="text-[10px] font-mono font-black px-1.5 py-0.5 rounded bg-violet-500/20 text-violet-200">
                            {metrics.totalTeams} éq.
                        </span>
                    </div>
                    <div className="flex items-baseline gap-1.5">
                        <span className="text-3xl font-black text-white tabular-nums">{metrics.peakSimultaneousMp}</span>
                        <span className="text-xs font-bold text-slate-400">pers. max/site</span>
                    </div>
                    <p className="text-[11px] text-slate-400 mt-1">
                        Mobilisé J+N : <strong className="text-violet-200">{metrics.totalMobilizedMp} pers.</strong>
                        {metrics.peakDayLabel ? ` · Pic ${metrics.peakDayLabel}` : ''}
                    </p>
                    <div className="h-1.5 w-full bg-slate-800 rounded-full overflow-hidden mt-3">
                        <div
                            className="h-full bg-gradient-to-r from-violet-500 to-indigo-400 rounded-full"
                            style={{
                                width: `${
                                    metrics.totalMobilizedMp > 0
                                        ? Math.min(100, Math.round((metrics.peakSimultaneousMp / metrics.totalMobilizedMp) * 100))
                                        : 0
                                }%`,
                            }}
                        />
                    </div>
                </button>

                {/* KPI 5: Risque HSE & Permis */}
                <button
                    type="button"
                    onClick={() =>
                        openDrilldown(
                            'Tâches Haut Risque (THR)',
                            `${hseMatrix.thrTasks.length} tâche(s) classées Haut Risque sur ${metrics.totalTasks}`,
                            '#ef4444',
                            hseMatrix.thrTasks
                        )
                    }
                    className="text-left rounded-2xl border border-red-500/25 bg-gradient-to-br from-red-500/[0.10] to-[#0a1020] p-4 hover:border-red-400/60 transition-all"
                >
                    <div className="flex items-center justify-between mb-2">
                        <span className="text-[10px] font-black uppercase tracking-widest text-red-300">Risque HSE &amp; Permis</span>
                        <span className="text-[10px] font-mono font-black px-1.5 py-0.5 rounded bg-red-500/20 text-red-200">
                            {metrics.totalTasks > 0 ? Math.round((hseMatrix.thrTasks.length / metrics.totalTasks) * 100) : 0}%
                        </span>
                    </div>
                    <div className="flex items-baseline gap-1.5">
                        <span className="text-3xl font-black text-white tabular-nums">{hseMatrix.thrTasks.length}</span>
                        <span className="text-xs font-bold text-slate-400">THR</span>
                    </div>
                    <p className="text-[11px] text-slate-400 mt-1">
                        <strong className="text-red-200">{hseMatrix.totalPermitTriggers}</strong> permis spéciaux ·{' '}
                        <strong className="text-cyan-200">{hseMatrix.pdrTasks.length}</strong> tâches PDR
                    </p>
                    <div className="h-1.5 w-full bg-slate-800 rounded-full overflow-hidden mt-3">
                        <div
                            className="h-full bg-gradient-to-r from-red-500 to-orange-400 rounded-full"
                            style={{
                                width: `${
                                    metrics.totalTasks > 0
                                        ? Math.min(100, Math.round((hseMatrix.thrTasks.length / metrics.totalTasks) * 100))
                                        : 0
                                }%`,
                            }}
                        />
                    </div>
                </button>
            </div>

            {/* ═══════════════════════════════════════════════════════════════════
               TAB 1: 📊 SYNTHÈSE 360° (DIRECTION)
               ═══════════════════════════════════════════════════════════════════ */}
            {activeTab === 'overview' && (
                <div className="space-y-6">
                    {/* ⚡ POINTS D'ATTENTION DIRECTION (AUTO-DETECTED ALERTS) */}
                    <div className="rounded-2xl border border-white/[0.08] bg-[#0a1020] p-4 flex flex-wrap items-center gap-2.5">
                        <span className="text-[10px] font-black uppercase tracking-widest text-cyan-300 mr-1">
                            ⚡ Points d&apos;Attention :
                        </span>

                        {metrics.unscheduledTasks.length > 0 ? (
                            <button
                                type="button"
                                onClick={() =>
                                    openDrilldown(
                                        'Tâches Non Ordonnancées',
                                        `${metrics.unscheduledTasks.length} tâche(s) à planifier pour atteindre 100%`,
                                        '#f59e0b',
                                        metrics.unscheduledTasks
                                    )
                                }
                                className="px-3 py-1.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 text-xs font-bold text-amber-200 transition-all"
                            >
                                ⚠️ {metrics.unscheduledTasks.length} tâche(s) restante(s) à planifier → Voir
                            </button>
                        ) : (
                            <span className="px-3 py-1.5 rounded-xl bg-emerald-500/15 border border-emerald-500/35 text-xs font-bold text-emerald-300">
                                ✅ 100% des tâches ordonnancées
                            </span>
                        )}

                        {hseMatrix.thrTasks.length > 0 && (
                            <button
                                type="button"
                                onClick={() =>
                                    openDrilldown(
                                        'Tâches Haut Risque (THR)',
                                        `${hseMatrix.thrTasks.length} tâches nécessitant vigilance HSE renforcée`,
                                        '#ef4444',
                                        hseMatrix.thrTasks
                                    )
                                }
                                className="px-3 py-1.5 rounded-xl bg-red-500/15 hover:bg-red-500/25 border border-red-500/35 text-xs font-bold text-red-200 transition-all"
                            >
                                🔴 {hseMatrix.thrTasks.length} tâches Haut Risque (
                                {Math.round((hseMatrix.thrTasks.length / Math.max(1, metrics.totalTasks)) * 100)}%) → Voir
                            </button>
                        )}

                        {metrics.peakSimultaneousMp > 0 && (
                            <span className="px-3 py-1.5 rounded-xl bg-violet-500/15 border border-violet-500/35 text-xs font-bold text-violet-200">
                                👥 Pic simultané : {metrics.peakSimultaneousMp} pers.
                                {metrics.peakDayLabel ? ` (${metrics.peakDayLabel})` : ''}
                            </span>
                        )}

                        {topDisc && (
                            <button
                                type="button"
                                onClick={() =>
                                    openDrilldown(
                                        `Discipline : ${topDisc.name}`,
                                        `${topDisc.total} tâches · ${topDisc.HH.toLocaleString('fr-FR')} H-H`,
                                        discColorMap[topDisc.name],
                                        tasks.filter(t => (t.DISCIPLINE || 'Sans Discipline') === topDisc.name)
                                    )
                                }
                                className="px-3 py-1.5 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/35 text-xs font-bold text-cyan-200 transition-all"
                            >
                                🔥 {topDisc.name} concentre {topDisc.hhSharePct}% de la charge H-H
                            </button>
                        )}
                    </div>

                    {/* ROW A: SPEEDOMETER + CLEAN HORIZONTAL PROGRESS BY DISCIPLINE (REPLACES EMPTY RADAR!) */}
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                        <div className="rounded-3xl border border-white/[0.08] bg-[#0b1120] p-6 flex flex-col">
                            <div className="flex items-center justify-between mb-4">
                                <h3 className="text-xs font-black uppercase tracking-widest text-slate-200 flex items-center gap-2">
                                    <span className="w-2 h-2 rounded-full bg-cyan-400" />
                                    Progrès Global de la Planification
                                </h3>
                                <span className="text-[11px] font-mono text-slate-400">
                                    {metrics.scheduledCount} / {metrics.totalTasks} OT
                                </span>
                            </div>
                            <div className="relative h-[245px] w-full flex items-center justify-center">
                                <div className="absolute inset-0 z-20 flex flex-col items-center justify-end pb-7 pointer-events-none">
                                    <span className="text-3xl sm:text-4xl font-black text-white tabular-nums leading-none">
                                        {metrics.globalAdvancement.toFixed(1)}%
                                    </span>
                                    <span className="text-[10px] font-black uppercase tracking-widest text-emerald-300 mt-2 px-3 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/30">
                                        {metrics.unscheduledTasks.length === 0
                                            ? 'Complet'
                                            : `${metrics.unscheduledTasks.length} restante(s)`}
                                    </span>
                                </div>
                                <ResponsiveContainer width="100%" height="100%">
                                    <PieChart>
                                        <defs>
                                            <linearGradient id="speedoGrad" x1="0" y1="0" x2="1" y2="0">
                                                <stop offset="0%" stopColor="#ef4444" />
                                                <stop offset="50%" stopColor="#f59e0b" />
                                                <stop offset="100%" stopColor="#10b981" />
                                            </linearGradient>
                                        </defs>
                                        <Pie
                                            data={[
                                                { name: 'Planifiées', value: metrics.globalAdvancement, fill: 'url(#speedoGrad)' },
                                                { name: 'Restantes', value: Math.max(0, 100 - metrics.globalAdvancement), fill: '#1e293b' },
                                            ]}
                                            cx="50%"
                                            cy="80%"
                                            startAngle={180}
                                            endAngle={0}
                                            innerRadius="78%"
                                            outerRadius="100%"
                                            dataKey="value"
                                            stroke="none"
                                            cornerRadius={6}
                                        />
                                        <RechartsTooltip content={<CustomTooltip />} />
                                    </PieChart>
                                </ResponsiveContainer>
                            </div>
                            {/* Compact Preventive vs Corrective Ratio Bar (replaces wasted giant donut!) */}
                            <div className="mt-auto pt-4 border-t border-white/[0.07]">
                                <div className="flex items-center justify-between text-[11px] mb-1.5">
                                    <span className="font-bold text-slate-400">Nature des travaux :</span>
                                    <div className="flex items-center gap-3 font-mono font-black">
                                        <span className="text-emerald-300">Préventive : {metrics.prevCount} ({prevPct}%)</span>
                                        <span className="text-rose-300">Corrective : {metrics.corrCount} ({corrPct}%)</span>
                                    </div>
                                </div>
                                <div className="h-2 w-full rounded-full bg-slate-800 overflow-hidden flex">
                                    <div className="h-full bg-emerald-500 transition-all" style={{ width: `${prevPct}%` }} />
                                    <div className="h-full bg-rose-500 transition-all" style={{ width: `${corrPct}%` }} />
                                </div>
                            </div>
                        </div>

                        {/* Horizontal Progress Bars per Discipline (Replaces empty Radar!) */}
                        <div className="rounded-3xl border border-white/[0.08] bg-[#0b1120] p-6 flex flex-col">
                            <div className="flex items-center justify-between mb-4">
                                <h3 className="text-xs font-black uppercase tracking-widest text-slate-200 flex items-center gap-2">
                                    <span className="w-2 h-2 rounded-full bg-emerald-400" />
                                    Avancement &amp; Équipes par Discipline
                                </h3>
                                <span className="text-[10px] text-slate-400 font-bold">Cliquez une ligne pour voir les tâches</span>
                            </div>
                            <div className="space-y-3 flex-1 overflow-y-auto custom-scrollbar pr-1 max-h-[290px]">
                                {metrics.disciplineRows.map(d => {
                                    const clr = discColorMap[d.name] || '#3b82f6';
                                    return (
                                        <button
                                            key={d.name}
                                            type="button"
                                            onClick={() =>
                                                openDrilldown(
                                                    `Discipline : ${d.name}`,
                                                    `${d.sched}/${d.total} planifiées · ${d.Equipes} équipe(s) · ${d.HH.toLocaleString('fr-FR')} H-H`,
                                                    clr,
                                                    tasks.filter(t => (t.DISCIPLINE || 'Sans Discipline') === d.name)
                                                )
                                            }
                                            className="w-full text-left p-3 rounded-2xl bg-white/[0.025] hover:bg-white/[0.06] border border-white/[0.06] hover:border-white/20 transition-all"
                                        >
                                            <div className="flex items-center justify-between gap-2 mb-1.5">
                                                <div className="flex items-center gap-2 min-w-0">
                                                    <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: clr }} />
                                                    <span className="text-xs font-black text-white truncate">{d.name}</span>
                                                </div>
                                                <div className="flex items-center gap-2.5 text-[11px] font-mono shrink-0">
                                                    <span className="text-slate-300">
                                                        {d.sched}/{d.total} OT
                                                    </span>
                                                    <span className="text-violet-300 font-bold">{d.Equipes} éq.</span>
                                                    <span
                                                        className={`font-black px-1.5 py-0.5 rounded ${
                                                            d.advPct >= 100
                                                                ? 'bg-emerald-500/20 text-emerald-300'
                                                                : 'bg-amber-500/20 text-amber-300'
                                                        }`}
                                                    >
                                                        {d.advPct}%
                                                    </span>
                                                </div>
                                            </div>
                                            <div className="h-2 w-full bg-slate-800 rounded-full overflow-hidden">
                                                <div
                                                    className="h-full rounded-full transition-all duration-700"
                                                    style={{ width: `${Math.min(100, d.advPct)}%`, backgroundColor: clr }}
                                                />
                                            </div>
                                        </button>
                                    );
                                })}
                            </div>
                        </div>
                    </div>

                    {/* ROW B: HEURES-HOMME PAR DISCIPLINE + TÂCHES PAR DISCIPLINE */}
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                        <div className="rounded-3xl border border-white/[0.08] bg-[#0b1120] p-6">
                            <h3 className="text-xs font-black uppercase tracking-widest text-slate-200 flex items-center gap-2 mb-4">
                                <span className="w-2 h-2 rounded-full bg-amber-400" />
                                Heures-Homme (H-H) par Discipline
                            </h3>
                            <div className="h-[270px] w-full">
                                <ResponsiveContainer width="100%" height="100%">
                                    <BarChart data={metrics.disciplineRows} margin={{ top: 22, right: 16, left: 4, bottom: 4 }}>
                                        <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" vertical={false} />
                                        <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#cbd5e1', fontWeight: 700 }} axisLine={false} tickLine={false} />
                                        <YAxis tick={{ fontSize: 11, fill: '#94a3b8' }} axisLine={false} tickLine={false} />
                                        <RechartsTooltip content={<CustomTooltip />} cursor={{ fill: 'rgba(255,255,255,0.04)' }} />
                                        <Bar dataKey="HH" name="Heures-Homme" radius={[8, 8, 0, 0]} maxBarSize={56}>
                                            {metrics.disciplineRows.map(entry => (
                                                <Cell key={entry.name} fill={discColorMap[entry.name] || '#f59e0b'} />
                                            ))}
                                            <LabelList
                                                dataKey="HH"
                                                position="top"
                                                fill="#f8fafc"
                                                fontSize={11}
                                                fontWeight={800}
                                                formatter={(v: any) => Number(v).toLocaleString('fr-FR')}
                                            />
                                        </Bar>
                                    </BarChart>
                                </ResponsiveContainer>
                            </div>
                        </div>

                        <div className="rounded-3xl border border-white/[0.08] bg-[#0b1120] p-6">
                            <h3 className="text-xs font-black uppercase tracking-widest text-slate-200 flex items-center gap-2 mb-4">
                                <span className="w-2 h-2 rounded-full bg-cyan-400" />
                                Répartition des Tâches par Discipline
                            </h3>
                            <div className="h-[270px] w-full">
                                <ResponsiveContainer width="100%" height="100%">
                                    <PieChart>
                                        <Pie
                                            data={metrics.disciplineRows}
                                            dataKey="total"
                                            nameKey="name"
                                            cx="42%"
                                            cy="50%"
                                            innerRadius="48%"
                                            outerRadius="80%"
                                            paddingAngle={3}
                                            stroke="#0b1120"
                                            strokeWidth={3}
                                            label={({ value }) => `${value}`}
                                        >
                                            {metrics.disciplineRows.map(entry => (
                                                <Cell key={entry.name} fill={discColorMap[entry.name] || '#3b82f6'} />
                                            ))}
                                        </Pie>
                                        <RechartsTooltip content={<CustomTooltip />} />
                                        <Legend
                                            layout="vertical"
                                            align="right"
                                            verticalAlign="middle"
                                            wrapperStyle={{ fontSize: '12px', color: '#e2e8f0' }}
                                        />
                                    </PieChart>
                                </ResponsiveContainer>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* ═══════════════════════════════════════════════════════════════════
               TAB 2: ⚙️ CHARGE & RESSOURCES
               ═══════════════════════════════════════════════════════════════════ */}
            {activeTab === 'resources' && (
                <div className="space-y-6">
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                        {/* TRUE Teams by Discipline & Size */}
                        <div className="rounded-3xl border border-white/[0.08] bg-[#0b1120] p-6">
                            <div className="flex items-center justify-between mb-4">
                                <h3 className="text-xs font-black uppercase tracking-widest text-slate-200 flex items-center gap-2">
                                    <span className="w-2 h-2 rounded-full bg-violet-400" />
                                    Équipes Réelles par Discipline &amp; Taille
                                </h3>
                                <span className="text-[11px] font-mono font-black text-violet-300">
                                    Total : {metrics.totalTeams} équipes
                                </span>
                            </div>
                            <div className="h-[270px] w-full">
                                <ResponsiveContainer width="100%" height="100%">
                                    <BarChart data={metrics.teamsBySizeData} margin={{ top: 20, right: 16, left: 4, bottom: 4 }}>
                                        <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" vertical={false} />
                                        <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#cbd5e1', fontWeight: 700 }} axisLine={false} tickLine={false} />
                                        <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#94a3b8' }} axisLine={false} tickLine={false} />
                                        <RechartsTooltip content={<CustomTooltip />} cursor={{ fill: 'rgba(255,255,255,0.04)' }} />
                                        <Legend wrapperStyle={{ fontSize: '11px', paddingTop: '8px' }} />
                                        {metrics.teamSizeKeys.map((key, idx) => (
                                            <Bar
                                                key={key}
                                                dataKey={key}
                                                stackId="a"
                                                fill={DISC_PALETTE[(idx + 3) % DISC_PALETTE.length]}
                                                radius={idx === metrics.teamSizeKeys.length - 1 ? [6, 6, 0, 0] : [0, 0, 0, 0]}
                                                maxBarSize={56}
                                            >
                                                <LabelList dataKey={key} position="center" fill="#ffffff" fontSize={11} fontWeight={800} />
                                            </Bar>
                                        ))}
                                    </BarChart>
                                </ResponsiveContainer>
                            </div>
                        </div>

                        {/* Total Duration by Discipline */}
                        <div className="rounded-3xl border border-white/[0.08] bg-[#0b1120] p-6">
                            <h3 className="text-xs font-black uppercase tracking-widest text-slate-200 flex items-center gap-2 mb-4">
                                <span className="w-2 h-2 rounded-full bg-sky-400" />
                                Durée Cumulée (h) par Discipline
                            </h3>
                            <div className="h-[270px] w-full">
                                <ResponsiveContainer width="100%" height="100%">
                                    <BarChart data={metrics.disciplineRows} margin={{ top: 22, right: 16, left: 4, bottom: 4 }}>
                                        <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" vertical={false} />
                                        <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#cbd5e1', fontWeight: 700 }} axisLine={false} tickLine={false} />
                                        <YAxis tick={{ fontSize: 11, fill: '#94a3b8' }} axisLine={false} tickLine={false} />
                                        <RechartsTooltip content={<CustomTooltip />} cursor={{ fill: 'rgba(255,255,255,0.04)' }} />
                                        <Bar dataKey="Duree" name="Durée (h)" fill="#0ea5e9" radius={[8, 8, 0, 0]} maxBarSize={56}>
                                            <LabelList dataKey="Duree" position="top" fill="#38bdf8" fontSize={11} fontWeight={800} />
                                        </Bar>
                                    </BarChart>
                                </ResponsiveContainer>
                            </div>
                        </div>
                    </div>

                    {/* UNIFIED ADAPTIVE-HEIGHT TABLE BY FAMILLE (NO EMPTY BLACK SPACE!) */}
                    <div className="rounded-3xl border border-white/[0.08] bg-[#0b1120] p-6">
                        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                            <h3 className="text-xs font-black uppercase tracking-widest text-slate-200 flex items-center gap-2">
                                <span className="w-2 h-2 rounded-full bg-emerald-400" />
                                Synthèse par Famille ({filteredFamilleRows.length})
                            </h3>
                            <div className="flex items-center gap-2">
                                <input
                                    type="search"
                                    value={familleSearch}
                                    onChange={e => setFamilleSearch(e.target.value)}
                                    placeholder="Rechercher une famille..."
                                    className="bg-slate-900/80 border border-white/10 rounded-xl px-3 py-1.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400"
                                />
                                <select
                                    value={familleSort}
                                    onChange={e => setFamilleSort(e.target.value as any)}
                                    className="bg-slate-900/80 border border-white/10 rounded-xl px-3 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-cyan-400"
                                >
                                    <option value="HH">Trier : Charge (H-H)</option>
                                    <option value="Taches">Trier : Tâches</option>
                                    <option value="Duree">Trier : Durée (h)</option>
                                    <option value="Equipes">Trier : Équipes</option>
                                    <option value="Personnes">Trier : Personnes</option>
                                </select>
                            </div>
                        </div>

                        <div className="overflow-x-auto rounded-2xl border border-white/[0.06]">
                            <table className="w-full text-xs text-left">
                                <thead className="bg-slate-900/90 text-[10px] font-black uppercase tracking-wider text-slate-400">
                                    <tr>
                                        <th className="px-4 py-3">Famille</th>
                                        <th className="px-4 py-3 text-right">Tâches</th>
                                        <th className="px-4 py-3 text-right">Durée (h)</th>
                                        <th className="px-4 py-3 text-right">Charge (H-H)</th>
                                        <th className="px-4 py-3 text-right">Équipes</th>
                                        <th className="px-4 py-3 text-right">Mobilisé (J+N)</th>
                                        <th className="px-4 py-3 w-44">Part de Charge</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-white/[0.05]">
                                    {filteredFamilleRows.map(row => (
                                        <tr
                                            key={row.name}
                                            onClick={() =>
                                                openDrilldown(
                                                    `Famille : ${row.name}`,
                                                    `${row.Taches} tâches · ${row.HH.toLocaleString('fr-FR')} H-H · ${row.Equipes} équipe(s)`,
                                                    '#10b981',
                                                    tasks.filter(t => (t.FAMILLE || 'Sans Famille') === row.name)
                                                )
                                            }
                                            className="hover:bg-white/[0.04] cursor-pointer transition-colors"
                                        >
                                            <td className="px-4 py-3 font-black text-white">{row.name}</td>
                                            <td className="px-4 py-3 text-right font-mono text-slate-200">{row.Taches}</td>
                                            <td className="px-4 py-3 text-right font-mono text-sky-300">{row.Duree} h</td>
                                            <td className="px-4 py-3 text-right font-mono font-black text-amber-300">
                                                {row.HH.toLocaleString('fr-FR')}
                                            </td>
                                            <td className="px-4 py-3 text-right font-mono text-violet-300">{row.Equipes}</td>
                                            <td className="px-4 py-3 text-right font-mono text-slate-200">{row.Personnes} p.</td>
                                            <td className="px-4 py-3">
                                                <div className="flex items-center gap-2">
                                                    <div className="flex-1 h-2 bg-slate-800 rounded-full overflow-hidden">
                                                        <div
                                                            className="h-full bg-gradient-to-r from-cyan-400 to-emerald-400 rounded-full"
                                                            style={{ width: `${Math.min(100, row.hhPct)}%` }}
                                                        />
                                                    </div>
                                                    <span className="font-mono font-bold text-slate-300 w-10 text-right">
                                                        {row.hhPct}%
                                                    </span>
                                                </div>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </div>
                </div>
            )}

            {/* ═══════════════════════════════════════════════════════════════════
               TAB 3: 🛡️ HSE & PRÉREQUIS (UNIFIED MATRIX — REPLACES 7 EMPTY CARDS!)
               ═══════════════════════════════════════════════════════════════════ */}
            {activeTab === 'hse' && (
                <div className="space-y-6">
                    {/* UNIFIED HSE & PERMITS MATRIX */}
                    <div className="rounded-3xl border border-white/[0.08] bg-[#0b1120] p-6">
                        <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
                            <div>
                                <h3 className="text-xs font-black uppercase tracking-widest text-slate-200 flex items-center gap-2">
                                    <span className="w-2 h-2 rounded-full bg-red-400" />
                                    Matrice HSE &amp; Permis de Travail
                                </h3>
                                <p className="text-[11px] text-slate-400 mt-0.5">
                                    Cliquez sur une catégorie pour inspecter la liste exacte des tâches concernées.
                                </p>
                            </div>
                            <button
                                type="button"
                                onClick={() => setHideZeroHse(v => !v)}
                                className={`px-3 py-1.5 rounded-xl text-[11px] font-black border transition-all ${
                                    hideZeroHse
                                        ? 'bg-cyan-500/20 border-cyan-400/40 text-cyan-200'
                                        : 'bg-white/5 border-white/10 text-slate-300 hover:text-white'
                                }`}
                            >
                                {hideZeroHse ? '👁️ Catégories à 0 masquées' : '👁️ Afficher aussi les 0'}
                            </button>
                        </div>

                        {visibleHseItems.length === 0 ? (
                            <div className="py-10 text-center text-sm text-slate-400">
                                Aucun risque HSE ou permis spécial détecté sur les tâches actuelles.
                            </div>
                        ) : (
                            <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
                                {/* Left: Crisp Horizontal Bar Chart */}
                                <div className="xl:col-span-7" style={{ height: `${Math.max(220, visibleHseItems.length * 44)}px` }}>
                                    <ResponsiveContainer width="100%" height="100%">
                                        <BarChart
                                            data={visibleHseItems}
                                            layout="vertical"
                                            margin={{ top: 4, right: 42, left: 8, bottom: 4 }}
                                        >
                                            <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" horizontal={false} />
                                            <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11, fill: '#94a3b8' }} axisLine={false} tickLine={false} />
                                            <YAxis
                                                type="category"
                                                dataKey="shortName"
                                                width={170}
                                                tick={{ fontSize: 11, fill: '#e2e8f0', fontWeight: 700 }}
                                                axisLine={false}
                                                tickLine={false}
                                            />
                                            <RechartsTooltip content={<CustomTooltip />} cursor={{ fill: 'rgba(255,255,255,0.04)' }} />
                                            <Bar dataKey="count" name="Tâches" radius={[0, 8, 8, 0]} maxBarSize={28}>
                                                {visibleHseItems.map(item => (
                                                    <Cell key={item.id} fill={item.color} />
                                                ))}
                                                <LabelList dataKey="count" position="right" fill="#ffffff" fontSize={11} fontWeight={800} />
                                            </Bar>
                                        </BarChart>
                                    </ResponsiveContainer>
                                </div>

                                {/* Right: Clickable Compact KPI Tiles */}
                                <div className="xl:col-span-5 grid grid-cols-1 sm:grid-cols-2 gap-3">
                                    {visibleHseItems.map(item => (
                                        <button
                                            key={item.id}
                                            type="button"
                                            onClick={() =>
                                                openDrilldown(
                                                    item.name,
                                                    `${item.count} tâche(s) (${item.pct}% du global)`,
                                                    item.color,
                                                    item.tasks
                                                )
                                            }
                                            style={{ borderColor: `${item.color}55` }}
                                            className="text-left p-3.5 rounded-2xl bg-white/[0.03] hover:bg-white/[0.07] border transition-all flex flex-col justify-between gap-2"
                                        >
                                            <div className="flex items-start justify-between gap-2">
                                                <span className="text-[11px] font-black text-slate-200 leading-snug line-clamp-2">
                                                    {item.icon} {item.name}
                                                </span>
                                            </div>
                                            <div className="flex items-baseline justify-between">
                                                <span className="text-2xl font-black font-mono" style={{ color: item.color }}>
                                                    {item.count}
                                                </span>
                                                <span className="text-[11px] font-mono font-bold text-slate-400">
                                                    {item.pct}% →
                                                </span>
                                            </div>
                                        </button>
                                    ))}
                                </div>
                            </div>
                        )}
                    </div>

                    {/* PRÉREQUIS PAR DISCIPLINE */}
                    <div className="rounded-3xl border border-white/[0.08] bg-[#0b1120] p-6">
                        <h3 className="text-xs font-black uppercase tracking-widest text-slate-200 flex items-center gap-2 mb-4">
                            <span className="w-2 h-2 rounded-full bg-indigo-400" />
                            Prérequis &amp; Permis par Discipline
                        </h3>
                        <div className="h-[280px] w-full">
                            <ResponsiveContainer width="100%" height="100%">
                                <BarChart data={hseMatrix.requirementsByDiscipline} margin={{ top: 16, right: 16, left: 4, bottom: 4 }}>
                                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" vertical={false} />
                                    <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#cbd5e1', fontWeight: 700 }} axisLine={false} tickLine={false} />
                                    <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#94a3b8' }} axisLine={false} tickLine={false} />
                                    <RechartsTooltip content={<CustomTooltip />} cursor={{ fill: 'rgba(255,255,255,0.04)' }} />
                                    <Legend wrapperStyle={{ fontSize: '11px', paddingTop: '8px' }} />
                                    <Bar dataKey="Pièces (PDR)" stackId="a" fill="#0ea5e9" maxBarSize={56} />
                                    <Bar dataKey="Échafaudage" stackId="a" fill="#10b981" maxBarSize={56} />
                                    <Bar dataKey="Manutention" stackId="a" fill="#f59e0b" maxBarSize={56} />
                                    <Bar dataKey="THR" stackId="a" fill="#ef4444" maxBarSize={56} />
                                    {dynamicPermitNames.map((pn, idx) => (
                                        <Bar
                                            key={pn}
                                            dataKey={pn}
                                            stackId="a"
                                            fill={getPermitVisual(pn, idx).hex}
                                            radius={idx === dynamicPermitNames.length - 1 ? [6, 6, 0, 0] : [0, 0, 0, 0]}
                                            maxBarSize={56}
                                        />
                                    ))}
                                </BarChart>
                            </ResponsiveContainer>
                        </div>
                    </div>
                </div>
            )}

            {/* ── SLIDE-OVER DRILL-DOWN DRAWER (INSTANT TASK PROOF!) ──────────── */}
            {drilldown && (
                <div
                    className="fixed inset-0 z-[130] bg-black/70 backdrop-blur-sm flex justify-end"
                    onClick={() => setDrilldown(null)}
                >
                    <div
                        className="w-full max-w-xl h-full bg-[#070e20] border-l border-white/15 shadow-2xl flex flex-col overflow-hidden"
                        onClick={e => e.stopPropagation()}
                    >
                        <div className="p-5 border-b border-white/10 flex items-start justify-between gap-3">
                            <div>
                                <div className="flex items-center gap-2">
                                    <span className="w-3 h-3 rounded-full" style={{ backgroundColor: drilldown.accentColor }} />
                                    <h3 className="text-base font-black text-white">{drilldown.title}</h3>
                                </div>
                                <p className="text-xs text-slate-400 mt-1">{drilldown.subtitle}</p>
                            </div>
                            <button
                                type="button"
                                onClick={() => setDrilldown(null)}
                                className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-black text-white"
                            >
                                ✕ Fermer
                            </button>
                        </div>

                        <div className="p-4 border-b border-white/[0.06]">
                            <input
                                type="search"
                                value={drillSearch}
                                onChange={e => setDrillSearch(e.target.value)}
                                placeholder="Filtrer par titre, OT ou discipline..."
                                className="w-full bg-[#040814] border border-white/10 rounded-xl px-3.5 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400"
                            />
                        </div>

                        <div className="flex-1 overflow-y-auto custom-scrollbar p-4 space-y-2.5">
                            {filteredDrillTasks.length === 0 ? (
                                <p className="text-center text-xs text-slate-500 py-10">Aucune tâche correspondante.</p>
                            ) : (
                                filteredDrillTasks.map(t => {
                                    const isSched = Boolean(t.isScheduled && t['START DATE'] && t['END DATE']);
                                    const hh =
                                        t['Heures-Homme'] && t['Heures-Homme'] > 0
                                            ? t['Heures-Homme']
                                            : (t.DUREE || 0) * (t.EFFECTIF || 1);
                                    return (
                                        <div
                                            key={t.id}
                                            className="p-3.5 rounded-2xl bg-white/[0.03] border border-white/[0.08] space-y-1.5"
                                        >
                                            <div className="flex items-start justify-between gap-2">
                                                <p className="text-xs font-black text-white leading-snug">
                                                    {t['GLOBAL TASKS'] || `Tâche #${t.id}`}
                                                </p>
                                                <span
                                                    className={`text-[10px] font-black px-2 py-0.5 rounded-md shrink-0 ${
                                                        isSched
                                                            ? 'bg-emerald-500/20 text-emerald-300'
                                                            : 'bg-amber-500/20 text-amber-300'
                                                    }`}
                                                >
                                                    {isSched ? 'Planifiée' : 'En attente'}
                                                </span>
                                            </div>
                                            <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400 font-mono">
                                                <span className="text-cyan-300 font-sans font-bold">{t.DISCIPLINE}</span>
                                                <span>·</span>
                                                <span>{t.DUREE}h</span>
                                                <span>·</span>
                                                <span>{t.EFFECTIF}p</span>
                                                <span>·</span>
                                                <span className="text-amber-300 font-bold">{Math.round(hh)} H-H</span>
                                                {(t.THR === 1 || t['COMMENTAIRE HSE'] === 1) && (
                                                    <span className="px-1.5 py-0.5 rounded bg-red-500/20 text-red-300 text-[9px] font-sans font-black">
                                                        THR
                                                    </span>
                                                )}
                                            </div>
                                        </div>
                                    );
                                })
                            )}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};
