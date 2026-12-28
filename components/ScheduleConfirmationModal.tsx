import React, { useMemo, useState } from 'react';
import type { SchedulingTaskData, WorkCalendar } from '../types';
import type { ShiftBlock } from './MultiShiftModal';
import {
    buildCalendarWorkBlocks,
    formatCalendarSummary,
    getWorkingIntervalsForDate,
    toLocalDateKey,
} from '../services/calendarEngine';
import {
    buildRegularDailyBlocks,
    getAllTeamsForDiscipline,
    getNextAvailableTeamName,
    getRotationTeamCount,
    getTeamBusyIntervals,
} from '../services/teamAvailabilityEngine';

export interface PendingSchedulePayload {
    finalStartDate: string;
    executionMode: '24H' | 'SHIFT';
    maxHours: number;
    workDayStart: string;
    relation: 'FS' | 'SS';
    isCritical: boolean;
    predecessorIds: number[];
    teamAssignments: Record<string, string>;
    customNewTeamNames: Record<string, string>;
    teamTags: Record<string, string[]>;
    calendarIdByTaskId?: Record<number, string>;
    executionModeByTaskId?: Record<number, '24H' | 'SHIFT'>;
    maxHoursByTaskId?: Record<number, number>;
    shiftBlocks?: ShiftBlock[];
    shiftBlocksByTaskId?: Record<number, ShiftBlock[]>;
}

interface ScheduleConfirmationModalProps {
    isOpen: boolean;
    payload: PendingSchedulePayload | null;
    selectedTasks: SchedulingTaskData[];
    allTasks: SchedulingTaskData[];
    scheduledTasks: SchedulingTaskData[];
    activeCalendar: WorkCalendar | null;
    calendars?: WorkCalendar[];
    shutdownEnd?: string;
    onCancel: () => void;
    onConfirm: (disableFutureConfirm: boolean) => void;
}

type TimelineRow =
    | {
        kind: 'work';
        index: number;
        dateLabel: string;
        startHHMM: string;
        endHHMM: string;
        durationH: number;
        cumulativeH: number;
        totalH: number;
        teamName: string;
        note?: string;
    }
    | {
        kind: 'off';
        dateLabel: string;
        reason: string;
    };

interface TaskDryRunSummary {
    task: SchedulingTaskData;
    resolvedTeamName: string;
    isNewTeam: boolean;
    involvedTeams: string[];
    taskCalendar: WorkCalendar | null;
    taskMode: '24H' | 'SHIFT';
    taskMaxHours: number;
    startDate: Date;
    endDate: Date;
    workBlocksCount: number;
    skippedDaysCount: number;
    timelineRows: TimelineRow[];
    overlapHours: number;
}

const fmtDateTime = (d: Date) =>
    d.toLocaleString('fr-FR', {
        weekday: 'short',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
    });

const fmtDayShort = (d: Date) =>
    d.toLocaleDateString('fr-FR', {
        weekday: 'short',
        day: '2-digit',
        month: '2-digit',
    });

const fmtHHMM = (d: Date) =>
    d.toLocaleTimeString('fr-FR', {
        hour: '2-digit',
        minute: '2-digit',
    });

export const ScheduleConfirmationModal: React.FC<ScheduleConfirmationModalProps> = ({
    isOpen,
    payload,
    selectedTasks,
    allTasks,
    scheduledTasks,
    activeCalendar,
    calendars = [],
    shutdownEnd,
    onCancel,
    onConfirm,
}) => {
    const [dontShowAgain, setDontShowAgain] = useState(false);

    const simulation = useMemo(() => {
        if (!isOpen || !payload || selectedTasks.length === 0) return null;

        const baseStart = payload.finalStartDate ? new Date(payload.finalStartDate) : new Date();
        const sortedTasks = [...selectedTasks].sort((a, b) =>
            a.predecessor?.includes(b.id) ? 1 : b.predecessor?.includes(a.id) ? -1 : 0
        );

        // Compute auto-numbered team names for 'Nouvelle Équipe' exactly as SchedulingPage does
        const nextTeamLabelByDisc: Record<string, { label: string; isNew: boolean }> = {};
        Object.entries(payload.teamAssignments).forEach(([disc, rawVal]) => {
            const custom = payload.customNewTeamNames[disc]?.trim();
            if (rawVal === 'Nouvelle Équipe') {
                if (custom) {
                    nextTeamLabelByDisc[disc] = { label: custom, isNew: true };
                } else {
                    const existingTeams = getAllTeamsForDiscipline(scheduledTasks, disc);
                    nextTeamLabelByDisc[disc] = {
                        label: getNextAvailableTeamName(existingTeams, [], disc),
                        isNew: true,
                    };
                }
            } else {
                nextTeamLabelByDisc[disc] = { label: rawVal, isNew: false };
            }
        });

        const excludeIds = new Set(selectedTasks.map(t => t.id));
        const otherScheduledTasks = scheduledTasks.filter(t => !excludeIds.has(t.id));

        let sequentialCursor = new Date(baseStart);
        const internalEndById = new Map<number, Date>();

        const taskSummaries: TaskDryRunSummary[] = sortedTasks.map(task => {
            const disc = task.DISCIPLINE || '';
            const teamMeta = nextTeamLabelByDisc[disc] || { label: 'Équipe 1', isNew: true };
            let maxPredEnd = new Date(0);
            (task.predecessor || []).forEach(pid => {
                const pEnd = internalEndById.get(pid);
                if (pEnd && pEnd.getTime() > maxPredEnd.getTime()) maxPredEnd = pEnd;
            });

            const rawTaskStart = new Date(
                payload.relation === 'SS'
                    ? Math.max(baseStart.getTime(), maxPredEnd.getTime())
                    : Math.max(sequentialCursor.getTime(), maxPredEnd.getTime())
            );

            const perTaskCalId = payload.calendarIdByTaskId?.[task.id];
            const taskCalendar = (perTaskCalId ? calendars.find(c => c.id === perTaskCalId) : null) || activeCalendar;
            const taskMode: '24H' | 'SHIFT' = payload.executionModeByTaskId?.[task.id] || taskCalendar?.mode || payload.executionMode;
            const taskMaxHours = payload.maxHoursByTaskId?.[task.id] ?? (taskMode === 'SHIFT' && taskCalendar?.shiftDurationH ? taskCalendar.shiftDurationH : payload.maxHours);

            const perTaskShifts = payload.shiftBlocksByTaskId?.[task.id] || payload.shiftBlocks;
            let rawBlocks: { startTime: Date; endTime: Date; durationH: number; teamType: string }[] = [];
            let taskStart = rawTaskStart;
            let taskEnd = new Date(rawTaskStart.getTime() + (task.DUREE || 0) * 3600000);

            if (taskMode === '24H' && perTaskShifts && perTaskShifts.length > 0) {
                const valid = perTaskShifts.filter(s => s.shiftIndex > 0);
                rawBlocks = valid.map(s => ({
                    startTime: new Date(s.startTime),
                    endTime: new Date(s.endTime),
                    durationH: s.durationH,
                    teamType: s.teamType || teamMeta.label,
                }));
                if (rawBlocks.length > 0) {
                    taskStart = rawBlocks[0].startTime;
                    taskEnd = rawBlocks[rawBlocks.length - 1].endTime;
                }
            } else if (taskMode === 'SHIFT' && taskCalendar && taskCalendar.mode === 'SHIFT') {
                const { startDate, endDate, blocks } = buildCalendarWorkBlocks(
                    rawTaskStart,
                    task.DUREE || 0,
                    taskCalendar,
                    teamMeta.label,
                    task.EFFECTIF || 1
                );
                taskStart = startDate;
                taskEnd = endDate;
                rawBlocks = blocks.map(b => ({
                    startTime: new Date(b.startTime),
                    endTime: new Date(b.endTime),
                    durationH: b.durationH,
                    teamType: b.teamType,
                }));
            } else if (taskMode === 'SHIFT' && taskMaxHours > 0 && (task.DUREE || 0) > taskMaxHours) {
                const daily = buildRegularDailyBlocks(
                    rawTaskStart,
                    task.DUREE || 0,
                    taskMaxHours,
                    taskCalendar?.dailyIntervals?.[0]?.start || payload.workDayStart || '08:00',
                    teamMeta.label,
                    task.EFFECTIF || 1
                );
                rawBlocks = daily.map(b => ({
                    startTime: new Date(b.startTime),
                    endTime: new Date(b.endTime),
                    durationH: b.durationH,
                    teamType: b.teamType,
                }));
                if (rawBlocks.length > 0) {
                    taskStart = rawBlocks[0].startTime;
                    taskEnd = rawBlocks[rawBlocks.length - 1].endTime;
                }
            } else {
                rawBlocks = [
                    {
                        startTime: taskStart,
                        endTime: taskEnd,
                        durationH: task.DUREE || 0,
                        teamType: teamMeta.label,
                    },
                ];
            }

            internalEndById.set(task.id, taskEnd);
            if (payload.relation === 'FS') {
                sequentialCursor = taskEnd;
            }

            // Build chronological rows (work blocks + skipped non-working days in between)
            const timelineRows: TimelineRow[] = [];
            let skippedDaysCount = 0;

            // Group work blocks by YYYY-MM-DD so we can interleave off-days cleanly
            const blocksByDay = new Map<string, typeof rawBlocks>();
            rawBlocks.forEach(b => {
                const k = toLocalDateKey(b.startTime);
                if (!blocksByDay.has(k)) blocksByDay.set(k, []);
                blocksByDay.get(k)!.push(b);
            });

            const firstDay = new Date(
                Math.min(rawTaskStart.getTime(), taskStart.getTime())
            );
            firstDay.setHours(0, 0, 0, 0);
            const lastDay = new Date(taskEnd.getTime());
            lastDay.setHours(0, 0, 0, 0);

            let cumH = 0;
            let workIdx = 1;
            const totalH = task.DUREE || 0;
            const totalBlocks = rawBlocks.length;

            const dayCursor = new Date(firstDay);
            let safety = 0;
            while (dayCursor.getTime() <= lastDay.getTime() && safety < 400) {
                safety++;
                const dayKey = toLocalDateKey(dayCursor);
                const dayBlocks = blocksByDay.get(dayKey);

                if (dayBlocks && dayBlocks.length > 0) {
                    dayBlocks.forEach(b => {
                        cumH = Math.round((cumH + b.durationH) * 100) / 100;
                        let note: string | undefined;
                        if (taskMode === 'SHIFT' && totalBlocks > 1) {
                            if (workIdx === 1 && b.durationH < (taskCalendar?.shiftDurationH || taskMaxHours)) {
                                note = `Arrêt fin de journée à ${fmtHHMM(b.endTime)} → reprise prochain jour ouvré`;
                            } else if (workIdx === totalBlocks) {
                                note = `Fin de la tâche à ${fmtHHMM(b.endTime)}`;
                            }
                        }
                        timelineRows.push({
                            kind: 'work',
                            index: workIdx++,
                            dateLabel: fmtDayShort(b.startTime),
                            startHHMM: fmtHHMM(b.startTime),
                            endHHMM: b.endTime.getDate() !== b.startTime.getDate() && fmtHHMM(b.endTime) === '00:00'
                                ? '24:00'
                                : fmtHHMM(b.endTime),
                            durationH: b.durationH,
                            cumulativeH: Math.min(totalH, cumH),
                            totalH,
                            teamName: b.teamType,
                            note,
                        });
                    });
                } else if (taskCalendar) {
                    const ivs = getWorkingIntervalsForDate(dayCursor, taskCalendar);
                    if (ivs.length === 0) {
                        skippedDaysCount++;
                        let reason = 'Jour non ouvré (Week-end OFF)';
                        const ex = (taskCalendar.workingExceptions || []).find(e => e.date === dayKey);
                        if (ex && (!ex.intervals || ex.intervals.length === 0)) {
                            reason = `Exception chômée${ex.name ? ` : ${ex.name}` : ''}`;
                        } else if (taskCalendar.holidaysEnabled) {
                            const hol = (taskCalendar.holidays || []).find(h => h.enabled && h.date === dayKey);
                            if (hol) reason = `Jour férié sauté : ${hol.name}`;
                        }
                        timelineRows.push({
                            kind: 'off',
                            dateLabel: fmtDayShort(dayCursor),
                            reason,
                        });
                    }
                }

                dayCursor.setDate(dayCursor.getDate() + 1);
            }

            // Overlap check against existing scheduled tasks on the same team(s)
            const involvedTeams = Array.from(new Set(rawBlocks.map(b => b.teamType)));
            let overlapMs = 0;
            involvedTeams.forEach(tName => {
                const busy = getTeamBusyIntervals(otherScheduledTasks, disc, tName);
                rawBlocks
                    .filter(b => b.teamType === tName)
                    .forEach(b => {
                        const bs = b.startTime.getTime();
                        const be = b.endTime.getTime();
                        busy.forEach(bi => {
                            const os = Math.max(bs, bi.start.getTime());
                            const oe = Math.min(be, bi.end.getTime());
                            if (oe > os) overlapMs += oe - os;
                        });
                    });
            });

            return {
                task,
                resolvedTeamName: involvedTeams[0] || teamMeta.label,
                isNewTeam: teamMeta.isNew && taskMode !== '24H',
                involvedTeams,
                taskCalendar,
                taskMode,
                taskMaxHours,
                startDate: taskStart,
                endDate: taskEnd,
                workBlocksCount: rawBlocks.length,
                skippedDaysCount,
                timelineRows,
                overlapHours: Math.round((overlapMs / 3600000) * 10) / 10,
            };
        });

        const minStart = new Date(Math.min(...taskSummaries.map(s => s.startDate.getTime())));
        const maxEnd = new Date(Math.max(...taskSummaries.map(s => s.endDate.getTime())));
        const totalWorkH = Math.round(selectedTasks.reduce((acc, t) => acc + (t.DUREE || 0), 0) * 100) / 100;
        const totalHH = Math.round(
            selectedTasks.reduce((acc, t) => acc + (t.DUREE || 0) * (t.EFFECTIF || 1), 0) * 10
        ) / 10;
        const totalSkippedDays = taskSummaries.reduce((acc, s) => acc + s.skippedDaysCount, 0);
        const totalOverlapH = Math.round(taskSummaries.reduce((acc, s) => acc + s.overlapHours, 0) * 10) / 10;
        const calendarSpanDays = Math.max(
            0.1,
            Math.round(((maxEnd.getTime() - minStart.getTime()) / (24 * 3600 * 1000)) * 10) / 10
        );

        let overrunHours = 0;
        if (shutdownEnd) {
            const endRef = new Date(shutdownEnd);
            if (!isNaN(endRef.getTime()) && maxEnd.getTime() > endRef.getTime()) {
                overrunHours = Math.round(((maxEnd.getTime() - endRef.getTime()) / 3600000) * 10) / 10;
            }
        }

        const linkedPreds = allTasks.filter(t => payload.predecessorIds.includes(t.id));

        return {
            taskSummaries,
            minStart,
            maxEnd,
            totalWorkH,
            totalHH,
            totalSkippedDays,
            totalOverlapH,
            calendarSpanDays,
            overrunHours,
            linkedPreds,
        };
    }, [isOpen, payload, selectedTasks, allTasks, scheduledTasks, activeCalendar, calendars, shutdownEnd]);

    if (!isOpen || !payload || !simulation) return null;

    return (
        <div
            className="fixed inset-0 z-[80] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
            onClick={e => {
                e.stopPropagation();
                onCancel();
            }}
        >
            <div
                className="w-full max-w-4xl bg-[#091020] border border-emerald-500/30 rounded-3xl shadow-[0_35px_90px_rgba(0,0,0,0.9)] flex flex-col max-h-[90vh] overflow-hidden"
                onClick={e => e.stopPropagation()}
            >
                {/* Header */}
                <div className="px-6 py-4 bg-gradient-to-r from-emerald-500/15 via-slate-900 to-indigo-500/10 border-b border-slate-800 flex items-center justify-between gap-4">
                    <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-2xl bg-emerald-500/20 border border-emerald-500/40 flex items-center justify-center text-lg">
                            🔍
                        </div>
                        <div>
                            <p className="text-[10px] font-black uppercase tracking-[0.2em] text-emerald-400">
                                Simulation avant application
                            </p>
                            <h3 className="text-base sm:text-lg font-black text-white">
                                Aperçu de l&apos;Ordonnancement ({selectedTasks.length} tâche{selectedTasks.length > 1 ? 's' : ''})
                            </h3>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={onCancel}
                        className="w-8 h-8 rounded-xl bg-white/5 hover:bg-white/10 text-slate-400 hover:text-white flex items-center justify-center transition-all"
                        title="Retourner à l'Assistant"
                    >
                        ✕
                    </button>
                </div>

                {/* Body */}
                <div className="p-5 overflow-y-auto space-y-4">
                    {/* 4 Executive KPIs */}
                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                        <div className="rounded-2xl bg-[#0e172a] border border-slate-800 p-3">
                            <p className="text-[10px] font-black uppercase tracking-wider text-slate-400">Volume &amp; Charge</p>
                            <p className="text-base font-black text-white mt-1">
                                {simulation.totalWorkH}h <span className="text-xs font-bold text-emerald-400">· {simulation.totalHH} H-H</span>
                            </p>
                            <p className="text-[11px] text-slate-400 mt-0.5">
                                {selectedTasks.length} tâche{selectedTasks.length > 1 ? 's' : ''} sélectionnée{selectedTasks.length > 1 ? 's' : ''}
                            </p>
                        </div>

                        <div className="rounded-2xl bg-[#0e172a] border border-slate-800 p-3">
                            <p className="text-[10px] font-black uppercase tracking-wider text-slate-400">Fenêtre Réelle</p>
                            <p className="text-xs font-black text-emerald-300 font-mono mt-1">
                                {fmtDateTime(simulation.minStart)}
                            </p>
                            <p className="text-xs font-black text-sky-300 font-mono">
                                → {fmtDateTime(simulation.maxEnd)}
                            </p>
                            <p className="text-[10px] text-slate-500 mt-0.5">
                                Amplitude : {simulation.calendarSpanDays} jour(s) calendaires
                            </p>
                        </div>

                        <div className="rounded-2xl bg-[#0e172a] border border-slate-800 p-3">
                            <p className="text-[10px] font-black uppercase tracking-wider text-slate-400">Calendrier &amp; Régime</p>
                            {new Set(simulation.taskSummaries.map(s => s.taskCalendar?.id || 'default')).size > 1 ? (
                                <>
                                    <p className="text-xs font-black text-emerald-300 mt-1">
                                        🎛️ Calendriers individuels
                                    </p>
                                    <p className="text-[11px] text-slate-400 mt-0.5">
                                        {new Set(simulation.taskSummaries.map(s => s.taskCalendar?.id)).size} calendriers distincts appliqués
                                    </p>
                                </>
                            ) : (
                                <>
                                    <p className="text-xs font-black text-white truncate mt-1" title={simulation.taskSummaries[0]?.taskCalendar?.name || activeCalendar?.name}>
                                        📅 {simulation.taskSummaries[0]?.taskCalendar?.name || activeCalendar?.name || 'Standard'}
                                    </p>
                                    <p className="text-[11px] text-indigo-300 font-semibold mt-0.5 leading-snug">
                                        {simulation.taskSummaries[0]?.taskMode === '24H'
                                            ? `24H Continu · ${getRotationTeamCount(simulation.taskSummaries[0].taskMaxHours)} éq. × ${simulation.taskSummaries[0].taskMaxHours}h`
                                            : (simulation.taskSummaries[0]?.taskCalendar || activeCalendar)
                                                ? formatCalendarSummary((simulation.taskSummaries[0]?.taskCalendar || activeCalendar)!)
                                                : `Journalier · ${payload.maxHours}h/j`}
                                    </p>
                                </>
                            )}
                        </div>

                        <div className="rounded-2xl bg-[#0e172a] border border-slate-800 p-3">
                            <p className="text-[10px] font-black uppercase tracking-wider text-slate-400">Jours Chômés Sautés</p>
                            <p className={`text-base font-black mt-1 ${simulation.totalSkippedDays > 0 ? 'text-amber-300' : 'text-emerald-400'}`}>
                                {simulation.totalSkippedDays > 0 ? `${simulation.totalSkippedDays} jour(s) OFF` : '0 jour OFF'}
                            </p>
                            <p className="text-[11px] text-slate-400 mt-0.5">
                                {simulation.totalSkippedDays > 0 ? 'Week-ends / fériés contournés' : 'Exécution continue sans jour chômé'}
                            </p>
                        </div>
                    </div>

                    {/* Instant Health Checks */}
                    <div className="flex flex-wrap items-center gap-2">
                        {simulation.overrunHours > 0 ? (
                            <span className="px-3 py-1.5 rounded-xl bg-red-500/15 border border-red-500/40 text-red-300 text-xs font-bold">
                                🔴 Attention : dépasse la fin d&apos;arrêt de +{simulation.overrunHours}h
                            </span>
                        ) : (
                            <span className="px-3 py-1.5 rounded-xl bg-emerald-500/12 border border-emerald-500/30 text-emerald-300 text-xs font-bold">
                                🟢 Dans l&apos;horizon d&apos;arrêt
                            </span>
                        )}

                        {simulation.totalOverlapH > 0 ? (
                            <span className="px-3 py-1.5 rounded-xl bg-amber-500/15 border border-amber-500/40 text-amber-300 text-xs font-bold">
                                🟠 Chevauchement équipe existante : {simulation.totalOverlapH}h en simultané
                            </span>
                        ) : (
                            <span className="px-3 py-1.5 rounded-xl bg-emerald-500/12 border border-emerald-500/30 text-emerald-300 text-xs font-bold">
                                🟢 Capacité équipe : aucun conflit horaire
                            </span>
                        )}

                        {simulation.linkedPreds.length > 0 && (
                            <span className="px-3 py-1.5 rounded-xl bg-blue-500/12 border border-blue-500/30 text-blue-300 text-xs font-bold">
                                🔗 {simulation.linkedPreds.length} prédécesseur(s) ({payload.relation})
                            </span>
                        )}

                        {payload.isCritical && (
                            <span className="px-3 py-1.5 rounded-xl bg-amber-500/15 border border-amber-500/35 text-amber-300 text-xs font-bold">
                                ⭐ Événement Clé Critique
                            </span>
                        )}
                    </div>

                    {/* Per-Task Day-by-Day / Shift-by-Shift Breakdown */}
                    <div className="space-y-3">
                        {simulation.taskSummaries.map(summary => (
                            <div
                                key={summary.task.id}
                                className="rounded-2xl bg-[#0c1426] border border-slate-800 overflow-hidden"
                            >
                                <div className="px-4 py-3 bg-white/[0.03] border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
                                    <div>
                                        <div className="flex items-center gap-2 flex-wrap">
                                            <span className="text-xs font-black text-white">
                                                {summary.task['GLOBAL TASKS']}
                                            </span>
                                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-slate-800 text-slate-300">
                                                {summary.task.DISCIPLINE} · {summary.task.EFFECTIF || 1} pers. · {summary.task.DUREE}h
                                            </span>
                                            {summary.taskCalendar && (
                                                <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${summary.taskMode === '24H' ? 'bg-indigo-500/15 border-indigo-500/35 text-indigo-300' : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'}`}>
                                                    📅 {summary.taskCalendar.name}
                                                </span>
                                            )}
                                        </div>
                                        <p className="text-[11px] text-slate-400 font-mono mt-0.5">
                                            {fmtDateTime(summary.startDate)} → {fmtDateTime(summary.endDate)} ({summary.workBlocksCount} créneau{summary.workBlocksCount > 1 ? 'x' : ''})
                                        </p>
                                    </div>

                                    <div className="flex items-center gap-1.5 flex-wrap">
                                        {summary.isNewTeam ? (
                                            <span className="px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 text-[11px] font-black">
                                                ✨ Nouvelle équipe : {summary.resolvedTeamName}
                                            </span>
                                        ) : (
                                            <span className="px-2.5 py-1 rounded-lg bg-sky-500/15 border border-sky-500/35 text-sky-300 text-[11px] font-black">
                                                👥 Équipe(s) : {summary.involvedTeams.join(' / ')}
                                            </span>
                                        )}
                                    </div>
                                </div>

                                {/* Scrollable Day-by-Day Table */}
                                <div className="max-h-60 overflow-y-auto divide-y divide-slate-800/70">
                                    {summary.timelineRows.map((row, idx) =>
                                        row.kind === 'off' ? (
                                            <div
                                                key={`off-${idx}`}
                                                className="px-4 py-2 bg-amber-950/20 flex items-center justify-between text-[11px] text-amber-300/90"
                                            >
                                                <span className="font-mono font-bold">⛔ {row.dateLabel}</span>
                                                <span className="font-semibold">{row.reason}</span>
                                                <span className="text-[10px] uppercase font-black tracking-wider text-amber-400/80">
                                                    0h (Sauté)
                                                </span>
                                            </div>
                                        ) : (
                                            <div
                                                key={`work-${idx}`}
                                                className="px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-xs hover:bg-white/[0.02]"
                                            >
                                                <div className="flex items-center gap-2.5 min-w-[180px]">
                                                    <span className="px-2 py-0.5 rounded-md bg-slate-800 text-slate-300 font-mono text-[10px] font-black">
                                                        #{row.index}
                                                    </span>
                                                    <span className="font-bold text-slate-200 capitalize">{row.dateLabel}</span>
                                                    <span className="font-mono font-black text-emerald-300">
                                                        {row.startHHMM} → {row.endHHMM}
                                                    </span>
                                                </div>

                                                {row.note && (
                                                    <span className="text-[11px] text-slate-400 italic">
                                                        {row.note}
                                                    </span>
                                                )}

                                                <div className="flex items-center gap-2 ml-auto">
                                                    <span className="px-2 py-0.5 rounded-md bg-sky-500/10 border border-sky-500/25 text-sky-300 text-[10px] font-bold">
                                                        {row.teamName}
                                                    </span>
                                                    <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-300 font-mono text-[11px] font-black">
                                                        +{row.durationH}h
                                                    </span>
                                                    <span className="text-[10px] font-mono text-slate-500 w-20 text-right">
                                                        {row.cumulativeH}/{row.totalH}h
                                                    </span>
                                                </div>
                                            </div>
                                        )
                                    )}
                                </div>
                            </div>
                        ))}
                    </div>
                </div>

                {/* Footer with "Don't ask again" + Cancel / Confirm */}
                <div className="px-6 py-4 bg-[#060b16] border-t border-slate-800 flex flex-wrap items-center justify-between gap-3">
                    <label className="flex items-center gap-2.5 cursor-pointer select-none text-xs text-slate-300 hover:text-white">
                        <input
                            type="checkbox"
                            checked={dontShowAgain}
                            onChange={e => setDontShowAgain(e.target.checked)}
                            className="w-4 h-4 rounded border-slate-600 bg-slate-900 text-emerald-500 focus:ring-emerald-500 focus:ring-offset-0"
                        />
                        <span>
                            Ne plus afficher cet aperçu avant d&apos;appliquer{' '}
                            <span className="text-[11px] text-slate-500">(réactivable en bas de l&apos;Assistant)</span>
                        </span>
                    </label>

                    <div className="flex items-center gap-2.5 ml-auto">
                        <button
                            type="button"
                            onClick={onCancel}
                            className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold transition-all"
                        >
                            ← Retour &amp; Modifier
                        </button>
                        <button
                            type="button"
                            onClick={() => onConfirm(dontShowAgain)}
                            className="px-6 py-2.5 rounded-xl text-white text-xs font-black uppercase tracking-wider shadow-lg shadow-emerald-950/50 transition-all hover:scale-[1.02]"
                            style={{ background: 'linear-gradient(135deg, #10b981, #059669)' }}
                        >
                            ✓ Confirmer &amp; Appliquer
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
};

