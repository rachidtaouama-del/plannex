import React, { useState, useEffect, useMemo, useRef } from 'react';
import type { SchedulingTaskData, WorkCalendar } from '../types';
import { TaskSelector } from './TaskSelector';
import { AllTeamsStatusModal } from './AllTeamsStatusModal';
import { TasksForGapModal } from './TasksForGapModal';
import { TeamTasksModal } from './TeamTasksModal';
import { emitSchedulingToast, NotificationToggleButton } from './SchedulingToastHub';
import type { ShiftBlock } from './MultiShiftModal';
import {
    buildContinuous24HBlocks,
    buildRegularDailyBlocks,
    checkTeamAvailabilityForBlocks,
    getAllTeamsForDiscipline,
    getNextAvailableTeamName,
    getRotationTeamCount,
    getTeamBusyIntervals,
    type BusyInterval,
    type TeamSlotAvailability,
} from '../services/teamAvailabilityEngine';
import {
    buildCalendarWorkBlocks,
    formatCalendarSummary,
    getWorkingIntervalsForDate,
    toLocalDateKey,
} from '../services/calendarEngine';

interface SchedulingModalProps {
    isOpen: boolean;
    onClose: () => void;
    onApply: (constraints: {
        teamAssignments: Record<string, string>;
        maxHours: number;
        startDate: string;
        predecessorIds: number[];
        relation: 'FS' | 'SS';
        isCritical: boolean;
        teamTags: Record<string, string[]>;
        executionMode?: '24H' | 'SHIFT';
        workDayStart?: string;
        calendarId?: string;
        calendarIdByTaskId?: Record<number, string>;
        executionModeByTaskId?: Record<number, '24H' | 'SHIFT'>;
        maxHoursByTaskId?: Record<number, number>;
        teamAssignmentByTaskId?: Record<number, string>;
        shiftBlocks?: ShiftBlock[];
        shiftBlocksByTaskId?: Record<number, ShiftBlock[]>;
    }) => void;
    allTasks: SchedulingTaskData[];
    scheduledTasks: SchedulingTaskData[];
    selectedTasks: SchedulingTaskData[];
    defaultStartDate?: string | null;
    autoStartDate?: string | null;
    defaultMaxHours: number;
    shiftStartTime?: string;
    lastTasksByTeam: Map<string, SchedulingTaskData>;
    availableTags: string[];
    shutdownStart?: string;
    shutdownEnd?: string;
    lastScheduledTaskId?: number | null;
    calendars?: WorkCalendar[];
    defaultCalendarId?: string;
    onOpenCalendarManager?: () => void;
    initialPredecessorIds?: number[];
    initialRelation?: 'FS' | 'SS';
}

const fmtShortDT = (d: Date) =>
    d.toLocaleString('fr-FR', {
        day: '2-digit',
        month: '2-digit',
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

const formatDisplayTeam = (teamName: string, discipline?: string): string => {
    const raw = String(teamName || '').trim();
    const disc = String(discipline || '').trim();
    if (!disc || !raw) return raw;
    if (raw.toLowerCase().startsWith(disc.toLowerCase() + ' ')) {
        const rest = raw.slice(disc.length).trim();
        if (rest && !/^eq\s*\d+$/i.test(rest)) return rest;
    }
    return raw;
};

/** Fast sweep-line simultaneous peak manpower over raw [startMs, endMs, manpower] slices */
function computeSweepPeak(
    slices: { startMs: number; endMs: number; manpower: number }[],
    clipStart?: number,
    clipEnd?: number
): number {
    if (slices.length === 0) return 0;
    const events: { t: number; type: 's' | 'e'; mp: number }[] = [];
    for (const sl of slices) {
        const s = clipStart !== undefined ? Math.max(sl.startMs, clipStart) : sl.startMs;
        const e = clipEnd !== undefined ? Math.min(sl.endMs, clipEnd) : sl.endMs;
        if (s < e && sl.manpower > 0) {
            events.push({ t: s, type: 's', mp: sl.manpower });
            events.push({ t: e, type: 'e', mp: sl.manpower });
        }
    }
    if (events.length === 0) return 0;
    events.sort((a, b) => a.t - b.t || (a.type === 'e' ? -1 : 1));
    let cur = 0;
    let peak = 0;
    for (let i = 0; i < events.length; i++) {
        cur += events[i].type === 's' ? events[i].mp : -events[i].mp;
        if (i + 1 < events.length && events[i + 1].t === events[i].t) continue;
        if (cur > peak) peak = cur;
    }
    return peak;
}

function extractTaskSlices(tasks: SchedulingTaskData[]): { startMs: number; endMs: number; manpower: number; teamKey: string; discipline: string; label: string }[] {
    const out: { startMs: number; endMs: number; manpower: number; teamKey: string; discipline: string; label: string }[] = [];
    for (const t of tasks) {
        if (!t.isScheduled) continue;
        const mp = t.EFFECTIF || 1;
        const disc = t.DISCIPLINE || '';
        if (t.shiftAssignments && t.shiftAssignments.length > 0) {
            for (const s of t.shiftAssignments) {
                const st = s.startTime instanceof Date ? s.startTime : new Date(s.startTime);
                const et = s.endTime instanceof Date ? s.endTime : new Date(s.endTime);
                if (!isNaN(st.getTime()) && !isNaN(et.getTime()) && et.getTime() > st.getTime()) {
                    out.push({
                        startMs: st.getTime(),
                        endMs: et.getTime(),
                        manpower: s.manpower || mp,
                        teamKey: `${disc}::${(s.teamType || '').trim()}`,
                        discipline: disc,
                        label: t['GLOBAL TASKS'],
                    });
                }
            }
        } else if (t['START DATE'] && t['END DATE']) {
            const st = t['START DATE'] instanceof Date ? t['START DATE'] : new Date(t['START DATE']);
            const et = t['END DATE'] instanceof Date ? t['END DATE'] : new Date(t['END DATE']);
            if (!isNaN(st.getTime()) && !isNaN(et.getTime()) && et.getTime() > st.getTime()) {
                out.push({
                    startMs: st.getTime(),
                    endMs: et.getTime(),
                    manpower: mp,
                    teamKey: `${disc}::${(t["TYPE D'EQUIPE"] || '').trim()}`,
                    discipline: disc,
                    label: t['GLOBAL TASKS'],
                });
            }
        }
    }
    return out;
}

function makeVirtualScheduledTask(
    task: SchedulingTaskData,
    blocks: ShiftBlock[],
    mode: '24H' | 'SHIFT',
    primaryTeam: string
): SchedulingTaskData {
    const start = blocks.length > 0 ? blocks[0].startTime : new Date();
    const end = blocks.length > 0 ? blocks[blocks.length - 1].endTime : new Date(start.getTime() + (task.DUREE || 0) * 3_600_000);
    return {
        ...task,
        id: -200000 - task.id,
        isScheduled: true,
        'START DATE': start,
        'END DATE': end,
        "TYPE D'EQUIPE": primaryTeam,
        mode,
        shiftAssignments: blocks,
    };
}

const TabButton: React.FC<{ active: boolean; onClick: () => void; children: React.ReactNode; disabled?: boolean }> = ({
    active,
    onClick,
    children,
    disabled,
}) => (
    <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        className={`flex-1 text-center py-2 px-3 rounded-xl transition-all duration-150 text-xs font-black tracking-wide ${
            active
                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/45 shadow-[0_0_14px_rgba(16,185,129,0.2)]'
                : 'text-slate-400 hover:text-slate-200 hover:bg-white/5 border border-transparent disabled:opacity-30 disabled:cursor-not-allowed'
        }`}
    >
        {children}
    </button>
);

const TagInput: React.FC<{
    tags: string[];
    onAddTag: (tag: string) => void;
    onRemoveTag: (tag: string) => void;
    suggestions: string[];
}> = ({ tags, onAddTag, onRemoveTag, suggestions }) => {
    const [inputValue, setInputValue] = useState('');
    const [showSuggestions, setShowSuggestions] = useState(false);
    const wrapperRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const handleClickOutside = (event: MouseEvent) => {
            if (wrapperRef.current && !wrapperRef.current.contains(event.target as Node)) {
                setShowSuggestions(false);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    const filteredSuggestions = useMemo(() => {
        if (!inputValue) return suggestions.filter(s => !tags.includes(s));
        return suggestions.filter(s => s.toLowerCase().includes(inputValue.toLowerCase()) && !tags.includes(s));
    }, [suggestions, inputValue, tags]);

    return (
        <div ref={wrapperRef} className="relative">
            {tags.length > 0 && (
                <div className="flex flex-wrap gap-1.5 mb-1.5">
                    {tags.map(tag => (
                        <span
                            key={tag}
                            className="inline-flex items-center gap-1 bg-emerald-500/15 text-emerald-300 text-[10px] font-bold px-2 py-0.5 rounded-full border border-emerald-500/30"
                        >
                            {tag}
                            <button type="button" onClick={() => onRemoveTag(tag)} className="hover:text-white">
                                &times;
                            </button>
                        </span>
                    ))}
                </div>
            )}
            <input
                type="text"
                value={inputValue}
                onChange={e => setInputValue(e.target.value)}
                onFocus={() => setShowSuggestions(true)}
                onKeyDown={e => {
                    if (e.key === 'Enter') {
                        e.preventDefault();
                        if (inputValue.trim()) {
                            onAddTag(inputValue.trim());
                            setInputValue('');
                        }
                    }
                }}
                placeholder="Ajouter un Tag équipe (Entrée)..."
                className="w-full bg-[#0c1427] border border-white/10 rounded-xl px-3 py-1.5 text-xs text-slate-200 placeholder-slate-500 focus:ring-1 focus:ring-emerald-500 focus:outline-none"
            />
            {showSuggestions && filteredSuggestions.length > 0 && (
                <div className="absolute top-full left-0 w-full mt-1 bg-slate-900 border border-slate-700 rounded-xl shadow-xl z-50 max-h-36 overflow-y-auto">
                    {filteredSuggestions.map(tag => (
                        <button
                            key={tag}
                            type="button"
                            onClick={() => {
                                onAddTag(tag);
                                setInputValue('');
                                setShowSuggestions(false);
                            }}
                            className="w-full text-left px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800 hover:text-white"
                        >
                            {tag}
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
};

type SimTimelineRow =
    | {
          kind: 'work';
          shiftIdx0: number;
          displayIndex: number;
          slotIndex?: number;
          dateLabel: string;
          startTime: Date;
          endTime: Date;
          startHHMM: string;
          endHHMM: string;
          durationH: number;
          cumulativeH: number;
          totalH: number;
          teamName: string;
          manpower: number;
          hasConflict: boolean;
          conflictDetail?: string;
          note?: string;
      }
    | {
          kind: 'off';
          dateLabel: string;
          reason: string;
      };

interface SimulatedTaskResult {
    task: SchedulingTaskData;
    discipline: string;
    calendar: WorkCalendar | null;
    mode: '24H' | 'SHIFT';
    isMultiShift24H: boolean;
    shiftMaxH: number;
    startDate: Date;
    endDate: Date;
    primaryTeam: string;
    isNewPrimaryTeam: boolean;
    slotTeams: string[];
    slotAvailabilities: TeamSlotAvailability[][];
    blocks: ShiftBlock[];
    timelineRows: SimTimelineRow[];
    skippedDaysCount: number;
    conflictCount: number;
    overlapHours: number;
    existingTeamsInDisc: string[];
}

export const SchedulingModal: React.FC<SchedulingModalProps> = ({
    isOpen,
    onClose,
    onApply,
    allTasks,
    scheduledTasks,
    selectedTasks,
    defaultStartDate,
    autoStartDate,
    defaultMaxHours,
    shiftStartTime = '08:00',
    lastTasksByTeam,
    availableTags,
    shutdownStart,
    shutdownEnd,
    lastScheduledTaskId = null,
    calendars = [],
    defaultCalendarId = '',
    onOpenCalendarManager,
    initialPredecessorIds,
    initialRelation,
}) => {
    // ── LEFT PANE CONFIGURATION STATE ─────────────────────────────────────────
    const [teamAssignments, setTeamAssignments] = useState<Record<string, string>>({});
    const [customNewTeamNames, setCustomNewTeamNames] = useState<Record<string, string>>({});
    const [teamTags, setTeamTags] = useState<Record<string, string[]>>({});
    const [selectedCalendarId, setSelectedCalendarId] = useState<string>(defaultCalendarId || calendars[0]?.id || '');
    const [usePerTaskCalendar, setUsePerTaskCalendar] = useState<boolean>(false);
    const [calendarIdByTask, setCalendarIdByTask] = useState<Record<number, string>>({});
    const [maxHoursByTask, setMaxHoursByTask] = useState<Record<number, number>>({});
    const [preferred24HShiftH, setPreferred24HShiftH] = useState<number>(() => {
        try {
            const raw = parseFloat(localStorage.getItem('planex_preferred_24h_shift_h') || '');
            return !isNaN(raw) && raw > 0 && raw < 24 ? raw : 12;
        } catch {
            return 12;
        }
    });
    const updatePreferred24HShiftH = (h: number) => {
        if (!isNaN(h) && h > 0 && h < 24) {
            setPreferred24HShiftH(h);
            try {
                localStorage.setItem('planex_preferred_24h_shift_h', String(h));
            } catch { }
        }
    };

    const [maxHours, setMaxHours] = useState(12.0);
    const [executionMode, setExecutionMode] = useState<'24H' | 'SHIFT'>('SHIFT');
    const [workDayStart, setWorkDayStart] = useState(shiftStartTime || '08:00');
    const [isWorkDayStartManual, setIsWorkDayStartManual] = useState(false);
    const [manualStartDate, setManualStartDate] = useState('');
    const [predecessorIds, setPredecessorIds] = useState<number[]>([]);
    const [relation, setRelation] = useState<'FS' | 'SS'>('FS');
    const [schedulingMode, setSchedulingMode] = useState<'manual' | 'dependency'>('dependency');
    const [isCritical, setIsCritical] = useState(false);
    const [predecessorWarning, setPredecessorWarning] = useState(false);
    const [isOverviewExpanded, setIsOverviewExpanded] = useState(false);

    // ── INLINE 24H SLOT & SHIFT OVERRIDES (LIVE, ZERO EXTRA POPUP!) ───────────
    // User manual choices for 24H slots: taskId -> slotIdx -> teamName
    const [slotOverridesByTask, setSlotOverridesByTask] = useState<Record<number, Record<number, string>>>({});
    // Individual shift overrides when syncBySlot is OFF: taskId -> shiftIdx0 -> teamName
    const [shiftOverridesByTask, setShiftOverridesByTask] = useState<Record<number, Record<number, string>>>({});
    // Per-task explicit team override in SHIFT mode (optional, e.g. from 1-click Radar)
    const [regularTeamOverrideByTask, setRegularTeamOverrideByTask] = useState<Record<number, string>>({});
    const [active24HTaskId, setActive24HTaskId] = useState<number | null>(null);
    const [editingSlotKey, setEditingSlotKey] = useState<string | null>(null); // `${taskId}:${slotIdx}`
    const [slotEditValue, setSlotEditValue] = useState('');
    const [editingShiftKey, setEditingShiftKey] = useState<string | null>(null); // `${taskId}:${shiftIdx0}`
    const [shiftEditValue, setShiftEditValue] = useState('');
    const [syncBySlot, setSyncBySlot] = useState(true);

    // ── RIGHT PANE STUDIO TABS & AUXILIARY MODALS ─────────────────────────────
    const [rightStudioTab, setRightStudioTab] = useState<'timeline' | 'gantt' | 'radar'>('timeline');
    const [ganttZoomMode, setGanttZoomMode] = useState<'full' | 'focus'>('full');
    const [ganttShowAllTeams, setGanttShowAllTeams] = useState<boolean>(true);
    const [activeSimTaskFilter, setActiveSimTaskFilter] = useState<number | 'ALL'>('ALL');
    const [radarDiscipline, setRadarDiscipline] = useState<string>('');
    const [groupTimelineByDay, setGroupTimelineByDay] = useState<boolean>(true);
    const [radarExactManpower, setRadarExactManpower] = useState<boolean>(true);
    const [radarFreeOnly, setRadarFreeOnly] = useState<boolean>(true);
    const [radarHideRotations, setRadarHideRotations] = useState<boolean>(false);
    const [radarAllowForceAssign, setRadarAllowForceAssign] = useState<boolean>(false);
    const [radarStatusFilter, setRadarStatusFilter] = useState<'all' | 'free' | 'partial' | 'busy'>('all');
    const [inspectedRadarTeam, setInspectedRadarTeam] = useState<{ discipline: string; teamName: string } | null>(null);
    const [showOverrunConfirmModal, setShowOverrunConfirmModal] = useState<boolean>(false);
    const [isTasksForGapModalOpen, setIsTasksForGapModalOpen] = useState(false);
    const [currentGapDuration, setCurrentGapDuration] = useState(0);
    const [currentGapDiscipline, setCurrentGapDiscipline] = useState<string | null>(null);
    const [isAllTeamsStatusModalOpen, setAllTeamsStatusModalOpen] = useState(false);
    const [viewingTeamTasksData, setViewingTeamTasksData] = useState<{ name: string; tasks: SchedulingTaskData[] } | null>(null);

    const involvedDisciplines = useMemo(
        () => [...new Set(selectedTasks.map(t => t.DISCIPLINE).filter(Boolean))],
        [selectedTasks]
    );

    const requiredHoursPerDiscipline = useMemo(() => {
        const map: Record<string, number> = {};
        selectedTasks.forEach(t => {
            const d = t.DISCIPLINE || '';
            map[d] = (map[d] || 0) + (t.DUREE || 0);
        });
        return map;
    }, [selectedTasks]);

    const activeCalendar = useMemo<WorkCalendar | null>(() => {
        if (!calendars || calendars.length === 0) return null;
        return calendars.find(c => c.id === selectedCalendarId) || calendars.find(c => c.id === defaultCalendarId) || calendars[0];
    }, [calendars, selectedCalendarId, defaultCalendarId]);

    const activeCalendarSignature = useMemo(() => {
        if (!activeCalendar) return '';
        const intervalsSig = (activeCalendar.dailyIntervals || []).map(iv => `${iv.start}-${iv.end}`).join(',');
        return `${activeCalendar.id}|${activeCalendar.mode}|${activeCalendar.shiftDurationH}|${intervalsSig}`;
    }, [activeCalendar]);

    const applyCalendarToForm = (cal: WorkCalendar) => {
        setExecutionMode(cal.mode);
        if (cal.mode === 'SHIFT') {
            if (cal.shiftDurationH > 0) setMaxHours(cal.shiftDurationH);
            if (cal.dailyIntervals?.[0]?.start) {
                setWorkDayStart(cal.dailyIntervals[0].start);
                setIsWorkDayStartManual(true);
            }
        } else {
            setMaxHours(preferred24HShiftH);
        }
    };

    const handleSelectCalendar = (calId: string) => {
        setSelectedCalendarId(calId);
        const cal = calendars.find(c => c.id === calId);
        if (cal) applyCalendarToForm(cal);
    };

    useEffect(() => {
        if (isOpen && activeCalendar) {
            applyCalendarToForm(activeCalendar);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isOpen, activeCalendarSignature]);

    // Initialize cockpit on open
    useEffect(() => {
        if (!isOpen) return;
        const initialCalId = selectedTasks[0]?.calendarId || defaultCalendarId || calendars[0]?.id || '';
        setSelectedCalendarId(initialCalId);
        const matchedCal = calendars.find(c => c.id === initialCalId);

        const initCalMap: Record<number, string> = {};
        const initMaxMap: Record<number, number> = {};
        const distinctExistingCals = new Set<string>();
        selectedTasks.forEach(t => {
            const cid = t.calendarId || defaultCalendarId || calendars[0]?.id || '';
            initCalMap[t.id] = cid;
            if (t.calendarId) distinctExistingCals.add(t.calendarId);
            const tCal = calendars.find(c => c.id === cid);
            if (tCal?.mode === 'SHIFT' && tCal.shiftDurationH > 0) {
                initMaxMap[t.id] = tCal.shiftDurationH;
            } else {
                initMaxMap[t.id] =
                    t.isScheduled && t['MAX HOUR'] && Number(t['MAX HOUR']) > 0 && Number(t['MAX HOUR']) < 24
                        ? Number(t['MAX HOUR'])
                        : preferred24HShiftH;
            }
        });
        setCalendarIdByTask(initCalMap);
        setMaxHoursByTask(initMaxMap);
        setUsePerTaskCalendar(selectedTasks.length > 1 && distinctExistingCals.size > 1);

        const baseDate = defaultStartDate ? new Date(defaultStartDate) : shutdownStart ? new Date(shutdownStart) : new Date();
        if (!defaultStartDate && !shutdownStart) baseDate.setHours(8, 0, 0, 0);
        const defaultHH = String(baseDate.getHours()).padStart(2, '0');
        const defaultMM = String(baseDate.getMinutes()).padStart(2, '0');
        const localIso = new Date(baseDate.getTime() - baseDate.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
        setManualStartDate(localIso);

        // Pre-populate existing scheduled predecessors (explicit visual-flow prefill takes priority)
        const selectedIdSet = new Set(selectedTasks.map(t => t.id));
        const explicitPreds = Array.isArray(initialPredecessorIds)
            ? initialPredecessorIds.filter(
                  pid => !selectedIdSet.has(pid) && scheduledTasks.some(st => st.id === pid && st.isScheduled)
              )
            : [];
        const inheritedPreds =
            explicitPreds.length > 0
                ? explicitPreds
                : selectedTasks.length === 1
                  ? (selectedTasks[0].predecessor || []).filter(
                        pid => !selectedIdSet.has(pid) && scheduledTasks.some(st => st.id === pid && st.isScheduled)
                    )
                  : [];

        if (inheritedPreds.length > 0) {
            setSchedulingMode('dependency');
            setPredecessorIds(inheritedPreds);
        } else if (autoStartDate) {
            setSchedulingMode('dependency');
            setPredecessorIds([]);
        } else {
            setSchedulingMode('manual');
            setPredecessorIds([]);
        }

        if (matchedCal) {
            applyCalendarToForm(matchedCal);
        } else {
            setMaxHours(defaultMaxHours > 0 ? defaultMaxHours : 8);
            const has24HTask = selectedTasks.some(t => t.mode === '24H');
            setExecutionMode(has24HTask ? '24H' : 'SHIFT');
            setWorkDayStart(defaultStartDate ? `${defaultHH}:${defaultMM}` : shiftStartTime || '08:00');
            setIsWorkDayStartManual(false);
        }

        setRelation(initialRelation === 'SS' ? 'SS' : 'FS');
        setIsCritical(selectedTasks.length === 1 ? !!selectedTasks[0].isKeyEvent : false);
        setPredecessorWarning(false);
        setIsOverviewExpanded(false);

        const initialAssignments = involvedDisciplines.reduce((acc, discipline) => {
            acc[discipline] = 'Nouvelle Équipe';
            return acc;
        }, {} as Record<string, string>);
        setTeamAssignments(initialAssignments);
        setCustomNewTeamNames({});
        setTeamTags({});
        setSlotOverridesByTask({});
        setShiftOverridesByTask({});
        setRegularTeamOverrideByTask({});
        setActive24HTaskId(selectedTasks[0]?.id ?? null);
        setActiveSimTaskFilter('ALL');
        setRightStudioTab('timeline');
        setRadarDiscipline(involvedDisciplines[0] || '');
        setEditingSlotKey(null);
        setEditingShiftKey(null);
        setSyncBySlot(true);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isOpen]);

    // Effective anchor start date
    const effectiveStartDate = useMemo(() => {
        if (schedulingMode === 'manual') return manualStartDate || null;
        if (predecessorIds.length === 0) return null;
        let maxPredEnd = new Date(0);
        predecessorIds.forEach(id => {
            const pred = allTasks.find(t => t.id === id);
            if (pred && pred['END DATE'] && pred['END DATE'].getTime() > maxPredEnd.getTime()) {
                maxPredEnd = pred['END DATE'];
            }
        });
        if (maxPredEnd.getTime() === 0) return null;
        const d = new Date(maxPredEnd.getTime() - maxPredEnd.getTimezoneOffset() * 60000);
        return d.toISOString().slice(0, 16);
    }, [schedulingMode, manualStartDate, predecessorIds, allTasks]);

    useEffect(() => {
        if (!isOpen || isWorkDayStartManual || !effectiveStartDate) return;
        const d = new Date(effectiveStartDate);
        if (!isNaN(d.getTime())) {
            setWorkDayStart(`${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`);
        }
    }, [isOpen, isWorkDayStartManual, effectiveStartDate]);

    const lastAddedPredecessor = useMemo(() => {
        if (scheduledTasks.length === 0) return null;
        if (lastScheduledTaskId !== null && lastScheduledTaskId !== undefined) {
            const exact = scheduledTasks.find(t => t.id === lastScheduledTaskId);
            if (exact) return exact;
        }
        return scheduledTasks[scheduledTasks.length - 1] || null;
    }, [scheduledTasks, lastScheduledTaskId]);

    const recentScheduledTasks = useMemo(() => {
        const list = [...scheduledTasks].filter(t => t.isScheduled && t['END DATE']);
        list.sort((a, b) => (b['END DATE']?.getTime() || 0) - (a['END DATE']?.getTime() || 0));
        if (lastAddedPredecessor) {
            const filtered = list.filter(t => t.id !== lastAddedPredecessor.id);
            return [lastAddedPredecessor, ...filtered].slice(0, 4);
        }
        return list.slice(0, 4);
    }, [scheduledTasks, lastAddedPredecessor]);

    const selectedPredecessors = useMemo(
        () => allTasks.filter(t => predecessorIds.includes(t.id)),
        [allTasks, predecessorIds]
    );

    // ═══════════════════════════════════════════════════════════════════════════
    // CORE REAL-TIME SIMULATION ENGINE (CASCADING FS / SS + 24H SLOTS + CALENDARS)
    // ═══════════════════════════════════════════════════════════════════════════
    const excludeSet = useMemo(() => new Set(selectedTasks.map(t => t.id)), [selectedTasks]);
    const otherScheduledTasks = useMemo(
        () => scheduledTasks.filter(t => !excludeSet.has(t.id)),
        [scheduledTasks, excludeSet]
    );

    const liveEngine = useMemo(() => {
        if (!isOpen || !effectiveStartDate || selectedTasks.length === 0) return null;
        const baseStart = new Date(effectiveStartDate);
        if (isNaN(baseStart.getTime())) return null;

        const sortedTasks = [...selectedTasks].sort((a, b) =>
            a.predecessor?.includes(b.id) ? 1 : b.predecessor?.includes(a.id) ? -1 : 0
        );

        const virtualScheduled: SchedulingTaskData[] = [...otherScheduledTasks];
        const mintedByDisc: Record<string, string[]> = {};
        const seriesMintedTeamByDisc: Record<string, string> = {};
        const internalEndById = new Map<number, Date>();
        let sequentialCursor = new Date(baseStart);

        const taskResults: SimulatedTaskResult[] = [];

        for (const task of sortedTasks) {
            const disc = task.DISCIPLINE || involvedDisciplines[0] || '';
            if (!mintedByDisc[disc]) mintedByDisc[disc] = [];

            const tCalId =
                usePerTaskCalendar && selectedTasks.length > 1
                    ? calendarIdByTask[task.id] || selectedCalendarId
                    : selectedCalendarId;
            const tCal = calendars.find(c => c.id === tCalId) || activeCalendar;
            const tMode: '24H' | 'SHIFT' =
                usePerTaskCalendar && selectedTasks.length > 1
                    ? tCal?.mode || 'SHIFT'
                    : executionMode;
            const tMaxH =
                usePerTaskCalendar && selectedTasks.length > 1
                    ? tMode === 'SHIFT' && tCal?.shiftDurationH
                        ? tCal.shiftDurationH
                        : maxHoursByTask[task.id] || preferred24HShiftH
                    : maxHours;
            const tWorkStart =
                usePerTaskCalendar && selectedTasks.length > 1
                    ? tCal?.dailyIntervals?.[0]?.start || workDayStart
                    : workDayStart;

            let maxInternalPredEnd = new Date(0);
            (task.predecessor || []).forEach(pid => {
                const pEnd = internalEndById.get(pid);
                if (pEnd && pEnd.getTime() > maxInternalPredEnd.getTime()) maxInternalPredEnd = pEnd;
            });

            const rawTaskStart = new Date(
                relation === 'SS'
                    ? Math.max(baseStart.getTime(), maxInternalPredEnd.getTime())
                    : Math.max(sequentialCursor.getTime(), maxInternalPredEnd.getTime())
            );

            const isMultiShift24H = tMode === '24H' && tMaxH > 0 && (task.DUREE || 0) > tMaxH;
            const existingInDisc = getAllTeamsForDiscipline(virtualScheduled, disc);
            const realExistingSet = new Set(getAllTeamsForDiscipline(otherScheduledTasks, disc));

            let finalBlocks: ShiftBlock[] = [];
            let chosenSlots: string[] = [];
            let slotAvailabilities: TeamSlotAvailability[][] = [];
            let primaryTeam = '';
            let isNewPrimaryTeam = false;
            let taskStart = rawTaskStart;
            let taskEnd = new Date(rawTaskStart.getTime() + (task.DUREE || 0) * 3_600_000);

            if (isMultiShift24H) {
                const rawSlotCount = getRotationTeamCount(tMaxH);
                const placeholders = Array.from({ length: rawSlotCount }, (_, i) => `__SLOT_${i}__`);
                const skeleton = buildContinuous24HBlocks(
                    rawTaskStart,
                    task.DUREE || 0,
                    tMaxH,
                    task.EFFECTIF || 1,
                    placeholders
                );
                const activeSlotCount = Math.min(rawSlotCount, Math.max(1, skeleton.length));
                const taskSlotOverrides = slotOverridesByTask[task.id] || {};
                const taskShiftOverrides = shiftOverridesByTask[task.id] || {};

                for (let sIdx = 0; sIdx < activeSlotCount; sIdx++) {
                    const slotBlocks = skeleton.filter(b => b.slotIndex === sIdx);
                    const avails = existingInDisc.map(tm =>
                        checkTeamAvailabilityForBlocks(
                            virtualScheduled,
                            disc,
                            tm,
                            slotBlocks,
                            task.EFFECTIF || 1,
                            excludeSet,
                            tMaxH
                        )
                    );
                    const score = (a: TeamSlotAvailability) => {
                        if (a.status === 'free' && a.manpowerMatch) return 0;
                        if (a.status === 'free') return 1;
                        if (a.status === 'partial') return 2;
                        return 3;
                    };
                    avails.sort((a, b) => score(a) - score(b));
                    slotAvailabilities.push(avails);

                    const manualSlotChoice = taskSlotOverrides[sIdx]?.trim();
                    if (manualSlotChoice) {
                        chosenSlots.push(manualSlotChoice);
                        if (!existingInDisc.includes(manualSlotChoice) && !mintedByDisc[disc].includes(manualSlotChoice)) {
                            mintedByDisc[disc].push(manualSlotChoice);
                        }
                    } else {
                        const bestFree = avails.find(
                            a => a.status === 'free' && a.manpowerMatch && !chosenSlots.includes(a.teamType)
                        );
                        if (bestFree) {
                            chosenSlots.push(bestFree.teamType);
                        } else {
                            const fresh = getNextAvailableTeamName(
                                [...existingInDisc, ...mintedByDisc[disc]],
                                chosenSlots,
                                disc
                            );
                            chosenSlots.push(fresh);
                            mintedByDisc[disc].push(fresh);
                        }
                    }
                }

                finalBlocks = buildContinuous24HBlocks(
                    rawTaskStart,
                    task.DUREE || 0,
                    tMaxH,
                    task.EFFECTIF || 1,
                    chosenSlots
                ).map((b, idx) =>
                    taskShiftOverrides[idx] ? { ...b, teamType: taskShiftOverrides[idx] } : b
                );

                if (finalBlocks.length > 0) {
                    taskStart = finalBlocks[0].startTime;
                    taskEnd = finalBlocks[finalBlocks.length - 1].endTime;
                    primaryTeam = finalBlocks[0].teamType;
                    isNewPrimaryTeam = !realExistingSet.has(primaryTeam);
                }
            } else {
                // Regular SHIFT mode (or single-block short 24H task)
                const explicitOverride = regularTeamOverrideByTask[task.id]?.trim();
                const discAssignment = teamAssignments[disc] || 'Nouvelle Équipe';
                const customName = customNewTeamNames[disc]?.trim();

                if (explicitOverride) {
                    primaryTeam = explicitOverride;
                    isNewPrimaryTeam = !realExistingSet.has(primaryTeam);
                } else if (discAssignment !== 'Nouvelle Équipe') {
                    primaryTeam = discAssignment;
                    isNewPrimaryTeam = false;
                } else if (relation === 'FS' && seriesMintedTeamByDisc[disc]) {
                    // In Series (FS), reuse the newly minted team across consecutive tasks of the same discipline
                    primaryTeam = seriesMintedTeamByDisc[disc];
                    isNewPrimaryTeam = true;
                } else if (customName && mintedByDisc[disc].length === 0) {
                    primaryTeam = customName;
                    isNewPrimaryTeam = true;
                    mintedByDisc[disc].push(primaryTeam);
                    if (relation === 'FS') seriesMintedTeamByDisc[disc] = primaryTeam;
                } else {
                    primaryTeam = getNextAvailableTeamName(
                        [...existingInDisc, ...mintedByDisc[disc]],
                        [],
                        disc
                    );
                    isNewPrimaryTeam = true;
                    mintedByDisc[disc].push(primaryTeam);
                    if (relation === 'FS') seriesMintedTeamByDisc[disc] = primaryTeam;
                }

                if (tMode === 'SHIFT' && tCal && tCal.mode === 'SHIFT') {
                    const { startDate: cStart, endDate: cEnd, blocks } = buildCalendarWorkBlocks(
                        rawTaskStart,
                        task.DUREE || 0,
                        tCal,
                        primaryTeam,
                        task.EFFECTIF || 1
                    );
                    taskStart = cStart;
                    taskEnd = cEnd;
                    finalBlocks = blocks.map((b, i) => ({
                        shiftIndex: b.shiftIndex || i + 1,
                        slotIndex: 0,
                        teamType: b.teamType || primaryTeam,
                        startTime: new Date(b.startTime),
                        endTime: new Date(b.endTime),
                        durationH: b.durationH,
                        manpower: task.EFFECTIF || 1,
                    }));
                } else if (tMode === 'SHIFT' && tMaxH > 0 && (task.DUREE || 0) > tMaxH) {
                    const daily = buildRegularDailyBlocks(
                        rawTaskStart,
                        task.DUREE || 0,
                        tMaxH,
                        tCal?.dailyIntervals?.[0]?.start || tWorkStart || '08:00',
                        primaryTeam,
                        task.EFFECTIF || 1
                    );
                    finalBlocks = daily.map((b, i) => ({
                        shiftIndex: b.shiftIndex || i + 1,
                        slotIndex: 0,
                        teamType: b.teamType || primaryTeam,
                        startTime: new Date(b.startTime),
                        endTime: new Date(b.endTime),
                        durationH: b.durationH,
                        manpower: task.EFFECTIF || 1,
                    }));
                    if (finalBlocks.length > 0) {
                        taskStart = finalBlocks[0].startTime;
                        taskEnd = finalBlocks[finalBlocks.length - 1].endTime;
                    }
                } else {
                    finalBlocks = [
                        {
                            shiftIndex: 1,
                            slotIndex: 0,
                            teamType: primaryTeam,
                            startTime: taskStart,
                            endTime: taskEnd,
                            durationH: task.DUREE || 0,
                            manpower: task.EFFECTIF || 1,
                        },
                    ];
                }
            }

            // Build timeline rows (interleaving skipped off/holiday days) + exact per-block conflict check
            const blocksByDay = new Map<string, { block: ShiftBlock; idx0: number }[]>();
            let conflictCount = 0;
            let overlapMs = 0;
            const blockConflictMap = new Map<number, string>();

            finalBlocks.forEach((b, idx0) => {
                const k = toLocalDateKey(b.startTime);
                if (!blocksByDay.has(k)) blocksByDay.set(k, []);
                blocksByDay.get(k)!.push({ block: b, idx0 });

                const busyOnTeam = getTeamBusyIntervals(virtualScheduled, disc, b.teamType);
                const bs = b.startTime.getTime();
                const be = b.endTime.getTime();
                for (const iv of busyOnTeam) {
                    const ov = Math.min(be, iv.end.getTime()) - Math.max(bs, iv.start.getTime());
                    if (ov > 60_000) {
                        conflictCount++;
                        overlapMs += ov;
                        blockConflictMap.set(idx0, `Chevauche « ${iv.taskName} » (${(ov / 3_600_000).toFixed(1)}h)`);
                        break;
                    }
                }
            });

            const timelineRows: SimTimelineRow[] = [];
            let skippedDaysCount = 0;
            const firstDay = new Date(Math.min(rawTaskStart.getTime(), taskStart.getTime()));
            firstDay.setHours(0, 0, 0, 0);
            const lastDay = new Date(taskEnd.getTime());
            lastDay.setHours(0, 0, 0, 0);

            let cumH = 0;
            let dispIdx = 1;
            const totalH = task.DUREE || 0;
            const dayCursor = new Date(firstDay);
            let safety = 0;
            while (dayCursor.getTime() <= lastDay.getTime() && safety < 400) {
                safety++;
                const dayKey = toLocalDateKey(dayCursor);
                const dayItems = blocksByDay.get(dayKey);
                if (dayItems && dayItems.length > 0) {
                    dayItems.forEach(({ block: b, idx0 }) => {
                        cumH = Math.round((cumH + b.durationH) * 100) / 100;
                        let note: string | undefined;
                        if (tMode === 'SHIFT' && finalBlocks.length > 1) {
                            if (dispIdx === 1 && b.durationH < (tCal?.shiftDurationH || tMaxH)) {
                                note = `Fin de poste à ${fmtHHMM(b.endTime)} → reprise prochain jour ouvré`;
                            }
                        }
                        timelineRows.push({
                            kind: 'work',
                            shiftIdx0: idx0,
                            displayIndex: dispIdx++,
                            slotIndex: b.slotIndex,
                            dateLabel: fmtDayShort(b.startTime),
                            startTime: b.startTime,
                            endTime: b.endTime,
                            startHHMM: fmtHHMM(b.startTime),
                            endHHMM:
                                b.endTime.getDate() !== b.startTime.getDate() && fmtHHMM(b.endTime) === '00:00'
                                    ? '24:00'
                                    : fmtHHMM(b.endTime),
                            durationH: b.durationH,
                            cumulativeH: Math.min(totalH, cumH),
                            totalH,
                            teamName: b.teamType,
                            manpower: b.manpower,
                            hasConflict: blockConflictMap.has(idx0),
                            conflictDetail: blockConflictMap.get(idx0),
                            note,
                        });
                    });
                } else if (tCal && tMode === 'SHIFT') {
                    const ivs = getWorkingIntervalsForDate(dayCursor, tCal);
                    if (ivs.length === 0) {
                        skippedDaysCount++;
                        let reason = 'Jour non ouvré (Week-end OFF)';
                        const ex = (tCal.workingExceptions || []).find(e => e.date === dayKey);
                        if (ex && (!ex.intervals || ex.intervals.length === 0)) {
                            reason = `Exception chômée${ex.name ? ` : ${ex.name}` : ''}`;
                        } else if (tCal.holidaysEnabled) {
                            const hol = (tCal.holidays || []).find(h => h.enabled && h.date === dayKey);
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

            internalEndById.set(task.id, taskEnd);
            if (relation === 'FS') {
                sequentialCursor = taskEnd;
            }

            // Push virtual scheduled task so subsequent tasks in this batch see its reservations!
            virtualScheduled.push(makeVirtualScheduledTask(task, finalBlocks, tMode, primaryTeam));

            taskResults.push({
                task,
                discipline: disc,
                calendar: tCal || null,
                mode: tMode,
                isMultiShift24H,
                shiftMaxH: tMaxH,
                startDate: taskStart,
                endDate: taskEnd,
                primaryTeam,
                isNewPrimaryTeam,
                slotTeams: chosenSlots,
                slotAvailabilities,
                blocks: finalBlocks,
                timelineRows,
                skippedDaysCount,
                conflictCount,
                overlapHours: overlapMs / 3_600_000,
                existingTeamsInDisc: Array.from(new Set([...existingInDisc, ...chosenSlots])),
            });
        }

        // Batch KPIs + Live Site Peak Manpower Impact
        const minStartMs = Math.min(...taskResults.map(r => r.startDate.getTime()));
        const maxEndMs = Math.max(...taskResults.map(r => r.endDate.getTime()));
        const totalNetWorkH = taskResults.reduce((s, r) => s + (r.task.DUREE || 0), 0);
        const totalHH = taskResults.reduce((s, r) => s + (r.task.DUREE || 0) * (r.task.EFFECTIF || 1), 0);
        const calendarSpanH = Math.max(0, (maxEndMs - minStartMs) / 3_600_000);

        const realExistingAllDisc = new Set<string>();
        involvedDisciplines.forEach(d => {
            getAllTeamsForDiscipline(otherScheduledTasks, d).forEach(tm =>
                realExistingAllDisc.add(`${d}::${tm.toLowerCase()}`)
            );
        });

        const batchTeamsMap = new Map<string, { discipline: string; teamName: string; manpower: number; isNew: boolean }>();
        const newSimulatedSlices: { startMs: number; endMs: number; manpower: number; teamKey: string; discipline: string; label: string }[] = [];

        taskResults.forEach(r => {
            r.blocks.forEach(b => {
                const key = `${r.discipline}::${b.teamType.trim().toLowerCase()}`;
                const prev = batchTeamsMap.get(key);
                if (!prev || b.manpower > prev.manpower) {
                    batchTeamsMap.set(key, {
                        discipline: r.discipline,
                        teamName: b.teamType.trim(),
                        manpower: b.manpower,
                        isNew: !realExistingAllDisc.has(key),
                    });
                }
                newSimulatedSlices.push({
                    startMs: b.startTime.getTime(),
                    endMs: b.endTime.getTime(),
                    manpower: b.manpower,
                    teamKey: `${r.discipline}::${b.teamType.trim()}`,
                    discipline: r.discipline,
                    label: r.task['GLOBAL TASKS'],
                });
            });
        });

        let totalMobilizedBatch = 0;
        let newTeamsCount = 0;
        batchTeamsMap.forEach(v => {
            totalMobilizedBatch += v.manpower;
            if (v.isNew) newTeamsCount++;
        });
        const batchSimPeak = computeSweepPeak(newSimulatedSlices);

        const existingSlices = extractTaskSlices(otherScheduledTasks);
        const combinedSlices = [...existingSlices, ...newSimulatedSlices];
        const windowPeakBefore = computeSweepPeak(existingSlices, minStartMs, maxEndMs);
        const windowPeakAfter = computeSweepPeak(combinedSlices, minStartMs, maxEndMs);
        const globalPeakBefore = computeSweepPeak(existingSlices);
        const globalPeakAfter = computeSweepPeak(combinedSlices);

        const totalConflicts = taskResults.reduce((s, r) => s + r.conflictCount, 0);
        const totalOverlapH = taskResults.reduce((s, r) => s + r.overlapHours, 0);
        const totalSkippedDays = taskResults.reduce((s, r) => s + r.skippedDaysCount, 0);

        const shutdownEndDate = shutdownEnd ? new Date(shutdownEnd) : null;
        const overrunHours =
            shutdownEndDate && !isNaN(shutdownEndDate.getTime()) && maxEndMs > shutdownEndDate.getTime()
                ? (maxEndMs - shutdownEndDate.getTime()) / 3_600_000
                : 0;
        const marginBeforeEndH =
            shutdownEndDate && !isNaN(shutdownEndDate.getTime()) && maxEndMs <= shutdownEndDate.getTime()
                ? (shutdownEndDate.getTime() - maxEndMs) / 3_600_000
                : 0;

        return {
            taskResults,
            minStart: new Date(minStartMs),
            maxEnd: new Date(maxEndMs),
            minStartMs,
            maxEndMs,
            totalNetWorkH,
            totalHH,
            calendarSpanH,
            distinctTeamsCount: batchTeamsMap.size,
            distinctTeamsList: Array.from(batchTeamsMap.values()),
            newTeamsCount,
            totalMobilizedBatch,
            batchSimPeak,
            windowPeakBefore,
            windowPeakAfter,
            deltaWindowPeak: windowPeakAfter - windowPeakBefore,
            globalPeakBefore,
            globalPeakAfter,
            deltaGlobalPeak: globalPeakAfter - globalPeakBefore,
            totalConflicts,
            totalOverlapH,
            totalSkippedDays,
            overrunHours,
            marginBeforeEndH,
            existingSlices,
            newSimulatedSlices,
        };
    }, [
        isOpen,
        effectiveStartDate,
        selectedTasks,
        otherScheduledTasks,
        involvedDisciplines,
        usePerTaskCalendar,
        calendarIdByTask,
        selectedCalendarId,
        calendars,
        activeCalendar,
        executionMode,
        maxHoursByTask,
        preferred24HShiftH,
        maxHours,
        workDayStart,
        relation,
        slotOverridesByTask,
        shiftOverridesByTask,
        regularTeamOverrideByTask,
        teamAssignments,
        customNewTeamNames,
        excludeSet,
        shutdownEnd,
    ]);

    // Keep active24HTaskId pointing to a valid 24H task when mode/selection changes
    const multi24HTaskResults = useMemo(
        () => (liveEngine ? liveEngine.taskResults.filter(r => r.isMultiShift24H) : []),
        [liveEngine]
    );

    useEffect(() => {
        if (multi24HTaskResults.length === 0) return;
        if (!active24HTaskId || !multi24HTaskResults.some(r => r.task.id === active24HTaskId)) {
            setActive24HTaskId(multi24HTaskResults[0].task.id);
        }
    }, [multi24HTaskResults, active24HTaskId]);

    // Existing teams info for Regular (SHIFT) disciplines & Radar tab
    const teamSchedulingInfo = useMemo(() => {
        const info: Record<
            string,
            {
                availability: number;
                gaps: { start: Date; end: Date; duration: number }[];
                tasks: SchedulingTaskData[];
                manpower: number;
                busyDuringSimWindow: number;
                simWindowHours: number;
                isRotation: boolean;
                totalPlannedHours: number;
                restBeforeSimHours: number | null;
                busyIntervals: { start: Date; end: Date; taskId: number; manpower: number }[];
                nextFreeLabel: string | null;
            }
        > = {};

        const allKnownTeams = new Set<string>();
        lastTasksByTeam.forEach((_, key) => allKnownTeams.add(key));
        otherScheduledTasks.forEach(task => {
            if (!task.isScheduled || !task.DISCIPLINE) return;
            if (task.shiftAssignments && task.shiftAssignments.length > 0) {
                task.shiftAssignments.forEach(s => {
                    if (s.teamType) allKnownTeams.add(`${task.DISCIPLINE} ${s.teamType.trim()}`);
                });
            } else if (task["TYPE D'EQUIPE"]) {
                allKnownTeams.add(`${task.DISCIPLINE} ${task["TYPE D'EQUIPE"].trim()}`);
            }
        });

        const winStartMs = liveEngine
            ? liveEngine.minStartMs
            : effectiveStartDate
              ? new Date(effectiveStartDate).getTime()
              : Date.now();
        const winEndMs = liveEngine ? liveEngine.maxEndMs : winStartMs + maxHours * 3_600_000;

        const targetDayStart = new Date(winStartMs);
        targetDayStart.setHours(0, 0, 0, 0);
        const targetDayEnd = new Date(winStartMs);
        targetDayEnd.setHours(23, 59, 59, 999);

        allKnownTeams.forEach(fullTeamName => {
            const matchedDisc = involvedDisciplines.find(d => fullTeamName.startsWith(`${d} `));
            const disc = matchedDisc || fullTeamName.split(' ')[0];
            const teamOnly = fullTeamName.substring(disc.length + 1);
            const intervals = getTeamBusyIntervals(otherScheduledTasks, disc, teamOnly);

            const hoursOnTargetDay = intervals.reduce((sum, iv) => {
                const ov = Math.max(
                    0,
                    Math.min(iv.end.getTime(), targetDayEnd.getTime()) -
                        Math.max(iv.start.getTime(), targetDayStart.getTime())
                );
                return sum + ov / 3_600_000;
            }, 0);

            const busyDuringSimWindow = intervals.reduce((sum, iv) => {
                const ov = Math.max(0, Math.min(iv.end.getTime(), winEndMs) - Math.max(iv.start.getTime(), winStartMs));
                return sum + ov / 3_600_000;
            }, 0);

            let latestConflictEnd: Date | null = null;
            intervals.forEach(iv => {
                if (iv.start.getTime() < winEndMs && iv.end.getTime() > winStartMs) {
                    if (!latestConflictEnd || iv.end.getTime() > latestConflictEnd.getTime()) {
                        latestConflictEnd = iv.end;
                    }
                }
            });

            const availability = Math.max(0, maxHours - hoursOnTargetDay);
            const manpower = intervals.length > 0 ? Math.max(...intervals.map(i => i.manpower)) : 0;
            const teamTaskIds = new Set(intervals.map(i => i.taskId));
            const teamTasks = otherScheduledTasks.filter(t => teamTaskIds.has(t.id));

            const gaps: { start: Date; end: Date; duration: number }[] = [];
            for (let i = 0; i < intervals.length - 1; i++) {
                const gapMs = intervals[i + 1].start.getTime() - intervals[i].end.getTime();
                if (gapMs > 5 * 60 * 1000) {
                    gaps.push({
                        start: intervals[i].end,
                        end: intervals[i + 1].start,
                        duration: gapMs / 3_600_000,
                    });
                }
            }

            const simWindowHours = Math.max(1, (winEndMs - winStartMs) / 3_600_000);
            const isRotation = teamTasks.some(
                t => (t.shiftAssignments && t.shiftAssignments.length > 1) || (t['MAX HOUR'] || 0) >= 24
            );
            const totalPlannedHours =
                Math.round(
                    intervals.reduce(
                        (s, iv) => s + Math.max(0, iv.end.getTime() - iv.start.getTime()) / 3_600_000,
                        0
                    ) * 10
                ) / 10;

            let latestEndBeforeMs: number | null = null;
            intervals.forEach(iv => {
                if (iv.end.getTime() <= winStartMs) {
                    if (latestEndBeforeMs === null || iv.end.getTime() > latestEndBeforeMs) {
                        latestEndBeforeMs = iv.end.getTime();
                    }
                }
            });
            const restBeforeSimHours =
                latestEndBeforeMs !== null
                    ? Math.round(((winStartMs - latestEndBeforeMs) / 3_600_000) * 10) / 10
                    : null;

            info[fullTeamName] = {
                availability,
                gaps,
                tasks: teamTasks,
                manpower,
                busyDuringSimWindow,
                simWindowHours,
                isRotation,
                totalPlannedHours,
                restBeforeSimHours,
                busyIntervals: intervals,
                nextFreeLabel: latestConflictEnd ? fmtShortDT(latestConflictEnd) : null,
            };
        });

        return info;
    }, [otherScheduledTasks, maxHours, effectiveStartDate, lastTasksByTeam, involvedDisciplines, liveEngine]);

    if (!isOpen) return null;

    // ── SLOT & SHIFT INTERACTION HANDLERS ─────────────────────────────────────
    const setTaskSlotTeam = (taskId: number, slotIdx: number, teamName: string) => {
        setSlotOverridesByTask(prev => ({
            ...prev,
            [taskId]: { ...(prev[taskId] || {}), [slotIdx]: teamName },
        }));
        if (syncBySlot) {
            // Clear individual shift overrides on that slot so slot choice propagates cleanly
            setShiftOverridesByTask(prev => {
                if (!prev[taskId]) return prev;
                const copy = { ...prev };
                delete copy[taskId];
                return copy;
            });
        }
    };

    const setSingleShiftTeam = (taskId: number, shiftIdx0: number, slotIdx: number | undefined, teamName: string) => {
        if (syncBySlot && slotIdx !== undefined) {
            setTaskSlotTeam(taskId, slotIdx, teamName);
        } else {
            setShiftOverridesByTask(prev => ({
                ...prev,
                [taskId]: { ...(prev[taskId] || {}), [shiftIdx0]: teamName },
            }));
        }
    };

    // ── 1-CLICK DIRECT APPLY (WITH OVERRUN SAFETY CHECK) ──────────────────────
    const handleCommitSchedule = (e?: React.FormEvent, bypassOverrunCheck = false) => {
        if (e) e.preventDefault();

        if (schedulingMode === 'dependency' && predecessorIds.length === 0) {
            setPredecessorWarning(true);
            return;
        }
        if (!effectiveStartDate || !liveEngine) return;

        if (!bypassOverrunCheck && liveEngine.overrunHours > 0) {
            setShowOverrunConfirmModal(true);
            return;
        }
        setShowOverrunConfirmModal(false);

        // Emit helpful live notifications before committing (respects ON/OFF toggle)
        const newTeamsCreated = liveEngine.distinctTeamsList
            .filter(t => t.isNew)
            .map(t => `${t.teamName} (${t.manpower}p)`);
        if (newTeamsCreated.length > 0) {
            emitSchedulingToast({
                tone: 'info',
                title: `✨ ${newTeamsCreated.length} nouvelle(s) équipe(s) créée(s)`,
                message: newTeamsCreated.slice(0, 3).join(', ') + (newTeamsCreated.length > 3 ? ` +${newTeamsCreated.length - 3}` : ''),
            });
        }
        if (liveEngine.deltaGlobalPeak > 0) {
            emitSchedulingToast({
                tone: 'warning',
                title: `📈 Pic chantier : ${liveEngine.globalPeakBefore}p → ${liveEngine.globalPeakAfter}p (+${liveEngine.deltaGlobalPeak}p)`,
                message: 'Le pic simultané global de l’arrêt a augmenté sur ce créneau.',
            });
        }
        if (liveEngine.totalSkippedDays > 0) {
            emitSchedulingToast({
                tone: 'info',
                title: `📅 ${liveEngine.totalSkippedDays} jour(s) non ouvré(s) sauté(s)`,
                message: 'Report automatique selon les règles du calendrier (week-ends / fériés).',
            });
        }
        emitSchedulingToast({
            tone: liveEngine.overrunHours > 0 ? 'warning' : 'success',
            title: `✅ ${selectedTasks.length} tâche${selectedTasks.length > 1 ? 's' : ''} ordonnancée${selectedTasks.length > 1 ? 's' : ''}`,
            message: `${fmtShortDT(liveEngine.minStart)} → ${fmtShortDT(liveEngine.maxEnd)}${liveEngine.overrunHours > 0 ? ` (+${liveEngine.overrunHours.toFixed(1)}h hors arrêt)` : ''}`,
        });

        const resolvedAssignments: Record<string, string> = {};
        involvedDisciplines.forEach(disc => {
            const firstForDisc = liveEngine.taskResults.find(r => r.discipline === disc);
            if (firstForDisc) {
                resolvedAssignments[disc] = firstForDisc.primaryTeam;
            } else {
                const raw = teamAssignments[disc] || 'Nouvelle Équipe';
                resolvedAssignments[disc] =
                    raw === 'Nouvelle Équipe' && customNewTeamNames[disc]?.trim()
                        ? customNewTeamNames[disc].trim()
                        : raw;
            }
        });

        const shiftBlocksByTaskId: Record<number, ShiftBlock[]> = {};
        const teamAssignmentByTaskId: Record<number, string> = {};
        const calendarIdByTaskId: Record<number, string> = {};
        const executionModeByTaskId: Record<number, '24H' | 'SHIFT'> = {};
        const maxHoursByTaskId: Record<number, number> = {};

        liveEngine.taskResults.forEach(r => {
            teamAssignmentByTaskId[r.task.id] = r.primaryTeam;
            if (r.calendar) calendarIdByTaskId[r.task.id] = r.calendar.id;
            executionModeByTaskId[r.task.id] = r.mode;
            maxHoursByTaskId[r.task.id] = r.shiftMaxH;
            if (r.isMultiShift24H && r.blocks.length > 0) {
                shiftBlocksByTaskId[r.task.id] = r.blocks;
            }
        });

        onApply({
            teamAssignments: resolvedAssignments,
            maxHours,
            startDate: effectiveStartDate,
            predecessorIds: schedulingMode === 'dependency' ? predecessorIds : [],
            relation,
            isCritical,
            teamTags,
            executionMode,
            workDayStart,
            calendarId: selectedCalendarId || undefined,
            calendarIdByTaskId: Object.keys(calendarIdByTaskId).length > 0 ? calendarIdByTaskId : undefined,
            executionModeByTaskId,
            maxHoursByTaskId,
            teamAssignmentByTaskId,
            shiftBlocksByTaskId: Object.keys(shiftBlocksByTaskId).length > 0 ? shiftBlocksByTaskId : undefined,
        });
    };

    const totalSelectedHH = selectedTasks.reduce((s, t) => s + (t.DUREE || 0) * (t.EFFECTIF || 1), 0);
    const active24HResult =
        multi24HTaskResults.find(r => r.task.id === active24HTaskId) || multi24HTaskResults[0] || null;

    // Disciplines that have at least 1 non-24H-rotation task
    const regularDisciplines = involvedDisciplines.filter(disc =>
        liveEngine
            ? liveEngine.taskResults.some(r => r.discipline === disc && !r.isMultiShift24H)
            : executionMode === 'SHIFT'
    );

    const activeRadarDisc = radarDiscipline && involvedDisciplines.includes(radarDiscipline)
        ? radarDiscipline
        : involvedDisciplines[0] || '';

    return (
        <div
            className="fixed inset-0 z-[150] w-screen h-screen bg-[#040814] text-slate-100 flex flex-col overflow-hidden"
            role="dialog"
            aria-modal="true"
            onClick={e => e.stopPropagation()}
        >
            {/* Auxiliary Modals */}
            <TasksForGapModal
                isOpen={isTasksForGapModalOpen}
                onClose={() => setIsTasksForGapModalOpen(false)}
                gapDuration={currentGapDuration}
                allTasks={allTasks}
                discipline={currentGapDiscipline}
            />
            <AllTeamsStatusModal
                isOpen={isAllTeamsStatusModalOpen}
                onClose={() => setAllTeamsStatusModalOpen(false)}
                allScheduledTasks={otherScheduledTasks}
                involvedDisciplines={involvedDisciplines}
                maxHours={maxHours}
                schedulingDate={effectiveStartDate}
                checkAvailabilityInterval={liveEngine ? { start: liveEngine.minStart, end: liveEngine.maxEnd } : null}
                hasStartDate={!!effectiveStartDate}
                shiftStartTime={shiftStartTime}
                shutdownStart={shutdownStart}
                shutdownEnd={shutdownEnd}
                requiredHoursPerDiscipline={requiredHoursPerDiscipline}
                requiredManpowerPerDiscipline={selectedTasks.reduce<Record<string, number>>((acc, t) => {
                    if (t.DISCIPLINE) acc[t.DISCIPLINE] = Math.max(acc[t.DISCIPLINE] || 0, t.EFFECTIF || 0);
                    return acc;
                }, {})}
                targetTaskSummary={
                    selectedTasks.length === 1
                        ? `${selectedTasks[0]['GLOBAL TASKS']} · ${selectedTasks[0].DUREE}h · ${selectedTasks[0].EFFECTIF || 1}p`
                        : `${selectedTasks.length} tâches sélectionnées`
                }
                onSelectTeam={(discipline, teamType) => {
                    if (active24HResult && active24HResult.discipline === discipline) {
                        setTaskSlotTeam(active24HResult.task.id, 0, teamType);
                    } else {
                        setTeamAssignments(prev => ({ ...prev, [discipline]: teamType }));
                    }
                    setAllTeamsStatusModalOpen(false);
                }}
            />
            <TeamTasksModal
                isOpen={!!viewingTeamTasksData}
                onClose={() => setViewingTeamTasksData(null)}
                teamName={viewingTeamTasksData?.name || ''}
                tasks={viewingTeamTasksData?.tasks || []}
            />

            {/* ═══════════════════════════════════════════════════════════════════
                TOP TACTICAL COMMAND BAR (FIXED)
               ═══════════════════════════════════════════════════════════════════ */}
            <header className="h-16 px-5 bg-[#070e20] border-b border-white/[0.08] flex items-center justify-between gap-4 flex-shrink-0">
                <div className="flex items-center gap-3.5 min-w-0">
                    <div
                        className="w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 shadow-lg shadow-emerald-500/20"
                        style={{ background: 'linear-gradient(135deg, #10b981, #059669)' }}
                    >
                        <svg xmlns="http://www.w3.org/2000/svg" className="w-5 h-5 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.2}>
                            <path strokeLinecap="round" strokeLinejoin="round" d="M13 10V3L4 14h7v7l9-11h-7z" />
                        </svg>
                    </div>
                    <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-[10px] font-black uppercase tracking-[0.2em] text-emerald-400">
                                Moteur d&apos;Ordonnancement Temps Réel
                            </span>
                            {involvedDisciplines.map(d => (
                                <span
                                    key={d}
                                    className="text-[10px] font-black uppercase px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/35 text-emerald-200"
                                >
                                    {d}
                                </span>
                            ))}
                            <span className="text-[10px] font-mono font-bold text-slate-400">
                                {selectedTasks.length} tâche{selectedTasks.length > 1 ? 's' : ''} · {totalSelectedHH.toFixed(0)} H-H
                            </span>
                        </div>
                        <h2 className="text-sm sm:text-base font-black text-white truncate">
                            {selectedTasks.length === 1
                                ? `${selectedTasks[0]['GLOBAL TASKS']} (${selectedTasks[0].DUREE}h · ${selectedTasks[0].EFFECTIF || 1} pers.)`
                                : `Lot de ${selectedTasks.length} tâches — ${relation === 'SS' ? 'Exécution en PARALLÈLE (SS)' : 'Exécution en SÉRIE (FS)'}`}
                        </h2>
                    </div>
                </div>

                {/* Live Telemetry Pills */}
                <div className="hidden xl:flex items-center gap-2 flex-shrink-0">
                    {liveEngine ? (
                        <>
                            <span
                                className={`px-3 py-1.5 rounded-xl text-[11px] font-black border ${
                                    liveEngine.totalConflicts === 0
                                        ? 'bg-emerald-500/12 border-emerald-500/35 text-emerald-300'
                                        : 'bg-red-500/15 border-red-500/40 text-red-300'
                                }`}
                            >
                                {liveEngine.totalConflicts === 0
                                    ? '🟢 0 Conflit Horaire'
                                    : `🔴 ${liveEngine.totalConflicts} Conflit(s) (${liveEngine.totalOverlapH.toFixed(1)}h)`}
                            </span>

                            <span
                                className={`px-3 py-1.5 rounded-xl text-[11px] font-black border ${
                                    liveEngine.deltaGlobalPeak > 0
                                        ? 'bg-amber-500/12 border-amber-500/35 text-amber-300'
                                        : 'bg-cyan-500/12 border-cyan-500/35 text-cyan-300'
                                }`}
                                title="Impact en direct sur le pic simultané global du chantier"
                            >
                                {liveEngine.deltaGlobalPeak > 0
                                    ? `📊 Pic Chantier : ${liveEngine.globalPeakBefore}p → ${liveEngine.globalPeakAfter}p (+${liveEngine.deltaGlobalPeak}p)`
                                    : `📊 Pic Chantier maîtrisé : ${liveEngine.globalPeakAfter}p (sans hausse)`}
                            </span>

                            <span
                                className={`px-3 py-1.5 rounded-xl text-[11px] font-black border ${
                                    liveEngine.overrunHours > 0
                                        ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                                        : 'bg-white/[0.04] border-white/10 text-slate-300'
                                }`}
                            >
                                {liveEngine.overrunHours > 0
                                    ? `🟠 Dépasse fin arrêt (+${liveEngine.overrunHours.toFixed(1)}h)`
                                    : '🟢 Dans la fenêtre d’arrêt'}
                            </span>
                        </>
                    ) : (
                        <span className="px-3 py-1.5 rounded-xl text-[11px] font-black bg-amber-500/15 border border-amber-500/35 text-amber-300">
                            ⚡ En attente du choix de prédécesseur ou date
                        </span>
                    )}
                </div>

                {/* Action Buttons */}
                <div className="flex items-center gap-2.5 flex-shrink-0">
                    <NotificationToggleButton compact />

                    <button
                        type="button"
                        onClick={onClose}
                        className="px-3.5 py-2 rounded-xl text-xs font-bold text-slate-300 hover:text-white bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 transition-all"
                    >
                        ✕ Annuler
                    </button>

                    <button
                        type="button"
                        onClick={() => handleCommitSchedule()}
                        className={`flex items-center gap-2 font-black py-2.5 px-5 rounded-xl text-xs sm:text-sm transition-all shadow-lg active:scale-95 ${
                            !liveEngine
                                ? 'bg-slate-700 text-slate-300 cursor-not-allowed opacity-70'
                                : liveEngine.overrunHours > 0
                                  ? 'bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 shadow-amber-500/25'
                                  : 'bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-white shadow-emerald-500/25'
                        }`}
                    >
                        {liveEngine && liveEngine.overrunHours > 0 ? (
                            <>
                                <span>⚠️</span>
                                <span>Appliquer (+{liveEngine.overrunHours.toFixed(0)}h hors arrêt)</span>
                            </>
                        ) : (
                            <>
                                <svg xmlns="http://www.w3.org/2000/svg" className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                                </svg>
                                <span>Appliquer l&apos;Ordonnancement</span>
                            </>
                        )}
                    </button>
                </div>
            </header>

            {/* ═══════════════════════════════════════════════════════════════════
                MAIN FULL-SCREEN SPLIT WORKSPACE (LEFT CONTROLS / RIGHT LIVE STUDIO)
               ═══════════════════════════════════════════════════════════════════ */}
            <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 lg:grid-rows-1 min-h-0 overflow-hidden">
                {/* ───────────────────────────────────────────────────────────────
                    LEFT PANE (5 COLS ~42%) : CAUSAL ENGINE CONTROLS + INLINE SLOTS
                   ─────────────────────────────────────────────────────────────── */}
                <form
                    onSubmit={handleCommitSchedule}
                    className="lg:col-span-5 h-full min-h-0 overflow-y-auto border-r border-white/[0.08] bg-[#070d1c] p-4 sm:p-5 space-y-4 custom-scrollbar"
                >
                    {/* ═══ BLOC 1 : STRATÉGIE DE DÉMARRAGE & ENCHAÎNEMENT (#1 PRIORITY!) ═══ */}
                    <section
                        className={`relative z-30 rounded-2xl border overflow-visible transition-all ${
                            predecessorWarning && schedulingMode === 'dependency' && predecessorIds.length === 0
                                ? 'border-red-500/60 bg-red-500/[0.04]'
                                : 'border-white/[0.08] bg-white/[0.02]'
                        }`}
                    >
                        <div className="px-4 py-2.5 bg-white/[0.03] border-b border-white/[0.06] rounded-t-2xl flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2.5">
                                <span className="w-5 h-5 rounded-md bg-amber-500/20 text-amber-300 text-[11px] font-black flex items-center justify-center">
                                    1
                                </span>
                                <span className="text-xs font-black uppercase tracking-wider text-slate-200">
                                    Ancrage Temporel &amp; Enchaînement
                                </span>
                            </div>
                            {effectiveStartDate && (
                                <span className="text-[11px] font-mono font-bold text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 px-2 py-0.5 rounded-lg">
                                    ⚡ Départ : {fmtShortDT(new Date(effectiveStartDate))}
                                </span>
                            )}
                        </div>

                        <div className="p-3.5 space-y-3">
                            {/* Mode Tabs — Clean 50/50 choice (no confusing Auto mode) */}
                            <div className="grid grid-cols-2 gap-1.5 p-1 bg-black/30 rounded-xl">
                                <TabButton
                                    active={schedulingMode === 'dependency'}
                                    onClick={() => setSchedulingMode('dependency')}
                                >
                                    🔗 Prédécesseur
                                </TabButton>
                                <TabButton
                                    active={schedulingMode === 'manual'}
                                    onClick={() => {
                                        setSchedulingMode('manual');
                                        setPredecessorWarning(false);
                                    }}
                                >
                                    📅 Date Spécifique
                                </TabButton>
                            </div>

                            {schedulingMode === 'dependency' ? (
                                <div className="space-y-2.5">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                        <span className="text-[11px] font-bold text-slate-300">
                                            Tâche(s) prédécesseur(s) <span className="text-red-400">*</span>
                                        </span>
                                        {lastAddedPredecessor && (
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    const exists = predecessorIds.includes(lastAddedPredecessor.id);
                                                    setPredecessorIds(
                                                        exists
                                                            ? predecessorIds.filter(id => id !== lastAddedPredecessor.id)
                                                            : [...predecessorIds, lastAddedPredecessor.id]
                                                    );
                                                    setPredecessorWarning(false);
                                                }}
                                                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[10px] font-black border transition-all active:scale-95 ${
                                                    predecessorIds.includes(lastAddedPredecessor.id)
                                                        ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200'
                                                        : 'bg-indigo-500/15 hover:bg-indigo-500/30 border-indigo-400/40 text-indigo-200'
                                                }`}
                                            >
                                                <span>⚡ Dernière :</span>
                                                <span className="truncate max-w-[175px]">
                                                    {lastAddedPredecessor['GLOBAL TASKS']}
                                                </span>
                                                {lastAddedPredecessor['END DATE'] && (
                                                    <span className="font-mono opacity-80">
                                                        ({fmtShortDT(lastAddedPredecessor['END DATE'])})
                                                    </span>
                                                )}
                                            </button>
                                        )}
                                    </div>

                                    <TaskSelector
                                        tasks={allTasks.filter(t => t.isScheduled && !excludeSet.has(t.id))}
                                        selectedIds={predecessorIds}
                                        onChange={ids => {
                                            setPredecessorIds(ids);
                                            if (ids.length > 0) setPredecessorWarning(false);
                                        }}
                                        placeholder="Rechercher ou cocher un prédécesseur..."
                                        lastScheduledTaskId={lastAddedPredecessor?.id ?? null}
                                        defaultSort="recent"
                                    />

                                    {selectedPredecessors.length > 0 && (
                                        <div className="space-y-1.5">
                                            {selectedPredecessors.map(pred => (
                                                <div
                                                    key={pred.id}
                                                    className="px-3 py-2 rounded-xl bg-black/30 border border-white/[0.06] border-l-2 border-l-sky-400 flex items-center justify-between gap-2 text-xs"
                                                >
                                                    <div className="min-w-0">
                                                        <p className="font-bold text-slate-200 truncate">
                                                            {pred['GLOBAL TASKS']}
                                                        </p>
                                                        <p className="text-[10px] text-slate-400">
                                                            {pred.DISCIPLINE} · {formatDisplayTeam(pred["TYPE D'EQUIPE"] || '', pred.DISCIPLINE)}
                                                        </p>
                                                    </div>
                                                    <span className="font-mono text-[11px] font-bold text-emerald-300 shrink-0">
                                                        Fin {pred['END DATE'] ? fmtShortDT(pred['END DATE']) : '—'}
                                                    </span>
                                                </div>
                                            ))}
                                        </div>
                                    )}

                                    {predecessorWarning && predecessorIds.length === 0 && (
                                        <p className="text-xs font-bold text-red-300 bg-red-500/15 border border-red-500/30 rounded-xl px-3 py-2">
                                            ⚠️ Sélectionnez au moins un prédécesseur (ou passez en Date Spécifique).
                                        </p>
                                    )}
                                </div>
                            ) : (
                                <div className="space-y-2">
                                    <div className="flex items-center justify-between gap-2">
                                        <label className="text-[11px] font-bold text-slate-300">
                                            Date &amp; Heure de démarrage
                                        </label>
                                        {shutdownStart && (
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    const d = new Date(shutdownStart);
                                                    if (!isNaN(d.getTime())) {
                                                        const iso = new Date(d.getTime() - d.getTimezoneOffset() * 60000)
                                                            .toISOString()
                                                            .slice(0, 16);
                                                        setManualStartDate(iso);
                                                    }
                                                }}
                                                className="text-[10px] font-black text-cyan-300 hover:text-cyan-200 bg-cyan-500/10 border border-cyan-500/25 px-2 py-0.5 rounded-md"
                                            >
                                                🏁 Début d&apos;arrêt
                                            </button>
                                        )}
                                    </div>
                                    <input
                                        type="datetime-local"
                                        value={manualStartDate}
                                        onChange={e => setManualStartDate(e.target.value)}
                                        className="w-full bg-[#0d162b] border border-slate-700 focus:border-emerald-500 rounded-xl px-3 py-2 text-xs font-mono font-bold text-white focus:outline-none"
                                    />
                                </div>
                            )}

                            {/* Relation FS (Series) vs SS (Parallel) — compare live! */}
                            <div className="pt-1 border-t border-white/[0.06]">
                                <div className="flex items-center justify-between mb-1.5">
                                    <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                                        Mode d&apos;enchaînement {selectedTasks.length > 1 ? `(${selectedTasks.length} tâches)` : ''}
                                    </span>
                                    {selectedTasks.length > 1 && (
                                        <span className="text-[10px] text-emerald-300 font-semibold">
                                            Comparez l&apos;impact à droite en 1 clic →
                                        </span>
                                    )}
                                </div>
                                <div className="grid grid-cols-2 gap-1.5 p-1 bg-black/30 rounded-xl">
                                    <TabButton active={relation === 'FS'} onClick={() => setRelation('FS')}>
                                        🔗 SÉRIE (Fin → Début)
                                    </TabButton>
                                    <TabButton active={relation === 'SS'} onClick={() => setRelation('SS')}>
                                        ⚡ PARALLÈLE (Début → Début)
                                    </TabButton>
                                </div>
                            </div>
                        </div>
                    </section>

                    {/* ═══ BLOC 2 : CALENDRIER DE TRAVAIL & RELÈVE ═══ */}
                    <section className="rounded-2xl border border-white/[0.08] bg-white/[0.02] overflow-hidden">
                        <div className="px-4 py-2.5 bg-white/[0.03] border-b border-white/[0.06] flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2.5">
                                <span className="w-5 h-5 rounded-md bg-indigo-500/20 text-indigo-300 text-[11px] font-black flex items-center justify-center">
                                    2
                                </span>
                                <span className="text-xs font-black uppercase tracking-wider text-slate-200">
                                    Calendrier &amp; Régime de Relève
                                </span>
                            </div>

                            <div className="flex items-center gap-1.5">
                                {selectedTasks.length > 1 && calendars.length > 0 && (
                                    <div className="flex items-center bg-[#080f1f] p-0.5 rounded-lg border border-slate-700/80">
                                        <button
                                            type="button"
                                            onClick={() => setUsePerTaskCalendar(false)}
                                            className={`px-2 py-0.5 rounded-md text-[10px] font-black uppercase ${
                                                !usePerTaskCalendar
                                                    ? 'bg-emerald-500 text-slate-950'
                                                    : 'text-slate-400 hover:text-white'
                                            }`}
                                        >
                                            🔗 Commun
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setUsePerTaskCalendar(true)}
                                            className={`px-2 py-0.5 rounded-md text-[10px] font-black uppercase ${
                                                usePerTaskCalendar
                                                    ? 'bg-indigo-500 text-white'
                                                    : 'text-slate-400 hover:text-white'
                                            }`}
                                        >
                                            🎛️ Par tâche
                                        </button>
                                    </div>
                                )}
                                {onOpenCalendarManager && (
                                    <button
                                        type="button"
                                        onClick={onOpenCalendarManager}
                                        className="text-[10px] font-black uppercase px-2.5 py-1 rounded-lg bg-blue-500/15 hover:bg-blue-500/25 border border-blue-500/35 text-blue-300"
                                    >
                                        ⚙️ Gérer
                                    </button>
                                )}
                            </div>
                        </div>

                        <div className="p-3.5 space-y-3">
                            {usePerTaskCalendar && selectedTasks.length > 1 && calendars.length > 0 ? (
                                <div className="space-y-2 max-h-56 overflow-y-auto pr-1 custom-scrollbar">
                                    {selectedTasks.map(task => {
                                        const tCalId = calendarIdByTask[task.id] || selectedCalendarId;
                                        const tCal = calendars.find(c => c.id === tCalId) || activeCalendar;
                                        const is24H = tCal?.mode === '24H';
                                        const tMaxH = is24H
                                            ? maxHoursByTask[task.id] || preferred24HShiftH
                                            : tCal?.shiftDurationH || 8;
                                        return (
                                            <div key={task.id} className="rounded-xl bg-[#091124] border border-slate-700/80 p-2.5 space-y-2">
                                                <div className="flex items-center justify-between gap-2">
                                                    <span className="text-xs font-bold text-white truncate">
                                                        {task['GLOBAL TASKS']} ({task.DUREE}h)
                                                    </span>
                                                    <span className="text-[10px] font-black text-indigo-300 shrink-0">
                                                        {is24H ? `🔄 24H · ${tMaxH}h` : `☀️ ${tMaxH}h/j`}
                                                    </span>
                                                </div>
                                                <div className="flex flex-wrap items-center gap-1.5">
                                                    <select
                                                        value={tCalId}
                                                        onChange={e => {
                                                            const nextId = e.target.value;
                                                            setCalendarIdByTask(prev => ({ ...prev, [task.id]: nextId }));
                                                            const chosen = calendars.find(c => c.id === nextId);
                                                            if (chosen) {
                                                                setMaxHoursByTask(prev => ({
                                                                    ...prev,
                                                                    [task.id]:
                                                                        chosen.mode === 'SHIFT' && chosen.shiftDurationH > 0
                                                                            ? chosen.shiftDurationH
                                                                            : preferred24HShiftH,
                                                                }));
                                                            }
                                                        }}
                                                        className="flex-1 min-w-[180px] bg-[#0e172a] border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-bold text-white focus:outline-none"
                                                    >
                                                        {calendars.map(cal => (
                                                            <option key={cal.id} value={cal.id}>
                                                                {cal.id === defaultCalendarId ? '⭐ ' : ''}
                                                                {cal.name} — {formatCalendarSummary(cal)}
                                                            </option>
                                                        ))}
                                                    </select>
                                                    {is24H &&
                                                        [12, 8, 6].map(h => (
                                                            <button
                                                                key={h}
                                                                type="button"
                                                                onClick={() => {
                                                                    setMaxHoursByTask(prev => ({ ...prev, [task.id]: h }));
                                                                    updatePreferred24HShiftH(h);
                                                                }}
                                                                className={`px-2 py-1 rounded-lg text-[10px] font-black border ${
                                                                    tMaxH === h
                                                                        ? 'bg-indigo-500 border-indigo-400 text-white'
                                                                        : 'bg-slate-900 border-slate-700 text-slate-300'
                                                                }`}
                                                            >
                                                                {h}h
                                                            </button>
                                                        ))}
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            ) : (
                                <>
                                    {calendars.length > 0 && (
                                        <div className="space-y-1.5">
                                            <select
                                                value={selectedCalendarId}
                                                onChange={e => handleSelectCalendar(e.target.value)}
                                                className="w-full bg-[#0d162b] border border-slate-700 focus:border-emerald-500 rounded-xl px-3 py-2.5 text-xs font-bold text-white focus:outline-none"
                                            >
                                                {calendars.map(cal => (
                                                    <option key={cal.id} value={cal.id}>
                                                        {cal.id === defaultCalendarId ? '⭐ ' : ''}
                                                        {cal.name} — {formatCalendarSummary(cal)}
                                                    </option>
                                                ))}
                                            </select>
                                            {activeCalendar && (
                                                <div className="flex items-center justify-between text-[10px] text-slate-400 px-1">
                                                    <span>
                                                        Règles : <strong className="text-slate-200">{formatCalendarSummary(activeCalendar)}</strong>
                                                    </span>
                                                    <span className={executionMode === '24H' ? 'text-indigo-300 font-bold' : 'text-emerald-300 font-bold'}>
                                                        {executionMode === '24H'
                                                            ? `🔄 ${getRotationTeamCount(maxHours)} éq. × ${maxHours}h`
                                                            : `☀️ 1 éq. × ${maxHours}h/j`}
                                                    </span>
                                                </div>
                                            )}
                                        </div>
                                    )}

                                    {executionMode === '24H' && (
                                        <div className="rounded-xl bg-indigo-500/10 border border-indigo-500/30 p-2.5 flex flex-wrap items-center justify-between gap-2">
                                            <span className="text-[11px] font-black text-indigo-200">
                                                🔄 Durée par poste de relève :
                                            </span>
                                            <div className="flex items-center gap-1.5">
                                                {[
                                                    { h: 12, label: '12h (2 éq.)' },
                                                    { h: 8, label: '8h (3 éq.)' },
                                                    { h: 6, label: '6h (4 éq.)' },
                                                ].map(p => (
                                                    <button
                                                        key={p.h}
                                                        type="button"
                                                        onClick={() => {
                                                            setMaxHours(p.h);
                                                            updatePreferred24HShiftH(p.h);
                                                        }}
                                                        className={`px-2.5 py-1 rounded-lg text-[10px] font-black border transition-all ${
                                                            maxHours === p.h
                                                                ? 'bg-indigo-500 border-indigo-400 text-white shadow'
                                                                : 'bg-[#091020] border-slate-700 text-slate-300 hover:text-white'
                                                        }`}
                                                    >
                                                        {p.label}
                                                    </button>
                                                ))}
                                                <input
                                                    type="number"
                                                    min="1"
                                                    max="24"
                                                    step="0.5"
                                                    value={maxHours}
                                                    onChange={e => {
                                                        const v = parseFloat(e.target.value);
                                                        if (!isNaN(v) && v > 0 && v <= 24) {
                                                            setMaxHours(v);
                                                            if (v < 24) updatePreferred24HShiftH(v);
                                                        }
                                                    }}
                                                    className="w-14 bg-[#091020] border border-slate-700 rounded-lg px-1.5 py-1 text-center text-xs font-mono font-bold text-white"
                                                />
                                            </div>
                                        </div>
                                    )}
                                </>
                            )}
                        </div>
                    </section>

                    {/* ═══ BLOC 3 : ASSIGNATION DIRECTE DES ÉQUIPES & SLOTS 24H (INLINE!) ═══ */}
                    <section className="rounded-2xl border border-white/[0.08] bg-white/[0.02] overflow-hidden">
                        <div className="px-4 py-2.5 bg-white/[0.03] border-b border-white/[0.06] flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2.5">
                                <span className="w-5 h-5 rounded-md bg-sky-500/20 text-sky-300 text-[11px] font-black flex items-center justify-center">
                                    3
                                </span>
                                <span className="text-xs font-black uppercase tracking-wider text-slate-200">
                                    Équipes &amp; Slots Jour / Nuit (Temps Réel)
                                </span>
                            </div>
                            <button
                                type="button"
                                onClick={() => setRightStudioTab('radar')}
                                className="text-[10px] font-black text-cyan-300 hover:text-cyan-200 bg-cyan-500/10 border border-cyan-500/25 px-2.5 py-1 rounded-lg"
                            >
                                👥 Radar 1-Clic →
                            </button>
                        </div>

                        <div className="p-3.5 space-y-3.5">
                            {/* Waiting placeholder when 24H mode awaits predecessor selection */}
                            {!liveEngine && regularDisciplines.length === 0 && (
                                <div className="rounded-xl bg-indigo-500/[0.07] border border-dashed border-indigo-500/30 p-3.5 text-xs text-slate-300 flex items-center gap-3">
                                    <span className="text-lg">🔄</span>
                                    <div>
                                        <p className="font-bold text-indigo-200">
                                            Allocation automatique des Slots Jour / Nuit prête
                                        </p>
                                        <p className="text-[11px] text-slate-400 mt-0.5">
                                            Choisissez un prédécesseur à l&apos;étape 1 (ou à droite) pour afficher et éditer les équipes libres sur ce créneau.
                                        </p>
                                    </div>
                                </div>
                            )}

                            {/* A) INLINE 24H MULTI-SLOT ROTATION CARDS (NO MORE EXTRA POPUP!) */}
                            {multi24HTaskResults.length > 0 && active24HResult && (
                                <div className="space-y-3">
                                    {/* Task switcher tabs when multiple 24H tasks are selected */}
                                    {multi24HTaskResults.length > 1 && (
                                        <div className="flex flex-wrap gap-1.5 pb-2 border-b border-white/[0.06]">
                                            {multi24HTaskResults.map((r, idx) => {
                                                const isAct = r.task.id === active24HResult.task.id;
                                                return (
                                                    <button
                                                        key={r.task.id}
                                                        type="button"
                                                        onClick={() => {
                                                            setActive24HTaskId(r.task.id);
                                                            setActiveSimTaskFilter(r.task.id);
                                                        }}
                                                        className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold border transition-all flex items-center gap-1.5 max-w-full ${
                                                            isAct
                                                                ? 'bg-indigo-500/25 border-indigo-400 text-white'
                                                                : 'bg-black/30 border-white/10 text-slate-400 hover:text-white'
                                                        }`}
                                                    >
                                                        <span className="font-mono text-[10px] opacity-75">#{idx + 1}</span>
                                                        <span className="truncate max-w-[140px]">{r.task['GLOBAL TASKS']}</span>
                                                        <span
                                                            className={`w-2 h-2 rounded-full ${
                                                                r.conflictCount > 0 ? 'bg-red-400' : 'bg-emerald-400'
                                                            }`}
                                                        />
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    )}

                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                        {active24HResult.slotTeams.map((slotTeam, slotIdx) => {
                                            const slotAvails = active24HResult.slotAvailabilities[slotIdx] || [];
                                            const selectedAvail = slotAvails.find(a => a.teamType === slotTeam) || null;
                                            const slotLabel =
                                                slotIdx === 0
                                                    ? 'SLOT 1 (JOUR)'
                                                    : slotIdx === 1
                                                      ? 'SLOT 2 (RELÈVE / NUIT)'
                                                      : `SLOT ${slotIdx + 1} (RELÈVE)`;
                                            const editKey = `${active24HResult.task.id}:${slotIdx}`;
                                            const isEditingThisSlot = editingSlotKey === editKey;
                                            const reqMp = active24HResult.task.EFFECTIF || 1;

                                            // Compatible dropdown options: exact manpower first, plus current choice
                                            const dropdownAvails = slotAvails.filter(
                                                a => a.manpowerMatch || a.teamType === slotTeam
                                            );
                                            const nextFreshSuggestion = getNextAvailableTeamName(
                                                active24HResult.existingTeamsInDisc,
                                                active24HResult.slotTeams,
                                                active24HResult.discipline
                                            );

                                            return (
                                                <div
                                                    key={slotIdx}
                                                    className={`rounded-xl p-3 border transition-all ${
                                                        selectedAvail && selectedAvail.conflictCount > 0
                                                            ? 'bg-red-950/20 border-red-500/40'
                                                            : 'bg-[#0b1327] border-indigo-500/25'
                                                    }`}
                                                >
                                                    <div className="flex items-center justify-between gap-1 mb-2">
                                                        <span className="text-[10px] font-black uppercase tracking-wider text-indigo-300">
                                                            {slotIdx === 0 ? '☀️ ' : '🌙 '}
                                                            {slotLabel}
                                                        </span>
                                                        <span className="text-[9px] font-mono font-bold px-1.5 py-0.5 rounded bg-white/5 text-slate-300">
                                                            {reqMp} pers.
                                                        </span>
                                                    </div>

                                                    {isEditingThisSlot ? (
                                                        <div className="flex items-center gap-1 mb-2">
                                                            <input
                                                                type="text"
                                                                autoFocus
                                                                value={slotEditValue}
                                                                onChange={e => setSlotEditValue(e.target.value)}
                                                                onKeyDown={e => {
                                                                    if (e.key === 'Enter') {
                                                                        e.preventDefault();
                                                                        if (slotEditValue.trim()) {
                                                                            setTaskSlotTeam(
                                                                                active24HResult.task.id,
                                                                                slotIdx,
                                                                                slotEditValue.trim()
                                                                            );
                                                                        }
                                                                        setEditingSlotKey(null);
                                                                    } else if (e.key === 'Escape') {
                                                                        setEditingSlotKey(null);
                                                                    }
                                                                }}
                                                                className="flex-1 bg-slate-950 border border-emerald-400 rounded-lg px-2.5 py-1.5 text-xs font-bold text-white focus:outline-none"
                                                            />
                                                            <button
                                                                type="button"
                                                                onClick={() => {
                                                                    if (slotEditValue.trim()) {
                                                                        setTaskSlotTeam(
                                                                            active24HResult.task.id,
                                                                            slotIdx,
                                                                            slotEditValue.trim()
                                                                        );
                                                                    }
                                                                    setEditingSlotKey(null);
                                                                }}
                                                                className="px-2 py-1.5 rounded-lg bg-emerald-500 text-slate-950 text-xs font-black"
                                                            >
                                                                ✓
                                                            </button>
                                                        </div>
                                                    ) : (
                                                        <div className="flex items-center gap-1.5 mb-2">
                                                            <select
                                                                value={slotTeam}
                                                                onChange={e => {
                                                                    const val = e.target.value;
                                                                    if (val === '__NEW_SLOT_TEAM__') {
                                                                        setTaskSlotTeam(
                                                                            active24HResult.task.id,
                                                                            slotIdx,
                                                                            nextFreshSuggestion
                                                                        );
                                                                    } else {
                                                                        setTaskSlotTeam(active24HResult.task.id, slotIdx, val);
                                                                    }
                                                                }}
                                                                className="flex-1 min-w-0 bg-[#070d1b] border border-white/15 rounded-lg px-2.5 py-1.5 text-xs font-bold text-white focus:outline-none focus:border-emerald-400"
                                                            >
                                                                {!dropdownAvails.some(a => a.teamType === slotTeam) && (
                                                                    <option value={slotTeam}>
                                                                        ✨ {slotTeam} (Nouvelle · {reqMp}p)
                                                                    </option>
                                                                )}
                                                                {dropdownAvails.map(a => {
                                                                    const icon =
                                                                        a.status === 'free' && a.manpowerMatch
                                                                            ? '★'
                                                                            : a.status === 'free'
                                                                              ? '✅'
                                                                              : '🔴';
                                                                    const stLbl =
                                                                        a.status === 'free'
                                                                            ? 'Libre'
                                                                            : `Occupée (${a.conflictCount} confl.)`;
                                                                    return (
                                                                        <option key={a.teamType} value={a.teamType}>
                                                                            {icon} {a.teamType} — {stLbl} · {a.manpower || reqMp}p
                                                                        </option>
                                                                    );
                                                                })}
                                                                <option value="__NEW_SLOT_TEAM__">
                                                                    + Créer nouvelle équipe ({nextFreshSuggestion})
                                                                </option>
                                                            </select>
                                                            <button
                                                                type="button"
                                                                title="Renommer cette équipe"
                                                                onClick={() => {
                                                                    setEditingSlotKey(editKey);
                                                                    setSlotEditValue(slotTeam);
                                                                }}
                                                                className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 text-xs"
                                                            >
                                                                ✏️
                                                            </button>
                                                        </div>
                                                    )}

                                                    {/* Live Availability Evidence inside Slot Card */}
                                                    {selectedAvail ? (
                                                        <div className="text-[10px] space-y-1 bg-black/30 rounded-lg p-2 border border-white/[0.05]">
                                                            <div className="flex items-center justify-between">
                                                                <span
                                                                    className={`font-black ${
                                                                        selectedAvail.conflictCount === 0
                                                                            ? 'text-emerald-300'
                                                                            : 'text-red-300'
                                                                    }`}
                                                                >
                                                                    {selectedAvail.conflictCount === 0
                                                                        ? `✅ 100% libre (${selectedAvail.totalBlocksChecked}/${selectedAvail.totalBlocksChecked} postes)`
                                                                        : `🔴 ${selectedAvail.conflictCount} conflit(s) horaire`}
                                                                </span>
                                                                {selectedAvail.allBusyIntervals.length > 0 && (
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => {
                                                                            const ids = new Set(
                                                                                selectedAvail.allBusyIntervals.map(b => b.taskId)
                                                                            );
                                                                            setViewingTeamTasksData({
                                                                                name: `${active24HResult.discipline} ${slotTeam}`,
                                                                                tasks: otherScheduledTasks.filter(t => ids.has(t.id)),
                                                                            });
                                                                        }}
                                                                        className="text-[9px] font-black text-sky-300 hover:underline"
                                                                    >
                                                                        📋 Tâches ({selectedAvail.allBusyIntervals.length})
                                                                    </button>
                                                                )}
                                                            </div>
                                                            {selectedAvail.previousTask && (
                                                                <p className="text-slate-400 truncate" title={selectedAvail.previousTask.taskName}>
                                                                    ⬅️ Fin {fmtShortDT(selectedAvail.previousTask.end)}
                                                                    {selectedAvail.previousTask.restHours !== undefined && (
                                                                        <span className="text-emerald-300 font-mono ml-1">
                                                                            (Repos {selectedAvail.previousTask.restHours.toFixed(0)}h)
                                                                        </span>
                                                                    )}
                                                                </p>
                                                            )}
                                                        </div>
                                                    ) : (
                                                        <div className="text-[10px] text-emerald-300/90 bg-emerald-500/[0.06] border border-emerald-500/20 rounded-lg px-2.5 py-1.5 font-semibold">
                                                            ✨ Nouvelle équipe créée automatiquement ({reqMp} pers.)
                                                        </div>
                                                    )}
                                                </div>
                                            );
                                        })}
                                    </div>
                                </div>
                            )}

                            {/* B) REGULAR (SHIFT) DISCIPLINE TEAM SELECTORS */}
                            {regularDisciplines.map(discipline => {
                                const assignment = teamAssignments[discipline] || 'Nouvelle Équipe';
                                const tasksForDisc = selectedTasks.filter(t => t.DISCIPLINE === discipline);
                                const reqMp = tasksForDisc.length > 0 ? Math.max(...tasksForDisc.map(t => t.EFFECTIF || 0)) : 0;
                                const existingTeams = getAllTeamsForDiscipline(otherScheduledTasks, discipline);
                                const compatibleTeams = existingTeams.filter(tm => {
                                    if (tm === assignment) return true;
                                    const inf = teamSchedulingInfo[`${discipline} ${tm}`];
                                    if (!reqMp || !inf || !inf.manpower) return true;
                                    return inf.manpower === reqMp;
                                });
                                const autoFreshName = getNextAvailableTeamName(existingTeams, [], discipline);
                                const fullSelectedInfo =
                                    assignment !== 'Nouvelle Équipe' ? teamSchedulingInfo[`${discipline} ${assignment}`] : null;

                                return (
                                    <div key={discipline} className="rounded-xl bg-[#0b1327] border border-white/[0.08] p-3 space-y-2.5">
                                        <div className="flex items-center justify-between gap-2">
                                            <div className="flex items-center gap-2">
                                                <span className="w-1.5 h-4 rounded-full bg-emerald-400" />
                                                <span className="text-xs font-black text-white">{discipline}</span>
                                                <span className="text-[10px] font-mono text-slate-400">
                                                    ({tasksForDisc.length} tâche{tasksForDisc.length > 1 ? 's' : ''} · {reqMp}p)
                                                </span>
                                            </div>
                                            {tasksForDisc.length > 1 && assignment === 'Nouvelle Équipe' && relation === 'SS' && (
                                                <span className="text-[10px] font-black text-cyan-300 bg-cyan-500/10 border border-cyan-500/25 px-2 py-0.5 rounded-md">
                                                    ⚡ 1 nouvelle équipe dédiée / tâche parallèle
                                                </span>
                                            )}
                                        </div>

                                        <select
                                            value={assignment}
                                            onChange={e => {
                                                setTeamAssignments(prev => ({ ...prev, [discipline]: e.target.value }));
                                                setRegularTeamOverrideByTask({});
                                            }}
                                            className="w-full bg-[#070d1b] border border-white/15 rounded-xl px-3 py-2 text-xs font-bold text-white focus:outline-none focus:border-emerald-400"
                                        >
                                            <option value="Nouvelle Équipe">
                                                ✨ Nouvelle Équipe ({customNewTeamNames[discipline]?.trim() || autoFreshName})
                                            </option>
                                            {compatibleTeams.map(tm => {
                                                const inf = teamSchedulingInfo[`${discipline} ${tm}`];
                                                const isFreeInWindow = !inf || inf.busyDuringSimWindow === 0;
                                                return (
                                                    <option key={tm} value={tm}>
                                                        {isFreeInWindow ? '⭐' : '🔴'} {tm} —{' '}
                                                        {isFreeInWindow
                                                            ? `Libre sur le créneau (${inf?.manpower || reqMp}p)`
                                                            : `Occupée (${inf?.busyDuringSimWindow.toFixed(1)}h en conflit)`}
                                                    </option>
                                                );
                                            })}
                                        </select>

                                        {assignment === 'Nouvelle Équipe' && (
                                            <input
                                                type="text"
                                                value={customNewTeamNames[discipline] || ''}
                                                onChange={e =>
                                                    setCustomNewTeamNames(prev => ({ ...prev, [discipline]: e.target.value }))
                                                }
                                                placeholder={`Nom personnalisé — vide = auto (${autoFreshName})`}
                                                className="w-full bg-[#070d1b] border border-emerald-500/30 rounded-xl px-3 py-1.5 text-xs font-bold text-white placeholder-slate-500 focus:outline-none focus:border-emerald-400"
                                            />
                                        )}

                                        {fullSelectedInfo && (
                                            <div className="flex items-center justify-between text-[11px] bg-black/30 px-2.5 py-1.5 rounded-lg border border-white/[0.05]">
                                                <span
                                                    className={
                                                        fullSelectedInfo.busyDuringSimWindow === 0
                                                            ? 'text-emerald-300 font-bold'
                                                            : 'text-red-300 font-bold'
                                                    }
                                                >
                                                    {fullSelectedInfo.busyDuringSimWindow === 0
                                                        ? '✅ 100% libre sur la fenêtre simulée'
                                                        : `🔴 Chevauchement de ${fullSelectedInfo.busyDuringSimWindow.toFixed(1)}h (libre dès ${fullSelectedInfo.nextFreeLabel})`}
                                                </span>
                                                <button
                                                    type="button"
                                                    onClick={() =>
                                                        setViewingTeamTasksData({
                                                            name: `${discipline} ${assignment}`,
                                                            tasks: fullSelectedInfo.tasks,
                                                        })
                                                    }
                                                    className="text-[10px] font-black text-sky-300 hover:underline"
                                                >
                                                    Voir tâches ({fullSelectedInfo.tasks.length})
                                                </button>
                                            </div>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                    </section>

                    {/* ═══ BLOC 4 : OPTIONS TACTIQUES & APERÇU TÂCHES (COMPACT) ═══ */}
                    <section className="rounded-2xl border border-white/[0.08] bg-white/[0.02] p-3.5 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                            <label className="flex items-center gap-2.5 cursor-pointer">
                                <input
                                    type="checkbox"
                                    checked={isCritical}
                                    onChange={e => setIsCritical(e.target.checked)}
                                    className="w-4 h-4 text-amber-500 bg-transparent border-amber-500/50 rounded focus:ring-0"
                                />
                                <span className="text-xs font-bold text-amber-300">
                                    ⭐ Marquer comme Événement Clé (Jalon Gantt)
                                </span>
                            </label>

                            <button
                                type="button"
                                onClick={() => setIsOverviewExpanded(!isOverviewExpanded)}
                                className="text-[11px] font-bold text-slate-400 hover:text-white"
                            >
                                {isOverviewExpanded ? '▾ Masquer détails tâches' : `▸ Détails tâches (${selectedTasks.length})`}
                            </button>
                        </div>

                        {involvedDisciplines.map(disc => (
                            <div key={disc}>
                                {involvedDisciplines.length > 1 && (
                                    <p className="text-[10px] font-bold text-slate-400 mb-1">Tags — {disc}</p>
                                )}
                                <TagInput
                                    tags={teamTags[disc] || []}
                                    onAddTag={tag =>
                                        setTeamTags(prev => ({
                                            ...prev,
                                            [disc]: (prev[disc] || []).includes(tag) ? prev[disc] : [...(prev[disc] || []), tag],
                                        }))
                                    }
                                    onRemoveTag={tag =>
                                        setTeamTags(prev => ({
                                            ...prev,
                                            [disc]: (prev[disc] || []).filter(t => t !== tag),
                                        }))
                                    }
                                    suggestions={availableTags}
                                />
                            </div>
                        ))}

                        {isOverviewExpanded && (
                            <div className="space-y-1.5 pt-2 border-t border-white/[0.06] max-h-44 overflow-y-auto custom-scrollbar">
                                {selectedTasks.map(t => (
                                    <div key={t.id} className="p-2.5 rounded-xl bg-black/30 border border-white/[0.05] text-xs">
                                        <div className="flex items-center justify-between gap-2">
                                            <span className="font-bold text-white truncate">{t['GLOBAL TASKS']}</span>
                                            <span className="font-mono text-emerald-300 font-bold shrink-0">
                                                {t.DUREE}h · {t.EFFECTIF}p
                                            </span>
                                        </div>
                                        <p className="text-[10px] text-slate-400 mt-0.5">
                                            {t.DISCIPLINE} {t['Nom Equipement'] ? `• ${t['Nom Equipement']}` : ''}{' '}
                                            {t.OT ? `• OT ${t.OT}` : ''}
                                        </p>
                                    </div>
                                ))}
                            </div>
                        )}
                    </section>
                </form>

                {/* ───────────────────────────────────────────────────────────────
                    RIGHT PANE (7 COLS ~58%) : LIVE SIMULATION, MINI-GANTT & RADAR
                   ─────────────────────────────────────────────────────────────── */}
                <div className="lg:col-span-7 h-full min-h-0 overflow-y-auto bg-[#040814] p-5 sm:p-6 space-y-5 custom-scrollbar pb-12">
                    {/* ── MULTI-TASK COHERENCE CHECK (DISCIPLINES & MANPOWER DIFFS) ── */}
                    {selectedTasks.length > 1 && (() => {
                        const byDisc = new Map<string, number[]>();
                        selectedTasks.forEach(t => {
                            const d = t.DISCIPLINE || 'Autre';
                            if (!byDisc.has(d)) byDisc.set(d, []);
                            byDisc.get(d)!.push(t.EFFECTIF || 1);
                        });
                        const isMultiDisc = byDisc.size > 1;
                        const mixedMpDiscs: { disc: string; mps: number[] }[] = [];
                        byDisc.forEach((mps, disc) => {
                            const uniq = Array.from(new Set(mps)).sort((a, b) => a - b);
                            if (uniq.length > 1) mixedMpDiscs.push({ disc, mps: uniq });
                        });
                        if (!isMultiDisc && mixedMpDiscs.length === 0) return null;

                        return (
                            <div className="space-y-2">
                                {isMultiDisc && (
                                    <div className="rounded-2xl border border-sky-500/35 bg-sky-500/10 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                                        <div className="flex items-center gap-2 text-sky-200 font-bold">
                                            <span>🔀</span>
                                            <span>
                                                Sélection multi-disciplines ({byDisc.size}) :{' '}
                                                {Array.from(byDisc.entries())
                                                    .map(([d, arr]) => `${d} (${arr.length})`)
                                                    .join(' · ')}
                                            </span>
                                        </div>
                                        <span className="text-[10px] font-semibold text-sky-300/80">
                                            Chaque discipline reçoit sa propre équipe à gauche
                                        </span>
                                    </div>
                                )}
                                {mixedMpDiscs.length > 0 && (
                                    <div className="rounded-2xl border border-amber-500/45 bg-amber-500/12 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                                        <div className="flex items-center gap-2 text-amber-200 font-bold">
                                            <span>⚠️</span>
                                            <span>
                                                Effectifs différents dans la même discipline :{' '}
                                                {mixedMpDiscs
                                                    .map(m => `${m.disc} (${m.mps.map(v => `${v}p`).join(' vs ')})`)
                                                    .join(' · ')}
                                            </span>
                                        </div>
                                        <span className="text-[10px] font-semibold text-amber-200/80">
                                            Vérifiez si ces tâches doivent partager la même équipe
                                        </span>
                                    </div>
                                )}
                            </div>
                        );
                    })()}
                    {!liveEngine ? (
                        /* Interactive Launchpad when Dependency mode awaits predecessor selection */
                        <div className="h-full min-h-[420px] rounded-3xl border border-dashed border-white/15 bg-[#070d1c]/70 p-8 flex flex-col items-center justify-center text-center">
                            <div className="w-14 h-14 rounded-2xl bg-indigo-500/15 border border-indigo-500/35 flex items-center justify-center text-2xl mb-4">
                                ⚡
                            </div>
                            <h3 className="text-lg font-black text-white">
                                Choisissez le Point d&apos;Ancrage pour Activer la Simulation Live
                            </h3>
                            <p className="text-xs text-slate-400 max-w-md mt-1.5">
                                Sélectionnez un prédécesseur en 1 clic ci-dessous (ou à gauche) pour voir instantanément les créneaux, les équipes Jour/Nuit, le Mini-Gantt et l&apos;impact sur le pic chantier.
                            </p>

                            {recentScheduledTasks.length > 0 && (
                                <div className="w-full max-w-xl mt-6 space-y-2 text-left">
                                    <p className="text-[10px] font-black uppercase tracking-widest text-slate-400 px-1">
                                        ⚡ Ancrage rapide sur les dernières tâches ordonnancées :
                                    </p>
                                    {recentScheduledTasks.map((rt, idx) => (
                                        <button
                                            key={rt.id}
                                            type="button"
                                            onClick={() => {
                                                setSchedulingMode('dependency');
                                                setPredecessorIds([rt.id]);
                                                setPredecessorWarning(false);
                                            }}
                                            className="w-full p-3 rounded-2xl bg-white/[0.03] hover:bg-emerald-500/10 border border-white/[0.08] hover:border-emerald-500/40 transition-all flex items-center justify-between gap-3 group"
                                        >
                                            <div className="min-w-0">
                                                <div className="flex items-center gap-2">
                                                    {idx === 0 && (
                                                        <span className="text-[9px] font-black uppercase px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300">
                                                            DERNIÈRE
                                                        </span>
                                                    )}
                                                    <span className="text-xs font-bold text-white truncate group-hover:text-emerald-200">
                                                        {rt['GLOBAL TASKS']}
                                                    </span>
                                                </div>
                                                <p className="text-[10px] text-slate-400 mt-0.5">
                                                    {rt.DISCIPLINE} · {formatDisplayTeam(rt["TYPE D'EQUIPE"] || '', rt.DISCIPLINE)}
                                                </p>
                                            </div>
                                            <span className="text-xs font-mono font-black text-emerald-300 shrink-0">
                                                Fin {rt['END DATE'] ? fmtShortDT(rt['END DATE']) : '—'} →
                                            </span>
                                        </button>
                                    ))}
                                </div>
                            )}

                            <button
                                type="button"
                                onClick={() => {
                                    setSchedulingMode('manual');
                                    setPredecessorWarning(false);
                                }}
                                className="mt-5 px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold text-slate-200"
                            >
                                📅 Ou démarrer à une Date Spécifique ({manualStartDate.replace('T', ' ')})
                            </button>
                        </div>
                    ) : (
                        <>
                            {/* ── 4 LIVE SIMULATION KPI CARDS ─────────────────────────── */}
                            <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
                                <div className="rounded-2xl border border-emerald-500/25 bg-gradient-to-br from-emerald-500/15 to-transparent p-3.5">
                                    <p className="text-[10px] font-black uppercase tracking-wider text-emerald-300">
                                        Fenêtre Calculée
                                    </p>
                                    <p className="text-xs font-mono font-black text-white mt-1">
                                        {fmtShortDT(liveEngine.minStart)} → {fmtShortDT(liveEngine.maxEnd)}
                                    </p>
                                    <p className="text-[10px] text-slate-400 mt-1">
                                         Amplitude {(liveEngine.calendarSpanH / 24).toFixed(1)}j ({liveEngine.calendarSpanH.toFixed(0)}h) · Travail {liveEngine.totalNetWorkH.toFixed(1)}h
                                    </p>
                                </div>

                                <div className="rounded-2xl border border-indigo-500/25 bg-gradient-to-br from-indigo-500/15 to-transparent p-3.5">
                                    <p className="text-[10px] font-black uppercase tracking-wider text-indigo-300">
                                        Mobilisation Lot
                                    </p>
                                    <p className="text-base font-mono font-black text-white mt-0.5">
                                        {liveEngine.distinctTeamsCount} éq. · {liveEngine.totalMobilizedBatch} pers.
                                    </p>
                                    <p className="text-[10px] text-slate-400 mt-0.5">
                                        Pic lot : <strong className="text-cyan-300">{liveEngine.batchSimPeak}p</strong> simultanées
                                        {liveEngine.newTeamsCount > 0 ? ` · +${liveEngine.newTeamsCount} nouv.` : ' · 100% existantes'}
                                    </p>
                                </div>

                                <div className="rounded-2xl border border-cyan-500/25 bg-gradient-to-br from-cyan-500/15 to-transparent p-3.5">
                                    <p className="text-[10px] font-black uppercase tracking-wider text-cyan-300">
                                        Impact Pic sur Créneau
                                    </p>
                                    <p className="text-base font-mono font-black text-white mt-0.5">
                                        {liveEngine.windowPeakBefore}p →{' '}
                                        <span className="text-cyan-300">{liveEngine.windowPeakAfter}p</span>
                                        <span className="text-xs ml-1.5 text-amber-300">
                                            ({liveEngine.deltaWindowPeak >= 0 ? `+${liveEngine.deltaWindowPeak}` : liveEngine.deltaWindowPeak}p)
                                        </span>
                                    </p>
                                    <p className="text-[10px] text-slate-400 mt-0.5">
                                        Pic global arrêt : {liveEngine.globalPeakBefore}p →{' '}
                                        <strong className={liveEngine.deltaGlobalPeak > 0 ? 'text-amber-300' : 'text-emerald-300'}>
                                            {liveEngine.globalPeakAfter}p
                                        </strong>
                                    </p>
                                </div>

                                <div
                                    className={`rounded-2xl border p-3.5 ${
                                        liveEngine.totalConflicts > 0
                                            ? 'border-red-500/40 bg-gradient-to-br from-red-500/15 to-transparent'
                                            : liveEngine.overrunHours > 0
                                              ? 'border-amber-500/40 bg-gradient-to-br from-amber-500/15 to-transparent'
                                              : 'border-emerald-500/25 bg-white/[0.03]'
                                    }`}
                                >
                                    <p className="text-[10px] font-black uppercase tracking-wider text-slate-300">
                                        Diagnostic Santé
                                    </p>
                                    <p
                                        className={`text-sm font-black mt-1 ${
                                            liveEngine.totalConflicts > 0
                                                ? 'text-red-300'
                                                : liveEngine.overrunHours > 0
                                                  ? 'text-amber-300'
                                                  : 'text-emerald-300'
                                        }`}
                                    >
                                        {liveEngine.totalConflicts > 0
                                            ? `⚠️ ${liveEngine.totalConflicts} conflit(s) horaire`
                                            : liveEngine.overrunHours > 0
                                              ? `🟠 +${liveEngine.overrunHours.toFixed(1)}h après clôture`
                                              : '✅ Prêt — Zéro anomalie'}
                                    </p>
                                    <p className="text-[10px] text-slate-400 mt-0.5">
                                        {liveEngine.totalSkippedDays > 0
                                            ? `${liveEngine.totalSkippedDays} jour(s) OFF/fériés sautés`
                                            : liveEngine.marginBeforeEndH > 0
                                              ? `Marge avant clôture : +${(liveEngine.marginBeforeEndH / 24).toFixed(1)}j`
                                              : 'Exécution continue'}
                                    </p>
                                </div>
                            </div>

                            {/* ── LIVE OVERRUN ALERT & 1-CLICK RECOVERY SCENARIOS ─────── */}
                            {liveEngine.overrunHours > 0 && (() => {
                                const cal24h = calendars.find(c => c.mode === '24H');
                                const cal12h = calendars.find(c => c.mode === 'SHIFT' && c.shiftDurationH >= 11.5);
                                const isAll24H = liveEngine.taskResults.every(r => r.calendar?.mode === '24H');
                                const curDailyH = liveEngine.taskResults[0]?.calendar?.shiftDurationH || 8;
                                const totalWorkH = selectedTasks.reduce((s, t) => s + (t.DUREE || 0), 0);
                                const maxSingleH = Math.max(...selectedTasks.map(t => t.DUREE || 0), 0);
                                const canParallel = selectedTasks.length > 1 && relation === 'FS';
                                const shutdownEndMs = shutdownEnd ? new Date(shutdownEnd).getTime() : 0;
                                const availWindowH = shutdownEndMs > liveEngine.minStartMs ? (shutdownEndMs - liveEngine.minStartMs) / 3_600_000 : 0;

                                const est24hH = relation === 'SS' ? maxSingleH : totalWorkH;
                                const fits24h = availWindowH > 0 && est24hH <= availWindowH;

                                const estParDays = curDailyH > 0 ? maxSingleH / curDailyH : 0;
                                const fitsPar = availWindowH > 0 && estParDays * 24 <= availWindowH;

                                return (
                                    <div className="rounded-2xl border border-amber-500/40 bg-gradient-to-r from-amber-500/12 via-orange-500/8 to-transparent p-3.5 space-y-2.5">
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                            <div className="flex items-center gap-2">
                                                <span className="text-base">⚠️</span>
                                                <div>
                                                    <div className="text-xs font-black text-amber-200">
                                                        Dépassement de la clôture d&apos;arrêt : +{liveEngine.overrunHours.toFixed(1)}h ({(liveEngine.overrunHours / 24).toFixed(1)} j)
                                                    </div>
                                                    <div className="text-[10px] text-slate-300">
                                                        Fin calculée : <strong className="font-mono text-amber-300">{fmtShortDT(liveEngine.maxEnd)}</strong>
                                                        {shutdownEnd && (
                                                            <> · Clôture arrêt : <strong className="font-mono text-white">{fmtShortDT(new Date(shutdownEnd))}</strong></>
                                                        )}
                                                    </div>
                                                </div>
                                            </div>
                                            <span className="text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded bg-amber-500/20 text-amber-200 border border-amber-500/35">
                                                Scénarios de rattrapage 1-Clic
                                            </span>
                                        </div>

                                        <div className="flex flex-wrap items-center gap-2">
                                            {cal24h && !isAll24H && (
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        setUsePerTaskCalendar(false);
                                                        setSelectedCalendarId(cal24h.id);
                                                    }}
                                                    className="px-3 py-1.5 rounded-xl bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-400/40 text-indigo-100 text-[11px] font-bold transition-all flex items-center gap-1.5"
                                                >
                                                    <span>🔄 Passer en Relève 24H/24 (2×12h)</span>
                                                    <span className={`font-mono text-[10px] px-1.5 py-0.5 rounded ${fits24h ? 'bg-emerald-500/25 text-emerald-200' : 'bg-white/10 text-slate-200'}`}>
                                                        ~{(est24hH / 24).toFixed(1)}j {fits24h ? '✅' : ''}
                                                    </span>
                                                </button>
                                            )}

                                            {canParallel && (
                                                <button
                                                    type="button"
                                                    onClick={() => setRelation('SS')}
                                                    className="px-3 py-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/40 text-emerald-100 text-[11px] font-bold transition-all flex items-center gap-1.5"
                                                >
                                                    <span>🔀 Passer en Parallèle ({selectedTasks.length} équipes)</span>
                                                    <span className={`font-mono text-[10px] px-1.5 py-0.5 rounded ${fitsPar ? 'bg-emerald-500/25 text-emerald-200' : 'bg-white/10 text-slate-200'}`}>
                                                        ~{estParDays.toFixed(1)}j {fitsPar ? '✅' : ''}
                                                    </span>
                                                </button>
                                            )}

                                            {cal12h && !isAll24H && curDailyH < 11.5 && (
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        setUsePerTaskCalendar(false);
                                                        setSelectedCalendarId(cal12h.id);
                                                    }}
                                                    className="px-3 py-1.5 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/40 text-sky-100 text-[11px] font-bold transition-all flex items-center gap-1.5"
                                                >
                                                    <span>⏱️ Allonger poste à 12h/j ({cal12h.name})</span>
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                );
                            })()}

                            {/* ── RIGHT STUDIO VIEW TABS ──────────────────────────────── */}
                            <div className="rounded-3xl border border-white/[0.08] bg-[#070d1c] overflow-hidden shadow-2xl">
                                <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-[#050a16] border-b border-white/[0.07]">
                                    <div className="flex flex-wrap gap-1.5">
                                        {[
                                            { id: 'timeline' as const, label: '🗓️ Créneaux & Postes Générés' },
                                            { id: 'gantt' as const, label: '📈 Gantt Mobilité Équipes' },
                                            { id: 'radar' as const, label: '👥 Radar Équipes (1-Clic)' },
                                        ].map(tb => (
                                            <button
                                                key={tb.id}
                                                type="button"
                                                onClick={() => setRightStudioTab(tb.id)}
                                                className={`px-3.5 py-2 rounded-xl text-xs font-black transition-all ${
                                                    rightStudioTab === tb.id
                                                        ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/40'
                                                        : 'text-slate-400 hover:text-white border border-transparent'
                                                }`}
                                            >
                                                {tb.label}
                                            </button>
                                        ))}
                                    </div>

                                    {rightStudioTab === 'timeline' && (
                                        <div className="flex items-center gap-2.5 flex-wrap">
                                            {liveEngine.taskResults.some(r => !r.isMultiShift24H) && (
                                                <div className="inline-flex items-center rounded-xl bg-white/[0.04] border border-white/10 p-0.5 text-[11px]">
                                                    <button
                                                        type="button"
                                                        onClick={() => setGroupTimelineByDay(true)}
                                                        className={`px-2.5 py-1 rounded-lg font-bold transition-all ${
                                                            groupTimelineByDay
                                                                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                                                                : 'text-slate-400 hover:text-white'
                                                        }`}
                                                    >
                                                        📅 Vue Journalière
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => setGroupTimelineByDay(false)}
                                                        className={`px-2.5 py-1 rounded-lg font-bold transition-all ${
                                                            !groupTimelineByDay
                                                                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                                                                : 'text-slate-400 hover:text-white'
                                                        }`}
                                                    >
                                                        ⏱️ Créneaux Détaillés
                                                    </button>
                                                </div>
                                            )}
                                            {multi24HTaskResults.length > 0 && (
                                                <label className="flex items-center gap-1.5 text-[11px] font-bold text-indigo-300 cursor-pointer pr-1">
                                                    <input
                                                        type="checkbox"
                                                        checked={syncBySlot}
                                                        onChange={e => setSyncBySlot(e.target.checked)}
                                                        className="rounded border-indigo-400 text-indigo-500 focus:ring-0"
                                                    />
                                                    <span>🔗 Synchro par Slot</span>
                                                </label>
                                            )}
                                        </div>
                                    )}
                                </div>

                                <div className="p-4 sm:p-5">
                                    {/* ═══ RIGHT TAB 1 : CHRONOLOGICAL SHIFT / DAY SIMULATION ═══ */}
                                    {rightStudioTab === 'timeline' && (
                                        <div className="space-y-4">
                                            {liveEngine.taskResults.length > 1 && (
                                                <div className="flex flex-wrap items-center gap-1.5">
                                                    <button
                                                        type="button"
                                                        onClick={() => setActiveSimTaskFilter('ALL')}
                                                        className={`px-2.5 py-1 rounded-lg text-[11px] font-black border ${
                                                            activeSimTaskFilter === 'ALL'
                                                                ? 'bg-emerald-500 text-slate-950 border-emerald-400'
                                                                : 'bg-white/5 text-slate-300 border-white/10'
                                                        }`}
                                                    >
                                                        Toutes ({liveEngine.taskResults.length})
                                                    </button>
                                                    {liveEngine.taskResults.map((r, i) => (
                                                        <button
                                                            key={r.task.id}
                                                            type="button"
                                                            onClick={() => {
                                                                setActiveSimTaskFilter(r.task.id);
                                                                if (r.isMultiShift24H) setActive24HTaskId(r.task.id);
                                                            }}
                                                            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border truncate max-w-[200px] ${
                                                                activeSimTaskFilter === r.task.id
                                                                    ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400'
                                                                    : 'bg-white/5 text-slate-400 border-white/10 hover:text-white'
                                                            }`}
                                                        >
                                                            #{i + 1} {r.task['GLOBAL TASKS']}
                                                        </button>
                                                    ))}
                                                </div>
                                            )}

                                            {liveEngine.taskResults
                                                .filter(r => activeSimTaskFilter === 'ALL' || r.task.id === activeSimTaskFilter)
                                                .map((res, rIdx) => (
                                                    <div
                                                        key={res.task.id}
                                                        className="rounded-2xl border border-white/[0.08] bg-[#050914] overflow-hidden"
                                                    >
                                                        <div className="px-4 py-3 bg-white/[0.03] border-b border-white/[0.06] flex flex-wrap items-center justify-between gap-2">
                                                            <div className="min-w-0">
                                                                <div className="flex items-center gap-2 flex-wrap">
                                                                    <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                                                                        {res.discipline}
                                                                    </span>
                                                                    <span className="text-xs sm:text-sm font-black text-white truncate">
                                                                        {res.task['GLOBAL TASKS']}
                                                                    </span>
                                                                </div>
                                                                <p className="text-[11px] text-slate-400 mt-0.5">
                                                                    {res.calendar ? res.calendar.name : 'Calendrier standard'} •{' '}
                                                                    <span className="text-emerald-300 font-mono font-bold">
                                                                        {fmtShortDT(res.startDate)} → {fmtShortDT(res.endDate)}
                                                                    </span>{' '}
                                                                    • {res.blocks.length} créneau{res.blocks.length > 1 ? 'x' : ''}
                                                                </p>
                                                            </div>
                                                            <div className="flex items-center gap-2">
                                                                {res.isMultiShift24H ? (
                                                                    <span className="text-[10px] font-black px-2.5 py-1 rounded-lg bg-indigo-500/15 border border-indigo-500/35 text-indigo-200">
                                                                        🔄 {res.slotTeams.join(' / ')}
                                                                    </span>
                                                                ) : (
                                                                    <span className="text-[10px] font-black px-2.5 py-1 rounded-lg bg-sky-500/15 border border-sky-500/35 text-sky-200">
                                                                        👤 {res.primaryTeam} {res.isNewPrimaryTeam ? '(Nouvelle)' : ''}
                                                                    </span>
                                                                )}
                                                            </div>
                                                        </div>

                                                        <div className="overflow-x-auto max-h-[420px] overflow-y-auto custom-scrollbar">
                                                            <table className="w-full text-xs">
                                                                <thead className="sticky top-0 bg-[#091124] text-[10px] font-black uppercase tracking-wider text-slate-400 border-b border-white/[0.07]">
                                                                    <tr>
                                                                        <th className="py-2 px-3 text-left">#</th>
                                                                        <th className="py-2 px-3 text-left">Jour</th>
                                                                        <th className="py-2 px-3 text-left">Horaire</th>
                                                                        <th className="py-2 px-3 text-left">Équipe</th>
                                                                        <th className="py-2 px-3 text-right">Durée</th>
                                                                        <th className="py-2 px-3 text-right">Cumul</th>
                                                                        <th className="py-2 px-3 text-right">Statut</th>
                                                                    </tr>
                                                                </thead>
                                                                <tbody className="divide-y divide-white/[0.04]">
                                                                    {(() => {
                                                                        const useGrouped = groupTimelineByDay && !res.isMultiShift24H;
                                                                        if (!useGrouped) {
                                                                            return res.timelineRows.map((row, rowI) => {
                                                                                if (row.kind === 'off') {
                                                                                    return (
                                                                                        <tr key={`off-${rIdx}-${rowI}`} className="bg-amber-500/[0.06] text-amber-200/90">
                                                                                            <td className="py-1.5 px-3 font-mono text-[10px]">⏸</td>
                                                                                            <td className="py-1.5 px-3 font-bold capitalize">{row.dateLabel}</td>
                                                                                            <td colSpan={4} className="py-1.5 px-3 text-[11px] italic">
                                                                                                🛋️ {row.reason} (0h travaillée — report automatique)
                                                                                            </td>
                                                                                            <td className="py-1.5 px-3 text-right text-[10px] font-bold">OFF</td>
                                                                                        </tr>
                                                                                    );
                                                                                }

                                                                                const shKey = `${res.task.id}:${row.shiftIdx0}`;
                                                                                const isEditingSh = editingShiftKey === shKey;
                                                                                const isNight =
                                                                                    row.startTime.getHours() >= 18 || row.startTime.getHours() < 5;
                                                                                const pct = row.totalH > 0 ? Math.min(100, (row.cumulativeH / row.totalH) * 100) : 100;

                                                                                return (
                                                                                    <tr
                                                                                        key={`w-${rIdx}-${rowI}`}
                                                                                        className={
                                                                                            row.hasConflict
                                                                                                ? 'bg-red-500/10 hover:bg-red-500/15'
                                                                                                : 'hover:bg-white/[0.03]'
                                                                                        }
                                                                                    >
                                                                                        <td className="py-2 px-3 font-mono font-bold text-slate-400">
                                                                                            {res.isMultiShift24H ? `S${row.displayIndex}` : `C${row.displayIndex}`}
                                                                                        </td>
                                                                                        <td className="py-2 px-3 font-bold text-slate-200 capitalize whitespace-nowrap">
                                                                                            {row.dateLabel}
                                                                                        </td>
                                                                                        <td className="py-2 px-3 font-mono whitespace-nowrap">
                                                                                            <span
                                                                                                className={`px-2 py-0.5 rounded-md border ${
                                                                                                    isNight
                                                                                                        ? 'bg-indigo-500/15 border-indigo-500/30 text-indigo-200'
                                                                                                        : 'bg-emerald-500/12 border-emerald-500/25 text-emerald-200'
                                                                                                }`}
                                                                                            >
                                                                                                {isNight ? '🌙 ' : '☀️ '}
                                                                                                {row.startHHMM} → {row.endHHMM}
                                                                                            </span>
                                                                                        </td>
                                                                                        <td className="py-2 px-3">
                                                                                            {isEditingSh ? (
                                                                                                <input
                                                                                                    type="text"
                                                                                                    autoFocus
                                                                                                    value={shiftEditValue}
                                                                                                    onChange={e => setShiftEditValue(e.target.value)}
                                                                                                    onBlur={() => {
                                                                                                        if (shiftEditValue.trim()) {
                                                                                                            setSingleShiftTeam(
                                                                                                                res.task.id,
                                                                                                                row.shiftIdx0,
                                                                                                                row.slotIndex,
                                                                                                                shiftEditValue.trim()
                                                                                                            );
                                                                                                        }
                                                                                                        setEditingShiftKey(null);
                                                                                                    }}
                                                                                                    onKeyDown={e => {
                                                                                                        if (e.key === 'Enter') {
                                                                                                            e.preventDefault();
                                                                                                            if (shiftEditValue.trim()) {
                                                                                                                setSingleShiftTeam(
                                                                                                                    res.task.id,
                                                                                                                    row.shiftIdx0,
                                                                                                                    row.slotIndex,
                                                                                                                    shiftEditValue.trim()
                                                                                                                );
                                                                                                            }
                                                                                                            setEditingShiftKey(null);
                                                                                                        } else if (e.key === 'Escape') {
                                                                                                            setEditingShiftKey(null);
                                                                                                        }
                                                                                                    }}
                                                                                                    className="w-36 bg-slate-950 border border-emerald-400 rounded px-2 py-0.5 text-xs font-bold text-white"
                                                                                                />
                                                                                            ) : (
                                                                                                <button
                                                                                                    type="button"
                                                                                                    onClick={() => {
                                                                                                        if (res.isMultiShift24H) {
                                                                                                            setEditingShiftKey(shKey);
                                                                                                            setShiftEditValue(row.teamName);
                                                                                                        }
                                                                                                    }}
                                                                                                    title={
                                                                                                        res.isMultiShift24H
                                                                                                            ? 'Cliquer pour renommer / changer l’équipe de ce poste'
                                                                                                            : undefined
                                                                                                    }
                                                                                                    className={`font-bold text-white inline-flex items-center gap-1 ${
                                                                                                        res.isMultiShift24H
                                                                                                            ? 'hover:text-emerald-300 cursor-pointer'
                                                                                                            : 'cursor-default'
                                                                                                    }`}
                                                                                                >
                                                                                                    <span>{row.teamName}</span>
                                                                                                    <span className="text-[10px] font-mono text-slate-400">
                                                                                                        ({row.manpower}p)
                                                                                                    </span>
                                                                                                    {res.isMultiShift24H && (
                                                                                                        <span className="text-[10px] opacity-60">✏️</span>
                                                                                                    )}
                                                                                                </button>
                                                                                            )}
                                                                                        </td>
                                                                                        <td className="py-2 px-3 text-right font-mono font-bold text-white">
                                                                                            {row.durationH.toFixed(1)}h
                                                                                        </td>
                                                                                        <td className="py-2 px-3 text-right">
                                                                                            <div className="inline-flex items-center gap-1.5">
                                                                                                <div className="w-12 h-1.5 bg-white/10 rounded-full overflow-hidden hidden sm:block">
                                                                                                    <div
                                                                                                        className="h-full bg-emerald-400 rounded-full"
                                                                                                        style={{ width: `${pct}%` }}
                                                                                                    />
                                                                                                </div>
                                                                                                <span className="font-mono text-[11px] text-slate-300">
                                                                                                    {row.cumulativeH.toFixed(0)}/{row.totalH}h
                                                                                                </span>
                                                                                                <span className="font-mono text-[10px] font-black text-emerald-400 bg-emerald-500/10 px-1.5 py-0.5 rounded">
                                                                                                    {Math.round(pct)}%
                                                                                                </span>
                                                                                            </div>
                                                                                        </td>
                                                                                        <td className="py-2 px-3 text-right whitespace-nowrap">
                                                                                            {row.hasConflict ? (
                                                                                                <span
                                                                                                    className="text-[10px] font-black text-red-300 bg-red-500/20 border border-red-500/40 px-2 py-0.5 rounded-md"
                                                                                                    title={row.conflictDetail}
                                                                                                >
                                                                                                    🔴 Conflit
                                                                                                </span>
                                                                                            ) : (
                                                                                                <span className="text-[10px] font-black text-emerald-300">
                                                                                                    ✓ Libre
                                                                                                </span>
                                                                                            )}
                                                                                        </td>
                                                                                    </tr>
                                                                                );
                                                                            });
                                                                        }

                                                                        // ── GROUPED DAILY VIEW (1 row per calendar day + visible pause pills) ──
                                                                        type GroupedRow =
                                                                            | { kind: 'off'; dateLabel: string; reason: string }
                                                                            | {
                                                                                  kind: 'day';
                                                                                  dayIndex: number;
                                                                                  dateLabel: string;
                                                                                  startTime: Date;
                                                                                  startHHMM: string;
                                                                                  endHHMM: string;
                                                                                  pauses: string[];
                                                                                  teamName: string;
                                                                                  manpower: number;
                                                                                  durationH: number;
                                                                                  cumulativeH: number;
                                                                                  totalH: number;
                                                                                  hasConflict: boolean;
                                                                                  conflictDetail?: string;
                                                                              };

                                                                        const grouped: GroupedRow[] = [];
                                                                        let dayCounter = 0;

                                                                        for (const row of res.timelineRows) {
                                                                            if (row.kind === 'off') {
                                                                                grouped.push({ kind: 'off', dateLabel: row.dateLabel, reason: row.reason });
                                                                                continue;
                                                                            }
                                                                            const prev = grouped[grouped.length - 1];
                                                                            if (prev && prev.kind === 'day' && prev.dateLabel === row.dateLabel && prev.teamName === row.teamName) {
                                                                                // Compute break gap between previous endHHMM and this row startHHMM
                                                                                if (prev.endHHMM !== row.startHHMM) {
                                                                                    const [ph, pm] = prev.endHHMM.split(':').map(Number);
                                                                                    const [ch, cm] = row.startHHMM.split(':').map(Number);
                                                                                    const gapMin = (ch * 60 + cm) - (ph * 60 + pm);
                                                                                    if (gapMin > 0) {
                                                                                        const gapH = Math.round((gapMin / 60) * 10) / 10;
                                                                                        prev.pauses.push(`${prev.endHHMM}–${row.startHHMM} (-${gapH}h)`);
                                                                                    }
                                                                                }
                                                                                prev.endHHMM = row.endHHMM;
                                                                                prev.durationH = Math.round((prev.durationH + row.durationH) * 100) / 100;
                                                                                prev.cumulativeH = row.cumulativeH;
                                                                                if (row.hasConflict) {
                                                                                    prev.hasConflict = true;
                                                                                    prev.conflictDetail = prev.conflictDetail || row.conflictDetail;
                                                                                }
                                                                            } else {
                                                                                dayCounter++;
                                                                                grouped.push({
                                                                                    kind: 'day',
                                                                                    dayIndex: dayCounter,
                                                                                    dateLabel: row.dateLabel,
                                                                                    startTime: row.startTime,
                                                                                    startHHMM: row.startHHMM,
                                                                                    endHHMM: row.endHHMM,
                                                                                    pauses: [],
                                                                                    teamName: row.teamName,
                                                                                    manpower: row.manpower,
                                                                                    durationH: row.durationH,
                                                                                    cumulativeH: row.cumulativeH,
                                                                                    totalH: row.totalH,
                                                                                    hasConflict: row.hasConflict,
                                                                                    conflictDetail: row.conflictDetail,
                                                                                });
                                                                            }
                                                                        }

                                                                        return grouped.map((g, gIdx) => {
                                                                            if (g.kind === 'off') {
                                                                                return (
                                                                                    <tr key={`goff-${rIdx}-${gIdx}`} className="bg-amber-500/[0.06] text-amber-200/90">
                                                                                        <td className="py-1.5 px-3 font-mono text-[10px]">⏸</td>
                                                                                        <td className="py-1.5 px-3 font-bold capitalize">{g.dateLabel}</td>
                                                                                        <td colSpan={4} className="py-1.5 px-3 text-[11px] italic">
                                                                                            🛋️ {g.reason} (0h travaillée — report automatique)
                                                                                        </td>
                                                                                        <td className="py-1.5 px-3 text-right text-[10px] font-bold">OFF</td>
                                                                                    </tr>
                                                                                );
                                                                            }
                                                                            const isNight = g.startTime.getHours() >= 18 || g.startTime.getHours() < 5;
                                                                            const pct = g.totalH > 0 ? Math.min(100, (g.cumulativeH / g.totalH) * 100) : 100;
                                                                            return (
                                                                                <tr
                                                                                    key={`gday-${rIdx}-${gIdx}`}
                                                                                    className={g.hasConflict ? 'bg-red-500/10 hover:bg-red-500/15' : 'hover:bg-white/[0.03]'}
                                                                                >
                                                                                    <td className="py-2 px-3 font-mono font-bold text-slate-400">
                                                                                        J{g.dayIndex}
                                                                                    </td>
                                                                                    <td className="py-2 px-3 font-bold text-slate-200 capitalize whitespace-nowrap">
                                                                                        {g.dateLabel}
                                                                                    </td>
                                                                                    <td className="py-2 px-3 font-mono">
                                                                                        <div className="flex flex-wrap items-center gap-1.5">
                                                                                            <span
                                                                                                className={`px-2 py-0.5 rounded-md border whitespace-nowrap ${
                                                                                                    isNight
                                                                                                        ? 'bg-indigo-500/15 border-indigo-500/30 text-indigo-200'
                                                                                                        : 'bg-emerald-500/12 border-emerald-500/25 text-emerald-200'
                                                                                                }`}
                                                                                            >
                                                                                                {isNight ? '🌙 ' : '☀️ '}
                                                                                                {g.startHHMM} → {g.endHHMM}
                                                                                            </span>
                                                                                            {g.pauses.map((pLabel, pI) => (
                                                                                                <span
                                                                                                    key={pI}
                                                                                                    className="px-1.5 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/30 text-amber-200 text-[10px] font-sans font-bold whitespace-nowrap"
                                                                                                    title="Temps de pause déduit de l'amplitude"
                                                                                                >
                                                                                                    ⏸ Pause {pLabel}
                                                                                                </span>
                                                                                            ))}
                                                                                        </div>
                                                                                    </td>
                                                                                    <td className="py-2 px-3">
                                                                                        <span className="font-bold text-white">{g.teamName}</span>{' '}
                                                                                        <span className="text-[10px] font-mono text-slate-400">({g.manpower}p)</span>
                                                                                    </td>
                                                                                    <td className="py-2 px-3 text-right font-mono font-bold text-white">
                                                                                        {g.durationH.toFixed(1)}h
                                                                                    </td>
                                                                                    <td className="py-2 px-3 text-right">
                                                                                        <div className="inline-flex items-center gap-1.5">
                                                                                            <div className="w-12 h-1.5 bg-white/10 rounded-full overflow-hidden hidden sm:block">
                                                                                                <div
                                                                                                    className="h-full bg-emerald-400 rounded-full"
                                                                                                    style={{ width: `${pct}%` }}
                                                                                                />
                                                                                            </div>
                                                                                            <span className="font-mono text-[11px] text-slate-300">
                                                                                                {g.cumulativeH.toFixed(0)}/{g.totalH}h
                                                                                            </span>
                                                                                            <span className="font-mono text-[10px] font-black text-emerald-400 bg-emerald-500/10 px-1.5 py-0.5 rounded">
                                                                                                {Math.round(pct)}%
                                                                                            </span>
                                                                                        </div>
                                                                                    </td>
                                                                                    <td className="py-2 px-3 text-right whitespace-nowrap">
                                                                                        {g.hasConflict ? (
                                                                                            <span
                                                                                                className="text-[10px] font-black text-red-300 bg-red-500/20 border border-red-500/40 px-2 py-0.5 rounded-md"
                                                                                                title={g.conflictDetail}
                                                                                            >
                                                                                                🔴 Conflit
                                                                                            </span>
                                                                                        ) : (
                                                                                            <span className="text-[10px] font-black text-emerald-300">
                                                                                                ✓ Libre
                                                                                            </span>
                                                                                        )}
                                                                                    </td>
                                                                                </tr>
                                                                            );
                                                                        });
                                                                    })()}
                                                                </tbody>
                                                            </table>
                                                        </div>
                                                    </div>
                                                ))}
                                        </div>
                                    )}

                                    {/* ═══ RIGHT TAB 2 : FULL-SHUTDOWN TEAM MOBILITY GANTT ═══ */}
                                    {rightStudioTab === 'gantt' && (() => {
                                        // Build full list of teams across involved disciplines (existing + newly minted in simulation)
                                        const allMobilityTeams: {
                                            discipline: string;
                                            teamName: string;
                                            manpower: number;
                                            isNew: boolean;
                                            isSelectedInSim: boolean;
                                        }[] = [];
                                        const seenKeys = new Set<string>();

                                        involvedDisciplines.forEach(disc => {
                                            const existing = getAllTeamsForDiscipline(otherScheduledTasks, disc).sort((a, b) =>
                                                a.localeCompare(b, 'fr', { numeric: true, sensitivity: 'base' })
                                            );
                                            const reqMp = Math.max(
                                                1,
                                                ...selectedTasks.filter(t => t.DISCIPLINE === disc).map(t => t.EFFECTIF || 1)
                                            );
                                            existing.forEach(tm => {
                                                const key = `${disc}::${tm.toLowerCase()}`;
                                                seenKeys.add(key);
                                                const inf = teamSchedulingInfo[`${disc} ${tm}`];
                                                const isSel = liveEngine.distinctTeamsList.some(
                                                    u => u.discipline === disc && u.teamName.toLowerCase() === tm.toLowerCase()
                                                );
                                                allMobilityTeams.push({
                                                    discipline: disc,
                                                    teamName: tm,
                                                    manpower: inf?.manpower || reqMp,
                                                    isNew: false,
                                                    isSelectedInSim: isSel,
                                                });
                                            });
                                        });

                                        liveEngine.distinctTeamsList.forEach(u => {
                                            const key = `${u.discipline}::${u.teamName.toLowerCase()}`;
                                            if (!seenKeys.has(key)) {
                                                seenKeys.add(key);
                                                allMobilityTeams.push({
                                                    discipline: u.discipline,
                                                    teamName: u.teamName,
                                                    manpower: u.manpower,
                                                    isNew: true,
                                                    isSelectedInSim: true,
                                                });
                                            }
                                        });

                                        const displayedTeams = ganttShowAllTeams
                                            ? allMobilityTeams
                                            : allMobilityTeams.filter(t => t.isSelectedInSim);

                                        // Compute timeline bounds: Full Shutdown Period vs Focus around simulated window
                                        const allBusyTimestamps: number[] = [liveEngine.minStartMs, liveEngine.maxEndMs];
                                        if (shutdownStart) {
                                            const s = new Date(shutdownStart).getTime();
                                            if (!isNaN(s)) allBusyTimestamps.push(s);
                                        }
                                        if (shutdownEnd) {
                                            const e = new Date(shutdownEnd).getTime();
                                            if (!isNaN(e)) allBusyTimestamps.push(e);
                                        }
                                        otherScheduledTasks.forEach(t => {
                                            if (t['START DATE']) allBusyTimestamps.push(t['START DATE'].getTime());
                                            if (t['END DATE']) allBusyTimestamps.push(t['END DATE'].getTime());
                                        });

                                        const padFocusMs = Math.max(
                                            12 * 3_600_000,
                                            (liveEngine.maxEndMs - liveEngine.minStartMs) * 0.25
                                        );
                                        const predMinMs =
                                            selectedPredecessors.length > 0
                                                ? Math.min(
                                                      ...selectedPredecessors.map(
                                                          p => p['START DATE']?.getTime() || liveEngine.minStartMs
                                                      )
                                                  )
                                                : liveEngine.minStartMs;

                                        const viewStartMs =
                                            ganttZoomMode === 'full'
                                                ? Math.min(...allBusyTimestamps)
                                                : Math.min(predMinMs, liveEngine.minStartMs - padFocusMs);
                                        const viewEndMs =
                                            ganttZoomMode === 'full'
                                                ? Math.max(...allBusyTimestamps, viewStartMs + 24 * 3_600_000)
                                                : Math.max(liveEngine.maxEndMs + padFocusMs, viewStartMs + 24 * 3_600_000);

                                        const spanMs = Math.max(3_600_000, viewEndMs - viewStartMs);
                                        const toPct = (ms: number) => Math.max(0, Math.min(100, ((ms - viewStartMs) / spanMs) * 100));
                                        const simStartPct = toPct(liveEngine.minStartMs);
                                        const simWidthPct = Math.max(0.8, toPct(liveEngine.maxEndMs) - simStartPct);
                                        const shutdownEndMs = shutdownEnd ? new Date(shutdownEnd).getTime() : null;
                                        const shutdownEndPct =
                                            shutdownEndMs && shutdownEndMs >= viewStartMs && shutdownEndMs <= viewEndMs
                                                ? toPct(shutdownEndMs)
                                                : null;

                                        // Generate day markers when spanning >= 2 days, else 6 time ticks
                                        const dayGridLines: { pct: number; label: string }[] = [];
                                        if (spanMs >= 48 * 3_600_000) {
                                            const dCur = new Date(viewStartMs);
                                            dCur.setHours(0, 0, 0, 0);
                                            if (dCur.getTime() < viewStartMs) dCur.setDate(dCur.getDate() + 1);
                                            while (dCur.getTime() <= viewEndMs) {
                                                dayGridLines.push({
                                                    pct: toPct(dCur.getTime()),
                                                    label: dCur.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' }),
                                                });
                                                dCur.setDate(dCur.getDate() + 1);
                                            }
                                        }
                                        const ticks =
                                            dayGridLines.length >= 2 && dayGridLines.length <= 20
                                                ? dayGridLines
                                                : Array.from({ length: 7 }, (_, i) => {
                                                      const ms = viewStartMs + (spanMs * i) / 6;
                                                      return {
                                                          pct: (i / 6) * 100,
                                                          label:
                                                              spanMs > 72 * 3_600_000
                                                                  ? new Date(ms).toLocaleDateString('fr-FR', {
                                                                        day: '2-digit',
                                                                        month: '2-digit',
                                                                    })
                                                                  : fmtShortDT(new Date(ms)),
                                                      };
                                                  });

                                        return (
                                            <div className="space-y-3.5">
                                                {/* Controls: Full Shutdown vs Focus + All Teams vs Chosen Teams */}
                                                <div className="flex flex-wrap items-center justify-between gap-2">
                                                    <div className="flex flex-wrap items-center gap-1.5">
                                                        <div className="flex items-center bg-black/40 p-0.5 rounded-xl border border-white/10">
                                                            <button
                                                                type="button"
                                                                onClick={() => setGanttZoomMode('full')}
                                                                className={`px-2.5 py-1 rounded-lg text-[11px] font-black transition-all ${
                                                                    ganttZoomMode === 'full'
                                                                        ? 'bg-cyan-500 text-slate-950'
                                                                        : 'text-slate-400 hover:text-white'
                                                                }`}
                                                            >
                                                                🔭 Tout l&apos;Arrêt
                                                            </button>
                                                            <button
                                                                type="button"
                                                                onClick={() => setGanttZoomMode('focus')}
                                                                className={`px-2.5 py-1 rounded-lg text-[11px] font-black transition-all ${
                                                                    ganttZoomMode === 'focus'
                                                                        ? 'bg-cyan-500 text-slate-950'
                                                                        : 'text-slate-400 hover:text-white'
                                                                }`}
                                                            >
                                                                🔍 Focus Créneau
                                                            </button>
                                                        </div>

                                                        <div className="flex items-center bg-black/40 p-0.5 rounded-xl border border-white/10">
                                                            <button
                                                                type="button"
                                                                onClick={() => setGanttShowAllTeams(true)}
                                                                className={`px-2.5 py-1 rounded-lg text-[11px] font-black transition-all ${
                                                                    ganttShowAllTeams
                                                                        ? 'bg-indigo-500 text-white'
                                                                        : 'text-slate-400 hover:text-white'
                                                                }`}
                                                            >
                                                                👥 Toutes les équipes ({allMobilityTeams.length})
                                                            </button>
                                                            <button
                                                                type="button"
                                                                onClick={() => setGanttShowAllTeams(false)}
                                                                className={`px-2.5 py-1 rounded-lg text-[11px] font-black transition-all ${
                                                                    !ganttShowAllTeams
                                                                        ? 'bg-indigo-500 text-white'
                                                                        : 'text-slate-400 hover:text-white'
                                                                }`}
                                                            >
                                                                🎯 Équipes choisies ({liveEngine.distinctTeamsList.length})
                                                            </button>
                                                        </div>
                                                    </div>

                                                    <div className="flex flex-wrap items-center gap-3 text-[10px] font-bold">
                                                        <span className="flex items-center gap-1 text-slate-300">
                                                            <span className="w-2.5 h-2.5 rounded-sm bg-slate-500 inline-block" /> Missions planifiées
                                                        </span>
                                                        <span className="flex items-center gap-1 text-amber-300">
                                                            <span className="w-2.5 h-2.5 rounded-sm border border-dashed border-amber-400 bg-amber-500/15 inline-block" /> Creux / Dispo
                                                        </span>
                                                        <span className="flex items-center gap-1 text-emerald-300">
                                                            <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500 inline-block" /> Simulé (Jour)
                                                        </span>
                                                        <span className="flex items-center gap-1 text-indigo-300">
                                                            <span className="w-2.5 h-2.5 rounded-sm bg-indigo-500 inline-block" /> Simulé (Nuit)
                                                        </span>
                                                    </div>
                                                </div>

                                                <div className="rounded-2xl border border-white/[0.08] bg-[#050914] p-4 space-y-2.5 relative overflow-hidden max-h-[540px] overflow-y-auto custom-scrollbar">
                                                    {/* Time Axis Header */}
                                                    <div className="grid grid-cols-[185px_1fr] gap-3 pb-2 border-b border-white/[0.07] sticky top-0 bg-[#050914] z-30">
                                                        <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                                                            Équipe &amp; Assignation Rapide
                                                        </span>
                                                        <div className="relative h-4">
                                                            {ticks.map((tk, i) => (
                                                                <span
                                                                    key={i}
                                                                    className="absolute text-[9px] font-mono text-slate-400 -translate-x-1/2 whitespace-nowrap"
                                                                    style={{ left: `${tk.pct}%` }}
                                                                >
                                                                    {tk.label}
                                                                </span>
                                                            ))}
                                                        </div>
                                                    </div>

                                                    {/* Predecessor Reference Rows */}
                                                    {selectedPredecessors.map(pred => {
                                                        const ps = pred['START DATE']?.getTime() || viewStartMs;
                                                        const pe = pred['END DATE']?.getTime() || ps;
                                                        const left = toPct(ps);
                                                        const width = Math.max(1, toPct(pe) - left);
                                                        return (
                                                            <div
                                                                key={`pred-${pred.id}`}
                                                                className="grid grid-cols-[185px_1fr] items-center gap-3 text-xs pb-1 border-b border-white/[0.04]"
                                                            >
                                                                <div className="truncate">
                                                                    <span className="text-[9px] font-black uppercase text-sky-400 block">
                                                                        🔗 PRÉDÉCESSEUR
                                                                    </span>
                                                                    <span className="font-bold text-slate-200 truncate block" title={pred['GLOBAL TASKS']}>
                                                                        {pred['GLOBAL TASKS']}
                                                                    </span>
                                                                </div>
                                                                <div className="relative h-6 rounded-lg bg-white/[0.03]">
                                                                    <div
                                                                        className="absolute top-0.5 bottom-0.5 rounded bg-sky-500/80 border border-sky-300/40 px-2 flex items-center text-[9px] font-bold text-white truncate"
                                                                        style={{ left: `${left}%`, width: `${width}%` }}
                                                                        title={`${pred['GLOBAL TASKS']} (${fmtShortDT(new Date(ps))} → ${fmtShortDT(new Date(pe))})`}
                                                                    >
                                                                        {pred['GLOBAL TASKS']}
                                                                    </div>
                                                                </div>
                                                            </div>
                                                        );
                                                    })}

                                                    {/* Full Team Mobility Swimlanes */}
                                                    {displayedTeams.map(tm => {
                                                        const allTeamBusySorted = getTeamBusyIntervals(
                                                            otherScheduledTasks,
                                                            tm.discipline,
                                                            tm.teamName
                                                        ).sort((a, b) => a.start.getTime() - b.start.getTime());

                                                        const visibleBusy = allTeamBusySorted.filter(
                                                            b => b.end.getTime() > viewStartMs && b.start.getTime() < viewEndMs
                                                        );

                                                        // Compute idle gaps (>= 4h) between consecutive missions on this team to expose mobility holes!
                                                        const teamGaps: { startMs: number; endMs: number; hours: number }[] = [];
                                                        for (let gi = 0; gi < allTeamBusySorted.length - 1; gi++) {
                                                            const gS = allTeamBusySorted[gi].end.getTime();
                                                            const gE = allTeamBusySorted[gi + 1].start.getTime();
                                                            const gH = (gE - gS) / 3_600_000;
                                                            // Skip normal 12h daily rest inside the same alternating task; highlight real inter-mission idle gaps >= 16h (or >= 4h if different tasks)
                                                            const diffTask =
                                                                allTeamBusySorted[gi].taskId !== allTeamBusySorted[gi + 1].taskId;
                                                            if ((diffTask && gH >= 4) || gH >= 20) {
                                                                if (gE > viewStartMs && gS < viewEndMs) {
                                                                    teamGaps.push({ startMs: gS, endMs: gE, hours: gH });
                                                                }
                                                            }
                                                        }

                                                        const totalExistingH = allTeamBusySorted.reduce(
                                                            (s, b) => s + (b.end.getTime() - b.start.getTime()) / 3_600_000,
                                                            0
                                                        );

                                                        const newBlocksOnTeam = liveEngine.taskResults.flatMap(r =>
                                                            r.discipline === tm.discipline
                                                                ? r.blocks
                                                                      .filter(
                                                                          b =>
                                                                              b.teamType.trim().toLowerCase() ===
                                                                              tm.teamName.toLowerCase()
                                                                      )
                                                                      .map(b => ({ ...b, taskTitle: r.task['GLOBAL TASKS'] }))
                                                                : []
                                                        );

                                                        const target24HForDisc =
                                                            active24HResult && active24HResult.discipline === tm.discipline
                                                                ? active24HResult
                                                                : multi24HTaskResults.find(r => r.discipline === tm.discipline) ||
                                                                  null;

                                                        return (
                                                            <div
                                                                key={`${tm.discipline}::${tm.teamName}`}
                                                                className={`grid grid-cols-[185px_1fr] items-center gap-3 text-xs rounded-xl px-2 py-1.5 transition-all ${
                                                                    tm.isSelectedInSim
                                                                        ? 'bg-emerald-500/[0.06] border border-emerald-500/25'
                                                                        : 'hover:bg-white/[0.02] border border-transparent'
                                                                }`}
                                                            >
                                                                {/* Left Info + 1-Click Assign Pills */}
                                                                <div className="min-w-0 flex items-center justify-between gap-1.5">
                                                                    <div className="min-w-0">
                                                                        <div className="flex items-center gap-1.5">
                                                                            <span
                                                                                className={`font-black truncate ${
                                                                                    tm.isSelectedInSim ? 'text-emerald-300' : 'text-white'
                                                                                }`}
                                                                                title={tm.teamName}
                                                                            >
                                                                                {tm.teamName}
                                                                            </span>
                                                                            {tm.isNew && (
                                                                                <span className="text-[8px] font-black px-1 py-0.2 rounded bg-emerald-500/20 text-emerald-300">
                                                                                    NOUV
                                                                                </span>
                                                                            )}
                                                                        </div>
                                                                        <span className="text-[10px] text-slate-400 font-mono block">
                                                                            {tm.manpower}p · {totalExistingH.toFixed(0)}h planif.
                                                                        </span>
                                                                    </div>

                                                                    {!tm.isNew && (
                                                                        <div className="flex items-center gap-1 shrink-0">
                                                                            {target24HForDisc ? (
                                                                                target24HForDisc.slotTeams.slice(0, 2).map((st, sIdx) => (
                                                                                    <button
                                                                                        key={sIdx}
                                                                                        type="button"
                                                                                        title={`Assigner ${tm.teamName} au Slot ${sIdx + 1}`}
                                                                                        onClick={() =>
                                                                                            setTaskSlotTeam(
                                                                                                target24HForDisc.task.id,
                                                                                                sIdx,
                                                                                                tm.teamName
                                                                                            )
                                                                                        }
                                                                                        className={`px-1.5 py-0.5 rounded text-[9px] font-black border ${
                                                                                            st === tm.teamName
                                                                                                ? 'bg-emerald-500 text-slate-950 border-emerald-400'
                                                                                                : 'bg-white/5 hover:bg-indigo-500/30 text-slate-300 border-white/10'
                                                                                        }`}
                                                                                    >
                                                                                        S{sIdx + 1}
                                                                                    </button>
                                                                                ))
                                                                            ) : (
                                                                                <button
                                                                                    type="button"
                                                                                    onClick={() =>
                                                                                        setTeamAssignments(prev => ({
                                                                                            ...prev,
                                                                                            [tm.discipline]: tm.teamName,
                                                                                        }))
                                                                                    }
                                                                                    className={`px-2 py-0.5 rounded text-[9px] font-black border ${
                                                                                        teamAssignments[tm.discipline] === tm.teamName
                                                                                            ? 'bg-emerald-500 text-slate-950 border-emerald-400'
                                                                                            : 'bg-white/5 hover:bg-emerald-500/25 text-slate-300 border-white/10'
                                                                                    }`}
                                                                                >
                                                                                    {teamAssignments[tm.discipline] === tm.teamName ? '✓' : 'Choisir'}
                                                                                </button>
                                                                            )}
                                                                        </div>
                                                                    )}
                                                                </div>

                                                                {/* Swimlane Track across Shutdown */}
                                                                <div className="relative h-8 rounded-lg bg-white/[0.03] overflow-hidden border border-white/[0.04]">
                                                                    {/* Day grid lines */}
                                                                    {dayGridLines.map((dg, idx) => (
                                                                        <div
                                                                            key={idx}
                                                                            className="absolute top-0 bottom-0 w-px bg-white/[0.05] pointer-events-none"
                                                                            style={{ left: `${dg.pct}%` }}
                                                                        />
                                                                    ))}

                                                                    {/* Highlighted Target Simulation Window Band */}
                                                                    <div
                                                                        className="absolute top-0 bottom-0 bg-cyan-400/[0.07] border-x border-cyan-400/40 pointer-events-none z-0"
                                                                        style={{ left: `${simStartPct}%`, width: `${simWidthPct}%` }}
                                                                    />

                                                                    {shutdownEndPct !== null && (
                                                                        <div
                                                                            className="absolute top-0 bottom-0 w-0.5 bg-red-500/70 z-20"
                                                                            style={{ left: `${shutdownEndPct}%` }}
                                                                            title="Date de clôture de l'arrêt"
                                                                        />
                                                                    )}

                                                                    {/* Idle Gaps (Creux de mobilité) */}
                                                                    {teamGaps.map((gp, gi) => {
                                                                        const gl = toPct(Math.max(viewStartMs, gp.startMs));
                                                                        const gw = Math.max(0.8, toPct(Math.min(viewEndMs, gp.endMs)) - gl);
                                                                        return (
                                                                            <div
                                                                                key={`gap-${gi}`}
                                                                                className="absolute top-2 bottom-2 rounded border border-dashed border-amber-400/45 bg-amber-500/[0.08] px-1 flex items-center justify-center text-[8px] font-mono text-amber-300 truncate"
                                                                                style={{ left: `${gl}%`, width: `${gw}%` }}
                                                                                title={`Creux disponible sur ${tm.teamName} : ${gp.hours.toFixed(1)}h (${fmtShortDT(new Date(gp.startMs))} → ${fmtShortDT(new Date(gp.endMs))})`}
                                                                            >
                                                                                {gw > 6 ? `⏸ ${gp.hours.toFixed(0)}h` : ''}
                                                                            </div>
                                                                        );
                                                                    })}

                                                                    {/* Existing busy blocks */}
                                                                    {visibleBusy.map((eb, i) => {
                                                                        const l = toPct(eb.start.getTime());
                                                                        const w = Math.max(0.7, toPct(eb.end.getTime()) - l);
                                                                        return (
                                                                            <div
                                                                                key={`eb-${i}`}
                                                                                className="absolute top-1.5 bottom-1.5 rounded bg-slate-600/85 border border-slate-400/35 px-1.5 flex items-center text-[8px] font-bold text-slate-100 truncate z-10"
                                                                                style={{ left: `${l}%`, width: `${w}%` }}
                                                                                title={`${tm.teamName} — ${eb.taskName} (${fmtShortDT(eb.start)} → ${fmtShortDT(eb.end)})`}
                                                                            >
                                                                                {w > 5 ? eb.taskName : ''}
                                                                            </div>
                                                                        );
                                                                    })}

                                                                    {/* New simulated blocks */}
                                                                    {newBlocksOnTeam.map((nb, i) => {
                                                                        const l = toPct(nb.startTime.getTime());
                                                                        const w = Math.max(1.0, toPct(nb.endTime.getTime()) - l);
                                                                        const isNight =
                                                                            nb.startTime.getHours() >= 18 || nb.startTime.getHours() < 5;
                                                                        const collides = visibleBusy.some(
                                                                            eb =>
                                                                                Math.min(nb.endTime.getTime(), eb.end.getTime()) -
                                                                                    Math.max(nb.startTime.getTime(), eb.start.getTime()) >
                                                                                60_000
                                                                        );
                                                                        return (
                                                                            <div
                                                                                key={`nb-${i}`}
                                                                                className={`absolute top-1 bottom-1 rounded px-1.5 flex items-center text-[8px] font-black text-white truncate shadow-md ${
                                                                                    collides
                                                                                        ? 'bg-red-600 border-2 border-red-200 z-30'
                                                                                        : isNight
                                                                                          ? 'bg-indigo-500 border border-indigo-200/60 z-20'
                                                                                          : 'bg-emerald-500 border border-emerald-200/60 z-20'
                                                                                }`}
                                                                                style={{ left: `${l}%`, width: `${w}%` }}
                                                                                title={`SIMULÉ : ${nb.taskTitle} (${fmtShortDT(nb.startTime)} → ${fmtShortDT(nb.endTime)})`}
                                                                            >
                                                                                {w > 4 ? nb.taskTitle : ''}
                                                                            </div>
                                                                        );
                                                                    })}
                                                                </div>
                                                            </div>
                                                        );
                                                    })}
                                                </div>
                                            </div>
                                        );
                                    })()}

                                    {/* ═══ RIGHT TAB 3 : EMBEDDED 1-CLICK TEAM AVAILABILITY RADAR ═══ */}
                                    {rightStudioTab === 'radar' && (() => {
                                        const allDisciplines = Array.from(
                                            new Set([
                                                ...involvedDisciplines,
                                                ...otherScheduledTasks.map(t => t.DISCIPLINE).filter(Boolean),
                                            ])
                                        ).sort();
                                        const disc = radarDiscipline || activeRadarDisc;
                                        const existingInDisc = getAllTeamsForDiscipline(otherScheduledTasks, disc);
                                        const tasksForDisc = selectedTasks.filter(t => t.DISCIPLINE === disc);
                                        const reqMp =
                                            tasksForDisc.length > 0
                                                ? Math.max(...tasksForDisc.map(t => t.EFFECTIF || 1))
                                                : Math.max(...selectedTasks.map(t => t.EFFECTIF || 1), 1);
                                        const target24H =
                                            active24HResult && active24HResult.discipline === disc
                                                ? active24HResult
                                                : multi24HTaskResults.find(r => r.discipline === disc) || null;
                                        const nextAutoName = getNextAvailableTeamName(
                                            existingInDisc,
                                            [],
                                            disc
                                        );

                                        // Enrich all teams in selected discipline with status classification
                                        const enrichedTeams = existingInDisc.map(tm => {
                                            const inf = teamSchedulingInfo[`${disc} ${tm}`];
                                            const mp = inf?.manpower || reqMp;
                                            const mpMatches = !reqMp || mp === reqMp;
                                            const busyH = inf?.busyDuringSimWindow || 0;
                                            const winH = inf?.simWindowHours || 1;
                                            const status: 'free' | 'partial' | 'busy' =
                                                busyH === 0
                                                    ? 'free'
                                                    : busyH < winH * 0.35
                                                      ? 'partial'
                                                      : 'busy';
                                            const isRotation = Boolean(inf?.isRotation);
                                            const isCurrentlyUsed = liveEngine.distinctTeamsList.some(
                                                u =>
                                                    u.discipline === disc &&
                                                    u.teamName.toLowerCase() === tm.toLowerCase()
                                            );
                                            return { tm, inf, mp, mpMatches, status, isRotation, isCurrentlyUsed };
                                        });

                                        // Apply structural filters (exact manpower & hide rotations) before counting statuses
                                        const baseFiltered = enrichedTeams.filter(item => {
                                            if (radarExactManpower && !item.mpMatches) return false;
                                            if (radarHideRotations && item.isRotation) return false;
                                            return true;
                                        });

                                        const freeCount = baseFiltered.filter(t => t.status === 'free').length;
                                        const partialCount = baseFiltered.filter(t => t.status === 'partial').length;
                                        const busyCount = baseFiltered.filter(t => t.status === 'busy').length;

                                        const visibleTeams = baseFiltered.filter(item => {
                                            if (radarFreeOnly && item.status !== 'free') return false;
                                            if (radarStatusFilter !== 'all' && item.status !== radarStatusFilter) return false;
                                            return true;
                                        });

                                        return (
                                            <div className="space-y-4">
                                                {/* Header + Status Counters + Smart Filter Bar */}
                                                <div className="rounded-2xl bg-[#050914] border border-white/[0.07] p-3.5 space-y-3">
                                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                                        <div>
                                                            <h4 className="text-sm font-black text-white">
                                                                Radar des Équipes sur {fmtShortDT(liveEngine.minStart)} → {fmtShortDT(liveEngine.maxEnd)}
                                                            </h4>
                                                            <p className="text-[11px] text-slate-400">
                                                                Disponibilité réelle calculée sur l&apos;ensemble des créneaux de la tâche.
                                                            </p>
                                                        </div>

                                                        {/* Clickable Status Counters */}
                                                        <div className="flex items-center gap-1.5 flex-wrap">
                                                            <button
                                                                type="button"
                                                                onClick={() => {
                                                                    setRadarFreeOnly(false);
                                                                    setRadarStatusFilter(prev => (prev === 'free' ? 'all' : 'free'));
                                                                }}
                                                                className={`px-2.5 py-1 rounded-lg text-[11px] font-black border transition-all ${
                                                                    radarStatusFilter === 'free' || radarFreeOnly
                                                                        ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/50'
                                                                        : 'bg-emerald-500/10 text-emerald-300/80 border-emerald-500/25 hover:bg-emerald-500/20'
                                                                }`}
                                                            >
                                                                {freeCount} Libres
                                                            </button>
                                                            <button
                                                                type="button"
                                                                onClick={() => {
                                                                    setRadarFreeOnly(false);
                                                                    setRadarStatusFilter(prev => (prev === 'partial' ? 'all' : 'partial'));
                                                                }}
                                                                className={`px-2.5 py-1 rounded-lg text-[11px] font-black border transition-all ${
                                                                    radarStatusFilter === 'partial'
                                                                        ? 'bg-amber-500/25 text-amber-200 border-amber-500/50'
                                                                        : 'bg-amber-500/10 text-amber-300/80 border-amber-500/25 hover:bg-amber-500/20'
                                                                }`}
                                                            >
                                                                {partialCount} Partiels
                                                            </button>
                                                            <button
                                                                type="button"
                                                                onClick={() => {
                                                                    setRadarFreeOnly(false);
                                                                    setRadarStatusFilter(prev => (prev === 'busy' ? 'all' : 'busy'));
                                                                }}
                                                                className={`px-2.5 py-1 rounded-lg text-[11px] font-black border transition-all ${
                                                                    radarStatusFilter === 'busy'
                                                                        ? 'bg-red-500/25 text-red-200 border-red-500/50'
                                                                        : 'bg-red-500/10 text-red-300/80 border-red-500/25 hover:bg-red-500/20'
                                                                }`}
                                                            >
                                                                {busyCount} Pleines
                                                            </button>
                                                        </div>
                                                    </div>

                                                    {/* Filter Controls Row */}
                                                    <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-white/[0.06]">
                                                        <select
                                                            value={disc}
                                                            onChange={e => {
                                                                setRadarDiscipline(e.target.value);
                                                                setRadarStatusFilter('all');
                                                            }}
                                                            className="bg-[#0b1327] border border-white/10 rounded-xl px-3 py-1.5 text-xs font-bold text-white focus:outline-none focus:border-emerald-500"
                                                        >
                                                            {allDisciplines.map(d => (
                                                                <option key={d} value={d}>
                                                                    {d}
                                                                </option>
                                                            ))}
                                                        </select>

                                                        <label className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-200 cursor-pointer select-none">
                                                            <input
                                                                type="checkbox"
                                                                checked={radarExactManpower}
                                                                onChange={e => setRadarExactManpower(e.target.checked)}
                                                                className="rounded border-slate-600 bg-slate-900 text-emerald-500 focus:ring-0"
                                                            />
                                                            <span>👥 Effectif exact ({reqMp}p)</span>
                                                        </label>

                                                        <label className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-200 cursor-pointer select-none">
                                                            <input
                                                                type="checkbox"
                                                                checked={radarFreeOnly}
                                                                onChange={e => {
                                                                    setRadarFreeOnly(e.target.checked);
                                                                    if (e.target.checked) setRadarStatusFilter('all');
                                                                }}
                                                                className="rounded border-slate-600 bg-slate-900 text-emerald-500 focus:ring-0"
                                                            />
                                                            <span>Libres uniquement</span>
                                                        </label>

                                                        <label className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-300 cursor-pointer select-none">
                                                            <input
                                                                type="checkbox"
                                                                checked={radarHideRotations}
                                                                onChange={e => setRadarHideRotations(e.target.checked)}
                                                                className="rounded border-slate-600 bg-slate-900 text-indigo-500 focus:ring-0"
                                                            />
                                                            <span>Masquer rotations</span>
                                                        </label>

                                                        <label
                                                            className="inline-flex items-center gap-1.5 text-[11px] font-bold text-amber-300/90 cursor-pointer select-none ml-auto"
                                                            title="Affiche un bouton d'assignation forcée même sur les équipes déjà occupées"
                                                        >
                                                            <input
                                                                type="checkbox"
                                                                checked={radarAllowForceAssign}
                                                                onChange={e => setRadarAllowForceAssign(e.target.checked)}
                                                                className="rounded border-amber-500/50 bg-slate-900 text-amber-500 focus:ring-0"
                                                            />
                                                            <span>🔓 Assignation forcée</span>
                                                        </label>
                                                    </div>
                                                </div>

                                                {existingInDisc.length === 0 ? (
                                                    <div className="rounded-2xl border border-white/[0.06] bg-black/30 p-6 text-center text-xs text-slate-400">
                                                        Aucune équipe existante pour <strong className="text-white">{disc}</strong> — le moteur crée automatiquement les nouvelles équipes optimales (<strong className="text-emerald-300">{nextAutoName}</strong>…).
                                                    </div>
                                                ) : visibleTeams.length === 0 ? (
                                                    <div className="rounded-2xl border border-white/[0.08] bg-[#050914] p-6 text-center space-y-3">
                                                        <p className="text-xs text-slate-300">
                                                            Aucune équipe existante{' '}
                                                            {radarExactManpower ? <strong className="text-white">de {reqMp}p </strong> : ''}
                                                            n&apos;est libre sur ce créneau ({busyCount} pleine{busyCount > 1 ? 's' : ''}, {partialCount} partielle{partialCount > 1 ? 's' : ''}).
                                                        </p>
                                                        <div className="flex flex-wrap items-center justify-center gap-2">
                                                            <button
                                                                type="button"
                                                                onClick={() =>
                                                                    setTeamAssignments(prev => ({
                                                                        ...prev,
                                                                        [disc]: 'new',
                                                                    }))
                                                                }
                                                                className="px-3.5 py-2 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-200 text-xs font-black transition-all"
                                                            >
                                                                ✨ Garder Nouvelle Équipe ({nextAutoName})
                                                            </button>
                                                            {baseFiltered.length > 0 && (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => {
                                                                        setRadarFreeOnly(false);
                                                                        setRadarStatusFilter('all');
                                                                    }}
                                                                    className="px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 text-xs font-bold transition-all"
                                                                >
                                                                    👁️ Voir les {baseFiltered.length} équipe{baseFiltered.length > 1 ? 's' : ''} (prochaines dispos)
                                                                </button>
                                                            )}
                                                            {radarExactManpower && enrichedTeams.length > baseFiltered.length && (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => setRadarExactManpower(false)}
                                                                    className="px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-400 hover:text-white text-xs font-bold transition-all"
                                                                >
                                                                    Afficher tous les effectifs
                                                                </button>
                                                            )}
                                                        </div>
                                                    </div>
                                                ) : (
                                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                                        {visibleTeams.map(({ tm, inf, mp, mpMatches, status, isRotation, isCurrentlyUsed }) => {
                                                            const isFree = status === 'free';
                                                            const isPartial = status === 'partial';
                                                            const isBusy = status === 'busy';
                                                            const canAssign = isFree || isPartial || isCurrentlyUsed || radarAllowForceAssign;

                                                            return (
                                                                <div
                                                                    key={tm}
                                                                    className={`rounded-2xl p-3.5 border transition-all ${
                                                                        isCurrentlyUsed
                                                                            ? 'bg-emerald-500/10 border-emerald-400/50'
                                                                            : isFree && mpMatches
                                                                              ? 'bg-[#060c1a] border-white/10 hover:border-emerald-500/40'
                                                                              : isPartial
                                                                                ? 'bg-[#060c1a] border-amber-500/25'
                                                                                : 'bg-[#060c1a]/60 border-white/[0.05] opacity-85'
                                                                    }`}
                                                                >
                                                                    <div className="flex items-center justify-between gap-2 mb-2">
                                                                        <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                                                                            <span className="font-black text-xs text-white truncate">
                                                                                {tm}
                                                                            </span>
                                                                            <span
                                                                                className={`text-[10px] font-mono font-black px-1.5 py-0.5 rounded ${
                                                                                    mpMatches
                                                                                        ? 'bg-blue-500/15 text-blue-300'
                                                                                        : 'bg-amber-500/15 text-amber-300'
                                                                                }`}
                                                                            >
                                                                                {mp}p {!mpMatches ? `(≠ ${reqMp}p)` : ''}
                                                                            </span>
                                                                            {isRotation && (
                                                                                <span className="text-[9px] font-black px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-300 border border-indigo-500/30">
                                                                                    ⚡ ROTATION
                                                                                </span>
                                                                            )}
                                                                        </div>
                                                                        <span
                                                                            className={`text-[10px] font-black px-2 py-0.5 rounded-md shrink-0 ${
                                                                                isFree
                                                                                    ? 'bg-emerald-500/15 text-emerald-300'
                                                                                    : isPartial
                                                                                      ? 'bg-amber-500/15 text-amber-300'
                                                                                      : 'bg-red-500/15 text-red-300'
                                                                            }`}
                                                                        >
                                                                            {isFree ? '🟢 LIBRE' : isPartial ? '🟡 PARTIEL' : '🔴 OCCUPÉE'}
                                                                        </span>
                                                                    </div>

                                                                    {!isFree && inf?.nextFreeLabel && (
                                                                        <p className="text-[10px] text-red-300/90 mb-1.5">
                                                                            ⏱️ Prochaine dispo : {inf.nextFreeLabel}
                                                                        </p>
                                                                    )}

                                                                    {/* Micro-summary: missions, cumulative hours, rest before this task */}
                                                                    <div className="flex flex-wrap items-center gap-2 text-[10px] text-slate-400 mb-2">
                                                                        <span>
                                                                            <strong className="text-slate-200">{inf?.tasks.length || 0}</strong> mission{(inf?.tasks.length || 0) > 1 ? 's' : ''}
                                                                        </span>
                                                                        <span>·</span>
                                                                        <span className="font-mono">
                                                                            <strong className="text-slate-200">{inf?.totalPlannedHours || 0}h</strong> planifiées
                                                                        </span>
                                                                        {isFree && inf && (
                                                                            <>
                                                                                <span>·</span>
                                                                                <span
                                                                                    className={
                                                                                        inf.restBeforeSimHours !== null && inf.restBeforeSimHours < 12
                                                                                            ? 'text-amber-300 font-bold'
                                                                                            : 'text-emerald-300/90 font-semibold'
                                                                                    }
                                                                                >
                                                                                    {inf.restBeforeSimHours === null
                                                                                        ? 'Repos : 1ʳᵉ mission'
                                                                                        : inf.restBeforeSimHours < 12
                                                                                          ? `⚠️ Repos : ${inf.restBeforeSimHours}h`
                                                                                          : `Repos : ${inf.restBeforeSimHours}h`}
                                                                                </span>
                                                                            </>
                                                                        )}
                                                                    </div>

                                                                    <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1">
                                                                        <div className="flex flex-wrap items-center gap-1.5">
                                                                            {canAssign ? (
                                                                                target24H ? (
                                                                                    target24H.slotTeams.map((curSlotTm, sIdx) => (
                                                                                        <button
                                                                                            key={sIdx}
                                                                                            type="button"
                                                                                            onClick={() =>
                                                                                                setTaskSlotTeam(target24H.task.id, sIdx, tm)
                                                                                            }
                                                                                            className={`px-2.5 py-1 rounded-lg text-[10px] font-black border transition-all ${
                                                                                                curSlotTm === tm
                                                                                                    ? 'bg-emerald-500 text-slate-950 border-emerald-400'
                                                                                                    : isBusy
                                                                                                      ? 'bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 border-amber-500/40'
                                                                                                      : 'bg-white/5 hover:bg-indigo-500/25 text-slate-200 border-white/10'
                                                                                            }`}
                                                                                        >
                                                                                            {curSlotTm === tm ? '✓ ' : isBusy ? '⚠️ ' : '→ '}
                                                                                            Slot {sIdx + 1} ({sIdx === 0 ? 'Jour' : 'Nuit'})
                                                                                        </button>
                                                                                    ))
                                                                                ) : (
                                                                                    <button
                                                                                        type="button"
                                                                                        onClick={() =>
                                                                                            setTeamAssignments(prev => ({
                                                                                                ...prev,
                                                                                                [disc]: tm,
                                                                                            }))
                                                                                        }
                                                                                        className={`px-3 py-1 rounded-lg text-[10px] font-black border transition-all ${
                                                                                            teamAssignments[disc] === tm
                                                                                                ? 'bg-emerald-500 text-slate-950 border-emerald-400'
                                                                                                : isBusy
                                                                                                  ? 'bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 border-amber-500/40'
                                                                                                  : 'bg-white/5 hover:bg-emerald-500/20 text-slate-200 border-white/10'
                                                                                        }`}
                                                                                    >
                                                                                        {teamAssignments[disc] === tm
                                                                                            ? '✓ Équipe sélectionnée'
                                                                                            : isBusy
                                                                                              ? '⚠️ Forcer l’assignation'
                                                                                              : '→ Assigner cette équipe'}
                                                                                    </button>
                                                                                )
                                                                            ) : (
                                                                                <span className="text-[10px] font-semibold text-slate-500">
                                                                                    🔒 Verrouillée
                                                                                </span>
                                                                            )}
                                                                        </div>

                                                                        <button
                                                                            type="button"
                                                                            onClick={() => setInspectedRadarTeam({ discipline: disc, teamName: tm })}
                                                                            className="px-2.5 py-1 rounded-lg text-[10px] font-bold bg-sky-500/10 hover:bg-sky-500/20 text-sky-300 border border-sky-500/30 transition-all"
                                                                            title="Vérifier toutes les activités planifiées de cette équipe avant assignation"
                                                                        >
                                                                            📋 Activité ({inf?.tasks.length || 0})
                                                                        </button>
                                                                    </div>
                                                                </div>
                                                            );
                                                        })}
                                                    </div>
                                                )}
                                            </div>
                                        );
                                    })()}
                                </div>
                            </div>
                        </>
                    )}
                </div>
            </div>

            {/* ── TEAM ACTIVITY VERIFICATION MODAL (PRE-ASSIGNMENT AUDIT) ─────────── */}
            {inspectedRadarTeam && liveEngine && (() => {
                const { discipline: iDisc, teamName: iTeam } = inspectedRadarTeam;
                const inf = teamSchedulingInfo[`${iDisc} ${iTeam}`];
                const busyH = inf?.busyDuringSimWindow || 0;
                const winH = inf?.simWindowHours || 1;
                const status: 'free' | 'partial' | 'busy' =
                    busyH === 0 ? 'free' : busyH < winH * 0.35 ? 'partial' : 'busy';
                const canAssignHere = status !== 'busy' || radarAllowForceAssign;
                const target24H =
                    active24HResult && active24HResult.discipline === iDisc
                        ? active24HResult
                        : multi24HTaskResults.find(r => r.discipline === iDisc) || null;

                // Aggregate existing intervals per task for clean chronological display
                const taskById = new Map<number, SchedulingTaskData>();
                (inf?.tasks || []).forEach(t => taskById.set(t.id, t));

                type ActivityRow = {
                    id: string;
                    isSimulated: boolean;
                    action: string;
                    equipment: string;
                    start: Date;
                    end: Date;
                    durationH: number;
                    hasConflict: boolean;
                };

                const existingByTask = new Map<number, { start: Date; end: Date; durationH: number; hasConflict: boolean }>();
                (inf?.busyIntervals || []).forEach(iv => {
                    const dur = Math.max(0, iv.end.getTime() - iv.start.getTime()) / 3_600_000;
                    const ov = iv.start.getTime() < liveEngine.maxEndMs && iv.end.getTime() > liveEngine.minStartMs;
                    const cur = existingByTask.get(iv.taskId);
                    if (!cur) {
                        existingByTask.set(iv.taskId, { start: iv.start, end: iv.end, durationH: dur, hasConflict: ov });
                    } else {
                        if (iv.start.getTime() < cur.start.getTime()) cur.start = iv.start;
                        if (iv.end.getTime() > cur.end.getTime()) cur.end = iv.end;
                        cur.durationH += dur;
                        if (ov) cur.hasConflict = true;
                    }
                });

                const activities: ActivityRow[] = [];
                existingByTask.forEach((agg, tId) => {
                    const t = taskById.get(tId);
                    activities.push({
                        id: `ex-${tId}`,
                        isSimulated: false,
                        action: t?.['GLOBAL TASKS'] || `Tâche #${tId}`,
                        equipment: t?.['Nom Equipement'] || '-',
                        start: agg.start,
                        end: agg.end,
                        durationH: Math.round(agg.durationH * 10) / 10,
                        hasConflict: agg.hasConflict,
                    });
                });

                // Insert simulated task(s) in chronological position
                liveEngine.taskResults.forEach(tr => {
                    activities.push({
                        id: `sim-${tr.task.id}`,
                        isSimulated: true,
                        action: tr.task['GLOBAL TASKS'],
                        equipment: tr.task['Nom Equipement'] || '-',
                        start: tr.startDate,
                        end: tr.endDate,
                        durationH: Math.round((tr.task.DUREE || 0) * 10) / 10,
                        hasConflict: status === 'busy' || status === 'partial',
                    });
                });

                activities.sort((a, b) => a.start.getTime() - b.start.getTime());

                // Mini-timeline bounds across entire shutdown + simulated task
                const tlStartMs = Math.min(
                    shutdownStart ? new Date(shutdownStart).getTime() : liveEngine.minStartMs,
                    liveEngine.minStartMs,
                    ...activities.map(a => a.start.getTime())
                );
                const tlEndMs = Math.max(
                    shutdownEnd ? new Date(shutdownEnd).getTime() : liveEngine.maxEndMs,
                    liveEngine.maxEndMs,
                    ...activities.map(a => a.end.getTime())
                );
                const tlSpan = Math.max(1, tlEndMs - tlStartMs);
                const mpVal = inf?.manpower || Math.max(...selectedTasks.map(t => t.EFFECTIF || 1), 1);
                const totalHH = Math.round((inf?.totalPlannedHours || 0) * mpVal);

                return (
                    <div
                        className="fixed inset-0 z-[180] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
                        onClick={() => setInspectedRadarTeam(null)}
                    >
                        <div
                            className="w-full max-w-3xl max-h-[88vh] rounded-3xl bg-[#070e20] border border-white/15 shadow-2xl overflow-hidden flex flex-col"
                            onClick={e => e.stopPropagation()}
                        >
                            <div className="h-1 w-full bg-gradient-to-r from-sky-500 via-emerald-400 to-cyan-400 shrink-0" />

                            {/* Header */}
                            <div className="px-6 py-4 bg-[#0a1226] border-b border-white/[0.08] flex items-center justify-between gap-3 shrink-0">
                                <div>
                                    <div className="flex items-center gap-2 flex-wrap">
                                        <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded bg-sky-500/15 text-sky-300 border border-sky-500/30">
                                            Vérification d&apos;Activité
                                        </span>
                                        <h3 className="text-base font-black text-white">{iTeam}</h3>
                                        <span
                                            className={`text-[10px] font-black px-2 py-0.5 rounded-md ${
                                                status === 'free'
                                                    ? 'bg-emerald-500/15 text-emerald-300'
                                                    : status === 'partial'
                                                      ? 'bg-amber-500/15 text-amber-300'
                                                      : 'bg-red-500/15 text-red-300'
                                            }`}
                                        >
                                            {status === 'free' ? '🟢 LIBRE' : status === 'partial' ? '🟡 PARTIEL' : '🔴 OCCUPÉE'}
                                        </span>
                                    </div>
                                    <p className="text-[11px] text-slate-400 mt-0.5">
                                        Discipline : <strong className="text-slate-200">{iDisc}</strong> · Fenêtre testée :{' '}
                                        <span className="font-mono text-emerald-300">
                                            {fmtShortDT(liveEngine.minStart)} → {fmtShortDT(liveEngine.maxEnd)}
                                        </span>
                                    </p>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => setInspectedRadarTeam(null)}
                                    className="w-8 h-8 rounded-xl bg-white/5 hover:bg-red-500/20 border border-white/10 text-slate-400 hover:text-red-300 flex items-center justify-center"
                                >
                                    ✕
                                </button>
                            </div>

                            {/* Body */}
                            <div className="p-5 overflow-y-auto space-y-4 custom-scrollbar flex-1">
                                {/* 4 Mini KPI Cards */}
                                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                                    <div className="rounded-2xl bg-[#0b1327] border border-white/[0.07] p-3">
                                        <div className="text-[10px] font-black text-slate-400 uppercase">Effectif</div>
                                        <div className="text-lg font-black text-white mt-0.5">{mpVal} pers.</div>
                                    </div>
                                    <div className="rounded-2xl bg-[#0b1327] border border-white/[0.07] p-3">
                                        <div className="text-[10px] font-black text-slate-400 uppercase">Missions</div>
                                        <div className="text-lg font-black text-sky-300 mt-0.5">{inf?.tasks.length || 0}</div>
                                    </div>
                                    <div className="rounded-2xl bg-[#0b1327] border border-white/[0.07] p-3">
                                        <div className="text-[10px] font-black text-slate-400 uppercase">Charge Cumulée</div>
                                        <div className="text-lg font-black text-white mt-0.5 font-mono">
                                            {inf?.totalPlannedHours || 0}h
                                        </div>
                                        <div className="text-[10px] text-slate-400">{totalHH.toLocaleString('fr-FR')} H-H</div>
                                    </div>
                                    <div className="rounded-2xl bg-[#0b1327] border border-white/[0.07] p-3">
                                        <div className="text-[10px] font-black text-slate-400 uppercase">Repos Avant Tâche</div>
                                        <div
                                            className={`text-lg font-black mt-0.5 font-mono ${
                                                status !== 'free'
                                                    ? 'text-red-300'
                                                    : inf?.restBeforeSimHours !== null && (inf?.restBeforeSimHours ?? 99) < 12
                                                      ? 'text-amber-300'
                                                      : 'text-emerald-300'
                                            }`}
                                        >
                                            {status !== 'free'
                                                ? 'Conflit'
                                                : inf?.restBeforeSimHours === null
                                                  ? '1ʳᵉ mission'
                                                  : `${inf?.restBeforeSimHours}h`}
                                        </div>
                                    </div>
                                </div>

                                {/* Visual Mini-Timeline across Shutdown */}
                                <div className="rounded-2xl bg-[#050914] border border-white/[0.07] p-3.5 space-y-2">
                                    <div className="flex items-center justify-between text-[10px] font-black text-slate-400 uppercase">
                                        <span>Frise Chronologique sur l&apos;Arrêt</span>
                                        <span className="font-mono text-slate-300">
                                            {fmtShortDT(new Date(tlStartMs))} → {fmtShortDT(new Date(tlEndMs))}
                                        </span>
                                    </div>
                                    <div className="relative h-9 rounded-xl bg-white/[0.03] border border-white/[0.06] overflow-hidden">
                                        {(inf?.busyIntervals || []).map((iv, idx) => {
                                            const left = ((iv.start.getTime() - tlStartMs) / tlSpan) * 100;
                                            const width = Math.max(1.2, ((iv.end.getTime() - iv.start.getTime()) / tlSpan) * 100);
                                            const isConf = iv.start.getTime() < liveEngine.maxEndMs && iv.end.getTime() > liveEngine.minStartMs;
                                            return (
                                                <div
                                                    key={`ex-iv-${idx}`}
                                                    className={`absolute top-1.5 h-3 rounded-sm ${
                                                        isConf ? 'bg-red-500/85' : 'bg-sky-500/80'
                                                    }`}
                                                    style={{ left: `${left}%`, width: `${width}%` }}
                                                    title={`Planifié : ${fmtShortDT(iv.start)} → ${fmtShortDT(iv.end)}`}
                                                />
                                            );
                                        })}
                                        {liveEngine.taskResults.map(tr => {
                                            const left = ((tr.startDate.getTime() - tlStartMs) / tlSpan) * 100;
                                            const width = Math.max(1.5, ((tr.endDate.getTime() - tr.startDate.getTime()) / tlSpan) * 100);
                                            return (
                                                <div
                                                    key={`sim-iv-${tr.task.id}`}
                                                    className="absolute bottom-1.5 h-3 rounded-sm bg-emerald-400/85 border border-emerald-200"
                                                    style={{ left: `${left}%`, width: `${width}%` }}
                                                    title={`Nouvelle tâche : ${tr.task['GLOBAL TASKS']} (${fmtShortDT(tr.startDate)} → ${fmtShortDT(tr.endDate)})`}
                                                />
                                            );
                                        })}
                                    </div>
                                    <div className="flex flex-wrap items-center gap-4 text-[10px] text-slate-400">
                                        <span className="inline-flex items-center gap-1.5">
                                            <span className="w-2.5 h-2.5 rounded-sm bg-sky-500/80" /> Missions existantes
                                        </span>
                                        <span className="inline-flex items-center gap-1.5">
                                            <span className="w-2.5 h-2.5 rounded-sm bg-emerald-400/85" /> Tâche à assigner
                                        </span>
                                        <span className="inline-flex items-center gap-1.5">
                                            <span className="w-2.5 h-2.5 rounded-sm bg-red-500/85" /> Chevauchement
                                        </span>
                                    </div>
                                </div>

                                {/* Full Chronological Activity List */}
                                <div className="space-y-2">
                                    <h4 className="text-xs font-black text-slate-300 uppercase tracking-wider">
                                        Parcours Chronologique Complet ({activities.length} élément{activities.length > 1 ? 's' : ''})
                                    </h4>
                                    <div className="space-y-1.5">
                                        {activities.map(act => (
                                            <div
                                                key={act.id}
                                                className={`rounded-xl px-3.5 py-2.5 border flex flex-wrap items-center justify-between gap-2 ${
                                                    act.isSimulated
                                                        ? 'bg-emerald-500/12 border-emerald-500/45'
                                                        : act.hasConflict
                                                          ? 'bg-red-500/12 border-red-500/40'
                                                          : 'bg-[#0b1327] border-white/[0.06]'
                                                }`}
                                            >
                                                <div className="min-w-0 flex-1">
                                                    <div className="flex items-center gap-2 flex-wrap">
                                                        {act.isSimulated ? (
                                                            <span className="text-[9px] font-black uppercase px-1.5 py-0.5 rounded bg-emerald-500 text-slate-950">
                                                                🆕 À ASSIGNER
                                                            </span>
                                                        ) : act.hasConflict ? (
                                                            <span className="text-[9px] font-black uppercase px-1.5 py-0.5 rounded bg-red-500/25 text-red-200 border border-red-500/40">
                                                                🔴 CONFLIT
                                                            </span>
                                                        ) : (
                                                            <span className="text-[9px] font-black uppercase px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300">
                                                                PLANIFIÉ
                                                            </span>
                                                        )}
                                                        <span className="text-xs font-bold text-white truncate">{act.action}</span>
                                                    </div>
                                                    <div className="text-[10px] text-slate-400 mt-0.5">
                                                        Équipement : <strong className="text-slate-300">{act.equipment}</strong>
                                                    </div>
                                                </div>
                                                <div className="text-right shrink-0">
                                                    <div className="text-[11px] font-mono font-bold text-slate-200">
                                                        {fmtShortDT(act.start)} → {fmtShortDT(act.end)}
                                                    </div>
                                                    <div className="text-[10px] font-mono text-slate-400">{act.durationH}h</div>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            </div>

                            {/* Footer Actions */}
                            <div className="px-6 py-3.5 bg-[#0a1226] border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-2 shrink-0">
                                <button
                                    type="button"
                                    onClick={() => setInspectedRadarTeam(null)}
                                    className="px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold text-slate-300"
                                >
                                    Fermer
                                </button>
                                {canAssignHere && (
                                    <div className="flex flex-wrap items-center gap-2">
                                        {target24H ? (
                                            target24H.slotTeams.map((curSlotTm, sIdx) => (
                                                <button
                                                    key={sIdx}
                                                    type="button"
                                                    onClick={() => {
                                                        setTaskSlotTeam(target24H.task.id, sIdx, iTeam);
                                                        setInspectedRadarTeam(null);
                                                    }}
                                                    className="px-4 py-2 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-slate-950 font-black text-xs shadow-lg"
                                                >
                                                    ✓ Assigner Slot {sIdx + 1} ({sIdx === 0 ? 'Jour' : 'Nuit'})
                                                </button>
                                            ))
                                        ) : (
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setTeamAssignments(prev => ({ ...prev, [iDisc]: iTeam }));
                                                    setInspectedRadarTeam(null);
                                                }}
                                                className={`px-5 py-2 rounded-xl font-black text-xs shadow-lg transition-all ${
                                                    status === 'busy'
                                                        ? 'bg-amber-500 hover:bg-amber-400 text-slate-950'
                                                        : 'bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-slate-950'
                                                }`}
                                            >
                                                {status === 'busy'
                                                    ? `⚠️ Forcer & Assigner ${iTeam}`
                                                    : `✓ Confirmer & Assigner ${iTeam}`}
                                            </button>
                                        )}
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>
                );
            })()}
            {/* ── PRE-APPLY OVERRUN CONFIRMATION MODAL ──────────────────────────── */}
            {showOverrunConfirmModal && liveEngine && (() => {
                const cal24h = calendars.find(c => c.mode === '24H');
                const cal12h = calendars.find(c => c.mode === 'SHIFT' && c.shiftDurationH >= 11.5);
                const isAll24H = liveEngine.taskResults.every(r => r.calendar?.mode === '24H');
                const curDailyH = liveEngine.taskResults[0]?.calendar?.shiftDurationH || 8;
                const canParallel = selectedTasks.length > 1 && relation === 'FS';

                return (
                    <div
                        className="fixed inset-0 z-[190] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
                        onClick={() => setShowOverrunConfirmModal(false)}
                    >
                        <div
                            className="w-full max-w-xl rounded-3xl bg-[#070e20] border border-amber-500/40 shadow-2xl overflow-hidden"
                            onClick={e => e.stopPropagation()}
                        >
                            <div className="h-1.5 w-full bg-gradient-to-r from-amber-500 via-orange-500 to-red-500" />
                            <div className="p-6 space-y-4">
                                <div className="flex items-start gap-3.5">
                                    <div className="w-11 h-11 rounded-2xl bg-amber-500/15 border border-amber-500/40 text-amber-300 flex items-center justify-center text-xl shrink-0">
                                        ⚠️
                                    </div>
                                    <div>
                                        <h3 className="text-base font-black text-white">
                                            Dépassement de la durée planifiée de l&apos;arrêt
                                        </h3>
                                        <p className="text-xs text-slate-300 mt-1 leading-relaxed">
                                            Cette planification dépasse la clôture de l&apos;arrêt de{' '}
                                            <strong className="text-amber-300 font-mono">
                                                +{liveEngine.overrunHours.toFixed(1)}h ({(liveEngine.overrunHours / 24).toFixed(1)} jours)
                                            </strong>.
                                        </p>
                                    </div>
                                </div>

                                <div className="grid grid-cols-2 gap-3 rounded-2xl bg-[#050914] border border-white/[0.07] p-3.5 text-xs">
                                    <div>
                                        <div className="text-[10px] font-black text-slate-400 uppercase">Fin Calculée</div>
                                        <div className="font-mono font-black text-amber-300 mt-0.5">{fmtShortDT(liveEngine.maxEnd)}</div>
                                    </div>
                                    <div>
                                        <div className="text-[10px] font-black text-slate-400 uppercase">Clôture Arrêt</div>
                                        <div className="font-mono font-black text-white mt-0.5">
                                            {shutdownEnd ? fmtShortDT(new Date(shutdownEnd)) : '-'}
                                        </div>
                                    </div>
                                </div>

                                {( (cal24h && !isAll24H) || canParallel || (cal12h && !isAll24H && curDailyH < 11.5) ) && (
                                    <div className="space-y-2">
                                        <div className="text-[10px] font-black uppercase tracking-wider text-emerald-300">
                                            💡 Solutions rapides pour rentrer dans l&apos;arrêt :
                                        </div>
                                        <div className="flex flex-col gap-2">
                                            {cal24h && !isAll24H && (
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        setUsePerTaskCalendar(false);
                                                        setSelectedCalendarId(cal24h.id);
                                                        setShowOverrunConfirmModal(false);
                                                    }}
                                                    className="w-full text-left px-3.5 py-2.5 rounded-xl bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-400/40 text-indigo-100 text-xs font-bold transition-all"
                                                >
                                                    🔄 Basculer en Relève 24H/24 (2×12h Jour/Nuit) — recommandé si même équipement
                                                </button>
                                            )}
                                            {canParallel && (
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        setRelation('SS');
                                                        setShowOverrunConfirmModal(false);
                                                    }}
                                                    className="w-full text-left px-3.5 py-2.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/40 text-emerald-100 text-xs font-bold transition-all"
                                                >
                                                    🔀 Passer les {selectedTasks.length} tâches en Parallèle (avec équipes distinctes)
                                                </button>
                                            )}
                                            {cal12h && !isAll24H && curDailyH < 11.5 && (
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        setUsePerTaskCalendar(false);
                                                        setSelectedCalendarId(cal12h.id);
                                                        setShowOverrunConfirmModal(false);
                                                    }}
                                                    className="w-full text-left px-3.5 py-2.5 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/40 text-sky-100 text-xs font-bold transition-all"
                                                >
                                                    ⏱️ Passer sur le poste allongé 12h/j ({cal12h.name})
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                )}

                                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.08]">
                                    <button
                                        type="button"
                                        onClick={() => setShowOverrunConfirmModal(false)}
                                        className="px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold text-slate-300"
                                    >
                                        ← Revenir modifier
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => handleCommitSchedule(undefined, true)}
                                        className="px-5 py-2 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 font-black text-xs shadow-lg"
                                    >
                                        ⚠️ Appliquer malgré le dépassement
                                    </button>
                                </div>
                            </div>
                        </div>
                    </div>
                );
            })()}
        </div>
    );
};
