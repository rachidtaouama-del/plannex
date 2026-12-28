import React, { useMemo, useState, useEffect, useRef } from 'react';
import type { ScheduledTask, SchedulingTaskData } from '../types';
import {
    exportFlowNetworkStudio,
    exportTeamMobilityStudio,
    exportResourceLevelingStudio,
    type StudioExportFormat,
    type StudioExportTheme,
    type ExportCardOptions,
} from '../services/flowStudioExportService';

type FlowAutoLayoutMode = 'waves' | 'chrono' | 'discipline' | 'equipment' | 'workload';
type FlowArrowVisibility = 'focus' | 'all' | 'none';
type FlowArrowScope = 'direct' | 'chain';

interface FlowBoardSnapshot {
    manualPositions: Record<number, { x: number; y: number }>;
    customDisciplineColors: Record<string, string>;
    customCardColors: Record<number, string>;
    pinnedArrowTaskIds: number[];
    arrowScopeMode: FlowArrowScope;
    forceCriticalRed: boolean;
    autoLayoutMode: FlowAutoLayoutMode;
}

const CARD_COLOR_PRESETS = [
    '#3b82f6',
    '#10b981',
    '#f59e0b',
    '#ef4444',
    '#8b5cf6',
    '#ec4899',
    '#06b6d4',
    '#84cc16',
    '#f97316',
    '#14b8a6',
];

function hexToRgba(hex: string, alpha: number): string {
    const clean = (hex || '#3b82f6').replace('#', '').trim();
    if (clean.length === 3) {
        const r = parseInt(clean[0] + clean[0], 16);
        const g = parseInt(clean[1] + clean[1], 16);
        const b = parseInt(clean[2] + clean[2], 16);
        return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    }
    if (clean.length === 6) {
        const r = parseInt(clean.slice(0, 2), 16);
        const g = parseInt(clean.slice(2, 4), 16);
        const b = parseInt(clean.slice(4, 6), 16);
        return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    }
    return `rgba(59, 130, 246, ${alpha})`;
}

const CARD_W = 252;
const CARD_H = 88;
const COL_GAP = 76;
const ROW_GAP = 18;
const BOARD_PAD_X = 28;
const BOARD_HEADER_H = 24;
const COLLISION_PAD_X = 20;
const COLLISION_PAD_Y = 16;

/**
 * Magnetic Anti-Overlap Collision Resolver:
 * Guarantees NO card can ever hide another card when dropped or tidied.
 * Keeps `pinnedIds` (the card(s) the user just dropped) right where the user placed them
 * and smoothly pushes any collided card out of the way.
 */
function resolveCardCollisions(
    positions: Record<number, { x: number; y: number }>,
    taskIds: number[],
    pinnedIds: Set<number> = new Set()
): Record<number, { x: number; y: number }> {
    const out: Record<number, { x: number; y: number }> = {};
    taskIds.forEach(id => {
        if (positions[id]) out[id] = { x: positions[id].x, y: positions[id].y };
    });

    const minDx = CARD_W + COLLISION_PAD_X;
    const minDy = CARD_H + COLLISION_PAD_Y;

    for (let iter = 0; iter < 18; iter++) {
        let movedAny = false;
        for (let i = 0; i < taskIds.length; i++) {
            const idA = taskIds[i];
            const a = out[idA];
            if (!a) continue;
            for (let j = i + 1; j < taskIds.length; j++) {
                const idB = taskIds[j];
                const b = out[idB];
                if (!b) continue;

                const cxA = a.x + CARD_W / 2;
                const cyA = a.y + CARD_H / 2;
                const cxB = b.x + CARD_W / 2;
                const cyB = b.y + CARD_H / 2;

                const dx = cxB - cxA;
                const dy = cyB - cyA;
                const overlapX = minDx - Math.abs(dx);
                const overlapY = minDy - Math.abs(dy);

                if (overlapX > 0 && overlapY > 0) {
                    movedAny = true;
                    const aPinned = pinnedIds.has(idA);
                    const bPinned = pinnedIds.has(idB);

                    // Prefer vertical separation (cleaner for left-to-right flowcharts) unless horizontal is much smaller
                    const pushVertically = overlapY <= overlapX * 1.15;
                    if (pushVertically) {
                        const dir = dy >= 0 ? 1 : -1;
                        if (aPinned && !bPinned) {
                            b.y = Math.max(20, Math.round(b.y + dir * overlapY));
                        } else if (bPinned && !aPinned) {
                            a.y = Math.max(20, Math.round(a.y - dir * overlapY));
                        } else {
                            const half = Math.ceil(overlapY / 2);
                            a.y = Math.max(20, Math.round(a.y - dir * half));
                            b.y = Math.max(20, Math.round(b.y + dir * half));
                        }
                    } else {
                        const dir = dx >= 0 ? 1 : -1;
                        if (aPinned && !bPinned) {
                            b.x = Math.max(20, Math.round(b.x + dir * overlapX));
                        } else if (bPinned && !aPinned) {
                            a.x = Math.max(20, Math.round(a.x - dir * overlapX));
                        } else {
                            const half = Math.ceil(overlapX / 2);
                            a.x = Math.max(20, Math.round(a.x - dir * half));
                            b.x = Math.max(20, Math.round(b.x + dir * half));
                        }
                    }
                }
            }
        }
        if (!movedAny) break;
    }
    return out;
}

/** Build a clean orthogonal Metro-Rail SVG path with smooth rounded corners */
function buildOrthogonalRail(x1: number, y1: number, x2: number, y2: number): string {
    const r = 10;
    if (Math.abs(y2 - y1) < 2 && x2 > x1) {
        return `M ${x1} ${y1} L ${x2} ${y2}`;
    }
    if (x2 >= x1 + 28) {
        const midX = x1 + (x2 - x1) * 0.5;
        const dy = y2 > y1 ? 1 : -1;
        const rr = Math.min(r, Math.abs(y2 - y1) / 2, (midX - x1) / 2);
        return [
            `M ${x1} ${y1}`,
            `L ${midX - rr} ${y1}`,
            `Q ${midX} ${y1}, ${midX} ${y1 + dy * rr}`,
            `L ${midX} ${y2 - dy * rr}`,
            `Q ${midX} ${y2}, ${midX + rr} ${y2}`,
            `L ${x2} ${y2}`,
        ].join(' ');
    }
    // Wrap-around orthogonal route if user manually dragged a target card to the left of its predecessor
    const outX = x1 + 22;
    const inX = x2 - 22;
    const midY = y2 >= y1 ? y1 + CARD_H * 0.62 : y1 - CARD_H * 0.62;
    return `M ${x1} ${y1} L ${outX} ${y1} L ${outX} ${midY} L ${inX} ${midY} L ${inX} ${y2} L ${x2} ${y2}`;
}

export interface FlowStudioShift {
    shiftIndex: number;
    teamDisplay: string;
    teamKey: string;
    startMs: number;
    endMs: number;
    durationH: number;
    manpower: number;
}

export interface FlowStudioTask {
    id: number;
    title: string;
    discipline: string;
    equipment: string;
    startMs: number;
    endMs: number;
    durationH: number;
    manpower: number;
    manHours: number;
    predecessors: number[];
    isHighRisk: boolean;
    isKeyEvent: boolean;
    primaryTeamDisplay: string;
    shifts: FlowStudioShift[];
    isDraft?: boolean;
}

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

export function normalizeSchedulingTasksForFlow(tasks: SchedulingTaskData[]): FlowStudioTask[] {
    const out: FlowStudioTask[] = [];
    for (const t of tasks) {
        if (!t.isScheduled || !t['START DATE'] || !t['END DATE']) continue;
        const st = t['START DATE'] instanceof Date ? t['START DATE'] : new Date(t['START DATE']);
        const et = t['END DATE'] instanceof Date ? t['END DATE'] : new Date(t['END DATE']);
        if (isNaN(st.getTime()) || isNaN(et.getTime()) || et.getTime() <= st.getTime()) continue;
        const disc = t.DISCIPLINE || 'Autre';
        const mp = t.EFFECTIF || 1;
        const dur = t.DUREE || (et.getTime() - st.getTime()) / 3_600_000;
        const mh = t['Heures-Homme'] && t['Heures-Homme'] > 0 ? t['Heures-Homme'] : dur * mp;

        let shifts: FlowStudioShift[] = [];
        let primaryTeamDisplay = cleanTeamLabel(t["TYPE D'EQUIPE"] || `${disc} EQ1`, disc);

        if (Array.isArray(t.shiftAssignments) && t.shiftAssignments.length > 0) {
            shifts = t.shiftAssignments
                .map((s, idx) => {
                    const sst = s.startTime instanceof Date ? s.startTime : new Date(s.startTime);
                    const set = s.endTime instanceof Date ? s.endTime : new Date(s.endTime);
                    const disp = cleanTeamLabel(s.teamType || primaryTeamDisplay, disc);
                    return {
                        shiftIndex: s.shiftIndex || idx + 1,
                        teamDisplay: disp,
                        teamKey: `${disc}::${disp}`,
                        startMs: sst.getTime(),
                        endMs: set.getTime(),
                        durationH: s.durationH || (set.getTime() - sst.getTime()) / 3_600_000,
                        manpower: s.manpower || mp,
                    };
                })
                .filter(s => !isNaN(s.startMs) && !isNaN(s.endMs) && s.endMs > s.startMs);
            const uniq = Array.from(new Set(shifts.map(s => s.teamDisplay)));
            primaryTeamDisplay = uniq.join(' / ');
        } else {
            shifts = [
                {
                    shiftIndex: 1,
                    teamDisplay: primaryTeamDisplay,
                    teamKey: `${disc}::${primaryTeamDisplay}`,
                    startMs: st.getTime(),
                    endMs: et.getTime(),
                    durationH: dur,
                    manpower: mp,
                },
            ];
        }

        out.push({
            id: t.id,
            title: t['GLOBAL TASKS'] || `Tâche #${t.id}`,
            discipline: disc,
            equipment: (t['Nom Equipement'] || 'Non spécifié').trim() || 'Non spécifié',
            startMs: shifts.length > 0 ? Math.min(...shifts.map(s => s.startMs)) : st.getTime(),
            endMs: shifts.length > 0 ? Math.max(...shifts.map(s => s.endMs)) : et.getTime(),
            durationH: dur,
            manpower: mp,
            manHours: mh,
            predecessors: Array.isArray(t.predecessor) ? t.predecessor : [],
            isHighRisk: String(t['COMMENTAIRE HSE']) === '1' || t.THR === 1,
            isKeyEvent: !!t.isKeyEvent,
            primaryTeamDisplay,
            shifts,
        });
    }
    return out;
}

export function normalizeScheduledTasksForFlow(tasks: ScheduledTask[]): FlowStudioTask[] {
    const out: FlowStudioTask[] = [];
    for (const t of tasks) {
        const st = t.startTime instanceof Date ? t.startTime : new Date(t.startTime);
        const et = t.endTime instanceof Date ? t.endTime : new Date(t.endTime);
        if (isNaN(st.getTime()) || isNaN(et.getTime()) || et.getTime() <= st.getTime()) continue;
        const disc = t.discipline || 'Autre';
        const mp = t.manpower || 1;
        const dur = t.duration || (et.getTime() - st.getTime()) / 3_600_000;
        const mh = t.manHours && t.manHours > 0 ? t.manHours : dur * mp;

        let shifts: FlowStudioShift[] = [];
        let primaryTeamDisplay = cleanTeamLabel(t.team || `${disc} EQ1`, disc);

        if (Array.isArray(t.shiftAssignments) && t.shiftAssignments.length > 0) {
            shifts = t.shiftAssignments
                .map((s, idx) => {
                    const sst = s.startTime instanceof Date ? s.startTime : new Date(s.startTime);
                    const set = s.endTime instanceof Date ? s.endTime : new Date(s.endTime);
                    const disp = cleanTeamLabel(s.teamType || primaryTeamDisplay, disc);
                    return {
                        shiftIndex: s.shiftIndex || idx + 1,
                        teamDisplay: disp,
                        teamKey: `${disc}::${disp}`,
                        startMs: sst.getTime(),
                        endMs: set.getTime(),
                        durationH: s.durationH || (set.getTime() - sst.getTime()) / 3_600_000,
                        manpower: s.manpower || mp,
                    };
                })
                .filter(s => !isNaN(s.startMs) && !isNaN(s.endMs) && s.endMs > s.startMs);
            const uniq = Array.from(new Set(shifts.map(s => s.teamDisplay)));
            primaryTeamDisplay = uniq.join(' / ');
        } else {
            shifts = [
                {
                    shiftIndex: 1,
                    teamDisplay: primaryTeamDisplay,
                    teamKey: `${disc}::${primaryTeamDisplay}`,
                    startMs: st.getTime(),
                    endMs: et.getTime(),
                    durationH: dur,
                    manpower: mp,
                },
            ];
        }

        out.push({
            id: t.id,
            title: t.action || `Tâche #${t.id}`,
            discipline: disc,
            equipment: (t.equipment || 'Non spécifié').trim() || 'Non spécifié',
            startMs: shifts.length > 0 ? Math.min(...shifts.map(s => s.startMs)) : st.getTime(),
            endMs: shifts.length > 0 ? Math.max(...shifts.map(s => s.endMs)) : et.getTime(),
            durationH: dur,
            manpower: mp,
            manHours: mh,
            predecessors: Array.isArray(t.predecessor) ? t.predecessor : [],
            isHighRisk: !!t.isHighRisk,
            isKeyEvent: !!t.isKeyEvent,
            primaryTeamDisplay,
            shifts,
        });
    }
    return out;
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

const fmtDT = (ms: number) =>
    new Date(ms).toLocaleString('fr-FR', {
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
    });

function computeSweepPeakFromShifts(
    shifts: { startMs: number; endMs: number; manpower: number }[],
    clipS?: number,
    clipE?: number
): number {
    if (shifts.length === 0) return 0;
    const evs: { t: number; type: 's' | 'e'; mp: number }[] = [];
    for (const s of shifts) {
        const a = clipS !== undefined ? Math.max(s.startMs, clipS) : s.startMs;
        const b = clipE !== undefined ? Math.min(s.endMs, clipE) : s.endMs;
        if (a < b && s.manpower > 0) {
            evs.push({ t: a, type: 's', mp: s.manpower });
            evs.push({ t: b, type: 'e', mp: s.manpower });
        }
    }
    if (evs.length === 0) return 0;
    evs.sort((x, y) => x.t - y.t || (x.type === 'e' ? -1 : 1));
    let cur = 0;
    let peak = 0;
    for (let i = 0; i < evs.length; i++) {
        cur += evs[i].type === 's' ? evs[i].mp : -evs[i].mp;
        if (i + 1 < evs.length && evs[i + 1].t === evs[i].t) continue;
        if (cur > peak) peak = cur;
    }
    return peak;
}

interface ShutdownFlowStudioModalProps {
    isOpen: boolean;
    onClose: () => void;
    flowTasks: FlowStudioTask[];
    shutdownStart?: string;
    shutdownEnd?: string;
    initialTab?: 'network' | 'mobility' | 'equipment';
    allSchedulingTasks?: SchedulingTaskData[];
    defaultBuildMode?: boolean;
    onUpdateTaskPredecessors?: (taskId: number, newPredecessors: number[]) => void;
    onOpenScheduleAssistant?: (
        taskIds: number[],
        prefill?: { predecessorIds: number[]; relation: 'FS' | 'SS' }
    ) => void;
    onOpenEditTask?: (taskId: number) => void;
    onUnscheduleTask?: (taskId: number) => void;
    onDeleteTask?: (taskId: number) => void;
    onApplyLeveledShifts?: (shiftsByTaskId: Record<number, number>) => void;
}

export const ShutdownFlowStudioModal: React.FC<ShutdownFlowStudioModalProps> = ({
    isOpen,
    onClose,
    flowTasks,
    shutdownStart,
    shutdownEnd,
    initialTab = 'network',
    allSchedulingTasks,
    defaultBuildMode = false,
    onUpdateTaskPredecessors,
    onOpenScheduleAssistant,
    onOpenEditTask,
    onUnscheduleTask,
    onDeleteTask,
    onApplyLeveledShifts,
}) => {
    const canBuild = Boolean(allSchedulingTasks && onUpdateTaskPredecessors && onOpenScheduleAssistant);
    const [activeMode, setActiveMode] = useState<'network' | 'mobility' | 'equipment'>(initialTab);
    const [isBuildMode, setIsBuildMode] = useState<boolean>(Boolean(defaultBuildMode && canBuild));
    const [isBacklogOpen, setIsBacklogOpen] = useState<boolean>(true);
    const [backlogSearch, setBacklogSearch] = useState<string>('');
    const [backlogDiscFilter, setBacklogDiscFilter] = useState<string>('ALL');
    const [backlogEquipFilter, setBacklogEquipFilter] = useState<string>('ALL');
    const [backlogFamilyFilter, setBacklogFamilyFilter] = useState<string>('ALL');
    const [stagedTaskIds, setStagedTaskIds] = useState<number[]>([]);
    const [edgeRelations, setEdgeRelations] = useState<Record<string, 'FS' | 'SS' | 'FF'>>({});
    const [connectingWire, setConnectingWire] = useState<{
        fromId: number;
        fromPort: 'start' | 'end';
        mouseX: number;
        mouseY: number;
    } | null>(null);
    const [selectedEdge, setSelectedEdge] = useState<{
        predId: number;
        succId: number;
        midX: number;
        midY: number;
    } | null>(null);
    const [pendingDeleteTaskId, setPendingDeleteTaskId] = useState<number | null>(null);
    const [builderToast, setBuilderToast] = useState<{
        message: string;
        type: 'info' | 'warn' | 'error' | 'success';
    } | null>(null);
    const toastTimerRef = useRef<number | null>(null);
    const showBuilderToast = (message: string, type: 'info' | 'warn' | 'error' | 'success' = 'info') => {
        setBuilderToast({ message, type });
        if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
        toastTimerRef.current = window.setTimeout(() => setBuilderToast(null), 3200);
    };

    useEffect(() => {
        if (isOpen) {
            setActiveMode(initialTab);
            const buildOn = Boolean(defaultBuildMode && canBuild);
            setIsBuildMode(buildOn);
            if (buildOn || flowTasks.length <= 30) {
                setArrowMode('all');
            }
            setSelectedEdge(null);
            setConnectingWire(null);
            setPendingDeleteTaskId(null);
        }
    }, [isOpen, initialTab, defaultBuildMode, canBuild, flowTasks.length]);

    // Prune staged draft IDs once they become scheduled or deleted
    useEffect(() => {
        if (!allSchedulingTasks) return;
        const unscheduledSet = new Set(allSchedulingTasks.filter(t => !t.isScheduled).map(t => t.id));
        setStagedTaskIds(prev => {
            const next = prev.filter(id => unscheduledSet.has(id));
            return next.length === prev.length ? prev : next;
        });
    }, [allSchedulingTasks]);

    // Merge scheduled flowTasks + staged unscheduled draft cards for the Visual Builder canvas
    const boardFlowTasks = useMemo<FlowStudioTask[]>(() => {
        if (!canBuild || !allSchedulingTasks || stagedTaskIds.length === 0) return flowTasks;
        const scheduledIdSet = new Set(flowTasks.map(t => t.id));
        const stagedSet = new Set(stagedTaskIds);
        const nowMs = shutdownStart ? new Date(shutdownStart).getTime() || Date.now() : Date.now();
        const drafts: FlowStudioTask[] = [];
        for (const t of allSchedulingTasks) {
            if (scheduledIdSet.has(t.id) || !stagedSet.has(t.id)) continue;
            const disc = t.DISCIPLINE || 'Autre';
            const dur = Number(t.DUREE) || 8;
            const mp = Number(t.EFFECTIF) || 1;
            drafts.push({
                id: t.id,
                title: t['GLOBAL TASKS'] || `Tâche #${t.id}`,
                discipline: disc,
                equipment: (t['Nom Equipement'] || 'Non spécifié').trim() || 'Non spécifié',
                startMs: nowMs,
                endMs: nowMs + dur * 3_600_000,
                durationH: dur,
                manpower: mp,
                manHours: dur * mp,
                predecessors: Array.isArray(t.predecessor) ? t.predecessor : [],
                isHighRisk: String(t['COMMENTAIRE HSE']) === '1' || t.THR === 1,
                isKeyEvent: !!t.isKeyEvent,
                primaryTeamDisplay: 'À assigner',
                shifts: [],
                isDraft: true,
            });
        }
        return [...flowTasks, ...drafts];
    }, [flowTasks, allSchedulingTasks, stagedTaskIds, canBuild, shutdownStart]);

    // Unscheduled tasks available in the Backlog Dock
    const backlogTasks = useMemo(() => {
        if (!allSchedulingTasks) return [];
        const stagedSet = new Set(stagedTaskIds);
        return allSchedulingTasks.filter(t => !t.isScheduled && !stagedSet.has(t.id));
    }, [allSchedulingTasks, stagedTaskIds]);

    const backlogDisciplines = useMemo(
        () => Array.from(new Set(backlogTasks.map(t => t.DISCIPLINE || 'Autre'))).sort(naturalCompare),
        [backlogTasks]
    );
    const backlogEquipments = useMemo(
        () => Array.from(new Set(backlogTasks.map(t => (t['Nom Equipement'] || 'Non spécifié').trim() || 'Non spécifié'))).sort(naturalCompare),
        [backlogTasks]
    );
    const backlogFamilies = useMemo(
        () => Array.from(new Set(backlogTasks.map(t => (t.FAMILLE || '').trim()).filter(Boolean))).sort(naturalCompare),
        [backlogTasks]
    );
    const filteredBacklogTasks = useMemo(() => {
        const q = backlogSearch.trim().toLowerCase();
        return backlogTasks.filter(t => {
            if (backlogDiscFilter !== 'ALL' && (t.DISCIPLINE || 'Autre') !== backlogDiscFilter) return false;
            const eq = (t['Nom Equipement'] || 'Non spécifié').trim() || 'Non spécifié';
            if (backlogEquipFilter !== 'ALL' && eq !== backlogEquipFilter) return false;
            if (backlogFamilyFilter !== 'ALL' && (t.FAMILLE || '').trim() !== backlogFamilyFilter) return false;
            if (q) {
                const hay = `${t['GLOBAL TASKS'] || ''} ${t.DISCIPLINE || ''} ${eq} ${t.FAMILLE || ''} ${t.OT || ''} ${t.id}`.toLowerCase();
                if (!hay.includes(q)) return false;
            }
            return true;
        });
    }, [backlogTasks, backlogSearch, backlogDiscFilter, backlogEquipFilter, backlogFamilyFilter]);
    const [zoomFactor, setZoomFactor] = useState<number>(1);
    const [isPresentationMode, setIsPresentationMode] = useState<boolean>(false);
    const [autoLayoutMode, setAutoLayoutMode] = useState<FlowAutoLayoutMode>('waves');
    const [isAutoOrgMenuOpen, setIsAutoOrgMenuOpen] = useState<boolean>(false);
    const [isColorPaletteMenuOpen, setIsColorPaletteMenuOpen] = useState<boolean>(false);
    const [arrowMode, setArrowMode] = useState<FlowArrowVisibility>(
        defaultBuildMode || flowTasks.length <= 30 ? 'all' : 'focus'
    );
    const [arrowScopeMode, setArrowScopeMode] = useState<FlowArrowScope>('chain');
    const [forceCriticalRed, setForceCriticalRed] = useState<boolean>(false);
    const [hoveredNodeId, setHoveredNodeId] = useState<number | null>(null);
    const [pinnedArrowTaskIds, setPinnedArrowTaskIds] = useState<number[]>([]);
    const [customDisciplineColors, setCustomDisciplineColors] = useState<Record<string, string>>({});
    const [customCardColors, setCustomCardColors] = useState<Record<number, string>>({});
    const [multiSelectedIds, setMultiSelectedIds] = useState<number[]>([]);
    const [openCardColorPickerId, setOpenCardColorPickerId] = useState<number | null>(null);
    const [showMinimap, setShowMinimap] = useState<boolean>(true);
    const [isExportingPng, setIsExportingPng] = useState<boolean>(false);
    const [isExportMenuOpen, setIsExportMenuOpen] = useState<boolean>(false);
    const [exportTheme, setExportTheme] = useState<StudioExportTheme>('dark');
    const [exportCardOptions, setExportCardOptions] = useState<ExportCardOptions>({
        showFloat: true,
        showDiscipline: true,
        showTiming: true,
        showDuration: true,
    });
    // Resource Leveling (Tab 3 — Primavera P6 style)
    const [manpowerCeiling, setManpowerCeiling] = useState<number>(60);
    const [leveledOffsetsMs, setLeveledOffsetsMs] = useState<Record<number, number>>({});
    const [appliedLevelingHistory, setAppliedLevelingHistory] = useState<Record<number, number>[]>([]);
    const [selectedHistDayIdx, setSelectedHistDayIdx] = useState<number | null>(null);
    const [viewportScroll, setViewportScroll] = useState({ left: 0, top: 0, width: 1200, height: 650 });

    // Undo / Redo Stacks (up to 40 snapshots)
    const [undoStack, setUndoStack] = useState<FlowBoardSnapshot[]>([]);
    const [redoStack, setRedoStack] = useState<FlowBoardSnapshot[]>([]);

    const layoutStorageKey = useMemo(() => {
        const sig = flowTasks
            .map(t => t.id)
            .sort((a, b) => a - b)
            .slice(0, 40)
            .join('_');
        return `planex_flow_layout_v1_${flowTasks.length}_${sig}`;
    }, [flowTasks]);

    const prefsStorageKey = useMemo(() => `${layoutStorageKey}_prefs`, [layoutStorageKey]);

    const [manualPositions, setManualPositions] = useState<Record<number, { x: number; y: number }>>(() => {
        try {
            const raw = localStorage.getItem(layoutStorageKey);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && typeof parsed === 'object') return parsed;
            }
        } catch { }
        return {};
    });

    // Restore persisted custom card layout & color/pin preferences when project/tasks signature changes
    useEffect(() => {
        try {
            const raw = localStorage.getItem(layoutStorageKey);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && typeof parsed === 'object') {
                    setManualPositions(parsed);
                } else {
                    setManualPositions({});
                }
            } else {
                setManualPositions({});
            }
        } catch {
            setManualPositions({});
        }
        try {
            const rawPrefs = localStorage.getItem(prefsStorageKey);
            if (rawPrefs) {
                const p = JSON.parse(rawPrefs);
                if (p && typeof p === 'object') {
                    setCustomDisciplineColors(p.customDisciplineColors || {});
                    setCustomCardColors(p.customCardColors || {});
                    setPinnedArrowTaskIds(Array.isArray(p.pinnedArrowTaskIds) ? p.pinnedArrowTaskIds : []);
                    setArrowScopeMode(p.arrowScopeMode === 'direct' ? 'direct' : 'chain');
                    setForceCriticalRed(!!p.forceCriticalRed);
                    return;
                }
            }
        } catch { }
        setCustomDisciplineColors({});
        setCustomCardColors({});
        setPinnedArrowTaskIds([]);
        setArrowScopeMode('chain');
        setForceCriticalRed(false);
    }, [layoutStorageKey, prefsStorageKey]);

    // Persist manual positions automatically
    useEffect(() => {
        try {
            if (Object.keys(manualPositions).length > 0) {
                localStorage.setItem(layoutStorageKey, JSON.stringify(manualPositions));
            } else {
                localStorage.removeItem(layoutStorageKey);
            }
        } catch { }
    }, [manualPositions, layoutStorageKey]);

    // Persist color & pinned arrow preferences automatically
    useEffect(() => {
        try {
            const hasPrefs =
                Object.keys(customDisciplineColors).length > 0 ||
                Object.keys(customCardColors).length > 0 ||
                pinnedArrowTaskIds.length > 0 ||
                arrowScopeMode !== 'chain' ||
                forceCriticalRed;
            if (hasPrefs) {
                localStorage.setItem(
                    prefsStorageKey,
                    JSON.stringify({
                        customDisciplineColors,
                        customCardColors,
                        pinnedArrowTaskIds,
                        arrowScopeMode,
                        forceCriticalRed,
                    })
                );
            } else {
                localStorage.removeItem(prefsStorageKey);
            }
        } catch { }
    }, [customDisciplineColors, customCardColors, pinnedArrowTaskIds, arrowScopeMode, forceCriticalRed, prefsStorageKey]);

    // Snapshot ref for clean Undo/Redo without stale closures
    const snapshotStateRef = useRef<FlowBoardSnapshot>({
        manualPositions: {},
        customDisciplineColors: {},
        customCardColors: {},
        pinnedArrowTaskIds: [],
        arrowScopeMode: 'chain',
        forceCriticalRed: false,
        autoLayoutMode: 'waves',
    });
    snapshotStateRef.current = {
        manualPositions,
        customDisciplineColors,
        customCardColors,
        pinnedArrowTaskIds,
        arrowScopeMode,
        forceCriticalRed,
        autoLayoutMode,
    };

    const cloneSnapshot = (s: FlowBoardSnapshot): FlowBoardSnapshot => ({
        manualPositions: { ...s.manualPositions },
        customDisciplineColors: { ...s.customDisciplineColors },
        customCardColors: { ...s.customCardColors },
        pinnedArrowTaskIds: [...s.pinnedArrowTaskIds],
        arrowScopeMode: s.arrowScopeMode,
        forceCriticalRed: s.forceCriticalRed,
        autoLayoutMode: s.autoLayoutMode,
    });

    const pushUndoSnapshot = (overrideSnap?: FlowBoardSnapshot) => {
        const snap = cloneSnapshot(overrideSnap || snapshotStateRef.current);
        setUndoStack(prev => [...prev.slice(-39), snap]);
        setRedoStack([]);
    };

    const restoreSnapshot = (snap: FlowBoardSnapshot) => {
        setManualPositions(snap.manualPositions);
        setCustomDisciplineColors(snap.customDisciplineColors);
        setCustomCardColors(snap.customCardColors);
        setPinnedArrowTaskIds(snap.pinnedArrowTaskIds);
        setArrowScopeMode(snap.arrowScopeMode);
        setForceCriticalRed(snap.forceCriticalRed);
        setAutoLayoutMode(snap.autoLayoutMode);
    };

    const handleUndo = () => {
        setUndoStack(prev => {
            if (prev.length === 0) return prev;
            const last = prev[prev.length - 1];
            const current = cloneSnapshot(snapshotStateRef.current);
            setRedoStack(r => [...r.slice(-39), current]);
            restoreSnapshot(last);
            return prev.slice(0, -1);
        });
    };

    const handleRedo = () => {
        setRedoStack(prev => {
            if (prev.length === 0) return prev;
            const next = prev[prev.length - 1];
            const current = cloneSnapshot(snapshotStateRef.current);
            setUndoStack(u => [...u.slice(-39), current]);
            restoreSnapshot(next);
            return prev.slice(0, -1);
        });
    };

    // Keyboard shortcuts: Escape (exit Zen), Ctrl+Z (Undo), Ctrl+Y / Ctrl+Shift+Z (Redo)
    useEffect(() => {
        if (!isOpen) return;
        const onKey = (e: KeyboardEvent) => {
            const target = e.target as HTMLElement | null;
            if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
            if (e.key === 'Escape') {
                if (isPresentationMode) setIsPresentationMode(false);
                else {
                    setSelectedNodeId(null);
                    setMultiSelectedIds([]);
                    setOpenCardColorPickerId(null);
                }
            } else if (activeMode === 'network' && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
                e.preventDefault();
                handleUndo();
            } else if (
                activeMode === 'network' &&
                (e.ctrlKey || e.metaKey) &&
                (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))
            ) {
                e.preventDefault();
                handleRedo();
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [isOpen, isPresentationMode, activeMode]);

    const boardViewportRef = useRef<HTMLDivElement>(null);
    const boardCanvasInnerRef = useRef<HTMLDivElement>(null);
    const panRef = useRef<{
        startX: number;
        startY: number;
        scrollLeft: number;
        scrollTop: number;
        moved: boolean;
    } | null>(null);
    const [isPanning, setIsPanning] = useState<boolean>(false);

    const dragRef = useRef<{
        taskId: number;
        groupIds: number[];
        startMouseX: number;
        startMouseY: number;
        origMap: Record<number, { x: number; y: number }>;
        preDragSnapshot: FlowBoardSnapshot;
        ctrlOrMeta: boolean;
        moved: boolean;
    } | null>(null);
    const [draggingTaskId, setDraggingTaskId] = useState<number | null>(null);
    const [disciplineFilter, setDisciplineFilter] = useState<string>('ALL');
    const [criticalOnly, setCriticalOnly] = useState<boolean>(false);
    const [selectedNodeId, setSelectedNodeId] = useState<number | null>(null);
    const [mobilityShiftFilter, setMobilityShiftFilter] = useState<'ALL' | 'DAY' | 'NIGHT'>('ALL');
    const [selectedTeamKey, setSelectedTeamKey] = useState<string | null>(null);
    const [showTeamShiftDetails, setShowTeamShiftDetails] = useState<Record<string, boolean>>({});
    const [showEquipmentTaskDetails, setShowEquipmentTaskDetails] = useState<Record<string, boolean>>({});

    // ── LIVE ANIMATED SHUTDOWN PLAYBACK ENGINE (Mobility & Equipment Views) ──
    const [isPlaying, setIsPlaying] = useState<boolean>(false);
    const [playSpeed, setPlaySpeed] = useState<1 | 2 | 4>(1);
    const [playheadMs, setPlayheadMs] = useState<number | null>(null);

    const visibleTaskIdsRef = useRef<number[]>([]);
    const autoPositionsRef = useRef<Map<number, { x: number; y: number }>>(new Map());

    // Smooth Drag & Drop (with Multi-Select / Shift+Drag chain move + Undo + Anti-Collision on Drop!) AND Canvas Panning
    useEffect(() => {
        const handleMouseMove = (e: MouseEvent) => {
            if (panRef.current && boardViewportRef.current) {
                const dxPan = e.clientX - panRef.current.startX;
                const dyPan = e.clientY - panRef.current.startY;
                if (Math.abs(dxPan) > 3 || Math.abs(dyPan) > 3) panRef.current.moved = true;
                boardViewportRef.current.scrollLeft = panRef.current.scrollLeft - dxPan;
                boardViewportRef.current.scrollTop = panRef.current.scrollTop - dyPan;
                return;
            }
            const drag = dragRef.current;
            if (!drag) return;
            const dx = (e.clientX - drag.startMouseX) / zoomFactor;
            const dy = (e.clientY - drag.startMouseY) / zoomFactor;
            if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
                drag.moved = true;
            }
            if (drag.moved) {
                setManualPositions(prev => {
                    const next = { ...prev };
                    drag.groupIds.forEach(gid => {
                        const orig = drag.origMap[gid];
                        if (!orig) return;
                        next[gid] = {
                            x: Math.max(20, Math.round(orig.x + dx)),
                            y: Math.max(20, Math.round(orig.y + dy)),
                        };
                    });
                    return next;
                });
            }
        };
        const handleMouseUp = () => {
            if (panRef.current) {
                const wasClick = !panRef.current.moved;
                panRef.current = null;
                setIsPanning(false);
                if (wasClick) {
                    setSelectedNodeId(null);
                    setMultiSelectedIds([]);
                    setOpenCardColorPickerId(null);
                }
            }
            if (dragRef.current) {
                const finished = dragRef.current;
                dragRef.current = null;
                setDraggingTaskId(null);
                if (!finished.moved) {
                    if (finished.ctrlOrMeta) {
                        setMultiSelectedIds(prev => {
                            const has = prev.includes(finished.taskId);
                            const next = has ? prev.filter(id => id !== finished.taskId) : [...prev, finished.taskId];
                            return next;
                        });
                        setSelectedNodeId(finished.taskId);
                    } else {
                        setMultiSelectedIds([]);
                        setSelectedNodeId(prev => (prev === finished.taskId ? null : finished.taskId));
                    }
                    setOpenCardColorPickerId(null);
                } else {
                    // Push pre-drag snapshot to Undo stack
                    pushUndoSnapshot(finished.preDragSnapshot);
                    // Run Magnetic Anti-Collision so dropped card(s) NEVER hide any other card!
                    setManualPositions(prev => {
                        const allVisibleIds = visibleTaskIdsRef.current;
                        const fullPos: Record<number, { x: number; y: number }> = {};
                        allVisibleIds.forEach(id => {
                            const p = prev[id] || autoPositionsRef.current.get(id) || { x: 24, y: 24 };
                            fullPos[id] = { x: p.x, y: p.y };
                        });
                        return resolveCardCollisions(fullPos, allVisibleIds, new Set(finished.groupIds));
                    });
                }
            }
        };
        window.addEventListener('mousemove', handleMouseMove);
        window.addEventListener('mouseup', handleMouseUp);
        return () => {
            window.removeEventListener('mousemove', handleMouseMove);
            window.removeEventListener('mouseup', handleMouseUp);
        };
    }, [zoomFactor]);

    const applyAutoOrganize = (mode: FlowAutoLayoutMode) => {
        pushUndoSnapshot();
        setAutoLayoutMode(mode);
        setManualPositions({});
        setIsAutoOrgMenuOpen(false);
    };

    const disciplines = useMemo(
        () => Array.from(new Set(boardFlowTasks.map(t => t.discipline))).sort(naturalCompare),
        [boardFlowTasks]
    );

    const discColorMap = useMemo(() => {
        const m: Record<string, string> = {};
        disciplines.forEach((d, i) => {
            m[d] = customDisciplineColors[d] || DISC_PALETTE[i % DISC_PALETTE.length];
        });
        return m;
    }, [disciplines, customDisciplineColors]);

    // ── GLOBAL HORIZON & DAILY SIMULTANEOUS PEAK STRIP ────────────────────────
    const horizon = useMemo(() => {
        if (flowTasks.length === 0) {
            const now = Date.now();
            return { minMs: now, maxMs: now + 86_400_000, days: [] as { startMs: number; endMs: number; label: string; peak: number }[] };
        }
        const taskMin = Math.min(...flowTasks.map(t => t.startMs));
        const taskMax = Math.max(...flowTasks.map(t => t.endMs));
        const sParam = shutdownStart ? new Date(shutdownStart).getTime() : NaN;
        const eParam = shutdownEnd ? new Date(shutdownEnd).getTime() : NaN;
        const minMs = !isNaN(sParam) ? Math.min(sParam, taskMin) : taskMin;
        const maxMs = !isNaN(eParam) ? Math.max(eParam, taskMax) : taskMax;

        const allShifts = flowTasks.flatMap(t => t.shifts);
        const days: { startMs: number; endMs: number; label: string; peak: number }[] = [];
        const cursor = new Date(minMs);
        cursor.setHours(0, 0, 0, 0);
        while (cursor.getTime() < maxMs) {
            const ds = cursor.getTime();
            const de = ds + 24 * 3_600_000;
            days.push({
                startMs: ds,
                endMs: de,
                label: cursor.toLocaleDateString('fr-FR', { weekday: 'short', day: '2-digit', month: '2-digit' }),
                peak: computeSweepPeakFromShifts(allShifts, ds, de),
            });
            cursor.setDate(cursor.getDate() + 1);
        }
        return { minMs: days[0]?.startMs ?? minMs, maxMs: days[days.length - 1]?.endMs ?? maxMs, days };
    }, [flowTasks, shutdownStart, shutdownEnd]);

    // Smooth interval ticker for the Shutdown Animation Playhead
    useEffect(() => {
        if (!isOpen || !isPlaying) return;
        const stepMs = 2 * 3_600_000 * playSpeed; // +2h / +4h / +8h per tick
        const timer = window.setInterval(() => {
            setPlayheadMs(prev => {
                const startVal = prev === null ? horizon.minMs : prev;
                const next = startVal + stepMs;
                if (next >= horizon.maxMs) {
                    setIsPlaying(false);
                    return horizon.maxMs;
                }
                return next;
            });
        }, 120);
        return () => window.clearInterval(timer);
    }, [isOpen, isPlaying, playSpeed, horizon.minMs, horizon.maxMs]);

    // Live site stats at current playhead timestamp (when animating or scrubbing)
    const livePlayheadStats = useMemo(() => {
        if (playheadMs === null) return null;
        const activeTeams = new Map<string, { mp: number; taskTitle: string; discipline: string }>();
        flowTasks.forEach(t => {
            t.shifts.forEach(sh => {
                if (sh.startMs <= playheadMs && sh.endMs > playheadMs) {
                    activeTeams.set(sh.teamKey, { mp: sh.manpower, taskTitle: t.title, discipline: t.discipline });
                }
            });
        });
        let totalActiveMp = 0;
        activeTeams.forEach(v => {
            totalActiveMp += v.mp;
        });
        const d = new Date(playheadMs);
        const h = d.getHours();
        return {
            activeTeamCount: activeTeams.size,
            totalActiveMp,
            isNight: h >= 20 || h < 8,
            clockLabel: d.toLocaleString('fr-FR', {
                weekday: 'short',
                day: '2-digit',
                month: 'short',
                hour: '2-digit',
                minute: '2-digit',
            }),
        };
    }, [playheadMs, flowTasks]);

    // ═══════════════════════════════════════════════════════════════════════════
    // VIEW 1 ENGINE: CPM CRITICAL PATH, FLOAT & METRO MAP LANE LAYOUT
    // ═══════════════════════════════════════════════════════════════════════════
    const networkGraph = useMemo(() => {
        const byId = new Map<number, FlowStudioTask>();
        boardFlowTasks.forEach(t => byId.set(t.id, t));

        const predsMap = new Map<number, number[]>();
        const succsMap = new Map<number, number[]>();
        boardFlowTasks.forEach(t => {
            predsMap.set(t.id, []);
            succsMap.set(t.id, []);
        });

        // STRICT INTEGRITY RULE: Only scheduled tasks (!isDraft) can have links drawn between them!
        boardFlowTasks.forEach(t => {
            if (t.isDraft) return;
            t.predecessors.forEach(pid => {
                const predNode = byId.get(pid);
                if (predNode && !predNode.isDraft && pid !== t.id) {
                    predsMap.get(t.id)!.push(pid);
                    succsMap.get(pid)!.push(t.id);
                }
            });
        });

        const scheduledOnly = boardFlowTasks.filter(t => !t.isDraft);
        const projectMinStart = scheduledOnly.length > 0 ? Math.min(...scheduledOnly.map(t => t.startMs)) : 0;
        const projectMaxEnd = scheduledOnly.length > 0 ? Math.max(...scheduledOnly.map(t => t.endMs)) : 0;

        // Backward pass in reverse chronological order on scheduled tasks to compute true Total Float (Marge Totale)
        const sortedDesc = [...scheduledOnly].sort((a, b) => b.endMs - a.endMs || b.startMs - a.startMs);
        const latestFinishMs = new Map<number, number>();
        const totalFloatH = new Map<number, number>();

        sortedDesc.forEach(t => {
            const succs = (succsMap.get(t.id) || []).filter(sid => !byId.get(sid)?.isDraft);
            if (succs.length === 0) {
                latestFinishMs.set(t.id, projectMaxEnd);
            } else {
                let minSuccLatestStart = projectMaxEnd;
                succs.forEach(sid => {
                    const st = byId.get(sid)!;
                    const sLF = latestFinishMs.get(sid) ?? projectMaxEnd;
                    const sCalSpan = st.endMs - st.startMs;
                    const sLS = sLF - sCalSpan;
                    if (sLS < minSuccLatestStart) minSuccLatestStart = sLS;
                });
                latestFinishMs.set(t.id, Math.max(t.endMs, minSuccLatestStart));
            }
            const lf = latestFinishMs.get(t.id)!;
            totalFloatH.set(t.id, Math.max(0, (lf - t.endMs) / 3_600_000));
        });
        boardFlowTasks.forEach(t => {
            if (t.isDraft) totalFloatH.set(t.id, 999);
        });

        // Filtered nodes
        const visibleTasks = boardFlowTasks.filter(t => {
            if (disciplineFilter !== 'ALL' && t.discipline !== disciplineFilter) return false;
            if (criticalOnly && (t.isDraft || (totalFloatH.get(t.id) ?? 999) > 0.5)) return false;
            return true;
        });

        // Compute topological depth (Stage / Wave 0, 1, 2...) for clean Stage Flowchart
        const depthMap = new Map<number, number>();
        const computeDepth = (id: number, visiting = new Set<number>()): number => {
            if (depthMap.has(id)) return depthMap.get(id)!;
            if (visiting.has(id)) return 0;
            visiting.add(id);
            const ps = predsMap.get(id) || [];
            let d = 0;
            ps.forEach(pid => {
                d = Math.max(d, computeDepth(pid, visiting) + 1);
            });
            depthMap.set(id, d);
            return d;
        };
        boardFlowTasks.forEach(t => computeDepth(t.id));

        // Build Auto-Organized Coordinates based on `autoLayoutMode`
        const autoPositions = new Map<number, { x: number; y: number }>();
        const columnHeaders: { x: number; w: number; title: string; subtitle: string; count: number }[] = [];
        const horizontalBands: { y: number; h: number; title: string; color: string; count: number }[] = [];

        const sortWithinColumn = (a: FlowStudioTask, b: FlowStudioTask) => {
            if (autoLayoutMode === 'workload') {
                return b.manHours - a.manHours || b.manpower - a.manpower;
            }
            const aCrit = (totalFloatH.get(a.id) ?? 999) <= 0.5 ? 0 : 1;
            const bCrit = (totalFloatH.get(b.id) ?? 999) <= 0.5 ? 0 : 1;
            if (aCrit !== bCrit) return aCrit - bCrit; // Critical Path ALWAYS forms the top straight highway!
            return a.startMs - b.startMs || b.manHours - a.manHours;
        };

        if (autoLayoutMode === 'waves' || autoLayoutMode === 'workload') {
            const byWave = new Map<number, FlowStudioTask[]>();
            visibleTasks.forEach(t => {
                const w = depthMap.get(t.id) ?? 0;
                if (!byWave.has(w)) byWave.set(w, []);
                byWave.get(w)!.push(t);
            });
            const sortedWaves = Array.from(byWave.keys()).sort((a, b) => a - b);
            sortedWaves.forEach((w, colIdx) => {
                const colTasks = byWave.get(w)!.sort(sortWithinColumn);
                const colX = BOARD_PAD_X + colIdx * (CARD_W + COL_GAP);
                const minS = Math.min(...colTasks.map(t => t.startMs));
                const maxE = Math.max(...colTasks.map(t => t.endMs));
                columnHeaders.push({
                    x: colX,
                    w: CARD_W,
                    title: `ÉTAPE ${colIdx + 1}`,
                    subtitle: `${new Date(minS).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' })} → ${new Date(maxE).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' })}`,
                    count: colTasks.length,
                });
                colTasks.forEach((t, rowIdx) => {
                    autoPositions.set(t.id, {
                        x: colX,
                        y: BOARD_HEADER_H + 14 + rowIdx * (CARD_H + ROW_GAP),
                    });
                });
            });
        } else if (autoLayoutMode === 'chrono') {
            const byDay = new Map<string, FlowStudioTask[]>();
            visibleTasks.forEach(t => {
                const d = new Date(t.startMs);
                const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
                if (!byDay.has(key)) byDay.set(key, []);
                byDay.get(key)!.push(t);
            });
            const sortedDays = Array.from(byDay.keys()).sort();
            sortedDays.forEach((dayKey, colIdx) => {
                const colTasks = byDay.get(dayKey)!.sort(sortWithinColumn);
                const colX = BOARD_PAD_X + colIdx * (CARD_W + COL_GAP);
                const dObj = new Date(`${dayKey}T00:00:00`);
                columnHeaders.push({
                    x: colX,
                    w: CARD_W,
                    title: dObj.toLocaleDateString('fr-FR', { weekday: 'short', day: '2-digit', month: 'short' }).toUpperCase(),
                    subtitle: 'Démarrages du jour',
                    count: colTasks.length,
                });
                colTasks.forEach((t, rowIdx) => {
                    autoPositions.set(t.id, {
                        x: colX,
                        y: BOARD_HEADER_H + 14 + rowIdx * (CARD_H + ROW_GAP),
                    });
                });
            });
        } else {
            // Horizontal Swimlanes by Discipline OR Equipment
            const groupKeyFn = (t: FlowStudioTask) => (autoLayoutMode === 'discipline' ? t.discipline : t.equipment);
            const byGroup = new Map<string, FlowStudioTask[]>();
            visibleTasks.forEach(t => {
                const k = groupKeyFn(t);
                if (!byGroup.has(k)) byGroup.set(k, []);
                byGroup.get(k)!.push(t);
            });
            const sortedGroups = Array.from(byGroup.keys()).sort(naturalCompare);
            let cursorY = 18;
            sortedGroups.forEach((grp, gIdx) => {
                const gTasks = byGroup.get(grp)!.sort((a, b) => a.startMs - b.startMs || sortWithinColumn(a, b));
                const perRow = 4;
                const rowsNeeded = Math.max(1, Math.ceil(gTasks.length / perRow));
                const bandH = 38 + rowsNeeded * (CARD_H + ROW_GAP) + 10;
                horizontalBands.push({
                    y: cursorY,
                    h: bandH,
                    title: grp,
                    color: autoLayoutMode === 'discipline' ? discColorMap[grp] || '#10b981' : DISC_PALETTE[gIdx % DISC_PALETTE.length],
                    count: gTasks.length,
                });
                gTasks.forEach((t, idx) => {
                    const r = Math.floor(idx / perRow);
                    const c = idx % perRow;
                    autoPositions.set(t.id, {
                        x: BOARD_PAD_X + c * (CARD_W + COL_GAP),
                        y: cursorY + 38 + r * (CARD_H + ROW_GAP),
                    });
                });
                cursorY += bandH + 16;
            });
        }

        // Ancestors & Descendants of active node (selected or hovered) for instant flow illumination
        const focusId = selectedNodeId !== null ? selectedNodeId : hoveredNodeId;
        const upstreamSet = new Set<number>();
        const downstreamSet = new Set<number>();
        if (focusId !== null && byId.has(focusId)) {
            const qUp = [...(predsMap.get(focusId) || [])];
            while (qUp.length > 0) {
                const cur = qUp.shift()!;
                if (!upstreamSet.has(cur)) {
                    upstreamSet.add(cur);
                    (predsMap.get(cur) || []).forEach(p => qUp.push(p));
                }
            }
            const qDown = [...(succsMap.get(focusId) || [])];
            while (qDown.length > 0) {
                const cur = qDown.shift()!;
                if (!downstreamSet.has(cur)) {
                    downstreamSet.add(cur);
                    (succsMap.get(cur) || []).forEach(s => qDown.push(s));
                }
            }
        }

        const criticalCount = boardFlowTasks.filter(t => !t.isDraft && (totalFloatH.get(t.id) ?? 999) <= 0.5).length;

        return {
            byId,
            predsMap,
            succsMap,
            totalFloatH,
            visibleTasks,
            autoPositions,
            columnHeaders,
            horizontalBands,
            focusId,
            upstreamSet,
            downstreamSet,
            criticalCount,
            projectMinStart,
            projectMaxEnd,
        };
    }, [boardFlowTasks, disciplineFilter, criticalOnly, selectedNodeId, hoveredNodeId, autoLayoutMode, discColorMap]);

    // ── SMART LIVE ENGINEERING ALERTS (TEAM CONFLICTS & PREDECESSOR LAG) ─────
    const teamConflictMap = useMemo(() => {
        const map = new Map<number, string>();
        const byTeam = new Map<string, { taskId: number; title: string; startMs: number; endMs: number; teamDisplay: string }[]>();
        flowTasks.forEach(t => {
            t.shifts.forEach(sh => {
                if (!byTeam.has(sh.teamKey)) byTeam.set(sh.teamKey, []);
                byTeam.get(sh.teamKey)!.push({
                    taskId: t.id,
                    title: t.title,
                    startMs: sh.startMs,
                    endMs: sh.endMs,
                    teamDisplay: sh.teamDisplay,
                });
            });
        });
        byTeam.forEach(list => {
            list.sort((a, b) => a.startMs - b.startMs);
            for (let i = 0; i < list.length; i++) {
                for (let j = i + 1; j < list.length; j++) {
                    if (list[j].startMs >= list[i].endMs - 300_000) break;
                    if (list[i].taskId !== list[j].taskId) {
                        if (!map.has(list[i].taskId)) {
                            map.set(list[i].taskId, `Conflit ${list[i].teamDisplay} avec « ${list[j].title} »`);
                        }
                        if (!map.has(list[j].taskId)) {
                            map.set(list[j].taskId, `Conflit ${list[j].teamDisplay} avec « ${list[i].title} »`);
                        }
                    }
                }
            }
        });
        return map;
    }, [flowTasks]);

    const lagAlertMap = useMemo(() => {
        const map = new Map<number, { predTitle: string; overlapH: number; rel: 'FS' | 'SS' | 'FF' }>();
        flowTasks.forEach(succ => {
            const preds = networkGraph.predsMap.get(succ.id) || [];
            for (const pid of preds) {
                const pred = networkGraph.byId.get(pid);
                if (!pred || pred.isDraft) continue;
                const rel = edgeRelations[`${pid}->${succ.id}`] || 'FS';
                let violationMs = 0;
                if (rel === 'FS') violationMs = pred.endMs - succ.startMs;
                else if (rel === 'SS') violationMs = pred.startMs - succ.startMs;
                else if (rel === 'FF') violationMs = pred.endMs - succ.endMs;
                if (violationMs > 300_000) {
                    const overlapH = Math.round((violationMs / 3_600_000) * 10) / 10;
                    const existing = map.get(succ.id);
                    if (!existing || overlapH > existing.overlapH) {
                        map.set(succ.id, { predTitle: pred.title, overlapH, rel });
                    }
                }
            }
        });
        return map;
    }, [flowTasks, networkGraph.predsMap, networkGraph.byId, edgeRelations]);

    // Persist drawn edge relations (FS / SS / FF)
    const relsStorageKey = useMemo(() => `${prefsStorageKey}_rels`, [prefsStorageKey]);
    useEffect(() => {
        try {
            const raw = localStorage.getItem(relsStorageKey);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && typeof parsed === 'object') {
                    setEdgeRelations(parsed);
                    return;
                }
            }
        } catch { }
        setEdgeRelations({});
    }, [relsStorageKey]);

    useEffect(() => {
        try {
            if (Object.keys(edgeRelations).length > 0) {
                localStorage.setItem(relsStorageKey, JSON.stringify(edgeRelations));
            } else {
                localStorage.removeItem(relsStorageKey);
            }
        } catch { }
    }, [edgeRelations, relsStorageKey]);

    // Live Wire Dragging mouse tracker
    useEffect(() => {
        if (!connectingWire) return;
        const onMove = (e: MouseEvent) => {
            const vp = boardViewportRef.current;
            if (!vp) return;
            const rect = vp.getBoundingClientRect();
            const cx = (e.clientX - rect.left + vp.scrollLeft) / zoomFactor;
            const cy = (e.clientY - rect.top + vp.scrollTop) / zoomFactor;
            setConnectingWire(prev => (prev ? { ...prev, mouseX: cx, mouseY: cy } : null));
        };
        const onUp = () => {
            setConnectingWire(null);
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
        return () => {
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
        };
    }, [connectingWire !== null, zoomFactor]);

    const wouldCreateCycle = (predId: number, succId: number): boolean => {
        if (predId === succId) return true;
        // Check if predId is reachable from succId via existing successor links
        const seen = new Set<number>([succId]);
        const q = [succId];
        while (q.length > 0) {
            const cur = q.shift()!;
            if (cur === predId) return true;
            (networkGraph.succsMap.get(cur) || []).forEach(s => {
                if (!seen.has(s)) {
                    seen.add(s);
                    q.push(s);
                }
            });
        }
        return false;
    };

    const completeWireConnection = (
        fromId: number,
        fromPort: 'start' | 'end',
        toId: number,
        toPort: 'start' | 'end'
    ) => {
        setConnectingWire(null);
        if (!onOpenScheduleAssistant || fromId === toId) return;

        // STRICT RULE 1: ONLY F -> D (Fin -> Début) is allowed!
        if (fromPort !== 'end' || toPort !== 'start') {
            showBuilderToast(
                '🚫 Seule la liaison Fin (F) → Début (D) est autorisée.',
                'error'
            );
            return;
        }

        const sourceTask = networkGraph.byId.get(fromId);
        const targetTask = networkGraph.byId.get(toId);

        // Source task must already be scheduled so its end date exists
        if (!sourceTask || sourceTask.isDraft) {
            showBuilderToast(
                '⚡ Planifiez d’abord la tâche amont avant de tirer un lien depuis son port Fin (F).',
                'warn'
            );
            return;
        }

        if (wouldCreateCycle(fromId, toId)) {
            showBuilderToast('🚫 Boucle logique impossible : cette liaison créerait un cycle.', 'error');
            return;
        }

        // STRICT RULE 2: Do NOT save any link until scheduling is applied in the Assistant!
        const existingScheduledPreds = (targetTask?.predecessors || []).filter(pid => {
            const p = networkGraph.byId.get(pid);
            return p && !p.isDraft;
        });
        const nextPreds = existingScheduledPreds.includes(fromId)
            ? existingScheduledPreds
            : [...existingScheduledPreds, fromId];

        setSelectedNodeId(toId);
        onOpenScheduleAssistant([toId], {
            predecessorIds: nextPreds,
            relation: 'FS',
        });
    };

    const removeEdgeLink = (predId: number, succId: number) => {
        const targetTask = networkGraph.byId.get(succId);
        const curPos = getNodePos(succId);

        setEdgeRelations(prev => {
            const next = { ...prev };
            delete next[`${predId}->${succId}`];
            return next;
        });
        setSelectedEdge(null);

        // If the target task is scheduled, breaking its link must unschedule it via the unified Rupture de Liens engine!
        if (targetTask && !targetTask.isDraft && onUnscheduleTask) {
            // Keep the card staged at its current canvas coordinates so the user can re-link it immediately if desired
            if (curPos) {
                setManualPositions(prev => ({ ...prev, [succId]: { x: curPos.x, y: curPos.y } }));
            }
            setStagedTaskIds(prev => (prev.includes(succId) ? prev : [...prev, succId]));
            onUnscheduleTask(succId);
            showBuilderToast(
                '🔗 Rupture de lien : déprogrammation déclenchée (la carte reste sur le plateau pour replanification).',
                'info'
            );
            return;
        }

        if (!onUpdateTaskPredecessors) return;
        const nextPreds = (targetTask?.predecessors || []).filter(p => p !== predId);
        onUpdateTaskPredecessors(succId, nextPreds);
        showBuilderToast('✂️ Lien brouillon supprimé.', 'info');
    };

    const updateEdgeRelation = (predId: number, succId: number, rel: 'FS' | 'SS' | 'FF') => {
        setEdgeRelations(prev => ({ ...prev, [`${predId}->${succId}`]: rel }));
        showBuilderToast(`🔗 Mode d'enchaînement mis à jour : ${rel}`, 'success');
    };

    const stageTaskOnCanvas = (taskId: number, dropPos?: { x: number; y: number }) => {
        if (!allSchedulingTasks) return;
        const raw = allSchedulingTasks.find(t => t.id === taskId);
        if (!raw) return;

        let targetX = dropPos?.x;
        let targetY = dropPos?.y;
        if (targetX === undefined || targetY === undefined) {
            const vp = boardViewportRef.current;
            if (vp) {
                targetX = (vp.scrollLeft + vp.clientWidth * 0.35) / zoomFactor;
                targetY = (vp.scrollTop + vp.clientHeight * 0.32) / zoomFactor;
            } else {
                targetX = 120;
                targetY = 120;
            }
        }
        targetX = Math.max(16, Math.round(targetX));
        targetY = Math.max(16, Math.round(targetY));

        // Magnetic snap: if dropped right next to the right edge of a SCHEDULED card, open Assistant pre-filled (no ghost link if cancelled!)
        let autoLinkedPredId: number | null = null;
        if (dropPos && onOpenScheduleAssistant) {
            for (const existing of networkGraph.visibleTasks) {
                if (existing.isDraft) continue;
                const ep = manualPositions[existing.id] || networkGraph.autoPositions.get(existing.id);
                if (!ep) continue;
                const dx = targetX - (ep.x + CARD_W);
                const dy = Math.abs(targetY - ep.y);
                if (dx >= -24 && dx <= 120 && dy <= 55 && existing.id !== taskId) {
                    autoLinkedPredId = existing.id;
                    break;
                }
            }
        }

        if (!raw.isScheduled) {
            setStagedTaskIds(prev => (prev.includes(taskId) ? prev : [...prev, taskId]));
        }

        setManualPositions(prev => {
            const nextPos: Record<number, { x: number; y: number }> = { ...prev };
            networkGraph.visibleTasks.forEach(t => {
                if (!nextPos[t.id]) {
                    const ap = networkGraph.autoPositions.get(t.id);
                    if (ap) nextPos[t.id] = { x: ap.x, y: ap.y };
                }
            });
            nextPos[taskId] = { x: targetX!, y: targetY! };
            const allIds = Array.from(new Set([...networkGraph.visibleTasks.map(t => t.id), taskId]));
            return resolveCardCollisions(nextPos, allIds, new Set([taskId]));
        });

        setSelectedNodeId(taskId);

        if (autoLinkedPredId !== null && onOpenScheduleAssistant && !wouldCreateCycle(autoLinkedPredId, taskId)) {
            onOpenScheduleAssistant([taskId], {
                predecessorIds: [autoLinkedPredId],
                relation: 'FS',
            });
        } else {
            showBuilderToast(`📌 Carte déposée sur le plateau — tirez un fil F → D vers elle ou cliquez ⚡ Planifier.`, 'info');
        }
    };

    const openAssistantForTask = (task: FlowStudioTask) => {
        if (!onOpenScheduleAssistant) return;
        const preds = networkGraph.predsMap.get(task.id) || task.predecessors || [];
        const scheduledPreds = preds.filter(pid => {
            const p = networkGraph.byId.get(pid);
            return p && !p.isDraft;
        });
        // Detect relation from the drawn edge(s)
        let detectedRel: 'FS' | 'SS' = 'FS';
        for (const pid of scheduledPreds) {
            const r = edgeRelations[`${pid}->${task.id}`];
            if (r === 'SS') {
                detectedRel = 'SS';
                break;
            }
        }
        onOpenScheduleAssistant([task.id], {
            predecessorIds: scheduledPreds,
            relation: detectedRel,
        });
    };

    // ═══════════════════════════════════════════════════════════════════════════
    // VIEW 2 ENGINE: FULL-SHUTDOWN TEAM MOBILITY LIFECYCLE & IDLE GAPS
    // ═══════════════════════════════════════════════════════════════════════════
    const teamMobilityRows = useMemo(() => {
        const byTeam = new Map<
            string,
            {
                teamKey: string;
                teamDisplay: string;
                discipline: string;
                manpower: number;
                shifts: (FlowStudioShift & { taskId: number; taskTitle: string; equipment: string; isHighRisk: boolean })[];
            }
        >();

        flowTasks.forEach(task => {
            if (disciplineFilter !== 'ALL' && task.discipline !== disciplineFilter) return;
            task.shifts.forEach(sh => {
                if (!byTeam.has(sh.teamKey)) {
                    byTeam.set(sh.teamKey, {
                        teamKey: sh.teamKey,
                        teamDisplay: sh.teamDisplay,
                        discipline: task.discipline,
                        manpower: sh.manpower,
                        shifts: [],
                    });
                }
                const entry = byTeam.get(sh.teamKey)!;
                if (sh.manpower > entry.manpower) entry.manpower = sh.manpower;
                entry.shifts.push({
                    ...sh,
                    taskId: task.id,
                    taskTitle: task.title,
                    equipment: task.equipment,
                    isHighRisk: task.isHighRisk,
                });
            });
        });

        return Array.from(byTeam.values())
            .map(tm => {
                const sorted = [...tm.shifts].sort((a, b) => a.startMs - b.startMs);
                const firstEntryMs = sorted[0]?.startMs ?? 0;
                const lastExitMs = sorted[sorted.length - 1]?.endMs ?? 0;
                const presenceSpanH = Math.max(1, (lastExitMs - firstEntryMs) / 3_600_000);
                const workedH = sorted.reduce((s, sh) => s + sh.durationH, 0);

                const hasNight = sorted.some(sh => {
                    const h = new Date(sh.startMs).getHours();
                    return h >= 18 || h < 5;
                });
                const hasDay = sorted.some(sh => {
                    const h = new Date(sh.startMs).getHours();
                    return h >= 5 && h < 18;
                });
                const regime: 'DAY' | 'NIGHT' | 'MIXED' =
                    hasNight && !hasDay ? 'NIGHT' : hasDay && !hasNight ? 'DAY' : 'MIXED';

                // Detect true inter-mission idle gaps (creux de mobilité)
                const idleGaps: { startMs: number; endMs: number; hours: number; fromTask: string; toTask: string }[] = [];
                for (let i = 0; i < sorted.length - 1; i++) {
                    const gS = sorted[i].endMs;
                    const gE = sorted[i + 1].startMs;
                    const gH = (gE - gS) / 3_600_000;
                    const diffTask = sorted[i].taskId !== sorted[i + 1].taskId;
                    if ((diffTask && gH >= 4) || gH >= 20) {
                        idleGaps.push({
                            startMs: gS,
                            endMs: gE,
                            hours: gH,
                            fromTask: sorted[i].taskTitle,
                            toTask: sorted[i + 1].taskTitle,
                        });
                    }
                }
                const totalIdleGapH = idleGaps.reduce((s, g) => s + g.hours, 0);
                const uniqueMissions = new Set(sorted.map(s => s.taskId)).size;

                return {
                    ...tm,
                    shifts: sorted,
                    firstEntryMs,
                    lastExitMs,
                    presenceSpanH,
                    workedH,
                    regime,
                    idleGaps,
                    totalIdleGapH,
                    uniqueMissions,
                };
            })
            .filter(tm => {
                if (mobilityShiftFilter === 'DAY') return tm.regime !== 'NIGHT';
                if (mobilityShiftFilter === 'NIGHT') return tm.regime === 'NIGHT';
                return true;
            })
            .sort((a, b) => naturalCompare(a.discipline, b.discipline) || naturalCompare(a.teamDisplay, b.teamDisplay));
    }, [flowTasks, disciplineFilter, mobilityShiftFilter]);

    // ═══════════════════════════════════════════════════════════════════════════
    // VIEW 3 ENGINE: EQUIPMENT FLOW, CO-ACTIVITY DENSITY & DEAD ZONES
    // ═══════════════════════════════════════════════════════════════════════════
    const equipmentLanes = useMemo(() => {
        const byEq = new Map<string, FlowStudioTask[]>();
        flowTasks.forEach(t => {
            if (disciplineFilter !== 'ALL' && t.discipline !== disciplineFilter) return;
            if (!byEq.has(t.equipment)) byEq.set(t.equipment, []);
            byEq.get(t.equipment)!.push(t);
        });

        return Array.from(byEq.entries())
            .map(([equipment, tasks]) => {
                const sorted = [...tasks].sort((a, b) => a.startMs - b.startMs);
                // Pack overlapping tasks on this equipment into sub-tracks
                const subTrackEnds: number[] = [];
                const subTrackByTask = new Map<number, number>();
                sorted.forEach(t => {
                    let tr = -1;
                    for (let i = 0; i < subTrackEnds.length; i++) {
                        if (subTrackEnds[i] <= t.startMs) {
                            tr = i;
                            subTrackEnds[i] = t.endMs;
                            break;
                        }
                    }
                    if (tr === -1) {
                        tr = subTrackEnds.length;
                        subTrackEnds.push(t.endMs);
                    }
                    subTrackByTask.set(t.id, tr);
                });

                const eqShifts = sorted.flatMap(t => t.shifts);
                const peakCoActivityMp = computeSweepPeakFromShifts(eqShifts);
                const totalHH = sorted.reduce((s, t) => s + t.manHours, 0);

                // Find dead zones (intervals >= 4h between first start and last end where 0 task runs on this equipment)
                const mergedBusy: { s: number; e: number }[] = [];
                sorted.forEach(t => {
                    const last = mergedBusy[mergedBusy.length - 1];
                    if (last && t.startMs <= last.e) {
                        last.e = Math.max(last.e, t.endMs);
                    } else {
                        mergedBusy.push({ s: t.startMs, e: t.endMs });
                    }
                });
                const deadZones: { startMs: number; endMs: number; hours: number }[] = [];
                for (let i = 0; i < mergedBusy.length - 1; i++) {
                    const gapH = (mergedBusy[i + 1].s - mergedBusy[i].e) / 3_600_000;
                    if (gapH >= 4) {
                        deadZones.push({
                            startMs: mergedBusy[i].e,
                            endMs: mergedBusy[i + 1].s,
                            hours: gapH,
                        });
                    }
                }

                return {
                    equipment,
                    tasks: sorted,
                    subTrackCount: Math.max(1, subTrackEnds.length),
                    subTrackByTask,
                    peakCoActivityMp,
                    totalHH,
                    deadZones,
                };
            })
            .sort((a, b) => b.totalHH - a.totalHH);
    }, [flowTasks, disciplineFilter]);

    const spanMs = Math.max(3_600_000, horizon.maxMs - horizon.minMs);
    const toPct = (ms: number) => Math.max(0, Math.min(100, ((ms - horizon.minMs) / spanMs) * 100));

    const selectedTaskObj = selectedNodeId !== null ? networkGraph.byId.get(selectedNodeId) || null : null;
    const selectedTeamObj =
        selectedTeamKey !== null ? teamMobilityRows.find(r => r.teamKey === selectedTeamKey) || null : null;

    // Resolve final (x, y) position of every visible card (manual drag overrides auto-organized layout)
    visibleTaskIdsRef.current = networkGraph.visibleTasks.map(t => t.id);
    autoPositionsRef.current = networkGraph.autoPositions;

    const getNodePos = (taskId: number) =>
        manualPositions[taskId] || networkGraph.autoPositions.get(taskId) || { x: BOARD_PAD_X, y: BOARD_HEADER_H + 14 };

    // Smooth Tidy ("Lisser") — respects user's custom positions, gently snaps to crisp 24px grid,
    // aligns nearly-horizontal rows straight, and resolves any collisions without resetting user work!
    const handleSmoothTidy = () => {
        pushUndoSnapshot();
        const ids = networkGraph.visibleTasks.map(t => t.id);
        const snap = (v: number, g = 24) => Math.max(24, Math.round(v / g) * g);
        const raw: Record<number, { x: number; y: number }> = {};
        ids.forEach(id => {
            const p = getNodePos(id);
            raw[id] = { x: snap(p.x, 24), y: snap(p.y, 24) };
        });
        // Gently align cards whose Y values are within 28px of each other onto a shared clean horizontal line
        const sortedByY = [...ids].sort((a, b) => raw[a].y - raw[b].y);
        let rowAnchorY: number | null = null;
        sortedByY.forEach(id => {
            if (rowAnchorY === null || Math.abs(raw[id].y - rowAnchorY) > 28) {
                rowAnchorY = raw[id].y;
            } else {
                raw[id].y = rowAnchorY;
            }
        });
        setManualPositions(resolveCardCollisions(raw, ids));
    };

    // Full Reset — restores ALL edits (positions, colors, pinned arrows, filters, zoom) and is Undoable via Ctrl+Z!
    const handleFullReset = () => {
        pushUndoSnapshot();
        setManualPositions({});
        setCustomDisciplineColors({});
        setCustomCardColors({});
        setPinnedArrowTaskIds([]);
        setArrowScopeMode('chain');
        setForceCriticalRed(false);
        setAutoLayoutMode('waves');
        setDisciplineFilter('ALL');
        setCriticalOnly(false);
        setSelectedNodeId(null);
        setMultiSelectedIds([]);
        setOpenCardColorPickerId(null);
        setZoomFactor(1);
    };

    const getEffectiveCardColor = (task: FlowStudioTask): string => {
        if (customCardColors[task.id]) return customCardColors[task.id];
        const isCrit = (networkGraph.totalFloatH.get(task.id) ?? 999) <= 0.5;
        if (forceCriticalRed && isCrit) return '#ef4444';
        return discColorMap[task.discipline] || '#3b82f6';
    };

    const togglePinArrowsForIds = (ids: number[]) => {
        if (ids.length === 0) return;
        pushUndoSnapshot();
        setPinnedArrowTaskIds(prev => {
            const allPinned = ids.every(id => prev.includes(id));
            if (allPinned) return prev.filter(id => !ids.includes(id));
            const next = new Set(prev);
            ids.forEach(id => next.add(id));
            return Array.from(next);
        });
    };

    const applyColorToCardIds = (ids: number[], color: string | null) => {
        if (ids.length === 0) return;
        pushUndoSnapshot();
        setCustomCardColors(prev => {
            const next = { ...prev };
            ids.forEach(id => {
                if (color === null) delete next[id];
                else next[id] = color;
            });
            return next;
        });
    };

    const updateDisciplineColor = (disc: string, color: string | null) => {
        pushUndoSnapshot();
        setCustomDisciplineColors(prev => {
            const next = { ...prev };
            if (color === null) delete next[disc];
            else next[disc] = color;
            return next;
        });
    };

    // ═══════════════════════════════════════════════════════════════════════════
    // VIEW 3 ENGINE: RESOURCE LEVELING & MANPOWER HISTOGRAM (PRIMAVERA P6 STYLE)
    // ═══════════════════════════════════════════════════════════════════════════
    const levelingScopeTasks = useMemo(
        () => flowTasks.filter(t => disciplineFilter === 'ALL' || t.discipline === disciplineFilter),
        [flowTasks, disciplineFilter]
    );

    const rawPeakBefore = useMemo(() => {
        const allSh = levelingScopeTasks.flatMap(t => t.shifts);
        return computeSweepPeakFromShifts(allSh);
    }, [levelingScopeTasks]);

    const effectiveCeiling = useMemo(
        () => Math.max(4, Math.min(Math.max(rawPeakBefore, 200), manpowerCeiling || 60)),
        [manpowerCeiling, rawPeakBefore]
    );

    useEffect(() => {
        if (isOpen && rawPeakBefore > 0) {
            setManpowerCeiling(Math.max(12, Math.round((rawPeakBefore * 0.7) / 2) * 2));
            setLeveledOffsetsMs({});
            setSelectedHistDayIdx(null);
        }
    }, [isOpen, rawPeakBefore]);

    const levelingAnalytics = useMemo(() => {
        const days = horizon.days.map(day => {
            const beforeShifts: { startMs: number; endMs: number; manpower: number }[] = [];
            const afterShifts: { startMs: number; endMs: number; manpower: number; discipline: string; taskId: number }[] = [];
            const activeTasksOnDay: { task: FlowStudioTask; startMs: number; endMs: number; shiftedH: number; floatH: number }[] = [];

            levelingScopeTasks.forEach(t => {
                const delta = leveledOffsetsMs[t.id] || 0;
                t.shifts.forEach(sh => {
                    beforeShifts.push({ startMs: sh.startMs, endMs: sh.endMs, manpower: sh.manpower });
                    afterShifts.push({
                        startMs: sh.startMs + delta,
                        endMs: sh.endMs + delta,
                        manpower: sh.manpower,
                        discipline: t.discipline,
                        taskId: t.id,
                    });
                });
                const sA = t.startMs + delta;
                const eA = t.endMs + delta;
                if (sA < day.endMs && eA > day.startMs) {
                    activeTasksOnDay.push({
                        task: t,
                        startMs: sA,
                        endMs: eA,
                        shiftedH: Math.round(delta / 3_600_000),
                        floatH: networkGraph.totalFloatH.get(t.id) ?? 0,
                    });
                }
            });

            const beforePeak = computeSweepPeakFromShifts(beforeShifts, day.startMs, day.endMs);
            const afterPeak = computeSweepPeakFromShifts(afterShifts, day.startMs, day.endMs);

            const discPeaks = disciplines.map(d => {
                const dShifts = afterShifts.filter(s => s.discipline === d);
                return {
                    discipline: d,
                    color: discColorMap[d] || '#3b82f6',
                    peak: computeSweepPeakFromShifts(dShifts, day.startMs, day.endMs),
                };
            });

            return {
                ...day,
                beforePeak,
                afterPeak,
                byDiscipline: discPeaks,
                activeTasksOnDay: activeTasksOnDay.sort((a, b) => b.task.manpower - a.task.manpower),
            };
        });

        const peakBefore = days.length > 0 ? Math.max(...days.map(d => d.beforePeak)) : 0;
        const peakAfter = days.length > 0 ? Math.max(...days.map(d => d.afterPeak)) : 0;
        const overloadedBefore = days.filter(d => d.beforePeak > effectiveCeiling).length;
        const overloadedAfter = days.filter(d => d.afterPeak > effectiveCeiling).length;

        const shiftedSummary = levelingScopeTasks
            .filter(t => (leveledOffsetsMs[t.id] || 0) !== 0)
            .map(t => {
                const delta = leveledOffsetsMs[t.id] || 0;
                return {
                    taskId: t.id,
                    title: t.title,
                    discipline: t.discipline,
                    oldWindow: `${fmtDT(t.startMs)} → ${fmtDT(t.endMs)}`,
                    newWindow: `${fmtDT(t.startMs + delta)} → ${fmtDT(t.endMs + delta)}`,
                    shiftHours: Math.round(delta / 3_600_000),
                };
            });

        return { days, peakBefore, peakAfter, overloadedBefore, overloadedAfter, shiftedSummary };
    }, [horizon.days, levelingScopeTasks, leveledOffsetsMs, disciplines, discColorMap, effectiveCeiling, networkGraph.totalFloatH]);

    if (!isOpen) return null;

    // Zero-Overrun Resource Leveling Optimizer: uses ONLY Total Float (never delays shutdown end!)
    const runZeroOverrunLeveling = () => {
        if (levelingScopeTasks.length === 0 || horizon.days.length === 0) return;
        const offsets: Record<number, number> = {};
        const byId = new Map(levelingScopeTasks.map(t => [t.id, t]));

        // Candidates: non-critical tasks with >= 12h float, sorted by manpower DESC then float DESC
        const candidates = levelingScopeTasks
            .filter(t => (networkGraph.totalFloatH.get(t.id) ?? 0) >= 12)
            .sort(
                (a, b) =>
                    b.manpower - a.manpower ||
                    (networkGraph.totalFloatH.get(b.id) ?? 0) - (networkGraph.totalFloatH.get(a.id) ?? 0)
            );

        const evaluatePlan = (testOffsets: Record<number, number>) => {
            let maxPeak = 0;
            let overloadExcess = 0;
            const allSh = levelingScopeTasks.flatMap(t => {
                const d = testOffsets[t.id] || 0;
                return t.shifts.map(sh => ({ startMs: sh.startMs + d, endMs: sh.endMs + d, manpower: sh.manpower }));
            });
            for (const day of horizon.days) {
                const p = computeSweepPeakFromShifts(allSh, day.startMs, day.endMs);
                if (p > maxPeak) maxPeak = p;
                if (p > effectiveCeiling) overloadExcess += (p - effectiveCeiling) * (p - effectiveCeiling);
            }
            return { maxPeak, overloadExcess };
        };

        for (const task of candidates) {
            // Respect predecessors and successors (never exceed earliest successor start or projectMaxEnd)
            let maxEndAllowed = networkGraph.projectMaxEnd;
            const succs = networkGraph.succsMap.get(task.id) || [];
            succs.forEach(sid => {
                const st = byId.get(sid);
                if (st) {
                    const sStart = st.startMs + (offsets[sid] || 0);
                    if (sStart < maxEndAllowed) maxEndAllowed = sStart;
                }
            });
            const maxShiftMs = Math.max(0, maxEndAllowed - task.endMs);
            if (maxShiftMs < 12 * 3_600_000) continue;

            const stepMs = 12 * 3_600_000;
            const maxSteps = Math.min(20, Math.floor(maxShiftMs / stepMs));
            let bestDelta = 0;
            let bestScore = evaluatePlan(offsets);

            for (let k = 1; k <= maxSteps; k++) {
                const trialDelta = k * stepMs;
                const trialOffsets = { ...offsets, [task.id]: trialDelta };
                const score = evaluatePlan(trialOffsets);
                if (
                    score.overloadExcess < bestScore.overloadExcess ||
                    (score.overloadExcess === bestScore.overloadExcess && score.maxPeak < bestScore.maxPeak)
                ) {
                    bestScore = score;
                    bestDelta = trialDelta;
                }
            }
            if (bestDelta > 0) {
                offsets[task.id] = bestDelta;
            }
        }

        setLeveledOffsetsMs(offsets);
        const movedCount = Object.keys(offsets).length;
        if (movedCount === 0) {
            showBuilderToast('ℹ️ Aucun gain supplémentaire possible dans les marges actuelles.', 'info');
        } else {
            showBuilderToast(
                `⚡ Lissage simulé : ${movedCount} tâche(s) optimisée(s) sans retarder la fin d'arrêt !`,
                'success'
            );
        }
    };

    const unstageTaskToBacklog = (taskId: number) => {
        setStagedTaskIds(prev => prev.filter(id => id !== taskId));
        setManualPositions(prev => {
            if (!prev[taskId]) return prev;
            const next = { ...prev };
            delete next[taskId];
            return next;
        });
        if (selectedNodeId === taskId) setSelectedNodeId(null);
        setMultiSelectedIds(prev => prev.filter(id => id !== taskId));
        showBuilderToast('⬅️ Tâche renvoyée dans la liste d’attente.', 'info');
    };

    const clearAllDraftsToBacklog = () => {
        if (stagedTaskIds.length === 0) return;
        const draftSet = new Set(stagedTaskIds);
        setStagedTaskIds([]);
        setManualPositions(prev => {
            const next = { ...prev };
            draftSet.forEach(id => delete next[id]);
            return next;
        });
        if (selectedNodeId !== null && draftSet.has(selectedNodeId)) setSelectedNodeId(null);
        showBuilderToast('🧹 Tous les brouillons ont été renvoyés dans la liste d’attente.', 'info');
    };

    // Native Vector PDF (A3/A2/A1/A0) & HD Canvas PNG Export across ALL 3 Studio Views!
    const handleRunStudioExport = (format: StudioExportFormat) => {
        setIsExportMenuOpen(false);
        setIsExportingPng(true);
        try {
            if (activeMode === 'network') {
                const scheduledVisible = networkGraph.visibleTasks.filter(t => !t.isDraft);
                if (scheduledVisible.length === 0) {
                    showBuilderToast('Aucune tâche ordonnancée à exporter.', 'warn');
                    return;
                }
                const visSet = new Set(scheduledVisible.map(t => t.id));
                const nodes = scheduledVisible.map(t => {
                    const pos = getNodePos(t.id);
                    const floatH = networkGraph.totalFloatH.get(t.id) ?? 0;
                    return {
                        id: t.id,
                        title: t.title,
                        discipline: t.discipline,
                        equipment: t.equipment,
                        startMs: t.startMs,
                        endMs: t.endMs,
                        durationH: t.durationH,
                        manpower: t.manpower,
                        floatH,
                        isCritical: floatH <= 0.5,
                        color: getEffectiveCardColor(t),
                        x: pos.x,
                        y: pos.y,
                    };
                });
                const edges: {
                    predId: number;
                    succId: number;
                    relation: 'FS' | 'SS' | 'FF';
                    color: string;
                    isCritical: boolean;
                }[] = [];
                scheduledVisible.forEach(succ => {
                    const succCrit = (networkGraph.totalFloatH.get(succ.id) ?? 999) <= 0.5;
                    (networkGraph.predsMap.get(succ.id) || []).forEach(pid => {
                        if (!visSet.has(pid)) return;
                        const predTask = networkGraph.byId.get(pid);
                        if (!predTask) return;
                        const predCrit = (networkGraph.totalFloatH.get(pid) ?? 999) <= 0.5;
                        const isCritEdge = predCrit && succCrit;
                        const rel = edgeRelations[`${pid}->${succ.id}`] || 'FS';
                        const color = forceCriticalRed && isCritEdge ? '#ef4444' : getEffectiveCardColor(predTask);
                        edges.push({ predId: pid, succId: succ.id, relation: rel, color, isCritical: isCritEdge });
                    });
                });
                const winLabel =
                    horizon.days.length > 0
                        ? `${horizon.days[0].label} → ${horizon.days[horizon.days.length - 1].label}`
                        : undefined;
                exportFlowNetworkStudio({
                    nodes,
                    edges,
                    format,
                    theme: exportTheme,
                    shutdownWindowLabel: winLabel,
                    cardOptions: exportCardOptions,
                });
                showBuilderToast(
                    `✅ Carte Métro exportée (${format === 'png' ? 'PNG HD' : `PDF ${format}`} · ${exportTheme === 'dark' ? 'Sombre' : 'Clair'}).`,
                    'success'
                );
            } else if (activeMode === 'mobility') {
                if (teamMobilityRows.length === 0) {
                    showBuilderToast('Aucune équipe à exporter.', 'warn');
                    return;
                }
                exportTeamMobilityStudio({
                    rows: teamMobilityRows.map(r => ({
                        teamDisplay: r.teamDisplay,
                        discipline: r.discipline,
                        color: discColorMap[r.discipline] || '#3b82f6',
                        manpower: r.manpower,
                        activeHours: r.workedH,
                        shifts: r.shifts.map(sh => ({
                            taskTitle: sh.taskTitle,
                            startMs: sh.startMs,
                            endMs: sh.endMs,
                            durationH: sh.durationH,
                            manpower: sh.manpower,
                        })),
                    })),
                    days: horizon.days,
                    minMs: horizon.minMs,
                    maxMs: horizon.maxMs,
                    format,
                    theme: exportTheme,
                });
                showBuilderToast(
                    `✅ Gantt Mobilité exporté (${format === 'png' ? 'PNG HD' : `PDF ${format}`}).`,
                    'success'
                );
            } else {
                if (levelingAnalytics.days.length === 0) {
                    showBuilderToast('Aucune donnée de charge à exporter.', 'warn');
                    return;
                }
                exportResourceLevelingStudio({
                    days: levelingAnalytics.days.map(d => ({
                        label: d.label,
                        beforePeak: d.beforePeak,
                        afterPeak: d.afterPeak,
                        byDiscipline: d.byDiscipline,
                    })),
                    ceiling: effectiveCeiling,
                    peakBefore: levelingAnalytics.peakBefore,
                    peakAfter: levelingAnalytics.peakAfter,
                    overloadedBefore: levelingAnalytics.overloadedBefore,
                    overloadedAfter: levelingAnalytics.overloadedAfter,
                    shiftedTasks: levelingAnalytics.shiftedSummary,
                    format,
                    theme: exportTheme,
                });
                showBuilderToast(
                    `✅ Histogramme & Lissage exporté (${format === 'png' ? 'PNG HD' : `PDF ${format}`}).`,
                    'success'
                );
            }
        } catch (err) {
            console.error('Studio export failed:', err);
            showBuilderToast('❌ Erreur lors de la génération de l’export.', 'error');
        } finally {
            setIsExportingPng(false);
        }
    };

    const handleExportBoardPng = () => handleRunStudioExport('png');

    // Fit all cards cleanly inside the visible viewport with 1 click!
    const handleFitToScreen = () => {
        const vp = boardViewportRef.current;
        if (!vp || networkGraph.visibleTasks.length === 0) return;
        let maxX = 400;
        let maxY = 300;
        networkGraph.visibleTasks.forEach(t => {
            const p = getNodePos(t.id);
            if (p.x + CARD_W + 40 > maxX) maxX = p.x + CARD_W + 40;
            if (p.y + CARD_H + 40 > maxY) maxY = p.y + CARD_H + 40;
        });
        const fitX = (vp.clientWidth - 24) / maxX;
        const fitY = (vp.clientHeight - 24) / maxY;
        const clamped = Math.max(0.35, Math.min(1.4, Math.min(fitX, fitY)));
        setZoomFactor(parseFloat(clamped.toFixed(2)));
        vp.scrollTo({ left: 0, top: 0, behavior: 'smooth' });
    };

    const adjustZoom = (delta: number) => {
        setZoomFactor(prev => parseFloat(Math.max(0.35, Math.min(1.8, prev + delta)).toFixed(2)));
    };

    let boardWidthPx = 1280;
    let boardHeightPx = 680;
    networkGraph.visibleTasks.forEach(t => {
        const p = getNodePos(t.id);
        if (p.x + CARD_W + 140 > boardWidthPx) boardWidthPx = p.x + CARD_W + 140;
        if (p.y + CARD_H + 140 > boardHeightPx) boardHeightPx = p.y + CARD_H + 140;
    });

    const hasAnyEdits =
        Object.keys(manualPositions).length > 0 ||
        Object.keys(customDisciplineColors).length > 0 ||
        Object.keys(customCardColors).length > 0 ||
        pinnedArrowTaskIds.length > 0 ||
        forceCriticalRed ||
        autoLayoutMode !== 'waves' ||
        disciplineFilter !== 'ALL' ||
        criticalOnly;

    // Compute pinned arrow reachability (supports both 'direct' 1-hop and 'chain' full upstream/downstream)
    const pinnedEdgeLookup = new Set<string>();
    if (pinnedArrowTaskIds.length > 0) {
        pinnedArrowTaskIds.forEach(rootId => {
            if (!networkGraph.byId.has(rootId)) return;
            if (arrowScopeMode === 'direct') {
                (networkGraph.predsMap.get(rootId) || []).forEach(p => pinnedEdgeLookup.add(`${p}->${rootId}`));
                (networkGraph.succsMap.get(rootId) || []).forEach(s => pinnedEdgeLookup.add(`${rootId}->${s}`));
            } else {
                const upSeen = new Set<number>([rootId]);
                const qUp = [rootId];
                while (qUp.length > 0) {
                    const cur = qUp.shift()!;
                    (networkGraph.predsMap.get(cur) || []).forEach(p => {
                        pinnedEdgeLookup.add(`${p}->${cur}`);
                        if (!upSeen.has(p)) {
                            upSeen.add(p);
                            qUp.push(p);
                        }
                    });
                }
                const downSeen = new Set<number>([rootId]);
                const qDown = [rootId];
                while (qDown.length > 0) {
                    const cur = qDown.shift()!;
                    (networkGraph.succsMap.get(cur) || []).forEach(s => {
                        pinnedEdgeLookup.add(`${cur}->${s}`);
                        if (!downSeen.has(s)) {
                            downSeen.add(s);
                            qDown.push(s);
                        }
                    });
                }
            }
        });
    }

    const activeArrowColorSet = new Set<string>(['#ef4444', '#64748b', '#38bdf8', '#10b981']);
    networkGraph.visibleTasks.forEach(t => activeArrowColorSet.add(getEffectiveCardColor(t)));
    const activeArrowColors = Array.from(activeArrowColorSet);
    const autoLayoutLabels: Record<FlowAutoLayoutMode, string> = {
        waves: '🌊 Flux & Étapes',
        chrono: '⏱️ Chronologie',
        discipline: '🎨 Par Discipline',
        equipment: '🏭 Par Équipement',
        workload: '👥 Par Charge',
    };

    const showFullChrome = !(isPresentationMode && activeMode === 'network');

    return (
        <div
            className="fixed inset-0 z-[120] w-screen h-screen bg-[#030611] text-slate-100 flex flex-col overflow-hidden"
            role="dialog"
            aria-modal="true"
            onClick={e => e.stopPropagation()}
        >
            {/* ── TOP STUDIO COMMAND HEADER (HIDDEN IN ZEN PRESENTATION MODE) ── */}
            {showFullChrome && (
            <header className="px-6 py-3.5 bg-[#070e20] border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-4 flex-shrink-0">
                <div className="flex items-center gap-3.5">
                    <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-cyan-500 via-blue-500 to-indigo-600 flex items-center justify-center shadow-lg shadow-cyan-500/25 text-lg">
                        🌊
                    </div>
                    <div>
                        <p className="text-[10px] font-black uppercase tracking-[0.22em] text-cyan-400">
                            Visualisation Avancée de l&apos;Arrêt
                        </p>
                        <h2 className="text-base sm:text-lg font-black text-white">
                            Studio Flux Logique, Chemin Critique &amp; Mobilité des Équipes
                        </h2>
                    </div>
                </div>

                {/* 3 Master Visual Mode Switchers */}
                <div className="flex flex-wrap items-center bg-[#040814] p-1 rounded-2xl border border-white/10 gap-1">
                    {[
                        {
                            id: 'network' as const,
                            label: '🚇 Carte Métro du Flux & Chemin Critique',
                            badge: `${networkGraph.criticalCount} crit.`,
                        },
                        {
                            id: 'mobility' as const,
                            label: '👥 Gantt Mobilité des Équipes',
                            badge: `${teamMobilityRows.length} éq.`,
                        },
                        {
                            id: 'equipment' as const,
                            label: '📊 Lissage & Histogramme de Charge',
                            badge: `Pic ${levelingAnalytics.peakAfter}p`,
                        },
                    ].map(tab => (
                        <button
                            key={tab.id}
                            type="button"
                            onClick={() => setActiveMode(tab.id)}
                            className={`px-3.5 py-2 rounded-xl text-xs font-black transition-all flex items-center gap-2 ${
                                activeMode === tab.id
                                    ? 'bg-gradient-to-r from-cyan-500 to-emerald-500 text-slate-950 shadow-lg'
                                    : 'text-slate-300 hover:text-white hover:bg-white/5'
                            }`}
                        >
                            <span>{tab.label}</span>
                            <span
                                className={`text-[10px] font-mono px-1.5 py-0.5 rounded-md ${
                                    activeMode === tab.id ? 'bg-black/20 text-slate-950' : 'bg-white/10 text-slate-300'
                                }`}
                            >
                                {tab.badge}
                            </span>
                        </button>
                    ))}
                </div>

                <div className="flex items-center gap-2.5">
                    {canBuild && activeMode === 'network' && (
                        <div className="flex items-center bg-[#040814] p-1 rounded-xl border border-white/15 gap-1">
                            <button
                                type="button"
                                onClick={() => {
                                    setIsBuildMode(false);
                                    setSelectedEdge(null);
                                    setConnectingWire(null);
                                }}
                                className={`px-3 py-1.5 rounded-lg text-[11px] font-black transition-all ${
                                    !isBuildMode
                                        ? 'bg-slate-200 text-slate-950 shadow'
                                        : 'text-slate-400 hover:text-white'
                                }`}
                                title="Mode présentation sécurisé (aucune modification accidentelle)"
                            >
                                👁️ Lecture
                            </button>
                            <button
                                type="button"
                                onClick={() => setIsBuildMode(true)}
                                className={`px-3 py-1.5 rounded-lg text-[11px] font-black transition-all flex items-center gap-1.5 ${
                                    isBuildMode
                                        ? 'bg-gradient-to-r from-emerald-500 to-cyan-500 text-slate-950 shadow-lg shadow-emerald-500/25'
                                        : 'text-emerald-300 hover:bg-emerald-500/10'
                                }`}
                                title="Mode Ordonnancement Visuel : glisser-déposer, relier et planifier en direct"
                            >
                                <span>⚡ Construire</span>
                                {backlogTasks.length > 0 && (
                                    <span
                                        className={`px-1.5 py-0.5 rounded-md text-[9px] font-mono ${
                                            isBuildMode ? 'bg-black/20 text-slate-950' : 'bg-emerald-500/20 text-emerald-200'
                                        }`}
                                    >
                                        {backlogTasks.length}
                                    </span>
                                )}
                            </button>
                        </div>
                    )}
                    <button
                        type="button"
                        onClick={onClose}
                        className="px-4 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/15 text-xs font-black text-white transition-all"
                    >
                        ✕ Fermer Studio
                    </button>
                </div>
            </header>
            )}

            {/* ── SUB-TOOLBAR: FILTERS, ZOOM & LEGEND (HIDDEN IN ZEN MODE) ───── */}
            {showFullChrome && (
            <div className="px-6 py-2.5 bg-[#050a17] border-b border-white/[0.07] flex flex-wrap items-center justify-between gap-3 flex-shrink-0">
                <div className="flex flex-wrap items-center gap-2">
                    {/* Discipline Filter */}
                    <button
                        type="button"
                        onClick={() => setDisciplineFilter('ALL')}
                        className={`px-3 py-1 rounded-xl text-[11px] font-black border transition-all ${
                            disciplineFilter === 'ALL'
                                ? 'bg-white text-slate-950 border-white'
                                : 'bg-white/5 text-slate-300 border-white/10 hover:text-white'
                        }`}
                    >
                        Toutes disciplines ({flowTasks.length})
                    </button>
                    {disciplines.map(d => (
                        <button
                            key={d}
                            type="button"
                            onClick={() => setDisciplineFilter(d)}
                            className={`px-3 py-1 rounded-xl text-[11px] font-black border transition-all flex items-center gap-1.5 ${
                                disciplineFilter === d
                                    ? 'bg-white/15 text-white border-white/40'
                                    : 'bg-white/[0.03] text-slate-400 border-white/10 hover:text-white'
                            }`}
                        >
                            <span className="w-2 h-2 rounded-full" style={{ backgroundColor: discColorMap[d] }} />
                            <span>{d}</span>
                        </button>
                    ))}

                    {activeMode === 'network' && (
                        <button
                            type="button"
                            onClick={() => setCriticalOnly(!criticalOnly)}
                            className={`ml-2 px-3 py-1 rounded-xl text-[11px] font-black border transition-all ${
                                criticalOnly
                                    ? 'bg-red-500 text-white border-red-400 shadow-lg shadow-red-500/25'
                                    : 'bg-red-500/10 text-red-300 border-red-500/30 hover:bg-red-500/20'
                            }`}
                        >
                            🔴 Chemin Critique seul ({networkGraph.criticalCount})
                        </button>
                    )}

                    {activeMode === 'mobility' && (
                        <div className="ml-2 flex items-center bg-black/40 p-0.5 rounded-xl border border-white/10">
                            {[
                                { id: 'ALL' as const, label: 'Tous postes' },
                                { id: 'DAY' as const, label: '☀️ Jour' },
                                { id: 'NIGHT' as const, label: '🌙 Nuit' },
                            ].map(f => (
                                <button
                                    key={f.id}
                                    type="button"
                                    onClick={() => setMobilityShiftFilter(f.id)}
                                    className={`px-2.5 py-1 rounded-lg text-[11px] font-black ${
                                        mobilityShiftFilter === f.id
                                            ? 'bg-cyan-500 text-slate-950'
                                            : 'text-slate-400 hover:text-white'
                                    }`}
                                >
                                    {f.label}
                                </button>
                            ))}
                        </div>
                    )}
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                    {activeMode === 'network' && (
                        <>
                            {/* ✨ AUTO-ORGANIZE DROPDOWN */}
                            <div className="relative">
                                <button
                                    type="button"
                                    onClick={() => setIsAutoOrgMenuOpen(v => !v)}
                                    className="px-3.5 py-1.5 rounded-xl bg-gradient-to-r from-emerald-500 to-cyan-500 hover:from-emerald-400 hover:to-cyan-400 text-slate-950 text-[11px] font-black flex items-center gap-1.5 shadow-md shadow-emerald-500/20"
                                >
                                    <span>✨ Auto-Organiser :</span>
                                    <span>{autoLayoutLabels[autoLayoutMode]}</span>
                                    <span>▾</span>
                                </button>
                                {isAutoOrgMenuOpen && (
                                    <div className="absolute right-0 mt-1.5 w-60 rounded-2xl bg-[#0b1327] border border-white/15 shadow-2xl p-1.5 z-50 space-y-1">
                                        {(
                                            [
                                                { id: 'waves' as const, title: '🌊 Par Flux & Étapes (Recommandé)', desc: 'Étapes 1 → N, Chemin Critique en haut' },
                                                { id: 'chrono' as const, title: '⏱️ Par Date de Début', desc: 'Regroupé par jour de lancement' },
                                                { id: 'discipline' as const, title: '🎨 Par Discipline', desc: 'Couloirs séparés par corps de métier' },
                                                { id: 'equipment' as const, title: '🏭 Par Équipement', desc: 'Regroupé par machine / zone' },
                                                { id: 'workload' as const, title: '👥 Par Charge / Effectif', desc: 'Plus grosses tâches en haut' },
                                            ]
                                        ).map(opt => (
                                            <button
                                                key={opt.id}
                                                type="button"
                                                onClick={() => applyAutoOrganize(opt.id)}
                                                className={`w-full text-left px-3 py-2 rounded-xl transition-all ${
                                                    autoLayoutMode === opt.id
                                                        ? 'bg-emerald-500/20 border border-emerald-500/40 text-white'
                                                        : 'hover:bg-white/[0.06] text-slate-200 border border-transparent'
                                                }`}
                                            >
                                                <p className="text-xs font-black">{opt.title}</p>
                                                <p className="text-[10px] text-slate-400">{opt.desc}</p>
                                            </button>
                                        ))}
                                    </div>
                                )}
                            </div>

                            {/* ↩ UNDO / ↪ REDO */}
                            <div className="flex items-center bg-black/40 p-0.5 rounded-xl border border-white/10 gap-0.5">
                                <button
                                    type="button"
                                    onClick={handleUndo}
                                    disabled={undoStack.length === 0}
                                    className="px-2 py-1 rounded-lg text-[11px] font-black text-slate-200 hover:bg-white/10 disabled:opacity-30 disabled:cursor-not-allowed transition-all"
                                    title={`Annuler (Ctrl+Z) — ${undoStack.length} action(s)`}
                                >
                                    ↩
                                </button>
                                <button
                                    type="button"
                                    onClick={handleRedo}
                                    disabled={redoStack.length === 0}
                                    className="px-2 py-1 rounded-lg text-[11px] font-black text-slate-200 hover:bg-white/10 disabled:opacity-30 disabled:cursor-not-allowed transition-all"
                                    title={`Rétablir (Ctrl+Y) — ${redoStack.length} action(s)`}
                                >
                                    ↪
                                </button>
                            </div>

                            {/* 🎨 DISCIPLINE COLORS POPOVER */}
                            <div className="relative">
                                <button
                                    type="button"
                                    onClick={() => setIsColorPaletteMenuOpen(v => !v)}
                                    className={`px-2.5 py-1.5 rounded-xl border text-[11px] font-black transition-all flex items-center gap-1.5 ${
                                        isColorPaletteMenuOpen
                                            ? 'bg-fuchsia-500/25 border-fuchsia-400 text-white'
                                            : 'bg-white/[0.05] hover:bg-white/[0.12] border-white/15 text-slate-200'
                                    }`}
                                    title="Personnaliser les couleurs par discipline (cartes & flèches)"
                                >
                                    <span>🎨 Couleurs</span>
                                </button>
                                {isColorPaletteMenuOpen && (
                                    <div className="absolute right-0 mt-1.5 w-72 rounded-2xl bg-[#0b1327] border border-white/15 shadow-2xl p-3 z-50 space-y-2.5">
                                        <div className="flex items-center justify-between border-b border-white/10 pb-2">
                                            <span className="text-[11px] font-black text-white">Couleurs par Discipline</span>
                                            <button
                                                type="button"
                                                onClick={() => setIsColorPaletteMenuOpen(false)}
                                                className="text-xs text-slate-400 hover:text-white"
                                            >
                                                ✕
                                            </button>
                                        </div>
                                        <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                                            {disciplines.map(d => (
                                                <div key={`clr-${d}`} className="flex items-center justify-between gap-2">
                                                    <div className="flex items-center gap-2 min-w-0">
                                                        <span
                                                            className="w-3 h-3 rounded-full shrink-0"
                                                            style={{ backgroundColor: discColorMap[d] }}
                                                        />
                                                        <span className="text-xs font-bold text-slate-200 truncate">{d}</span>
                                                    </div>
                                                    <div className="flex items-center gap-1.5 shrink-0">
                                                        <input
                                                            type="color"
                                                            value={discColorMap[d]}
                                                            onChange={e => updateDisciplineColor(d, e.target.value)}
                                                            className="w-6 h-6 rounded cursor-pointer bg-transparent border-0 p-0"
                                                            title={`Changer la couleur de ${d}`}
                                                        />
                                                        {customDisciplineColors[d] && (
                                                            <button
                                                                type="button"
                                                                onClick={() => updateDisciplineColor(d, null)}
                                                                className="text-[10px] px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/20 text-slate-300"
                                                                title="Couleur par défaut"
                                                            >
                                                                ↺
                                                            </button>
                                                        )}
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                        <div className="pt-2 border-t border-white/10 flex items-center justify-between gap-2">
                                            <span className="text-[10px] font-bold text-slate-300">Forcer rouge sur Chemin Critique</span>
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    pushUndoSnapshot();
                                                    setForceCriticalRed(v => !v);
                                                }}
                                                className={`px-2 py-0.5 rounded-lg text-[10px] font-black transition-all ${
                                                    forceCriticalRed
                                                        ? 'bg-red-500 text-white'
                                                        : 'bg-white/10 text-slate-400 hover:text-white'
                                                }`}
                                            >
                                                {forceCriticalRed ? 'ON' : 'OFF'}
                                            </button>
                                        </div>
                                    </div>
                                )}
                            </div>

                            {/* 🪄 SMOOTH TIDY (RESPECTS USER'S CUSTOM WORK!) */}
                            <button
                                type="button"
                                onClick={handleSmoothTidy}
                                className="px-2.5 py-1.5 rounded-xl bg-indigo-500/20 hover:bg-indigo-500/35 border border-indigo-400/40 text-indigo-200 hover:text-white text-[11px] font-black transition-all"
                                title="Aligne doucement vos cartes et supprime les chevauchements SANS détruire votre disposition manuelle"
                            >
                                🪄 Lisser
                            </button>

                            {/* ↺ FULL RESET (ALL EDITS — UNDOABLE WITH CTRL+Z!) */}
                            <button
                                type="button"
                                onClick={handleFullReset}
                                disabled={!hasAnyEdits}
                                className="px-2.5 py-1.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 text-amber-300 disabled:opacity-35 disabled:cursor-not-allowed text-[11px] font-black transition-all"
                                title="Tout réinitialiser (positions, couleurs, flèches épinglées, filtres). Annulable avec Ctrl+Z."
                            >
                                ↺ Reset
                            </button>

                            {/* 🔗 SMART ARROW VISIBILITY TOGGLE */}
                            <div className="flex items-center bg-black/40 p-0.5 rounded-xl border border-white/10">
                                {[
                                    { id: 'focus' as const, label: '🎯 Claires' },
                                    { id: 'all' as const, label: '🔗 Toutes' },
                                    { id: 'none' as const, label: '🚫 Sans' },
                                ].map(a => (
                                    <button
                                        key={a.id}
                                        type="button"
                                        onClick={() => setArrowMode(a.id)}
                                        className={`px-2 py-1 rounded-lg text-[10px] font-black transition-all ${
                                            arrowMode === a.id
                                                ? 'bg-indigo-500 text-white'
                                                : 'text-slate-400 hover:text-white'
                                        }`}
                                    >
                                        {a.label}
                                    </button>
                                ))}
                            </div>

                            {/* SMOOTH CONTINUOUS ZOOM + FIT TO SCREEN */}
                            <div className="flex items-center bg-black/40 p-0.5 rounded-xl border border-white/10 gap-0.5">
                                <button
                                    type="button"
                                    onClick={() => adjustZoom(-0.1)}
                                    className="w-6 h-6 rounded-lg text-xs font-black text-slate-300 hover:text-white hover:bg-white/10"
                                    title="Dézoomer (-10%)"
                                >
                                    −
                                </button>
                                <span className="px-1.5 text-[10px] font-mono font-black text-cyan-300 min-w-[38px] text-center">
                                    {Math.round(zoomFactor * 100)}%
                                </span>
                                <button
                                    type="button"
                                    onClick={() => adjustZoom(0.1)}
                                    className="w-6 h-6 rounded-lg text-xs font-black text-slate-300 hover:text-white hover:bg-white/10"
                                    title="Zoomer (+10%)"
                                >
                                    +
                                </button>
                                <button
                                    type="button"
                                    onClick={handleFitToScreen}
                                    className="px-2 py-1 rounded-lg text-[10px] font-black text-slate-200 hover:text-white bg-white/[0.06] hover:bg-cyan-500/25 ml-0.5"
                                    title="Ajuster le zoom pour voir toutes les cartes d'un seul coup"
                                >
                                    ⊡ Cadrer
                                </button>
                            </div>

                            {/* ⛶ PURE ZEN FULLSCREEN PRESENTATION MODE */}
                            <button
                                type="button"
                                onClick={() => setIsPresentationMode(true)}
                                className="px-3 py-1.5 rounded-xl bg-white/[0.07] hover:bg-cyan-500/25 border border-white/15 hover:border-cyan-400/50 text-white text-[11px] font-black transition-all"
                                title="Masquer tout sauf l'espace des cartes (Mode Présentation Plein Écran)"
                            >
                                ⛶ Plein Écran
                            </button>
                        </>
                    )}

                    {/* 📥 UNIFIED VECTOR EXPORT MENU (AVAILABLE ON ALL 3 STUDIO TABS: PNG HD + PDF A3 / A2 / A1 / A0!) */}
                    <div className="relative">
                        <button
                            type="button"
                            onClick={() => setIsExportMenuOpen(v => !v)}
                            disabled={isExportingPng}
                            className="px-3 py-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/30 border border-emerald-400/40 text-emerald-200 hover:text-white text-[11px] font-black transition-all flex items-center gap-1.5 disabled:opacity-50"
                            title="Exporter cette vue en PNG HD ou PDF Vectoriel (A3, A2, A1, A0)"
                        >
                            <span>{isExportingPng ? '⏳ Export...' : '📥 Exporter'}</span>
                            <span className="text-[9px]">▾</span>
                        </button>
                        {isExportMenuOpen && (
                            <div
                                onMouseDown={e => e.stopPropagation()}
                                className="absolute right-0 mt-1.5 w-64 rounded-2xl bg-[#091228] border border-white/15 shadow-2xl p-2.5 z-50 space-y-2.5"
                            >
                                <div>
                                    <p className="text-[9px] font-black uppercase tracking-wider text-slate-400 mb-1.5 px-1">
                                        Thème d&apos;export
                                    </p>
                                    <div className="grid grid-cols-2 gap-1 bg-black/40 p-1 rounded-xl border border-white/10">
                                        <button
                                            type="button"
                                            onClick={() => setExportTheme('dark')}
                                            className={`py-1.5 rounded-lg text-[10px] font-black transition-all ${
                                                exportTheme === 'dark'
                                                    ? 'bg-cyan-500 text-slate-950'
                                                    : 'text-slate-300 hover:text-white'
                                            }`}
                                        >
                                            🌙 Sombre
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setExportTheme('light')}
                                            className={`py-1.5 rounded-lg text-[10px] font-black transition-all ${
                                                exportTheme === 'light'
                                                    ? 'bg-white text-slate-950'
                                                    : 'text-slate-300 hover:text-white'
                                            }`}
                                        >
                                            ☀️ Clair (Print)
                                        </button>
                                    </div>
                                </div>

                                <div className="space-y-1">
                                    <p className="text-[9px] font-black uppercase tracking-wider text-slate-400 px-1">
                                        Image Haute Définition
                                    </p>
                                    <button
                                        type="button"
                                        onClick={() => handleRunStudioExport('png')}
                                        className="w-full text-left px-3 py-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/30 border border-emerald-500/30 text-xs font-black text-emerald-200 flex items-center justify-between"
                                    >
                                        <span>📸 Image PNG HD</span>
                                        <span className="text-[9px] font-mono text-emerald-300/80">Sans troncature</span>
                                    </button>
                                </div>

                                <div className="space-y-1">
                                    <p className="text-[9px] font-black uppercase tracking-wider text-slate-400 px-1">
                                        PDF Vectoriel (Traceur / Impression)
                                    </p>
                                    <div className="grid grid-cols-2 gap-1.5">
                                        {(['A3', 'A2', 'A1', 'A0'] as const).map(fmt => (
                                            <button
                                                key={fmt}
                                                type="button"
                                                onClick={() => handleRunStudioExport(fmt)}
                                                className="px-2.5 py-2 rounded-xl bg-white/[0.06] hover:bg-cyan-500/25 border border-white/10 hover:border-cyan-400/50 text-xs font-black text-white flex items-center justify-between transition-all"
                                            >
                                                <span>📄 PDF {fmt}</span>
                                                <span className="text-[9px] text-slate-400 font-mono">
                                                    {fmt === 'A3' ? '42×30' : fmt === 'A2' ? '59×42' : fmt === 'A1' ? '84×59' : '119×84'}
                                                </span>
                                            </button>
                                        ))}
                                    </div>
                                </div>

                                {activeMode === 'network' && (
                                    <div className="space-y-1.5 pt-1 border-t border-white/10">
                                        <p className="text-[9px] font-black uppercase tracking-wider text-slate-400 px-1">
                                            Contenu des cartes
                                        </p>
                                        <div className="grid grid-cols-2 gap-1">
                                            {(
                                                [
                                                    { key: 'showFloat' as const, label: 'Marge Totale' },
                                                    { key: 'showDiscipline' as const, label: 'Discipline' },
                                                    { key: 'showTiming' as const, label: 'Horaires' },
                                                    { key: 'showDuration' as const, label: 'Durée' },
                                                ]
                                            ).map(opt => (
                                                <label
                                                    key={opt.key}
                                                    className="flex items-center gap-1.5 px-2 py-1 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] cursor-pointer text-[10px] font-bold text-slate-200 select-none"
                                                >
                                                    <input
                                                        type="checkbox"
                                                        checked={exportCardOptions[opt.key]}
                                                        onChange={e =>
                                                            setExportCardOptions(prev => ({
                                                                ...prev,
                                                                [opt.key]: e.target.checked,
                                                            }))
                                                        }
                                                        className="accent-emerald-500 rounded"
                                                    />
                                                    <span>{opt.label}</span>
                                                </label>
                                            ))}
                                        </div>
                                    </div>
                                )}

                                <p className="text-[9px] text-slate-500 px-1 leading-snug">
                                    Titres complets multi-lignes · Sans équipes sur les cartes.
                                </p>
                            </div>
                        )}
                    </div>
                </div>
            </div>
            )}

            {/* ── MAIN VISUAL WORKSPACE (100% FULL REMAINING HEIGHT) ────────── */}
            <div className={`flex-1 min-h-0 flex flex-col overflow-hidden relative ${showFullChrome ? 'p-4 sm:p-5' : 'p-0'}`}>
                {boardFlowTasks.length === 0 && !(canBuild && isBuildMode && activeMode === 'network') ? (
                    <div className="h-full flex flex-col items-center justify-center text-center p-10">
                        <p className="text-3xl mb-3">📭</p>
                        <h3 className="text-lg font-black text-white">Aucune tâche ordonnancée à visualiser</h3>
                        <p className="text-xs text-slate-400 mt-1">
                            Ordonnancez vos premières tâches pour activer la Carte Métro du Flux, le Chemin Critique et le Gantt de Mobilité des Équipes.
                        </p>
                        {canBuild && (
                            <button
                                type="button"
                                onClick={() => {
                                    setActiveMode('network');
                                    setIsBuildMode(true);
                                }}
                                className="mt-4 px-5 py-2.5 rounded-xl bg-gradient-to-r from-emerald-500 to-cyan-500 text-slate-950 text-xs font-black shadow-lg"
                            >
                                ⚡ Ouvrir l&apos;Atelier d&apos;Ordonnancement Visuel ({backlogTasks.length} tâches en attente)
                            </button>
                        )}
                    </div>
                ) : activeMode === 'network' ? (
                    /* ═══════════════════════════════════════════════════════════
                       MODE 1: MIRO-STYLE DOT-GRID ANTI-COLLISION WHITEBOARD & VISUAL BUILDER
                       ═══════════════════════════════════════════════════════════ */
                    <div className="flex-1 min-h-0 flex flex-col gap-2 relative">
                        {showFullChrome && (
                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400 flex-shrink-0">
                                {isBuildMode ? (
                                    <div className="flex flex-wrap items-center gap-2">
                                        <button
                                            type="button"
                                            onClick={() => setIsBacklogOpen(v => !v)}
                                            className={`px-2.5 py-1 rounded-lg border text-[11px] font-black transition-all ${
                                                isBacklogOpen
                                                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                                                    : 'bg-white/5 border-white/15 text-slate-300 hover:text-white'
                                            }`}
                                        >
                                            {isBacklogOpen ? '◀ Masquer Backlog' : `▶ Backlog (${backlogTasks.length})`}
                                        </button>
                                        <span>
                                            ⚡ <strong className="text-emerald-300">Glissez une tâche</strong> sur le plateau •{' '}
                                            <strong className="text-cyan-300">Tirez un fil</strong> uniquement{' '}
                                            <span className="text-blue-300 font-bold">● Fin (F)</span> →{' '}
                                            <span className="text-emerald-300 font-bold">● Début (D)</span> pour ouvrir l&apos;Assistant (le lien est créé une fois l&apos;ordonnancement appliqué).
                                        </span>
                                    </div>
                                ) : (
                                    <span>
                                        💡 <strong className="text-white">Cliquez une carte</strong> pour épingler ses flèches ou changer sa couleur •{' '}
                                        <strong className="text-cyan-300">Ctrl + Clic</strong> sélection multiple •{' '}
                                        <strong className="text-emerald-300">Shift + Glisser</strong> chaîne aval •{' '}
                                        <strong className="text-indigo-300">Ctrl + Z / Y</strong> annuler/rétablir.
                                    </span>
                                )}
                                <div className="flex items-center gap-2">
                                    {pinnedArrowTaskIds.length > 0 && (
                                        <button
                                            type="button"
                                            onClick={() => {
                                                pushUndoSnapshot();
                                                setPinnedArrowTaskIds([]);
                                            }}
                                            className="px-2.5 py-1 rounded-lg bg-indigo-500/20 border border-indigo-400/40 text-indigo-200 text-[11px] font-black"
                                        >
                                            📌 {pinnedArrowTaskIds.length} flèche(s) épinglée(s) ✕
                                        </button>
                                    )}
                                    {multiSelectedIds.length > 1 && (
                                        <span className="px-2.5 py-1 rounded-lg bg-cyan-500/20 border border-cyan-400/40 text-cyan-200 text-[11px] font-black">
                                            🔲 {multiSelectedIds.length} cartes sélectionnées
                                        </span>
                                    )}
                                    {selectedNodeId !== null && (
                                        <button
                                            type="button"
                                            onClick={() => {
                                                setSelectedNodeId(null);
                                                setMultiSelectedIds([]);
                                                setOpenCardColorPickerId(null);
                                            }}
                                            className="px-3 py-1 rounded-lg bg-cyan-500/15 border border-cyan-500/35 text-cyan-300 text-xs font-black"
                                        >
                                            ↺ Désélectionner
                                        </button>
                                    )}
                                </div>
                            </div>
                        )}

                        {/* Floating Zen Mini-Dock when in Pure Fullscreen Mode */}
                        {!showFullChrome && (
                            <div className="absolute top-3 right-4 z-50 flex items-center gap-1.5 px-2.5 py-1.5 rounded-2xl bg-[#070e20]/90 backdrop-blur-xl border border-white/15 shadow-2xl">
                                <button
                                    type="button"
                                    onClick={handleUndo}
                                    disabled={undoStack.length === 0}
                                    className="w-7 h-7 rounded-lg text-xs font-black text-slate-200 hover:bg-white/10 disabled:opacity-30"
                                    title="Annuler (Ctrl+Z)"
                                >
                                    ↩
                                </button>
                                <button
                                    type="button"
                                    onClick={handleRedo}
                                    disabled={redoStack.length === 0}
                                    className="w-7 h-7 rounded-lg text-xs font-black text-slate-200 hover:bg-white/10 disabled:opacity-30"
                                    title="Rétablir (Ctrl+Y)"
                                >
                                    ↪
                                </button>
                                <span className="w-px h-4 bg-white/15 mx-0.5" />
                                <button
                                    type="button"
                                    onClick={() => adjustZoom(-0.1)}
                                    className="w-7 h-7 rounded-lg text-sm font-black text-slate-200 hover:bg-white/10"
                                >
                                    −
                                </button>
                                <span className="text-[11px] font-mono font-black text-cyan-300 min-w-[40px] text-center">
                                    {Math.round(zoomFactor * 100)}%
                                </span>
                                <button
                                    type="button"
                                    onClick={() => adjustZoom(0.1)}
                                    className="w-7 h-7 rounded-lg text-sm font-black text-slate-200 hover:bg-white/10"
                                >
                                    +
                                </button>
                                <button
                                    type="button"
                                    onClick={handleFitToScreen}
                                    className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-cyan-500/25 text-[11px] font-black text-white"
                                >
                                    ⊡ Cadrer
                                </button>
                                <button
                                    type="button"
                                    onClick={handleSmoothTidy}
                                    className="px-2.5 py-1 rounded-lg bg-indigo-500/25 hover:bg-indigo-500/40 text-[11px] font-black text-indigo-200"
                                >
                                    🪄 Lisser
                                </button>
                                <button
                                    type="button"
                                    onClick={handleFullReset}
                                    disabled={!hasAnyEdits}
                                    className="px-2 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/35 text-[11px] font-black text-amber-200 disabled:opacity-30"
                                    title="Tout réinitialiser"
                                >
                                    ↺
                                </button>
                                <button
                                    type="button"
                                    onClick={handleExportBoardPng}
                                    disabled={isExportingPng}
                                    className="px-2 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/35 text-[11px] font-black text-emerald-200"
                                    title="Exporter en image HD (PNG)"
                                >
                                    📸
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setIsPresentationMode(false)}
                                    className="px-3 py-1 rounded-lg bg-red-500/20 hover:bg-red-500/35 border border-red-400/40 text-[11px] font-black text-red-200 ml-1"
                                    title="Quitter le mode Plein Écran (Échap)"
                                >
                                    ✕ Quitter Plein Écran
                                </button>
                            </div>
                        )}

                        <div className="flex-1 min-h-0 flex gap-3 overflow-hidden relative">
                            {/* ── LEFT COLLAPSIBLE BACKLOG DOCK (MODE CONSTRUIRE) ── */}
                            {isBuildMode && showFullChrome && isBacklogOpen && (
                                <aside className="w-[300px] xl:w-[330px] shrink-0 rounded-3xl bg-[#070d1d] border border-white/[0.09] flex flex-col overflow-hidden shadow-2xl">
                                    <div className="px-3.5 py-3 bg-[#0a1226] border-b border-white/[0.07] space-y-2">
                                        <div className="flex items-center justify-between gap-2">
                                            <div>
                                                <p className="text-[9px] font-black uppercase tracking-[0.2em] text-emerald-400">
                                                    Atelier Visuel
                                                </p>
                                                <h3 className="text-xs font-black text-white">
                                                    Tâches en Attente ({filteredBacklogTasks.length}/{backlogTasks.length})
                                                </h3>
                                            </div>
                                            {stagedTaskIds.length > 0 && (
                                                <div className="flex items-center gap-1.5">
                                                    <span className="px-2 py-0.5 rounded-lg bg-amber-500/15 border border-amber-500/35 text-amber-300 text-[10px] font-black">
                                                        {stagedTaskIds.length} brouillon{stagedTaskIds.length > 1 ? 's' : ''}
                                                    </span>
                                                    <button
                                                        type="button"
                                                        onClick={clearAllDraftsToBacklog}
                                                        className="px-2 py-0.5 rounded-lg bg-white/[0.06] hover:bg-amber-500/25 border border-white/10 text-[10px] font-black text-slate-300 hover:text-amber-200 transition-all"
                                                        title="Renvoyer tous les brouillons dans la liste d'attente"
                                                    >
                                                        🧹 Vider
                                                    </button>
                                                </div>
                                            )}
                                        </div>

                                        <input
                                            type="text"
                                            value={backlogSearch}
                                            onChange={e => setBacklogSearch(e.target.value)}
                                            placeholder="🔍 Rechercher tâche, OT, équipement..."
                                            className="w-full px-3 py-1.5 rounded-xl bg-[#040814] border border-white/10 text-[11px] text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500/50"
                                        />

                                        <div className="grid grid-cols-2 gap-1.5">
                                            <select
                                                value={backlogDiscFilter}
                                                onChange={e => setBacklogDiscFilter(e.target.value)}
                                                className="px-2 py-1 rounded-lg bg-[#040814] border border-white/10 text-[10px] font-bold text-slate-200 focus:outline-none"
                                            >
                                                <option value="ALL">Toutes disciplines</option>
                                                {backlogDisciplines.map(d => (
                                                    <option key={d} value={d}>
                                                        {d}
                                                    </option>
                                                ))}
                                            </select>
                                            <select
                                                value={backlogEquipFilter}
                                                onChange={e => setBacklogEquipFilter(e.target.value)}
                                                className="px-2 py-1 rounded-lg bg-[#040814] border border-white/10 text-[10px] font-bold text-slate-200 focus:outline-none"
                                            >
                                                <option value="ALL">Tous équipements</option>
                                                {backlogEquipments.map(eq => (
                                                    <option key={eq} value={eq}>
                                                        {eq}
                                                    </option>
                                                ))}
                                            </select>
                                        </div>
                                        {backlogFamilies.length > 0 && (
                                            <select
                                                value={backlogFamilyFilter}
                                                onChange={e => setBacklogFamilyFilter(e.target.value)}
                                                className="w-full px-2 py-1 rounded-lg bg-[#040814] border border-white/10 text-[10px] font-bold text-slate-200 focus:outline-none"
                                            >
                                                <option value="ALL">Toutes familles</option>
                                                {backlogFamilies.map(f => (
                                                    <option key={f} value={f}>
                                                        {f}
                                                    </option>
                                                ))}
                                            </select>
                                        )}
                                    </div>

                                    <div className="flex-1 overflow-y-auto custom-scrollbar p-2.5 space-y-2">
                                        {filteredBacklogTasks.length === 0 ? (
                                            <div className="h-full flex flex-col items-center justify-center text-center px-4 py-10">
                                                <p className="text-2xl mb-2">{backlogTasks.length === 0 ? '🎉' : '🔍'}</p>
                                                <p className="text-xs font-black text-white">
                                                    {backlogTasks.length === 0
                                                        ? 'Toutes les tâches sont sur le plateau !'
                                                        : 'Aucun résultat pour ces filtres'}
                                                </p>
                                                <p className="text-[10px] text-slate-400 mt-1">
                                                    {backlogTasks.length === 0
                                                        ? 'Reliez les cartes et cliquez ⚡ Planifier.'
                                                        : 'Ajustez votre recherche ou vos filtres.'}
                                                </p>
                                            </div>
                                        ) : (
                                            filteredBacklogTasks.map(bt => {
                                                const disc = bt.DISCIPLINE || 'Autre';
                                                const dColor = discColorMap[disc] || '#3b82f6';
                                                return (
                                                    <div
                                                        key={bt.id}
                                                        draggable
                                                        onDragStart={e => {
                                                            e.dataTransfer.setData('text/plannex-task-id', String(bt.id));
                                                            e.dataTransfer.effectAllowed = 'copyMove';
                                                        }}
                                                        className="group rounded-2xl bg-[#0b1326] hover:bg-[#101c36] border border-white/[0.08] hover:border-emerald-500/40 p-2.5 cursor-grab active:cursor-grabbing transition-all"
                                                        style={{ borderLeftWidth: '4px', borderLeftColor: dColor }}
                                                    >
                                                        <div className="flex items-start justify-between gap-2">
                                                            <p className="text-[11px] font-black text-white leading-snug line-clamp-2">
                                                                {bt['GLOBAL TASKS'] || `Tâche #${bt.id}`}
                                                            </p>
                                                            <span className="text-[9px] font-mono text-slate-400 shrink-0">
                                                                #{bt.id}
                                                            </span>
                                                        </div>
                                                        <div className="mt-1.5 flex items-center justify-between gap-1 text-[10px] text-slate-400">
                                                            <span className="truncate max-w-[140px]">
                                                                {disc} · {(bt['Nom Equipement'] || '—').trim()}
                                                            </span>
                                                            <span className="font-mono font-black text-slate-200 shrink-0">
                                                                {bt.EFFECTIF || 1}p · {Number(bt.DUREE || 0).toFixed(0)}h
                                                            </span>
                                                        </div>
                                                        <div className="mt-2 flex items-center gap-1.5">
                                                            <button
                                                                type="button"
                                                                onClick={() => stageTaskOnCanvas(bt.id)}
                                                                className="flex-1 py-1 px-2 rounded-lg bg-white/[0.07] hover:bg-cyan-500/25 border border-white/10 hover:border-cyan-400/40 text-[10px] font-black text-cyan-200 transition-all"
                                                                title="Déposer cette tâche sur le plateau pour la relier"
                                                            >
                                                                + Déposer
                                                            </button>
                                                            <button
                                                                type="button"
                                                                onClick={() => {
                                                                    if (onOpenScheduleAssistant) {
                                                                        onOpenScheduleAssistant([bt.id]);
                                                                    }
                                                                }}
                                                                className="py-1 px-2.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/30 border border-emerald-500/35 text-[10px] font-black text-emerald-300 transition-all"
                                                                title="Ouvrir directement l'Assistant d'Ordonnancement"
                                                            >
                                                                ⚡ Planifier
                                                            </button>
                                                        </div>
                                                    </div>
                                                );
                                            })
                                        )}
                                    </div>
                                </aside>
                            )}

                            <div
                                ref={boardViewportRef}
                                onDragOver={e => {
                                    if (!isBuildMode) return;
                                    e.preventDefault();
                                    e.dataTransfer.dropEffect = 'copy';
                                }}
                                onDrop={e => {
                                    if (!isBuildMode) return;
                                    e.preventDefault();
                                    const rawId = e.dataTransfer.getData('text/plannex-task-id');
                                    const tid = Number(rawId);
                                    if (!rawId || isNaN(tid)) return;
                                    const vp = boardViewportRef.current;
                                    if (!vp) {
                                        stageTaskOnCanvas(tid);
                                        return;
                                    }
                                    const rect = vp.getBoundingClientRect();
                                    const dropX = (e.clientX - rect.left + vp.scrollLeft) / zoomFactor - CARD_W / 2;
                                    const dropY = (e.clientY - rect.top + vp.scrollTop) / zoomFactor - CARD_H / 2;
                                    stageTaskOnCanvas(tid, { x: dropX, y: dropY });
                                }}
                                onScroll={e => {
                                    const el = e.currentTarget;
                                    setViewportScroll({
                                        left: el.scrollLeft,
                                        top: el.scrollTop,
                                        width: el.clientWidth,
                                        height: el.clientHeight,
                                    });
                                }}
                                onWheel={e => {
                                    if (e.ctrlKey || e.metaKey) {
                                        e.preventDefault();
                                        adjustZoom(e.deltaY < 0 ? 0.08 : -0.08);
                                    }
                                }}
                                onMouseDown={e => {
                                    if (e.button !== 0) return;
                                    if ((e.target as HTMLElement).closest('[data-flow-card="true"]')) return;
                                    if ((e.target as HTMLElement).closest('[data-flow-toolbar="true"]')) return;
                                    if ((e.target as HTMLElement).closest('[data-flow-port="true"]')) return;
                                    if ((e.target as HTMLElement).closest('[data-flow-edge="true"]')) return;
                                    setSelectedEdge(null);
                                    setPendingDeleteTaskId(null);
                                    if (!boardViewportRef.current) return;
                                    panRef.current = {
                                        startX: e.clientX,
                                        startY: e.clientY,
                                        scrollLeft: boardViewportRef.current.scrollLeft,
                                        scrollTop: boardViewportRef.current.scrollTop,
                                        moved: false,
                                    };
                                    setIsPanning(true);
                                }}
                                style={{
                                    backgroundImage: 'radial-gradient(rgba(148,163,184,0.16) 1px, transparent 1px)',
                                    backgroundSize: `${Math.round(24 * zoomFactor)}px ${Math.round(24 * zoomFactor)}px`,
                                }}
                                className={`flex-1 min-h-0 bg-[#050a16] overflow-auto custom-scrollbar shadow-2xl relative ${
                                    showFullChrome ? 'rounded-3xl border border-white/[0.08]' : ''
                                } ${connectingWire ? 'cursor-crosshair' : isPanning ? 'cursor-grabbing' : 'cursor-grab'}`}
                            >
                            <div
                                className="relative select-none origin-top-left"
                                style={{
                                    width: `${Math.round(boardWidthPx * zoomFactor)}px`,
                                    height: `${Math.round(boardHeightPx * zoomFactor)}px`,
                                }}
                            >
                                <div
                                    ref={boardCanvasInnerRef}
                                    className="relative origin-top-left"
                                    style={{
                                        width: `${boardWidthPx}px`,
                                        height: `${boardHeightPx}px`,
                                        transform: `scale(${zoomFactor})`,
                                    }}
                                >
                                    {/* Horizontal Swimlane Bands ONLY when user explicitly chose Discipline or Equipment grouping (no fixed ÉTAPE boxes!) */}
                                    {networkGraph.horizontalBands.map((band, bi) => (
                                        <div
                                            key={`band-${bi}`}
                                            style={{ top: `${band.y}px`, height: `${band.h}px`, left: '12px', right: '12px' }}
                                            className="absolute rounded-2xl bg-white/[0.018] border border-white/[0.06] pointer-events-none"
                                        >
                                            <div className="px-4 py-2 flex items-center gap-2 border-b border-white/[0.06]">
                                                <span
                                                    className="w-2.5 h-2.5 rounded-full"
                                                    style={{ backgroundColor: band.color }}
                                                />
                                                <span className="text-xs font-black uppercase tracking-wider text-white">
                                                    {band.title}
                                                </span>
                                                <span className="text-[10px] font-mono text-slate-400">
                                                    ({band.count} tâche{band.count > 1 ? 's' : ''})
                                                </span>
                                            </div>
                                        </div>
                                    ))}

                                    {/* CLEAN ORTHOGONAL METRO RAIL SVG CONNECTORS (COLORED BY SOURCE CARD + CLICKABLE IN BUILD MODE!) */}
                                    {arrowMode !== 'none' && (
                                        <svg
                                            width={boardWidthPx}
                                            height={boardHeightPx}
                                            className="absolute inset-0 pointer-events-none z-10"
                                        >
                                            <defs>
                                                {activeArrowColors.map(clr => {
                                                    const cid = clr.replace('#', '');
                                                    return (
                                                        <marker
                                                            key={`mk-${cid}`}
                                                            id={`arrow-c-${cid}`}
                                                            markerWidth="8"
                                                            markerHeight="8"
                                                            refX="7"
                                                            refY="4"
                                                            orient="auto"
                                                        >
                                                            <polygon points="0 0.5, 8 4, 0 7.5" fill={clr} />
                                                        </marker>
                                                    );
                                                })}
                                            </defs>

                                            {networkGraph.visibleTasks.flatMap(succ => {
                                                const succPos = getNodePos(succ.id);
                                                const succIsCrit = !succ.isDraft && (networkGraph.totalFloatH.get(succ.id) ?? 999) <= 0.5;

                                                return (networkGraph.predsMap.get(succ.id) || []).map(pid => {
                                                    const predTask = networkGraph.byId.get(pid);
                                                    if (!predTask || !networkGraph.visibleTasks.some(vt => vt.id === pid)) return null;
                                                    const predPos = getNodePos(pid);
                                                    const edgeKey = `${pid}->${succ.id}`;
                                                    const rel: 'FS' | 'SS' | 'FF' = edgeRelations[edgeKey] || 'FS';

                                                    const x1 = rel === 'SS' ? predPos.x : predPos.x + CARD_W;
                                                    const y1 = predPos.y + CARD_H / 2;
                                                    const x2 = rel === 'FF' ? succPos.x + CARD_W : succPos.x;
                                                    const y2 = succPos.y + CARD_H / 2;

                                                    const predIsCrit = !predTask.isDraft && (networkGraph.totalFloatH.get(pid) ?? 999) <= 0.5;
                                                    const isCritEdge = predIsCrit && succIsCrit;
                                                    const isDraftEdge = Boolean(predTask.isDraft || succ.isDraft);
                                                    const isPinnedEdge = pinnedEdgeLookup.has(edgeKey);
                                                    const isSelectedEdge =
                                                        selectedEdge?.predId === pid && selectedEdge?.succId === succ.id;

                                                    const fId = networkGraph.focusId;
                                                    const isDirectIncoming = fId !== null && succ.id === fId;
                                                    const isDirectOutgoing = fId !== null && pid === fId;
                                                    const isFocusedEdge =
                                                        fId !== null &&
                                                        (arrowScopeMode === 'direct'
                                                            ? isDirectIncoming || isDirectOutgoing
                                                            : isDirectIncoming ||
                                                              isDirectOutgoing ||
                                                              (networkGraph.upstreamSet.has(pid) &&
                                                                  networkGraph.upstreamSet.has(succ.id)) ||
                                                              (networkGraph.downstreamSet.has(pid) &&
                                                                  networkGraph.downstreamSet.has(succ.id)));

                                                    if (
                                                        arrowMode === 'focus' &&
                                                        !isCritEdge &&
                                                        !isFocusedEdge &&
                                                        !isPinnedEdge &&
                                                        !isDraftEdge &&
                                                        !isSelectedEdge
                                                    ) {
                                                        return null;
                                                    }

                                                    const baseColor = isSelectedEdge
                                                        ? '#38bdf8'
                                                        : forceCriticalRed && isCritEdge
                                                          ? '#ef4444'
                                                          : getEffectiveCardColor(predTask);
                                                    const markerId = `url(#arrow-c-${baseColor.replace('#', '')})`;

                                                    let strokeWidth = 2.0;
                                                    let opacity = 0.65;

                                                    if (isSelectedEdge) {
                                                        strokeWidth = 3.5;
                                                        opacity = 1;
                                                    } else if (isFocusedEdge || isPinnedEdge || isDraftEdge) {
                                                        strokeWidth = 2.8;
                                                        opacity = 0.96;
                                                    } else if (isCritEdge) {
                                                        strokeWidth = 2.8;
                                                        opacity = fId !== null ? 0.3 : 0.92;
                                                    } else if (arrowMode === 'all') {
                                                        strokeWidth = 1.8;
                                                        opacity = fId !== null ? 0.2 : 0.65;
                                                    }

                                                    const dPath = buildOrthogonalRail(x1, y1, x2, y2);
                                                    const midX = (x1 + x2) / 2;
                                                    const midY = (y1 + y2) / 2;

                                                    return (
                                                        <g key={`rail-${pid}-${succ.id}`}>
                                                            <path
                                                                d={dPath}
                                                                fill="none"
                                                                stroke={baseColor}
                                                                strokeWidth={strokeWidth}
                                                                strokeOpacity={opacity}
                                                                strokeDasharray={isDraftEdge ? '6 4' : undefined}
                                                                markerEnd={markerId}
                                                            />
                                                            {rel !== 'FS' && (
                                                                <g transform={`translate(${midX}, ${midY})`}>
                                                                    <rect
                                                                        x={-14}
                                                                        y={-9}
                                                                        width={28}
                                                                        height={18}
                                                                        rx={5}
                                                                        fill="#070e20"
                                                                        stroke={baseColor}
                                                                        strokeWidth={1.2}
                                                                    />
                                                                    <text
                                                                        x={0}
                                                                        y={4}
                                                                        textAnchor="middle"
                                                                        fill="#ffffff"
                                                                        fontSize={9}
                                                                        fontWeight={900}
                                                                    >
                                                                        {rel}
                                                                    </text>
                                                                </g>
                                                            )}
                                                            {isBuildMode && (
                                                                <path
                                                                    data-flow-edge="true"
                                                                    d={dPath}
                                                                    fill="none"
                                                                    stroke="transparent"
                                                                    strokeWidth={14}
                                                                    style={{ pointerEvents: 'stroke', cursor: 'pointer' }}
                                                                    onClick={e => {
                                                                        e.stopPropagation();
                                                                        setSelectedEdge({ predId: pid, succId: succ.id, midX, midY });
                                                                    }}
                                                                />
                                                            )}
                                                        </g>
                                                    );
                                                });
                                            })}

                                            {/* LIVE ANIMATED WIRE WHILE CONNECTING TWO PORTS */}
                                            {connectingWire && (() => {
                                                const srcPos = getNodePos(connectingWire.fromId);
                                                const sx = connectingWire.fromPort === 'start' ? srcPos.x : srcPos.x + CARD_W;
                                                const sy = srcPos.y + CARD_H / 2;
                                                return (
                                                    <path
                                                        d={buildOrthogonalRail(sx, sy, connectingWire.mouseX, connectingWire.mouseY)}
                                                        fill="none"
                                                        stroke="#10b981"
                                                        strokeWidth={3}
                                                        strokeDasharray="6 4"
                                                    />
                                                );
                                            })()}
                                        </svg>
                                    )}

                                    {/* FLOATING EDGE INSPECTOR POPOVER (EDIT FS/SS/FF OR CUT LINK) */}
                                    {isBuildMode && selectedEdge && (
                                        <div
                                            data-flow-edge="true"
                                            onMouseDown={e => e.stopPropagation()}
                                            onClick={e => e.stopPropagation()}
                                            style={{
                                                left: `${Math.max(12, selectedEdge.midX - 115)}px`,
                                                top: `${Math.max(12, selectedEdge.midY - 46)}px`,
                                            }}
                                            className="absolute z-50 px-2.5 py-2 rounded-2xl bg-[#070f23]/95 backdrop-blur-xl border border-cyan-400/50 shadow-[0_14px_40px_rgba(0,0,0,0.9)] flex items-center gap-1.5 whitespace-nowrap"
                                        >
                                            <span className="px-2 py-1 rounded-lg bg-cyan-500/20 text-cyan-200 border border-cyan-500/35 text-[10px] font-black">
                                                F → D (FS)
                                            </span>
                                            <span className="w-px h-4 bg-white/15" />
                                            <button
                                                type="button"
                                                onClick={() => removeEdgeLink(selectedEdge.predId, selectedEdge.succId)}
                                                className="px-2 py-1 rounded-lg bg-red-500/20 hover:bg-red-500/35 border border-red-500/40 text-[10px] font-black text-red-200"
                                                title="Supprimer cette dépendance"
                                            >
                                                ✂️ Couper
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => setSelectedEdge(null)}
                                                className="px-1.5 py-1 rounded-lg text-[10px] text-slate-400 hover:text-white"
                                            >
                                                ✕
                                            </button>
                                        </div>
                                    )}

                                    {/* UNIFORM READABLE DRAGGABLE TASK CARDS (COLOR MATCHED TO LINE + FLOATING MIRO TOOLBAR!) */}
                                    {networkGraph.visibleTasks.map(task => {
                                        const pos = getNodePos(task.id);
                                        const floatH = networkGraph.totalFloatH.get(task.id) ?? 0;
                                        const isCrit = !task.isDraft && floatH <= 0.5;
                                        const conflictTip = !task.isDraft ? teamConflictMap.get(task.id) : undefined;
                                        const lagAlert = !task.isDraft ? lagAlertMap.get(task.id) : undefined;
                                        const cardColor = getEffectiveCardColor(task);
                                        const isSelected = selectedNodeId === task.id;
                                        const isMultiSelected = multiSelectedIds.includes(task.id);
                                        const isPinned = pinnedArrowTaskIds.includes(task.id);
                                        const isFocused = networkGraph.focusId === task.id;
                                        const isUpstream = networkGraph.upstreamSet.has(task.id);
                                        const isDownstream = networkGraph.downstreamSet.has(task.id);
                                        const isDirectNeighbor =
                                            networkGraph.focusId !== null &&
                                            ((networkGraph.predsMap.get(networkGraph.focusId) || []).includes(task.id) ||
                                                (networkGraph.succsMap.get(networkGraph.focusId) || []).includes(task.id));
                                        const isRelatedToFocus =
                                            arrowScopeMode === 'direct'
                                                ? isFocused || isDirectNeighbor
                                                : isFocused || isUpstream || isDownstream;
                                        const isDimmed =
                                            networkGraph.focusId !== null &&
                                            !isRelatedToFocus &&
                                            !isPinned &&
                                            !isMultiSelected;
                                        const isDragging = draggingTaskId === task.id;

                                        // Target IDs for floating toolbar actions (either multi-selected group or this card)
                                        const toolbarTargetIds =
                                            multiSelectedIds.length > 1 && isMultiSelected ? multiSelectedIds : [task.id];

                                        return (
                                            <React.Fragment key={task.id}>
                                                {/* FLOATING MIRO-STYLE MINI-TOOLBAR ABOVE SELECTED CARD */}
                                                {isSelected && !isDragging && (
                                                    <div
                                                        data-flow-toolbar="true"
                                                        onMouseDown={e => e.stopPropagation()}
                                                        onClick={e => e.stopPropagation()}
                                                        style={{
                                                            left: `${pos.x}px`,
                                                            top: `${Math.max(4, pos.y - 46)}px`,
                                                        }}
                                                        className="absolute z-50 flex items-center gap-1 px-2 py-1 rounded-xl bg-[#070f23]/95 backdrop-blur-xl border border-white/20 shadow-[0_12px_35px_rgba(0,0,0,0.85)] whitespace-nowrap"
                                                    >
                                                        {isBuildMode && onOpenScheduleAssistant && (
                                                            <button
                                                                type="button"
                                                                onClick={() => openAssistantForTask(task)}
                                                                className="px-2.5 py-1 rounded-lg bg-gradient-to-r from-emerald-500 to-cyan-500 hover:from-emerald-400 hover:to-cyan-400 text-slate-950 text-[10px] font-black shadow transition-all"
                                                                title="Ouvrir l'Assistant d'Ordonnancement avec les prédécesseurs et le mode d'enchaînement déjà détectés"
                                                            >
                                                                {task.isDraft ? '⚡ Planifier' : lagAlert ? '↻ Recaler' : '⚡ Re-planifier'}
                                                            </button>
                                                        )}
                                                        {isBuildMode && onOpenEditTask && (
                                                            <button
                                                                type="button"
                                                                onClick={() => onOpenEditTask(task.id)}
                                                                className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-[10px] font-black text-slate-100"
                                                                title="Modifier les détails de cette tâche"
                                                            >
                                                                ✏️ Éditer
                                                            </button>
                                                        )}
                                                        {isBuildMode && task.isDraft && (
                                                            <button
                                                                type="button"
                                                                onClick={() => unstageTaskToBacklog(task.id)}
                                                                className="px-2 py-1 rounded-lg bg-slate-700/80 hover:bg-slate-600 border border-white/15 text-[10px] font-black text-slate-100"
                                                                title="Retirer cette carte du plateau et la renvoyer dans la liste d'attente à gauche"
                                                            >
                                                                ⬅️ Backlog
                                                            </button>
                                                        )}
                                                        {isBuildMode && !task.isDraft && onUnscheduleTask && (
                                                            <button
                                                                type="button"
                                                                onClick={() => {
                                                                    onUnscheduleTask(task.id);
                                                                    setStagedTaskIds(prev => (prev.includes(task.id) ? prev : [...prev, task.id]));
                                                                    showBuilderToast('⛓️ Tâche déplanifiée (conservée en brouillon sur le plateau).', 'info');
                                                                }}
                                                                className="px-2 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/30 border border-amber-500/35 text-[10px] font-black text-amber-200"
                                                                title="Retirer les dates et repasser en brouillon"
                                                            >
                                                                ⛓️
                                                            </button>
                                                        )}
                                                        {isBuildMode && onDeleteTask && (
                                                            pendingDeleteTaskId === task.id ? (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => {
                                                                        onDeleteTask(task.id);
                                                                        setPendingDeleteTaskId(null);
                                                                        setSelectedNodeId(null);
                                                                        showBuilderToast('🗑️ Tâche supprimée du projet.', 'warn');
                                                                    }}
                                                                    className="px-2 py-1 rounded-lg bg-red-600 hover:bg-red-500 text-[10px] font-black text-white"
                                                                    title="Cliquer pour confirmer la suppression définitive"
                                                                >
                                                                    Confirmer 🗑️
                                                                </button>
                                                            ) : (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => setPendingDeleteTaskId(task.id)}
                                                                    className="px-2 py-1 rounded-lg bg-red-500/15 hover:bg-red-500/30 border border-red-500/35 text-[10px] font-black text-red-200"
                                                                    title="Supprimer cette tâche du projet"
                                                                >
                                                                    🗑️
                                                                </button>
                                                            )
                                                        )}
                                                        {isBuildMode && <span className="w-px h-4 bg-white/15 mx-0.5" />}
                                                        <button
                                                            type="button"
                                                            onClick={() => togglePinArrowsForIds(toolbarTargetIds)}
                                                            className={`px-2 py-1 rounded-lg text-[10px] font-black transition-all flex items-center gap-1 ${
                                                                isPinned
                                                                    ? 'bg-cyan-500 text-slate-950 shadow'
                                                                    : 'bg-white/10 hover:bg-white/20 text-slate-100'
                                                            }`}
                                                            title="Afficher / Épingler en permanence toutes les flèches liées à cette carte"
                                                        >
                                                            <span>{isPinned ? '📌 ON' : '🔗'}</span>
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={() => {
                                                                pushUndoSnapshot();
                                                                setArrowScopeMode(m => (m === 'chain' ? 'direct' : 'chain'));
                                                            }}
                                                            className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-[10px] font-black text-slate-200"
                                                            title="Basculer entre Liens Directs (1er niveau) et Toute la Chaîne"
                                                        >
                                                            {arrowScopeMode === 'chain' ? '⚡ Chaîne' : '↔ Directes'}
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={() =>
                                                                setOpenCardColorPickerId(prev => (prev === task.id ? null : task.id))
                                                            }
                                                            className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-[10px] font-black text-white flex items-center gap-1"
                                                            title="Changer la couleur de cette carte et de ses flèches"
                                                        >
                                                            <span
                                                                className="w-2.5 h-2.5 rounded-full border border-white/40"
                                                                style={{ backgroundColor: cardColor }}
                                                            />
                                                            <span>🎨</span>
                                                        </button>

                                                        {/* Inline Quick Color Palette Popover */}
                                                        {openCardColorPickerId === task.id && (
                                                            <div className="absolute left-0 top-full mt-1.5 p-2 rounded-xl bg-[#091228] border border-white/20 shadow-2xl flex items-center gap-1.5 z-50">
                                                                {CARD_COLOR_PRESETS.map(hex => (
                                                                    <button
                                                                        key={hex}
                                                                        type="button"
                                                                        onClick={() => {
                                                                            applyColorToCardIds(toolbarTargetIds, hex);
                                                                            setOpenCardColorPickerId(null);
                                                                        }}
                                                                        style={{ backgroundColor: hex }}
                                                                        className={`w-5 h-5 rounded-full border-2 transition-transform hover:scale-115 ${
                                                                            cardColor.toLowerCase() === hex.toLowerCase()
                                                                                ? 'border-white scale-110'
                                                                                : 'border-transparent'
                                                                        }`}
                                                                        title={`Appliquer ${hex}`}
                                                                    />
                                                                ))}
                                                                <input
                                                                    type="color"
                                                                    value={cardColor}
                                                                    onChange={e => applyColorToCardIds(toolbarTargetIds, e.target.value)}
                                                                    className="w-5 h-5 rounded cursor-pointer bg-transparent border-0 p-0"
                                                                    title="Couleur personnalisée"
                                                                />
                                                                {customCardColors[task.id] && (
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => {
                                                                            applyColorToCardIds(toolbarTargetIds, null);
                                                                            setOpenCardColorPickerId(null);
                                                                        }}
                                                                        className="px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[9px] font-black text-slate-200"
                                                                        title="Revenir à la couleur de la discipline"
                                                                    >
                                                                        ↺ Disc.
                                                                    </button>
                                                                )}
                                                            </div>
                                                        )}
                                                    </div>
                                                )}

                                                <div
                                                    data-flow-card="true"
                                                    onMouseEnter={() => setHoveredNodeId(task.id)}
                                                    onMouseLeave={() => setHoveredNodeId(prev => (prev === task.id ? null : prev))}
                                                    onMouseUp={e => {
                                                        if (isBuildMode && connectingWire && connectingWire.fromId !== task.id) {
                                                            e.stopPropagation();
                                                            completeWireConnection(
                                                                connectingWire.fromId,
                                                                connectingWire.fromPort,
                                                                task.id,
                                                                'start'
                                                            );
                                                        }
                                                    }}
                                                    onDoubleClick={e => {
                                                        if (isBuildMode && onOpenScheduleAssistant) {
                                                            e.stopPropagation();
                                                            openAssistantForTask(task);
                                                        }
                                                    }}
                                                    onMouseDown={e => {
                                                        if (e.button !== 0) return;
                                                        if ((e.target as HTMLElement).closest('[data-flow-port="true"]')) return;
                                                        e.preventDefault();
                                                        e.stopPropagation();
                                                        setSelectedEdge(null);
                                                        setPendingDeleteTaskId(null);
                                                        const ctrlOrMeta = e.ctrlKey || e.metaKey;
                                                        // Determine drag group: Multi-selected group OR Shift+Drag downstream chain OR single card
                                                        let groupIds: number[] = [task.id];
                                                        if (multiSelectedIds.length > 1 && multiSelectedIds.includes(task.id) && !ctrlOrMeta) {
                                                            groupIds = [...multiSelectedIds];
                                                        } else if (e.shiftKey) {
                                                            const q = [...(networkGraph.succsMap.get(task.id) || [])];
                                                            const seen = new Set<number>([task.id]);
                                                            while (q.length > 0) {
                                                                const cur = q.shift()!;
                                                                if (!seen.has(cur) && networkGraph.visibleTasks.some(vt => vt.id === cur)) {
                                                                    seen.add(cur);
                                                                    groupIds.push(cur);
                                                                    (networkGraph.succsMap.get(cur) || []).forEach(s => q.push(s));
                                                                }
                                                            }
                                                        }
                                                        const origMap: Record<number, { x: number; y: number }> = {};
                                                        groupIds.forEach(gid => {
                                                            const gp = getNodePos(gid);
                                                            origMap[gid] = { x: gp.x, y: gp.y };
                                                        });
                                                        dragRef.current = {
                                                            taskId: task.id,
                                                            groupIds,
                                                            startMouseX: e.clientX,
                                                            startMouseY: e.clientY,
                                                            origMap,
                                                            preDragSnapshot: cloneSnapshot(snapshotStateRef.current),
                                                            ctrlOrMeta,
                                                            moved: false,
                                                        };
                                                        setDraggingTaskId(task.id);
                                                    }}
                                                    style={{
                                                        left: `${pos.x}px`,
                                                        top: `${pos.y}px`,
                                                        width: `${CARD_W}px`,
                                                        height: `${CARD_H}px`,
                                                        backgroundColor: task.isDraft
                                                            ? 'rgba(245, 158, 11, 0.08)'
                                                            : hexToRgba(cardColor, isSelected || isMultiSelected ? 0.22 : 0.12),
                                                        borderColor:
                                                            isSelected || isMultiSelected
                                                                ? '#ffffff'
                                                                : task.isDraft
                                                                  ? 'rgba(245, 158, 11, 0.7)'
                                                                  : hexToRgba(cardColor, 0.72),
                                                        borderStyle: task.isDraft ? 'dashed' : 'solid',
                                                        borderLeftWidth: '5px',
                                                        borderLeftColor: task.isDraft ? '#f59e0b' : cardColor,
                                                        boxShadow:
                                                            isSelected || isMultiSelected
                                                                ? `0 0 26px ${hexToRgba(cardColor, 0.55)}`
                                                                : isPinned
                                                                  ? `0 0 18px ${hexToRgba(cardColor, 0.35)}`
                                                                  : `0 6px 18px rgba(0,0,0,0.45)`,
                                                    }}
                                                    className={`group/card absolute rounded-2xl px-3 py-2.5 flex flex-col justify-between border transition-shadow ${
                                                        isDragging
                                                            ? 'cursor-grabbing scale-[1.03] z-40 shadow-[0_20px_50px_rgba(0,0,0,0.9)] ring-2 ring-white'
                                                            : isSelected
                                                              ? 'cursor-grab z-30'
                                                              : 'cursor-grab z-20'
                                                    } ${isDimmed ? 'opacity-25' : 'opacity-100'}`}
                                                >
                                                    {/* MAGNETIC CONNECTION PORTS (BUILD MODE ONLY: LEFT D = INPUT ONLY, RIGHT F = OUTPUT ON SCHEDULED CARDS ONLY) */}
                                                    {isBuildMode && (
                                                        <>
                                                            <button
                                                                type="button"
                                                                data-flow-port="true"
                                                                title="Port DÉBUT (D) — Relâchez ici un fil provenant du port Fin (F) d'une tâche planifiée"
                                                                onMouseDown={e => {
                                                                    e.stopPropagation();
                                                                    e.preventDefault();
                                                                    showBuilderToast(
                                                                        '🚫 Liaison D→D / D→F bloquée : démarrez le fil depuis le port Fin (F) à droite d’une tâche planifiée.',
                                                                        'error'
                                                                    );
                                                                }}
                                                                onMouseUp={e => {
                                                                    if (connectingWire && connectingWire.fromId !== task.id) {
                                                                        e.stopPropagation();
                                                                        completeWireConnection(
                                                                            connectingWire.fromId,
                                                                            connectingWire.fromPort,
                                                                            task.id,
                                                                            'start'
                                                                        );
                                                                    }
                                                                }}
                                                                className={`absolute -left-2.5 top-1/2 -translate-y-1/2 w-5 h-5 rounded-full border-2 border-white bg-emerald-500 shadow-lg transition-all z-40 flex items-center justify-center text-[8px] font-black text-slate-950 ${
                                                                    connectingWire
                                                                        ? connectingWire.fromId !== task.id
                                                                            ? 'opacity-100 scale-125 ring-2 ring-emerald-300/80 cursor-pointer'
                                                                            : 'opacity-30 cursor-not-allowed'
                                                                        : 'opacity-0 group-hover/card:opacity-90'
                                                                }`}
                                                            >
                                                                D
                                                            </button>
                                                            {!task.isDraft && (
                                                                <button
                                                                    type="button"
                                                                    data-flow-port="true"
                                                                    title="Port FIN (F) — Glissez vers le port Début (D) d'une autre carte pour ouvrir l'Assistant (F→D)"
                                                                    onMouseDown={e => {
                                                                        e.stopPropagation();
                                                                        e.preventDefault();
                                                                        setConnectingWire({
                                                                            fromId: task.id,
                                                                            fromPort: 'end',
                                                                            mouseX: pos.x + CARD_W,
                                                                            mouseY: pos.y + CARD_H / 2,
                                                                        });
                                                                    }}
                                                                    onMouseUp={e => {
                                                                        if (connectingWire && connectingWire.fromId !== task.id) {
                                                                            e.stopPropagation();
                                                                            completeWireConnection(
                                                                                connectingWire.fromId,
                                                                                connectingWire.fromPort,
                                                                                task.id,
                                                                                'end'
                                                                            );
                                                                        }
                                                                    }}
                                                                    className={`absolute -right-2.5 top-1/2 -translate-y-1/2 w-5 h-5 rounded-full border-2 border-white bg-cyan-400 shadow-lg transition-all z-40 flex items-center justify-center text-[8px] font-black text-slate-950 ${
                                                                        connectingWire
                                                                            ? connectingWire.fromId === task.id
                                                                                ? 'opacity-100 scale-110 ring-2 ring-cyan-300/60'
                                                                                : 'opacity-20 cursor-not-allowed'
                                                                            : 'opacity-0 group-hover/card:opacity-100 hover:scale-125'
                                                                    }`}
                                                                >
                                                                    F
                                                                </button>
                                                            )}
                                                        </>
                                                    )}

                                                    {/* Row 1: Dot + Full Readable Title + Smart Alert / Draft / Crit Badge */}
                                                    <div className="flex items-start justify-between gap-1.5 min-w-0">
                                                        <div className="flex items-start gap-1.5 min-w-0">
                                                            <span
                                                                className="w-2.5 h-2.5 rounded-full shrink-0 mt-1"
                                                                style={{ backgroundColor: task.isDraft ? '#f59e0b' : cardColor }}
                                                            />
                                                            <p className="text-[11px] font-black text-white leading-snug line-clamp-2">
                                                                {task.title}
                                                            </p>
                                                        </div>
                                                        <div className="flex items-center gap-1 shrink-0">
                                                            {conflictTip && (
                                                                <span
                                                                    className="text-[9px] font-black px-1 py-0.5 rounded bg-red-500/25 border border-red-400/50 text-red-200 animate-pulse"
                                                                    title={conflictTip}
                                                                >
                                                                    ⚠️
                                                                </span>
                                                            )}
                                                            {lagAlert && (
                                                                <span
                                                                    className="text-[9px] font-black px-1 py-0.5 rounded bg-amber-500/25 border border-amber-400/50 text-amber-200"
                                                                    title={`Décalage ${lagAlert.rel} (-${lagAlert.overlapH}h) par rapport à « ${lagAlert.predTitle} »`}
                                                                >
                                                                    ⏱!
                                                                </span>
                                                            )}
                                                            {isPinned && (
                                                                <span
                                                                    className="text-[9px] px-1 py-0.5 rounded bg-cyan-500/25 text-cyan-200"
                                                                    title="Flèches épinglées"
                                                                >
                                                                    📌
                                                                </span>
                                                            )}
                                                            {task.isDraft ? (
                                                                <div className="flex items-center gap-1">
                                                                    <button
                                                                        type="button"
                                                                        onMouseDown={e => e.stopPropagation()}
                                                                        onClick={e => {
                                                                            e.stopPropagation();
                                                                            unstageTaskToBacklog(task.id);
                                                                        }}
                                                                        className="px-1.5 py-0.5 rounded-md bg-white/15 hover:bg-white/30 text-[9px] font-black text-white transition-all"
                                                                        title="Renvoyer dans la liste d'attente à gauche"
                                                                    >
                                                                        ↩
                                                                    </button>
                                                                    <span className="text-[8px] font-black px-1.5 py-0.5 rounded-md bg-amber-500 text-slate-950 uppercase">
                                                                        À PLANIF.
                                                                    </span>
                                                                </div>
                                                            ) : isCrit || exportCardOptions.showFloat ? (
                                                                <span
                                                                    className={`text-[9px] font-mono font-black px-1.5 py-0.5 rounded-md ${
                                                                        isCrit
                                                                            ? 'bg-red-500 text-white'
                                                                            : 'bg-black/35 text-slate-100 border border-white/15'
                                                                    }`}
                                                                    title={
                                                                        isCrit
                                                                            ? 'Tâche Critique (0h de marge — tout retard décale la fin d’arrêt)'
                                                                            : `Marge Totale (Float) : +${floatH.toFixed(0)}h avant d’impacter la fin d’arrêt`
                                                                    }
                                                                >
                                                                    {isCrit ? 'CRIT' : `Marge +${floatH.toFixed(0)}h`}
                                                                </span>
                                                            ) : null}
                                                        </div>
                                                    </div>

                                                    {/* Row 2 & 3: Dates (or Draft Hint) + Team + Headcount + Drag Handle */}
                                                    <div className="space-y-0.5 pt-1 border-t border-white/[0.10]">
                                                        <div className="flex items-center justify-between text-[10px] font-mono text-slate-200">
                                                            {task.isDraft ? (
                                                                <span className="text-amber-300 font-sans font-bold text-[10px]">
                                                                    {(networkGraph.predsMap.get(task.id) || []).length > 0
                                                                        ? `🔗 ${(networkGraph.predsMap.get(task.id) || []).length} lien(s) prêt(s)`
                                                                        : 'Double-clic ou ⚡ Planifier'}
                                                                </span>
                                                            ) : (
                                                                <span>
                                                                    {fmtDT(task.startMs)} → {fmtDT(task.endMs)}
                                                                </span>
                                                            )}
                                                            <span className="text-slate-400 text-xs leading-none" title="Glisser pour déplacer">
                                                                ⋮⋮
                                                            </span>
                                                        </div>
                                                        <div className="flex items-center justify-between text-[10px]">
                                                            <span className="text-slate-300 font-bold truncate max-w-[145px]">
                                                                {task.isDraft ? `${task.discipline} · ${task.equipment}` : task.primaryTeamDisplay}
                                                            </span>
                                                            <span className="font-mono font-black text-white shrink-0">
                                                                {task.manpower}p · {task.durationH.toFixed(0)}h
                                                            </span>
                                                        </div>
                                                    </div>
                                                </div>
                                            </React.Fragment>
                                        );
                                    })}
                                </div>
                            </div>
                        </div>
                        </div>

                        {/* FLOATING BUILDER FEEDBACK TOAST */}
                        {builderToast && (
                            <div
                                className={`absolute bottom-5 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-2xl border backdrop-blur-xl shadow-2xl text-xs font-black flex items-center gap-2 ${
                                    builderToast.type === 'error'
                                        ? 'bg-red-950/90 border-red-500/60 text-red-200'
                                        : builderToast.type === 'success'
                                          ? 'bg-emerald-950/90 border-emerald-500/60 text-emerald-200'
                                          : builderToast.type === 'warn'
                                            ? 'bg-amber-950/90 border-amber-500/60 text-amber-200'
                                            : 'bg-slate-900/95 border-cyan-500/50 text-cyan-200'
                                }`}
                            >
                                <span>{builderToast.message}</span>
                            </div>
                        )}

                        {/* 🗺️ DISCRETE RADAR MINIMAP (BOTTOM-RIGHT) */}
                        {networkGraph.visibleTasks.length > 0 && (
                            <div
                                className={`absolute right-4 z-40 transition-all ${
                                    selectedTaskObj ? 'bottom-36' : 'bottom-4'
                                }`}
                            >
                                {showMinimap ? (
                                    <div className="rounded-2xl bg-[#070e20]/92 backdrop-blur-xl border border-white/15 shadow-2xl p-2">
                                        <div className="flex items-center justify-between mb-1 px-0.5">
                                            <span className="text-[9px] font-black uppercase tracking-wider text-slate-400">
                                                🗺️ Radar
                                            </span>
                                            <button
                                                type="button"
                                                onClick={() => setShowMinimap(false)}
                                                className="text-[10px] text-slate-400 hover:text-white leading-none"
                                                title="Masquer la mini-carte"
                                            >
                                                ✕
                                            </button>
                                        </div>
                                        <div
                                            onClick={e => {
                                                const rect = e.currentTarget.getBoundingClientRect();
                                                const rx = (e.clientX - rect.left) / rect.width;
                                                const ry = (e.clientY - rect.top) / rect.height;
                                                const vp = boardViewportRef.current;
                                                if (!vp) return;
                                                vp.scrollTo({
                                                    left: Math.max(0, rx * boardWidthPx * zoomFactor - vp.clientWidth / 2),
                                                    top: Math.max(0, ry * boardHeightPx * zoomFactor - vp.clientHeight / 2),
                                                    behavior: 'smooth',
                                                });
                                            }}
                                            className="relative w-44 h-24 rounded-xl bg-[#030712] border border-white/10 overflow-hidden cursor-crosshair"
                                        >
                                            {networkGraph.visibleTasks.map(t => {
                                                const p = getNodePos(t.id);
                                                const c = getEffectiveCardColor(t);
                                                return (
                                                    <div
                                                        key={`mm-${t.id}`}
                                                        style={{
                                                            left: `${(p.x / boardWidthPx) * 100}%`,
                                                            top: `${(p.y / boardHeightPx) * 100}%`,
                                                            width: `${Math.max(3, (CARD_W / boardWidthPx) * 100)}%`,
                                                            height: `${Math.max(3, (CARD_H / boardHeightPx) * 100)}%`,
                                                            backgroundColor: c,
                                                        }}
                                                        className="absolute rounded-[2px] opacity-85"
                                                    />
                                                );
                                            })}
                                            {/* Viewport Indicator Rectangle */}
                                            <div
                                                style={{
                                                    left: `${Math.min(95, (viewportScroll.left / Math.max(1, boardWidthPx * zoomFactor)) * 100)}%`,
                                                    top: `${Math.min(95, (viewportScroll.top / Math.max(1, boardHeightPx * zoomFactor)) * 100)}%`,
                                                    width: `${Math.min(100, (viewportScroll.width / Math.max(1, boardWidthPx * zoomFactor)) * 100)}%`,
                                                    height: `${Math.min(100, (viewportScroll.height / Math.max(1, boardHeightPx * zoomFactor)) * 100)}%`,
                                                }}
                                                className="absolute border border-cyan-300 bg-cyan-400/15 rounded pointer-events-none"
                                            />
                                        </div>
                                    </div>
                                ) : (
                                    <button
                                        type="button"
                                        onClick={() => setShowMinimap(true)}
                                        className="px-2.5 py-1.5 rounded-xl bg-[#070e20]/90 border border-white/15 text-[10px] font-black text-slate-300 hover:text-white shadow-xl"
                                    >
                                        🗺️ Radar
                                    </button>
                                )}
                            </div>
                        )}

                        {/* Floating Bottom Node Inspector Drawer (never shrinks the board!) */}
                        {selectedTaskObj && (
                            <div className="absolute bottom-3 left-3 right-3 z-50 rounded-2xl border border-cyan-400/50 bg-[#071126]/95 backdrop-blur-xl p-4 grid grid-cols-1 lg:grid-cols-3 gap-4 shadow-[0_20px_60px_rgba(0,0,0,0.9)]">
                                <button
                                    type="button"
                                    onClick={() => setSelectedNodeId(null)}
                                    className="absolute top-2.5 right-3 w-7 h-7 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-black text-white flex items-center justify-center"
                                    title="Fermer la fiche"
                                >
                                    ✕
                                </button>
                                <div>
                                    <div className="flex items-center gap-2 flex-wrap">
                                        <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded bg-cyan-500/20 text-cyan-300">
                                            {selectedTaskObj.discipline}
                                        </span>
                                        {selectedTaskObj.isDraft ? (
                                            <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/35">
                                                🟠 À Planifier (Non ordonnancée)
                                            </span>
                                        ) : (networkGraph.totalFloatH.get(selectedTaskObj.id) ?? 99) <= 0.5 ? (
                                            <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded bg-red-500 text-white">
                                                🔴 Chemin Critique (0h de marge)
                                            </span>
                                        ) : (
                                            <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300">
                                                🟢 Marge Totale : +{(networkGraph.totalFloatH.get(selectedTaskObj.id) ?? 0).toFixed(1)}h
                                            </span>
                                        )}
                                    </div>
                                    <h4 className="text-sm font-black text-white mt-1.5">{selectedTaskObj.title}</h4>
                                    <p className="text-xs text-slate-300 mt-1 font-mono">
                                        {selectedTaskObj.isDraft
                                            ? `En attente d'ordonnancement (${selectedTaskObj.durationH}h · ${selectedTaskObj.manpower} pers.)`
                                            : `${fmtDT(selectedTaskObj.startMs)} → ${fmtDT(selectedTaskObj.endMs)} (${selectedTaskObj.durationH}h · ${selectedTaskObj.manpower} pers.)`}
                                    </p>
                                    <p className="text-[11px] text-slate-400 mt-0.5">
                                        Équipement : <strong className="text-slate-200">{selectedTaskObj.equipment}</strong> • Équipe(s) :{' '}
                                        <strong className="text-emerald-300">{selectedTaskObj.primaryTeamDisplay}</strong>
                                    </p>
                                </div>

                                <div className="bg-black/30 rounded-xl p-3 border border-white/[0.06]">
                                    <p className="text-[10px] font-black uppercase tracking-wider text-sky-300 mb-1.5">
                                        ⬅️ Prédécesseurs Directs ({(networkGraph.predsMap.get(selectedTaskObj.id) || []).length}) • Chaîne Amont ({networkGraph.upstreamSet.size})
                                    </p>
                                    <div className="space-y-1 max-h-24 overflow-y-auto custom-scrollbar text-xs">
                                        {(networkGraph.predsMap.get(selectedTaskObj.id) || []).length === 0 ? (
                                            <span className="text-slate-500 italic">Tâche de tête (aucun prédécesseur)</span>
                                        ) : (
                                            (networkGraph.predsMap.get(selectedTaskObj.id) || []).map(pid => {
                                                const p = networkGraph.byId.get(pid);
                                                return (
                                                    p && (
                                                        <button
                                                            key={pid}
                                                            type="button"
                                                            onClick={() => setSelectedNodeId(pid)}
                                                            className="w-full text-left px-2 py-1 rounded bg-white/[0.04] hover:bg-white/[0.1] flex justify-between gap-2"
                                                        >
                                                            <span className="truncate text-slate-200 font-semibold">{p.title}</span>
                                                            <span className="font-mono text-[10px] text-sky-300 shrink-0">
                                                                Fin {fmtDT(p.endMs)}
                                                            </span>
                                                        </button>
                                                    )
                                                );
                                            })
                                        )}
                                    </div>
                                </div>

                                <div className="bg-black/30 rounded-xl p-3 border border-white/[0.06]">
                                    <p className="text-[10px] font-black uppercase tracking-wider text-amber-300 mb-1.5">
                                        ➡️ Successeurs Débloqués ({(networkGraph.succsMap.get(selectedTaskObj.id) || []).length}) • Impact Aval ({networkGraph.downstreamSet.size})
                                    </p>
                                    <div className="space-y-1 max-h-24 overflow-y-auto custom-scrollbar text-xs">
                                        {(networkGraph.succsMap.get(selectedTaskObj.id) || []).length === 0 ? (
                                            <span className="text-slate-500 italic">Fin de branche (aucun successeur direct)</span>
                                        ) : (
                                            (networkGraph.succsMap.get(selectedTaskObj.id) || []).map(sid => {
                                                const s = networkGraph.byId.get(sid);
                                                return (
                                                    s && (
                                                        <button
                                                            key={sid}
                                                            type="button"
                                                            onClick={() => setSelectedNodeId(sid)}
                                                            className="w-full text-left px-2 py-1 rounded bg-white/[0.04] hover:bg-white/[0.1] flex justify-between gap-2"
                                                        >
                                                            <span className="truncate text-slate-200 font-semibold">{s.title}</span>
                                                            <span className="font-mono text-[10px] text-emerald-300 shrink-0">
                                                                Déb. {fmtDT(s.startMs)}
                                                            </span>
                                                        </button>
                                                    )
                                                );
                                            })
                                        )}
                                    </div>
                                </div>
                            </div>
                        )}
                    </div>
                ) : activeMode === 'mobility' ? (
                    /* ═══════════════════════════════════════════════════════════
                       MODE 2: ANIMATED TEAM MOBILITY & VISUAL JOURNEY STORYBOARD
                       ═══════════════════════════════════════════════════════════ */
                    <div className="flex-1 min-h-0 flex flex-col gap-3 overflow-hidden">
                        {/* 🎬 INTERACTIVE SHUTDOWN ANIMATION PLAYER BAR */}
                        <div className="rounded-2xl border border-cyan-500/25 bg-gradient-to-r from-[#08142b] via-[#091224] to-[#08142b] px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 flex-shrink-0">
                            <div className="flex items-center gap-2">
                                <button
                                    type="button"
                                    onClick={() => {
                                        if (playheadMs === null || playheadMs >= horizon.maxMs) {
                                            setPlayheadMs(horizon.minMs);
                                            setIsPlaying(true);
                                        } else {
                                            setIsPlaying(p => !p);
                                        }
                                    }}
                                    className="px-3.5 py-1.5 rounded-xl bg-gradient-to-r from-emerald-500 to-cyan-500 hover:from-emerald-400 hover:to-cyan-400 text-slate-950 text-xs font-black flex items-center gap-1.5 shadow-md"
                                >
                                    <span>{isPlaying ? '⏸ Pause' : '▶ Animer l’Arrêt'}</span>
                                </button>

                                <div className="flex items-center bg-black/40 p-0.5 rounded-xl border border-white/10">
                                    {([1, 2, 4] as const).map(sp => (
                                        <button
                                            key={sp}
                                            type="button"
                                            onClick={() => setPlaySpeed(sp)}
                                            className={`px-2 py-1 rounded-lg text-[10px] font-mono font-black ${
                                                playSpeed === sp ? 'bg-cyan-500 text-slate-950' : 'text-slate-400 hover:text-white'
                                            }`}
                                        >
                                            ×{sp}
                                        </button>
                                    ))}
                                </div>

                                {playheadMs !== null && (
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setIsPlaying(false);
                                            setPlayheadMs(null);
                                        }}
                                        className="px-2.5 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] font-bold text-slate-300"
                                    >
                                        ↺ Vue Globale
                                    </button>
                                )}
                            </div>

                            {/* Draggable Time Scrubber */}
                            <div className="flex-1 min-w-[200px] flex items-center gap-3">
                                <input
                                    type="range"
                                    min={horizon.minMs}
                                    max={horizon.maxMs}
                                    step={3_600_000}
                                    value={playheadMs ?? horizon.minMs}
                                    onChange={e => {
                                        setIsPlaying(false);
                                        setPlayheadMs(Number(e.target.value));
                                    }}
                                    className="w-full accent-cyan-400 cursor-pointer"
                                />
                            </div>

                            {/* Live Clock & Active Headcount HUD */}
                            <div className="flex items-center gap-2 text-xs font-mono">
                                {livePlayheadStats ? (
                                    <>
                                        <span className="px-2.5 py-1 rounded-xl bg-cyan-500/15 border border-cyan-400/40 text-cyan-200 font-black capitalize">
                                            {livePlayheadStats.isNight ? '🌙 ' : '☀️ '}
                                            {livePlayheadStats.clockLabel}
                                        </span>
                                        <span className="px-2.5 py-1 rounded-xl bg-emerald-500/15 border border-emerald-400/40 text-emerald-300 font-black">
                                            👥 {livePlayheadStats.totalActiveMp} pers. actives ({livePlayheadStats.activeTeamCount} éq.)
                                        </span>
                                    </>
                                ) : (
                                    <span className="text-[11px] text-slate-400 font-sans">
                                        Cliquez sur <strong className="text-white">▶ Animer</strong> ou glissez le curseur pour voir la vie des équipes heure par heure
                                    </span>
                                )}
                            </div>
                        </div>

                        <div className="flex-1 min-h-0 rounded-3xl border border-white/[0.08] bg-[#060b18] p-4 space-y-2 shadow-2xl overflow-y-auto custom-scrollbar">
                            {/* Sticky Day Header */}
                            <div className="grid grid-cols-[245px_1fr_145px] gap-3 pb-2.5 border-b border-white/[0.08] sticky top-0 bg-[#060b18] z-20 text-[10px] font-black uppercase tracking-wider text-slate-400">
                                <span>Discipline · Équipe &amp; Statut</span>
                                <div className="relative h-5">
                                    {horizon.days.map((d, idx) => (
                                        <span
                                            key={idx}
                                            className="absolute text-[9px] font-mono text-slate-300 capitalize whitespace-nowrap"
                                            style={{ left: `${toPct(d.startMs)}%` }}
                                        >
                                            {d.label}
                                        </span>
                                    ))}
                                </div>
                                <span className="text-right">Bilan Mobilité</span>
                            </div>

                            {teamMobilityRows.map(tm => {
                                const isSel = selectedTeamKey === tm.teamKey;
                                const envLeft = toPct(tm.firstEntryMs);
                                const envWidth = Math.max(0.5, toPct(tm.lastExitMs) - envLeft);
                                const utilOnPresence = Math.min(100, (tm.workedH / tm.presenceSpanH) * 100);

                                // Live status at current playheadMs
                                const activeShiftNow =
                                    playheadMs !== null
                                        ? tm.shifts.find(sh => sh.startMs <= playheadMs && sh.endMs > playheadMs) || null
                                        : null;
                                const liveStatus: 'WORKING' | 'IDLE_GAP' | 'DONE' | 'WAITING' | null =
                                    playheadMs === null
                                        ? null
                                        : activeShiftNow
                                          ? 'WORKING'
                                          : playheadMs < tm.firstEntryMs
                                            ? 'WAITING'
                                            : playheadMs >= tm.lastExitMs
                                              ? 'DONE'
                                              : 'IDLE_GAP';

                                // Build clean grouped Mission Stages (merging consecutive shifts of the same task!)
                                const missionJourneySteps: (
                                    | {
                                          kind: 'mission';
                                          title: string;
                                          equipment: string;
                                          startMs: number;
                                          endMs: number;
                                          totalHours: number;
                                          shiftCount: number;
                                      }
                                    | {
                                          kind: 'pause';
                                          hours: number;
                                      }
                                )[] = [];

                                tm.shifts.forEach(sh => {
                                    const last = missionJourneySteps[missionJourneySteps.length - 1];
                                    if (last && last.kind === 'mission' && last.title === sh.taskTitle) {
                                        const gapH = (sh.startMs - last.endMs) / 3_600_000;
                                        if (gapH <= 20) {
                                            last.endMs = sh.endMs;
                                            last.totalHours += sh.durationH;
                                            last.shiftCount += 1;
                                            return;
                                        }
                                    }
                                    if (last && last.kind === 'mission') {
                                        const gapH = (sh.startMs - last.endMs) / 3_600_000;
                                        if (gapH >= 4) {
                                            missionJourneySteps.push({ kind: 'pause', hours: gapH });
                                        }
                                    }
                                    missionJourneySteps.push({
                                        kind: 'mission',
                                        title: sh.taskTitle,
                                        equipment: sh.equipment,
                                        startMs: sh.startMs,
                                        endMs: sh.endMs,
                                        totalHours: sh.durationH,
                                        shiftCount: 1,
                                    });
                                });

                                const isDetailsExpanded = !!showTeamShiftDetails[tm.teamKey];

                                return (
                                    <div key={tm.teamKey} className="space-y-2">
                                        <div
                                            onClick={() =>
                                                setSelectedTeamKey(prev => (prev === tm.teamKey ? null : tm.teamKey))
                                            }
                                            className={`grid grid-cols-[245px_1fr_145px] items-center gap-3 px-2.5 py-2 rounded-2xl cursor-pointer transition-all border ${
                                                liveStatus === 'WORKING'
                                                    ? 'bg-emerald-500/10 border-emerald-400/50 shadow-[0_0_20px_rgba(16,185,129,0.15)]'
                                                    : isSel
                                                      ? 'bg-cyan-500/10 border-cyan-400/50'
                                                      : 'hover:bg-white/[0.03] border-white/[0.04]'
                                            }`}
                                        >
                                            {/* Team Identity (with clear Discipline + Live Status Badge!) */}
                                            <div className="min-w-0">
                                                <div className="flex items-center gap-1.5">
                                                    <span
                                                        className="w-2.5 h-2.5 rounded-full shrink-0"
                                                        style={{ backgroundColor: discColorMap[tm.discipline] }}
                                                    />
                                                    <span className="text-[10px] font-bold text-slate-400 truncate max-w-[85px]">
                                                        {tm.discipline}
                                                    </span>
                                                    <span className="text-slate-600">·</span>
                                                    <span className="font-black text-xs text-white truncate">
                                                        {tm.teamDisplay}
                                                    </span>
                                                    <span className="text-[10px] font-mono font-black px-1.5 py-0.2 rounded bg-blue-500/15 text-blue-300 shrink-0">
                                                        {tm.manpower}p
                                                    </span>
                                                </div>
                                                <div className="flex items-center gap-2 mt-0.5 text-[10px]">
                                                    {liveStatus === 'WORKING' ? (
                                                        <span className="text-emerald-300 font-black flex items-center gap-1 truncate">
                                                            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping inline-block" />
                                                            EN ACTION : {activeShiftNow?.taskTitle}
                                                        </span>
                                                    ) : liveStatus === 'IDLE_GAP' ? (
                                                        <span className="text-amber-300 font-bold">🟠 En pause / repos</span>
                                                    ) : liveStatus === 'DONE' ? (
                                                        <span className="text-slate-500 font-bold">🏁 Démobilisée</span>
                                                    ) : liveStatus === 'WAITING' ? (
                                                        <span className="text-slate-500">⏳ Pas encore sur site</span>
                                                    ) : (
                                                        <span className="text-slate-400">
                                                            {tm.regime === 'NIGHT' ? '🌙 Nuit' : tm.regime === 'DAY' ? '☀️ Jour' : '🔄 Mixte'} •{' '}
                                                            {tm.uniqueMissions} mission{tm.uniqueMissions > 1 ? 's' : ''}
                                                        </span>
                                                    )}
                                                </div>
                                            </div>

                                            {/* Full-Shutdown Track with Animated Playhead */}
                                            <div className="relative h-8 rounded-xl bg-white/[0.025] border border-white/[0.05] overflow-hidden">
                                                {horizon.days.map((d, idx) => (
                                                    <div
                                                        key={idx}
                                                        className="absolute top-0 bottom-0 w-px bg-white/[0.05]"
                                                        style={{ left: `${toPct(d.startMs)}%` }}
                                                    />
                                                ))}

                                                {/* Presence Envelope */}
                                                <div
                                                    className="absolute top-3 bottom-3 bg-white/[0.05] rounded-full"
                                                    style={{ left: `${envLeft}%`, width: `${envWidth}%` }}
                                                />

                                                {/* Idle Gaps */}
                                                {tm.idleGaps.map((gp, gi) => {
                                                    const gl = toPct(gp.startMs);
                                                    const gw = Math.max(0.8, toPct(gp.endMs) - gl);
                                                    return (
                                                        <div
                                                            key={`g-${gi}`}
                                                            className="absolute top-1.5 bottom-1.5 rounded border border-dashed border-amber-400/60 bg-amber-500/15 px-1 flex items-center justify-center text-[8px] font-mono font-bold text-amber-200 truncate"
                                                            style={{ left: `${gl}%`, width: `${gw}%` }}
                                                            title={`Pause / Creux : ${gp.hours.toFixed(0)}h`}
                                                        >
                                                            {gw > 4 ? `⏸ ${gp.hours.toFixed(0)}h` : ''}
                                                        </div>
                                                    );
                                                })}

                                                {/* Active Shift Bars */}
                                                {tm.shifts.map((sh, si) => {
                                                    const sl = toPct(sh.startMs);
                                                    const sw = Math.max(0.7, toPct(sh.endMs) - sl);
                                                    const isNight =
                                                        new Date(sh.startMs).getHours() >= 18 ||
                                                        new Date(sh.startMs).getHours() < 5;
                                                    const isNow =
                                                        playheadMs !== null && sh.startMs <= playheadMs && sh.endMs > playheadMs;
                                                    return (
                                                        <div
                                                            key={`s-${si}`}
                                                            className={`absolute top-1 bottom-1 rounded px-1.5 flex items-center text-[8px] font-black text-white truncate transition-all ${
                                                                isNow
                                                                    ? 'bg-emerald-400 text-slate-950 ring-2 ring-white z-20'
                                                                    : isNight
                                                                      ? 'bg-indigo-500/90 border border-indigo-300/40'
                                                                      : 'bg-emerald-500/90 border border-emerald-300/40'
                                                            }`}
                                                            style={{ left: `${sl}%`, width: `${sw}%` }}
                                                            title={`${sh.taskTitle} (${fmtDT(sh.startMs)} → ${fmtDT(sh.endMs)} · ${sh.durationH.toFixed(1)}h)`}
                                                        >
                                                            {sw > 5 ? sh.taskTitle : ''}
                                                        </div>
                                                    );
                                                })}

                                                {/* Animated Vertical Playhead Line */}
                                                {playheadMs !== null && (
                                                    <div
                                                        className="absolute top-0 bottom-0 w-0.5 bg-cyan-300 shadow-[0_0_10px_#22d3ee] z-30 pointer-events-none"
                                                        style={{ left: `${toPct(playheadMs)}%` }}
                                                    />
                                                )}
                                            </div>

                                            {/* Right Mobility Summary */}
                                            <div className="text-right text-[10px] font-mono">
                                                <div className="font-black text-emerald-300">
                                                    {tm.workedH.toFixed(0)}h travaillées
                                                </div>
                                                <div className="text-slate-400">
                                                    {tm.totalIdleGapH > 0 ? (
                                                        <span className="text-amber-300">⏸ {tm.totalIdleGapH.toFixed(0)}h creux</span>
                                                    ) : (
                                                        <span>Flux continu ({utilOnPresence.toFixed(0)}%)</span>
                                                    )}
                                                </div>
                                            </div>
                                        </div>

                                        {/* 🧭 VISUAL TEAM JOURNEY STORYBOARD (SIMPLE TRAIN MAP — DETAILS HIDDEN BY DEFAULT!) */}
                                        {isSel && selectedTeamObj && (
                                            <div className="mx-3 p-4 rounded-2xl bg-gradient-to-br from-[#0a162e] to-[#060d1c] border border-cyan-500/35 text-xs space-y-3 shadow-xl">
                                                <div className="flex flex-wrap items-center justify-between gap-2">
                                                    <div>
                                                        <span className="text-[10px] font-black uppercase tracking-widest text-cyan-400">
                                                            🧭 Carte de Voyage de l&apos;Équipe sur tout l&apos;Arrêt
                                                        </span>
                                                        <h4 className="text-sm font-black text-white">
                                                            {selectedTeamObj.discipline} · {selectedTeamObj.teamDisplay} ({selectedTeamObj.manpower} pers.)
                                                        </h4>
                                                    </div>
                                                    <button
                                                        type="button"
                                                        onClick={e => {
                                                            e.stopPropagation();
                                                            setShowTeamShiftDetails(prev => ({
                                                                ...prev,
                                                                [tm.teamKey]: !prev[tm.teamKey],
                                                            }));
                                                        }}
                                                        className="px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/15 text-[11px] font-bold text-slate-200 transition-all"
                                                    >
                                                        {isDetailsExpanded
                                                            ? `▴ Masquer le détail des ${selectedTeamObj.shifts.length} postes`
                                                            : `📋 Voir le détail des ${selectedTeamObj.shifts.length} postes ▾`}
                                                    </button>
                                                </div>

                                                {/* Visual Horizontal Journey Train (Schoolboy Simple!) */}
                                                <div className="flex items-center gap-2 overflow-x-auto pb-1.5 custom-scrollbar">
                                                    {/* Entry Pin */}
                                                    <div className="shrink-0 px-3 py-2 rounded-xl bg-emerald-500/15 border border-emerald-400/40 text-center">
                                                        <p className="text-[9px] font-black uppercase text-emerald-300">🟢 Entrée Site</p>
                                                        <p className="font-mono text-[11px] font-black text-white mt-0.5">
                                                            {fmtDT(selectedTeamObj.firstEntryMs)}
                                                        </p>
                                                    </div>

                                                    {missionJourneySteps.map((step, sIdx) => (
                                                        <React.Fragment key={sIdx}>
                                                            <span className="text-cyan-400 font-black text-base shrink-0">→</span>
                                                            {step.kind === 'pause' ? (
                                                                <div className="shrink-0 px-3 py-2 rounded-xl border border-dashed border-amber-400/50 bg-amber-500/10 text-center">
                                                                    <p className="text-[9px] font-black uppercase text-amber-300">
                                                                        ⏸ Pause / Creux
                                                                    </p>
                                                                    <p className="font-mono text-[11px] font-black text-amber-200 mt-0.5">
                                                                        {step.hours >= 24
                                                                            ? `${(step.hours / 24).toFixed(1)} jours (${step.hours.toFixed(0)}h)`
                                                                            : `${step.hours.toFixed(0)}h`}
                                                                    </p>
                                                                </div>
                                                            ) : (
                                                                <div className="shrink-0 max-w-[240px] px-3.5 py-2 rounded-xl bg-[#0e1d3b] border border-indigo-400/45 shadow">
                                                                    <p className="text-[11px] font-black text-white truncate" title={step.title}>
                                                                        🔧 {step.title}
                                                                    </p>
                                                                    <p className="text-[10px] font-mono text-cyan-300 mt-0.5">
                                                                        {step.totalHours.toFixed(0)}h · {step.shiftCount} poste{step.shiftCount > 1 ? 's' : ''}
                                                                    </p>
                                                                    <p className="text-[9px] font-mono text-slate-400">
                                                                        {fmtDT(step.startMs)} → {fmtDT(step.endMs)}
                                                                    </p>
                                                                </div>
                                                            )}
                                                        </React.Fragment>
                                                    ))}

                                                    <span className="text-cyan-400 font-black text-base shrink-0">→</span>
                                                    {/* Exit Pin */}
                                                    <div className="shrink-0 px-3 py-2 rounded-xl bg-purple-500/15 border border-purple-400/40 text-center">
                                                        <p className="text-[9px] font-black uppercase text-purple-300">🏁 Sortie Site</p>
                                                        <p className="font-mono text-[11px] font-black text-white mt-0.5">
                                                            {fmtDT(selectedTeamObj.lastExitMs)}
                                                        </p>
                                                    </div>
                                                </div>

                                                {/* Optional Shift-by-Shift Details (Hidden by default unless user toggles!) */}
                                                {isDetailsExpanded && (
                                                    <div className="pt-2 border-t border-white/[0.08] flex flex-wrap items-center gap-1.5">
                                                        {selectedTeamObj.shifts.map((sh, idx) => (
                                                            <span
                                                                key={idx}
                                                                className="px-2.5 py-1 rounded-lg bg-white/[0.04] border border-white/10 text-[11px]"
                                                            >
                                                                <strong className="text-white">#{idx + 1}</strong> {sh.taskTitle}{' '}
                                                                <span className="font-mono text-emerald-300">
                                                                    ({fmtDT(sh.startMs)} → {fmtDT(sh.endMs)})
                                                                </span>
                                                            </span>
                                                        ))}
                                                    </div>
                                                )}
                                            </div>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                ) : (
                    /* ═══════════════════════════════════════════════════════════
                       MODE 3: PRIMAVERA-STYLE RESOURCE LEVELING & MANPOWER HISTOGRAM
                       ═══════════════════════════════════════════════════════════ */
                    <div className="flex-1 min-h-0 flex flex-col gap-3 overflow-hidden">
                        {/* Command Bar: Plafond d'Effectif + Auto-Leveling + Apply */}
                        <div className="rounded-2xl border border-emerald-500/25 bg-gradient-to-r from-[#08142b] via-[#091224] to-[#08142b] px-4 py-3 flex flex-wrap items-center justify-between gap-3 flex-shrink-0">
                            <div className="flex flex-wrap items-center gap-3">
                                <div className="flex items-center gap-2 bg-black/40 px-3 py-1.5 rounded-xl border border-white/10">
                                    <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                                        Plafond Max / Jour :
                                    </span>
                                    <input
                                        type="range"
                                        min={8}
                                        max={Math.max(40, levelingAnalytics.peakBefore + 10)}
                                        step={2}
                                        value={effectiveCeiling}
                                        onChange={e => setManpowerCeiling(Number(e.target.value))}
                                        className="w-28 accent-cyan-400 cursor-pointer"
                                    />
                                    <input
                                        type="number"
                                        min={4}
                                        max={500}
                                        value={effectiveCeiling}
                                        onChange={e => setManpowerCeiling(Math.max(4, Number(e.target.value) || 4))}
                                        className="w-16 bg-[#040814] border border-cyan-500/40 rounded-lg px-2 py-0.5 text-xs font-mono font-black text-cyan-300 text-center"
                                    />
                                    <span className="text-[11px] font-bold text-slate-400">pers.</span>
                                </div>

                                <button
                                    type="button"
                                    onClick={runZeroOverrunLeveling}
                                    className="px-4 py-2 rounded-xl bg-gradient-to-r from-emerald-500 to-cyan-500 hover:from-emerald-400 hover:to-cyan-400 text-slate-950 text-xs font-black shadow-lg shadow-emerald-500/20 transition-all flex items-center gap-1.5"
                                    title="Utilise la Marge Totale des tâches non-critiques pour lisser le pic sans retarder la fin d'arrêt"
                                >
                                    <span>⚡ Lisser sans retarder l&apos;arrêt</span>
                                </button>

                                {levelingAnalytics.shiftedSummary.length > 0 && (
                                    <>
                                        <button
                                            type="button"
                                            onClick={() => setLeveledOffsetsMs({})}
                                            className="px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold text-slate-300"
                                        >
                                            ↺ Réinitialiser
                                        </button>
                                        {onApplyLeveledShifts && (
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    const snapshot = { ...leveledOffsetsMs };
                                                    setAppliedLevelingHistory(prev => [...prev, snapshot]);
                                                    onApplyLeveledShifts(snapshot);
                                                    setLeveledOffsetsMs({});
                                                    showBuilderToast(
                                                        `✅ Lissage appliqué (${Object.keys(snapshot).length} tâche(s)) — vous pouvez annuler à tout moment.`,
                                                        'success'
                                                    );
                                                }}
                                                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black shadow-lg flex items-center gap-1.5"
                                            >
                                                <span>✅ Appliquer au Planning ({levelingAnalytics.shiftedSummary.length})</span>
                                            </button>
                                        )}
                                    </>
                                )}

                                {appliedLevelingHistory.length > 0 && onApplyLeveledShifts && (
                                    <button
                                        type="button"
                                        onClick={() => {
                                            const lastApplied = appliedLevelingHistory[appliedLevelingHistory.length - 1];
                                            const inverse: Record<number, number> = {};
                                            Object.entries(lastApplied).forEach(([idStr, delta]) => {
                                                inverse[Number(idStr)] = -delta;
                                            });
                                            setAppliedLevelingHistory(prev => prev.slice(0, -1));
                                            setLeveledOffsetsMs({});
                                            onApplyLeveledShifts(inverse);
                                            showBuilderToast(
                                                '↩ Dernier lissage annulé : planning d’origine restauré.',
                                                'info'
                                            );
                                        }}
                                        className="px-3.5 py-2 rounded-xl bg-amber-500/20 hover:bg-amber-500/35 border border-amber-400/50 text-amber-200 text-xs font-black transition-all flex items-center gap-1.5"
                                        title="Annuler le dernier lissage appliqué et restaurer les dates exactes d'origine"
                                    >
                                        <span>↩ Annuler lissage ({appliedLevelingHistory.length})</span>
                                    </button>
                                )}
                            </div>

                            {/* Live Before / After Telemetry */}
                            <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
                                <span className="px-2.5 py-1 rounded-xl bg-amber-500/15 border border-amber-500/35 text-amber-200 font-black">
                                    Pic : {levelingAnalytics.peakBefore}p
                                    {levelingAnalytics.peakAfter !== levelingAnalytics.peakBefore && (
                                        <span className="text-emerald-300"> → {levelingAnalytics.peakAfter}p</span>
                                    )}
                                </span>
                                <span
                                    className={`px-2.5 py-1 rounded-xl border font-black ${
                                        levelingAnalytics.overloadedAfter === 0
                                            ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                                            : 'bg-red-500/15 border-red-500/40 text-red-300'
                                    }`}
                                >
                                    Surcharges : {levelingAnalytics.overloadedAfter} j
                                </span>
                                <span className="px-2.5 py-1 rounded-xl bg-cyan-500/10 border border-cyan-500/30 text-cyan-300 font-black">
                                    Retard fin : 0h
                                </span>
                            </div>
                        </div>

                        {/* Interactive Daily Stacked Histogram */}
                        <div className="rounded-3xl border border-white/[0.08] bg-[#060b18] p-5 flex flex-col gap-3 flex-shrink-0">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <div>
                                    <h4 className="text-sm font-black text-white">
                                        📊 Histogramme Empilé des Effectifs par Jour (Cliquez un jour pour inspecter)
                                    </h4>
                                    <p className="text-[11px] text-slate-400">
                                        Barre rouge = dépasse le plafond de {effectiveCeiling} pers. · Contour ambre = pic avant lissage
                                    </p>
                                </div>
                                <div className="flex flex-wrap items-center gap-2 text-[10px]">
                                    {disciplines.map(d => (
                                        <span key={d} className="inline-flex items-center gap-1 text-slate-300 font-bold">
                                            <span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: discColorMap[d] }} />
                                            {d}
                                        </span>
                                    ))}
                                </div>
                            </div>

                            {(() => {
                                const maxScale = Math.max(effectiveCeiling * 1.2, levelingAnalytics.peakBefore * 1.15, 20);
                                const ceilBottomPct = Math.min(100, (effectiveCeiling / maxScale) * 100);
                                return (
                                    <div className="relative h-64 pt-6 pb-8 px-2 border-b border-white/[0.06]">
                                        {/* Ceiling dashed horizontal threshold line */}
                                        <div
                                            style={{ bottom: `calc(32px + ${ceilBottomPct * 0.82}%)` }}
                                            className="absolute left-0 right-0 border-t-2 border-dashed border-red-500/80 z-20 pointer-events-none flex justify-end"
                                        >
                                            <span className="-mt-5 px-2 py-0.5 rounded bg-red-500 text-white text-[9px] font-mono font-black shadow">
                                                PLAFOND {effectiveCeiling}p
                                            </span>
                                        </div>

                                        <div
                                            className="h-full grid items-end gap-1.5 relative z-10"
                                            style={{
                                                gridTemplateColumns: `repeat(${Math.max(1, levelingAnalytics.days.length)}, minmax(0, 1fr))`,
                                            }}
                                        >
                                            {levelingAnalytics.days.map((d, idx) => {
                                                const hPct = Math.min(100, (d.afterPeak / maxScale) * 100);
                                                const beforePct = Math.min(100, (d.beforePeak / maxScale) * 100);
                                                const isOver = d.afterPeak > effectiveCeiling;
                                                const isSelected = selectedHistDayIdx === idx;
                                                const sumDisc = d.byDiscipline.reduce((a, b) => a + b.peak, 0);

                                                return (
                                                    <button
                                                        key={idx}
                                                        type="button"
                                                        onClick={() => setSelectedHistDayIdx(isSelected ? null : idx)}
                                                        className={`h-full flex flex-col justify-end items-center group relative rounded-xl px-0.5 transition-all ${
                                                            isSelected ? 'bg-cyan-500/15 ring-1 ring-cyan-400/50' : 'hover:bg-white/[0.03]'
                                                        }`}
                                                        title={`${d.label} : ${d.afterPeak} pers. (avant : ${d.beforePeak}p) — Cliquer pour voir les tâches`}
                                                    >
                                                        <span
                                                            className={`text-[10px] font-mono font-black mb-1 ${
                                                                isOver ? 'text-red-400' : d.afterPeak > 0 ? 'text-slate-200' : 'text-slate-600'
                                                            }`}
                                                        >
                                                            {d.afterPeak > 0 ? `${d.afterPeak}p` : '—'}
                                                        </span>

                                                        <div className="w-full max-w-[44px] h-[82%] flex items-end justify-center relative">
                                                            {d.beforePeak > d.afterPeak && (
                                                                <div
                                                                    style={{ height: `${beforePct}%` }}
                                                                    className="absolute bottom-0 w-full rounded-t-lg border-2 border-dashed border-amber-400/60 bg-amber-500/5 pointer-events-none"
                                                                />
                                                            )}
                                                            <div
                                                                style={{ height: `${hPct}%` }}
                                                                className={`w-full rounded-t-lg overflow-hidden flex flex-col-reverse transition-all duration-300 ${
                                                                    isOver ? 'ring-1 ring-red-400 shadow-[0_0_16px_rgba(239,68,68,0.35)]' : ''
                                                                }`}
                                                            >
                                                                {sumDisc > 0 && d.afterPeak > 0 ? (
                                                                    d.byDiscipline.map(seg =>
                                                                        seg.peak > 0 ? (
                                                                            <div
                                                                                key={seg.discipline}
                                                                                style={{
                                                                                    height: `${(seg.peak / sumDisc) * 100}%`,
                                                                                    backgroundColor: isOver ? '#ef4444' : seg.color,
                                                                                }}
                                                                                className="w-full"
                                                                            />
                                                                        ) : null
                                                                    )
                                                                ) : d.afterPeak > 0 ? (
                                                                    <div
                                                                        className="w-full h-full"
                                                                        style={{ backgroundColor: isOver ? '#ef4444' : '#10b981' }}
                                                                    />
                                                                ) : null}
                                                            </div>
                                                        </div>

                                                        <span className="mt-1.5 text-[9px] font-mono font-bold text-slate-400 truncate max-w-full">
                                                            {d.label.split(' ')[1] || d.label}
                                                        </span>
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    </div>
                                );
                            })()}
                        </div>

                        {/* Bottom Drill-Down: Selected Day Tasks OR Shifted Tasks Plan */}
                        <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar grid grid-cols-1 lg:grid-cols-2 gap-3">
                            {/* Left: Selected Day Breakdown */}
                            <div className="rounded-2xl border border-white/[0.08] bg-[#060b18] p-4 space-y-2.5">
                                <div className="flex items-center justify-between">
                                    <h5 className="text-xs font-black uppercase tracking-wider text-cyan-300">
                                        {selectedHistDayIdx !== null && levelingAnalytics.days[selectedHistDayIdx]
                                            ? `🔍 Tâches actives le ${levelingAnalytics.days[selectedHistDayIdx].label} (${levelingAnalytics.days[selectedHistDayIdx].activeTasksOnDay.length})`
                                            : '🔍 Détail par Jour'}
                                    </h5>
                                    {selectedHistDayIdx !== null && (
                                        <button
                                            type="button"
                                            onClick={() => setSelectedHistDayIdx(null)}
                                            className="text-[10px] text-slate-400 hover:text-white"
                                        >
                                            ✕ Fermer
                                        </button>
                                    )}
                                </div>

                                {selectedHistDayIdx === null || !levelingAnalytics.days[selectedHistDayIdx] ? (
                                    <p className="text-xs text-slate-400 py-6 text-center">
                                        Cliquez sur une barre de l&apos;histogramme ci-dessus pour inspecter les tâches responsables du pic ce jour-là.
                                    </p>
                                ) : (
                                    <div className="space-y-1.5 max-h-56 overflow-y-auto custom-scrollbar pr-1">
                                        {levelingAnalytics.days[selectedHistDayIdx].activeTasksOnDay.map(item => (
                                            <div
                                                key={item.task.id}
                                                className="px-3 py-2 rounded-xl bg-white/[0.03] border border-white/[0.07] flex items-center justify-between gap-2 text-xs"
                                            >
                                                <div className="min-w-0">
                                                    <p className="font-bold text-white truncate">{item.task.title}</p>
                                                    <p className="text-[10px] text-slate-400">
                                                        {item.task.discipline} · {fmtDT(item.startMs)} → {fmtDT(item.endMs)}
                                                    </p>
                                                </div>
                                                <div className="text-right shrink-0 font-mono text-[10px]">
                                                    <span className="font-black text-cyan-300">{item.task.manpower}p</span>
                                                    <span className="block text-[9px] text-slate-400">
                                                        {item.floatH <= 0.5 ? 'CRIT' : `Marge +${item.floatH.toFixed(0)}h`}
                                                    </span>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>

                            {/* Right: Simulated Leveling Shifts Plan */}
                            <div className="rounded-2xl border border-white/[0.08] bg-[#060b18] p-4 space-y-2.5">
                                <h5 className="text-xs font-black uppercase tracking-wider text-emerald-300">
                                    ⚡ Plan de Lissage Simulé ({levelingAnalytics.shiftedSummary.length} tâche(s) décalée(s))
                                </h5>
                                {levelingAnalytics.shiftedSummary.length === 0 ? (
                                    <p className="text-xs text-slate-400 py-6 text-center">
                                        Réglez votre plafond cible puis cliquez sur <strong className="text-emerald-300">⚡ Lisser sans retarder l&apos;arrêt</strong> pour optimiser automatiquement les tâches non-critiques dans leur marge.
                                    </p>
                                ) : (
                                    <div className="space-y-1.5 max-h-56 overflow-y-auto custom-scrollbar pr-1">
                                        {levelingAnalytics.shiftedSummary.map(st => (
                                            <div
                                                key={st.taskId}
                                                className="px-3 py-2 rounded-xl bg-emerald-500/[0.07] border border-emerald-500/25 flex items-center justify-between gap-2 text-xs"
                                            >
                                                <div className="min-w-0">
                                                    <p className="font-bold text-white truncate">{st.title}</p>
                                                    <p className="text-[10px] font-mono text-slate-300">
                                                        {st.oldWindow} <span className="text-emerald-400">→ {st.newWindow}</span>
                                                    </p>
                                                </div>
                                                <span className="px-2 py-0.5 rounded-md bg-emerald-500/20 text-emerald-300 font-mono text-[10px] font-black shrink-0">
                                                    +{st.shiftHours}h
                                                </span>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
};
