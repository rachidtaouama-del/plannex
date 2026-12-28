/**
 * MultiShiftModal — confirms multi-team 24H alternating rotation for 1 OR MULTIPLE selected tasks.
 *
 * Supports:
 *   - Single task AND Multi-task batches (PARALLÈLE SS & SÉRIE FS)
 *   - Virtual cascading reservation: in Parallel (SS), Task 2 sees Task 1's teams as occupied and
 *     automatically allocates fresh pairs; in Series (FS), Task 2 sees Task 1's teams as free after
 *     rest and automatically reuses the same alternating pair!
 *   - Live inter-task conflict checking when editing any task tab
 *   - Full planner evidence per slot (previous task + rest hours, next task, per-shift pills, history)
 *   - Inline slot renaming with automatic propagation + AllTeamsStatusModal integration
 */

import React, { useMemo, useState, useEffect } from 'react';
import type { SchedulingTaskData } from '../types';
import { AllTeamsStatusModal } from './AllTeamsStatusModal';
import {
    buildContinuous24HBlocks,
    checkTeamAvailabilityForBlocks,
    getAllTeamsForDiscipline,
    getNextAvailableTeamName,
    getRotationTeamCount,
    type BusyInterval,
    type TeamSlotAvailability,
} from '../services/teamAvailabilityEngine';

export interface ShiftBlock {
    shiftIndex: number;
    slotIndex?: number;
    teamType: string;
    startTime: Date;
    endTime: Date;
    durationH: number;
    manpower: number;
}

export interface MultiShiftTaskInput {
    taskId: number;
    taskName: string;
    discipline: string;
    taskDuration: number;
    taskManpower: number;
    taskStartDate: Date;
}

interface MultiShiftModalProps {
    isOpen: boolean;
    onClose: () => void;
    /** Multi-task batch (preferred) */
    tasks?: MultiShiftTaskInput[];
    relation?: 'FS' | 'SS';
    /** Legacy single-task props (fallback if `tasks` omitted) */
    taskName?: string;
    taskDuration?: number;
    taskManpower?: number;
    discipline?: string;
    taskStartDate?: Date;
    /** Shift params */
    shiftDuration: number;
    shiftStartTime: string;
    existingTeams?: string[];
    scheduledTasks?: SchedulingTaskData[];
    excludeTaskIds?: number[];
    shutdownStart?: string;
    shutdownEnd?: string;
    onApplyMultiShift: (shiftsByTaskId: Record<number, ShiftBlock[]>) => void;
    onKeepSingleTeam: () => void;
}

const fmtDT = (d: Date) =>
    d.toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

const COLORS = [
    'bg-indigo-500/20 border-indigo-500/40 text-indigo-300',
    'bg-emerald-500/20 border-emerald-500/40 text-emerald-300',
    'bg-amber-500/20 border-amber-500/40 text-amber-300',
    'bg-pink-500/20 border-pink-500/40 text-pink-300',
    'bg-cyan-500/20 border-cyan-500/40 text-cyan-300',
];

function teamColor(teamName: string, allTeams: string[]) {
    const idx = allTeams.indexOf(teamName) % COLORS.length;
    return COLORS[Math.max(0, idx)];
}

/** Build a synthetic SchedulingTaskData representing an in-progress batch task for live inter-task conflict checking */
function makeVirtualTask(input: MultiShiftTaskInput, taskBlocks: ShiftBlock[]): SchedulingTaskData {
    const start = taskBlocks.length > 0 ? taskBlocks[0].startTime : input.taskStartDate;
    const end = taskBlocks.length > 0 ? taskBlocks[taskBlocks.length - 1].endTime : new Date(input.taskStartDate.getTime() + input.taskDuration * 3_600_000);
    return {
        id: -100000 - input.taskId, // negative synthetic id so it is never excluded by excludeTaskIds
        'GLOBAL TASKS': input.taskName,
        DISCIPLINE: input.discipline,
        DUREE: input.taskDuration,
        EFFECTIF: input.taskManpower,
        'Heures-Homme': input.taskDuration * input.taskManpower,
        isScheduled: true,
        'START DATE': start,
        'END DATE': end,
        "TYPE D'EQUIPE": taskBlocks[0]?.teamType || '',
        'EQUIPE NUMBER': 0,
        'MAX HOUR': 12,
        isKeyEvent: false,
        predecessor: [],
        mode: '24H',
        shiftAssignments: taskBlocks,
    } as SchedulingTaskData;
}

export const MultiShiftModal: React.FC<MultiShiftModalProps> = ({
    isOpen,
    onClose,
    tasks: tasksProp,
    relation = 'FS',
    taskName = '',
    taskDuration = 0,
    taskManpower = 1,
    discipline = '',
    taskStartDate = new Date(),
    shiftDuration,
    scheduledTasks = [],
    excludeTaskIds = [],
    shutdownStart,
    shutdownEnd,
    onApplyMultiShift,
    onKeepSingleTeam,
}) => {
    // Normalize single vs multi-task input
    const taskInputs = useMemo<MultiShiftTaskInput[]>(() => {
        if (tasksProp && tasksProp.length > 0) return tasksProp;
        if (taskDuration > 0) {
            return [{
                taskId: 0,
                taskName,
                discipline,
                taskDuration,
                taskManpower,
                taskStartDate,
            }];
        }
        return [];
    }, [tasksProp, taskName, discipline, taskDuration, taskManpower, taskStartDate]);

    const excludeSet = useMemo(() => new Set(excludeTaskIds), [excludeTaskIds]);
    const rawSlotCount = useMemo(() => getRotationTeamCount(shiftDuration), [shiftDuration]);

    const [activeTaskIdx, setActiveTaskIdx] = useState(0);
    const [slotTeamsByTask, setSlotTeamsByTask] = useState<Record<number, string[]>>({});
    const [blocksByTask, setBlocksByTask] = useState<Record<number, ShiftBlock[]>>({});
    const [editingIdx, setEditingIdx] = useState<number | null>(null);
    const [editValue, setEditValue] = useState('');
    const [editingSlotIdx, setEditingSlotIdx] = useState<number | null>(null);
    const [slotEditValue, setSlotEditValue] = useState('');
    const [syncBySlot, setSyncBySlot] = useState(true);
    const [isLocalTeamsModalOpen, setIsLocalTeamsModalOpen] = useState(false);
    const [historyModalTeam, setHistoryModalTeam] = useState<{ teamName: string; intervals: BusyInterval[] } | null>(null);

    // ── Smart Cascading Initialization (respects both SS parallel & FS series!) ──
    useEffect(() => {
        if (!isOpen || taskInputs.length === 0) return;

        const nextSlotsMap: Record<number, string[]> = {};
        const nextBlocksMap: Record<number, ShiftBlock[]> = {};
        // Virtual schedule accumulates tasks assigned earlier in the batch so Task 2 sees Task 1's reservations
        const virtualScheduled: SchedulingTaskData[] = [...scheduledTasks];
        // Track all newly minted team names per discipline so parallel tasks never duplicate Équipe A / B
        const mintedByDiscipline: Record<string, string[]> = {};

        taskInputs.forEach(tInput => {
            const placeholderSlots = Array.from({ length: rawSlotCount }, (_, i) => `__SLOT_${i}__`);
            const skeleton = buildContinuous24HBlocks(
                tInput.taskStartDate,
                tInput.taskDuration,
                shiftDuration,
                tInput.taskManpower,
                placeholderSlots
            );
            const activeSlots = Math.min(rawSlotCount, Math.max(1, skeleton.length));
            const existingInDisc = getAllTeamsForDiscipline(virtualScheduled, tInput.discipline);
            if (!mintedByDiscipline[tInput.discipline]) mintedByDiscipline[tInput.discipline] = [];

            const chosenSlots: string[] = [];
            for (let sIdx = 0; sIdx < activeSlots; sIdx++) {
                const slotBlocks = skeleton.filter(b => b.slotIndex === sIdx);
                const avails = existingInDisc.map(team =>
                    checkTeamAvailabilityForBlocks(
                        virtualScheduled,
                        tInput.discipline,
                        team,
                        slotBlocks,
                        tInput.taskManpower,
                        excludeSet,
                        shiftDuration
                    )
                );
                // Prefer 100% free existing team (including 24h rest quota) with matching manpower, not already taken by an earlier slot on this task
                const bestFree = avails.find(
                    a => a.status === 'free' && a.manpowerMatch && !chosenSlots.includes(a.teamType)
                );
                if (bestFree) {
                    chosenSlots.push(bestFree.teamType);
                } else {
                    const freshName = getNextAvailableTeamName(
                        [...existingInDisc, ...mintedByDiscipline[tInput.discipline]],
                        chosenSlots,
                        tInput.discipline
                    );
                    chosenSlots.push(freshName);
                    mintedByDiscipline[tInput.discipline].push(freshName);
                }
            }

            const finalBlocks = buildContinuous24HBlocks(
                tInput.taskStartDate,
                tInput.taskDuration,
                shiftDuration,
                tInput.taskManpower,
                chosenSlots
            );
            nextSlotsMap[tInput.taskId] = chosenSlots;
            nextBlocksMap[tInput.taskId] = finalBlocks;

            // Add virtual task so subsequent parallel/series tasks in this batch see these exact shifts!
            virtualScheduled.push(makeVirtualTask(tInput, finalBlocks));
        });

        setSlotTeamsByTask(nextSlotsMap);
        setBlocksByTask(nextBlocksMap);
        setActiveTaskIdx(0);
        setEditingIdx(null);
        setEditingSlotIdx(null);
        setSyncBySlot(true);
    }, [isOpen, taskInputs, scheduledTasks, excludeSet, shiftDuration, rawSlotCount]);

    const currentInput = taskInputs[activeTaskIdx] || taskInputs[0];

    // Live effective schedule for the currently active task = real scheduledTasks + virtual tasks of ALL OTHER batch tasks
    const effectiveScheduledForActive = useMemo(() => {
        if (!currentInput) return scheduledTasks;
        const others: SchedulingTaskData[] = [];
        taskInputs.forEach(tInput => {
            if (tInput.taskId === currentInput.taskId) return;
            const b = blocksByTask[tInput.taskId];
            if (b && b.length > 0) {
                others.push(makeVirtualTask(tInput, b));
            }
        });
        return [...scheduledTasks, ...others];
    }, [scheduledTasks, taskInputs, currentInput, blocksByTask]);

    // All existing teams for current task's discipline (real + newly named in other batch tasks)
    const allExistingTeamsForCurrent = useMemo(() => {
        if (!currentInput) return [];
        return getAllTeamsForDiscipline(effectiveScheduledForActive, currentInput.discipline);
    }, [effectiveScheduledForActive, currentInput]);

    const currentBlocks = currentInput ? (blocksByTask[currentInput.taskId] || []) : [];
    const currentSlotTeams = currentInput ? (slotTeamsByTask[currentInput.taskId] || []) : [];
    const currentActiveSlotCount = currentSlotTeams.length;

    const currentBlocksBySlot = useMemo(() => {
        return Array.from({ length: currentActiveSlotCount }, (_, slotIdx) =>
            currentBlocks.filter(b => b.slotIndex === slotIdx)
        );
    }, [currentActiveSlotCount, currentBlocks]);

    // Per-slot availability for the active task (including real-time conflicts with OTHER batch tasks!)
    const currentSlotAvailabilities = useMemo((): TeamSlotAvailability[][] => {
        if (!currentInput) return [];
        return Array.from({ length: currentActiveSlotCount }, (_, slotIdx) => {
            const slotBlocks = currentBlocksBySlot[slotIdx] || [];
            const list = allExistingTeamsForCurrent.map(team =>
                checkTeamAvailabilityForBlocks(
                    effectiveScheduledForActive,
                    currentInput.discipline,
                    team,
                    slotBlocks,
                    currentInput.taskManpower,
                    excludeSet,
                    shiftDuration
                )
            );
            const score = (a: TeamSlotAvailability) => {
                if (a.status === 'free' && a.manpowerMatch) return 0;
                if (a.status === 'free') return 1;
                if (a.status === 'partial') return 2;
                return 3;
            };
            return list.sort((a, b) => score(a) - score(b));
        });
    }, [currentInput, currentActiveSlotCount, currentBlocksBySlot, allExistingTeamsForCurrent, effectiveScheduledForActive, excludeSet, shiftDuration]);

    // Global batch summary stats across ALL selected tasks
    const batchSummary = useMemo(() => {
        const teamManpowerMap = new Map<string, number>();
        let latestEndMs = 0;
        let totalShifts = 0;

        taskInputs.forEach(tInput => {
            const tBlocks = blocksByTask[tInput.taskId] || [];
            totalShifts += tBlocks.length;
            tBlocks.forEach(b => {
                const key = `${tInput.discipline}::${b.teamType.trim().toLowerCase()}`;
                const prev = teamManpowerMap.get(key) || 0;
                if (b.manpower > prev) teamManpowerMap.set(key, b.manpower);
                const eMs = b.endTime.getTime();
                if (eMs > latestEndMs) latestEndMs = eMs;
            });
        });

        let totalPeople = 0;
        teamManpowerMap.forEach(m => { totalPeople += m; });

        return {
            distinctTeams: teamManpowerMap.size,
            totalPeople,
            totalShifts,
            latestEnd: latestEndMs > 0 ? new Date(latestEndMs) : null,
        };
    }, [taskInputs, blocksByTask]);

    // Quick per-task conflict check for tab badges
    const taskConflictCounts = useMemo(() => {
        const counts: Record<number, number> = {};
        taskInputs.forEach(tInput => {
            const tBlocks = blocksByTask[tInput.taskId] || [];
            const others = taskInputs
                .filter(o => o.taskId !== tInput.taskId && (blocksByTask[o.taskId]?.length || 0) > 0)
                .map(o => makeVirtualTask(o, blocksByTask[o.taskId]));
            const effSched = [...scheduledTasks, ...others];
            const teams = slotTeamsByTask[tInput.taskId] || [];
            let c = 0;
            teams.forEach((teamName, sIdx) => {
                const sBlocks = tBlocks.filter(b => b.slotIndex === sIdx);
                const res = checkTeamAvailabilityForBlocks(
                    effSched,
                    tInput.discipline,
                    teamName,
                    sBlocks,
                    tInput.taskManpower,
                    excludeSet,
                    shiftDuration
                );
                c += res.conflictCount;
            });
            counts[tInput.taskId] = c;
        });
        return counts;
    }, [taskInputs, blocksByTask, slotTeamsByTask, scheduledTasks, excludeSet, shiftDuration]);

    if (!isOpen || !currentInput) return null;

    const applyTeamNameToSlot = (slotIdx: number, resolvedName: string) => {
        const tid = currentInput.taskId;
        setSlotTeamsByTask(prev => {
            const arr = [...(prev[tid] || [])];
            arr[slotIdx] = resolvedName;
            return { ...prev, [tid]: arr };
        });
        setBlocksByTask(prev => ({
            ...prev,
            [tid]: (prev[tid] || []).map(b => (b.slotIndex === slotIdx ? { ...b, teamType: resolvedName } : b)),
        }));
    };

    const handleSlotTeamChange = (slotIdx: number, value: string) => {
        let resolvedName = value;
        if (value === '__NEW_TEAM__') {
            resolvedName = getNextAvailableTeamName(
                allExistingTeamsForCurrent,
                currentSlotTeams,
                currentInput?.discipline
            );
        }
        applyTeamNameToSlot(slotIdx, resolvedName);
    };

    const startSlotEdit = (slotIdx: number, currentName: string) => {
        setEditingSlotIdx(slotIdx);
        setSlotEditValue(currentName);
    };

    const commitSlotEdit = (slotIdx: number) => {
        const trimmed = slotEditValue.trim();
        if (trimmed) applyTeamNameToSlot(slotIdx, trimmed);
        setEditingSlotIdx(null);
    };

    const startEdit = (idx: number, currentValue: string) => {
        setEditingIdx(idx);
        setEditValue(currentValue);
    };

    const commitEdit = (idx: number) => {
        const trimmed = editValue.trim();
        if (!trimmed) { setEditingIdx(null); return; }
        const targetBlock = currentBlocks[idx];
        if (syncBySlot && targetBlock && targetBlock.slotIndex !== undefined) {
            applyTeamNameToSlot(targetBlock.slotIndex, trimmed);
        } else {
            const tid = currentInput.taskId;
            setBlocksByTask(prev => ({
                ...prev,
                [tid]: (prev[tid] || []).map((b, i) => (i === idx ? { ...b, teamType: trimmed } : b)),
            }));
        }
        setEditingIdx(null);
    };

    const allTeamNamesCurrent = Array.from(new Set(currentBlocks.map(b => b.teamType)));
    const slotConflictInfo = currentSlotTeams.map((teamName, slotIdx) => {
        const match = (currentSlotAvailabilities[slotIdx] || []).find(a => a.teamType === teamName);
        return match || null;
    });
    const currentTaskConflicts = slotConflictInfo.reduce((s, info) => s + (info ? info.conflictCount : 0), 0);
    const totalBatchConflicts = Object.values(taskConflictCounts).reduce((s, c) => s + c, 0);
    const currentLastShift = currentBlocks[currentBlocks.length - 1];

    const handleApply = () => {
        onApplyMultiShift(blocksByTask);
        onClose();
    };

    return (
        <div
            className="fixed inset-0 z-[300] flex items-center justify-center p-4"
            style={{ background: 'rgba(0,0,0,0.85)' }}
            onClick={e => e.stopPropagation()}
        >
            <div
                className="relative w-full max-w-4xl bg-[#080d1a] border border-white/[0.09] rounded-3xl shadow-[0_40px_120px_rgba(0,0,0,0.9)] flex flex-col max-h-[92vh] overflow-hidden"
                style={{ animation: 'modalIn 0.22s cubic-bezier(0.16,1,0.3,1) forwards' }}
                onClick={e => e.stopPropagation()}
            >
                <div
                    className="absolute top-0 left-0 right-0 h-px rounded-t-3xl"
                    style={{ background: 'linear-gradient(90deg,transparent,rgba(99,102,241,0.6),transparent)' }}
                />

                {/* ── HEADER ─────────────────────────────────────────────── */}
                <div className="px-7 py-4 border-b border-white/[0.06] flex items-start justify-between gap-4 flex-shrink-0">
                    <div className="flex items-start gap-4 min-w-0">
                        <div
                            className="w-11 h-11 rounded-xl flex items-center justify-center flex-shrink-0 mt-0.5"
                            style={{ background: 'linear-gradient(135deg,#6366f1,#4f46e5)' }}
                        >
                            <svg xmlns="http://www.w3.org/2000/svg" className="w-5 h-5 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                            </svg>
                        </div>
                        <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                                <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-indigo-400">
                                    Mode 24H / Continu — Alternance
                                </p>
                                {currentInput.discipline && (
                                    <span className="inline-flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider px-2.5 py-0.5 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 shadow-sm">
                                        <span>🏷️ Discipline :</span>
                                        <span className="text-white">{currentInput.discipline}</span>
                                    </span>
                                )}
                                {taskInputs.length > 1 && (
                                    <span className={`text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-md border ${
                                        relation === 'SS'
                                            ? 'bg-amber-500/15 border-amber-500/35 text-amber-300'
                                            : 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                                    }`}>
                                        {taskInputs.length} Tâches · {relation === 'SS' ? 'PARALLÈLE (SS)' : 'SÉRIE (FS)'}
                                    </span>
                                )}
                            </div>
                            <h2 className="text-lg font-black text-white leading-tight mt-0.5">
                                Rotation Multi-Équipes &amp; Disponibilités
                            </h2>
                            <p className="text-xs text-slate-300 font-semibold mt-0.5 truncate">
                                {currentInput.taskName}
                            </p>
                        </div>
                    </div>
                    <div className="flex items-center gap-2 flex-shrink-0">
                        <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); setIsLocalTeamsModalOpen(true); }}
                            className="flex items-center gap-1.5 text-xs bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 font-bold py-2 px-3 rounded-xl border border-sky-500/30 transition-all"
                        >
                            <svg xmlns="http://www.w3.org/2000/svg" className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0zM2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                            </svg>
                            Voir disponibilités
                        </button>
                        <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); onClose(); }}
                            className="w-8 h-8 rounded-xl flex items-center justify-center text-slate-400 hover:text-white hover:bg-white/10 transition-all"
                        >
                            <svg xmlns="http://www.w3.org/2000/svg" className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5}>
                                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                            </svg>
                        </button>
                    </div>
                </div>

                {/* ── MULTI-TASK TABS STRIP (SHOWN WHEN > 1 TASK SELECTED) ─ */}
                {taskInputs.length > 1 && (
                    <div className="px-7 py-3 bg-slate-950/60 border-b border-white/[0.06] flex-shrink-0">
                        <div className="flex items-center justify-between mb-2">
                            <p className="text-[9px] font-black uppercase tracking-widest text-slate-400">
                                {relation === 'SS'
                                    ? '⚡ Mode Parallèle : chaque tâche dispose automatiquement de sa propre paire d\'équipes sans conflit'
                                    : '🔗 Mode Série : les tâches s\'enchaînent chronologiquement avec réutilisation automatique des équipes'}
                            </p>
                            {totalBatchConflicts > 0 ? (
                                <span className="text-[9px] font-black text-red-300 bg-red-500/15 border border-red-500/30 px-2 py-0.5 rounded-md">
                                    ⚠️ {totalBatchConflicts} conflit(s) sur le lot
                                </span>
                            ) : (
                                <span className="text-[9px] font-black text-emerald-300 bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 rounded-md">
                                    ✅ Lot 100% sans conflit
                                </span>
                            )}
                        </div>
                        <div className="flex items-center gap-2 overflow-x-auto pb-1 custom-scrollbar">
                            {taskInputs.map((tInput, idx) => {
                                const isActive = idx === activeTaskIdx;
                                const tTeams = slotTeamsByTask[tInput.taskId] || [];
                                const conflicts = taskConflictCounts[tInput.taskId] || 0;
                                return (
                                    <button
                                        key={tInput.taskId}
                                        type="button"
                                        onClick={() => { setActiveTaskIdx(idx); setEditingIdx(null); setEditingSlotIdx(null); }}
                                        className={`shrink-0 text-left px-3 py-2 rounded-xl border transition-all max-w-[240px] ${
                                            isActive
                                                ? 'bg-indigo-500/20 border-indigo-400/60 text-white shadow-md'
                                                : 'bg-white/[0.03] border-white/[0.07] text-slate-400 hover:bg-white/[0.06] hover:text-slate-200'
                                        }`}
                                    >
                                        <div className="flex items-center justify-between gap-2">
                                            <span className="text-[10px] font-black truncate">
                                                {idx + 1}. {tInput.taskName}
                                            </span>
                                            <span className={`text-[9px] font-mono font-black shrink-0 ${conflicts > 0 ? 'text-red-400' : 'text-emerald-400'}`}>
                                                {conflicts > 0 ? '✕' : '✓'}
                                            </span>
                                        </div>
                                        <div className="flex items-center gap-1.5 mt-1 text-[9px] font-mono text-slate-400">
                                            <span className="text-indigo-300 font-bold">{tInput.taskDuration}h</span>
                                            <span>·</span>
                                            <span className="truncate">{tTeams.join(' / ')}</span>
                                        </div>
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                )}

                {/* ── CONTEXT BANNER ────────────────────────────────────── */}
                <div className="px-7 py-2.5 bg-indigo-500/[0.07] border-b border-indigo-500/[0.15] flex items-center justify-between gap-3 flex-shrink-0">
                    <div className="flex items-center gap-2.5 min-w-0">
                        <span className="text-indigo-400 text-base">🔄</span>
                        <p className="text-xs text-slate-200 leading-relaxed truncate">
                            Durée <span className="font-black text-white">{currentInput.taskDuration}h</span> en continu (<span className="font-black text-indigo-300">{shiftDuration}h/shift</span>) →{' '}
                            <span className="font-black text-emerald-300">{currentBlocks.length} shifts</span> sur{' '}
                            <span className="font-black text-indigo-300">{currentActiveSlotCount} équipe{currentActiveSlotCount > 1 ? 's' : ''}</span> ({currentInput.taskManpower} pers./équipe).
                        </p>
                    </div>
                    <span className="text-[10px] font-mono font-bold text-slate-300 bg-black/30 px-2.5 py-1 rounded-lg border border-white/10 shrink-0">
                        {fmtDT(currentInput.taskStartDate)} → {currentLastShift ? fmtDT(currentLastShift.endTime) : '—'}
                    </span>
                </div>

                {/* ── SLOT ASSIGNMENT SELECTORS ─────────────────────────── */}
                <div className="px-7 py-4 border-b border-white/[0.06] bg-white/[0.02] flex-shrink-0">
                    <div className="flex items-center justify-between mb-3">
                        <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">
                            Assignation par Slot d'Alternance (Disponibilité vérifiée en temps réel)
                        </p>
                        {currentTaskConflicts > 0 ? (
                            <span className="text-[10px] font-black px-2.5 py-0.5 rounded-lg bg-red-500/15 border border-red-500/30 text-red-300">
                                ⚠️ {currentTaskConflicts} conflit(s) horaire(s)
                            </span>
                        ) : (
                            <span className="text-[10px] font-black px-2.5 py-0.5 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-300">
                                ✅ Aucun conflit horaire
                            </span>
                        )}
                    </div>

                    <div className={`grid gap-3 ${currentActiveSlotCount >= 3 ? 'grid-cols-1 md:grid-cols-3' : 'grid-cols-1 md:grid-cols-2'}`}>
                        {currentSlotTeams.map((selectedTeam, slotIdx) => {
                            const avails = currentSlotAvailabilities[slotIdx] || [];
                            const slotShifts = currentBlocksBySlot[slotIdx] || [];
                            const shiftNums = slotShifts.map(s => `S${s.shiftIndex}`).join(', ');
                            const currentInfo = slotConflictInfo[slotIdx];
                            const isExisting = allExistingTeamsForCurrent.includes(selectedTeam);
                            const nextSuggestedNew = getNextAvailableTeamName(
                                allExistingTeamsForCurrent,
                                currentSlotTeams.filter((_, i) => i !== slotIdx),
                                currentInput.discipline
                            );

                            return (
                                <div
                                    key={slotIdx}
                                    className={`rounded-2xl p-3.5 border transition-all ${
                                        currentInfo && currentInfo.status !== 'free'
                                            ? 'bg-red-500/[0.06] border-red-500/35'
                                            : 'bg-slate-900/70 border-white/[0.08]'
                                    }`}
                                >
                                    <div className="flex items-center justify-between gap-2 mb-2">
                                        <div className="flex items-center gap-2 min-w-0">
                                            <span className="text-[11px] font-black text-white uppercase tracking-wider shrink-0">
                                                Slot {slotIdx + 1} {slotIdx === 0 ? '(Jour)' : slotIdx === 1 ? '(Relève / Nuit)' : `(Relève ${slotIdx + 1})`}
                                            </span>
                                            {currentInput.discipline && (
                                                <span className="text-[9px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-500/25 text-emerald-300 truncate">
                                                    {currentInput.discipline}
                                                </span>
                                            )}
                                        </div>
                                        <span className="text-[9px] font-mono text-slate-400 bg-white/[0.05] px-2 py-0.5 rounded-md truncate max-w-[110px]" title={shiftNums}>
                                            {shiftNums}
                                        </span>
                                    </div>

                                    {editingSlotIdx === slotIdx ? (
                                        <div className="flex items-center gap-1.5" onClick={e => e.stopPropagation()}>
                                            <input
                                                autoFocus
                                                value={slotEditValue}
                                                onChange={e => setSlotEditValue(e.target.value)}
                                                onBlur={() => commitSlotEdit(slotIdx)}
                                                onKeyDown={e => {
                                                    if (e.key === 'Enter') commitSlotEdit(slotIdx);
                                                    if (e.key === 'Escape') setEditingSlotIdx(null);
                                                    e.stopPropagation();
                                                }}
                                                className="flex-1 bg-slate-950 border border-indigo-400 rounded-xl px-3 py-2 text-xs text-white font-bold focus:outline-none"
                                                placeholder={`Ex: ${currentInput.discipline || 'Mécanique'} EQ${slotIdx + 1}...`}
                                            />
                                            <button
                                                type="button"
                                                onMouseDown={e => e.preventDefault()}
                                                onClick={() => commitSlotEdit(slotIdx)}
                                                className="w-8 h-8 rounded-xl bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/30 flex items-center justify-center flex-shrink-0"
                                                title="Valider le nom"
                                            >
                                                <svg xmlns="http://www.w3.org/2000/svg" className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                                                    <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                                                </svg>
                                            </button>
                                        </div>
                                    ) : (
                                        <div className="flex items-center gap-1.5">
                                            <select
                                                value={selectedTeam}
                                                onChange={e => handleSlotTeamChange(slotIdx, e.target.value)}
                                                className="flex-1 min-w-0 rounded-xl px-3 py-2 text-xs font-bold border border-white/[0.12] focus:outline-none focus:border-indigo-400 transition-all"
                                                style={{ backgroundColor: '#0f1629', color: '#e2e8f0' }}
                                            >
                                                {!isExisting && (
                                                    <option value={selectedTeam} style={{ backgroundColor: '#0f1629', color: '#a5b4fc' }}>
                                                        ✨ {selectedTeam} (Nouvelle équipe)
                                                    </option>
                                                )}
                                                {avails
                                                    .filter(a => {
                                                        const isUsedInOtherSlot = currentSlotTeams.some((t, i) => i !== slotIdx && t === a.teamType);
                                                        if (isUsedInOtherSlot) return false;
                                                        // Only show 100% free teams with exact matching manpower (or currently selected team if explicitly forced)
                                                        return (a.status === 'free' && a.manpowerMatch) || a.teamType === selectedTeam;
                                                    })
                                                    .map(a => {
                                                        const icon = a.status === 'free' ? (a.manpowerMatch ? '⭐' : '✅') : '❌';
                                                        const statusTxt = a.status === 'free'
                                                            ? (a.manpowerMatch ? `Libre · ${a.manpower}p` : `Libre · ${a.manpower}p (≠ ${currentInput.taskManpower}p)`)
                                                            : 'Occupée';
                                                        return (
                                                            <option
                                                                key={a.teamType}
                                                                value={a.teamType}
                                                                style={{ backgroundColor: '#0f1629', color: '#e2e8f0' }}
                                                            >
                                                                {icon} {a.teamType} — {statusTxt}
                                                            </option>
                                                        );
                                                    })}
                                                {isExisting && (
                                                    <option value="__NEW_TEAM__" style={{ backgroundColor: '#0f1629', color: '#34d399' }}>
                                                        + Créer nouvelle équipe ({nextSuggestedNew})
                                                    </option>
                                                )}
                                            </select>
                                            <button
                                                type="button"
                                                onClick={() => startSlotEdit(slotIdx, selectedTeam)}
                                                className="w-8 h-8 rounded-xl bg-white/[0.05] hover:bg-indigo-500/20 border border-white/[0.1] hover:border-indigo-400/40 text-slate-400 hover:text-indigo-300 flex items-center justify-center flex-shrink-0 transition-all"
                                                title={`Renommer tout le Slot ${slotIdx + 1} (${shiftNums})`}
                                            >
                                                <svg xmlns="http://www.w3.org/2000/svg" className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                                    <path strokeLinecap="round" strokeLinejoin="round" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
                                                </svg>
                                            </button>
                                        </div>
                                    )}

                                    {/* Live evidence panel */}
                                    <div className="mt-2.5 space-y-1.5">
                                        {!isExisting ? (
                                            <p className="text-[10px] font-bold text-indigo-300">
                                                ✨ Nouvelle équipe mobilisée ({currentInput.taskManpower} pers.) — dédiée à cette tâche
                                            </p>
                                        ) : currentInfo ? (
                                            <>
                                                <div className="flex items-center justify-between gap-2">
                                                    {currentInfo.status === 'free' ? (
                                                        <span className="text-[10px] font-bold text-emerald-400">
                                                            ✅ 100% libre ({currentInfo.totalBlocksChecked}/{currentInfo.totalBlocksChecked} shifts · {currentInfo.manpower || currentInput.taskManpower}p)
                                                            {!currentInfo.manpowerMatch && currentInfo.manpower > 0 ? ` ⚠️ vs ${currentInput.taskManpower}p` : ''}
                                                        </span>
                                                    ) : (
                                                        <span className="text-[10px] font-bold text-red-300 truncate">
                                                            {currentInfo.firstConflictReason === 'quota_24h'
                                                                ? `❌ Saturée ${shiftDuration}h/${shiftDuration}h (${currentInfo.conflictCount}/${currentInfo.totalBlocksChecked} · repos requis)`
                                                                : `❌ ${currentInfo.conflictCount}/${currentInfo.totalBlocksChecked} conflit(s) — ${currentInfo.firstConflictTask?.slice(0, 22)}`}
                                                        </span>
                                                    )}
                                                    <button
                                                        type="button"
                                                        onClick={() => setHistoryModalTeam({ teamName: `${currentInput.discipline} ${selectedTeam}`, intervals: currentInfo.allBusyIntervals })}
                                                        className="text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-md bg-white/[0.06] hover:bg-sky-500/20 text-sky-300 border border-white/10 transition-colors shrink-0"
                                                    >
                                                        📋 Tâches ({currentInfo.allBusyIntervals.length})
                                                    </button>
                                                </div>

                                                <div className="bg-black/30 rounded-xl px-2.5 py-2 border border-white/[0.05] space-y-1 text-[10px]">
                                                    <div className="flex items-center justify-between gap-2">
                                                        <span className="text-slate-400 truncate">
                                                            ⏪ <span className="text-slate-500">Avant :</span>{' '}
                                                            {currentInfo.previousTask ? (
                                                                <span className="text-slate-200 font-semibold" title={currentInfo.previousTask.taskName}>
                                                                    {currentInfo.previousTask.taskName.slice(0, 22)} (fin {fmtDT(currentInfo.previousTask.end)})
                                                                </span>
                                                            ) : (
                                                                <span className="text-slate-500 italic">Aucune tâche avant</span>
                                                            )}
                                                        </span>
                                                        {currentInfo.previousTask && (
                                                            <span
                                                                className={`px-1.5 py-0.5 rounded font-mono font-black text-[9px] shrink-0 ${
                                                                    currentInfo.previousTask.restHours >= 8
                                                                        ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                                                                        : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                                                                }`}
                                                            >
                                                                Repos {currentInfo.previousTask.restHours.toFixed(0)}h
                                                            </span>
                                                        )}
                                                    </div>
                                                    <div className="text-slate-400 truncate">
                                                        ⏩ <span className="text-slate-500">Après :</span>{' '}
                                                        {currentInfo.nextTask ? (
                                                            <span className="text-slate-200 font-semibold" title={currentInfo.nextTask.taskName}>
                                                                {currentInfo.nextTask.taskName.slice(0, 22)} (début {fmtDT(currentInfo.nextTask.start)})
                                                            </span>
                                                        ) : (
                                                            <span className="text-emerald-400/80">Libre après fin de tâche</span>
                                                        )}
                                                    </div>

                                                    <div className="flex flex-wrap gap-1 pt-1">
                                                        {currentInfo.perBlockStatus.map(pb => (
                                                            <span
                                                                key={pb.shiftIndex}
                                                                title={pb.isFree ? `S${pb.shiftIndex} (${fmtDT(pb.startTime)} → ${fmtDT(pb.endTime)}) : Libre` : `S${pb.shiftIndex} : ${pb.conflictTask}`}
                                                                className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-black border ${
                                                                    pb.isFree
                                                                        ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                                                                        : 'bg-red-500/15 border-red-500/40 text-red-300'
                                                                }`}
                                                            >
                                                                S{pb.shiftIndex} {pb.isFree ? '✓' : '✕'}
                                                            </span>
                                                        ))}
                                                    </div>
                                                </div>
                                            </>
                                        ) : null}
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </div>

                {/* ── SHIFT BLOCKS TIMELINE ─────────────────────────────── */}
                <div className="flex-1 overflow-y-auto px-7 py-4">
                    <div className="flex items-center justify-between gap-2 mb-3">
                        <p className="text-[10px] font-black uppercase tracking-widest text-slate-500">
                            Détail des Shifts ({currentBlocks.length}) — Renommer un shift met à jour son slot automatiquement
                        </p>
                        <label className="flex items-center gap-1.5 cursor-pointer select-none bg-white/[0.04] hover:bg-white/[0.07] border border-white/[0.08] px-2.5 py-1 rounded-lg transition-all">
                            <input
                                type="checkbox"
                                checked={syncBySlot}
                                onChange={e => setSyncBySlot(e.target.checked)}
                                className="w-3.5 h-3.5 rounded accent-indigo-500 cursor-pointer"
                            />
                            <span className="text-[10px] font-bold text-indigo-300">🔗 Synchro par Slot</span>
                        </label>
                    </div>

                    <div className="space-y-2">
                        {currentBlocks.map((block, idx) => {
                            const color = teamColor(block.teamType, allTeamNamesCurrent);
                            const isEditing = editingIdx === idx;

                            return (
                                <div
                                    key={idx}
                                    className="flex items-center gap-4 bg-white/[0.03] hover:bg-white/[0.05] border border-white/[0.06] rounded-2xl px-4 py-2.5 transition-all"
                                    onClick={e => e.stopPropagation()}
                                >
                                    <div className="w-9 h-9 rounded-xl bg-white/[0.05] border border-white/[0.1] flex items-center justify-center flex-shrink-0">
                                        <span className="text-xs font-black text-slate-300">S{block.shiftIndex}</span>
                                    </div>

                                    <div className="flex-1 min-w-0">
                                        <div className="flex items-center gap-2 flex-wrap">
                                            <span className="text-[11px] font-mono text-slate-300">{fmtDT(block.startTime)}</span>
                                            <span className="text-slate-600 text-[10px]">→</span>
                                            <span className="text-[11px] font-mono text-slate-300">{fmtDT(block.endTime)}</span>
                                            <span className="text-[10px] font-black text-indigo-300 bg-indigo-500/10 px-2 py-0.5 rounded-lg">
                                                {block.durationH.toFixed(1)}h
                                            </span>
                                            <span className="text-[10px] text-slate-500">👤 {block.manpower} pers.</span>
                                        </div>
                                    </div>

                                    <div className="flex items-center gap-2 flex-shrink-0">
                                        {isEditing ? (
                                            <div className="flex items-center gap-2" onClick={e => e.stopPropagation()}>
                                                <input
                                                    autoFocus
                                                    value={editValue}
                                                    onChange={e => setEditValue(e.target.value)}
                                                    onBlur={() => commitEdit(idx)}
                                                    onKeyDown={e => {
                                                        if (e.key === 'Enter') commitEdit(idx);
                                                        if (e.key === 'Escape') setEditingIdx(null);
                                                        e.stopPropagation();
                                                    }}
                                                    onClick={e => e.stopPropagation()}
                                                    className="bg-slate-900 border border-indigo-500/50 rounded-xl px-3 py-1.5 text-xs text-white focus:outline-none focus:border-indigo-400 w-36 font-bold"
                                                    placeholder="Nom de l'équipe..."
                                                />
                                                <button
                                                    type="button"
                                                    onMouseDown={e => e.preventDefault()}
                                                    onClick={(e) => { e.stopPropagation(); commitEdit(idx); }}
                                                    className="w-7 h-7 rounded-lg bg-emerald-500/20 border border-emerald-500/30 text-emerald-400 flex items-center justify-center hover:bg-emerald-500/30 transition-all"
                                                >
                                                    <svg xmlns="http://www.w3.org/2000/svg" className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                                                        <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                                                    </svg>
                                                </button>
                                            </div>
                                        ) : (
                                            <button
                                                type="button"
                                                onClick={(e) => { e.stopPropagation(); startEdit(idx, block.teamType); }}
                                                className={`flex items-center gap-1.5 text-[11px] font-black px-3 py-1.5 rounded-xl border transition-all hover:opacity-80 ${color}`}
                                                title="Cliquer pour renommer ce shift"
                                            >
                                                <span>{block.teamType}</span>
                                                <svg xmlns="http://www.w3.org/2000/svg" className="w-3 h-3 opacity-60" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                                    <path strokeLinecap="round" strokeLinejoin="round" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
                                                </svg>
                                            </button>
                                        )}
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </div>

                {/* ── IMPACT SUMMARY & ACTIONS ─────────────────────────── */}
                <div className="px-7 py-4 border-t border-white/[0.06] bg-white/[0.02] flex-shrink-0">
                    <div className="grid grid-cols-3 gap-4 mb-4">
                        <div className="bg-indigo-500/10 border border-indigo-500/20 rounded-2xl p-3 text-center">
                            <p className="text-xl font-black text-indigo-300">{batchSummary.distinctTeams}</p>
                            <p className="text-[10px] text-indigo-400/70 uppercase tracking-wider font-bold mt-0.5">
                                {taskInputs.length > 1 ? 'Équipes distinctes (lot)' : 'Équipes distinctes'}
                            </p>
                        </div>
                        <div className="bg-emerald-500/10 border border-emerald-500/20 rounded-2xl p-3 text-center">
                            <p className="text-xl font-black text-emerald-300">{batchSummary.totalPeople}</p>
                            <p className="text-[10px] text-emerald-400/70 uppercase tracking-wider font-bold mt-0.5">Personnes mobilisées</p>
                        </div>
                        <div className="bg-slate-500/10 border border-white/[0.07] rounded-2xl p-3 text-center">
                            <p className="text-sm font-black text-slate-300">{batchSummary.latestEnd ? fmtDT(batchSummary.latestEnd) : '—'}</p>
                            <p className="text-[10px] text-slate-500 uppercase tracking-wider font-bold mt-0.5">
                                {taskInputs.length > 1 ? 'Fin globale du lot' : 'Fin de tâche (24H)'}
                            </p>
                        </div>
                    </div>

                    <div className="flex items-center gap-3">
                        <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); onKeepSingleTeam(); onClose(); }}
                            className="flex-1 py-2.5 px-3 rounded-xl border border-white/[0.1] bg-white/[0.04] text-slate-300 hover:text-white hover:bg-white/[0.08] text-xs font-bold transition-all"
                        >
                            ☀️ Passer en Régulier (1 équipe · {shiftDuration}h/jour)
                        </button>

                        <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); handleApply(); }}
                            className="flex-1 py-2.5 rounded-xl text-white text-sm font-black transition-all active:scale-95 flex items-center justify-center gap-2"
                            style={{ background: 'linear-gradient(135deg,#6366f1,#4f46e5)', boxShadow: '0 8px 24px rgba(99,102,241,0.35)' }}
                        >
                            <svg xmlns="http://www.w3.org/2000/svg" className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                                <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                            </svg>
                            {taskInputs.length > 1 ? `Appliquer les ${taskInputs.length} Rotations 24H` : 'Appliquer la Rotation 24H'}
                        </button>
                    </div>
                </div>
            </div>

            {/* ── TEAM HISTORY EVIDENCE POPUP ───────────────────────── */}
            {historyModalTeam && (
                <div
                    className="fixed inset-0 z-[400] flex items-center justify-center p-4 bg-black/80"
                    onClick={() => setHistoryModalTeam(null)}
                >
                    <div
                        className="w-full max-w-2xl bg-[#0b1121] border border-white/15 rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[80vh]"
                        onClick={e => e.stopPropagation()}
                    >
                        <div className="px-6 py-4 border-b border-white/10 flex items-center justify-between bg-white/[0.03]">
                            <div>
                                <p className="text-[9px] font-black uppercase tracking-widest text-sky-400">Preuve de Planning · Historique Complet</p>
                                <h3 className="text-base font-black text-white mt-0.5">{historyModalTeam.teamName}</h3>
                            </div>
                            <button
                                type="button"
                                onClick={() => setHistoryModalTeam(null)}
                                className="w-8 h-8 rounded-xl bg-white/5 hover:bg-white/10 text-slate-400 hover:text-white flex items-center justify-center"
                            >
                                ✕
                            </button>
                        </div>
                        <div className="p-5 overflow-y-auto space-y-2 custom-scrollbar">
                            {historyModalTeam.intervals.length === 0 ? (
                                <p className="text-sm text-slate-400 text-center py-8 italic">Aucune intervention planifiée pour cette équipe.</p>
                            ) : (
                                historyModalTeam.intervals.map((iv, idx) => (
                                    <div key={idx} className="flex items-center justify-between gap-4 bg-white/[0.03] border border-white/[0.06] rounded-xl px-4 py-3">
                                        <div className="min-w-0">
                                            <p className="text-xs font-bold text-white truncate">{iv.taskName}</p>
                                            <p className="text-[10px] text-slate-400 mt-0.5">
                                                👤 {iv.manpower} pers. · {iv.isShiftBlock ? 'Bloc Shift / Rotation' : 'Tâche standard'}
                                            </p>
                                        </div>
                                        <div className="text-right shrink-0 font-mono text-[11px]">
                                            <span className="text-emerald-400">{fmtDT(iv.start)}</span>
                                            <span className="text-slate-600 mx-1">→</span>
                                            <span className="text-sky-400">{fmtDT(iv.end)}</span>
                                            <div className="text-[10px] text-slate-400 font-bold mt-0.5">
                                                {((iv.end.getTime() - iv.start.getTime()) / 3_600_000).toFixed(1)}h
                                            </div>
                                        </div>
                                    </div>
                                ))
                            )}
                        </div>
                    </div>
                </div>
            )}

            {/* ── ALL TEAMS AVAILABILITY MODAL (ABOVE MULTISHIFT AT z-350) ── */}
            <AllTeamsStatusModal
                isOpen={isLocalTeamsModalOpen}
                onClose={() => setIsLocalTeamsModalOpen(false)}
                allScheduledTasks={effectiveScheduledForActive}
                involvedDisciplines={[currentInput.discipline]}
                maxHours={shiftDuration || 12}
                schedulingDate={currentInput.taskStartDate.toISOString()}
                checkAvailabilityInterval={currentLastShift ? { start: currentInput.taskStartDate, end: currentLastShift.endTime } : null}
                hasStartDate={true}
                shiftStartTime="08:00"
                shutdownStart={shutdownStart}
                shutdownEnd={shutdownEnd}
                requiredManpowerPerDiscipline={{ [currentInput.discipline]: currentInput.taskManpower }}
                targetTaskSummary={`${currentInput.taskName} · ${currentInput.taskDuration}h · ${currentInput.taskManpower}p`}
                rotationMode={{
                    discipline: currentInput.discipline,
                    slotCount: currentActiveSlotCount,
                    blocksBySlot: currentBlocksBySlot,
                    assignedSlots: currentSlotTeams,
                    onAssignToSlot: (slotIdx, teamType) => {
                        applyTeamNameToSlot(slotIdx, teamType);
                    },
                }}
            />
        </div>
    );
};
