import React, { useState, useEffect } from 'react';
import { Users, Clock, Sun, Moon, AlertTriangle, ChevronDown, ChevronUp, X, Calendar, Wrench } from 'lucide-react';

export interface TeamDetailTask {
    id: number;
    ot?: string;
    action: string;
    equipment?: string;
    zone?: string;
    company?: string;
    manpower: number;
    startTime: Date;
    endTime: Date;
    realStartTime: Date;
    realEndTime: Date;
    durationToday: number;
    totalDuration: number;
    crossesMidnight: boolean;
}

export interface TeamDetailData {
    date: Date;
    discipline: string;
    peakSimultaneousManpower: number;
    dailyDurationLimit: number;
    teams: {
        name: string;
        manpower: number;
        workloadHours: number;
        workDurationHours: number;
        realShiftHours: number;
        occupancyRate: number;
        isNightShift: boolean;
        crossesMidnight: boolean;
        tasks: TeamDetailTask[];
    }[];
}

interface TeamDetailModalProps {
    isOpen: boolean;
    onClose: () => void;
    data: TeamDetailData | null;
}

const fmtTime = (date: Date) =>
    date.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

const isSameDay = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate();

const formatShiftWindow = (task: TeamDetailTask, refDate: Date): { label: string; note?: string } => {
    const startStr = fmtTime(task.realStartTime);
    const endStr = fmtTime(task.realEndTime);
    const startsBefore = !isSameDay(task.realStartTime, refDate) && task.realStartTime < refDate;
    const endsAfter = !isSameDay(task.realEndTime, refDate) && task.realEndTime > refDate;

    if (startsBefore && endsAfter) {
        return { label: `${startStr} (-1j) → ${endStr} (+1j)`, note: 'Continu 24h' };
    }
    if (startsBefore) {
        return { label: `${startStr} (veille) → ${endStr}`, note: `${task.durationToday.toFixed(1)}h ce matin` };
    }
    if (endsAfter) {
        return { label: `${startStr} → ${endStr} (+1j)`, note: `${task.durationToday.toFixed(1)}h ce soir` };
    }
    return { label: `${startStr} → ${endStr}` };
};

export const TeamDetailModal: React.FC<TeamDetailModalProps> = ({ isOpen, onClose, data }) => {
    const [collapsedTeams, setCollapsedTeams] = useState<Record<string, boolean>>({});

    // Open all teams by default whenever the modal opens on a new date/discipline
    useEffect(() => {
        setCollapsedTeams({});
    }, [data?.date?.getTime(), data?.discipline]);

    if (!isOpen || !data) return null;

    const totalMobilized = data.teams.reduce((sum, t) => sum + t.manpower, 0);
    const totalWorkload = data.teams.reduce((sum, t) => sum + t.workloadHours, 0);
    const peakSimultaneous = data.peakSimultaneousManpower || Math.min(totalMobilized, Math.max(0, ...data.teams.map(t => t.manpower)));
    const overloadedCount = data.teams.filter(t => data.dailyDurationLimit > 0 && t.workDurationHours > data.dailyDurationLimit + 0.1).length;

    const dayStartMs = new Date(data.date.getFullYear(), data.date.getMonth(), data.date.getDate(), 0, 0, 0, 0).getTime();
    const dayMs = 24 * 3600 * 1000;

    const toggleTeam = (name: string) => {
        setCollapsedTeams(prev => ({ ...prev, [name]: !prev[name] }));
    };

    return (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 lg:p-8 bg-black/80" onClick={onClose}>
            <div
                className="relative w-full max-w-5xl max-h-[90vh] bg-[#0b1220] border border-slate-700/80 rounded-3xl shadow-2xl overflow-hidden flex flex-col"
                onClick={e => e.stopPropagation()}
            >
                {/* Top accent bar */}
                <div className="h-1 bg-gradient-to-r from-blue-500 via-cyan-400 to-emerald-500 shrink-0" />

                {/* ── HEADER ── */}
                <header className="shrink-0 px-6 py-5 bg-[#080e1c] border-b border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                    <div className="flex items-center gap-4 min-w-0">
                        <div className="w-11 h-11 rounded-2xl bg-blue-500/15 border border-blue-500/30 flex items-center justify-center text-blue-400 shrink-0">
                            <Users size={21} />
                        </div>
                        <div className="min-w-0">
                            <div className="flex items-center gap-2 text-[11px] font-bold text-slate-400 mb-0.5">
                                <Calendar size={12} className="text-emerald-400 shrink-0" />
                                <span className="capitalize">
                                    {data.date.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
                                </span>
                            </div>
                            <h2 className="text-xl font-black text-white uppercase tracking-tight truncate">
                                {data.discipline}
                            </h2>
                        </div>
                    </div>

                    {/* 4 Clear & Consistent KPIs + Close */}
                    <div className="flex items-center gap-2.5 flex-wrap">
                        <div className="px-3.5 py-2 rounded-xl bg-[#0e172a] border border-slate-800 text-center min-w-[82px]">
                            <div className="text-[9px] font-bold text-slate-400 uppercase tracking-wider">Équipes</div>
                            <div className="text-base font-black text-white tabular-nums">{data.teams.length}</div>
                        </div>
                        <div
                            className="px-3.5 py-2 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-center min-w-[100px]"
                            title="Nombre maximal de personnes présentes en même temps sur le chantier ce jour"
                        >
                            <div className="text-[9px] font-bold text-emerald-300/80 uppercase tracking-wider">Pic Simultané</div>
                            <div className="text-base font-black text-emerald-300 tabular-nums">
                                {peakSimultaneous} <span className="text-[10px] font-bold text-emerald-400/70">pers.</span>
                            </div>
                        </div>
                        <div
                            className="px-3.5 py-2 rounded-xl bg-blue-500/10 border border-blue-500/30 text-center min-w-[104px]"
                            title="Somme des effectifs de toutes les équipes mobilisées sur cette journée (jour + nuit)"
                        >
                            <div className="text-[9px] font-bold text-blue-300/80 uppercase tracking-wider">Total Mobilisé</div>
                            <div className="text-base font-black text-blue-300 tabular-nums">
                                {totalMobilized} <span className="text-[10px] font-bold text-blue-400/70">pers.</span>
                            </div>
                        </div>
                        <div className="px-3.5 py-2 rounded-xl bg-[#0e172a] border border-slate-800 text-center min-w-[96px]">
                            <div className="text-[9px] font-bold text-slate-400 uppercase tracking-wider">Charge Jour</div>
                            <div className="text-base font-black text-cyan-300 tabular-nums">
                                {totalWorkload.toFixed(1)} <span className="text-[10px] font-bold text-slate-400">H-H</span>
                            </div>
                        </div>
                        {overloadedCount > 0 && (
                            <div className="px-3.5 py-2 rounded-xl bg-rose-500/15 border border-rose-500/35 text-center min-w-[92px]">
                                <div className="text-[9px] font-bold text-rose-300 uppercase tracking-wider">Surcharge</div>
                                <div className="text-base font-black text-rose-400 tabular-nums">{overloadedCount} éq.</div>
                            </div>
                        )}
                        <button
                            onClick={onClose}
                            title="Fermer"
                            className="w-10 h-10 rounded-xl bg-slate-800/80 hover:bg-slate-700 border border-slate-700 text-slate-400 hover:text-white flex items-center justify-center transition-all ml-1"
                        >
                            <X size={16} />
                        </button>
                    </div>
                </header>

                {/* ── TEAM CARDS LIST ── */}
                <main className="flex-1 overflow-y-auto p-6 space-y-4">
                    {data.teams.length === 0 ? (
                        <div className="flex flex-col items-center justify-center py-16 text-slate-500">
                            <Users size={28} className="mb-3 opacity-40" />
                            <p className="text-xs font-bold uppercase tracking-widest">Aucune équipe active ce jour</p>
                        </div>
                    ) : (
                        data.teams.map(team => {
                            const isCollapsed = !!collapsedTeams[team.name];
                            const isOverloaded = data.dailyDurationLimit > 0 && team.workDurationHours > data.dailyDurationLimit + 0.1;

                            const accentBorder = isOverloaded
                                ? 'border-rose-500/45'
                                : team.isNightShift
                                ? 'border-indigo-500/35'
                                : 'border-emerald-500/30';

                            const badgeStyle = isOverloaded
                                ? 'bg-rose-500/15 border-rose-500/35 text-rose-300'
                                : team.isNightShift
                                ? 'bg-indigo-500/15 border-indigo-500/35 text-indigo-300'
                                : 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300';

                            const barColor = isOverloaded
                                ? 'bg-rose-500'
                                : team.isNightShift
                                ? 'bg-indigo-500'
                                : 'bg-emerald-500';

                            return (
                                <div
                                    key={team.name}
                                    className={`rounded-2xl bg-[#0e172a] border ${accentBorder} overflow-hidden transition-all`}
                                >
                                    {/* Team Summary Header */}
                                    <button
                                        type="button"
                                        onClick={() => toggleTeam(team.name)}
                                        className="w-full px-5 py-4 flex flex-wrap items-center justify-between gap-4 text-left hover:bg-[#131f38] transition-colors"
                                    >
                                        <div className="flex items-center gap-3 min-w-0">
                                            <div
                                                className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border ${badgeStyle}`}
                                            >
                                                {isOverloaded ? (
                                                    <AlertTriangle size={16} />
                                                ) : team.isNightShift ? (
                                                    <Moon size={16} />
                                                ) : (
                                                    <Sun size={16} />
                                                )}
                                            </div>
                                            <div className="min-w-0">
                                                <div className="flex items-center gap-2.5 flex-wrap">
                                                    <h3 className="text-base font-black text-white tracking-tight">{team.name}</h3>
                                                    <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${badgeStyle}`}>
                                                        {isOverloaded
                                                            ? `Surcharge (${team.workDurationHours.toFixed(1)}h / ${data.dailyDurationLimit}h)`
                                                            : team.isNightShift
                                                            ? `Poste Nuit · ${team.realShiftHours.toFixed(0)}h`
                                                            : `Poste Jour · ${team.realShiftHours.toFixed(0)}h`}
                                                    </span>
                                                    {team.crossesMidnight && (
                                                        <span className="text-[10px] font-semibold text-indigo-300/80 bg-indigo-500/10 px-2 py-0.5 rounded-md border border-indigo-500/20">
                                                            {team.workDurationHours.toFixed(1)}h sur cette journée
                                                        </span>
                                                    )}
                                                </div>
                                                <p className="text-xs text-slate-400 mt-0.5">
                                                    <span className="font-bold text-slate-200">{team.manpower} pers.</span> ·{' '}
                                                    {team.tasks.length} tâche{team.tasks.length > 1 ? 's' : ''} ·{' '}
                                                    <span className="font-mono text-cyan-300 font-semibold">{team.workloadHours.toFixed(1)} H-H</span> ce jour
                                                </p>
                                            </div>
                                        </div>

                                        <div className="flex items-center gap-4">
                                            <div className="text-right hidden sm:block">
                                                <div className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">Durée ce jour</div>
                                                <div className="text-sm font-black text-white font-mono">{team.workDurationHours.toFixed(1)}h</div>
                                            </div>
                                            <div className="w-8 h-8 rounded-lg bg-slate-800/80 border border-slate-700 flex items-center justify-center text-slate-400">
                                                {isCollapsed ? <ChevronDown size={15} /> : <ChevronUp size={15} />}
                                            </div>
                                        </div>
                                    </button>

                                    {/* 24-Hour Visual Timeline Bar (00h -> 24h) */}
                                    <div className="px-5 pb-3.5 pt-1 bg-[#0a1120] border-t border-slate-800/70">
                                        <div className="flex justify-between text-[9px] font-mono text-slate-500 mb-1 select-none">
                                            <span>00:00</span>
                                            <span>06:00</span>
                                            <span>12:00</span>
                                            <span>18:00</span>
                                            <span>24:00</span>
                                        </div>
                                        <div className="relative h-3 rounded-full bg-slate-800/90 overflow-hidden border border-slate-700/50">
                                            {/* Quarter-day guide ticks */}
                                            <div className="absolute inset-y-0 left-1/4 w-px bg-slate-700/60" />
                                            <div className="absolute inset-y-0 left-1/2 w-px bg-slate-700/60" />
                                            <div className="absolute inset-y-0 left-3/4 w-px bg-slate-700/60" />

                                            {team.tasks.map((task, tIdx) => {
                                                const leftPct = Math.max(0, Math.min(100, ((task.startTime.getTime() - dayStartMs) / dayMs) * 100));
                                                const rightPct = Math.max(leftPct, Math.min(100, ((task.endTime.getTime() - dayStartMs) / dayMs) * 100));
                                                const widthPct = Math.max(1.5, rightPct - leftPct);
                                                return (
                                                    <div
                                                        key={`${task.id}-${tIdx}`}
                                                        title={`${task.action} (${fmtTime(task.startTime)} - ${fmtTime(task.endTime)})`}
                                                        className={`absolute top-0.5 bottom-0.5 rounded-full ${barColor}`}
                                                        style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                                                    />
                                                );
                                            })}
                                        </div>
                                    </div>

                                    {/* Detailed Tasks Table (Expanded by Default) */}
                                    {!isCollapsed && (
                                        <div className="border-t border-slate-800/90 overflow-x-auto bg-[#080f1d]">
                                            <table className="w-full text-left border-collapse text-xs">
                                                <thead>
                                                    <tr className="border-b border-slate-800/80 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                                                        <th className="py-2.5 px-4 w-24">OT</th>
                                                        <th className="py-2.5 px-3">Tâche / Action</th>
                                                        <th className="py-2.5 px-3">Équipement</th>
                                                        <th className="py-2.5 px-3 whitespace-nowrap">Horaire Réel</th>
                                                        <th className="py-2.5 px-3 text-right whitespace-nowrap">Durée</th>
                                                        <th className="py-2.5 px-4 text-right whitespace-nowrap">Effectif</th>
                                                    </tr>
                                                </thead>
                                                <tbody className="divide-y divide-slate-800/60">
                                                    {team.tasks.map((task, tIdx) => {
                                                        const win = formatShiftWindow(task, data.date);
                                                        return (
                                                            <tr key={`${task.id}-${tIdx}`} className="hover:bg-slate-800/35 transition-colors">
                                                                <td className="py-2.5 px-4 font-mono text-[11px] font-bold text-blue-300 whitespace-nowrap">
                                                                    {task.ot || '—'}
                                                                </td>
                                                                <td className="py-2.5 px-3 font-semibold text-slate-100">
                                                                    {task.action}
                                                                </td>
                                                                <td className="py-2.5 px-3 text-slate-400">
                                                                    <div className="flex items-center gap-1.5">
                                                                        <Wrench size={11} className="text-slate-500 shrink-0" />
                                                                        <span>{task.equipment || '—'}</span>
                                                                    </div>
                                                                    {task.zone && (
                                                                        <span className="text-[10px] text-slate-500 block mt-0.5">Zone : {task.zone}</span>
                                                                    )}
                                                                </td>
                                                                <td className="py-2.5 px-3 whitespace-nowrap">
                                                                    <div className="inline-flex items-center gap-1.5 font-mono text-[11px] font-bold text-emerald-300">
                                                                        <Clock size={11} className="text-slate-500" />
                                                                        {win.label}
                                                                    </div>
                                                                    {win.note && (
                                                                        <div className="text-[10px] text-indigo-300/80 font-medium mt-0.5">{win.note}</div>
                                                                    )}
                                                                </td>
                                                                <td className="py-2.5 px-3 text-right font-mono whitespace-nowrap">
                                                                    <span className="font-bold text-white">{task.totalDuration.toFixed(1)}h</span>
                                                                    {task.crossesMidnight && (
                                                                        <span className="block text-[10px] text-slate-400">
                                                                            ({task.durationToday.toFixed(1)}h auj.)
                                                                        </span>
                                                                    )}
                                                                </td>
                                                                <td className="py-2.5 px-4 text-right font-mono font-bold text-slate-200 whitespace-nowrap">
                                                                    {task.manpower} pers.
                                                                </td>
                                                            </tr>
                                                        );
                                                    })}
                                                </tbody>
                                            </table>
                                        </div>
                                    )}
                                </div>
                            );
                        })
                    )}
                </main>

                {/* ── FOOTER ── */}
                <footer className="shrink-0 px-6 py-4 bg-[#080e1c] border-t border-slate-800 flex items-center justify-between gap-4">
                    <p className="text-xs text-slate-400">
                        <span className="font-bold text-slate-200">{data.teams.length}</span> équipe{data.teams.length > 1 ? 's' : ''} ·{' '}
                        Pic <span className="font-bold text-emerald-300">{peakSimultaneous} pers.</span> simultanées sur site ·{' '}
                        Total <span className="font-bold text-blue-300">{totalMobilized} pers.</span> mobilisées (jour + nuit)
                    </p>
                    <button
                        onClick={onClose}
                        className="px-6 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-white text-xs font-black uppercase tracking-wider transition-all"
                    >
                        Fermer
                    </button>
                </footer>
            </div>
        </div>
    );
};
