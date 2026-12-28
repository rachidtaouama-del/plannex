/**
 * teamAvailabilityEngine.ts
 * Core scheduling & interval-aware availability engine supporting:
 *   - Case 1 (24H / Continu): Alternating multi-team rotation with dynamic slot count (Math.ceil(24 / maxHoursPerShift))
 *   - Case 2 (Régulier / Journalier): Single team working maxHoursPerDay every day (7j/7) until task duration completes
 *   - Exact interval overlap checks across BOTH standard tasks and task.shiftAssignments (day & night teams)
 */

import type { SchedulingTaskData } from '../types';

export interface ShiftBlockItem {
    shiftIndex: number;
    slotIndex?: number; // 0 = Slot 1 (Jour), 1 = Slot 2 (Nuit), 2 = Slot 3...
    teamType: string;
    startTime: Date;
    endTime: Date;
    durationH: number;
    manpower: number;
}

export interface BusyInterval {
    taskId: number;
    taskName: string;
    start: Date;
    end: Date;
    manpower: number;
    isShiftBlock: boolean;
}

export interface BlockAvailabilityDetail {
    shiftIndex: number;
    startTime: Date;
    endTime: Date;
    isFree: boolean;
    conflictReason?: 'overlap' | 'quota_24h';
    conflictTask?: string;
}

export interface TeamSlotAvailability {
    teamType: string;
    status: 'free' | 'partial' | 'busy';
    conflictCount: number;
    totalBlocksChecked: number;
    firstConflictReason?: 'overlap' | 'quota_24h';
    firstConflictTask?: string;
    firstConflictStart?: Date;
    firstConflictEnd?: Date;
    nextFreeAfter?: Date;
    manpower: number;
    manpowerMatch: boolean;
    /** Evidence fields for planner verification */
    previousTask?: { taskName: string; start: Date; end: Date; restHours: number };
    nextTask?: { taskName: string; start: Date; end: Date; gapHours: number };
    perBlockStatus: BlockAvailabilityDetail[];
    allBusyIntervals: BusyInterval[];
}

const EPSILON_MS = 60_000; // 1 minute tolerance for adjacent back-to-back shifts

/**
 * How many alternating teams are required to run 24h/24 with a given max shift length.
 * e.g. 12h -> 2 teams, 8h -> 3 teams, 6h -> 4 teams, 24h -> 1 team.
 */
export function getRotationTeamCount(maxHoursPerShift: number): number {
    if (!maxHoursPerShift || maxHoursPerShift >= 24) return 1;
    if (maxHoursPerShift <= 0) return 2;
    return Math.max(2, Math.ceil(24 / maxHoursPerShift));
}

/**
 * Generate a clean, collision-free next team name ("{Discipline} EQ1", "{Discipline} EQ2"...).
 */
export function getNextAvailableTeamName(
    existingTeams: string[],
    alreadyAssignedInModal: string[] = [],
    discipline?: string
): string {
    const taken = new Set(
        [...existingTeams, ...alreadyAssignedInModal].map(t => t.trim().toLowerCase())
    );
    const cleanDisc = String(discipline || '').trim();
    const prefix = cleanDisc ? `${cleanDisc} EQ` : 'EQ';
    let idx = 1;
    while (
        taken.has(`${prefix}${idx}`.toLowerCase()) ||
        taken.has(`${prefix} ${idx}`.toLowerCase()) ||
        taken.has(`eq${idx}`) ||
        taken.has(`équipe ${idx}`)
    ) {
        idx++;
    }
    return `${prefix}${idx}`;
}

/**
 * CASE 1: Build continuous 24H alternating shift blocks.
 * e.g. 48h @ 12h/shift -> 4 shifts alternating Slot 1, Slot 2, Slot 1, Slot 2 (2 days total).
 * e.g. 48h @ 8h/shift  -> 6 shifts alternating Slot 1, Slot 2, Slot 3, Slot 1, Slot 2, Slot 3 (2 days total).
 */
export function buildContinuous24HBlocks(
    taskStartDate: Date,
    totalHours: number,
    maxHoursPerShift: number,
    manpower: number,
    slotTeams: string[]
): ShiftBlockItem[] {
    const safeShiftH = Math.max(0.5, maxHoursPerShift || 12);
    const numSlots = Math.max(1, slotTeams.length || getRotationTeamCount(safeShiftH));
    const blocks: ShiftBlockItem[] = [];
    let remaining = totalHours;
    let shiftIndex = 1;
    let cursor = new Date(taskStartDate);

    while (remaining > 0.01 && shiftIndex <= 500) {
        const blockDuration = Math.min(remaining, safeShiftH);
        const start = new Date(cursor);
        const end = new Date(start.getTime() + blockDuration * 3_600_000);
        const slotIndex = (shiftIndex - 1) % numSlots;
        const teamType = slotTeams[slotIndex] || `EQ${slotIndex + 1}`;

        blocks.push({
            shiftIndex,
            slotIndex,
            teamType,
            startTime: start,
            endTime: end,
            durationH: blockDuration,
            manpower,
        });

        cursor = new Date(end);
        remaining -= blockDuration;
        shiftIndex++;
    }

    return blocks;
}

/**
 * CASE 2: Build Regular (daily) blocks for a single team working maxHoursPerDay every day (7j/7).
 * Example: 48h @ 8h/day starting 04/01 07:00 ->
 *   Day 1: 04/01 07:00 -> 15:00 (8h)
 *   Day 2: 05/01 07:00 -> 15:00 (8h)
 *   ...
 *   Day 6: 09/01 07:00 -> 15:00 (8h)
 * Handles starting inside a working day window or after the window cleanly.
 */
export function buildRegularDailyBlocks(
    taskStartDate: Date,
    totalHours: number,
    maxHoursPerDay: number,
    shiftStartTime: string,
    teamType: string,
    manpower: number
): ShiftBlockItem[] {
    const safeDailyH = Math.max(0.5, Math.min(24, maxHoursPerDay || 8));
    if (safeDailyH >= 24) {
        return [{
            shiftIndex: 1,
            slotIndex: 0,
            teamType,
            startTime: new Date(taskStartDate),
            endTime: new Date(taskStartDate.getTime() + totalHours * 3_600_000),
            durationH: totalHours,
            manpower,
        }];
    }

    const [shH = 7, shM = 0] = (shiftStartTime || '07:00').split(':').map(Number);
    const blocks: ShiftBlockItem[] = [];
    let remaining = totalHours;
    let shiftIndex = 1;

    let cursor = new Date(taskStartDate);

    // Align cursor to the active daily work window [dayStart, dayEnd]
    const getWindowForDate = (ref: Date) => {
        const winStart = new Date(ref);
        winStart.setHours(shH, shM, 0, 0);
        const winEnd = new Date(winStart.getTime() + safeDailyH * 3_600_000);
        return { winStart, winEnd };
    };

    while (remaining > 0.01 && shiftIndex <= 365) {
        let { winStart, winEnd } = getWindowForDate(cursor);

        // If cursor is before today's shift start, snap to today's shift start
        if (cursor.getTime() < winStart.getTime()) {
            cursor = new Date(winStart);
        }
        // If cursor is at or past today's shift end, move to tomorrow's shift start
        else if (cursor.getTime() >= winEnd.getTime() - 1000) {
            const nextDay = new Date(winStart);
            nextDay.setDate(nextDay.getDate() + 1);
            cursor = nextDay;
            ({ winStart, winEnd } = getWindowForDate(cursor));
        }

        const availableTodayH = (winEnd.getTime() - cursor.getTime()) / 3_600_000;
        const blockDuration = Math.min(remaining, availableTodayH, safeDailyH);
        const start = new Date(cursor);
        const end = new Date(start.getTime() + blockDuration * 3_600_000);

        blocks.push({
            shiftIndex,
            slotIndex: 0,
            teamType,
            startTime: start,
            endTime: end,
            durationH: blockDuration,
            manpower,
        });

        remaining -= blockDuration;
        shiftIndex++;

        // Advance cursor to next day's shift start for the remaining work
        if (remaining > 0.01) {
            const nextDay = new Date(winStart);
            nextDay.setDate(nextDay.getDate() + 1);
            cursor = nextDay;
        }
    }

    return blocks;
}

/**
 * Extract ALL exact busy intervals for a given (discipline, teamType) across scheduled tasks.
 * Reads BOTH `task.shiftAssignments` (for 24H rotations AND regular multi-day blocks)
 * AND standard tasks without `shiftAssignments`.
 */
export function getTeamBusyIntervals(
    scheduledTasks: SchedulingTaskData[],
    discipline: string,
    teamType: string,
    excludeTaskIds?: Set<number>
): BusyInterval[] {
    const intervals: BusyInterval[] = [];
    const normTeam = teamType.trim().toLowerCase();

    scheduledTasks.forEach(task => {
        if (!task.isScheduled || task.DISCIPLINE !== discipline) return;
        if (excludeTaskIds && excludeTaskIds.has(task.id)) return;

        if (task.shiftAssignments && task.shiftAssignments.length > 0) {
            task.shiftAssignments.forEach(s => {
                if (s.teamType && s.teamType.trim().toLowerCase() === normTeam) {
                    const st = s.startTime instanceof Date ? s.startTime : new Date(s.startTime);
                    const en = s.endTime instanceof Date ? s.endTime : new Date(s.endTime);
                    if (!isNaN(st.getTime()) && !isNaN(en.getTime())) {
                        intervals.push({
                            taskId: task.id,
                            taskName: task['GLOBAL TASKS'] || `Tâche #${task.id}`,
                            start: st,
                            end: en,
                            manpower: s.manpower || task.EFFECTIF || 1,
                            isShiftBlock: true,
                        });
                    }
                }
            });
        } else if (
            task["TYPE D'EQUIPE"] &&
            task["TYPE D'EQUIPE"].trim().toLowerCase() === normTeam &&
            task['START DATE'] &&
            task['END DATE']
        ) {
            const st = task['START DATE'] instanceof Date ? task['START DATE'] : new Date(task['START DATE']);
            const en = task['END DATE'] instanceof Date ? task['END DATE'] : new Date(task['END DATE']);
            if (!isNaN(st.getTime()) && !isNaN(en.getTime())) {
                intervals.push({
                    taskId: task.id,
                    taskName: task['GLOBAL TASKS'] || `Tâche #${task.id}`,
                    start: st,
                    end: en,
                    manpower: task.EFFECTIF || 1,
                    isShiftBlock: false,
                });
            }
        }
    });

    intervals.sort((a, b) => a.start.getTime() - b.start.getTime());
    return intervals;
}

/**
 * Collect all unique existing teams for a discipline (including teams from shiftAssignments).
 */
export function getAllTeamsForDiscipline(
    scheduledTasks: SchedulingTaskData[],
    discipline: string
): string[] {
    const teamSet = new Set<string>();
    scheduledTasks.forEach(task => {
        if (!task.isScheduled || task.DISCIPLINE !== discipline) return;
        if (task.shiftAssignments && task.shiftAssignments.length > 0) {
            task.shiftAssignments.forEach(s => {
                if (s.teamType) teamSet.add(s.teamType.trim());
            });
        } else if (task["TYPE D'EQUIPE"]) {
            teamSet.add(task["TYPE D'EQUIPE"].trim());
        }
    });
    return Array.from(teamSet).sort((a, b) => {
        const numA = parseInt(a.replace(/[^0-9]/g, ''), 10);
        const numB = parseInt(b.replace(/[^0-9]/g, ''), 10);
        if (!isNaN(numA) && !isNaN(numB)) return numA - numB;
        return a.localeCompare(b);
    });
}

/**
 * Check exact availability of a candidate existing team against a set of proposed shift blocks,
 * enforcing BOTH:
 *   1. Zero direct time overlap
 *   2. Rolling 24h work-hour quota (mandatory rest: usedHoursIn24h + blockDuration <= maxHoursPer24h)
 * Returns full planner evidence (previous task + rest hours, next task, per-shift check, history).
 */
export function checkTeamAvailabilityForBlocks(
    scheduledTasks: SchedulingTaskData[],
    discipline: string,
    teamType: string,
    candidateBlocks: { shiftIndex?: number; startTime: Date; endTime: Date }[],
    requiredManpower: number,
    excludeTaskIds?: Set<number>,
    maxHoursPer24h: number = 12
): TeamSlotAvailability {
    const busy = getTeamBusyIntervals(scheduledTasks, discipline, teamType, excludeTaskIds);
    const manpower = busy.length > 0 ? Math.max(...busy.map(b => b.manpower)) : 0;
    const manpowerMatch = manpower === 0 || manpower === requiredManpower;
    const safeMax24h = maxHoursPer24h > 0 && maxHoursPer24h < 24 ? maxHoursPer24h : 24;
    const DAY_MS = 24 * 3_600_000;

    let conflictCount = 0;
    let firstConflictReason: 'overlap' | 'quota_24h' | undefined;
    let firstConflictTask: string | undefined;
    let firstConflictStart: Date | undefined;
    let firstConflictEnd: Date | undefined;
    let latestConflictEnd = 0;

    const perBlockStatus: BlockAvailabilityDetail[] = candidateBlocks.map((blk, i) => {
        const bStart = blk.startTime.getTime();
        const bEnd = blk.endTime.getTime();
        const blockH = Math.max(0, (bEnd - bStart) / 3_600_000);

        // Rule 1: Direct time overlap
        const directHit = busy.find(iv => {
            const ivStart = iv.start.getTime();
            const ivEnd = iv.end.getTime();
            return Math.min(bEnd, ivEnd) - Math.max(bStart, ivStart) > EPSILON_MS;
        });

        if (directHit) {
            conflictCount++;
            if (!firstConflictTask) {
                firstConflictReason = 'overlap';
                firstConflictTask = directHit.taskName;
                firstConflictStart = directHit.start;
                firstConflictEnd = directHit.end;
            }
            if (directHit.end.getTime() > latestConflictEnd) {
                latestConflictEnd = directHit.end.getTime();
            }
            return {
                shiftIndex: blk.shiftIndex ?? i + 1,
                startTime: blk.startTime,
                endTime: blk.endTime,
                isFree: false,
                conflictReason: 'overlap',
                conflictTask: directHit.taskName,
            };
        }

        // Rule 2: Rolling 24h quota / mandatory rest check (prevents day+night 24h/24 non-stop on same team)
        if (safeMax24h < 24 && busy.length > 0) {
            const winPrevStart = bEnd - DAY_MS;
            const winPrevEnd = bEnd;
            const winNextStart = bStart;
            const winNextEnd = bStart + DAY_MS;

            let usedPrev24 = 0;
            let usedNext24 = 0;
            let quotaContributor: BusyInterval | undefined;

            busy.forEach(iv => {
                const ivS = iv.start.getTime();
                const ivE = iv.end.getTime();
                const ovPrev = Math.max(0, Math.min(ivE, winPrevEnd) - Math.max(ivS, winPrevStart)) / 3_600_000;
                const ovNext = Math.max(0, Math.min(ivE, winNextEnd) - Math.max(ivS, winNextStart)) / 3_600_000;
                if (ovPrev > 0.02) {
                    usedPrev24 += ovPrev;
                    if (!quotaContributor) quotaContributor = iv;
                }
                if (ovNext > 0.02) {
                    usedNext24 += ovNext;
                    if (!quotaContributor) quotaContributor = iv;
                }
            });

            if (usedPrev24 + blockH > safeMax24h + 0.08 || usedNext24 + blockH > safeMax24h + 0.08) {
                conflictCount++;
                const causeName = quotaContributor?.taskName || 'Charge max 24h atteinte';
                if (!firstConflictTask) {
                    firstConflictReason = 'quota_24h';
                    firstConflictTask = causeName;
                    firstConflictStart = quotaContributor?.start;
                    firstConflictEnd = quotaContributor?.end;
                }
                if (quotaContributor && quotaContributor.end.getTime() > latestConflictEnd) {
                    latestConflictEnd = quotaContributor.end.getTime();
                }
                return {
                    shiftIndex: blk.shiftIndex ?? i + 1,
                    startTime: blk.startTime,
                    endTime: blk.endTime,
                    isFree: false,
                    conflictReason: 'quota_24h',
                    conflictTask: `Repos requis (${causeName})`,
                };
            }
        }

        return {
            shiftIndex: blk.shiftIndex ?? i + 1,
            startTime: blk.startTime,
            endTime: blk.endTime,
            isFree: true,
        };
    });

    // Compute previous task (last interval ending <= first block start) and next task (first starting >= last block end)
    let previousTask: TeamSlotAvailability['previousTask'];
    let nextTask: TeamSlotAvailability['nextTask'];

    if (candidateBlocks.length > 0 && busy.length > 0) {
        const firstStartMs = Math.min(...candidateBlocks.map(b => b.startTime.getTime()));
        const lastEndMs = Math.max(...candidateBlocks.map(b => b.endTime.getTime()));

        const prevCandidates = busy.filter(iv => iv.end.getTime() <= firstStartMs + EPSILON_MS);
        if (prevCandidates.length > 0) {
            const lastPrev = prevCandidates.reduce((best, cur) =>
                cur.end.getTime() > best.end.getTime() ? cur : best
            );
            previousTask = {
                taskName: lastPrev.taskName,
                start: lastPrev.start,
                end: lastPrev.end,
                restHours: Math.max(0, (firstStartMs - lastPrev.end.getTime()) / 3_600_000),
            };
        }

        const nextCandidates = busy.filter(iv => iv.start.getTime() >= lastEndMs - EPSILON_MS);
        if (nextCandidates.length > 0) {
            const firstNext = nextCandidates.reduce((best, cur) =>
                cur.start.getTime() < best.start.getTime() ? cur : best
            );
            nextTask = {
                taskName: firstNext.taskName,
                start: firstNext.start,
                end: firstNext.end,
                gapHours: Math.max(0, (firstNext.start.getTime() - lastEndMs) / 3_600_000),
            };
        }
    }

    const totalBlocksChecked = candidateBlocks.length;
    const status: TeamSlotAvailability['status'] =
        conflictCount === 0
            ? 'free'
            : conflictCount >= totalBlocksChecked
                ? 'busy'
                : 'partial';

    return {
        teamType,
        status,
        conflictCount,
        totalBlocksChecked,
        firstConflictReason,
        firstConflictTask,
        firstConflictStart,
        firstConflictEnd,
        nextFreeAfter: latestConflictEnd > 0 ? new Date(latestConflictEnd) : undefined,
        manpower,
        manpowerMatch,
        previousTask,
        nextTask,
        perBlockStatus,
        allBusyIntervals: busy,
    };
}

