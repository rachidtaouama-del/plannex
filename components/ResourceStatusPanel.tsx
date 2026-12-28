import React, { useMemo, useState, useRef, useEffect } from 'react';
import {
    Users, Clock, Pencil, Check, X, Search, BarChart3, Sun, Moon,
    AlertTriangle, ListChecks, Calendar, Zap
} from 'lucide-react';
import type { SchedulingTaskData } from '../types';
import { DisciplineAnalysisModal } from './DisciplineAnalysisModal';

interface ResourceStatusPanelProps {
    tasks: SchedulingTaskData[];
    dailyDurationLimit: number;
    setDailyDurationLimit: (value: number) => void;
    shiftStartTime: string;
    setShiftStartTime: (value: string) => void;
    onViewTeamTasks: (team: { name: string; tasks: SchedulingTaskData[] }) => void;
    onRenameTeam: (discipline: string, oldPartialName: string, newPartialName: string) => boolean;
    tagsByTeam: Record<string, string[]>;
    shutdownParams: { shutdownStart: string | Date; shutdownEnd: string | Date } | null;
}

interface ComputedTeamCard {
    key: string;
    discipline: string;
    teamName: string;
    effectif: number;
    totalDurationH: number;
    totalHours: number; // Man-Hours (H-H)
    maxDailyHours: number;
    loadPercentage: number;
    status: 'Surchargé' | 'Actif' | 'Nuit';
    isNightShift: boolean;
    firstStart: Date | null;
    lastEnd: Date | null;
    allScheduledTasks: SchedulingTaskData[];
    tags: string[];
}

const fmtShortDT = (d: Date | null) =>
    d ? d.toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—';

const fmtDateInput = (d: Date) =>
    new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().split('T')[0];

const computeShiftEndPreview = (startTime: string, hours: number): string => {
    const [hStr, mStr] = (startTime || '07:00').split(':');
    const h = parseInt(hStr || '7', 10);
    const m = parseInt(mStr || '0', 10);
    const endH = (h + (hours > 0 ? hours : 12)) % 24;
    return `${String(endH).padStart(2, '0')}:${String(isNaN(m) ? 0 : m).padStart(2, '0')}`;
};

export const ResourceStatusPanel: React.FC<ResourceStatusPanelProps> = ({
    tasks,
    dailyDurationLimit,
    setDailyDurationLimit,
    shiftStartTime,
    setShiftStartTime,
    onViewTeamTasks,
    onRenameTeam,
    tagsByTeam,
    shutdownParams,
}) => {
    const [selectedDiscipline, setSelectedDiscipline] = useState<string>('ALL');
    const [searchTerm, setSearchTerm] = useState('');
    const [filterStartDate, setFilterStartDate] = useState<string>(() =>
        shutdownParams?.shutdownStart ? fmtDateInput(new Date(shutdownParams.shutdownStart)) : ''
    );
    const [filterEndDate, setFilterEndDate] = useState<string>(() =>
        shutdownParams?.shutdownEnd ? fmtDateInput(new Date(shutdownParams.shutdownEnd)) : ''
    );
    const [selectedTag, setSelectedTag] = useState<string>('ALL');
    const [showOverloadedOnly, setShowOverloadedOnly] = useState<boolean>(false);
    const [renamingKey, setRenamingKey] = useState<string | null>(null);
    const [newName, setNewName] = useState('');
    const renameInputRef = useRef<HTMLInputElement>(null);
    const [selectedAnalysisDiscipline, setSelectedAnalysisDiscipline] = useState<string | null>(null);

    useEffect(() => {
        if (shutdownParams?.shutdownStart) setFilterStartDate(fmtDateInput(new Date(shutdownParams.shutdownStart)));
        if (shutdownParams?.shutdownEnd) setFilterEndDate(fmtDateInput(new Date(shutdownParams.shutdownEnd)));
    }, [shutdownParams?.shutdownStart, shutdownParams?.shutdownEnd]);

    const allTags = useMemo(() => {
        const s = new Set<string>();
        Object.values(tagsByTeam || {}).forEach(arr => arr.forEach(tag => s.add(tag)));
        return Array.from(s).sort();
    }, [tagsByTeam]);

    useEffect(() => {
        if (renamingKey && renameInputRef.current) {
            renameInputRef.current.focus();
            renameInputRef.current.select();
        }
    }, [renamingKey]);

    // Build granular per-team records from BOTH regular tasks and 24H shiftAssignments
    const allTeams = useMemo<ComputedTeamCard[]>(() => {
        const grouped: Record<string, { discipline: string; teamName: string; tasks: SchedulingTaskData[] }> = {};

        tasks.forEach(task => {
            if (!task.isScheduled) return;

            if (Array.isArray(task.shiftAssignments) && task.shiftAssignments.length > 0) {
                task.shiftAssignments.forEach(shift => {
                    const tName = String(shift.teamType || '').trim();
                    if (!tName) return;
                    const key = `${task.DISCIPLINE}::${tName}`;
                    if (!grouped[key]) {
                        grouped[key] = { discipline: task.DISCIPLINE, teamName: tName, tasks: [] };
                    }
                    const shiftStart = shift.startTime
                        ? (shift.startTime instanceof Date ? shift.startTime : new Date(shift.startTime))
                        : new Date((shift as any).start);
                    const shiftEnd = shift.endTime
                        ? (shift.endTime instanceof Date ? shift.endTime : new Date(shift.endTime))
                        : new Date((shift as any).end);
                    const mp = shift.manpower || task.EFFECTIF || 1;
                    const dur = shift.durationH || Math.max(0, (shiftEnd.getTime() - shiftStart.getTime()) / 3600000);
                    grouped[key].tasks.push({
                        ...task,
                        "TYPE D'EQUIPE": tName,
                        'START DATE': shiftStart,
                        'END DATE': shiftEnd,
                        DUREE: dur,
                        EFFECTIF: mp,
                        'Heures-Homme': dur * mp,
                        'GLOBAL TASKS': `${task['GLOBAL TASKS']} [S${shift.shiftIndex}]`,
                    });
                });
                return;
            }

            if (task["TYPE D'EQUIPE"]) {
                const tName = String(task["TYPE D'EQUIPE"]).trim();
                const key = `${task.DISCIPLINE}::${tName}`;
                if (!grouped[key]) {
                    grouped[key] = { discipline: task.DISCIPLINE, teamName: tName, tasks: [] };
                }
                const mp = task.EFFECTIF || 1;
                const dur = task.DUREE || 0;
                const hh = Number(task['Heures-Homme']) > 0 ? Number(task['Heures-Homme']) : dur * mp;
                grouped[key].tasks.push({
                    ...task,
                    'Heures-Homme': hh,
                });
            }
        });

        const limit = dailyDurationLimit > 0 ? dailyDurationLimit : 12;

        return Object.entries(grouped).map(([key, item]) => {
            const sorted = [...item.tasks].sort(
                (a, b) => (a['START DATE'] ? new Date(a['START DATE']).getTime() : 0) - (b['START DATE'] ? new Date(b['START DATE']).getTime() : 0)
            );
            const effectif = Math.max(1, ...sorted.map(t => t.EFFECTIF || 1));
            const totalDurationH = sorted.reduce((s, t) => s + (t.DUREE || 0), 0);
            const totalHours = sorted.reduce((s, t) => {
                const hh = Number(t['Heures-Homme']);
                return s + (hh > 0 ? hh : (t.DUREE || 0) * (t.EFFECTIF || 1));
            }, 0);

            // Compute max hours worked in a single calendar day
            const dailyMap: Record<string, number> = {};
            let nightCount = 0;
            sorted.forEach(t => {
                if (!t['START DATE'] || !t['END DATE']) return;
                const st = new Date(t['START DATE']);
                const en = new Date(t['END DATE']);
                if (st.getHours() >= 18 || st.getHours() < 5) nightCount++;
                let cur = new Date(st);
                while (cur < en) {
                    const dayKey = cur.toISOString().split('T')[0];
                    const endOfDay = new Date(cur);
                    endOfDay.setHours(23, 59, 59, 999);
                    const segEnd = Math.min(en.getTime(), endOfDay.getTime() + 1);
                    const segStart = Math.max(st.getTime(), cur.getTime());
                    if (segEnd > segStart) {
                        dailyMap[dayKey] = (dailyMap[dayKey] || 0) + (segEnd - segStart) / 3600000;
                    }
                    cur.setDate(cur.getDate() + 1);
                    cur.setHours(0, 0, 0, 0);
                }
            });

            const maxDailyHours = Math.max(0, ...Object.values(dailyMap));
            const loadPercentage = limit > 0 ? Math.round((maxDailyHours / limit) * 100) : 0;
            const isOverloaded = dailyDurationLimit > 0 && maxDailyHours > dailyDurationLimit + 0.1;
            const isNightShift = nightCount > 0 && nightCount >= sorted.length / 2;

            const status: ComputedTeamCard['status'] = isOverloaded ? 'Surchargé' : isNightShift ? 'Nuit' : 'Actif';
            const firstStart = sorted[0]?.['START DATE'] ? new Date(sorted[0]['START DATE']) : null;
            const lastEnd = sorted.reduce<Date | null>((maxD, t) => {
                if (!t['END DATE']) return maxD;
                const d = new Date(t['END DATE']);
                return !maxD || d > maxD ? d : maxD;
            }, null);

            const legacyKey = `${item.discipline} ${item.teamName}`;
            return {
                key,
                discipline: item.discipline,
                teamName: item.teamName,
                effectif,
                totalDurationH,
                totalHours,
                maxDailyHours,
                loadPercentage,
                status,
                isNightShift,
                firstStart,
                lastEnd,
                allScheduledTasks: sorted,
                tags: tagsByTeam[legacyKey] || [],
            };
        }).sort((a, b) => a.discipline.localeCompare(b.discipline) || a.teamName.localeCompare(b.teamName));
    }, [tasks, dailyDurationLimit, tagsByTeam]);

    const disciplines = useMemo(
        () => Array.from(new Set(allTeams.map(t => t.discipline))).sort(),
        [allTeams]
    );

    const filteredTeams = useMemo(() => {
        const q = searchTerm.trim().toLowerCase();
        const startTs = filterStartDate ? new Date(`${filterStartDate}T00:00:00`).getTime() : null;
        const endTs = filterEndDate ? new Date(`${filterEndDate}T23:59:59`).getTime() : null;

        return allTeams.filter(t => {
            if (selectedDiscipline !== 'ALL' && t.discipline !== selectedDiscipline) return false;
            if (showOverloadedOnly && t.status !== 'Surchargé') return false;
            if (selectedTag !== 'ALL' && !t.tags.includes(selectedTag)) return false;
            if (q && !t.teamName.toLowerCase().includes(q) && !t.discipline.toLowerCase().includes(q)) return false;
            if (startTs !== null && t.lastEnd && t.lastEnd.getTime() < startTs) return false;
            if (endTs !== null && t.firstStart && t.firstStart.getTime() > endTs) return false;
            return true;
        });
    }, [allTeams, selectedDiscipline, searchTerm, showOverloadedOnly, selectedTag, filterStartDate, filterEndDate]);

    const groupedByDiscipline = useMemo(() => {
        const map = new Map<string, ComputedTeamCard[]>();
        filteredTeams.forEach(t => {
            if (!map.has(t.discipline)) map.set(t.discipline, []);
            map.get(t.discipline)!.push(t);
        });
        return Array.from(map.entries());
    }, [filteredTeams]);

    const globalTotals = useMemo(() => {
        const teamsCount = filteredTeams.length;
        const totalPax = filteredTeams.reduce((s, t) => s + t.effectif, 0);
        const totalHH = filteredTeams.reduce((s, t) => s + t.totalHours, 0);
        const totalDur = filteredTeams.reduce((s, t) => s + t.totalDurationH, 0);
        return { teamsCount, totalPax, totalHH, totalDur };
    }, [filteredTeams]);

    const handleStartRename = (team: ComputedTeamCard) => {
        setRenamingKey(team.key);
        setNewName(team.teamName);
    };

    const handleConfirmRename = (team: ComputedTeamCard) => {
        const trimmed = newName.trim();
        if (trimmed && trimmed !== team.teamName) {
            const ok = onRenameTeam(team.discipline, team.teamName, trimmed);
            if (ok) {
                setRenamingKey(null);
            }
        } else {
            setRenamingKey(null);
        }
    };

    const analysisTeams = useMemo(
        () => (selectedAnalysisDiscipline ? allTeams.filter(t => t.discipline === selectedAnalysisDiscipline) : []),
        [allTeams, selectedAnalysisDiscipline]
    );

    return (
        <div className="w-full space-y-6">
            {/* Global KPIs Strip */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="rounded-2xl bg-[#0e172a] border border-slate-800 p-4 flex items-center gap-3.5 border-l-4 border-l-blue-500">
                    <div className="w-10 h-10 rounded-xl bg-blue-500/15 border border-blue-500/30 text-blue-400 flex items-center justify-center shrink-0">
                        <Users size={18} />
                    </div>
                    <div>
                        <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Équipes Actives</p>
                        <p className="text-2xl font-black text-white tabular-nums">{globalTotals.teamsCount}</p>
                    </div>
                </div>
                <div className="rounded-2xl bg-[#0e172a] border border-slate-800 p-4 flex items-center gap-3.5 border-l-4 border-l-emerald-500">
                    <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 flex items-center justify-center shrink-0">
                        <Users size={18} />
                    </div>
                    <div>
                        <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Effectif Total</p>
                        <p className="text-2xl font-black text-emerald-300 tabular-nums">
                            {globalTotals.totalPax} <span className="text-xs font-bold text-slate-400">pers.</span>
                        </p>
                    </div>
                </div>
                <div className="rounded-2xl bg-[#0e172a] border border-slate-800 p-4 flex items-center gap-3.5 border-l-4 border-l-cyan-500">
                    <div className="w-10 h-10 rounded-xl bg-cyan-500/15 border border-cyan-500/30 text-cyan-400 flex items-center justify-center shrink-0">
                        <Zap size={18} />
                    </div>
                    <div>
                        <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Charge Cumulée</p>
                        <p className="text-2xl font-black text-cyan-300 tabular-nums">
                            {globalTotals.totalHH.toFixed(1)} <span className="text-xs font-bold text-slate-400">H-H</span>
                        </p>
                    </div>
                </div>
                <div className="rounded-2xl bg-[#0e172a] border border-slate-800 p-4 flex items-center gap-3.5 border-l-4 border-l-amber-500">
                    <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-400 flex items-center justify-center shrink-0">
                        <Clock size={18} />
                    </div>
                    <div>
                        <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Durée Planifiée</p>
                        <p className="text-2xl font-black text-amber-300 tabular-nums">
                            {globalTotals.totalDur.toFixed(1)} <span className="text-xs font-bold text-slate-400">H</span>
                        </p>
                    </div>
                </div>
            </div>

            {/* Filter Bar: Horizon + Search + Disciplines + Tags + Overload */}
            <div className="rounded-2xl bg-[#0e172a] border border-slate-800 p-4 space-y-3">
                <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
                    <div className="relative flex-1 max-w-md">
                        <Search size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-500" />
                        <input
                            type="text"
                            value={searchTerm}
                            onChange={e => setSearchTerm(e.target.value)}
                            placeholder="Rechercher une équipe (ex: EX 1, FM 2) ou discipline..."
                            className="w-full bg-[#080f1f] border border-slate-800 focus:border-blue-500/60 rounded-xl pl-9 pr-4 py-2 text-xs text-white placeholder-slate-500 focus:outline-none"
                        />
                    </div>

                    <div className="flex items-center gap-2.5 flex-wrap">
                        <div className="flex items-center gap-1.5">
                            <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">Horizon</span>
                            <input
                                type="date"
                                value={filterStartDate}
                                onChange={e => setFilterStartDate(e.target.value)}
                                className="bg-[#080f1f] border border-slate-800 focus:border-blue-500/60 rounded-xl px-2.5 py-1.5 text-xs font-mono text-slate-200 focus:outline-none [color-scheme:dark]"
                            />
                            <span className="text-slate-600 text-xs">→</span>
                            <input
                                type="date"
                                value={filterEndDate}
                                onChange={e => setFilterEndDate(e.target.value)}
                                className="bg-[#080f1f] border border-slate-800 focus:border-blue-500/60 rounded-xl px-2.5 py-1.5 text-xs font-mono text-slate-200 focus:outline-none [color-scheme:dark]"
                            />
                        </div>

                        {allTags.length > 0 && (
                            <select
                                value={selectedTag}
                                onChange={e => setSelectedTag(e.target.value)}
                                className="bg-[#080f1f] border border-slate-800 rounded-xl px-3 py-1.5 text-xs font-bold text-slate-300 focus:outline-none"
                            >
                                <option value="ALL">Tous les Tags</option>
                                {allTags.map(tag => (
                                    <option key={tag} value={tag}>{tag}</option>
                                ))}
                            </select>
                        )}

                        <button
                            type="button"
                            onClick={() => setShowOverloadedOnly(v => !v)}
                            className={`px-3 py-1.5 rounded-xl text-xs font-bold border flex items-center gap-1.5 transition-all ${
                                showOverloadedOnly
                                    ? 'bg-rose-500/20 border-rose-500/50 text-rose-300'
                                    : 'bg-[#080f1f] border-slate-800 text-slate-400 hover:text-white'
                            }`}
                        >
                            <AlertTriangle size={13} />
                            Surcharges
                        </button>
                    </div>
                </div>

                {/* Discipline Filter Pills */}
                <div className="flex items-center gap-1.5 flex-wrap pt-2 border-t border-slate-800/70">
                    <button
                        onClick={() => setSelectedDiscipline('ALL')}
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all border ${
                            selectedDiscipline === 'ALL'
                                ? 'bg-blue-500/20 border-blue-500/50 text-blue-300'
                                : 'bg-[#080f1f] border-slate-800 text-slate-400 hover:text-white'
                        }`}
                    >
                        Toutes ({allTeams.length})
                    </button>
                    {disciplines.map(d => {
                        const count = allTeams.filter(t => t.discipline === d).length;
                        return (
                            <button
                                key={d}
                                onClick={() => setSelectedDiscipline(d)}
                                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all border ${
                                    selectedDiscipline === d
                                        ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300'
                                        : 'bg-[#080f1f] border-slate-800 text-slate-400 hover:text-white'
                                }`}
                            >
                                {d} ({count})
                            </button>
                        );
                    })}
                </div>
            </div>

            {/* Empty State */}
            {groupedByDiscipline.length === 0 ? (
                <div className="rounded-3xl bg-[#0e172a] border border-slate-800 py-20 text-center">
                    <Users size={32} className="mx-auto text-slate-600 mb-3" />
                    <p className="text-sm font-black text-white mb-1">Aucune équipe planifiée</p>
                    <p className="text-xs text-slate-400">
                        Ordonnancez des tâches dans l'onglet « Tâches &amp; Ordonnancement » pour voir apparaître vos équipes ici.
                    </p>
                </div>
            ) : (
                <div className="space-y-6">
                    {groupedByDiscipline.map(([discipline, teams]) => {
                        const discPax = teams.reduce((s, t) => s + t.effectif, 0);
                        const discHH = teams.reduce((s, t) => s + t.totalHours, 0);

                        return (
                            <section key={discipline} className="rounded-3xl bg-[#0b1220] border border-slate-800/90 overflow-hidden">
                                {/* Discipline Section Header */}
                                <div className="px-6 py-4 bg-[#080e1c] border-b border-slate-800 flex flex-wrap items-center justify-between gap-4">
                                    <div className="flex items-center gap-3">
                                        <span className="w-2.5 h-2.5 rounded-full bg-emerald-400" />
                                        <h3 className="text-base font-black text-white uppercase tracking-wide">{discipline}</h3>
                                        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-slate-800 text-slate-300 border border-slate-700">
                                            {teams.length} équipe{teams.length > 1 ? 's' : ''}
                                        </span>
                                        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/10 text-emerald-300 border border-emerald-500/25">
                                            {discPax} pers.
                                        </span>
                                        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-cyan-500/10 text-cyan-300 border border-cyan-500/25 font-mono">
                                            {discHH.toFixed(1)} H-H
                                        </span>
                                    </div>

                                    <button
                                        onClick={() => setSelectedAnalysisDiscipline(discipline)}
                                        className="px-3.5 py-2 rounded-xl bg-blue-500/15 hover:bg-blue-500/25 border border-blue-500/30 text-blue-300 text-xs font-bold flex items-center gap-2 transition-all"
                                    >
                                        <BarChart3 size={14} /> Analyser la discipline
                                    </button>
                                </div>

                                {/* Team Cards Grid */}
                                <div className="p-5 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-4">
                                    {teams.map(team => {
                                        const isEditing = renamingKey === team.key;
                                        const isOver = team.status === 'Surchargé';
                                        const isNight = team.status === 'Nuit';

                                        const badgeCls = isOver
                                            ? 'bg-rose-500/15 border-rose-500/35 text-rose-300'
                                            : isNight
                                            ? 'bg-indigo-500/15 border-indigo-500/35 text-indigo-300'
                                            : 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300';

                                        return (
                                            <div
                                                key={team.key}
                                                className="rounded-2xl bg-[#0e172a] hover:bg-[#121e36] border border-slate-800 hover:border-slate-700 p-4 flex flex-col gap-3.5 transition-all"
                                            >
                                                {/* Team Name + Rename Inline + Status Badge */}
                                                <div className="flex items-start justify-between gap-2">
                                                    {isEditing ? (
                                                        <div className="flex items-center gap-1.5 flex-1">
                                                            <input
                                                                ref={renameInputRef}
                                                                type="text"
                                                                value={newName}
                                                                onChange={e => setNewName(e.target.value)}
                                                                onKeyDown={e => {
                                                                    if (e.key === 'Enter') handleConfirmRename(team);
                                                                    if (e.key === 'Escape') setRenamingKey(null);
                                                                }}
                                                                placeholder="Nom de l'équipe..."
                                                                className="flex-1 min-w-0 bg-[#080f1f] border border-emerald-500 rounded-lg px-2.5 py-1.5 text-sm font-bold text-white focus:outline-none"
                                                            />
                                                            <button
                                                                type="button"
                                                                onClick={() => handleConfirmRename(team)}
                                                                title="Valider le nouveau nom"
                                                                className="w-8 h-8 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 flex items-center justify-center shrink-0"
                                                            >
                                                                <Check size={14} strokeWidth={3} />
                                                            </button>
                                                            <button
                                                                type="button"
                                                                onClick={() => setRenamingKey(null)}
                                                                title="Annuler"
                                                                className="w-8 h-8 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center justify-center shrink-0"
                                                            >
                                                                <X size={14} />
                                                            </button>
                                                        </div>
                                                    ) : (
                                                        <>
                                                            <div className="min-w-0">
                                                                <div className="flex items-center gap-2">
                                                                    <h4 className="text-base font-black text-white truncate">{team.teamName}</h4>
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => handleStartRename(team)}
                                                                        title="Renommer cette équipe"
                                                                        className="p-1.5 rounded-lg text-slate-500 hover:text-emerald-300 hover:bg-emerald-500/15 transition-all"
                                                                    >
                                                                        <Pencil size={13} />
                                                                    </button>
                                                                </div>
                                                                <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                                                                    {team.discipline}
                                                                </span>
                                                            </div>
                                                            <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold border shrink-0 ${badgeCls}`}>
                                                                {isOver ? <AlertTriangle size={11} /> : isNight ? <Moon size={11} /> : <Sun size={11} />}
                                                                {isOver ? 'Surcharge' : isNight ? 'Nuit' : 'Jour'}
                                                            </span>
                                                        </>
                                                    )}
                                                </div>

                                                {/* 3 Real Metrics */}
                                                <div className="grid grid-cols-3 gap-2">
                                                    <div className="rounded-xl bg-[#080f1f] border border-slate-800/90 px-2.5 py-2 text-center">
                                                        <div className="text-sm font-black text-white tabular-nums">{team.effectif}</div>
                                                        <div className="text-[9px] font-bold text-slate-400 uppercase">Pers.</div>
                                                    </div>
                                                    <div className="rounded-xl bg-[#080f1f] border border-slate-800/90 px-2.5 py-2 text-center">
                                                        <div className="text-sm font-black text-cyan-300 tabular-nums">{team.totalHours.toFixed(0)}</div>
                                                        <div className="text-[9px] font-bold text-slate-400 uppercase">H-H</div>
                                                    </div>
                                                    <div className="rounded-xl bg-[#080f1f] border border-slate-800/90 px-2.5 py-2 text-center">
                                                        <div className="text-sm font-black text-amber-300 tabular-nums">{team.totalDurationH.toFixed(0)}h</div>
                                                        <div className="text-[9px] font-bold text-slate-400 uppercase">Durée</div>
                                                    </div>
                                                </div>

                                                {/* Time Window */}
                                                <div className="rounded-xl bg-[#080f1f] border border-slate-800/80 px-3 py-2 flex items-center justify-between text-[11px] font-mono">
                                                    <span className="flex items-center gap-1.5 text-emerald-300">
                                                        <Calendar size={11} className="text-slate-500" />
                                                        {fmtShortDT(team.firstStart)}
                                                    </span>
                                                    <span className="text-slate-600">→</span>
                                                    <span className="text-blue-300">{fmtShortDT(team.lastEnd)}</span>
                                                </div>

                                                {/* View Tasks Button */}
                                                <button
                                                    type="button"
                                                    onClick={() => onViewTeamTasks({ name: team.teamName, tasks: team.allScheduledTasks })}
                                                    className="mt-auto w-full py-2.5 px-3 rounded-xl bg-slate-800/90 hover:bg-blue-600 text-slate-200 hover:text-white border border-slate-700/80 hover:border-blue-500 text-xs font-bold flex items-center justify-center gap-2 transition-all"
                                                >
                                                    <ListChecks size={14} />
                                                    <span>Voir les tâches ({team.allScheduledTasks.length})</span>
                                                </button>
                                            </div>
                                        );
                                    })}
                                </div>
                            </section>
                        );
                    })}
                </div>
            )}

            {/* Discipline Analysis Modal */}
            {selectedAnalysisDiscipline && (
                <DisciplineAnalysisModal
                    isOpen={true}
                    onClose={() => setSelectedAnalysisDiscipline(null)}
                    discipline={selectedAnalysisDiscipline}
                    teams={analysisTeams}
                    dailyDurationLimit={dailyDurationLimit > 0 ? dailyDurationLimit : 12}
                />
            )}
        </div>
    );
};
