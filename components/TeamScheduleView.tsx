import React, { useState, useMemo, useEffect } from 'react';
import type { CalculationResults, ScheduledTask, AppParameters } from '../types';
import { GanttModal } from './GanttModal';
import { TeamPlanningExportModal } from './TeamPlanningExportModal';
import { TeamDetailModal, TeamDetailData } from './TeamDetailModal';
import { ShutdownFlowStudioModal, normalizeScheduledTasksForFlow } from './ShutdownFlowStudioModal';
import {
    BarChart,
    Bar,
    XAxis,
    YAxis,
    Tooltip as RechartsTooltip,
    ResponsiveContainer,
    Legend,
    Cell,
    PieChart,
    Pie,
} from 'recharts';

const formatDate = (date: Date) =>
    date.toLocaleString('fr-FR', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
    });

const fmtHHMM = (d: Date) =>
    d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

const fmtEndHHMM = (d: Date, dayStartMs: number) => {
    if (Math.abs(d.getTime() - (dayStartMs + 24 * 3600000)) <= 60000) return '24:00';
    return fmtHHMM(d);
};

const naturalCompare = (a: string, b: string) =>
    a.localeCompare(b, 'fr', { numeric: true, sensitivity: 'base' });

export const formatTeamDisplayName = (teamName: string, discipline?: string): string => {
    const raw = String(teamName || '').trim();
    const disc = String(discipline || '').trim();
    if (!disc || !raw) return raw;
    if (raw.toLowerCase().startsWith(disc.toLowerCase() + ' ')) {
        const stripped = raw.slice(disc.length).trim();
        if (stripped) return stripped;
    }
    return raw;
};

/**
 * Exact elementary-interval sweep-line peak simultaneous manpower + distinct cohort peak windows.
 * Splits consecutive equal-manpower shifts when the team cohort changes at handover (e.g. 08:00 / 20:00),
 * so a 110p Day shift followed by a 110p Night shift reports `08:00 → 20:00` (matching the listed Day teams)
 * plus a clear relay indicator instead of a misleading `08:00 → 24:00` merged range.
 */
const computePeakAndWindow = (
    tasks: ScheduledTask[],
    dayStart?: number,
    dayEnd?: number
): {
    peak: number;
    peakStart: number | null;
    peakEnd: number | null;
    allWindows: { start: number; end: number }[];
} => {
    if (tasks.length === 0) return { peak: 0, peakStart: null, peakEnd: null, allWindows: [] };
    const clipped: { team: string; manpower: number; start: number; end: number }[] = [];
    const ptsSet = new Set<number>();

    tasks.forEach(task => {
        const taskStart = task.startTime.getTime();
        const taskEnd = task.endTime.getTime();
        const start = dayStart !== undefined ? Math.max(taskStart, dayStart) : taskStart;
        const end = dayEnd !== undefined ? Math.min(taskEnd, dayEnd) : taskEnd;
        if (start < end) {
            clipped.push({ team: task.team, manpower: task.manpower || 0, start, end });
            ptsSet.add(start);
            ptsSet.add(end);
        }
    });
    if (clipped.length === 0) return { peak: 0, peakStart: null, peakEnd: null, allWindows: [] };

    const pts = Array.from(ptsSet).sort((a, b) => a - b);
    let peak = 0;
    const segments: { start: number; end: number; mp: number; sig: string }[] = [];

    for (let i = 0; i < pts.length - 1; i++) {
        const s = pts[i];
        const e = pts[i + 1];
        if (e <= s) continue;
        const mid = (s + e) / 2;
        const active = clipped.filter(c => c.start <= mid && c.end > mid);
        if (active.length === 0) continue;
        const byTeam = new Map<string, number>();
        active.forEach(a => byTeam.set(a.team, Math.max(byTeam.get(a.team) || 0, a.manpower)));
        let mp = 0;
        const sigParts: string[] = [];
        Array.from(byTeam.keys()).sort().forEach(tk => {
            const v = byTeam.get(tk)!;
            mp += v;
            sigParts.push(`${tk}:${v}`);
        });
        if (mp > peak) peak = mp;
        segments.push({ start: s, end: e, mp, sig: sigParts.join('|') });
    }

    if (peak === 0) return { peak: 0, peakStart: null, peakEnd: null, allWindows: [] };

    const peakCohorts: { start: number; end: number; sig: string }[] = [];
    for (const seg of segments) {
        if (seg.mp !== peak) continue;
        const prev = peakCohorts[peakCohorts.length - 1];
        if (prev && prev.end === seg.start && prev.sig === seg.sig) {
            prev.end = seg.end;
        } else {
            peakCohorts.push({ start: seg.start, end: seg.end, sig: seg.sig });
        }
    }

    // Prefer a daytime cohort (midpoint between 07:30 and 20:00) as primary displayed window when tied
    const primary =
        (dayStart !== undefined
            ? peakCohorts.find(c => {
                  const midH = ((c.start + c.end) / 2 - dayStart) / 3600000;
                  return midH >= 7.5 && midH < 20;
              })
            : undefined) || peakCohorts[0];

    return {
        peak,
        peakStart: primary?.start ?? null,
        peakEnd: primary?.end ?? null,
        allWindows: peakCohorts.map(c => ({ start: c.start, end: c.end })),
    };
};

const calculatePeakManpowerForTasks = (tasks: ScheduledTask[], dayStart?: number, dayEnd?: number): number =>
    computePeakAndWindow(tasks, dayStart, dayEnd).peak;

const DISCIPLINE_COLORS = [
    '#f59e0b', '#10b981', '#3b82f6', '#8b5cf6', '#ef4444', '#ec4899',
    '#06b6d4', '#84cc16', '#f97316', '#6366f1', '#14b8a6', '#e11d48',
    '#a855f7', '#22c55e', '#eab308', '#0ea5e9', '#d946ef', '#64748b',
];

interface TeamScheduleViewProps {
    results: CalculationResults;
    onBack: () => void;
    parameters: AppParameters;
    isColdStopFlow: boolean;
    dailyDurationLimit: number;
}

const getLocalDateKey = (date: Date): string => {
    const year = date.getFullYear();
    const month = (date.getMonth() + 1).toString().padStart(2, '0');
    const day = date.getDate().toString().padStart(2, '0');
    return `${year}-${month}-${day}`;
};

const stripShiftSuffix = (action: string): string =>
    action.replace(/\s*\[S\d+\]\s*$/i, '').trim();

const TeamScheduleView: React.FC<TeamScheduleViewProps> = ({
    results,
    onBack,
    parameters,
    isColdStopFlow,
    dailyDurationLimit,
}) => {
    const [ganttModalData, setGanttModalData] = useState<{ title: string; tasks: ScheduledTask[] } | null>(null);
    const [isExportModalOpen, setIsExportModalOpen] = useState(false);
    const [flowStudioState, setFlowStudioState] = useState<{ open: boolean; tab: 'network' | 'mobility' | 'equipment' }>({
        open: false,
        tab: 'network',
    });
    const [detailModalData, setDetailModalData] = useState<TeamDetailData | null>(null);
    // Histogram & Proof is Tab 1 by default!
    const [activeDashboardTab, setActiveDashboardTab] = useState<'histogram' | 'workload' | 'tasks' | 'org'>('histogram');
    const [selectedProofDay, setSelectedProofDay] = useState<string | null>(null);
    const [proofSliceFilter, setProofSliceFilter] = useState<'peak' | 'day' | 'night' | 'all'>('peak');

    // Bottom Team Directory controls
    const [directoryDiscFilter, setDirectoryDiscFilter] = useState<string>('ALL');
    const [directorySearch, setDirectorySearch] = useState<string>('');
    const [expandedTeams, setExpandedTeams] = useState<Record<string, boolean>>({});

    // Flatten shiftAssignments into individual team shift entries
    const granularTasks: ScheduledTask[] = useMemo(() => {
        return results.scheduledTasks.flatMap(task => {
            if (task.shiftAssignments && task.shiftAssignments.length > 0) {
                return task.shiftAssignments.map(shift => {
                    const st = shift.startTime instanceof Date ? shift.startTime : new Date(shift.startTime);
                    const et = shift.endTime instanceof Date ? shift.endTime : new Date(shift.endTime);
                    const dur = shift.durationH;
                    const mp = shift.manpower || task.manpower || 1;
                    return {
                        ...task,
                        action: `${task.action} [S${shift.shiftIndex}]`,
                        team: `${task.discipline} ${shift.teamType}`,
                        duration: dur,
                        manHours: dur * mp,
                        manpower: mp,
                        startTime: st,
                        endTime: et,
                    };
                });
            }
            return [task];
        });
    }, [results.scheduledTasks]);

    const getSubTeamSize = (teamName: string, tasks: ScheduledTask[]): number => {
        if (!tasks || tasks.length === 0) return 2;
        const maxMp = Math.max(...tasks.map(t => t.manpower || 0));
        if (maxMp > 0) return maxMp;
        const definedSizes: Record<string, number> = {
            Graisseur: 2,
            Instrumentiste: 2,
            Mécanicien: 2,
            'Monteur Echaffaudage': 3,
            Vulcanizer: 2,
            Cleaner: 4,
        };
        return definedSizes[teamName] || 2;
    };

    // Discipline -> Sub-teams (sorted with natural numeric order EQ1, EQ2, ..., EQ20!)
    const groupedData = useMemo(() => {
        const byDiscipline: Record<string, ScheduledTask[]> = {};
        granularTasks.forEach(task => {
            const discipline = isColdStopFlow ? task.discipline : task.team;
            if (!byDiscipline[discipline]) byDiscipline[discipline] = [];
            byDiscipline[discipline].push(task);
        });

        return Object.entries(byDiscipline)
            .sort(([a], [b]) => naturalCompare(a, b))
            .map(([disciplineName, disciplineTasks]) => {
                let subTeams: { name: string; displayName: string; size: number; shiftRole: 'DAY' | 'NIGHT' | 'MIXED'; uniqueTaskCount: number; tasks: ScheduledTask[] }[];
                if (isColdStopFlow) {
                    const bySubTeam: Record<string, ScheduledTask[]> = {};
                    disciplineTasks.forEach(task => {
                        if (!bySubTeam[task.team]) bySubTeam[task.team] = [];
                        bySubTeam[task.team].push(task);
                    });
                    subTeams = Object.entries(bySubTeam)
                        .sort(([a], [b]) =>
                            naturalCompare(formatTeamDisplayName(a, disciplineName), formatTeamDisplayName(b, disciplineName))
                        )
                        .map(([teamName, tasks]) => {
                            const sorted = [...tasks].sort((x, y) => x.startTime.getTime() - y.startTime.getTime());
                            const hasNight = sorted.some(t => {
                                const h = t.startTime.getHours();
                                return h >= 18 || h < 5;
                            });
                            const hasDay = sorted.some(t => {
                                const h = t.startTime.getHours();
                                return h >= 5 && h < 18;
                            });
                            const shiftRole: 'DAY' | 'NIGHT' | 'MIXED' =
                                hasNight && !hasDay ? 'NIGHT' : hasDay && !hasNight ? 'DAY' : 'MIXED';
                            const uniqueTaskIds = new Set(sorted.map(t => t.id));
                            return {
                                name: teamName,
                                displayName: formatTeamDisplayName(teamName, disciplineName),
                                size: getSubTeamSize(disciplineName, sorted),
                                shiftRole,
                                uniqueTaskCount: uniqueTaskIds.size,
                                tasks: sorted,
                            };
                        });
                } else {
                    const sorted = [...disciplineTasks].sort((x, y) => x.startTime.getTime() - y.startTime.getTime());
                    subTeams = [
                        {
                            name: disciplineName,
                            displayName: disciplineName,
                            size: getSubTeamSize(disciplineName, sorted),
                            shiftRole: 'DAY',
                            uniqueTaskCount: new Set(sorted.map(t => t.id)).size,
                            tasks: sorted,
                        },
                    ];
                }

                const totalPersonnel = subTeams.reduce((acc, team) => acc + team.size, 0);
                const peakSimultaneous = calculatePeakManpowerForTasks(disciplineTasks);
                const realTaskCount = results.scheduledTasks.filter(t => (isColdStopFlow ? t.discipline : t.team) === disciplineName).length;

                return {
                    disciplineName,
                    kpis: {
                        peakSimultaneous,
                        totalPersonnel,
                        realTaskCount,
                        totalManHours: disciplineTasks.reduce((sum, t) => sum + t.manHours, 0),
                        totalDuration: disciplineTasks.reduce((sum, t) => sum + t.duration, 0),
                    },
                    subTeams,
                };
            });
    }, [granularTasks, results.scheduledTasks, isColdStopFlow]);

    const disciplineColorMap = useMemo(() => {
        const m: Record<string, string> = {};
        groupedData.forEach((d, idx) => {
            m[d.disciplineName] = DISCIPLINE_COLORS[idx % DISCIPLINE_COLORS.length];
        });
        return m;
    }, [groupedData]);

    // KPI 1: Man-Hours Workload per Discipline
    const workloadData = useMemo(() => {
        return groupedData
            .map(d => ({
                name: d.disciplineName,
                value: parseFloat(d.kpis.totalManHours.toFixed(1)),
                color: disciplineColorMap[d.disciplineName] || DISCIPLINE_COLORS[0],
            }))
            .sort((a, b) => b.value - a.value);
    }, [groupedData, disciplineColorMap]);

    // KPI 2 (FIXED!): Real Scheduled Tasks per Discipline (18 real tasks, NOT 87 shifts!)
    const taskCountData = useMemo(() => {
        const realByDisc: Record<string, number> = {};
        const shiftsByDisc: Record<string, number> = {};
        results.scheduledTasks.forEach(task => {
            const d = isColdStopFlow ? task.discipline : task.team;
            realByDisc[d] = (realByDisc[d] || 0) + 1;
        });
        granularTasks.forEach(task => {
            const d = isColdStopFlow ? task.discipline : task.team;
            shiftsByDisc[d] = (shiftsByDisc[d] || 0) + 1;
        });
        return Object.entries(realByDisc)
            .map(([name, count], i) => ({
                name,
                count,
                shifts: shiftsByDisc[name] || count,
                color: disciplineColorMap[name] || DISCIPLINE_COLORS[i % DISCIPLINE_COLORS.length],
            }))
            .sort((a, b) => b.count - a.count);
    }, [results.scheduledTasks, granularTasks, isColdStopFlow, disciplineColorMap]);

    // KPI 3: Organizational Structure
    const orgData = useMemo(() => {
        return groupedData
            .map(d => {
                const teamSizeMap: Record<number, number> = {};
                let totalPeople = 0;
                let dayTeams = 0;
                let nightTeams = 0;
                d.subTeams.forEach(team => {
                    teamSizeMap[team.size] = (teamSizeMap[team.size] || 0) + 1;
                    totalPeople += team.size;
                    if (team.shiftRole === 'NIGHT') nightTeams++;
                    else dayTeams++;
                });
                const breakdown = Object.entries(teamSizeMap)
                    .sort(([a], [b]) => parseInt(a, 10) - parseInt(b, 10))
                    .map(([size, count]) => ({ size: parseInt(size, 10), count }));
                return {
                    discipline: d.disciplineName,
                    teamCount: d.subTeams.length,
                    peakSimultaneous: d.kpis.peakSimultaneous,
                    totalPeople,
                    dayTeams,
                    nightTeams,
                    breakdown,
                    color: disciplineColorMap[d.disciplineName] || DISCIPLINE_COLORS[0],
                };
            })
            .sort((a, b) => b.totalPeople - a.totalPeople);
    }, [groupedData, disciplineColorMap]);

    // KPI 4: Daily Staff Histogram + Rich Per-Day Proof Metadata
    const dailyStaffHistogram = useMemo(() => {
        if (granularTasks.length === 0) {
            return {
                labels: [] as string[],
                data: [] as Record<string, number>[],
                trueTotals: [] as number[],
                mobilizedTotals: [] as number[],
                teamCounts: [] as number[],
                peakWindows: [] as { start: number | null; end: number | null; allWindows: { start: number; end: number }[] }[],
                disciplines: [] as string[],
            };
        }
        const projectStart = new Date(parameters.shutdownStart);
        projectStart.setHours(0, 0, 0, 0);
        const projectEnd = new Date(
            Math.max(new Date(parameters.shutdownEnd).getTime(), results.scheduleEndDate.getTime())
        );
        projectEnd.setHours(23, 59, 59, 999);
        const disciplines = [...new Set(granularTasks.map(t => (isColdStopFlow ? t.discipline : t.team)))].sort(naturalCompare);

        const labels: string[] = [];
        const data: Record<string, number>[] = [];
        const trueTotals: number[] = [];
        const mobilizedTotals: number[] = [];
        const teamCounts: number[] = [];
        const peakWindows: { start: number | null; end: number | null; allWindows: { start: number; end: number }[] }[] = [];

        for (let d = new Date(projectStart); d <= projectEnd; d.setDate(d.getDate() + 1)) {
            const dayStart = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0).getTime();
            const dayEndTs = dayStart + 24 * 3600000;
            const dayKey = getLocalDateKey(d);
            labels.push(dayKey);

            const allTasksOnDay = granularTasks.filter(
                t => t.startTime.getTime() < dayEndTs && t.endTime.getTime() > dayStart
            );
            const dayData: Record<string, number> = {};
            disciplines.forEach(disc => {
                const tasksOnDay = allTasksOnDay.filter(t => (isColdStopFlow ? t.discipline : t.team) === disc);
                dayData[disc] = calculatePeakManpowerForTasks(tasksOnDay, dayStart, dayEndTs);
            });
            data.push(dayData);

            const { peak, peakStart, peakEnd, allWindows } = computePeakAndWindow(allTasksOnDay, dayStart, dayEndTs);
            trueTotals.push(peak);
            peakWindows.push({ start: peakStart, end: peakEnd, allWindows });

            // Distinct teams mobilized at any point during the 24h calendar day
            const distinctTeamMp = new Map<string, number>();
            allTasksOnDay.forEach(t => {
                distinctTeamMp.set(t.team, Math.max(distinctTeamMp.get(t.team) || 0, t.manpower || 0));
            });
            teamCounts.push(distinctTeamMp.size);
            let mobSum = 0;
            distinctTeamMp.forEach(mp => { mobSum += mp; });
            mobilizedTotals.push(mobSum);
        }

        return { labels, data, trueTotals, mobilizedTotals, teamCounts, peakWindows, disciplines };
    }, [granularTasks, results.scheduleEndDate, parameters, isColdStopFlow]);

    // Auto-select the day with the highest simultaneous peak so the user immediately sees the proof of 108!
    useEffect(() => {
        if (dailyStaffHistogram.labels.length === 0) return;
        if (selectedProofDay && dailyStaffHistogram.labels.includes(selectedProofDay)) return;
        let bestIdx = 0;
        let bestPeak = -1;
        dailyStaffHistogram.trueTotals.forEach((p, idx) => {
            if (p > bestPeak) {
                bestPeak = p;
                bestIdx = idx;
            }
        });
        setSelectedProofDay(dailyStaffHistogram.labels[bestIdx]);
    }, [dailyStaffHistogram, selectedProofDay]);

    // Build complete Nominative Proof for `selectedProofDay`
    const selectedDayProof = useMemo(() => {
        if (!selectedProofDay) return null;
        const dayIdx = dailyStaffHistogram.labels.indexOf(selectedProofDay);
        if (dayIdx === -1) return null;

        const dayDate = new Date(selectedProofDay + 'T00:00:00');
        const dayStartMs = dayDate.getTime();
        const dayEndMs = dayStartMs + 24 * 3600000;

        const activeSlices = granularTasks
            .filter(t => t.startTime.getTime() < dayEndMs && t.endTime.getTime() > dayStartMs)
            .map(t => {
                const disc = isColdStopFlow ? t.discipline : t.team;
                const sliceStart = Math.max(t.startTime.getTime(), dayStartMs);
                const sliceEnd = Math.min(t.endTime.getTime(), dayEndMs);
                const sliceHours = (sliceEnd - sliceStart) / 3600000;
                const startHourOfShift = t.startTime.getHours();
                const isNight = startHourOfShift >= 18 || startHourOfShift < 5 || (sliceStart === dayStartMs && sliceEnd <= dayStartMs + 9 * 3600000);
                return {
                    taskId: t.id,
                    teamKey: t.team,
                    teamDisplay: formatTeamDisplayName(t.team, disc),
                    discipline: disc,
                    actionClean: stripShiftSuffix(t.action),
                    actionFull: t.action,
                    equipment: t.equipment || '—',
                    manpower: t.manpower || 0,
                    sliceStart: new Date(sliceStart),
                    sliceEnd: new Date(sliceEnd),
                    sliceStartMs: sliceStart,
                    sliceEndMs: sliceEnd,
                    sliceHours,
                    isNight,
                };
            })
            .sort((a, b) => a.sliceStartMs - b.sliceStartMs || naturalCompare(a.teamDisplay, b.teamDisplay));

        const peakInfo = dailyStaffHistogram.peakWindows[dayIdx];
        const peakVal = dailyStaffHistogram.trueTotals[dayIdx] || 0;
        const mobVal = dailyStaffHistogram.mobilizedTotals[dayIdx] || 0;

        // Sample midpoint inside the peak window so we list the EXACT teams present simultaneously at the peak instant!
        const peakMidMs =
            peakInfo && peakInfo.start !== null && peakInfo.end !== null
                ? (peakInfo.start + peakInfo.end) / 2
                : dayStartMs + 12 * 3600000;

        const peakTeams = activeSlices.filter(s => s.sliceStartMs <= peakMidMs && s.sliceEndMs > peakMidMs);
        const dayShiftSlices = activeSlices.filter(s => !s.isNight);
        const nightShiftSlices = activeSlices.filter(s => s.isNight);

        // Group by unique team for the "All 24h" view so a team with 00-08 + 20-24 appears cleanly with both windows
        const byTeam24h = new Map<string, {
            teamKey: string;
            teamDisplay: string;
            discipline: string;
            manpower: number;
            isNight: boolean;
            windows: string[];
            actions: string[];
            equipments: string[];
            totalHoursToday: number;
            slices: typeof activeSlices;
        }>();
        activeSlices.forEach(s => {
            if (!byTeam24h.has(s.teamKey)) {
                byTeam24h.set(s.teamKey, {
                    teamKey: s.teamKey,
                    teamDisplay: s.teamDisplay,
                    discipline: s.discipline,
                    manpower: s.manpower,
                    isNight: s.isNight,
                    windows: [],
                    actions: [],
                    equipments: [],
                    totalHoursToday: 0,
                    slices: [],
                });
            }
            const entry = byTeam24h.get(s.teamKey)!;
            entry.windows.push(`${fmtHHMM(s.sliceStart)}→${fmtEndHHMM(s.sliceEnd, dayStartMs)}`);
            if (!entry.actions.includes(s.actionClean)) entry.actions.push(s.actionClean);
            if (s.equipment && !entry.equipments.includes(s.equipment)) entry.equipments.push(s.equipment);
            entry.totalHoursToday += s.sliceHours;
            entry.slices.push(s);
        });

        const uniqueDayShiftTeams = new Map<string, number>();
        dayShiftSlices.forEach(s => uniqueDayShiftTeams.set(s.teamKey, s.manpower));
        const dayShiftHeadcount = Array.from(uniqueDayShiftTeams.values()).reduce((a, b) => a + b, 0);

        const uniqueNightShiftTeams = new Map<string, number>();
        nightShiftSlices.forEach(s => uniqueNightShiftTeams.set(s.teamKey, s.manpower));
        const nightShiftHeadcount = Array.from(uniqueNightShiftTeams.values()).reduce((a, b) => a + b, 0);

        return {
            dayDate,
            dayStartMs,
            peakVal,
            mobVal,
            peakStartLabel: peakInfo?.start !== null && peakInfo?.start !== undefined ? fmtHHMM(new Date(peakInfo.start)) : '—',
            peakEndLabel: peakInfo?.end !== null && peakInfo?.end !== undefined ? fmtEndHHMM(new Date(peakInfo.end), dayStartMs) : '—',
            isRelayContinuousPeak: (peakInfo?.allWindows?.length || 0) > 1,
            allPeakWindowsLabel: (peakInfo?.allWindows || [])
                .map(w => `${fmtHHMM(new Date(w.start))}→${fmtEndHHMM(new Date(w.end), dayStartMs)}`)
                .join(' & '),
            peakStartH: peakInfo?.start !== null && peakInfo?.start !== undefined ? (peakInfo.start - dayStartMs) / 3600000 : 0,
            peakEndH: peakInfo?.end !== null && peakInfo?.end !== undefined ? (peakInfo.end - dayStartMs) / 3600000 : 0,
            peakTeams,
            dayShiftSlices,
            nightShiftSlices,
            allTeams24h: Array.from(byTeam24h.values()).sort((a, b) => naturalCompare(a.teamDisplay, b.teamDisplay)),
            dayShiftTeamCount: uniqueDayShiftTeams.size,
            dayShiftHeadcount,
            nightShiftTeamCount: uniqueNightShiftTeams.size,
            nightShiftHeadcount,
        };
    }, [selectedProofDay, dailyStaffHistogram, granularTasks, isColdStopFlow]);

    const totalHH = workloadData.reduce((s, d) => s + d.value, 0);
    const totalTasks = results.scheduledTasks.length;
    const totalTeams = groupedData.reduce((s, d) => s + d.subTeams.length, 0);
    const totalPeople = orgData.reduce((s, d) => s + d.totalPeople, 0);
    const globalPeakInfo = useMemo(() => computePeakAndWindow(granularTasks), [granularTasks]);

    const dashTabs = [
        { id: 'histogram' as const, label: 'Histogramme & Preuve Jour/Jour', icon: '📊' },
        { id: 'workload' as const, label: 'Charge H-H', icon: '⚡' },
        { id: 'tasks' as const, label: `Tâches (${totalTasks})`, icon: '📋' },
        { id: 'org' as const, label: `Organisation (${totalTeams} éq.)`, icon: '🏗️' },
    ];

    // Filtered teams for bottom directory
    const filteredDirectoryGroups = useMemo(() => {
        const q = directorySearch.trim().toLowerCase();
        return groupedData
            .filter(g => directoryDiscFilter === 'ALL' || g.disciplineName === directoryDiscFilter)
            .map(g => ({
                ...g,
                subTeams: g.subTeams.filter(team => {
                    if (!q) return true;
                    if (team.displayName.toLowerCase().includes(q)) return true;
                    return team.tasks.some(
                        t =>
                            t.action.toLowerCase().includes(q) ||
                            (t.equipment || '').toLowerCase().includes(q)
                    );
                }),
            }))
            .filter(g => g.subTeams.length > 0);
    }, [groupedData, directoryDiscFilter, directorySearch]);

    const toggleAllTeamsExpand = (expand: boolean) => {
        const next: Record<string, boolean> = {};
        if (expand) {
            groupedData.forEach(g => g.subTeams.forEach(t => { next[t.name] = true; }));
        }
        setExpandedTeams(next);
    };

    return (
        <div className="min-h-screen bg-[#040711] text-slate-100">
            {/* HERO HEADER */}
            <header className="relative overflow-hidden border-b border-white/[0.07] bg-[#070d1d]">
                <div className="absolute inset-0 bg-gradient-to-br from-blue-600/10 via-transparent to-emerald-600/10 pointer-events-none" />
                <div className="relative px-6 py-5 flex flex-wrap items-center justify-between gap-4">
                    <div className="flex items-center gap-3">
                        <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-cyan-500 to-emerald-500 flex items-center justify-center shadow-lg shadow-cyan-500/20">
                            <svg className="w-5 h-5 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" />
                            </svg>
                        </div>
                        <div>
                            <h1 className="text-xl sm:text-2xl font-black text-white tracking-tight">Centre de Pilotage des Ressources</h1>
                            <p className="text-[11px] text-slate-400 font-semibold uppercase tracking-widest">
                                Justification des Effectifs • Pic Simultané vs Mobilisation Jour/Nuit
                            </p>
                        </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2.5">
                        <button
                            type="button"
                            onClick={() => setFlowStudioState({ open: true, tab: 'network' })}
                            className="bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/40 text-cyan-200 hover:text-white font-bold py-2.5 px-4 rounded-xl flex items-center gap-2 transition-all text-xs sm:text-sm active:scale-95"
                        >
                            <span>🌊</span>
                            <span>Flux &amp; Chemin Critique</span>
                        </button>
                        <button
                            type="button"
                            onClick={() => setFlowStudioState({ open: true, tab: 'mobility' })}
                            className="bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/40 text-emerald-200 hover:text-white font-bold py-2.5 px-4 rounded-xl flex items-center gap-2 transition-all text-xs sm:text-sm active:scale-95"
                        >
                            <span>👥</span>
                            <span>Gantt Mobilité Équipes</span>
                        </button>
                        <button
                            onClick={() => setIsExportModalOpen(true)}
                            className="bg-gradient-to-r from-blue-600 to-indigo-500 hover:from-blue-500 hover:to-indigo-400 text-white font-bold py-2.5 px-5 rounded-xl flex items-center gap-2 transition-all text-xs sm:text-sm shadow-lg shadow-blue-500/25 active:scale-95"
                        >
                            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                            </svg>
                            Exporter Rapport PDF
                        </button>
                        <button
                            onClick={onBack}
                            className="bg-white/5 hover:bg-white/10 text-slate-200 font-bold py-2.5 px-4 rounded-xl flex items-center gap-2 transition-all text-xs sm:text-sm border border-white/10 active:scale-95"
                        >
                            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 19l-7-7m0 0l7-7m-7 7h18" />
                            </svg>
                            Retour
                        </button>
                    </div>
                </div>
            </header>

            <div className="px-6 py-6 space-y-6">
                {/* ── 5 EXECUTIVE KPI CARDS ─────────────────────────────────────────── */}
                <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
                    {[
                        {
                            label: 'Charge Totale',
                            value: `${totalHH.toFixed(0)}`,
                            unit: 'H-H',
                            sub: 'Volume de travail cumulé',
                            gradient: 'from-blue-500/20 to-blue-600/5',
                            border: 'border-blue-500/25',
                            text: 'text-blue-400',
                        },
                        {
                            label: 'Tâches Planifiées',
                            value: `${totalTasks}`,
                            unit: 'tâches',
                            sub: `${granularTasks.length} créneaux / postes générés`,
                            gradient: 'from-emerald-500/20 to-emerald-600/5',
                            border: 'border-emerald-500/25',
                            text: 'text-emerald-400',
                        },
                        {
                            label: 'Équipes Mobilisées',
                            value: `${totalTeams}`,
                            unit: 'équipes',
                            sub: `${groupedData.length} discipline(s) actives`,
                            gradient: 'from-amber-500/20 to-amber-600/5',
                            border: 'border-amber-500/25',
                            text: 'text-amber-400',
                        },
                        {
                            label: 'Pic Simultané (Sur Site)',
                            value: `${globalPeakInfo.peak}`,
                            unit: 'pers.',
                            sub: globalPeakInfo.peakStart
                                ? `Pic le ${new Date(globalPeakInfo.peakStart).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short' })} à ${fmtHHMM(new Date(globalPeakInfo.peakStart))}`
                                : 'Max présent au même instant',
                            gradient: 'from-cyan-500/25 to-cyan-600/5',
                            border: 'border-cyan-400/35',
                            text: 'text-cyan-300',
                        },
                        {
                            label: 'Total Mobilisé (J+N)',
                            value: `${totalPeople}`,
                            unit: 'pers.',
                            sub: 'Somme équipes Jour + Nuit',
                            gradient: 'from-purple-500/20 to-purple-600/5',
                            border: 'border-purple-500/25',
                            text: 'text-purple-400',
                        },
                    ].map((kpi, i) => (
                        <div
                            key={i}
                            className={`relative overflow-hidden rounded-2xl border ${kpi.border} bg-gradient-to-br ${kpi.gradient} p-5 transition-all hover:-translate-y-0.5`}
                        >
                            <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1.5">{kpi.label}</p>
                            <div className="flex items-baseline gap-2">
                                <span className={`text-3xl font-black font-mono ${kpi.text}`}>{kpi.value}</span>
                                <span className="text-xs font-semibold text-slate-400">{kpi.unit}</span>
                            </div>
                            <p className="text-[10px] text-slate-400/90 mt-1.5 truncate">{kpi.sub}</p>
                        </div>
                    ))}
                </div>

                {/* ── ANALYTICAL TABS ───────────────────────────────────────────────── */}
                <div className="bg-[#091022] border border-white/[0.08] rounded-3xl overflow-hidden shadow-2xl">
                    <div className="flex flex-wrap border-b border-white/[0.07] bg-[#070c1a]">
                        {dashTabs.map(tab => (
                            <button
                                key={tab.id}
                                onClick={() => setActiveDashboardTab(tab.id)}
                                className={`flex-1 min-w-[180px] py-4 px-4 text-xs font-black uppercase tracking-wider transition-all flex items-center justify-center gap-2 ${
                                    activeDashboardTab === tab.id
                                        ? 'bg-emerald-500/10 text-emerald-300 border-b-2 border-emerald-400'
                                        : 'text-slate-400 hover:text-white hover:bg-white/[0.02]'
                                }`}
                            >
                                <span>{tab.icon}</span>
                                <span>{tab.label}</span>
                            </button>
                        ))}
                    </div>

                    <div className="p-6">
                        {/* ═══ TAB 1: HISTOGRAM & INTERACTIVE DAILY PROOF ═══ */}
                        {activeDashboardTab === 'histogram' && (
                            <div className="space-y-6">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div>
                                        <h3 className="text-lg font-black text-white">
                                            Histogramme des Effectifs Journaliers (Pic Simultané Sur Site)
                                        </h3>
                                        <p className="text-xs text-slate-400">
                                            Cliquez sur n&apos;importe quelle barre ou ligne du tableau pour afficher la <span className="text-emerald-300 font-bold">preuve nominative équipe par équipe</span> en dessous.
                                        </p>
                                    </div>
                                    {selectedProofDay && (
                                        <span className="text-xs font-black px-3 py-1.5 rounded-xl bg-cyan-500/15 border border-cyan-500/35 text-cyan-300">
                                            🔍 Jour inspecté : {new Date(selectedProofDay + 'T00:00:00').toLocaleDateString('fr-FR', { weekday: 'long', day: '2-digit', month: 'long' })}
                                        </span>
                                    )}
                                </div>

                                {dailyStaffHistogram.labels.length > 0 ? (
                                    <>
                                        {/* Stacked Bar Chart */}
                                        <div className="h-[300px] bg-[#060b17] border border-white/[0.05] rounded-2xl p-4">
                                            <ResponsiveContainer width="100%" height="100%">
                                                <BarChart
                                                    data={dailyStaffHistogram.labels.map((label, i) => ({
                                                        dayKey: label,
                                                        name: new Date(label + 'T00:00:00').toLocaleDateString('fr-FR', {
                                                            day: '2-digit',
                                                            month: 'short',
                                                        }),
                                                        ...dailyStaffHistogram.data[i],
                                                    }))}
                                                    margin={{ top: 10, right: 20, left: 0, bottom: 10 }}
                                                    onClick={(state: any) => {
                                                        const clickedKey = state?.activePayload?.[0]?.payload?.dayKey;
                                                        if (clickedKey) {
                                                            setSelectedProofDay(clickedKey);
                                                            setProofSliceFilter('peak');
                                                        }
                                                    }}
                                                >
                                                    <XAxis dataKey="name" stroke="#334155" tick={{ fill: '#94a3b8', fontSize: 10 }} axisLine={false} tickLine={false} />
                                                    <YAxis stroke="#334155" tick={{ fill: '#64748b', fontSize: 11 }} axisLine={false} tickLine={false} />
                                                    <RechartsTooltip
                                                        cursor={{ fill: 'rgba(255,255,255,0.04)' }}
                                                        contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', borderRadius: 12, fontSize: 11 }}
                                                        itemStyle={{ color: '#f8fafc' }}
                                                    />
                                                    <Legend wrapperStyle={{ fontSize: 11, paddingTop: 8 }} />
                                                    {dailyStaffHistogram.disciplines.map((disc, i) => (
                                                        <Bar
                                                            key={disc}
                                                            dataKey={disc}
                                                            stackId="a"
                                                            cursor="pointer"
                                                            fill={disciplineColorMap[disc] || DISCIPLINE_COLORS[i % DISCIPLINE_COLORS.length]}
                                                            radius={i === dailyStaffHistogram.disciplines.length - 1 ? [4, 4, 0, 0] : [0, 0, 0, 0]}
                                                        />
                                                    ))}
                                                </BarChart>
                                            </ResponsiveContainer>
                                        </div>

                                        {/* Compact Clickable Daily Matrix Table */}
                                        <div className="overflow-x-auto rounded-2xl border border-white/[0.07] bg-[#060b17]">
                                            <table className="w-full text-xs">
                                                <thead>
                                                    <tr className="border-b border-white/[0.08] bg-white/[0.02] text-[10px] font-black uppercase tracking-wider text-slate-400">
                                                        <th className="px-4 py-3 text-left">Jour</th>
                                                        {dailyStaffHistogram.disciplines.map(d => (
                                                            <th key={d} className="px-3 py-3 text-center">{d}</th>
                                                        ))}
                                                        <th className="px-3 py-3 text-center text-cyan-300">Pic Simultané (Site)</th>
                                                        <th className="px-3 py-3 text-center text-purple-300">Total Mobilisé 24h (J+N)</th>
                                                        <th className="px-3 py-3 text-center">Équipes</th>
                                                        <th className="px-4 py-3 text-right">Justification</th>
                                                    </tr>
                                                </thead>
                                                <tbody className="divide-y divide-white/[0.04]">
                                                    {dailyStaffHistogram.labels.map((label, i) => {
                                                        const dayPeak = dailyStaffHistogram.trueTotals[i] || 0;
                                                        const dayMob = dailyStaffHistogram.mobilizedTotals[i] || 0;
                                                        const dayTeams = dailyStaffHistogram.teamCounts[i] || 0;
                                                        const isSelected = label === selectedProofDay;
                                                        const isMaxPeak = dayPeak > 0 && dayPeak === globalPeakInfo.peak;
                                                        return (
                                                            <tr
                                                                key={label}
                                                                onClick={() => {
                                                                    setSelectedProofDay(label);
                                                                    setProofSliceFilter('peak');
                                                                }}
                                                                className={`cursor-pointer transition-all ${
                                                                    isSelected
                                                                        ? 'bg-cyan-500/12 border-l-2 border-l-cyan-400'
                                                                        : 'hover:bg-white/[0.03]'
                                                                }`}
                                                            >
                                                                <td className="px-4 py-2.5 font-bold text-slate-200 capitalize flex items-center gap-2">
                                                                    <span>
                                                                        {new Date(label + 'T00:00:00').toLocaleDateString('fr-FR', {
                                                                            weekday: 'short',
                                                                            day: '2-digit',
                                                                            month: 'short',
                                                                        })}
                                                                    </span>
                                                                    {isMaxPeak && (
                                                                        <span className="text-[9px] font-black uppercase px-1.5 py-0.5 rounded bg-red-500/20 border border-red-500/40 text-red-300">
                                                                            PIC MAX
                                                                        </span>
                                                                    )}
                                                                </td>
                                                                {dailyStaffHistogram.disciplines.map(d => (
                                                                    <td key={d} className="px-3 py-2.5 text-center">
                                                                        {dailyStaffHistogram.data[i][d] > 0 ? (
                                                                            <span className="font-mono font-bold text-white bg-white/[0.06] px-2 py-0.5 rounded-md">
                                                                                {dailyStaffHistogram.data[i][d]}
                                                                            </span>
                                                                        ) : (
                                                                            <span className="text-slate-600">—</span>
                                                                        )}
                                                                    </td>
                                                                ))}
                                                                <td className="px-3 py-2.5 text-center font-mono font-black text-cyan-300 text-sm">
                                                                    {dayPeak}
                                                                </td>
                                                                <td className="px-3 py-2.5 text-center font-mono font-bold text-purple-300">
                                                                    {dayMob > 0 ? `${dayMob} p.` : '—'}
                                                                </td>
                                                                <td className="px-3 py-2.5 text-center font-mono text-slate-300">
                                                                    {dayTeams > 0 ? `${dayTeams} éq.` : '—'}
                                                                </td>
                                                                <td className="px-4 py-2.5 text-right">
                                                                    {dayPeak > 0 && (
                                                                        <span className={`text-[10px] font-black uppercase tracking-wider px-2.5 py-1 rounded-lg border ${
                                                                            isSelected
                                                                                ? 'bg-cyan-500 text-slate-950 border-cyan-400'
                                                                                : 'bg-white/5 text-slate-300 border-white/10 hover:border-cyan-400/50'
                                                                        }`}>
                                                                            {isSelected ? '✓ Affichée ci-dessous' : '🔍 Voir preuve'}
                                                                        </span>
                                                                    )}
                                                                </td>
                                                            </tr>
                                                        );
                                                    })}
                                                </tbody>
                                            </table>
                                        </div>

                                        {/* ── INTERACTIVE NOMINATIVE PROOF PANEL FOR SELECTED DAY ── */}
                                        {selectedDayProof && selectedDayProof.peakVal > 0 && (
                                            <div className="rounded-3xl border border-cyan-500/30 bg-gradient-to-b from-[#0b152b] to-[#070d1c] overflow-hidden shadow-[0_20px_60px_rgba(0,0,0,0.65)]">
                                                {/* Proof Header */}
                                                <div className="px-6 py-4 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-4 bg-white/[0.02]">
                                                    <div>
                                                        <div className="flex items-center gap-2 flex-wrap">
                                                            <span className="text-[10px] font-black uppercase tracking-[0.2em] text-cyan-400">
                                                                Preuve Mathématique &amp; Nominative de l&apos;Effectif
                                                            </span>
                                                            <span className="text-[10px] font-black px-2 py-0.5 rounded-md bg-cyan-500/15 border border-cyan-500/35 text-cyan-200 font-mono">
                                                                Créneau du Pic : {selectedDayProof.peakStartLabel} → {selectedDayProof.peakEndLabel}
                                                            </span>
                                                            {selectedDayProof.isRelayContinuousPeak && (
                                                                <span className="text-[10px] font-black px-2 py-0.5 rounded-md bg-purple-500/15 border border-purple-500/35 text-purple-200">
                                                                    🔄 Relève J/N au même pic ({selectedDayProof.allPeakWindowsLabel})
                                                                </span>
                                                            )}
                                                        </div>
                                                        <h4 className="text-base sm:text-lg font-black text-white capitalize mt-1">
                                                            {selectedDayProof.dayDate.toLocaleDateString('fr-FR', {
                                                                weekday: 'long',
                                                                day: '2-digit',
                                                                month: 'long',
                                                                year: 'numeric',
                                                            })}{' '}
                                                            — Pourquoi <span className="text-cyan-300 underline decoration-cyan-500/50">{selectedDayProof.peakVal} personnes</span> simultanées sur site ?
                                                        </h4>
                                                    </div>

                                                    {/* 3 Mini Proof Equation Boxes */}
                                                    <div className="flex flex-wrap items-center gap-2.5">
                                                        <div className="px-3.5 py-2 rounded-xl bg-cyan-500/12 border border-cyan-500/30 text-center">
                                                            <p className="text-[9px] font-black uppercase text-cyan-300">Pic Simultané</p>
                                                            <p className="text-base font-black font-mono text-white">
                                                                {selectedDayProof.peakTeams.length} éq. = {selectedDayProof.peakVal} p.
                                                            </p>
                                                        </div>
                                                        <div className="px-3.5 py-2 rounded-xl bg-amber-500/10 border border-amber-500/25 text-center">
                                                            <p className="text-[9px] font-black uppercase text-amber-300">☀️ Poste Jour</p>
                                                            <p className="text-base font-black font-mono text-white">
                                                                {selectedDayProof.dayShiftTeamCount} éq. · {selectedDayProof.dayShiftHeadcount} p.
                                                            </p>
                                                        </div>
                                                        <div className="px-3.5 py-2 rounded-xl bg-indigo-500/12 border border-indigo-500/30 text-center">
                                                            <p className="text-[9px] font-black uppercase text-indigo-300">🌙 Poste Nuit</p>
                                                            <p className="text-base font-black font-mono text-white">
                                                                {selectedDayProof.nightShiftTeamCount} éq. · {selectedDayProof.nightShiftHeadcount} p.
                                                            </p>
                                                        </div>
                                                        <div className="px-3.5 py-2 rounded-xl bg-purple-500/12 border border-purple-500/30 text-center">
                                                            <p className="text-[9px] font-black uppercase text-purple-300">Total 24h (J+N)</p>
                                                            <p className="text-base font-black font-mono text-white">
                                                                {selectedDayProof.allTeams24h.length} éq. = {selectedDayProof.mobVal} p.
                                                            </p>
                                                        </div>
                                                    </div>
                                                </div>

                                                {/* 24h Visual Proof Timeline (00h -> 24h) */}
                                                <div className="px-6 py-3.5 bg-black/30 border-b border-white/[0.06]">
                                                    <div className="flex items-center justify-between text-[10px] font-bold text-slate-400 mb-2">
                                                        <span>⏱️ Superposition horaire des équipes sur la journée (00:00 → 24:00)</span>
                                                        <span className="text-cyan-300 font-mono">
                                                            Zone surlignée = Pic simultané ({selectedDayProof.peakStartLabel} → {selectedDayProof.peakEndLabel} : {selectedDayProof.peakVal} pers.)
                                                        </span>
                                                    </div>
                                                    <div className="relative rounded-xl bg-[#050913] border border-white/[0.07] p-2 overflow-hidden">
                                                        {/* Hour ticks */}
                                                        <div className="relative h-4 mb-1 border-b border-white/[0.06]">
                                                            {[0, 4, 8, 12, 16, 20, 24].map(h => (
                                                                <span
                                                                    key={h}
                                                                    className="absolute text-[9px] font-mono text-slate-500 -translate-x-1/2"
                                                                    style={{ left: `${(h / 24) * 100}%` }}
                                                                >
                                                                    {String(h).padStart(2, '0')}h
                                                                </span>
                                                            ))}
                                                        </div>
                                                        {/* Highlighted Peak Band */}
                                                        {selectedDayProof.peakEndH > selectedDayProof.peakStartH && (
                                                            <div
                                                                className="absolute top-6 bottom-1 bg-cyan-400/[0.08] border-x border-cyan-400/40 pointer-events-none z-0"
                                                                style={{
                                                                    left: `calc(0.5rem + ${(selectedDayProof.peakStartH / 24) * 100}% * 0.98)`,
                                                                    width: `${((selectedDayProof.peakEndH - selectedDayProof.peakStartH) / 24) * 98}%`,
                                                                }}
                                                            />
                                                        )}
                                                        <div className="space-y-1 max-h-44 overflow-y-auto pr-1 relative z-10">
                                                            {selectedDayProof.allTeams24h.map(tm => (
                                                                <div key={tm.teamKey} className="grid grid-cols-[135px_1fr_45px] items-center gap-2 text-[10px]">
                                                                    <span className="font-bold text-slate-300 truncate" title={tm.teamDisplay}>
                                                                        {tm.teamDisplay}
                                                                    </span>
                                                                    <div className="relative h-4 rounded bg-white/[0.03] overflow-hidden">
                                                                        {tm.slices.map((sl, sIdx) => {
                                                                            const sH = (sl.sliceStartMs - selectedDayProof.dayStartMs) / 3600000;
                                                                            const eH = (sl.sliceEndMs - selectedDayProof.dayStartMs) / 3600000;
                                                                            const left = Math.max(0, (sH / 24) * 100);
                                                                            const width = Math.max(1.5, ((eH - sH) / 24) * 100);
                                                                            return (
                                                                                <div
                                                                                    key={sIdx}
                                                                                    className={`absolute top-0.5 bottom-0.5 rounded px-1.5 flex items-center justify-between text-[8px] font-black text-white truncate ${
                                                                                        sl.isNight
                                                                                            ? 'bg-indigo-500/80 border border-indigo-300/40'
                                                                                            : 'bg-emerald-500/80 border border-emerald-300/40'
                                                                                    }`}
                                                                                    style={{ left: `${left}%`, width: `${width}%` }}
                                                                                    title={`${tm.teamDisplay} : ${fmtHHMM(sl.sliceStart)} → ${fmtEndHHMM(sl.sliceEnd, selectedDayProof.dayStartMs)} · ${sl.actionClean} (${tm.manpower}p)`}
                                                                                >
                                                                                    <span className="truncate">{sl.actionClean}</span>
                                                                                </div>
                                                                            );
                                                                        })}
                                                                    </div>
                                                                    <span className="font-mono font-black text-right text-cyan-300">{tm.manpower}p</span>
                                                                </div>
                                                            ))}
                                                        </div>
                                                    </div>
                                                </div>

                                                {/* Filter Pills for Nominative Proof Table */}
                                                <div className="px-6 pt-4 pb-2 flex flex-wrap items-center justify-between gap-2">
                                                    <div className="flex flex-wrap items-center gap-2">
                                                        {[
                                                            {
                                                                id: 'peak' as const,
                                                                label: `🎯 Instant du Pic (${selectedDayProof.peakTeams.length} éq. = ${selectedDayProof.peakVal} pers.)`,
                                                            },
                                                            {
                                                                id: 'day' as const,
                                                                label: `☀️ Créneaux Jour (${selectedDayProof.dayShiftSlices.length})`,
                                                            },
                                                            {
                                                                id: 'night' as const,
                                                                label: `🌙 Créneaux Nuit (${selectedDayProof.nightShiftSlices.length})`,
                                                            },
                                                            {
                                                                id: 'all' as const,
                                                                label: `📋 Toutes les Équipes 24h (${selectedDayProof.allTeams24h.length} éq. = ${selectedDayProof.mobVal} pers.)`,
                                                            },
                                                        ].map(pill => (
                                                            <button
                                                                key={pill.id}
                                                                type="button"
                                                                onClick={() => setProofSliceFilter(pill.id)}
                                                                className={`px-3 py-1.5 rounded-xl text-xs font-black transition-all border ${
                                                                    proofSliceFilter === pill.id
                                                                        ? 'bg-cyan-500 text-slate-950 border-cyan-400 shadow'
                                                                        : 'bg-white/[0.04] text-slate-300 border-white/[0.08] hover:text-white'
                                                                }`}
                                                            >
                                                                {pill.label}
                                                            </button>
                                                        ))}
                                                    </div>
                                                </div>

                                                {/* Nominative Proof Table with Running Cumulative Sum */}
                                                <div className="px-6 pb-5 pt-2 overflow-x-auto">
                                                    {proofSliceFilter === 'all' ? (
                                                        <table className="w-full text-xs">
                                                            <thead>
                                                                <tr className="border-b border-white/[0.08] text-[10px] font-black uppercase tracking-wider text-slate-400">
                                                                    <th className="py-2.5 px-3 text-left">#</th>
                                                                    <th className="py-2.5 px-3 text-left">Équipe</th>
                                                                    <th className="py-2.5 px-3 text-left">Discipline</th>
                                                                    <th className="py-2.5 px-3 text-left">Créneaux sur ce jour</th>
                                                                    <th className="py-2.5 px-3 text-left">Tâche(s) exécutée(s)</th>
                                                                    <th className="py-2.5 px-3 text-right">Heures / j</th>
                                                                    <th className="py-2.5 px-3 text-right">Effectif</th>
                                                                    <th className="py-2.5 px-3 text-right text-purple-300">Cumul Mobilisé</th>
                                                                </tr>
                                                            </thead>
                                                            <tbody className="divide-y divide-white/[0.05]">
                                                                {(() => {
                                                                    let running = 0;
                                                                    return selectedDayProof.allTeams24h.map((tm, idx) => {
                                                                        running += tm.manpower;
                                                                        return (
                                                                            <tr key={tm.teamKey} className="hover:bg-white/[0.03]">
                                                                                <td className="py-2 px-3 font-mono text-slate-500">{idx + 1}</td>
                                                                                <td className="py-2 px-3 font-black text-white">{tm.teamDisplay}</td>
                                                                                <td className="py-2 px-3 text-slate-300">{tm.discipline}</td>
                                                                                <td className="py-2 px-3 font-mono text-emerald-300">{tm.windows.join(' & ')}</td>
                                                                                <td className="py-2 px-3 text-slate-200">{tm.actions.join(' • ')}</td>
                                                                                <td className="py-2 px-3 text-right font-mono text-slate-300">{tm.totalHoursToday.toFixed(1)}h</td>
                                                                                <td className="py-2 px-3 text-right font-mono font-black text-white">+{tm.manpower} p.</td>
                                                                                <td className="py-2 px-3 text-right font-mono font-black text-purple-300">{running} p.</td>
                                                                            </tr>
                                                                        );
                                                                    });
                                                                })()}
                                                            </tbody>
                                                            <tfoot>
                                                                <tr className="border-t-2 border-purple-500/40 bg-purple-500/10 font-black text-white">
                                                                    <td colSpan={6} className="py-2.5 px-3 text-right uppercase tracking-wider text-purple-200">
                                                                        Total Personnes Distinctes Mobilisées sur 24h (Jour + Nuit) :
                                                                    </td>
                                                                    <td colSpan={2} className="py-2.5 px-3 text-right font-mono text-sm text-purple-200">
                                                                        = {selectedDayProof.mobVal} pers. ✓
                                                                    </td>
                                                                </tr>
                                                            </tfoot>
                                                        </table>
                                                    ) : (
                                                        (() => {
                                                            const rows =
                                                                proofSliceFilter === 'peak'
                                                                    ? selectedDayProof.peakTeams
                                                                    : proofSliceFilter === 'day'
                                                                        ? selectedDayProof.dayShiftSlices
                                                                        : selectedDayProof.nightShiftSlices;
                                                            let running = 0;
                                                            return (
                                                                <table className="w-full text-xs">
                                                                    <thead>
                                                                        <tr className="border-b border-white/[0.08] text-[10px] font-black uppercase tracking-wider text-slate-400">
                                                                            <th className="py-2.5 px-3 text-left">#</th>
                                                                            <th className="py-2.5 px-3 text-left">Équipe</th>
                                                                            <th className="py-2.5 px-3 text-left">Discipline</th>
                                                                            <th className="py-2.5 px-3 text-left">Tranche Horaire</th>
                                                                            <th className="py-2.5 px-3 text-left">Tâche en Parallèle</th>
                                                                            <th className="py-2.5 px-3 text-left">Équipement</th>
                                                                            <th className="py-2.5 px-3 text-right">Effectif</th>
                                                                            <th className="py-2.5 px-3 text-right text-cyan-300">Cumul Simultané</th>
                                                                        </tr>
                                                                    </thead>
                                                                    <tbody className="divide-y divide-white/[0.05]">
                                                                        {rows.map((r, idx) => {
                                                                            running += r.manpower;
                                                                            return (
                                                                                <tr key={`${r.teamKey}-${idx}`} className="hover:bg-white/[0.03]">
                                                                                    <td className="py-2 px-3 font-mono text-slate-500">{idx + 1}</td>
                                                                                    <td className="py-2 px-3 font-black text-white">{r.teamDisplay}</td>
                                                                                    <td className="py-2 px-3 text-slate-300">{r.discipline}</td>
                                                                                    <td className="py-2 px-3 font-mono">
                                                                                        <span className={`px-2 py-0.5 rounded-md border ${
                                                                                            r.isNight
                                                                                                ? 'bg-indigo-500/15 border-indigo-500/30 text-indigo-300'
                                                                                                : 'bg-amber-500/15 border-amber-500/30 text-amber-300'
                                                                                        }`}>
                                                                                            {r.isNight ? '🌙 ' : '☀️ '}
                                                                                            {fmtHHMM(r.sliceStart)} → {fmtEndHHMM(r.sliceEnd, selectedDayProof.dayStartMs)}
                                                                                        </span>
                                                                                    </td>
                                                                                    <td className="py-2 px-3 text-slate-200 font-semibold">{r.actionClean}</td>
                                                                                    <td className="py-2 px-3 text-slate-400">{r.equipment}</td>
                                                                                    <td className="py-2 px-3 text-right font-mono font-black text-white">+{r.manpower} p.</td>
                                                                                    <td className="py-2 px-3 text-right font-mono font-black text-cyan-300">{running} p.</td>
                                                                                </tr>
                                                                            );
                                                                        })}
                                                                    </tbody>
                                                                    <tfoot>
                                                                        <tr className="border-t-2 border-cyan-500/40 bg-cyan-500/10 font-black text-white">
                                                                            <td colSpan={6} className="py-2.5 px-3 text-right uppercase tracking-wider text-cyan-200">
                                                                                {proofSliceFilter === 'peak'
                                                                                    ? `Total Simultané Prouvé (${selectedDayProof.peakStartLabel} → ${selectedDayProof.peakEndLabel}) :`
                                                                                    : 'Somme des tranches affichées :'}
                                                                            </td>
                                                                            <td colSpan={2} className="py-2.5 px-3 text-right font-mono text-sm text-cyan-200">
                                                                                = {running} pers. ✓
                                                                            </td>
                                                                        </tr>
                                                                    </tfoot>
                                                                </table>
                                                            );
                                                        })()
                                                    )}
                                                </div>
                                            </div>
                                        )}
                                    </>
                                ) : (
                                    <p className="text-slate-400 text-center py-10">Aucune donnée disponible.</p>
                                )}
                            </div>
                        )}

                        {/* ═══ TAB 2: WORKLOAD H-H ═══ */}
                        {activeDashboardTab === 'workload' && (
                            <div>
                                <h3 className="text-lg font-black text-white mb-1">Répartition de la Charge de Travail (H-H)</h3>
                                <p className="text-xs text-slate-400 mb-6">Distribution des heures-homme par discipline</p>
                                <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                                    <div className="lg:col-span-2 h-[380px]">
                                        <ResponsiveContainer width="100%" height="100%">
                                            <BarChart data={workloadData} layout="vertical" margin={{ top: 5, right: 30, left: 10, bottom: 5 }}>
                                                <XAxis type="number" stroke="#334155" tick={{ fill: '#64748b', fontSize: 11 }} axisLine={false} tickLine={false} />
                                                <YAxis type="category" dataKey="name" width={130} stroke="#334155" tick={{ fill: '#94a3b8', fontSize: 11 }} axisLine={false} tickLine={false} />
                                                <RechartsTooltip contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', borderRadius: 12 }} itemStyle={{ color: '#f8fafc' }} />
                                                <Bar dataKey="value" name="Heures-Homme" radius={[0, 6, 6, 0]} maxBarSize={28}>
                                                    {workloadData.map((entry, i) => (
                                                        <Cell key={i} fill={entry.color} />
                                                    ))}
                                                </Bar>
                                            </BarChart>
                                        </ResponsiveContainer>
                                    </div>
                                    <div className="h-[380px] flex flex-col items-center justify-center">
                                        <ResponsiveContainer width="100%" height="80%">
                                            <PieChart>
                                                <Pie data={workloadData} dataKey="value" nameKey="name" cx="50%" cy="50%" innerRadius={55} outerRadius={90} paddingAngle={3} strokeWidth={0}>
                                                    {workloadData.map((entry, i) => (
                                                        <Cell key={i} fill={entry.color} />
                                                    ))}
                                                </Pie>
                                                <RechartsTooltip contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', borderRadius: 12 }} itemStyle={{ color: '#f8fafc' }} />
                                            </PieChart>
                                        </ResponsiveContainer>
                                        <div className="flex flex-wrap gap-2 justify-center mt-2">
                                            {workloadData.map((d, i) => (
                                                <span key={i} className="flex items-center gap-1.5 text-[10px] text-slate-400">
                                                    <span className="w-2 h-2 rounded-full inline-block" style={{ backgroundColor: d.color }} />
                                                    {d.name} ({totalHH > 0 ? ((d.value / totalHH) * 100).toFixed(0) : 0}%)
                                                </span>
                                            ))}
                                        </div>
                                    </div>
                                </div>
                            </div>
                        )}

                        {/* ═══ TAB 3: REAL TASKS COUNT (FIXED — NO LONGER COUNTS SHIFTS!) ═══ */}
                        {activeDashboardTab === 'tasks' && (
                            <div>
                                <h3 className="text-lg font-black text-white mb-1">
                                    Nombre Réel de Tâches par Discipline ({totalTasks} tâches)
                                </h3>
                                <p className="text-xs text-slate-400 mb-6">
                                    Comptage exact des missions uniques (sans multiplier par les postes de relève Jour/Nuit)
                                </p>
                                <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
                                    <div className="lg:col-span-2 h-[340px]">
                                        <ResponsiveContainer width="100%" height="100%">
                                            <BarChart data={taskCountData} margin={{ top: 10, right: 30, left: 0, bottom: 30 }}>
                                                <XAxis dataKey="name" stroke="#334155" tick={{ fill: '#94a3b8', fontSize: 11 }} axisLine={false} tickLine={false} />
                                                <YAxis allowDecimals={false} stroke="#334155" tick={{ fill: '#64748b', fontSize: 11 }} axisLine={false} tickLine={false} />
                                                <RechartsTooltip contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', borderRadius: 12 }} itemStyle={{ color: '#f8fafc' }} />
                                                <Bar dataKey="count" name="Tâches Uniques" radius={[6, 6, 0, 0]} maxBarSize={55}>
                                                    {taskCountData.map((entry, i) => (
                                                        <Cell key={i} fill={entry.color} />
                                                    ))}
                                                </Bar>
                                            </BarChart>
                                        </ResponsiveContainer>
                                    </div>
                                    <div className="space-y-2.5">
                                        {taskCountData.map(item => (
                                            <div key={item.name} className="p-3.5 rounded-2xl bg-black/35 border border-white/[0.06] flex items-center justify-between">
                                                <div className="flex items-center gap-2.5">
                                                    <span className="w-3 h-3 rounded-full" style={{ backgroundColor: item.color }} />
                                                    <div>
                                                        <p className="text-xs font-black text-white">{item.name}</p>
                                                        <p className="text-[10px] text-slate-400">{item.shifts} poste(s) / créneaux générés</p>
                                                    </div>
                                                </div>
                                                <span className="text-xl font-black font-mono text-emerald-300">{item.count}</span>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            </div>
                        )}

                        {/* ═══ TAB 4: ORGANIZATIONAL STRUCTURE ═══ */}
                        {activeDashboardTab === 'org' && (
                            <div>
                                <h3 className="text-lg font-black text-white mb-1">Structure Organisationnelle des Équipes</h3>
                                <p className="text-xs text-slate-400 mb-6">
                                    Composition exacte par discipline : Pic Simultané sur site vs Total Mobilisé (Jour + Nuit)
                                </p>
                                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                                    {orgData.map(d => (
                                        <div key={d.discipline} className="bg-black/40 border border-white/[0.07] rounded-2xl p-5 hover:border-white/15 transition-all">
                                            <div className="flex items-center justify-between gap-2 mb-4">
                                                <div className="flex items-center gap-2.5">
                                                    <div className="w-3 h-3 rounded-full" style={{ backgroundColor: d.color }} />
                                                    <h4 className="text-sm font-black text-white uppercase tracking-wider">{d.discipline}</h4>
                                                </div>
                                                <span className="text-[10px] font-bold text-slate-400">
                                                    ☀️ {d.dayTeams} J · 🌙 {d.nightTeams} N
                                                </span>
                                            </div>
                                            <div className="grid grid-cols-3 gap-2 mb-4">
                                                <div className="text-center p-2.5 rounded-xl bg-white/[0.02]">
                                                    <p className="text-2xl font-black text-white font-mono">{d.teamCount}</p>
                                                    <p className="text-[9px] text-slate-500 uppercase tracking-widest font-bold">Équipes</p>
                                                </div>
                                                <div className="text-center p-2.5 rounded-xl bg-cyan-500/10 border border-cyan-500/20">
                                                    <p className="text-2xl font-black text-cyan-300 font-mono">{d.peakSimultaneous}</p>
                                                    <p className="text-[9px] text-cyan-300/80 uppercase tracking-widest font-bold">Pic Site</p>
                                                </div>
                                                <div className="text-center p-2.5 rounded-xl bg-purple-500/10 border border-purple-500/20">
                                                    <p className="text-2xl font-black text-purple-300 font-mono">{d.totalPeople}</p>
                                                    <p className="text-[9px] text-purple-300/80 uppercase tracking-widest font-bold">Mobilisé J+N</p>
                                                </div>
                                            </div>
                                            <div className="space-y-1.5">
                                                {d.breakdown.map(b => (
                                                    <div key={b.size} className="flex items-center justify-between text-xs bg-white/[0.03] rounded-lg px-3 py-1.5">
                                                        <span className="text-slate-300">
                                                            {b.count} équipe{b.count > 1 ? 's' : ''} de <span className="font-bold text-white">{b.size}</span> pers.
                                                        </span>
                                                        <span className="font-mono font-bold text-slate-400">= {b.size * b.count} p.</span>
                                                    </div>
                                                ))}
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        )}
                    </div>
                </div>

                {/* ── COMPACT, FILTERABLE TEAM DIRECTORY (REPLACES 6-METER UNFOLDED WALL!) ── */}
                <div className="bg-[#091022] border border-white/[0.08] rounded-3xl p-6 space-y-5">
                    <div className="flex flex-wrap items-center justify-between gap-4">
                        <div>
                            <h3 className="text-lg font-black text-white">Répertoire des Équipes &amp; Planning Détaillé</h3>
                            <p className="text-xs text-slate-400">
                                Triées dans l&apos;ordre naturel (EQ1 → EQ2 → EQ3…). Cliquez sur une équipe pour déplier ses postes ou ouvrir son Gantt.
                            </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2.5">
                            <input
                                type="text"
                                value={directorySearch}
                                onChange={e => setDirectorySearch(e.target.value)}
                                placeholder="🔍 Rechercher équipe, tâche, équipement..."
                                className="bg-[#050914] border border-white/10 focus:border-emerald-500/50 rounded-xl px-3.5 py-2 text-xs text-white placeholder-slate-500 focus:outline-none w-64"
                            />
                            <button
                                type="button"
                                onClick={() => toggleAllTeamsExpand(true)}
                                className="px-3 py-2 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 text-[11px] font-bold text-slate-300"
                            >
                                Tout déplier
                            </button>
                            <button
                                type="button"
                                onClick={() => toggleAllTeamsExpand(false)}
                                className="px-3 py-2 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 text-[11px] font-bold text-slate-300"
                            >
                                Tout replier
                            </button>
                        </div>
                    </div>

                    {/* Discipline Filter Pills */}
                    <div className="flex flex-wrap items-center gap-2">
                        <button
                            type="button"
                            onClick={() => setDirectoryDiscFilter('ALL')}
                            className={`px-3.5 py-1.5 rounded-xl text-xs font-black transition-all border ${
                                directoryDiscFilter === 'ALL'
                                    ? 'bg-emerald-500 text-slate-950 border-emerald-400'
                                    : 'bg-white/[0.03] text-slate-400 border-white/10 hover:text-white'
                            }`}
                        >
                            Toutes ({totalTeams})
                        </button>
                        {groupedData.map(g => (
                            <button
                                key={g.disciplineName}
                                type="button"
                                onClick={() => setDirectoryDiscFilter(g.disciplineName)}
                                className={`px-3.5 py-1.5 rounded-xl text-xs font-black transition-all border flex items-center gap-2 ${
                                    directoryDiscFilter === g.disciplineName
                                        ? 'bg-white/15 text-white border-white/30'
                                        : 'bg-white/[0.03] text-slate-400 border-white/10 hover:text-white'
                                }`}
                            >
                                <span className="w-2 h-2 rounded-full" style={{ backgroundColor: disciplineColorMap[g.disciplineName] }} />
                                <span>{g.disciplineName}</span>
                                <span className="font-mono text-[10px] opacity-75">({g.subTeams.length})</span>
                            </button>
                        ))}
                    </div>

                    {/* Discipline Sections with Compact Expandable Team Cards */}
                    <div className="space-y-6">
                        {filteredDirectoryGroups.map(discipline => (
                            <div key={discipline.disciplineName} className="rounded-2xl border border-white/[0.07] bg-[#060b17] overflow-hidden">
                                <div className="px-5 py-3.5 border-b border-white/[0.06] bg-white/[0.02] flex flex-wrap items-center justify-between gap-3">
                                    <div className="flex items-center gap-2.5">
                                        <span className="w-3 h-3 rounded-full" style={{ backgroundColor: disciplineColorMap[discipline.disciplineName] }} />
                                        <h4 className="text-sm font-black text-white uppercase tracking-wider">{discipline.disciplineName}</h4>
                                        <span className="text-xs text-slate-400 font-semibold">
                                            ({discipline.subTeams.length} équipe{discipline.subTeams.length > 1 ? 's' : ''})
                                        </span>
                                    </div>
                                    <div className="flex flex-wrap items-center gap-3 text-xs font-mono">
                                        <span className="px-2.5 py-1 rounded-lg bg-cyan-500/10 border border-cyan-500/25 text-cyan-300 font-bold">
                                            Pic Site : {discipline.kpis.peakSimultaneous} p.
                                        </span>
                                        <span className="px-2.5 py-1 rounded-lg bg-purple-500/10 border border-purple-500/25 text-purple-300 font-bold">
                                            Mobilisé J+N : {discipline.kpis.totalPersonnel} p.
                                        </span>
                                        <span className="px-2.5 py-1 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-emerald-300 font-bold">
                                            {discipline.kpis.totalManHours.toFixed(0)} H-H
                                        </span>
                                    </div>
                                </div>

                                <div className="p-4 grid grid-cols-1 xl:grid-cols-2 gap-3">
                                    {discipline.subTeams.map(team => {
                                        const isExpanded = !!expandedTeams[team.name];
                                        const totalDurationInTeam = team.tasks.reduce((sum, t) => sum + t.duration, 0);
                                        const firstStart = team.tasks[0]?.startTime;
                                        const lastEnd = team.tasks[team.tasks.length - 1]?.endTime;

                                        return (
                                            <div
                                                key={team.name}
                                                className={`rounded-2xl border transition-all ${
                                                    isExpanded
                                                        ? 'xl:col-span-2 border-emerald-500/35 bg-[#0b1326]'
                                                        : 'border-white/[0.06] bg-white/[0.02] hover:border-white/[0.14]'
                                                }`}
                                            >
                                                <div
                                                    onClick={() => setExpandedTeams(prev => ({ ...prev, [team.name]: !prev[team.name] }))}
                                                    className="px-4 py-3 cursor-pointer flex flex-wrap items-center justify-between gap-3"
                                                >
                                                    <div className="flex items-center gap-2.5 min-w-0">
                                                        <span className="font-black text-white text-sm">{team.displayName}</span>
                                                        <span className="px-2 py-0.5 rounded-md bg-blue-500/15 border border-blue-500/30 text-blue-300 font-mono text-[11px] font-black">
                                                            {team.size} pers.
                                                        </span>
                                                        <span className={`px-2 py-0.5 rounded-md text-[10px] font-black border ${
                                                            team.shiftRole === 'NIGHT'
                                                                ? 'bg-indigo-500/15 border-indigo-500/30 text-indigo-300'
                                                                : 'bg-amber-500/12 border-amber-500/25 text-amber-300'
                                                        }`}>
                                                            {team.shiftRole === 'NIGHT' ? '🌙 Nuit' : team.shiftRole === 'DAY' ? '☀️ Jour' : '🔄 Mixte'}
                                                        </span>
                                                        <span className="text-[11px] text-slate-400">
                                                            {team.uniqueTaskCount} tâche{team.uniqueTaskCount > 1 ? 's' : ''} ({team.tasks.length} poste{team.tasks.length > 1 ? 's' : ''}) · <strong className="text-slate-200">{totalDurationInTeam.toFixed(1)}h</strong>
                                                        </span>
                                                    </div>

                                                    <div className="flex items-center gap-2.5 ml-auto">
                                                        {firstStart && lastEnd && (
                                                            <span className="text-[10px] font-mono text-slate-400 hidden sm:inline">
                                                                {firstStart.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' })} → {lastEnd.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' })}
                                                            </span>
                                                        )}
                                                        <button
                                                            type="button"
                                                            onClick={e => {
                                                                e.stopPropagation();
                                                                setGanttModalData({ title: `Gantt : ${team.displayName}`, tasks: team.tasks });
                                                            }}
                                                            className="bg-white/[0.06] hover:bg-white/[0.12] text-slate-200 text-[11px] font-bold py-1 px-2.5 rounded-lg border border-white/10 transition-all"
                                                        >
                                                            📈 Gantt
                                                        </button>
                                                        <span className={`text-slate-400 text-xs transition-transform ${isExpanded ? 'rotate-180' : ''}`}>
                                                            ▾
                                                        </span>
                                                    </div>
                                                </div>

                                                {isExpanded && (
                                                    <div className="px-4 pb-4 pt-1 border-t border-white/[0.06] overflow-x-auto">
                                                        <table className="w-full text-left text-xs">
                                                            <thead className="text-slate-400">
                                                                <tr>
                                                                    <th className="px-3 py-2 font-bold text-[10px] uppercase tracking-wider">Mission / Poste</th>
                                                                    <th className="px-3 py-2 font-bold text-[10px] uppercase tracking-wider">Équipement</th>
                                                                    <th className="px-3 py-2 font-bold text-[10px] uppercase tracking-wider">Début</th>
                                                                    <th className="px-3 py-2 font-bold text-[10px] uppercase tracking-wider">Fin</th>
                                                                    <th className="px-3 py-2 font-bold text-[10px] uppercase tracking-wider text-right">Pers.</th>
                                                                    <th className="px-3 py-2 font-bold text-[10px] uppercase tracking-wider text-right">Durée</th>
                                                                </tr>
                                                            </thead>
                                                            <tbody className="divide-y divide-white/[0.05]">
                                                                {team.tasks.map((task, tIdx) => (
                                                                    <tr key={`${task.id}-${tIdx}`} className="hover:bg-white/[0.03]">
                                                                        <td className="px-3 py-2 text-slate-200 font-medium">{task.action}</td>
                                                                        <td className="px-3 py-2 text-slate-400">{task.equipment}</td>
                                                                        <td className="px-3 py-2 text-emerald-300 font-mono whitespace-nowrap">{formatDate(task.startTime)}</td>
                                                                        <td className="px-3 py-2 text-sky-300 font-mono whitespace-nowrap">{formatDate(task.endTime)}</td>
                                                                        <td className="px-3 py-2 text-right font-mono text-white font-bold">{task.manpower}</td>
                                                                        <td className="px-3 py-2 text-right font-mono text-slate-300">{task.duration.toFixed(1)}h</td>
                                                                    </tr>
                                                                ))}
                                                            </tbody>
                                                        </table>
                                                    </div>
                                                )}
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>
                        ))}
                    </div>
                </div>

                {/* ── OPTIONAL MULTI-DISCIPLINE COMBINED MISSIONS ── */}
                {results.scheduledTasks.some(t => t.multiDisciplineId) && (
                    <div className="bg-[#091022] border border-purple-500/25 rounded-3xl p-6 space-y-4">
                        <div className="flex items-center gap-3">
                            <span className="w-3 h-3 rounded-full bg-purple-400" />
                            <div>
                                <h3 className="text-lg font-black text-white">Missions Combinées Multi-Disciplines</h3>
                                <p className="text-xs text-slate-400">Interventions coordonnées impliquant plusieurs corps de métier simultanément</p>
                            </div>
                        </div>
                        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                            {Object.values(
                                results.scheduledTasks
                                    .filter(t => t.multiDisciplineId)
                                    .reduce((acc, task) => {
                                        const key = task.multiDisciplineId!;
                                        if (!acc[key]) acc[key] = [];
                                        acc[key].push(task);
                                        return acc;
                                    }, {} as Record<string, ScheduledTask[]>)
                            ).map((missionTasks, idx) => {
                                const mStart = new Date(Math.min(...missionTasks.map(t => t.startTime.getTime())));
                                const mEnd = new Date(Math.max(...missionTasks.map(t => t.endTime.getTime())));
                                const totalMp = missionTasks.reduce((s, t) => s + (t.manpower || 0), 0);
                                return (
                                    <div key={idx} className="rounded-2xl border border-purple-500/20 bg-[#060b17] p-4 space-y-2">
                                        <div className="flex items-center justify-between gap-2">
                                            <span className="font-black text-sm text-purple-200">{missionTasks[0]?.action}</span>
                                            <span className="px-2.5 py-0.5 rounded-lg bg-purple-500/15 border border-purple-500/30 text-purple-300 font-mono text-xs font-black">
                                                {totalMp} pers. combinées
                                            </span>
                                        </div>
                                        <p className="text-[11px] font-mono text-slate-400">
                                            {formatDate(mStart)} → {formatDate(mEnd)}
                                        </p>
                                        <div className="flex flex-wrap gap-1.5 pt-1">
                                            {missionTasks.map(mt => (
                                                <span key={mt.id} className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-white/[0.05] border border-white/10 text-slate-200">
                                                    {mt.discipline} ({mt.manpower}p)
                                                </span>
                                            ))}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                )}
            </div>

            <GanttModal
                isOpen={!!ganttModalData}
                onClose={() => setGanttModalData(null)}
                title={ganttModalData?.title || ''}
                tasks={ganttModalData?.tasks || []}
                parameters={parameters}
            />
            {results && (
                <TeamPlanningExportModal
                    isOpen={isExportModalOpen}
                    onClose={() => setIsExportModalOpen(false)}
                    results={results}
                    parameters={parameters}
                    isColdStopFlow={isColdStopFlow}
                />
            )}
            <TeamDetailModal
                isOpen={!!detailModalData}
                onClose={() => setDetailModalData(null)}
                data={detailModalData}
            />
            <ShutdownFlowStudioModal
                isOpen={flowStudioState.open}
                onClose={() => setFlowStudioState(prev => ({ ...prev, open: false }))}
                flowTasks={normalizeScheduledTasksForFlow(results.scheduledTasks)}
                shutdownStart={parameters.shutdownStart}
                shutdownEnd={parameters.shutdownEnd}
                initialTab={flowStudioState.tab}
            />
        </div>
    );
};

export default TeamScheduleView;
