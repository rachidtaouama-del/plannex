import React, { useState, useEffect, useMemo } from 'react';
import type { SchedulingTaskData, ShutdownParams } from '../types';
import { TeamTasksModal } from './TeamTasksModal';
import { SchedulingModal } from './SchedulingModal';

interface LiveSchedulingModalProps {
    isOpen: boolean;
    onClose: () => void;
    tasksToEditIds: number[];
    allTasks: SchedulingTaskData[];
    onSave: (updatedTasks: SchedulingTaskData[]) => void;
    scheduledTasks: SchedulingTaskData[];
    shutdownParams: ShutdownParams;
    dailyDurationLimit: number;
    shiftStartTime?: string;
    lastTasksByTeam: Map<string, SchedulingTaskData>;
    disciplineColors: Map<string, string>;
    setDisciplineColors: React.Dispatch<React.SetStateAction<Map<string, string>>>;
    timelineOptions: { unit: 'Heures' | 'Jours'; interval: number };
    setTimelineOptions: React.Dispatch<React.SetStateAction<{ unit: 'Heures' | 'Jours'; interval: number }>>;
    familyOrder: string[];
    setFamilyOrder: React.Dispatch<React.SetStateAction<string[]>>;
    autoStartDate?: string | null;
    availableTags?: string[];
    onApplyScheduling?: (selectedIds: number[], constraints: any) => void;
}

type GroupMode = 'discipline' | 'equipment' | 'family' | 'chrono';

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

const stripDisciplinePrefix = (raw: string, disc: string) => {
    const t = String(raw || '').trim();
    const d = String(disc || '').trim();
    if (d && t.toLowerCase().startsWith(d.toLowerCase() + ' ')) {
        return t.slice(d.length).trim() || t;
    }
    return t;
};

const getCleanTeamBadge = (t: SchedulingTaskData): string => {
    const disc = String(t.DISCIPLINE || '').trim();
    if (Array.isArray(t.shiftAssignments) && t.shiftAssignments.length > 0) {
        const uniq = Array.from(
            new Set(t.shiftAssignments.map(s => stripDisciplinePrefix(s.teamType || '', disc)).filter(Boolean))
        );
        if (uniq.length > 0) return uniq.join('/');
    }
    if (t["TYPE D'EQUIPE"]) return stripDisciplinePrefix(String(t["TYPE D'EQUIPE"]), disc);
    return '';
};

const fmtShortDT = (d: Date) =>
    d.toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

function computeSweepPeak(shifts: { startMs: number; endMs: number; mp: number }[], clipS?: number, clipE?: number): number {
    const evs: { t: number; type: 's' | 'e'; mp: number }[] = [];
    shifts.forEach(s => {
        const a = clipS !== undefined ? Math.max(s.startMs, clipS) : s.startMs;
        const b = clipE !== undefined ? Math.min(s.endMs, clipE) : s.endMs;
        if (a < b && s.mp > 0) {
            evs.push({ t: a, type: 's', mp: s.mp });
            evs.push({ t: b, type: 'e', mp: s.mp });
        }
    });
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

export const LiveSchedulingModal: React.FC<LiveSchedulingModalProps> = ({
    isOpen,
    onClose,
    allTasks,
    onSave,
    shutdownParams,
    dailyDurationLimit,
    shiftStartTime = '07:00',
    lastTasksByTeam,
    disciplineColors,
    autoStartDate,
    availableTags = [],
}) => {
    const [localTasks, setLocalTasks] = useState<SchedulingTaskData[]>([]);
    const [selectedIds, setSelectedIds] = useState<number[]>([]);
    const [searchTerm, setSearchTerm] = useState('');
    const [filterDiscipline, setFilterDiscipline] = useState('ALL');
    const [filterEquipement, setFilterEquipement] = useState('ALL');
    const [filterFamille, setFilterFamille] = useState('ALL');
    const [filterStatus, setFilterStatus] = useState<'all' | 'unscheduled' | 'scheduled'>('unscheduled');
    const [isFilterOpen, setIsFilterOpen] = useState(false);

    // Full-Overview Gantt Controls
    const [groupMode, setGroupMode] = useState<GroupMode>('discipline');
    const [ganttZoomPct, setGanttZoomPct] = useState<number>(100); // 100 = Fit full shutdown!
    const [showDependencies, setShowDependencies] = useState<boolean>(true);
    const [isGanttFullWidth, setIsGanttFullWidth] = useState<boolean>(false);
    const [focusedTaskId, setFocusedTaskId] = useState<number | null>(null);
    const [hoveredBarTask, setHoveredBarTask] = useState<{ task: SchedulingTaskData; x: number; y: number } | null>(null);

    const [isAssistantOpen, setIsAssistantOpen] = useState(false);
    const [viewingTeamData, setViewingTeamData] = useState<{ name: string; tasks: SchedulingTaskData[] } | null>(null);
    const [notification, setNotification] = useState<{ msg: string; type: 'success' | 'error' } | null>(null);

    // Sync localTasks on modal open
    useEffect(() => {
        if (!isOpen) return;
        const cloned = allTasks.map(t => ({
            ...t,
            'START DATE': t['START DATE'] ? new Date(t['START DATE']) : null,
            'END DATE': t['END DATE'] ? new Date(t['END DATE']) : null,
        }));
        setLocalTasks(cloned);
        const hasUnsched = cloned.some(t => !(t.isScheduled && t['START DATE'] && t['END DATE']));
        setFilterStatus(hasUnsched ? 'unscheduled' : 'all');
        setSelectedIds([]);
        setFocusedTaskId(null);
    }, [isOpen, allTasks]);

    const disciplines = useMemo(
        () => Array.from(new Set(localTasks.map(t => t.DISCIPLINE || 'Autre'))).sort(naturalCompare),
        [localTasks]
    );
    const equipments = useMemo(
        () => Array.from(new Set(localTasks.map(t => t['Nom Equipement'] || 'Non spécifié'))).sort(naturalCompare),
        [localTasks]
    );
    const families = useMemo(
        () => Array.from(new Set(localTasks.map(t => t.FAMILLE || 'Sans Famille'))).sort(naturalCompare),
        [localTasks]
    );

    const discColorMap = useMemo(() => {
        const m: Record<string, string> = {};
        disciplines.forEach((d, idx) => {
            m[d] = disciplineColors.get(d) || DISC_PALETTE[idx % DISC_PALETTE.length];
        });
        return m;
    }, [disciplines, disciplineColors]);

    const localScheduledTasks = useMemo(
        () => localTasks.filter(t => t.isScheduled && t['START DATE'] && t['END DATE']),
        [localTasks]
    );
    const unscheduledCount = localTasks.length - localScheduledTasks.length;

    // Filtered tasks for Left Queue
    const filteredQueueTasks = useMemo(() => {
        const q = searchTerm.trim().toLowerCase();
        return localTasks.filter(t => {
            const isSched = Boolean(t.isScheduled && t['START DATE'] && t['END DATE']);
            if (filterStatus === 'unscheduled' && isSched) return false;
            if (filterStatus === 'scheduled' && !isSched) return false;
            if (filterDiscipline !== 'ALL' && (t.DISCIPLINE || 'Autre') !== filterDiscipline) return false;
            if (filterEquipement !== 'ALL' && (t['Nom Equipement'] || 'Non spécifié') !== filterEquipement) return false;
            if (filterFamille !== 'ALL' && (t.FAMILLE || 'Sans Famille') !== filterFamille) return false;
            if (
                q &&
                !String(t['GLOBAL TASKS'] || '').toLowerCase().includes(q) &&
                !String(t.OT || '').toLowerCase().includes(q) &&
                !String(t.DISCIPLINE || '').toLowerCase().includes(q) &&
                !String(t['Nom Equipement'] || '').toLowerCase().includes(q)
            ) {
                return false;
            }
            return true;
        });
    }, [localTasks, filterStatus, filterDiscipline, filterEquipement, filterFamille, searchTerm]);

    // ── FULL-OVERVIEW TIMELINE & DAILY SIMULTANEOUS PEAK ENGINE ──────────────
    const timeline = useMemo(() => {
        const shifts: { startMs: number; endMs: number; mp: number }[] = [];
        localScheduledTasks.forEach(t => {
            if (Array.isArray(t.shiftAssignments) && t.shiftAssignments.length > 0) {
                t.shiftAssignments.forEach(s => {
                    const a = new Date(s.startTime).getTime();
                    const b = new Date(s.endTime).getTime();
                    if (!isNaN(a) && !isNaN(b) && b > a) shifts.push({ startMs: a, endMs: b, mp: s.manpower || t.EFFECTIF || 1 });
                });
            } else if (t['START DATE'] && t['END DATE']) {
                const a = new Date(t['START DATE']).getTime();
                const b = new Date(t['END DATE']).getTime();
                if (!isNaN(a) && !isNaN(b) && b > a) shifts.push({ startMs: a, endMs: b, mp: t.EFFECTIF || 1 });
            }
        });

        const taskStarts = localScheduledTasks.map(t => new Date(t['START DATE']!).getTime()).filter(x => !isNaN(x));
        const taskEnds = localScheduledTasks.map(t => new Date(t['END DATE']!).getTime()).filter(x => !isNaN(x));
        const pStart = shutdownParams?.shutdownStart ? new Date(shutdownParams.shutdownStart).getTime() : NaN;
        const pEnd = shutdownParams?.shutdownEnd ? new Date(shutdownParams.shutdownEnd).getTime() : NaN;

        const rawMin = taskStarts.length > 0 ? Math.min(...taskStarts) : !isNaN(pStart) ? pStart : Date.now();
        const rawMax = taskEnds.length > 0 ? Math.max(...taskEnds) : !isNaN(pEnd) ? pEnd : rawMin + 86_400_000 * 7;

        const cursor = new Date(rawMin);
        cursor.setHours(0, 0, 0, 0);
        const days: { startMs: number; endMs: number; label: string; peak: number }[] = [];
        let guard = 0;
        while (cursor.getTime() < rawMax && guard < 60) {
            const ds = cursor.getTime();
            const de = ds + 86_400_000;
            days.push({
                startMs: ds,
                endMs: de,
                label: cursor.toLocaleDateString('fr-FR', { weekday: 'short', day: '2-digit', month: '2-digit' }),
                peak: computeSweepPeak(shifts, ds, de),
            });
            cursor.setDate(cursor.getDate() + 1);
            guard++;
        }
        if (days.length === 0) {
            const ds = cursor.getTime();
            days.push({
                startMs: ds,
                endMs: ds + 86_400_000,
                label: cursor.toLocaleDateString('fr-FR', { weekday: 'short', day: '2-digit', month: '2-digit' }),
                peak: 0,
            });
        }
        const minMs = days[0].startMs;
        const maxMs = days[days.length - 1].endMs;
        const globalPeak = Math.max(0, ...days.map(d => d.peak));

        return { minMs, maxMs, spanMs: Math.max(3_600_000, maxMs - minMs), days, globalPeak };
    }, [localScheduledTasks, shutdownParams]);

    // Grouped rows for the Gantt
    const ganttGroups = useMemo(() => {
        const sorted = [...localScheduledTasks].sort(
            (a, b) => new Date(a['START DATE']!).getTime() - new Date(b['START DATE']!).getTime()
        );
        if (groupMode === 'chrono') {
            return [{ key: 'Chronologie Globale', color: '#06b6d4', tasks: sorted }];
        }
        const map = new Map<string, SchedulingTaskData[]>();
        sorted.forEach(t => {
            const k =
                groupMode === 'discipline'
                    ? t.DISCIPLINE || 'Autre'
                    : groupMode === 'equipment'
                      ? t['Nom Equipement'] || 'Non spécifié'
                      : t.FAMILLE || 'Sans Famille';
            if (!map.has(k)) map.set(k, []);
            map.get(k)!.push(t);
        });
        return Array.from(map.entries())
            .sort((a, b) => naturalCompare(a[0], b[0]))
            .map(([key, list], idx) => ({
                key,
                color: groupMode === 'discipline' ? discColorMap[key] || DISC_PALETTE[idx % DISC_PALETTE.length] : DISC_PALETTE[idx % DISC_PALETTE.length],
                tasks: list,
            }));
    }, [localScheduledTasks, groupMode, discColorMap]);

    // Row index map for crisp SVG dependency lines
    const ROW_H = 44;
    const GROUP_H = 32;
    const taskRowGeometry = useMemo(() => {
        const map = new Map<number, { yCenter: number; leftPct: number; rightPct: number; color: string }>();
        let cursorY = 0;
        ganttGroups.forEach(g => {
            cursorY += GROUP_H;
            g.tasks.forEach(t => {
                const sMs = new Date(t['START DATE']!).getTime();
                const eMs = new Date(t['END DATE']!).getTime();
                const leftPct = Math.max(0, Math.min(100, ((sMs - timeline.minMs) / timeline.spanMs) * 100));
                const rightPct = Math.max(leftPct + 0.5, Math.min(100, ((eMs - timeline.minMs) / timeline.spanMs) * 100));
                map.set(t.id, {
                    yCenter: cursorY + ROW_H / 2,
                    leftPct,
                    rightPct,
                    color: discColorMap[t.DISCIPLINE || 'Autre'] || '#3b82f6',
                });
                cursorY += ROW_H;
            });
        });
        return { map, totalHeight: Math.max(200, cursorY) };
    }, [ganttGroups, timeline, discColorMap]);

    // Apply scheduling from Assistant
    const handleApplyFromAssistant = (constraints: {
        teamAssignments: Record<string, string>;
        maxHours: number;
        startDate: string;
        predecessorIds: number[];
        relation: 'FS' | 'SS';
        isCritical: boolean;
        teamTags: Record<string, string[]>;
    }) => {
        const selectedTasksToSchedule = localTasks.filter(t => selectedIds.includes(t.id));
        if (selectedTasksToSchedule.length === 0) return;

        const tasksCopy: SchedulingTaskData[] = JSON.parse(JSON.stringify(localTasks)).map((t: any) => ({
            ...t,
            'START DATE': t['START DATE'] ? new Date(t['START DATE']) : null,
            'END DATE': t['END DATE'] ? new Date(t['END DATE']) : null,
        }));

        const operationStartTime = new Date(constraints.startDate);
        const tasksToScheduleIds = new Set(selectedIds);
        const sortedSelected = tasksCopy
            .filter(t => tasksToScheduleIds.has(t.id))
            .sort((a, b) => (a.sequenceOrder ?? a.id) - (b.sequenceOrder ?? b.id));

        const newTeamCounters: Record<string, number> = {};
        const teamAssignmentsByName: Record<string, { name: string; number: number }> = {};
        Object.keys(constraints.teamAssignments).forEach(discipline => {
            const assignment = constraints.teamAssignments[discipline];
            if (assignment === 'Nouvelle Équipe') {
                if (!newTeamCounters[discipline]) {
                    const existingNumbers = new Set(
                        tasksCopy
                            .filter(t => t.isScheduled && t.DISCIPLINE === discipline && t['EQUIPE NUMBER'] != null)
                            .map(t => t['EQUIPE NUMBER']!)
                    );
                    let num = 1;
                    while (existingNumbers.has(num)) num++;
                    newTeamCounters[discipline] = num;
                }
                teamAssignmentsByName[discipline] = {
                    name: `${discipline} EQ${newTeamCounters[discipline]}`,
                    number: newTeamCounters[discipline],
                };
            } else {
                const num = parseInt(assignment.replace(/[^0-9]/g, ''), 10);
                teamAssignmentsByName[discipline] = { name: assignment, number: num };
            }
        });

        let sequentialCursor = new Date(operationStartTime);
        sortedSelected.forEach(task => {
            const discipline = task.DISCIPLINE;
            if (!teamAssignmentsByName[discipline]) return;
            const taskPreds = task.predecessor || [];
            let maxInternalPredEndTime = new Date(0);
            if (constraints.relation === 'FS') {
                taskPreds.forEach(predId => {
                    if (tasksToScheduleIds.has(predId)) {
                        const predTask = tasksCopy.find(t => t.id === predId);
                        if (predTask && predTask['END DATE'] && new Date(predTask['END DATE']).getTime() > maxInternalPredEndTime.getTime()) {
                            maxInternalPredEndTime = new Date(predTask['END DATE']);
                        }
                    }
                });
            }
            const taskStartMs =
                constraints.relation === 'SS'
                    ? Math.max(operationStartTime.getTime(), maxInternalPredEndTime.getTime())
                    : Math.max(sequentialCursor.getTime(), maxInternalPredEndTime.getTime());
            const startObj = new Date(taskStartMs);
            const endObj = new Date(taskStartMs + task.DUREE * 3_600_000);
            const idx = tasksCopy.findIndex(t => t.id === task.id);
            if (idx !== -1) {
                const { name, number } = teamAssignmentsByName[discipline];
                tasksCopy[idx] = {
                    ...tasksCopy[idx],
                    isScheduled: true,
                    'START DATE': startObj,
                    'END DATE': endObj,
                    'MAX HOUR': constraints.maxHours,
                    predecessor: [...new Set([...(tasksCopy[idx].predecessor || []), ...constraints.predecessorIds])],
                    "TYPE D'EQUIPE": name,
                    'EQUIPE NUMBER': number,
                    isKeyEvent: constraints.isCritical,
                };
            }
            if (constraints.relation === 'FS') sequentialCursor = endObj;
        });

        setLocalTasks(tasksCopy);
        setSelectedIds([]);
        setIsAssistantOpen(false);
        setNotification({ msg: `${selectedIds.length} tâche(s) ordonnancée(s) en direct.`, type: 'success' });
        setTimeout(() => setNotification(null), 3000);
    };

    const handleSave = () => {
        onSave(localTasks);
        setNotification({ msg: 'Planification enregistrée avec succès.', type: 'success' });
        setTimeout(() => setNotification(null), 2500);
    };

    const toggleSelect = (id: number) =>
        setSelectedIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));

    const allFilteredSelected =
        filteredQueueTasks.length > 0 && filteredQueueTasks.every(t => selectedIds.includes(t.id));

    const toggleSelectAll = () => {
        if (allFilteredSelected) {
            setSelectedIds(prev => prev.filter(id => !filteredQueueTasks.some(t => t.id === id)));
        } else {
            setSelectedIds(prev => Array.from(new Set([...prev, ...filteredQueueTasks.map(t => t.id)])));
        }
    };

    const selectedDuration = useMemo(
        () => localTasks.filter(t => selectedIds.includes(t.id)).reduce((s, t) => s + (t.DUREE || 0), 0),
        [localTasks, selectedIds]
    );

    if (!isOpen) return null;

    const selectedForAssistant = localTasks.filter(t => selectedIds.includes(t.id));
    const progressPct = localTasks.length > 0 ? Math.round((localScheduledTasks.length / localTasks.length) * 100) : 0;

    return (
        <div className="fixed inset-0 z-[70] bg-[#060911] text-slate-100 flex flex-col overflow-hidden">
            {/* ── UNIFIED DARK OBSIDIAN TACTICAL TOP HEADER ─────────────────── */}
            <header className="px-5 py-3 bg-[#0b1120] border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-4 shrink-0">
                <div className="flex items-center gap-4">
                    <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-indigo-500 to-cyan-500 flex items-center justify-center shadow-lg shadow-indigo-500/25 text-base">
                        ⚡
                    </div>
                    <div>
                        <p className="text-[9px] font-black uppercase tracking-[0.25em] text-cyan-400">
                            Ordonnancement Temps Réel
                        </p>
                        <h1 className="text-sm sm:text-base font-black text-white uppercase tracking-tight">
                            Live Scheduling — Vue Globale (Full Overview)
                        </h1>
                    </div>

                    <div className="hidden lg:flex items-center gap-2 ml-2 pl-4 border-l border-white/10 text-[11px] font-mono">
                        <span className="px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 font-black">
                            {localScheduledTasks.length}/{localTasks.length} planifiées ({progressPct}%)
                        </span>
                        <span className="px-2.5 py-1 rounded-lg bg-violet-500/15 border border-violet-500/30 text-violet-200 font-black">
                            Pic : {timeline.globalPeak} pers.
                        </span>
                        <span className="px-2.5 py-1 rounded-lg bg-white/[0.04] border border-white/10 text-slate-300 font-bold">
                            📅 {timeline.days[0]?.label} → {timeline.days[timeline.days.length - 1]?.label}
                        </span>
                    </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                    <button
                        type="button"
                        onClick={() => setIsGanttFullWidth(v => !v)}
                        className={`px-3 py-2 rounded-xl text-xs font-black border transition-all ${
                            isGanttFullWidth
                                ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-200'
                                : 'bg-white/[0.04] hover:bg-white/[0.10] border-white/10 text-slate-300 hover:text-white'
                        }`}
                        title="Masquer ou afficher le panneau de gauche pour une vue 100% Gantt"
                    >
                        {isGanttFullWidth ? '◧ Afficher File' : '⛶ Gantt Plein Écran'}
                    </button>

                    <button
                        type="button"
                        onClick={() => setIsAssistantOpen(true)}
                        disabled={selectedIds.length === 0}
                        className="px-4 py-2 rounded-xl bg-gradient-to-r from-indigo-500 to-cyan-500 hover:from-indigo-400 hover:to-cyan-400 disabled:from-slate-800 disabled:to-slate-800 disabled:opacity-35 text-slate-950 disabled:text-slate-400 text-xs font-black transition-all shadow-lg"
                    >
                        ⚡ Assistant ({selectedIds.length})
                    </button>

                    <button
                        type="button"
                        onClick={handleSave}
                        className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-black transition-all shadow-lg shadow-emerald-500/20"
                    >
                        ✓ Sauvegarder
                    </button>

                    <button
                        type="button"
                        onClick={onClose}
                        className="w-9 h-9 rounded-xl bg-white/[0.05] hover:bg-red-500/25 border border-white/10 hover:border-red-400/40 text-slate-300 hover:text-white text-xs font-black flex items-center justify-center transition-all"
                        title="Fermer Live Scheduling"
                    >
                        ✕
                    </button>
                </div>
            </header>

            {/* ── MAIN SPLIT WORKSPACE ──────────────────────────────────────── */}
            <div className="flex-1 min-h-0 flex overflow-hidden">
                {/* LEFT PANEL: COMPACT SCHEDULING QUEUE */}
                {!isGanttFullWidth && (
                    <aside className="w-[360px] xl:w-[400px] shrink-0 bg-[#080d1a] border-r border-white/[0.08] flex flex-col min-h-0">
                        {/* Search + Status Pills + Filter Toggle */}
                        <div className="p-3.5 border-b border-white/[0.07] space-y-2.5 bg-[#0a1020]">
                            <div className="flex items-center gap-2">
                                <input
                                    type="search"
                                    value={searchTerm}
                                    onChange={e => setSearchTerm(e.target.value)}
                                    placeholder="Rechercher tâche, OT, équipement..."
                                    className="flex-1 bg-[#050914] border border-white/10 rounded-xl px-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400"
                                />
                                <button
                                    type="button"
                                    onClick={() => setIsFilterOpen(v => !v)}
                                    className={`px-2.5 py-2 rounded-xl border text-[11px] font-black transition-all ${
                                        isFilterOpen || filterDiscipline !== 'ALL' || filterEquipement !== 'ALL' || filterFamille !== 'ALL'
                                            ? 'bg-cyan-500/20 border-cyan-400/40 text-cyan-200'
                                            : 'bg-white/[0.04] border-white/10 text-slate-300 hover:text-white'
                                    }`}
                                    title="Filtres avancés"
                                >
                                    🎛️
                                </button>
                            </div>

                            {/* Status Switcher */}
                            <div className="grid grid-cols-3 gap-1 bg-black/40 p-1 rounded-xl border border-white/[0.06]">
                                {[
                                    { id: 'unscheduled' as const, label: `En attente (${unscheduledCount})` },
                                    { id: 'scheduled' as const, label: `Planifiées (${localScheduledTasks.length})` },
                                    { id: 'all' as const, label: `Toutes (${localTasks.length})` },
                                ].map(s => (
                                    <button
                                        key={s.id}
                                        type="button"
                                        onClick={() => setFilterStatus(s.id)}
                                        className={`py-1.5 rounded-lg text-[10px] font-black transition-all ${
                                            filterStatus === s.id
                                                ? 'bg-indigo-500 text-white shadow'
                                                : 'text-slate-400 hover:text-white'
                                        }`}
                                    >
                                        {s.label}
                                    </button>
                                ))}
                            </div>

                            {isFilterOpen && (
                                <div className="grid grid-cols-1 gap-2 pt-2 border-t border-white/[0.06]">
                                    <select
                                        value={filterDiscipline}
                                        onChange={e => setFilterDiscipline(e.target.value)}
                                        className="bg-[#050914] border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-slate-200"
                                    >
                                        <option value="ALL">Toutes les disciplines</option>
                                        {disciplines.map(d => (
                                            <option key={d} value={d}>{d}</option>
                                        ))}
                                    </select>
                                    <select
                                        value={filterEquipement}
                                        onChange={e => setFilterEquipement(e.target.value)}
                                        className="bg-[#050914] border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-slate-200"
                                    >
                                        <option value="ALL">Tous les équipements</option>
                                        {equipments.map(eq => (
                                            <option key={eq} value={eq}>{eq}</option>
                                        ))}
                                    </select>
                                    <select
                                        value={filterFamille}
                                        onChange={e => setFilterFamille(e.target.value)}
                                        className="bg-[#050914] border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-slate-200"
                                    >
                                        <option value="ALL">Toutes les familles</option>
                                        {families.map(f => (
                                            <option key={f} value={f}>{f}</option>
                                        ))}
                                    </select>
                                </div>
                            )}

                            <div className="flex items-center justify-between text-[10px] text-slate-400 pt-0.5">
                                <button
                                    type="button"
                                    onClick={toggleSelectAll}
                                    className="font-black text-cyan-300 hover:text-white"
                                >
                                    {allFilteredSelected ? 'Tout désélectionner' : `Tout sélectionner (${filteredQueueTasks.length})`}
                                </button>
                                <span>{filteredQueueTasks.length} résultat(s)</span>
                            </div>
                        </div>

                        {/* Queue List */}
                        <div className="flex-1 overflow-y-auto custom-scrollbar p-2.5 space-y-2">
                            {filteredQueueTasks.length === 0 ? (
                                <div className="py-12 text-center text-xs text-slate-500">
                                    {filterStatus === 'unscheduled'
                                        ? '✅ Toutes les tâches sont ordonnancées !'
                                        : 'Aucune tâche dans ce filtre.'}
                                </div>
                            ) : (
                                filteredQueueTasks.map(t => {
                                    const isSel = selectedIds.includes(t.id);
                                    const isSched = Boolean(t.isScheduled && t['START DATE'] && t['END DATE']);
                                    const clr = discColorMap[t.DISCIPLINE || 'Autre'] || '#3b82f6';
                                    return (
                                        <div
                                            key={t.id}
                                            onClick={() => toggleSelect(t.id)}
                                            className={`p-3 rounded-2xl border cursor-pointer transition-all space-y-1.5 ${
                                                isSel
                                                    ? 'bg-cyan-500/15 border-cyan-400/60 shadow-lg shadow-cyan-500/10'
                                                    : 'bg-white/[0.025] hover:bg-white/[0.05] border-white/[0.07]'
                                            }`}
                                        >
                                            <div className="flex items-start gap-2.5">
                                                <div
                                                    className={`w-4 h-4 mt-0.5 rounded border flex items-center justify-center shrink-0 ${
                                                        isSel ? 'bg-cyan-500 border-cyan-400' : 'border-white/25 bg-black/30'
                                                    }`}
                                                >
                                                    {isSel && (
                                                        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="4">
                                                            <path d="M5 13l4 4L19 7" />
                                                        </svg>
                                                    )}
                                                </div>
                                                <div className="min-w-0 flex-1">
                                                    <p className="text-xs font-black text-white leading-snug line-clamp-2">
                                                        {t['GLOBAL TASKS'] || `Tâche #${t.id}`}
                                                    </p>
                                                    <div className="flex items-center gap-1.5 mt-1 text-[10px] text-slate-400">
                                                        <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: clr }} />
                                                        <span className="font-bold text-slate-300 truncate">{t.DISCIPLINE}</span>
                                                        <span>·</span>
                                                        <span className="truncate">{t['Nom Equipement'] || '—'}</span>
                                                    </div>
                                                </div>
                                            </div>
                                            <div className="flex items-center justify-between pt-1.5 border-t border-white/[0.06] text-[10px] font-mono">
                                                <div className="flex items-center gap-2">
                                                    <span className="text-white font-black">{t.DUREE}h</span>
                                                    <span className="text-cyan-300 font-bold">{t.EFFECTIF} p.</span>
                                                    {t.mode === '24H' && (
                                                        <span className="px-1.5 py-0.5 rounded bg-violet-500/20 text-violet-200 text-[9px] font-black">
                                                            24H
                                                        </span>
                                                    )}
                                                </div>
                                                <span
                                                    className={`px-2 py-0.5 rounded-md text-[9px] font-sans font-black whitespace-nowrap ${
                                                        isSched
                                                            ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                                                            : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                                                    }`}
                                                >
                                                    {isSched ? 'Planifiée' : 'À planifier'}
                                                </span>
                                            </div>
                                        </div>
                                    );
                                })
                            )}
                        </div>

                        {/* Left Footer Selection Summary */}
                        <div className="p-3 border-t border-white/[0.08] bg-[#0a1020] flex items-center justify-between gap-2">
                            <div className="text-[11px] font-mono">
                                <span className="text-slate-400">Sélection : </span>
                                <strong className="text-cyan-300">{selectedIds.length}</strong>
                                <span className="text-slate-500"> · </span>
                                <strong className="text-white">{selectedDuration.toFixed(0)}h</strong>
                            </div>
                            <button
                                type="button"
                                onClick={() => setIsAssistantOpen(true)}
                                disabled={selectedIds.length === 0}
                                className="px-3.5 py-1.5 rounded-xl bg-indigo-500 hover:bg-indigo-400 disabled:opacity-30 text-white text-[11px] font-black transition-all"
                            >
                                ⚡ Ordonnancer ({selectedIds.length})
                            </button>
                        </div>
                    </aside>
                )}

                {/* RIGHT PANEL: DARK OBSIDIAN FULL-OVERVIEW GANTT */}
                <div className="flex-1 min-w-0 flex flex-col bg-[#060911] overflow-hidden">
                    {/* Dark Gantt Sub-Toolbar (NO MORE BLINDING WHITE BAR!) */}
                    <div className="px-4 py-2.5 bg-[#0a1020] border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-3 shrink-0">
                        <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[10px] font-black uppercase tracking-widest text-slate-400 mr-1">
                                Grouper par :
                            </span>
                            <div className="flex items-center bg-black/40 p-0.5 rounded-xl border border-white/10">
                                {[
                                    { id: 'discipline' as const, label: 'Discipline' },
                                    { id: 'equipment' as const, label: 'Équipement' },
                                    { id: 'family' as const, label: 'Famille' },
                                    { id: 'chrono' as const, label: 'Chrono' },
                                ].map(g => (
                                    <button
                                        key={g.id}
                                        type="button"
                                        onClick={() => setGroupMode(g.id)}
                                        className={`px-2.5 py-1 rounded-lg text-[11px] font-black transition-all ${
                                            groupMode === g.id ? 'bg-cyan-500 text-slate-950' : 'text-slate-400 hover:text-white'
                                        }`}
                                    >
                                        {g.label}
                                    </button>
                                ))}
                            </div>

                            <button
                                type="button"
                                onClick={() => setShowDependencies(v => !v)}
                                className={`px-2.5 py-1.5 rounded-xl text-[11px] font-black border transition-all ${
                                    showDependencies
                                        ? 'bg-indigo-500/20 border-indigo-400/50 text-indigo-200'
                                        : 'bg-white/[0.04] border-white/10 text-slate-400 hover:text-white'
                                }`}
                            >
                                🔗 Dépendances
                            </button>

                            {focusedTaskId !== null && (
                                <button
                                    type="button"
                                    onClick={() => setFocusedTaskId(null)}
                                    className="px-2.5 py-1.5 rounded-xl text-[11px] font-black bg-cyan-500/20 border border-cyan-400/40 text-cyan-200"
                                >
                                    ↺ Effacer focus
                                </button>
                            )}
                        </div>

                        {/* Clean Zoom Controls */}
                        <div className="flex items-center gap-1 bg-black/40 p-0.5 rounded-xl border border-white/10">
                            {[
                                { pct: 100, label: '⊡ Vue Complète' },
                                { pct: 150, label: '150%' },
                                { pct: 220, label: '220%' },
                                { pct: 300, label: '300%' },
                            ].map(z => (
                                <button
                                    key={z.pct}
                                    type="button"
                                    onClick={() => setGanttZoomPct(z.pct)}
                                    className={`px-2.5 py-1 rounded-lg text-[10px] font-black transition-all ${
                                        ganttZoomPct === z.pct
                                            ? 'bg-emerald-500 text-slate-950'
                                            : 'text-slate-400 hover:text-white'
                                    }`}
                                >
                                    {z.label}
                                </button>
                            ))}
                        </div>
                    </div>

                    {/* Gantt Scrollable Canvas */}
                    {localScheduledTasks.length === 0 ? (
                        <div className="flex-1 flex flex-col items-center justify-center text-center p-10">
                            <p className="text-3xl mb-2">📊</p>
                            <h3 className="text-base font-black text-white">Aucune tâche ordonnancée</h3>
                            <p className="text-xs text-slate-400 mt-1">
                                Sélectionnez une ou plusieurs tâches à gauche puis cliquez sur ⚡ Assistant pour les voir apparaître ici en temps réel.
                            </p>
                        </div>
                    ) : (
                        <div className="flex-1 overflow-auto custom-scrollbar relative">
                            <div style={{ minWidth: ganttZoomPct === 100 ? '100%' : `${ganttZoomPct}%` }} className="flex flex-col">
                                {/* STICKY DAY-BY-DAY HEADER WITH DAILY SIMULTANEOUS PEAK */}
                                <div className="sticky top-0 z-30 flex bg-[#0b1224] border-b border-white/10 shadow-lg">
                                    <div className="w-[270px] xl:w-[310px] shrink-0 px-4 py-2.5 border-r border-white/10 flex items-center justify-between bg-[#0b1224] sticky left-0 z-40">
                                        <span className="text-[10px] font-black uppercase tracking-widest text-slate-400">
                                            Interventions ({localScheduledTasks.length})
                                        </span>
                                        <span className="text-[9px] font-mono text-slate-500">Pic / jour</span>
                                    </div>
                                    <div className="flex-1 grid" style={{ gridTemplateColumns: `repeat(${timeline.days.length}, minmax(0, 1fr))` }}>
                                        {timeline.days.map(d => {
                                            const isPeakDay = d.peak > 0 && d.peak >= timeline.globalPeak * 0.85;
                                            return (
                                                <div
                                                    key={d.startMs}
                                                    className="px-1 py-2 border-r border-white/[0.05] text-center flex flex-col items-center justify-center gap-1"
                                                >
                                                    <span className="text-[10px] font-black text-slate-200 truncate w-full">
                                                        {d.label}
                                                    </span>
                                                    <span
                                                        className={`text-[9px] font-mono font-black px-1.5 py-0.5 rounded ${
                                                            d.peak === 0
                                                                ? 'text-slate-600'
                                                                : isPeakDay
                                                                  ? 'bg-red-500/20 text-red-300 border border-red-500/35'
                                                                  : 'bg-cyan-500/15 text-cyan-300'
                                                        }`}
                                                    >
                                                        {d.peak}p
                                                    </span>
                                                </div>
                                            );
                                        })}
                                    </div>
                                </div>

                                {/* GANTT ROWS + SVG DEPENDENCY OVERLAY */}
                                <div className="relative flex">
                                    {/* Left Sticky Task Labels Column (ZERO BRIGHT WHITE CHECKBOXES!) */}
                                    <div className="w-[270px] xl:w-[310px] shrink-0 sticky left-0 z-20 bg-[#080d1a] border-r border-white/10">
                                        {ganttGroups.map(grp => (
                                            <React.Fragment key={`lbl-${grp.key}`}>
                                                <div
                                                    style={{ height: `${GROUP_H}px` }}
                                                    className="px-4 flex items-center justify-between bg-[#0d152a] border-b border-white/[0.07]"
                                                >
                                                    <div className="flex items-center gap-2 min-w-0">
                                                        <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: grp.color }} />
                                                        <span className="text-[11px] font-black uppercase tracking-wider text-white truncate">
                                                            {grp.key}
                                                        </span>
                                                    </div>
                                                    <span className="text-[10px] font-mono font-black text-slate-400 shrink-0">
                                                        {grp.tasks.length}
                                                    </span>
                                                </div>
                                                {grp.tasks.map(t => {
                                                    const clr = discColorMap[t.DISCIPLINE || 'Autre'] || '#3b82f6';
                                                    const isFoc = focusedTaskId === t.id;
                                                    return (
                                                        <div
                                                            key={`t-lbl-${t.id}`}
                                                            onClick={() => setFocusedTaskId(prev => (prev === t.id ? null : t.id))}
                                                            style={{ height: `${ROW_H}px` }}
                                                            className={`px-4 flex items-center gap-2.5 border-b border-white/[0.04] cursor-pointer transition-colors ${
                                                                isFoc ? 'bg-cyan-500/15' : 'hover:bg-white/[0.04]'
                                                            }`}
                                                        >
                                                            <span
                                                                className="w-2 h-2 rounded-full shrink-0"
                                                                style={{ backgroundColor: clr }}
                                                            />
                                                            <div className="min-w-0 flex-1">
                                                                <p className="text-[11px] font-bold text-slate-100 truncate" title={t['GLOBAL TASKS']}>
                                                                    {t['GLOBAL TASKS']}
                                                                </p>
                                                                <div className="flex items-center gap-2 text-[9px] text-slate-400 font-mono">
                                                                    <span className="truncate">{t['Nom Equipement'] || t.DISCIPLINE}</span>
                                                                    <span>·</span>
                                                                    <span className="text-cyan-300 font-bold">{t.EFFECTIF}p</span>
                                                                    {t.isKeyEvent && <span className="text-amber-400 font-black">★</span>}
                                                                </div>
                                                            </div>
                                                        </div>
                                                    );
                                                })}
                                            </React.Fragment>
                                        ))}
                                    </div>

                                    {/* Right Timeline Bars Area */}
                                    <div className="flex-1 relative" style={{ height: `${taskRowGeometry.totalHeight}px` }}>
                                        {/* Day Vertical Gridlines */}
                                        <div
                                            className="absolute inset-0 grid pointer-events-none"
                                            style={{ gridTemplateColumns: `repeat(${timeline.days.length}, minmax(0, 1fr))` }}
                                        >
                                            {timeline.days.map(d => (
                                                <div key={`grid-${d.startMs}`} className="border-r border-white/[0.04]" />
                                            ))}
                                        </div>

                                        {/* Dependency Connectors SVG */}
                                        {showDependencies && (
                                            <svg
                                                className="absolute inset-0 w-full h-full pointer-events-none z-10"
                                                viewBox={`0 0 1000 ${taskRowGeometry.totalHeight}`}
                                                preserveAspectRatio="none"
                                            >
                                                {localScheduledTasks.flatMap(t =>
                                                    (t.predecessor || []).map(pid => {
                                                        const pGeom = taskRowGeometry.map.get(pid);
                                                        const sGeom = taskRowGeometry.map.get(t.id);
                                                        if (!pGeom || !sGeom) return null;
                                                        const isHighlighted = focusedTaskId === t.id || focusedTaskId === pid;
                                                        const x1 = pGeom.rightPct * 10;
                                                        const y1 = pGeom.yCenter;
                                                        const x2 = sGeom.leftPct * 10;
                                                        const y2 = sGeom.yCenter;
                                                        const midX = x1 + Math.max(8, (x2 - x1) / 2);
                                                        return (
                                                            <path
                                                                key={`dep-${pid}-${t.id}`}
                                                                d={`M ${x1} ${y1} L ${midX} ${y1} L ${midX} ${y2} L ${x2} ${y2}`}
                                                                fill="none"
                                                                stroke={isHighlighted ? '#22d3ee' : pGeom.color}
                                                                strokeWidth={isHighlighted ? 2.4 : 1.3}
                                                                strokeOpacity={focusedTaskId !== null ? (isHighlighted ? 0.95 : 0.12) : 0.45}
                                                            />
                                                        );
                                                    })
                                                )}
                                            </svg>
                                        )}

                                        {/* Group Separators & Rich Task Bars */}
                                        {ganttGroups.map(grp => (
                                            <React.Fragment key={`bars-${grp.key}`}>
                                                <div
                                                    style={{ height: `${GROUP_H}px` }}
                                                    className="bg-[#0d152a]/70 border-b border-white/[0.07]"
                                                />
                                                {grp.tasks.map(t => {
                                                    const geom = taskRowGeometry.map.get(t.id);
                                                    if (!geom) return null;
                                                    const widthPct = Math.max(1.2, geom.rightPct - geom.leftPct);
                                                    const teamBadge = getCleanTeamBadge(t);
                                                    const barLabel = `${teamBadge ? `${teamBadge} · ` : ''}${t.DUREE}h`;
                                                    const isWideEnough = widthPct >= 7;
                                                    const isFoc = focusedTaskId === t.id;
                                                    const isDimmed =
                                                        focusedTaskId !== null &&
                                                        !isFoc &&
                                                        !(t.predecessor || []).includes(focusedTaskId) &&
                                                        !(localScheduledTasks.find(x => x.id === focusedTaskId)?.predecessor || []).includes(t.id);

                                                    return (
                                                        <div
                                                            key={`bar-row-${t.id}`}
                                                            style={{ height: `${ROW_H}px` }}
                                                            className="relative border-b border-white/[0.04]"
                                                        >
                                                            <div
                                                                onClick={() => setFocusedTaskId(prev => (prev === t.id ? null : t.id))}
                                                                onMouseEnter={e => setHoveredBarTask({ task: t, x: e.clientX, y: e.clientY })}
                                                                onMouseMove={e => setHoveredBarTask({ task: t, x: e.clientX, y: e.clientY })}
                                                                onMouseLeave={() => setHoveredBarTask(null)}
                                                                style={{
                                                                    left: `${geom.leftPct}%`,
                                                                    width: `${widthPct}%`,
                                                                    backgroundColor: geom.color,
                                                                }}
                                                                className={`absolute top-2 bottom-2 rounded-lg px-2 flex items-center justify-between cursor-pointer z-20 transition-all shadow-md ${
                                                                    isFoc ? 'ring-2 ring-white scale-[1.02]' : 'hover:brightness-110'
                                                                } ${isDimmed ? 'opacity-25' : 'opacity-95'}`}
                                                            >
                                                                {isWideEnough && (
                                                                    <span className="text-[10px] font-mono font-black text-slate-950 truncate">
                                                                        {barLabel}
                                                                    </span>
                                                                )}
                                                                {t.isKeyEvent && (
                                                                    <span className="text-[10px] text-slate-950 font-black ml-1 shrink-0">★</span>
                                                                )}
                                                            </div>
                                                            {!isWideEnough && (
                                                                <span
                                                                    style={{ left: `calc(${geom.rightPct}% + 6px)` }}
                                                                    className={`absolute top-1/2 -translate-y-1/2 text-[9px] font-mono font-bold text-slate-300 whitespace-nowrap pointer-events-none z-20 ${
                                                                        isDimmed ? 'opacity-20' : 'opacity-90'
                                                                    }`}
                                                                >
                                                                    {barLabel}
                                                                </span>
                                                            )}
                                                        </div>
                                                    );
                                                })}
                                            </React.Fragment>
                                        ))}
                                    </div>
                                </div>
                            </div>
                        </div>
                    )}
                </div>
            </div>

            {/* ── FLOATING HOVER TOOLTIP ────────────────────────────────────── */}
            {hoveredBarTask && (
                <div
                    style={{
                        left: `${Math.min(window.innerWidth - 310, hoveredBarTask.x + 14)}px`,
                        top: `${Math.min(window.innerHeight - 170, hoveredBarTask.y + 14)}px`,
                    }}
                    className="fixed z-[150] w-72 rounded-2xl bg-[#070e20]/95 backdrop-blur-xl border border-white/15 p-3.5 shadow-2xl pointer-events-none space-y-1.5"
                >
                    <p className="text-xs font-black text-white leading-snug">{hoveredBarTask.task['GLOBAL TASKS']}</p>
                    <div className="flex flex-wrap gap-1.5 text-[10px]">
                        <span className="px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-300 font-bold">
                            {hoveredBarTask.task.DISCIPLINE}
                        </span>
                        {getCleanTeamBadge(hoveredBarTask.task) && (
                            <span className="px-1.5 py-0.5 rounded bg-violet-500/20 text-violet-200 font-mono font-black">
                                {getCleanTeamBadge(hoveredBarTask.task)}
                            </span>
                        )}
                        <span className="px-1.5 py-0.5 rounded bg-white/10 text-slate-200 font-mono font-bold">
                            {hoveredBarTask.task.EFFECTIF}p · {hoveredBarTask.task.DUREE}h
                        </span>
                    </div>
                    <p className="text-[10px] font-mono text-emerald-300 pt-1 border-t border-white/10">
                        {fmtShortDT(new Date(hoveredBarTask.task['START DATE']!))} →{' '}
                        {fmtShortDT(new Date(hoveredBarTask.task['END DATE']!))}
                    </p>
                </div>
            )}

            {/* ── SCHEDULING ASSISTANT MODAL ────────────────────────────────── */}
            <SchedulingModal
                isOpen={isAssistantOpen}
                onClose={() => setIsAssistantOpen(false)}
                onApply={handleApplyFromAssistant}
                allTasks={localTasks}
                scheduledTasks={localScheduledTasks}
                selectedTasks={selectedForAssistant}
                defaultStartDate={shutdownParams.shutdownStart}
                autoStartDate={autoStartDate}
                defaultMaxHours={dailyDurationLimit || 12}
                shiftStartTime={shiftStartTime}
                lastTasksByTeam={lastTasksByTeam}
                availableTags={availableTags}
                shutdownStart={shutdownParams.shutdownStart}
                shutdownEnd={shutdownParams.shutdownEnd}
            />

            <TeamTasksModal
                isOpen={!!viewingTeamData}
                onClose={() => setViewingTeamData(null)}
                teamName={viewingTeamData?.name || ''}
                tasks={viewingTeamData?.tasks || []}
            />

            {notification && (
                <div
                    className={`fixed bottom-5 right-5 z-[200] px-5 py-3 rounded-2xl font-black text-xs shadow-2xl ${
                        notification.type === 'success' ? 'bg-emerald-500 text-slate-950' : 'bg-red-500 text-white'
                    }`}
                >
                    {notification.msg}
                </div>
            )}
        </div>
    );
};
