import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { CalculationResults, ScheduledTask, AppParameters } from '../types';

export interface TeamPlanningExportOptions {
    includeDashboard: boolean;
    reportTitle?: string;
    reportSubtitle?: string;
    showGeneratedDate?: boolean;
    histogramStyle?: 'table' | 'cards';
    contentFilters: {
        maintenanceType: string[];
        discipline: string[];
        manpower?: number;
    };
}

// --- SHARED UTILITIES ---
const BRAND_COLORS = {
    navy: [15, 23, 42] as [number, number, number],
    slate700: [51, 65, 85] as [number, number, number],
    slate500: [100, 116, 139] as [number, number, number],
    slate300: [148, 163, 184] as [number, number, number],
    blue: [59, 130, 246] as [number, number, number],
    cyan: [8, 145, 178] as [number, number, number],
    emerald: [16, 185, 129] as [number, number, number],
    amber: [245, 158, 11] as [number, number, number],
    purple: [124, 58, 237] as [number, number, number],
    red: [239, 68, 68] as [number, number, number],
    white: [255, 255, 255] as [number, number, number],
    lightBg: [248, 250, 252] as [number, number, number],
    cardBorder: [226, 232, 240] as [number, number, number],
};

const DISC_COLORS = [
    '#f59e0b', '#10b981', '#3b82f6', '#8b5cf6', '#ef4444', '#ec4899',
    '#06b6d4', '#84cc16', '#f97316', '#6366f1', '#14b8a6', '#e11d48',
    '#a855f7', '#22c55e', '#eab308', '#0ea5e9', '#d946ef', '#64748b',
];

/**
 * Sanitize any string for jsPDF built-in Helvetica (ISO-8859-1 / Latin-1 safe).
 * Prevents UTF-16 fallback corruption (`?0?8?:?0?0? !'`) caused by unsupported Unicode
 * glyphs such as `→` (U+2192), smart quotes, em-dashes, bullets, or emojis, while
 * preserving 100% of French accented characters (é, è, ê, à, ç, ô, û, î...).
 */
const pdfSafe = (input: unknown): string => {
    if (input === null || input === undefined) return '';
    return String(input)
        .replace(/[\u2192\u2794\u279C\u27A1]/g, '-')
        .replace(/[\u2190]/g, '<-')
        .replace(/[\u2013\u2014\u2212]/g, '-')
        .replace(/[\u2018\u2019\u02BC]/g, "'")
        .replace(/[\u201C\u201D]/g, '"')
        .replace(/[\u2022\u25CF\u25AA]/g, '|')
        .replace(/\u2026/g, '...')
        .replace(/\u00A0|\u202F/g, ' ')
        // Strip any remaining non-Latin-1 codepoints (> U+00FF) so Helvetica never breaks
        .replace(/[^\x00-\xFF]/g, '')
        .replace(/\s{2,}/g, ' ')
        .trim();
};

const naturalCompare = (a: string, b: string): number =>
    a.localeCompare(b, 'fr', { numeric: true, sensitivity: 'base' });

const formatTeamDisplayName = (teamName: string, discipline?: string): string => {
    const raw = String(teamName || '').trim();
    const disc = String(discipline || '').trim();
    if (!disc || !raw) return pdfSafe(raw);
    if (raw.toLowerCase().startsWith(disc.toLowerCase() + ' ')) {
        const stripped = raw.slice(disc.length).trim();
        if (stripped) return pdfSafe(stripped);
    }
    return pdfSafe(raw);
};

const stripShiftSuffix = (action: string): string =>
    pdfSafe(action.replace(/\s*\[S\d+\]\s*$/i, '').trim());

const extractShiftNumber = (action: string): number | null => {
    const m = action.match(/\[S(\d+)\]\s*$/i);
    return m ? parseInt(m[1], 10) : null;
};

/**
 * Expand multi-shift / calendar-sliced tasks into individual shift entries per real team
 * (`${task.discipline} ${shift.teamType}`), matching `TeamScheduleView.tsx` 100%.
 */
const expandToGranularTasks = (tasks: ScheduledTask[]): ScheduledTask[] =>
    tasks.flatMap(task => {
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

const formatDate = (date: Date | string, withTime: boolean = true): string => {
    if (!date) return 'N/A';
    const d = typeof date === 'string' ? new Date(date) : date;
    const options: Intl.DateTimeFormatOptions = { day: '2-digit', month: 'long', year: 'numeric' };
    if (withTime) { options.hour = '2-digit'; options.minute = '2-digit'; }
    return pdfSafe(d.toLocaleString('fr-FR', options));
};

const formatShortDateTime = (date: Date): string => {
    if (!date || isNaN(date.getTime())) return 'N/A';
    const dd = String(date.getDate()).padStart(2, '0');
    const mm = String(date.getMonth() + 1).padStart(2, '0');
    const hh = String(date.getHours()).padStart(2, '0');
    const mi = String(date.getMinutes()).padStart(2, '0');
    return `${dd}/${mm} ${hh}:${mi}`;
};

const formatFullDateTime = (date: Date): string => {
    if (!date || isNaN(date.getTime())) return 'N/A';
    const dd = String(date.getDate()).padStart(2, '0');
    const mm = String(date.getMonth() + 1).padStart(2, '0');
    const yyyy = date.getFullYear();
    const hh = String(date.getHours()).padStart(2, '0');
    const mi = String(date.getMinutes()).padStart(2, '0');
    return `${dd}/${mm}/${yyyy} ${hh}:${mi}`;
};

const fmtHHMM = (d: Date): string => {
    const hh = String(d.getHours()).padStart(2, '0');
    const mi = String(d.getMinutes()).padStart(2, '0');
    return `${hh}:${mi}`;
};

const fmtEndHHMM = (d: Date, dayStartMs: number): string => {
    if (Math.abs(d.getTime() - (dayStartMs + 24 * 3600000)) <= 60000) return '24:00';
    return fmtHHMM(d);
};

const getLocalDateKey = (date: Date): string =>
    `${date.getFullYear()}-${(date.getMonth() + 1).toString().padStart(2, '0')}-${date.getDate().toString().padStart(2, '0')}`;

const parseLocalDateKey = (dayKey: string): Date =>
    new Date(`${dayKey}T00:00:00`);

const hexToRgb = (hex: string): [number, number, number] => {
    const bigint = parseInt(hex.replace('#', ''), 16);
    return [(bigint >> 16) & 255, (bigint >> 8) & 255, bigint & 255];
};

export interface PeakCohortSegment {
    startMs: number;
    endMs: number;
    manpower: number;
    teams: { teamKey: string; teamDisplay: string; discipline: string; manpower: number }[];
}

/**
 * Exact elementary-interval sweep-line analysis:
 * 1. Finds the true simultaneous peak manpower (`peak`).
 * 2. Partitions the window by all start/end timestamps so that when a Day cohort (08:00-20:00)
 *    hands over to an equal-size Night cohort (20:00-24:00), BOTH distinct cohorts are identified
 *    cleanly instead of merging into a misleading `08:00 - 24:00` block showing only Day teams!
 */
const analyzePeakCohorts = (
    tasks: ScheduledTask[],
    dayStartTs?: number,
    dayEndTs?: number
): { peak: number; peakStart: number | null; peakEnd: number | null; cohorts: PeakCohortSegment[] } => {
    if (tasks.length === 0) return { peak: 0, peakStart: null, peakEnd: null, cohorts: [] };

    const clipped: {
        teamKey: string;
        teamDisplay: string;
        discipline: string;
        manpower: number;
        start: number;
        end: number;
    }[] = [];
    const timePointsSet = new Set<number>();

    tasks.forEach(task => {
        const tStart = task.startTime.getTime();
        const tEnd = task.endTime.getTime();
        const start = dayStartTs !== undefined ? Math.max(tStart, dayStartTs) : tStart;
        const end = dayEndTs !== undefined ? Math.min(tEnd, dayEndTs) : tEnd;
        if (start < end) {
            clipped.push({
                teamKey: task.team,
                teamDisplay: formatTeamDisplayName(task.team, task.discipline),
                discipline: pdfSafe(task.discipline),
                manpower: task.manpower || 0,
                start,
                end,
            });
            timePointsSet.add(start);
            timePointsSet.add(end);
        }
    });

    if (clipped.length === 0) return { peak: 0, peakStart: null, peakEnd: null, cohorts: [] };

    const pts = Array.from(timePointsSet).sort((a, b) => a - b);
    let peak = 0;

    const elementary: {
        startMs: number;
        endMs: number;
        manpower: number;
        signature: string;
        teams: { teamKey: string; teamDisplay: string; discipline: string; manpower: number }[];
    }[] = [];

    for (let i = 0; i < pts.length - 1; i++) {
        const s = pts[i];
        const e = pts[i + 1];
        if (e <= s) continue;
        const mid = (s + e) / 2;
        const active = clipped.filter(c => c.start <= mid && c.end > mid);
        if (active.length === 0) continue;

        // Deduplicate by teamKey within the same instant just in case
        const byTeam = new Map<string, { teamKey: string; teamDisplay: string; discipline: string; manpower: number }>();
        active.forEach(a => {
            const prev = byTeam.get(a.teamKey);
            if (!prev || a.manpower > prev.manpower) {
                byTeam.set(a.teamKey, {
                    teamKey: a.teamKey,
                    teamDisplay: a.teamDisplay,
                    discipline: a.discipline,
                    manpower: a.manpower,
                });
            }
        });
        const teamsList = Array.from(byTeam.values()).sort((a, b) => naturalCompare(a.teamDisplay, b.teamDisplay));
        const mp = teamsList.reduce((acc, t) => acc + t.manpower, 0);
        if (mp > peak) peak = mp;
        const signature = teamsList.map(t => `${t.teamKey}:${t.manpower}`).join('|');
        elementary.push({ startMs: s, endMs: e, manpower: mp, signature, teams: teamsList });
    }

    if (peak === 0) return { peak: 0, peakStart: null, peakEnd: null, cohorts: [] };

    // Merge consecutive peak intervals ONLY when they share the exact same team cohort signature
    const cohorts: PeakCohortSegment[] = [];
    for (const seg of elementary) {
        if (seg.manpower !== peak) continue;
        const prev = cohorts[cohorts.length - 1];
        if (prev && prev.endMs === seg.startMs) {
            const prevSig = prev.teams.map(t => `${t.teamKey}:${t.manpower}`).join('|');
            if (prevSig === seg.signature) {
                prev.endMs = seg.endMs;
                continue;
            }
        }
        cohorts.push({
            startMs: seg.startMs,
            endMs: seg.endMs,
            manpower: seg.manpower,
            teams: seg.teams,
        });
    }

    return {
        peak,
        peakStart: cohorts[0]?.startMs ?? null,
        peakEnd: cohorts[0]?.endMs ?? null,
        cohorts,
    };
};

const calculateDailyPeakManpower = (tasks: ScheduledTask[], dayStartTs?: number, dayEndTs?: number): number =>
    analyzePeakCohorts(tasks, dayStartTs, dayEndTs).peak;

const computeTotalMobilizedPeople = (granularTasks: ScheduledTask[]): number => {
    const teamMaxMp = new Map<string, number>();
    granularTasks.forEach(t => {
        teamMaxMp.set(t.team, Math.max(teamMaxMp.get(t.team) || 0, t.manpower || 0));
    });
    let total = 0;
    teamMaxMp.forEach(mp => { total += mp; });
    return total;
};

/**
 * Format compact nominative list so 9 teams of 12p read super cleanly without clutter,
 * while still naming every single team explicitly for mathematical proof!
 * Example: `Exploitation EQ1 (2p) + Fumisterie EQ3, EQ5, EQ7, EQ9, EQ11, EQ13, EQ15, EQ17, EQ19 (9 x 12p = 108p) = 110 pers.`
 */
const formatCohortProofEquation = (
    teams: { teamDisplay: string; discipline: string; manpower: number }[],
    totalPeak: number
): string => {
    if (teams.length <= 5) {
        return `${teams.map(t => `${t.teamDisplay} (${t.manpower}p)`).join(' + ')} = ${totalPeak} pers.`;
    }
    // Group by (discipline, manpower) to keep every team name visible in compact form
    const groups = new Map<string, { discipline: string; manpower: number; names: string[] }>();
    teams.forEach(t => {
        const key = `${t.discipline}__${t.manpower}`;
        if (!groups.has(key)) groups.set(key, { discipline: t.discipline, manpower: t.manpower, names: [] });
        // Strip repeated discipline prefix inside a homogeneous discipline group for brevity
        const shortName = t.teamDisplay.toLowerCase().startsWith(t.discipline.toLowerCase() + ' ')
            ? t.teamDisplay.slice(t.discipline.length).trim()
            : t.teamDisplay;
        groups.get(key)!.names.push(shortName);
    });
    const parts: string[] = [];
    groups.forEach(g => {
        if (g.names.length === 1) {
            const full = g.names[0].toLowerCase().startsWith(g.discipline.toLowerCase())
                ? g.names[0]
                : `${g.discipline} ${g.names[0]}`;
            parts.push(`${full} (${g.manpower}p)`);
        } else {
            parts.push(`${g.discipline} [${g.names.join(', ')}] (${g.names.length}x${g.manpower}p=${g.names.length * g.manpower}p)`);
        }
    });
    return `${parts.join(' + ')} = ${totalPeak} pers.`;
};

const drawSectionDivider = (doc: jsPDF, y: number, pageWidth: number, margin: number) => {
    doc.setDrawColor(...BRAND_COLORS.cardBorder);
    doc.setLineWidth(0.3);
    doc.line(margin, y, pageWidth - margin, y);
};

// --- CINEMATIC COVER PAGE ---
const drawTeamPlanningCoverPage = (
    doc: jsPDF,
    results: CalculationResults,
    parameters: AppParameters,
    options?: TeamPlanningExportOptions,
    filter?: { start: Date; end: Date } | null
) => {
    const W = doc.internal.pageSize.getWidth();
    const H = doc.internal.pageSize.getHeight();

    const DARK: [number, number, number] = [8, 12, 24];
    const PANEL: [number, number, number] = [12, 18, 35];
    const EMERD: [number, number, number] = [16, 185, 129];
    const CYAN: [number, number, number] = [6, 182, 212];
    const BLUE: [number, number, number] = [59, 130, 246];
    const PURP: [number, number, number] = [168, 85, 247];
    const ORANG: [number, number, number] = [249, 115, 22];
    const TWHT: [number, number, number] = [248, 250, 252];
    const TMUT: [number, number, number] = [148, 163, 184];
    const TSUB: [number, number, number] = [100, 116, 139];

    const granular = expandToGranularTasks(results.scheduledTasks);

    doc.setFillColor(...DARK);
    doc.rect(0, 0, W, H, 'F');

    doc.setDrawColor(...EMERD);
    doc.setLineWidth(0.25);
    for (let i = 0; i <= 14; i++) {
        const x0 = W * 0.55 + i * 13;
        doc.setGState(new (doc as any).GState({ opacity: 0.04 + i * 0.004 }));
        doc.line(x0, 0, x0 + H, H);
    }
    doc.setGState(new (doc as any).GState({ opacity: 1 }));

    const pW = 18;
    doc.setFillColor(...PANEL);
    doc.rect(0, 0, pW, H, 'F');
    const aW = 3;
    doc.setFillColor(...EMERD); doc.rect(pW - aW, 0, aW, H * 0.40, 'F');
    doc.setFillColor(...BLUE); doc.rect(pW - aW, H * 0.40, aW, H * 0.25, 'F');
    doc.setFillColor(...PURP); doc.rect(pW - aW, H * 0.65, aW, H * 0.20, 'F');
    doc.setFillColor(...ORANG); doc.rect(pW - aW, H * 0.85, aW, H * 0.15, 'F');

    const tbH = 22;
    doc.setFillColor(...PANEL);
    doc.rect(pW, 0, W - pW, tbH, 'F');
    doc.setFillColor(...EMERD); doc.rect(pW, 0, (W - pW) * 0.55, 2, 'F');
    doc.setFillColor(...BLUE); doc.rect(pW + (W - pW) * 0.55, 0, (W - pW) * 0.45, 2, 'F');

    const lX = pW + 12, lY = tbH / 2;
    doc.setFillColor(...EMERD); doc.circle(lX, lY, 5, 'F');
    doc.setFillColor(...DARK); doc.circle(lX, lY, 3, 'F');
    doc.setFillColor(...EMERD); doc.circle(lX, lY, 1.2, 'F');
    doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.setTextColor(...TWHT);
    doc.text('PlanneX', lX + 8, lY + 4);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(6); doc.setTextColor(...EMERD);
    doc.text('I N T E L L I G E N C E   E N G I N E', lX + 8, lY + 8.5);

    const bW = 62;
    doc.setFillColor(...EMERD);
    doc.roundedRect(W - 14 - bW, 5, bW, 12, 2, 2, 'F');
    doc.setFont('helvetica', 'bold'); doc.setFontSize(6.5); doc.setTextColor(...DARK);
    doc.text('CENTRE DE PILOTAGE - PDF', W - 14 - bW / 2, 12.5, { align: 'center' });

    const tY = tbH + 18;
    doc.setFont('helvetica', 'bold'); doc.setFontSize(7); doc.setTextColor(...EMERD);
    doc.text('ORDONNANCEMENT DES RESSOURCES  /  JUSTIFICATION PIC SIMULTANE & MOBILISATION J/N', pW + 14, tY);
    doc.setDrawColor(...EMERD); doc.setLineWidth(0.4);
    doc.line(pW + 14, tY + 2, pW + 14 + 145, tY + 2);

    const mTY = tY + 22;
    const rawTitle = pdfSafe(options?.reportTitle || 'CENTRE DE PILOTAGE DES RESSOURCES').toUpperCase();
    doc.setFont('helvetica', 'bold'); doc.setFontSize(30); doc.setTextColor(...TWHT);
    const tLines = doc.splitTextToSize(rawTitle, W * 0.56 - pW - 14);
    doc.text(tLines, pW + 14, mTY);

    const tBH = tLines.length * 12;
    const ulY = mTY + tBH;
    doc.setFillColor(...EMERD); doc.rect(pW + 14, ulY, 55, 2.5, 'F');
    doc.setFillColor(30, 41, 59); doc.rect(pW + 73, ulY, W - pW - 90, 0.5, 'F');

    const subY = ulY + 9;
    const subText = pdfSafe(options?.reportSubtitle || '').toUpperCase();
    if (subText) {
        doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(...TSUB);
        doc.text(subText, pW + 14, subY);
    }

    const perY = subY + 14;
    const start = filter ? filter.start : new Date(parameters.shutdownStart);
    const end = filter ? filter.end : new Date(parameters.shutdownEnd);
    const perText = `Période : ${formatFullDateTime(start)} au ${formatFullDateTime(end)}`;
    doc.setFillColor(15, 23, 42);
    doc.roundedRect(pW + 14, perY - 6, 150, 11, 2, 2, 'F');
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(...TMUT);
    doc.text(pdfSafe(perText), pW + 19, perY + 1.5);

    const totalTasks = results.scheduledTasks.length;
    const totalMH = granular.reduce((s, t) => s + (t.manHours || 0), 0);
    const totalTeams = new Set(granular.map(t => t.team)).size;
    const globalPeak = calculateDailyPeakManpower(granular);
    const totalMobilized = computeTotalMobilizedPeople(granular);

    const kpis = [
        { l: 'TACHES', v: String(totalTasks), c: EMERD },
        { l: 'EQUIPES', v: String(totalTeams), c: BLUE },
        { l: 'PIC SITE', v: `${globalPeak}P`, c: CYAN },
        { l: 'MOBILISE J+N', v: `${totalMobilized}P`, c: PURP },
        { l: 'CHARGE H-H', v: totalMH.toFixed(0), c: ORANG },
    ];
    const kpX = W * 0.58;
    const kpW = W - kpX - 14;
    const kpCW = kpW / kpis.length - 2;
    const kpY = tbH + 12;
    kpis.forEach((k, i) => {
        const cx = kpX + i * (kpCW + 2.5);
        doc.setFillColor(15, 23, 42); doc.roundedRect(cx, kpY, kpCW, 36, 2, 2, 'F');
        doc.setFillColor(...k.c); doc.rect(cx, kpY, kpCW, 2, 'F');
        doc.setFont('helvetica', 'bold'); doc.setFontSize(12.5); doc.setTextColor(...TWHT);
        doc.text(k.v, cx + kpCW / 2, kpY + 17, { align: 'center' });
        doc.setFontSize(5.2); doc.setTextColor(...k.c);
        doc.text(k.l, cx + kpCW / 2, kpY + 25, { align: 'center' });
    });

    const secY = Math.max(perY + 22, mTY + tBH + 55);
    doc.setFillColor(15, 23, 42); doc.rect(pW, secY - 1, W - pW, 14, 'F');
    doc.setFillColor(...EMERD); doc.rect(pW, secY - 1, 3, 14, 'F');
    doc.setFont('helvetica', 'bold'); doc.setFontSize(7); doc.setTextColor(...EMERD);
    doc.text('INFORMATIONS DU PROJET & SYNTHESE DES EFFECTIFS', pW + 10, secY + 7);

    const td = new Date();
    const gd = `${td.getDate().toString().padStart(2, '0')}/${(td.getMonth() + 1).toString().padStart(2, '0')}/${td.getFullYear()}`;
    const metas = [
        { l: 'Généré le', v: gd },
        { l: 'Classification', v: 'USAGE INTERNE - DIRECTION ARRET' },
        { l: 'Pic Simultané', v: `${globalPeak} personnes présentes simultanément au pic` },
        { l: 'Total Mobilisé', v: `${totalMobilized} personnes distinctes (Equipes Jour + Nuit)` },
        { l: 'Format', v: 'A3 Paysage - Rapport Haute Précision' },
        { l: 'Périmètre', v: `${totalTasks} tâches uniques (${granular.length} postes / créneaux)` },
    ];
    const mSY = secY + 16;
    const cW2 = (W - pW - 28) / 2;
    metas.forEach((r, i) => {
        const col = i % 2, ri = Math.floor(i / 2);
        const mx = pW + 14 + col * (cW2 + 4), my = mSY + ri * 10;
        if (ri % 2 === 0) { doc.setFillColor(12, 18, 35); doc.rect(mx - 2, my - 5, cW2, 10, 'F'); }
        doc.setFont('helvetica', 'bold'); doc.setFontSize(6.5); doc.setTextColor(...TSUB);
        doc.text(pdfSafe(r.l).toUpperCase(), mx + 2, my);
        doc.setFont('helvetica', 'normal'); doc.setFontSize(7); doc.setTextColor(203, 213, 225);
        doc.text(pdfSafe(r.v), mx + 40, my);
    });

    const bBarY = H - 22;
    doc.setFillColor(...PANEL); doc.rect(pW, bBarY, W - pW, 22, 'F');
    doc.setDrawColor(30, 41, 59); doc.setLineWidth(0.3); doc.line(pW, bBarY, W, bBarY);
    const caps: { t: string; c: [number, number, number] }[] = [
        { t: 'CENTRE DE PILOTAGE', c: EMERD },
        { t: 'PREUVE DES EFFECTIFS', c: CYAN },
        { t: 'RAPPORT OFFICIEL', c: BLUE },
    ];
    let cX = pW + 14;
    caps.forEach(cap => {
        doc.setFont('helvetica', 'bold'); doc.setFontSize(5.5);
        const tw = doc.getTextWidth(cap.t) + 10;
        doc.setFillColor(Math.round(cap.c[0] * 0.15), Math.round(cap.c[1] * 0.15), Math.round(cap.c[2] * 0.15));
        doc.roundedRect(cX, bBarY + 5, tw, 8, 1.5, 1.5, 'F');
        doc.setDrawColor(...cap.c); doc.setLineWidth(0.3);
        doc.roundedRect(cX, bBarY + 5, tw, 8, 1.5, 1.5, 'S');
        doc.setTextColor(...cap.c);
        doc.text(cap.t, cX + tw / 2, bBarY + 10.5, { align: 'center' });
        cX += tw + 4;
    });
    doc.setFont('helvetica', 'bold'); doc.setFontSize(7); doc.setTextColor(100, 116, 139);
    doc.text('PlanneX Intelligence Engine  |  PAGE DE COUVERTURE', W - 14, bBarY + 10.5, { align: 'right' });

    doc.setDrawColor(...EMERD); doc.setLineWidth(0.5);
    doc.line(pW + 8, tbH + 4, pW + 13, tbH + 4);
    doc.line(pW + 8, tbH + 4, pW + 8, tbH + 9);
    doc.line(W - 14, bBarY - 8, W - 19, bBarY - 8);
    doc.line(W - 14, bBarY - 8, W - 14, bBarY - 13);
};

const drawPremiumKpiCard = (
    doc: jsPDF,
    x: number,
    y: number,
    w: number,
    h: number,
    title: string,
    value: string,
    unit: string,
    accentColor: [number, number, number]
) => {
    doc.setFillColor(...BRAND_COLORS.lightBg);
    doc.setDrawColor(...BRAND_COLORS.cardBorder);
    doc.roundedRect(x, y, w, h, 2, 2, 'FD');
    doc.setFillColor(...accentColor);
    doc.rect(x, y, 2.5, h, 'F');
    doc.setFontSize(7); doc.setFont('helvetica', 'bold');
    doc.setTextColor(...BRAND_COLORS.slate500);
    doc.text(pdfSafe(title).toUpperCase(), x + 8, y + 8);
    doc.setFontSize(17); doc.setFont('helvetica', 'bold');
    doc.setTextColor(...accentColor);
    doc.text(pdfSafe(value), x + 8, y + 19.5);
    doc.setFontSize(6.8); doc.setFont('helvetica', 'normal');
    doc.setTextColor(...BRAND_COLORS.slate500);
    doc.text(pdfSafe(unit), x + 8, y + 25);
};

const drawHorizontalBarChart = (
    doc: jsPDF,
    x: number,
    y: number,
    w: number,
    h: number,
    data: { label: string; value: number; color: string }[],
    chartTitle: string
) => {
    doc.setFontSize(11); doc.setFont('helvetica', 'bold'); doc.setTextColor(...BRAND_COLORS.navy);
    doc.text(pdfSafe(chartTitle), x, y);
    y += 8;

    const chartData = data.slice(0, 15);
    if (chartData.length === 0) return;
    const maxVal = Math.max(...chartData.map(d => d.value), 1);
    const labelAreaW = 48;
    const chartW = w - labelAreaW - 25;
    const rowHeight = Math.min((h - 8) / chartData.length, 10);
    const barHeight = rowHeight * 0.65;

    chartData.forEach((d, i) => {
        const barY = y + i * rowHeight + (rowHeight - barHeight) / 2;
        const barW = Math.max(1, (d.value / maxVal) * chartW);
        doc.setFontSize(7); doc.setFont('helvetica', 'normal'); doc.setTextColor(...BRAND_COLORS.slate700);
        doc.text(pdfSafe(d.label), x + labelAreaW - 3, barY + barHeight / 2, { align: 'right', baseline: 'middle', maxWidth: labelAreaW - 4 });
        const [r, g, b] = hexToRgb(d.color);
        doc.setFillColor(r, g, b);
        doc.roundedRect(x + labelAreaW, barY, barW, barHeight, 1, 1, 'F');
        doc.setFontSize(7); doc.setFont('helvetica', 'bold'); doc.setTextColor(...BRAND_COLORS.slate700);
        doc.text(d.value.toFixed(1), x + labelAreaW + barW + 2, barY + barHeight / 2, { align: 'left', baseline: 'middle' });
    });
};

const drawVerticalBarChart = (
    doc: jsPDF,
    x: number,
    y: number,
    w: number,
    h: number,
    data: { label: string; value: number; color: string }[],
    chartTitle: string
) => {
    doc.setFontSize(11); doc.setFont('helvetica', 'bold'); doc.setTextColor(...BRAND_COLORS.navy);
    doc.text(pdfSafe(chartTitle), x, y);
    // Extra top clearance so max bar value label never touches the chart title!
    y += 10;

    const chartData = data.slice(0, 12);
    if (chartData.length === 0) return;
    const maxVal = Math.max(...chartData.map(d => d.value), 1);
    const chartH = h - 22;
    const barSpacing = w / chartData.length;
    const barW = Math.min(barSpacing * 0.55, 36);

    doc.setDrawColor(...BRAND_COLORS.cardBorder); doc.setLineWidth(0.2);
    doc.line(x, y, x, y + chartH);
    doc.line(x, y + chartH, x + w, y + chartH);

    chartData.forEach((d, i) => {
        const barH = (d.value / maxVal) * (chartH - 4);
        const barX = x + i * barSpacing + (barSpacing - barW) / 2;
        const barY = y + chartH - barH;
        const [r, g, b] = hexToRgb(d.color);
        doc.setFillColor(r, g, b);
        doc.roundedRect(barX, barY, barW, barH, 1, 1, 'F');
        doc.setFontSize(7.5); doc.setFont('helvetica', 'bold'); doc.setTextColor(...BRAND_COLORS.navy);
        doc.text(String(d.value), barX + barW / 2, barY - 2, { align: 'center' });
        doc.setFontSize(6.5); doc.setFont('helvetica', 'normal'); doc.setTextColor(...BRAND_COLORS.slate500);
        const labelLines = doc.splitTextToSize(pdfSafe(d.label), barSpacing - 2);
        doc.text(labelLines, barX + barW / 2, y + chartH + 4.5, { align: 'center' });
    });
};

// --- PAGE 2: EXECUTIVE SUMMARY ---
const generateExecutiveSummaryPage = async (
    doc: jsPDF,
    results: CalculationResults,
    parameters: AppParameters,
    title: string,
    options?: TeamPlanningExportOptions
) => {
    const pageWidth = doc.internal.pageSize.getWidth();
    const margin = 15;
    let currentY = margin;

    const granular = expandToGranularTasks(results.scheduledTasks);
    const start = new Date(parameters.shutdownStart);
    const end = new Date(parameters.shutdownEnd);
    const totalTasks = results.scheduledTasks.length;
    const totalManHours = granular.reduce((s, t) => s + (t.manHours || 0), 0);
    const disciplines = Array.from(new Set(results.scheduledTasks.map(t => t.discipline))).sort(naturalCompare);
    const disciplineColorMap = new Map(disciplines.map((d, i) => [d, DISC_COLORS[i % DISC_COLORS.length]]));

    const totalTeams = new Set(granular.map(t => t.team)).size;
    const globalPeakInfo = analyzePeakCohorts(granular);
    const totalMobilized = computeTotalMobilizedPeople(granular);

    const manHoursByDiscipline = disciplines
        .map(d => ({
            label: d,
            value: granular.filter(t => t.discipline === d).reduce((sum, t) => sum + t.manHours, 0),
            color: disciplineColorMap.get(d)!,
        }))
        .sort((a, b) => b.value - a.value);

    const taskCountByDiscipline = disciplines
        .map(d => ({
            label: d,
            value: results.scheduledTasks.filter(t => t.discipline === d).length,
            color: disciplineColorMap.get(d)!,
        }))
        .sort((a, b) => b.value - a.value);

    // === HEADER BANNER ===
    doc.setFillColor(...BRAND_COLORS.navy);
    doc.rect(0, 0, pageWidth, 28, 'F');
    doc.setFillColor(...BRAND_COLORS.emerald);
    doc.rect(0, 28, pageWidth, 1.5, 'F');

    doc.setFontSize(20); doc.setFont('helvetica', 'bold'); doc.setTextColor(...BRAND_COLORS.white);
    doc.text(pdfSafe(options?.reportTitle || 'CENTRE DE PILOTAGE DES RESSOURCES').toUpperCase(), margin, 12);
    doc.setFontSize(10); doc.setFont('helvetica', 'normal'); doc.setTextColor(...BRAND_COLORS.slate300);
    doc.text(pdfSafe(`${options?.reportSubtitle || title}  |  Période: ${formatDate(start, false)} au ${formatDate(end, false)}`), margin, 20);

    doc.setFontSize(9); doc.setFont('helvetica', 'bold'); doc.setTextColor(...BRAND_COLORS.white);
    doc.text('SYNTHESE EXECUTIVE', pageWidth - margin, 12, { align: 'right' });
    if (options?.showGeneratedDate !== false) {
        doc.setFontSize(7); doc.setFont('helvetica', 'normal'); doc.setTextColor(...BRAND_COLORS.slate300);
        doc.text(pdfSafe(`Généré le ${new Date().toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric' })}`), pageWidth - margin, 18, { align: 'right' });
    }

    currentY = 36;

    // === 5 EXECUTIVE KPI CARDS ===
    const cardW = (pageWidth - 2 * margin - 4 * 5) / 5;
    const cardH = 28;
    const peakSub = globalPeakInfo.peakStart
        ? `pers. sur site (pic le ${new Date(globalPeakInfo.peakStart).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' })} à ${fmtHHMM(new Date(globalPeakInfo.peakStart))})`
        : 'pers. max au même instant';

    drawPremiumKpiCard(doc, margin, currentY, cardW, cardH, 'Charge Totale', `${totalManHours.toFixed(0)}`, 'Heures-Homme cumulées', BRAND_COLORS.blue);
    drawPremiumKpiCard(doc, margin + (cardW + 5), currentY, cardW, cardH, 'Tâches Planifiées', String(totalTasks), `tâches uniques (${granular.length} postes)`, BRAND_COLORS.emerald);
    drawPremiumKpiCard(doc, margin + 2 * (cardW + 5), currentY, cardW, cardH, 'Équipes Mobilisées', String(totalTeams), `${disciplines.length} discipline(s) actives`, BRAND_COLORS.amber);
    drawPremiumKpiCard(doc, margin + 3 * (cardW + 5), currentY, cardW, cardH, 'Pic Simultané (Site)', `${globalPeakInfo.peak}`, peakSub, BRAND_COLORS.cyan);
    drawPremiumKpiCard(doc, margin + 4 * (cardW + 5), currentY, cardW, cardH, 'Total Mobilisé (J+N)', `${totalMobilized}`, 'pers. distinctes (Jour + Nuit)', BRAND_COLORS.purple);
    currentY += 36;

    // === TWO COLUMN CHARTS ===
    const colGap = 12;
    const leftColW = (pageWidth - 2 * margin - colGap) * 0.50;
    const rightColW = (pageWidth - 2 * margin - colGap) * 0.50;
    const rightColX = margin + leftColW + colGap;

    drawHorizontalBarChart(doc, margin, currentY, leftColW, 92, manHoursByDiscipline, 'Répartition de la Charge de Travail (H-H)');
    drawVerticalBarChart(doc, rightColX, currentY, rightColW, 92, taskCountByDiscipline, 'Nombre Réel de Tâches Uniques par Discipline');

    currentY += 100;
    drawSectionDivider(doc, currentY, pageWidth, margin);
    currentY += 6;

    // === SUMMARY TABLE ===
    doc.setFontSize(11); doc.setFont('helvetica', 'bold'); doc.setTextColor(...BRAND_COLORS.navy);
    doc.text('Tableau de Synthèse par Discipline (Pic Simultané sur Site vs Total Mobilisé Jour + Nuit)', margin, currentY);
    currentY += 3;

    autoTable(doc, {
        startY: currentY,
        margin: { left: margin, right: margin },
        head: [['Discipline', 'Tâches Uniques', 'Postes / Créneaux', 'Heures-Homme', 'Équipes', 'Pic Simultané (Sur Site)', 'Total Mobilisé (Jour + Nuit)']],
        body: manHoursByDiscipline.map(d => {
            const disc = d.label;
            const discRealTasks = results.scheduledTasks.filter(t => t.discipline === disc);
            const discGranular = granular.filter(t => t.discipline === disc);
            const teams = new Set(discGranular.map(t => t.team));
            const discPeak = calculateDailyPeakManpower(discGranular);
            const discMobilized = computeTotalMobilizedPeople(discGranular);
            return [
                pdfSafe(disc),
                String(discRealTasks.length),
                String(discGranular.length),
                d.value.toFixed(1),
                String(teams.size),
                `${discPeak} pers.`,
                `${discMobilized} pers.`,
            ];
        }),
        theme: 'grid',
        headStyles: { fillColor: BRAND_COLORS.navy as any, fontSize: 8, font: 'helvetica', fontStyle: 'bold', textColor: BRAND_COLORS.white as any, cellPadding: 2.5 },
        styles: { fontSize: 8, cellPadding: 2.5, font: 'helvetica' },
        columnStyles: {
            0: { cellWidth: 90, fontStyle: 'bold' },
            1: { halign: 'center', cellWidth: 42 },
            2: { halign: 'center', cellWidth: 44 },
            3: { halign: 'right', cellWidth: 50 },
            4: { halign: 'center', cellWidth: 36 },
            5: { halign: 'center', cellWidth: 64, fontStyle: 'bold', textColor: BRAND_COLORS.cyan as any },
            6: { halign: 'center', cellWidth: 64, fontStyle: 'bold', textColor: BRAND_COLORS.purple as any },
        },
        alternateRowStyles: { fillColor: [248, 250, 252] },
        foot: [[
            { content: 'TOTAL PROJET', styles: { fontStyle: 'bold' } },
            { content: String(totalTasks), styles: { halign: 'center' as const, fontStyle: 'bold' } },
            { content: String(granular.length), styles: { halign: 'center' as const, fontStyle: 'bold' } },
            { content: totalManHours.toFixed(1), styles: { halign: 'right' as const, fontStyle: 'bold' } },
            { content: String(totalTeams), styles: { halign: 'center' as const, fontStyle: 'bold' } },
            { content: `${globalPeakInfo.peak} pers. (pic global)`, styles: { halign: 'center' as const, fontStyle: 'bold', textColor: BRAND_COLORS.cyan as any } },
            { content: `${totalMobilized} pers. (J+N)`, styles: { halign: 'center' as const, fontStyle: 'bold', textColor: BRAND_COLORS.purple as any } },
        ]],
        footStyles: { fillColor: [226, 232, 240] as any, textColor: BRAND_COLORS.navy as any, fontSize: 8 },
    });
};

// --- PAGE 3: ORGANIZATIONAL STRUCTURE + COMPLETE SYNTHETIC TEAM DIRECTORY ---
const generateOrganizationalPage = (doc: jsPDF, results: CalculationResults) => {
    const pageWidth = doc.internal.pageSize.getWidth();
    const margin = 15;
    let currentY = margin;

    const granular = expandToGranularTasks(results.scheduledTasks);
    const firstPage = doc.getNumberOfPages();

    doc.setFillColor(...BRAND_COLORS.navy);
    doc.rect(0, 0, pageWidth, 22, 'F');
    doc.setFillColor(...BRAND_COLORS.amber);
    doc.rect(0, 22, pageWidth, 1.2, 'F');
    doc.setFontSize(16); doc.setFont('helvetica', 'bold'); doc.setTextColor(...BRAND_COLORS.white);
    doc.text('STRUCTURE ORGANISATIONNELLE & REPERTOIRE DES EQUIPES', margin, 14);
    doc.setFontSize(9); doc.setFont('helvetica', 'normal'); doc.setTextColor(...BRAND_COLORS.slate300);
    doc.text('Composition par discipline, dates de mobilisation / démobilisation et charge par équipe', pageWidth - margin, 14, { align: 'right' });
    currentY = 29;

    const disciplines = Array.from(new Set(granular.map(t => t.discipline))).sort(naturalCompare);
    const orgData: {
        discipline: string;
        teams: string[];
        breakdown: { size: number; count: number }[];
        peakSimultaneous: number;
        totalPeople: number;
        dayTeams: number;
        nightTeams: number;
        color: string;
    }[] = [];

    interface TeamDirectoryRow {
        teamDisplay: string;
        discipline: string;
        regime: string;
        size: number;
        firstStart: Date;
        lastEnd: Date;
        activeDays: number;
        uniqueTasks: number;
        shiftCount: number;
        teamHours: number;
        manHours: number;
    }
    const directoryRows: TeamDirectoryRow[] = [];

    disciplines.forEach((disc, i) => {
        const discTasks = granular.filter(t => t.discipline === disc);
        const teams = Array.from(new Set(discTasks.map(t => t.team))).sort((a, b) =>
            naturalCompare(formatTeamDisplayName(a, disc), formatTeamDisplayName(b, disc))
        );
        const sizeMap: Record<number, number> = {};
        let totalP = 0;
        let dayTeams = 0;
        let nightTeams = 0;

        teams.forEach(team => {
            const tt = discTasks
                .filter(t => t.team === team)
                .sort((a, b) => a.startTime.getTime() - b.startTime.getTime());
            const size = Math.max(...tt.map(t => t.manpower || 0), 0);
            sizeMap[size] = (sizeMap[size] || 0) + 1;
            totalP += size;

            const hasNight = tt.some(t => t.startTime.getHours() >= 18 || t.startTime.getHours() < 5);
            const hasDay = tt.some(t => t.startTime.getHours() >= 5 && t.startTime.getHours() < 18);
            const regime = hasNight && !hasDay ? 'Poste Nuit' : hasDay && !hasNight ? 'Poste Jour' : 'Mixte J/N';
            if (hasNight && !hasDay) nightTeams++;
            else dayTeams++;

            const activeDayKeys = new Set<string>();
            tt.forEach(task => {
                const cursor = new Date(task.startTime);
                cursor.setHours(0, 0, 0, 0);
                while (cursor.getTime() < task.endTime.getTime()) {
                    activeDayKeys.add(getLocalDateKey(cursor));
                    cursor.setDate(cursor.getDate() + 1);
                }
            });

            directoryRows.push({
                teamDisplay: formatTeamDisplayName(team, disc),
                discipline: pdfSafe(disc),
                regime,
                size,
                firstStart: tt[0].startTime,
                lastEnd: tt[tt.length - 1].endTime,
                activeDays: activeDayKeys.size,
                uniqueTasks: new Set(tt.map(t => t.id)).size,
                shiftCount: tt.length,
                teamHours: tt.reduce((s, t) => s + (t.duration || 0), 0),
                manHours: tt.reduce((s, t) => s + (t.manHours || 0), 0),
            });
        });

        const breakdown = Object.entries(sizeMap)
            .map(([s, c]) => ({ size: parseInt(s, 10), count: c }))
            .sort((a, b) => a.size - b.size);

        orgData.push({
            discipline: disc,
            teams,
            breakdown,
            peakSimultaneous: calculateDailyPeakManpower(discTasks),
            totalPeople: totalP,
            dayTeams,
            nightTeams,
            color: DISC_COLORS[i % DISC_COLORS.length],
        });
    });

    const cardCols = 3;
    const cardGap = 8;
    const cardW = (pageWidth - 2 * margin - (cardCols - 1) * cardGap) / cardCols;
    const maxBreakdownLines = Math.max(...orgData.map(d => d.breakdown.length), 1);
    const cardH = 25 + maxBreakdownLines * 5 + 3;

    let maxCardBottomY = currentY;
    orgData.forEach((d, i) => {
        const col = i % cardCols;
        const row = Math.floor(i / cardCols);
        const cx = margin + col * (cardW + cardGap);
        const cy = currentY + row * (cardH + cardGap);
        if (cy + cardH > doc.internal.pageSize.getHeight() - 20) return;

        doc.setFillColor(...BRAND_COLORS.lightBg);
        doc.setDrawColor(...BRAND_COLORS.cardBorder);
        doc.roundedRect(cx, cy, cardW, cardH, 2, 2, 'FD');

        const [cr, cg, cb] = hexToRgb(d.color);
        doc.setFillColor(cr, cg, cb);
        doc.roundedRect(cx, cy, 3, cardH, 1, 1, 'F');

        doc.setFontSize(9.5); doc.setFont('helvetica', 'bold'); doc.setTextColor(...BRAND_COLORS.navy);
        doc.text(pdfSafe(d.discipline).toUpperCase(), cx + 8, cy + 7, { maxWidth: cardW - 48 });

        doc.setFontSize(6.5); doc.setFont('helvetica', 'bold'); doc.setTextColor(...BRAND_COLORS.slate500);
        doc.text(`Jour: ${d.dayTeams} éq.  |  Nuit: ${d.nightTeams} éq.`, cx + cardW - 6, cy + 7, { align: 'right' });

        doc.setFontSize(7.2); doc.setFont('helvetica', 'bold'); doc.setTextColor(...BRAND_COLORS.slate700);
        doc.text(`${d.teams.length} équipes`, cx + 8, cy + 13.5);
        doc.setTextColor(...BRAND_COLORS.cyan);
        doc.text(`Pic Site: ${d.peakSimultaneous} pers.`, cx + 36, cy + 13.5);
        doc.setTextColor(...BRAND_COLORS.purple);
        doc.text(`Mobilisé J+N: ${d.totalPeople} pers.`, cx + 76, cy + 13.5);

        let lineY = cy + 20;
        doc.setDrawColor(...BRAND_COLORS.cardBorder);
        doc.line(cx + 6, lineY - 3, cx + cardW - 4, lineY - 3);
        d.breakdown.forEach(b => {
            doc.setFontSize(7); doc.setFont('helvetica', 'normal'); doc.setTextColor(...BRAND_COLORS.slate700);
            doc.text(`${b.count} équipe${b.count > 1 ? 's' : ''} de ${b.size} personne${b.size > 1 ? 's' : ''}`, cx + 8, lineY + 1.2);
            doc.setFont('helvetica', 'bold'); doc.setTextColor(...BRAND_COLORS.navy);
            doc.text(`= ${b.size * b.count} pers.`, cx + cardW - 8, lineY + 1.2, { align: 'right' });
            lineY += 5;
        });

        if (cy + cardH > maxCardBottomY) maxCardBottomY = cy + cardH;
    });

    currentY = maxCardBottomY + 8;

    // === COMPLETE SYNTHETIC TEAM DIRECTORY (FILLS PAGE 3 WITH VALUABLE RH / HSE DATA!) ===
    doc.setFontSize(10.5); doc.setFont('helvetica', 'bold'); doc.setTextColor(...BRAND_COLORS.navy);
    doc.text(`Répertoire Synthétique des ${directoryRows.length} Équipes Mobilisées (Calendrier d'Entrée / Sortie & Charge)`, margin, currentY);
    currentY += 3;

    const totalMob = directoryRows.reduce((s, r) => s + r.size, 0);
    const totalTeamH = directoryRows.reduce((s, r) => s + r.teamHours, 0);
    const totalMH = directoryRows.reduce((s, r) => s + r.manHours, 0);

    // Exact 390mm column widths on A3 Landscape (420 - 2*15 = 390mm):
    // 10 + 48 + 42 + 34 + 24 + 48 + 48 + 26 + 34 + 34 + 42 = 390mm
    autoTable(doc, {
        startY: currentY,
        margin: { left: margin, right: margin, top: 20 },
        theme: 'grid',
        headStyles: { fillColor: BRAND_COLORS.navy as any, fontSize: 7.3, fontStyle: 'bold', textColor: BRAND_COLORS.white as any, cellPadding: 1.8 },
        head: [[
            '#',
            'Équipe',
            'Discipline',
            'Régime / Poste',
            'Effectif',
            '1re Mobilisation (Entrée)',
            'Fin / Démobilisation (Sortie)',
            'Jours Actifs',
            'Missions (Postes)',
            'Heures Éq.',
            'Charge (H-H)',
        ]],
        body: directoryRows.map((r, idx) => [
            String(idx + 1),
            r.teamDisplay,
            r.discipline,
            r.regime,
            `${r.size} pers.`,
            formatFullDateTime(r.firstStart),
            formatFullDateTime(r.lastEnd),
            `${r.activeDays} j.`,
            `${r.uniqueTasks} (${r.shiftCount} p.)`,
            `${r.teamHours.toFixed(1)} h`,
            `${r.manHours.toFixed(1)}`,
        ]),
        styles: { fontSize: 7.1, cellPadding: 1.7, font: 'helvetica', valign: 'middle' },
        columnStyles: {
            0: { halign: 'center', cellWidth: 10, textColor: BRAND_COLORS.slate500 as any },
            1: { fontStyle: 'bold', cellWidth: 48, textColor: BRAND_COLORS.navy as any },
            2: { cellWidth: 42 },
            3: { halign: 'center', cellWidth: 34, fontStyle: 'bold' },
            4: { halign: 'center', cellWidth: 24, fontStyle: 'bold', textColor: BRAND_COLORS.cyan as any },
            5: { halign: 'center', cellWidth: 48 },
            6: { halign: 'center', cellWidth: 48 },
            7: { halign: 'center', cellWidth: 26 },
            8: { halign: 'center', cellWidth: 34 },
            9: { halign: 'right', cellWidth: 34 },
            10: { halign: 'right', cellWidth: 42, fontStyle: 'bold', textColor: BRAND_COLORS.navy as any },
        },
        alternateRowStyles: { fillColor: [248, 250, 252] },
        didParseCell: data => {
            if (data.section === 'body' && data.column.index === 3) {
                const txt = String(data.cell.raw || '');
                if (txt.includes('Nuit')) {
                    data.cell.styles.textColor = [79, 70, 229]; // indigo
                } else if (txt.includes('Jour')) {
                    data.cell.styles.textColor = [180, 83, 9]; // amber
                }
            }
        },
        foot: [[
            { content: '', styles: {} },
            { content: `TOTAL (${directoryRows.length} équipes)`, colSpan: 3, styles: { fontStyle: 'bold' } },
            { content: `${totalMob} pers.`, styles: { halign: 'center' as const, fontStyle: 'bold', textColor: BRAND_COLORS.purple as any } },
            { content: 'Somme équipes Jour + Nuit', colSpan: 4, styles: { halign: 'center' as const, fontStyle: 'italic', textColor: BRAND_COLORS.slate500 as any } },
            { content: `${totalTeamH.toFixed(1)} h`, styles: { halign: 'right' as const, fontStyle: 'bold' } },
            { content: `${totalMH.toFixed(1)} H-H`, styles: { halign: 'right' as const, fontStyle: 'bold' } },
        ]],
        footStyles: { fillColor: [226, 232, 240] as any, textColor: BRAND_COLORS.navy as any, fontSize: 7.3 },
        didDrawPage: () => {
            if (doc.getNumberOfPages() > firstPage) {
                doc.setFillColor(...BRAND_COLORS.navy);
                doc.rect(0, 0, pageWidth, 14, 'F');
                doc.setFontSize(9); doc.setFont('helvetica', 'bold'); doc.setTextColor(...BRAND_COLORS.white);
                doc.text('REPERTOIRE DES EQUIPES MOBILISEES (SUITE)', margin, 9);
                doc.text('PlanneX', pageWidth - margin, 9, { align: 'right' });
            }
        },
    });
};

// --- PAGE 4: MOBILIZATION & DEMOBILIZATION PLAN ---
const generateMobilizationDashboardPage = (
    doc: jsPDF,
    results: CalculationResults,
    parameters: AppParameters
) => {
    const margin = 15;
    const pageWidth = doc.internal.pageSize.getWidth();
    let currentY = margin;

    const granular = expandToGranularTasks(results.scheduledTasks);

    doc.setFillColor(...BRAND_COLORS.navy);
    doc.rect(0, 0, pageWidth, 22, 'F');
    doc.setFillColor(...BRAND_COLORS.emerald);
    doc.rect(0, 22, pageWidth, 1.2, 'F');
    doc.setFontSize(16); doc.setFont('helvetica', 'bold'); doc.setTextColor(...BRAND_COLORS.white);
    doc.text('PLAN DE MOBILISATION & DEMOBILISATION DES RESSOURCES', margin, 14);
    doc.setFontSize(9); doc.setFont('helvetica', 'normal'); doc.setTextColor(...BRAND_COLORS.slate300);
    doc.text('Par discipline - Pic simultané sur site, nouvelles entrées, effectif actif 24h et fins de mission', pageWidth - margin, 14, { align: 'right' });
    currentY = 30;

    const multiDisciplineGroupMap = new Map<string, ScheduledTask[]>();
    const singleGranularTasks: ScheduledTask[] = [];
    for (const t of granular) {
        if ((t as any).multiDisciplineId) {
            const mid = String((t as any).multiDisciplineId);
            if (!multiDisciplineGroupMap.has(mid)) multiDisciplineGroupMap.set(mid, []);
            multiDisciplineGroupMap.get(mid)!.push(t);
        } else {
            singleGranularTasks.push(t);
        }
    }
    const hasMulti = multiDisciplineGroupMap.size > 0;

    const days: string[] = [];
    const start = new Date(parameters.shutdownStart); start.setHours(0, 0, 0, 0);
    const maxEndMs = granular.length > 0 ? Math.max(...granular.map(t => t.endTime.getTime())) : start.getTime();
    const end = new Date(Math.max(new Date(parameters.shutdownEnd).getTime(), maxEndMs)); end.setHours(23, 59, 59, 999);
    for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
        days.push(getLocalDateKey(d));
    }

    const disciplines = Array.from(new Set(granular.map(t => t.discipline))).sort(naturalCompare);

    for (const disciplineName of disciplines) {
        if (currentY > doc.internal.pageSize.getHeight() - 75) {
            doc.addPage('a3', 'l');
            doc.setFillColor(...BRAND_COLORS.navy);
            doc.rect(0, 0, pageWidth, 14, 'F');
            doc.setFontSize(9); doc.setFont('helvetica', 'bold'); doc.setTextColor(...BRAND_COLORS.white);
            doc.text('PLAN DE MOBILISATION & DEMOBILISATION (SUITE)', margin, 9);
            currentY = 22;
        }

        const disciplineTasks = singleGranularTasks.filter(t => t.discipline === disciplineName);
        if (disciplineTasks.length === 0) continue;

        const discPeakGlobal = calculateDailyPeakManpower(disciplineTasks);
        const discTotalMobilizedGlobal = computeTotalMobilizedPeople(disciplineTasks);
        const tableBody: any[][] = [];

        for (const dayKey of days) {
            const dt = parseLocalDateKey(dayKey);
            const dayStartTs = dt.getTime();
            const dayEndTs = dayStartTs + 24 * 3600000;

            const dayTasks = disciplineTasks.filter(t => t.startTime.getTime() < dayEndTs && t.endTime.getTime() > dayStartTs);
            const teamsOnThisDay = Array.from(new Set(dayTasks.map(t => t.team)));

            let dejaMobilises = 0;
            let nouvellesEntrees = 0;
            let demobilisesFinJour = 0;
            let demobTeamsCount = 0;

            for (const teamName of teamsOnThisDay) {
                const allTeamTasks = disciplineTasks.filter(t => t.team === teamName);
                const firstTaskStart = Math.min(...allTeamTasks.map(t => t.startTime.getTime()));
                const lastTaskEnd = Math.max(...allTeamTasks.map(t => t.endTime.getTime()));
                const teamTasksOnDay = dayTasks.filter(t => t.team === teamName);
                const teamManpower = Math.max(...teamTasksOnDay.map(t => t.manpower || 0), 0);

                if (firstTaskStart < dayStartTs) dejaMobilises += teamManpower;
                else nouvellesEntrees += teamManpower;

                if (lastTaskEnd > dayStartTs && lastTaskEnd <= dayEndTs) {
                    demobilisesFinJour += teamManpower;
                    demobTeamsCount++;
                }
            }

            let multiDisciplineManpower = 0;
            if (hasMulti) {
                for (const group of multiDisciplineGroupMap.values()) {
                    if (group.some(t => t.discipline === disciplineName)) {
                        const firstTask = group[0];
                        if (firstTask.startTime.getTime() < dayEndTs && firstTask.endTime.getTime() > dayStartTs) {
                            multiDisciplineManpower += group
                                .filter(t => t.discipline === disciplineName)
                                .reduce((sum, t) => sum + (t.manpower || 0), 0);
                        }
                    }
                }
            }

            const totalActif24h = dejaMobilises + nouvellesEntrees + multiDisciplineManpower;
            const dayPeakSim = calculateDailyPeakManpower(dayTasks, dayStartTs, dayEndTs) + multiDisciplineManpower;

            if (totalActif24h > 0) {
                const dateStr = pdfSafe(dt.toLocaleDateString('fr-FR', { weekday: 'long', day: '2-digit', month: 'long' }));
                const demobLabel = demobilisesFinJour > 0 ? `${demobilisesFinJour} pers. (${demobTeamsCount} éq. fin)` : '-';
                const row = [
                    dateStr,
                    `${dayPeakSim} pers.`,
                    `${dejaMobilises} pers.`,
                    nouvellesEntrees > 0 ? `+${nouvellesEntrees} pers.` : '0 pers.',
                ];
                if (hasMulti) row.push(`${multiDisciplineManpower} pers.`);
                row.push(`${totalActif24h} pers. (${teamsOnThisDay.length} éq.)`);
                row.push(demobLabel);
                tableBody.push(row);
            }
        }

        const bannerHeight = 15;
        const bannerW = pageWidth - 2 * margin;

        doc.setFillColor(248, 250, 252);
        doc.setDrawColor(226, 232, 240);
        doc.roundedRect(margin, currentY, bannerW, bannerHeight, 2, 2, 'FD');
        doc.setFillColor(...BRAND_COLORS.blue);
        doc.roundedRect(margin, currentY, 3, bannerHeight, 1.5, 1.5, 'F');

        doc.setFontSize(10.5); doc.setFont('helvetica', 'bold'); doc.setTextColor(...BRAND_COLORS.navy);
        doc.text(pdfSafe(disciplineName).toUpperCase(), margin + 10, currentY + 9.8);

        const pillMob = `MOBILISE J+N : ${discTotalMobilizedGlobal} PERS.`;
        const pillPeak = `PIC SITE : ${discPeakGlobal} PERS.`;
        doc.setFontSize(8.2); doc.setFont('helvetica', 'bold');

        const mobW = doc.getTextWidth(pillMob) + 10;
        doc.setFillColor(...BRAND_COLORS.purple);
        doc.roundedRect(margin + bannerW - mobW - 4, currentY + 2.5, mobW, bannerHeight - 5, 4, 4, 'F');
        doc.setTextColor(...BRAND_COLORS.white);
        doc.text(pillMob, margin + bannerW - mobW / 2 - 4, currentY + 9.5, { align: 'center' });

        const peakW = doc.getTextWidth(pillPeak) + 10;
        doc.setFillColor(...BRAND_COLORS.cyan);
        doc.roundedRect(margin + bannerW - mobW - peakW - 8, currentY + 2.5, peakW, bannerHeight - 5, 4, 4, 'F');
        doc.setTextColor(...BRAND_COLORS.white);
        doc.text(pillPeak, margin + bannerW - mobW - peakW / 2 - 8, currentY + 9.5, { align: 'center' });

        currentY += bannerHeight + 3;

        const headCols = hasMulti
            ? ['Date', 'Pic Simultané (Sur Site)', 'Effectif Déjà Mobilisé', 'Nouvelles Entrées (1er Jour)', 'Multi-Discipline', 'Total Actif 24h (J+N)', 'Fin / Démobilisés ce jour']
            : ['Date', 'Pic Simultané (Sur Site)', 'Effectif Déjà Mobilisé', 'Nouvelles Entrées (1er Jour)', 'Total Actif 24h (J+N)', 'Fin / Démobilisés ce jour'];

        autoTable(doc, {
            startY: currentY,
            margin: { left: margin, right: margin },
            theme: 'plain',
            headStyles: { fontStyle: 'bold', textColor: BRAND_COLORS.slate500 as any, fontSize: 8, cellPadding: { top: 3, bottom: 3, left: 3, right: 3 } },
            head: [headCols],
            body: tableBody,
            styles: { fontSize: 8.3, cellPadding: { top: 3.5, bottom: 3.5, left: 3, right: 3 }, textColor: BRAND_COLORS.navy as any, font: 'helvetica' },
            columnStyles: hasMulti
                ? {
                    0: { fontStyle: 'bold', cellWidth: 68 },
                    1: { fontStyle: 'bold', textColor: BRAND_COLORS.cyan as any },
                    2: { textColor: BRAND_COLORS.slate500 as any },
                    3: { textColor: [234, 88, 12] as any, fontStyle: 'bold' },
                    4: { textColor: BRAND_COLORS.slate500 as any },
                    5: { fontStyle: 'bold', textColor: BRAND_COLORS.purple as any },
                    6: { textColor: [16, 185, 129] as any, fontStyle: 'bold' },
                }
                : {
                    0: { fontStyle: 'bold', cellWidth: 74 },
                    1: { fontStyle: 'bold', textColor: BRAND_COLORS.cyan as any, cellWidth: 62 },
                    2: { textColor: BRAND_COLORS.slate500 as any, cellWidth: 62 },
                    3: { textColor: [234, 88, 12] as any, fontStyle: 'bold', cellWidth: 66 },
                    4: { fontStyle: 'bold', textColor: BRAND_COLORS.purple as any, cellWidth: 66 },
                    5: { textColor: [5, 150, 105] as any, fontStyle: 'bold', cellWidth: 60 },
                },
            didDrawCell: data => {
                if (data.row.index === data.table.body.length - 1 || data.section === 'head') {
                    doc.setDrawColor(226, 232, 240);
                    doc.setLineWidth(0.5);
                    doc.line(data.cell.x, data.cell.y + data.cell.height, data.cell.x + data.cell.width, data.cell.y + data.cell.height);
                } else if (data.section === 'body') {
                    doc.setDrawColor(241, 245, 249);
                    doc.setLineWidth(0.3);
                    doc.line(data.cell.x, data.cell.y + data.cell.height, data.cell.x + data.cell.width, data.cell.y + data.cell.height);
                }
            },
        });
        currentY = (doc as any).lastAutoTable.finalY + 10;
    }
};

// --- PAGE 5: DAILY STAFF HISTOGRAM + DAILY MATRIX + COHORT-AWARE NOMINATIVE PROOF ---
const generateResourceAnalysisPage = (
    doc: jsPDF,
    results: CalculationResults,
    parameters: AppParameters
) => {
    const margin = 15;
    const pageWidth = doc.internal.pageSize.getWidth();
    let currentY = margin;

    const granular = expandToGranularTasks(results.scheduledTasks);

    doc.setFillColor(...BRAND_COLORS.navy);
    doc.rect(0, 0, pageWidth, 22, 'F');
    doc.setFillColor(...BRAND_COLORS.blue);
    doc.rect(0, 22, pageWidth, 1.2, 'F');
    doc.setFontSize(16); doc.setFont('helvetica', 'bold'); doc.setTextColor(...BRAND_COLORS.white);
    doc.text('HISTOGRAMME & PREUVE NOMINATIVE DES EFFECTIFS JOURNALIERS', margin, 14);
    doc.setFontSize(9); doc.setFont('helvetica', 'normal'); doc.setTextColor(...BRAND_COLORS.slate300);
    doc.text('Pic simultané réel sur site (sans double-comptage Jour/Nuit), matrice chiffrée et justification par poste', pageWidth - margin, 14, { align: 'right' });
    currentY = 28;

    const dailyManpower: Record<string, Record<string, number>> = {};
    const dailyTruePeak: Record<string, number> = {};
    const dailyMobilized24h: Record<string, number> = {};
    const dailyProofRows: {
        dayKey: string;
        dateLabel: string;
        peak: number;
        regimeAndWindowLabel: string;
        dayShiftSummary: string;
        nightShiftSummary: string;
        mobilized24hSummary: string;
        nominativeProofText: string;
    }[] = [];

    const sortedDisciplines = Array.from(new Set(granular.map(t => t.discipline))).sort(naturalCompare);
    const colorMap = new Map(sortedDisciplines.map((d, i) => [d, DISC_COLORS[i % DISC_COLORS.length]]));

    const days: string[] = [];
    const start = new Date(parameters.shutdownStart); start.setHours(0, 0, 0, 0);
    const maxEndMs = granular.length > 0 ? Math.max(...granular.map(t => t.endTime.getTime())) : start.getTime();
    const end = new Date(Math.max(new Date(parameters.shutdownEnd).getTime(), maxEndMs)); end.setHours(23, 59, 59, 999);

    for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
        const dayKey = getLocalDateKey(d);
        days.push(dayKey);
        dailyManpower[dayKey] = {};
    }

    let maxGlobalDailyPeak = 0;

    days.forEach(dayKey => {
        const dt = parseLocalDateKey(dayKey);
        const dayStart = dt.getTime();
        const dayEndTs = dayStart + 24 * 3600000;
        const tasksOnDay = granular.filter(t => t.startTime.getTime() < dayEndTs && t.endTime.getTime() > dayStart);

        const peakByDiscipline: Record<string, number> = {};
        sortedDisciplines.forEach(disc => {
            const discTasks = tasksOnDay.filter(t => t.discipline === disc);
            peakByDiscipline[disc] = calculateDailyPeakManpower(discTasks, dayStart, dayEndTs);
        });
        dailyManpower[dayKey] = peakByDiscipline;

        const { peak, cohorts } = analyzePeakCohorts(tasksOnDay, dayStart, dayEndTs);
        dailyTruePeak[dayKey] = peak;
        if (peak > maxGlobalDailyPeak) maxGlobalDailyPeak = peak;

        const distinctTeamsMap = new Map<string, number>();
        tasksOnDay.forEach(t => {
            distinctTeamsMap.set(t.team, Math.max(distinctTeamsMap.get(t.team) || 0, t.manpower || 0));
        });
        let mob24 = 0;
        distinctTeamsMap.forEach(mp => { mob24 += mp; });
        dailyMobilized24h[dayKey] = mob24;

        if (peak > 0 && cohorts.length > 0) {
            const dayShiftMap = new Map<string, number>();
            const nightShiftMap = new Map<string, number>();
            tasksOnDay.forEach(t => {
                const sStart = Math.max(t.startTime.getTime(), dayStart);
                const sEnd = Math.min(t.endTime.getTime(), dayEndTs);
                const startH = t.startTime.getHours();
                const isNight = startH >= 18 || startH < 5 || (sStart === dayStart && sEnd <= dayStart + 9 * 3600000);
                if (isNight) nightShiftMap.set(t.team, t.manpower || 0);
                else dayShiftMap.set(t.team, t.manpower || 0);
            });
            const dayShiftMp = Array.from(dayShiftMap.values()).reduce((a, b) => a + b, 0);
            const nightShiftMp = Array.from(nightShiftMap.values()).reduce((a, b) => a + b, 0);

            const describeWindowTag = (c: PeakCohortSegment): string => {
                const sLbl = fmtHHMM(new Date(c.startMs));
                const eLbl = fmtEndHHMM(new Date(c.endMs), dayStart);
                const midH = ((c.startMs + c.endMs) / 2 - dayStart) / 3600000;
                const shiftTag = midH >= 7.5 && midH < 20 ? 'Jour' : 'Nuit';
                return `${shiftTag} ${sLbl}-${eLbl}`;
            };

            let regimeAndWindowLabel: string;
            let nominativeProofText: string;

            if (cohorts.length === 1) {
                const c = cohorts[0];
                regimeAndWindowLabel = describeWindowTag(c);
                nominativeProofText = formatCohortProofEquation(c.teams, peak);
            } else {
                // Multiple distinct relay cohorts reach the exact same simultaneous peak on this day!
                // Deduplicate identical team signatures across 00:00-08:00 and 20:00-24:00 so Night cohort isn't printed twice
                const uniqueCohortGroups = new Map<string, { windows: string[]; teams: PeakCohortSegment['teams'] }>();
                cohorts.forEach(c => {
                    const sig = c.teams.map(t => t.teamKey).join('|');
                    const wLbl = `${fmtHHMM(new Date(c.startMs))}-${fmtEndHHMM(new Date(c.endMs), dayStart)}`;
                    if (!uniqueCohortGroups.has(sig)) {
                        uniqueCohortGroups.set(sig, { windows: [wLbl], teams: c.teams });
                    } else {
                        uniqueCohortGroups.get(sig)!.windows.push(wLbl);
                    }
                });

                const groupEntries = Array.from(uniqueCohortGroups.values());
                if (groupEntries.length === 1) {
                    regimeAndWindowLabel = `Nuit (${groupEntries[0].windows.join(' & ')})`;
                    nominativeProofText = formatCohortProofEquation(groupEntries[0].teams, peak);
                } else {
                    regimeAndWindowLabel = `Continu J & N (${peak}p / poste)`;
                    nominativeProofText = groupEntries
                        .map(g => `[${g.windows.join(' & ')}] ${formatCohortProofEquation(g.teams, peak)}`)
                        .join('\n');
                }
            }

            dailyProofRows.push({
                dayKey,
                dateLabel: pdfSafe(dt.toLocaleDateString('fr-FR', { weekday: 'short', day: '2-digit', month: 'short' })),
                peak,
                regimeAndWindowLabel: pdfSafe(regimeAndWindowLabel),
                dayShiftSummary: dayShiftMap.size > 0 ? `${dayShiftMap.size} éq. (${dayShiftMp} p.)` : '-',
                nightShiftSummary: nightShiftMap.size > 0 ? `${nightShiftMap.size} éq. (${nightShiftMp} p.)` : '-',
                mobilized24hSummary: `${mob24} p. (${distinctTeamsMap.size} éq.)`,
                nominativeProofText: pdfSafe(nominativeProofText),
            });
        }
    });

    // === 1. STACKED BAR CHART ===
    const chartX = margin + 8;
    const chartY = currentY + 2;
    const chartW = pageWidth - margin * 2 - 8;
    const chartH = 58;
    const maxManpower = Math.max(...days.map(day => dailyTruePeak[day] || 0), 1) * 1.16;
    const barTotalW = chartW / Math.max(days.length, 1);
    const barW = Math.min(barTotalW * 0.68, 24);

    doc.setDrawColor(...BRAND_COLORS.cardBorder); doc.setLineWidth(0.15);
    const yAxisSteps = 5;
    for (let i = 0; i <= yAxisSteps; i++) {
        const gridY = chartY + chartH - (i / yAxisSteps) * chartH;
        doc.line(chartX, gridY, chartX + chartW, gridY);
        doc.setFontSize(6); doc.setTextColor(...BRAND_COLORS.slate500);
        doc.text(Math.round((i / yAxisSteps) * maxManpower).toString(), chartX - 2, gridY + 1, { align: 'right' });
    }

    days.forEach((day, i) => {
        let barBottom = chartY + chartH;
        const dayX = chartX + i * barTotalW + (barTotalW - barW) / 2;
        sortedDisciplines.forEach(disc => {
            const val = dailyManpower[day][disc] || 0;
            if (val > 0) {
                const barH = (val / maxManpower) * chartH;
                const [r, g, b] = hexToRgb(colorMap.get(disc)!);
                doc.setFillColor(r, g, b);
                doc.rect(dayX, barBottom - barH, barW, barH, 'F');
                barBottom -= barH;
            }
        });
        const dayTotal = dailyTruePeak[day] || 0;
        if (dayTotal > 0) {
            doc.setFontSize(6.2); doc.setFont('helvetica', 'bold'); doc.setTextColor(...BRAND_COLORS.navy);
            doc.text(String(dayTotal), dayX + barW / 2, barBottom - 1.5, { align: 'center' });
        }
        const dt = parseLocalDateKey(day);
        doc.setFontSize(5.5); doc.setFont('helvetica', 'normal'); doc.setTextColor(...BRAND_COLORS.slate500);
        doc.text(`${dt.getDate().toString().padStart(2, '0')}/${(dt.getMonth() + 1).toString().padStart(2, '0')}`, dayX + barW / 2, chartY + chartH + 3.8, { align: 'center' });
    });

    currentY = chartY + chartH + 8;
    let legendX = margin;
    sortedDisciplines.forEach(disc => {
        const cleanDisc = pdfSafe(disc);
        const tw = doc.getTextWidth(cleanDisc);
        if (legendX + tw + 12 > pageWidth - margin) { legendX = margin; currentY += 5; }
        const [r, g, b] = hexToRgb(colorMap.get(disc)!);
        doc.setFillColor(r, g, b);
        doc.roundedRect(legendX, currentY - 2.2, 3, 3, 0.5, 0.5, 'F');
        doc.setFontSize(7); doc.setTextColor(...BRAND_COLORS.slate700);
        doc.text(cleanDisc, legendX + 4.5, currentY);
        legendX += tw + 14;
    });

    currentY += 6;

    // === 2. ALWAYS INCLUDE COMPACT DAILY MATRIX (DISCIPLINES + PIC SITE + MOBILISÉ 24H) ===
    doc.setFontSize(9.5); doc.setFont('helvetica', 'bold'); doc.setTextColor(...BRAND_COLORS.navy);
    doc.text('Matrice Chiffrée Journalière : Pic Simultané sur Site vs Total Mobilisé 24h (Jour + Nuit)', margin, currentY);
    currentY += 2.5;

    const matrixHead = [[
        'Discipline / Indicateur',
        ...days.map(d => {
            const dt = parseLocalDateKey(d);
            return `${dt.getDate().toString().padStart(2, '0')}/${(dt.getMonth() + 1).toString().padStart(2, '0')}`;
        }),
    ]];
    const matrixBody = sortedDisciplines.map(disc => [
        pdfSafe(disc),
        ...days.map(day => {
            const v = dailyManpower[day][disc] || 0;
            return v > 0 ? String(v) : '-';
        }),
    ]);
    matrixBody.push(['PIC SIMULTANE (SITE)', ...days.map(day => String(dailyTruePeak[day] || 0))]);
    matrixBody.push(['MOBILISE 24H (J+N)', ...days.map(day => String(dailyMobilized24h[day] || 0))]);

    autoTable(doc, {
        startY: currentY,
        margin: { left: margin, right: margin },
        head: matrixHead,
        body: matrixBody,
        theme: 'grid',
        headStyles: { fillColor: BRAND_COLORS.navy as any, fontSize: 6.5, halign: 'center', textColor: BRAND_COLORS.white as any, cellPadding: 1.3 },
        styles: { fontSize: 6.5, cellPadding: 1.3, halign: 'center', font: 'helvetica' },
        columnStyles: { 0: { halign: 'left', fontStyle: 'bold', cellWidth: 46 } },
        alternateRowStyles: { fillColor: [248, 250, 252] },
        didParseCell: data => {
            if (data.section === 'body' && data.row.index === matrixBody.length - 2) {
                data.cell.styles.fontStyle = 'bold';
                data.cell.styles.fillColor = [224, 242, 254];
                data.cell.styles.textColor = [12, 74, 110];
            } else if (data.section === 'body' && data.row.index === matrixBody.length - 1) {
                data.cell.styles.fontStyle = 'bold';
                data.cell.styles.fillColor = [243, 232, 255];
                data.cell.styles.textColor = [107, 33, 168];
            }
        },
    });
    currentY = (doc as any).lastAutoTable.finalY + 6;

    // === 3. COHORT-AWARE MATHEMATICAL & NOMINATIVE PROOF TABLE ===
    if (dailyProofRows.length > 0) {
        const firstProofPage = doc.getNumberOfPages();
        if (currentY > doc.internal.pageSize.getHeight() - 48) {
            doc.addPage('a3', 'l');
            doc.setFillColor(...BRAND_COLORS.navy);
            doc.rect(0, 0, pageWidth, 16, 'F');
            doc.setFontSize(11); doc.setFont('helvetica', 'bold'); doc.setTextColor(...BRAND_COLORS.white);
            doc.text('PREUVE MATHEMATIQUE & NOMINATIVE DES EFFECTIFS AU PIC (JOUR PAR JOUR)', margin, 11);
            currentY = 22;
        } else {
            doc.setFontSize(9.5); doc.setFont('helvetica', 'bold'); doc.setTextColor(...BRAND_COLORS.navy);
            doc.text('Preuve Mathématique & Nominative des Effectifs au Pic (Justification Exacte par Poste Jour / Nuit)', margin, currentY);
            currentY += 2.5;
        }

        // Exact 390mm column widths: 34 + 38 + 25 + 26 + 26 + 28 + 213 = 390mm
        autoTable(doc, {
            startY: currentY,
            margin: { left: margin, right: margin, top: 20 },
            theme: 'grid',
            headStyles: { fillColor: BRAND_COLORS.navy as any, fontSize: 7.2, fontStyle: 'bold', textColor: BRAND_COLORS.white as any, cellPadding: 1.8 },
            head: [[
                'Jour',
                'Poste / Créneau du Pic',
                'Pic Site',
                'Poste Jour',
                'Poste Nuit',
                'Total 24h (J+N)',
                'Preuve Nominative des Équipes Présentes Simultanément au Pic',
            ]],
            body: dailyProofRows.map(r => [
                r.peak === maxGlobalDailyPeak ? `${r.dateLabel} [PIC MAX]` : r.dateLabel,
                r.regimeAndWindowLabel,
                `${r.peak} pers.`,
                r.dayShiftSummary,
                r.nightShiftSummary,
                r.mobilized24hSummary,
                r.nominativeProofText,
            ]),
            styles: { fontSize: 6.9, cellPadding: 1.7, font: 'helvetica', valign: 'middle' },
            columnStyles: {
                0: { fontStyle: 'bold', cellWidth: 34 },
                1: { halign: 'center', cellWidth: 38, fontStyle: 'bold', textColor: BRAND_COLORS.navy as any },
                2: { halign: 'center', cellWidth: 25, fontStyle: 'bold', textColor: BRAND_COLORS.cyan as any, fillColor: [240, 249, 255] as any },
                3: { halign: 'center', cellWidth: 26 },
                4: { halign: 'center', cellWidth: 26 },
                5: { halign: 'center', cellWidth: 28, fontStyle: 'bold', textColor: BRAND_COLORS.purple as any },
                6: { cellWidth: 213, textColor: BRAND_COLORS.slate700 as any },
            },
            alternateRowStyles: { fillColor: [248, 250, 252] },
            didDrawPage: () => {
                if (doc.getNumberOfPages() > firstProofPage) {
                    doc.setFillColor(...BRAND_COLORS.navy);
                    doc.rect(0, 0, pageWidth, 14, 'F');
                    doc.setFontSize(9); doc.setFont('helvetica', 'bold'); doc.setTextColor(...BRAND_COLORS.white);
                    doc.text('PREUVE MATHEMATIQUE & NOMINATIVE DES EFFECTIFS (SUITE)', margin, 9);
                    doc.text('PlanneX', pageWidth - margin, 9, { align: 'right' });
                }
            },
        });
    }
};

// --- PAGE 6: MULTI-DISCIPLINE COMBINED MISSIONS ---
const generateMultiDisciplinePage = (doc: jsPDF, results: CalculationResults, isColdStopFlow: boolean) => {
    const combinedTasks = results.scheduledTasks.filter(t => t.multiDisciplineId);
    if (combinedTasks.length === 0) return;

    doc.addPage('a3', 'l');
    const margin = 15;
    const pageWidth = doc.internal.pageSize.getWidth();
    let currentY = margin;

    doc.setFillColor(...BRAND_COLORS.navy);
    doc.rect(0, 0, pageWidth, 22, 'F');
    doc.setFillColor(...BRAND_COLORS.purple);
    doc.rect(0, 22, pageWidth, 1.2, 'F');
    doc.setFontSize(16); doc.setFont('helvetica', 'bold'); doc.setTextColor(...BRAND_COLORS.white);
    doc.text('TACHES MULTI-DISCIPLINES (MISSIONS COMBINEES)', margin, 14);
    doc.setFontSize(9); doc.setFont('helvetica', 'normal'); doc.setTextColor(...BRAND_COLORS.slate300);
    doc.text('Missions nécessitant une coordination inter-équipes', pageWidth - margin, 14, { align: 'right' });
    currentY = 32;

    const groupedByMission: Record<string, ScheduledTask[]> = {};
    combinedTasks.forEach(t => {
        if (!groupedByMission[t.multiDisciplineId!]) groupedByMission[t.multiDisciplineId!] = [];
        groupedByMission[t.multiDisciplineId!].push(t);
    });

    const missionsList = Object.values(groupedByMission).sort((a, b) => a[0].startTime.getTime() - b[0].startTime.getTime());

    for (const missionTasks of missionsList) {
        if (currentY > doc.internal.pageSize.getHeight() - 40) {
            doc.addPage('a3', 'l');
            currentY = margin + 10;
        }

        const missionStart = new Date(Math.min(...missionTasks.map(t => t.startTime.getTime())));
        const missionEnd = new Date(Math.max(...missionTasks.map(t => t.endTime.getTime())));
        const mainTaskName = pdfSafe(missionTasks[0].action || 'Mission Combinée');

        doc.setFontSize(11); doc.setFont('helvetica', 'bold'); doc.setTextColor(...BRAND_COLORS.purple);
        doc.text(mainTaskName.toUpperCase(), margin, currentY);
        currentY += 5;

        doc.setFontSize(8); doc.setFont('helvetica', 'normal'); doc.setTextColor(...BRAND_COLORS.slate500);
        doc.text(`Période: ${formatDate(missionStart)} - ${formatDate(missionEnd)}`, margin, currentY);
        currentY += 4;

        const tableBody = missionTasks.map(t => [
            pdfSafe(isColdStopFlow ? t.discipline : formatTeamDisplayName(t.team, t.discipline)),
            pdfSafe(t.action),
            formatFullDateTime(t.startTime),
            formatFullDateTime(t.endTime),
            String(t.manpower),
            `${t.duration.toFixed(1)}h`,
        ]);

        autoTable(doc, {
            startY: currentY,
            margin: { left: margin, right: margin },
            head: [['Discipline / Équipe', 'Action Spécifique', 'Début', 'Fin', 'Pers.', 'Durée']],
            body: tableBody,
            theme: 'grid',
            headStyles: { fillColor: BRAND_COLORS.purple as any, textColor: 255 as any, fontSize: 8, fontStyle: 'bold' },
            styles: { fontSize: 7.5, cellPadding: 2, font: 'helvetica' },
            columnStyles: {
                0: { cellWidth: 55 },
                1: { cellWidth: 'auto' },
                2: { cellWidth: 36 },
                3: { cellWidth: 36 },
                4: { cellWidth: 18, halign: 'right' },
                5: { cellWidth: 20, halign: 'right' },
            },
            alternateRowStyles: { fillColor: [248, 250, 252] as any },
        });

        currentY = (doc as any).lastAutoTable.finalY + 12;
    }
};

// --- MAIN UNIFIED EXPORT FUNCTION ---
export const exportTeamPlanningToPDF = async (
    results: CalculationResults,
    parameters: AppParameters,
    title: string,
    isColdStopFlow: boolean,
    filter?: { start: Date; end: Date } | null,
    options?: TeamPlanningExportOptions
): Promise<jsPDF> => {
    return new Promise(async (resolve, reject) => {
        try {
            let tasksToExport = results.scheduledTasks;
            if (options?.contentFilters) {
                const { maintenanceType, manpower } = options.contentFilters;
                if (maintenanceType.length > 0) {
                    tasksToExport = tasksToExport.filter(t => t.maintenanceType && maintenanceType.includes(t.maintenanceType));
                }
                if (manpower !== undefined && !isNaN(manpower)) {
                    tasksToExport = tasksToExport.filter(t => t.manpower === manpower);
                }
            }

            let dashboardTasksToExport = [...tasksToExport];
            if (options?.contentFilters?.discipline && options.contentFilters.discipline.length > 0) {
                dashboardTasksToExport = dashboardTasksToExport.filter(t => options.contentFilters.discipline.includes(t.discipline));
            }

            const dashboardFilteredResults: CalculationResults = {
                ...results,
                scheduledTasks: dashboardTasksToExport,
                kpis: {
                    ...results.kpis,
                    totalTasks: dashboardTasksToExport.length,
                    totalManHours: dashboardTasksToExport.reduce((sum, t) => sum + t.manHours, 0),
                },
            };

            const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a3', compress: true });

            // ── PAGE 1: COVER PAGE ─────────────────────────────────────────────
            drawTeamPlanningCoverPage(doc, dashboardFilteredResults, parameters, options, filter);

            if (options?.includeDashboard) {
                doc.addPage('a3', 'l');
                await generateExecutiveSummaryPage(doc, dashboardFilteredResults, parameters, title, options);
                doc.addPage('a3', 'l');
                generateOrganizationalPage(doc, dashboardFilteredResults);
                doc.addPage('a3', 'l');
                generateMobilizationDashboardPage(doc, dashboardFilteredResults, parameters);
                doc.addPage('a3', 'l');
                generateResourceAnalysisPage(doc, dashboardFilteredResults, parameters);
                generateMultiDisciplinePage(doc, dashboardFilteredResults, isColdStopFlow);
            }

            // ── PER-DISCIPLINE UNIFIED DAILY ROADMAP (COMPACT, ZERO ORPHAN HEADERS) ──
            const allTasksForRoadmap = dashboardFilteredResults.scheduledTasks;
            const roadmapMargin = 15;
            const pw = doc.internal.pageSize.getWidth();
            const ph = doc.internal.pageSize.getHeight();

            const multiDisciplineGroupMap = new Map<string, ScheduledTask[]>();
            const singleDisciplineParentTasks: ScheduledTask[] = [];
            const candidateGroups = new Map<string, ScheduledTask[]>();

            for (const t of allTasksForRoadmap) {
                if ((t as any).multiDisciplineId) {
                    const mid = String((t as any).multiDisciplineId);
                    if (!multiDisciplineGroupMap.has(mid)) multiDisciplineGroupMap.set(mid, []);
                    multiDisciplineGroupMap.get(mid)!.push(t);
                    continue;
                }
                const key = `${t.action.trim()}|${(t.equipment || '').trim()}|${t.startTime.getTime()}|${t.endTime.getTime()}`;
                if (!candidateGroups.has(key)) candidateGroups.set(key, []);
                candidateGroups.get(key)!.push(t);
            }

            for (const [key, group] of candidateGroups) {
                const uniqueDisciplines = new Set(group.map(t => t.discipline));
                if (uniqueDisciplines.size > 1) {
                    multiDisciplineGroupMap.set(key, group);
                } else {
                    singleDisciplineParentTasks.push(...group);
                }
            }

            const singleDisciplineTasks = expandToGranularTasks(singleDisciplineParentTasks);
            const allDisciplines = Array.from(new Set(singleDisciplineTasks.map(t => t.discipline))).sort(naturalCompare);

            for (const disciplineName of allDisciplines) {
                const cleanDiscName = pdfSafe(disciplineName);
                const realUniqueTaskCount = singleDisciplineParentTasks.filter(t => t.discipline === disciplineName).length;
                const disciplineTasks = singleDisciplineTasks
                    .filter(t => t.discipline === disciplineName)
                    .sort((a, b) => {
                        const teamCmp = naturalCompare(
                            formatTeamDisplayName(a.team, disciplineName),
                            formatTeamDisplayName(b.team, disciplineName)
                        );
                        return teamCmp !== 0 ? teamCmp : a.startTime.getTime() - b.startTime.getTime();
                    });

                const teamsInDiscipline = Array.from(new Set(disciplineTasks.map(t => t.team))).sort((a, b) =>
                    naturalCompare(formatTeamDisplayName(a, disciplineName), formatTeamDisplayName(b, disciplineName))
                );

                doc.addPage('a3', 'l');
                const firstDisciplinePage = doc.getNumberOfPages();
                let currentY = roadmapMargin;

                // Discipline Main Header (preserved cleanly on first page of discipline!)
                doc.setFillColor(...BRAND_COLORS.navy);
                doc.rect(0, 0, pw, 18, 'F');
                doc.setFillColor(...BRAND_COLORS.emerald);
                doc.rect(0, 18, pw, 1.2, 'F');
                doc.setFontSize(13.5); doc.setFont('helvetica', 'bold'); doc.setTextColor(...BRAND_COLORS.white);
                doc.text(`FEUILLE DE ROUTE JOURNALIERE PAR EQUIPE - ${cleanDiscName.toUpperCase()}`, roadmapMargin, 11.5);
                doc.setFontSize(9); doc.setFont('helvetica', 'normal'); doc.setTextColor(...BRAND_COLORS.slate300);
                doc.text('Planning opérationnel terrain par jour et par équipe', pw - roadmapMargin, 11.5, { align: 'right' });
                currentY = 24;

                const discPeakManpower = calculateDailyPeakManpower(disciplineTasks);
                const discTotalSumManpower = computeTotalMobilizedPeople(disciplineTasks);
                const discTotalManHours = disciplineTasks.reduce((s, t) => s + t.manHours, 0);

                autoTable(doc, {
                    startY: currentY,
                    margin: { left: roadmapMargin, right: roadmapMargin },
                    theme: 'grid',
                    styles: { halign: 'center', fillColor: BRAND_COLORS.lightBg as any, textColor: BRAND_COLORS.navy as any, cellPadding: 2.2 },
                    body: [[
                        { content: `Pic Simultané (Site) : ${discPeakManpower} pers.`, styles: { fontStyle: 'bold', fontSize: 9.2, textColor: BRAND_COLORS.cyan as any } },
                        { content: `Total Mobilisé (J+N) : ${discTotalSumManpower} pers.`, styles: { fontStyle: 'bold', fontSize: 9.2, textColor: BRAND_COLORS.purple as any } },
                        { content: `Charge Totale : ${discTotalManHours.toFixed(1)} H-H`, styles: { fontStyle: 'bold', fontSize: 9.2 } },
                        { content: `Équipes Actives : ${teamsInDiscipline.length}`, styles: { fontStyle: 'bold', fontSize: 9.2 } },
                        { content: `Tâches Uniques : ${realUniqueTaskCount} (${disciplineTasks.length} postes)`, styles: { fontStyle: 'bold', fontSize: 9.2 } },
                    ]],
                });
                currentY = (doc as any).lastAutoTable.finalY + 7;

                const minTime = Math.min(...disciplineTasks.map(t => t.startTime.getTime()));
                const maxTime = Math.max(...disciplineTasks.map(t => t.endTime.getTime()));
                const activeDays: Date[] = [];
                const dIter = new Date(minTime);
                dIter.setHours(0, 0, 0, 0);
                const dEnd = new Date(maxTime);
                dEnd.setHours(23, 59, 59, 999);
                while (dIter.getTime() <= dEnd.getTime()) {
                    activeDays.push(new Date(dIter));
                    dIter.setDate(dIter.getDate() + 1);
                }

                for (const day of activeDays) {
                    const dayStartTs = day.getTime();
                    const dayEndTs = dayStartTs + 24 * 3600000;

                    if (filter && (dayEndTs <= filter.start.getTime() || dayStartTs >= filter.end.getTime())) {
                        continue;
                    }

                    const dayTasks = disciplineTasks.filter(
                        t => t.startTime.getTime() < dayEndTs && t.endTime.getTime() > dayStartTs
                    );
                    if (dayTasks.length === 0) continue;

                    // Prevent orphan day banner: ensure at least 48mm remain on current page for banner + header + rows
                    if (currentY > ph - 48) {
                        doc.addPage('a3', 'l');
                        doc.setFillColor(...BRAND_COLORS.navy);
                        doc.rect(0, 0, pw, 14, 'F');
                        doc.setFontSize(9); doc.setFont('helvetica', 'bold'); doc.setTextColor(...BRAND_COLORS.white);
                        doc.text(`${cleanDiscName.toUpperCase()} - FEUILLE DE ROUTE (SUITE)`, roadmapMargin, 9.2);
                        doc.text('PlanneX', pw - roadmapMargin, 9.2, { align: 'right' });
                        currentY = 20;
                    }

                    const { peak: dayPeakManpower, cohorts: dayCohorts } = analyzePeakCohorts(dayTasks, dayStartTs, dayEndTs);
                    const peakBadgeWindow =
                        dayCohorts.length === 1
                            ? ` (${fmtHHMM(new Date(dayCohorts[0].startMs))}-${fmtEndHHMM(new Date(dayCohorts[0].endMs), dayStartTs)})`
                            : dayCohorts.length > 1
                                ? ' (Continu J/N)'
                                : '';

                    const teamsOnThisDay = Array.from(new Set(dayTasks.map(t => t.team))).sort((a, b) =>
                        naturalCompare(formatTeamDisplayName(a, disciplineName), formatTeamDisplayName(b, disciplineName))
                    );

                    let multiDisciplineManpower = 0;
                    for (const group of multiDisciplineGroupMap.values()) {
                        if (group.some(t => t.discipline === disciplineName)) {
                            const firstTask = group[0];
                            if (firstTask.startTime.getTime() < dayEndTs && firstTask.endTime.getTime() > dayStartTs) {
                                multiDisciplineManpower += group
                                    .filter(t => t.discipline === disciplineName)
                                    .reduce((sum, t) => sum + (t.manpower || 0), 0);
                            }
                        }
                    }

                    let dejaSurSite = 0;
                    let nouveauxArrivants = 0;
                    const dayTotalSumManpower = teamsOnThisDay.reduce((sum, teamName) => {
                        const allForTeam = disciplineTasks.filter(t => t.team === teamName);
                        const firstEverStart = Math.min(...allForTeam.map(t => t.startTime.getTime()));
                        const teamTasks = dayTasks.filter(t => t.team === teamName);
                        const teamManpower = Math.max(...teamTasks.map(t => t.manpower || 0), 0);
                        if (firstEverStart < dayStartTs) dejaSurSite += teamManpower;
                        else nouveauxArrivants += teamManpower;
                        return sum + teamManpower;
                    }, 0);

                    const dayString = pdfSafe(
                        day.toLocaleDateString('fr-FR', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' })
                    ).toUpperCase();

                    // Build ONE unified, ultra-clean table for ALL teams active on this day!
                    interface UnifiedDayRowMeta {
                        isContinuationSameTeam: boolean;
                        isNewTeamToday: boolean;
                        isNightSlice: boolean;
                    }
                    const rowMetas: UnifiedDayRowMeta[] = [];
                    const unifiedRows: string[][] = [];
                    let dayTotalManHours = 0;

                    for (const teamName of teamsOnThisDay) {
                        const displayTeamName = formatTeamDisplayName(teamName, disciplineName);
                        const allForTeam = disciplineTasks.filter(t => t.team === teamName);
                        const firstEverStart = Math.min(...allForTeam.map(t => t.startTime.getTime()));
                        const isNewTeamToday = firstEverStart >= dayStartTs;

                        const teamTasksOnDay = dayTasks
                            .filter(t => t.team === teamName)
                            .sort((a, b) => a.startTime.getTime() - b.startTime.getTime());

                        teamTasksOnDay.forEach((t, sliceIdx) => {
                            const sliceStartMs = Math.max(t.startTime.getTime(), dayStartTs);
                            const sliceEndMs = Math.min(t.endTime.getTime(), dayEndTs);
                            const sliceHours = (sliceEndMs - sliceStartMs) / 3600000;
                            const mp = t.manpower || 0;
                            dayTotalManHours += sliceHours * mp;

                            const sliceLabel = `${fmtHHMM(new Date(sliceStartMs))} - ${fmtEndHHMM(new Date(sliceEndMs), dayStartTs)}`;
                            const isRolloverFromYesterday = t.startTime.getTime() < dayStartTs;
                            const continuesTomorrow = t.endTime.getTime() > dayEndTs;
                            const startH = t.startTime.getHours();
                            const isNightSlice = isRolloverFromYesterday || startH >= 18 || startH < 5;

                            let posteStatus = isNightSlice ? 'NUIT' : 'JOUR';
                            if (isRolloverFromYesterday) posteStatus = 'NUIT (Fin)';
                            else if (continuesTomorrow) posteStatus = 'NUIT (Déb.)';
                            if (isNewTeamToday && sliceIdx === 0) posteStatus += ' | NOUVEAU';

                            const shiftNum = extractShiftNumber(t.action);
                            const cleanMission = stripShiftSuffix(t.action);
                            const hsePrefix = t.isHighRisk ? '[HSE] ' : '';
                            const fullShiftRange = `${formatShortDateTime(t.startTime)} - ${formatShortDateTime(t.endTime)}${shiftNum ? ` (P#${shiftNum})` : ''}`;

                            const isContinuationSameTeam = sliceIdx > 0;
                            rowMetas.push({ isContinuationSameTeam, isNewTeamToday, isNightSlice });

                            unifiedRows.push([
                                isContinuationSameTeam ? `  -> ${displayTeamName} (soir)` : displayTeamName,
                                pdfSafe(posteStatus),
                                pdfSafe(`${hsePrefix}${cleanMission}`),
                                pdfSafe(t.equipment || '-'),
                                sliceLabel,
                                fullShiftRange,
                                isContinuationSameTeam ? `(${mp} p.)` : `${mp} p.`,
                                `${sliceHours.toFixed(1)} h`,
                            ]);
                        });
                    }

                    const dayBannerRightSummary = pdfSafe(
                        `Pic Simultané: ${dayPeakManpower + multiDisciplineManpower} pers.${peakBadgeWindow}   |   Déjà mobilisés: ${dejaSurSite} p.   |   Nouveaux: +${nouveauxArrivants} p.   |   Total Mobilisé 24h: ${dayTotalSumManpower + multiDisciplineManpower} pers.`
                    );

                    // Exact 390mm column widths on A3 Landscape:
                    // 44 + 34 + 124 + 62 + 30 + 58 + 18 + 20 = 390mm
                    autoTable(doc, {
                        startY: currentY,
                        margin: { top: 20, left: roadmapMargin, right: roadmapMargin },
                        theme: 'grid',
                        headStyles: { fontStyle: 'bold', fontSize: 7.8 },
                        head: [
                            [
                                {
                                    content: `${dayString}  -  ${teamsOnThisDay.length} équipe${teamsOnThisDay.length > 1 ? 's' : ''} active${teamsOnThisDay.length > 1 ? 's' : ''}`,
                                    colSpan: 3,
                                    styles: {
                                        fillColor: [241, 245, 249] as any,
                                        textColor: BRAND_COLORS.navy as any,
                                        fontSize: 9,
                                        fontStyle: 'bold',
                                        halign: 'left' as const,
                                        cellPadding: { top: 2.8, bottom: 2.8, left: 3, right: 3 },
                                    },
                                },
                                {
                                    content: dayBannerRightSummary,
                                    colSpan: 5,
                                    styles: {
                                        fillColor: [241, 245, 249] as any,
                                        textColor: [15, 118, 110] as any,
                                        fontSize: 8,
                                        fontStyle: 'bold',
                                        halign: 'right' as const,
                                        cellPadding: { top: 2.8, bottom: 2.8, left: 3, right: 3 },
                                    },
                                },
                            ],
                            ['Équipe', 'Poste / Statut', 'Mission Exécutée', 'Équipement', 'Tranche Jour', 'Créneau Complet Poste', 'Effectif', 'Heures / j'],
                        ],
                        body: unifiedRows,
                        foot: [[
                            { content: `BILAN ${day.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' })}`, styles: { fontStyle: 'bold' } },
                            { content: `${teamsOnThisDay.length} éq. distinctes`, styles: { halign: 'center' as const, fontStyle: 'bold' } },
                            { content: `Pic Simultané sur Site : ${dayPeakManpower + multiDisciplineManpower} pers.${peakBadgeWindow}`, colSpan: 2, styles: { fontStyle: 'bold', textColor: BRAND_COLORS.cyan as any } },
                            { content: `Total Mobilisé 24h : ${dayTotalSumManpower + multiDisciplineManpower} pers.`, colSpan: 3, styles: { halign: 'right' as const, fontStyle: 'bold', textColor: BRAND_COLORS.purple as any } },
                            { content: `${dayTotalManHours.toFixed(0)} H-H`, styles: { halign: 'right' as const, fontStyle: 'bold' } },
                        ]],
                        footStyles: { fillColor: [226, 232, 240] as any, textColor: BRAND_COLORS.navy as any, fontSize: 7.5, cellPadding: 2 },
                        styles: { cellPadding: 1.9, fontSize: 7.5, font: 'helvetica', valign: 'middle' },
                        columnStyles: {
                            0: { cellWidth: 44, fontStyle: 'bold', textColor: BRAND_COLORS.navy as any },
                            1: { cellWidth: 34, halign: 'center', fontStyle: 'bold', fontSize: 7 },
                            2: { cellWidth: 124 },
                            3: { cellWidth: 62, textColor: BRAND_COLORS.slate700 as any },
                            4: { cellWidth: 30, halign: 'center', fontStyle: 'bold', textColor: BRAND_COLORS.cyan as any },
                            5: { cellWidth: 58, halign: 'center', fontSize: 7.1, textColor: BRAND_COLORS.slate500 as any },
                            6: { cellWidth: 18, halign: 'right', fontStyle: 'bold' },
                            7: { cellWidth: 20, halign: 'right', fontStyle: 'bold' },
                        },
                        alternateRowStyles: { fillColor: [248, 250, 252] },
                        didParseCell: data => {
                            if (data.section === 'head' && data.row.index === 1) {
                                data.cell.styles.fillColor = BRAND_COLORS.navy;
                                data.cell.styles.textColor = 255;
                                data.cell.styles.fontStyle = 'bold';
                            }
                            if (data.section === 'body') {
                                const meta = rowMetas[data.row.index];
                                if (!meta) return;
                                if (meta.isContinuationSameTeam && (data.column.index === 0 || data.column.index === 6)) {
                                    data.cell.styles.textColor = BRAND_COLORS.slate500;
                                    data.cell.styles.fontStyle = 'italic';
                                }
                                if (data.column.index === 1) {
                                    if (meta.isNewTeamToday && !meta.isContinuationSameTeam) {
                                        data.cell.styles.textColor = [234, 88, 12]; // orange highlight for new mobilization
                                        data.cell.styles.fillColor = [255, 247, 237];
                                    } else if (meta.isNightSlice) {
                                        data.cell.styles.textColor = [79, 70, 229]; // indigo night
                                    } else {
                                        data.cell.styles.textColor = [180, 83, 9]; // amber day
                                    }
                                }
                            }
                        },
                        didDrawPage: () => {
                            // Only draw sticky continuation header on overflow pages (never overwrite Page 1 of the discipline!)
                            if (doc.getNumberOfPages() > firstDisciplinePage) {
                                doc.setFillColor(...BRAND_COLORS.navy);
                                doc.rect(0, 0, pw, 14, 'F');
                                doc.setFontSize(9); doc.setFont('helvetica', 'bold'); doc.setTextColor(...BRAND_COLORS.white);
                                doc.text(`${cleanDiscName.toUpperCase()} - FEUILLE DE ROUTE (SUITE)`, roadmapMargin, 9.2);
                                doc.text('PlanneX', pw - roadmapMargin, 9.2, { align: 'right' });
                            }
                        },
                    });

                    currentY = (doc as any).lastAutoTable.finalY + 7;
                }
            }

            // ── DEDICATED MULTI-DISCIPLINE SUMMARY PAGE (IF ANY) ───────────────
            if (multiDisciplineGroupMap.size > 0) {
                doc.addPage('a3', 'l');
                const firstMultiPage = doc.getNumberOfPages();
                let currentY = roadmapMargin;

                doc.setFillColor(...BRAND_COLORS.navy);
                doc.rect(0, 0, pw, 18, 'F');
                doc.setFillColor(...BRAND_COLORS.purple);
                doc.rect(0, 18, pw, 1.5, 'F');
                doc.setFontSize(13); doc.setFont('helvetica', 'bold'); doc.setTextColor(...BRAND_COLORS.white);
                doc.text('TACHES MULTI-DISCIPLINES', pw / 2, 11, { align: 'center' });
                currentY = 24;

                const multiTasks = Array.from(multiDisciplineGroupMap.values()).flat();
                const multiTotalMH = multiTasks.reduce((s, t) => s + t.manHours, 0);
                autoTable(doc, {
                    startY: currentY,
                    margin: { left: roadmapMargin, right: roadmapMargin },
                    theme: 'grid',
                    styles: { halign: 'center', fillColor: BRAND_COLORS.lightBg as any, textColor: BRAND_COLORS.navy as any },
                    body: [[
                        { content: `Groupes Multi-Disciplines: ${multiDisciplineGroupMap.size}`, styles: { fontStyle: 'bold', fontSize: 10 } },
                        { content: `Tâches individuelles: ${multiTasks.length}`, styles: { fontStyle: 'bold', fontSize: 10 } },
                        { content: `Charge Totale: ${multiTotalMH.toFixed(1)} H-H`, styles: { fontStyle: 'bold', fontSize: 10 } },
                    ]],
                });
                currentY = (doc as any).lastAutoTable.finalY + 8;

                for (const [, groupTasks] of multiDisciplineGroupMap) {
                    const disciplines = Array.from(new Set(groupTasks.map(t => pdfSafe(t.discipline)))).sort(naturalCompare).join(' | ');
                    const totalManpower = groupTasks.reduce((s, t) => s + (t.manpower || 0), 0);
                    const sortedGroup = [...groupTasks].sort((a, b) => {
                        const dc = naturalCompare(a.discipline, b.discipline);
                        return dc !== 0 ? dc : a.startTime.getTime() - b.startTime.getTime();
                    });

                    const tableBody = sortedGroup.map(t => [
                        pdfSafe(t.isHighRisk ? `[HSE] ${t.action}` : t.action),
                        pdfSafe(t.discipline),
                        pdfSafe(t.equipment || '-'),
                        formatFullDateTime(t.startTime),
                        formatFullDateTime(t.endTime),
                        String(t.manpower),
                        `${t.duration.toFixed(1)}h`,
                    ]);

                    autoTable(doc, {
                        startY: currentY,
                        margin: { top: 22, left: roadmapMargin, right: roadmapMargin },
                        theme: 'grid',
                        headStyles: { fontStyle: 'bold', textColor: 255, fontSize: 9 },
                        head: [
                            [{ content: `[ MULTI-DISCIPLINE ] : ${disciplines}   |   Effectif total : ${totalManpower} pers.`, colSpan: 7, styles: { fillColor: BRAND_COLORS.purple as any } }],
                            ['Action', 'Discipline', 'Équipement', 'Début', 'Fin', 'Pers.', 'Durée'],
                        ],
                        body: tableBody,
                        styles: { cellPadding: 2, fontSize: 8 },
                        columnStyles: {
                            0: { cellWidth: 'auto' },
                            1: { cellWidth: 45 },
                            2: { cellWidth: 85 },
                            3: { cellWidth: 36 },
                            4: { cellWidth: 36 },
                            5: { halign: 'right', cellWidth: 16 },
                            6: { halign: 'right', cellWidth: 20 },
                        },
                        alternateRowStyles: { fillColor: [248, 248, 255] },
                        didParseCell: data => {
                            if (data.section === 'head' && data.row.index === 1) {
                                data.cell.styles.fillColor = [100, 80, 160];
                                data.cell.styles.textColor = 255;
                                data.cell.styles.fontStyle = 'bold';
                            }
                        },
                        didDrawPage: () => {
                            if (doc.getNumberOfPages() > firstMultiPage) {
                                doc.setFillColor(...BRAND_COLORS.navy);
                                doc.rect(0, 0, pw, 14, 'F');
                                doc.setFontSize(9); doc.setFont('helvetica', 'bold'); doc.setTextColor(...BRAND_COLORS.white);
                                doc.text('TACHES MULTI-DISCIPLINES (SUITE)', roadmapMargin, 9);
                                doc.text('PlanneX', pw - roadmapMargin, 9, { align: 'right' });
                            }
                        },
                    });
                    currentY = (doc as any).lastAutoTable.finalY + 6;
                }
            }

            // Interior Page Numbering (skip Cover Page 1 so its dark bottom bar stays crisp!)
            const totalPageCount = doc.getNumberOfPages();
            for (let i = 2; i <= totalPageCount; i++) {
                doc.setPage(i);
                doc.setFontSize(7); doc.setFont('helvetica', 'normal'); doc.setTextColor(...BRAND_COLORS.slate500);
                doc.text('PlanneX Intelligence Engine - Centre de Pilotage des Ressources', 15, doc.internal.pageSize.getHeight() - 6.5);
                doc.text(`Page ${i} / ${totalPageCount}`, doc.internal.pageSize.getWidth() - 15, doc.internal.pageSize.getHeight() - 6.5, { align: 'right' });
            }

            resolve(doc);
        } catch (error) {
            console.error('Error during Team Planning PDF generation:', error);
            reject(error instanceof Error ? error : new Error('Erreur inconnue lors de la génération du PDF.'));
        }
    });
};
