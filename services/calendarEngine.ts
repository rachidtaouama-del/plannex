/**
 * services/calendarEngine.ts
 * Enterprise Work Calendar Engine (Primavera P6 / MS Project Grade)
 * - Strict daily working intervals (with optional breaks, e.g. 08:00-12:00 / 13:00-17:00)
 * - Flexible working weeks (7j/7, 6j/7, 5j/7, custom days & per-day overrides)
 * - Country Public Holidays (Online Nager.Date API + Built-in Offline Fallback including Islamic holidays)
 * - Custom Holidays & Working-Day Exceptions (e.g. working Saturday)
 * - Pure math: snapToNextWorkingTime & buildCalendarWorkBlocks
 */

import type {
    WorkCalendar,
    CalendarTimeInterval,
    CalendarHoliday,
    CalendarBreak,
} from '../types';

export interface CalendarWorkBlock {
    shiftIndex: number;
    teamType: string;
    startTime: Date;
    endTime: Date;
    durationH: number;
    manpower: number;
}

export const SUPPORTED_COUNTRIES: { code: string; name: string; flag: string }[] = [
    { code: 'MA', name: 'Maroc', flag: '🇲🇦' },
    { code: 'FR', name: 'France', flag: '🇫🇷' },
    { code: 'DZ', name: 'Algérie', flag: '🇩🇿' },
    { code: 'TN', name: 'Tunisie', flag: '🇹🇳' },
    { code: 'BE', name: 'Belgique', flag: '🇧🇪' },
    { code: 'CH', name: 'Suisse', flag: '🇨🇭' },
    { code: 'ES', name: 'Espagne', flag: '🇪🇸' },
    { code: 'DE', name: 'Allemagne', flag: '🇩🇪' },
    { code: 'GB', name: 'Royaume-Uni', flag: '🇬🇧' },
    { code: 'SA', name: 'Arabie Saoudite', flag: '🇸🇦' },
    { code: 'AE', name: 'Émirats Arabes Unis', flag: '🇦🇪' },
    { code: 'CA', name: 'Canada', flag: '🇨🇦' },
    { code: 'US', name: 'États-Unis', flag: '🇺🇸' },
    { code: 'NONE', name: 'Aucun (Manuel uniquement)', flag: '🌐' },
];

export const WEEKDAY_LABELS: { day: number; short: string; full: string }[] = [
    { day: 1, short: 'Lun', full: 'Lundi' },
    { day: 2, short: 'Mar', full: 'Mardi' },
    { day: 3, short: 'Mer', full: 'Mercredi' },
    { day: 4, short: 'Jeu', full: 'Jeudi' },
    { day: 5, short: 'Ven', full: 'Vendredi' },
    { day: 6, short: 'Sam', full: 'Samedi' },
    { day: 0, short: 'Dim', full: 'Dimanche' },
];

// ─── Time & Date Formatting Helpers ──────────────────────────────────────────

export const toLocalDateKey = (d: Date): string => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
};

export const parseTimeToMinutes = (hhmm: string): number => {
    const [hStr, mStr] = (hhmm || '08:00').split(':');
    const h = Math.max(0, Math.min(24, parseInt(hStr || '0', 10) || 0));
    const m = Math.max(0, Math.min(59, parseInt(mStr || '0', 10) || 0));
    return h * 60 + m;
};

export const formatMinutesToHHMM = (totalMin: number): string => {
    const clamped = Math.max(0, Math.min(1440, Math.round(totalMin)));
    const h = Math.floor(clamped / 60);
    const m = clamped % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
};

const mergeMinuteIntervals = (raw: { s: number; e: number }[]): { s: number; e: number }[] => {
    const valid = raw.filter(iv => iv.e > iv.s).sort((a, b) => a.s - b.s);
    if (valid.length === 0) return [];
    const merged: { s: number; e: number }[] = [{ ...valid[0] }];
    for (let i = 1; i < valid.length; i++) {
        const prev = merged[merged.length - 1];
        if (valid[i].s <= prev.e) {
            prev.e = Math.max(prev.e, valid[i].e);
        } else {
            merged.push({ ...valid[i] });
        }
    }
    return merged;
};

const subtractMinuteInterval = (
    intervals: { s: number; e: number }[],
    bs: number,
    be: number
): { result: { s: number; e: number }[]; overlapMin: number } => {
    const result: { s: number; e: number }[] = [];
    let overlapMin = 0;
    for (const iv of intervals) {
        if (be <= iv.s || bs >= iv.e) {
            result.push({ ...iv });
        } else {
            const ovS = Math.max(iv.s, bs);
            const ovE = Math.min(iv.e, be);
            if (ovE > ovS) overlapMin += ovE - ovS;
            if (iv.s < bs) result.push({ s: iv.s, e: bs });
            if (iv.e > be) result.push({ s: be, e: iv.e });
        }
    }
    return { result, overlapMin };
};

/**
 * Merges overlapping working intervals and applies configured breaks (lunch, prayer, HSE).
 * - exclude_shift: carves out the break and extends shift end by overlap duration (preserves effective hours)
 * - deduct_fixed: carves out the break without extending shift end (reduces effective hours)
 * - include_continuous: keeps full continuous working interval (informative / rotating break)
 */
export const resolveEffectiveIntervals = (
    rawIntervals: CalendarTimeInterval[],
    breaks?: CalendarBreak[],
    dow?: number
): CalendarTimeInterval[] => {
    let intervals = mergeMinuteIntervals(
        (rawIntervals || []).map(iv => ({
            s: parseTimeToMinutes(iv.start),
            e: parseTimeToMinutes(iv.end),
        }))
    );
    if (intervals.length === 0) return [];

    const activeBreaks = (breaks || []).filter(b => {
        if (!b.days || b.days.length === 0) return true;
        return dow === undefined ? true : b.days.includes(dow);
    });

    for (const br of activeBreaks) {
        if (br.mode === 'include_continuous') continue;
        const bs = parseTimeToMinutes(br.start);
        const be = parseTimeToMinutes(br.end);
        if (be <= bs) continue;

        const { result, overlapMin } = subtractMinuteInterval(intervals, bs, be);
        intervals = result;

        if (br.mode === 'exclude_shift' && overlapMin > 0) {
            if (intervals.length > 0) {
                const last = intervals[intervals.length - 1];
                last.e = Math.min(1440, last.e + overlapMin);
            } else {
                const startExt = Math.min(1440, be);
                const endExt = Math.min(1440, be + overlapMin);
                if (endExt > startExt) intervals.push({ s: startExt, e: endExt });
            }
        }
        intervals = mergeMinuteIntervals(intervals);
    }

    return intervals.map(iv => ({
        start: formatMinutesToHHMM(iv.s),
        end: formatMinutesToHHMM(iv.e),
    }));
};

export const computeDailyHoursFromIntervals = (
    intervals: CalendarTimeInterval[],
    breaks?: CalendarBreak[],
    dow?: number
): number => {
    const resolved = resolveEffectiveIntervals(intervals, breaks, dow);
    if (resolved.length === 0) return 0;
    let totalMin = 0;
    for (const iv of resolved) {
        const s = parseTimeToMinutes(iv.start);
        const e = parseTimeToMinutes(iv.end);
        if (e > s) totalMin += e - s;
    }
    return Math.round((totalMin / 60) * 100) / 100;
};

// ─── Built-in Offline Holidays (Fixed + Islamic Lunar 2025-2028) ─────────────

const getOfflineHolidaysForCountry = (countryCode: string, year: number): CalendarHoliday[] => {
    const y = String(year);
    const list: { date: string; name: string }[] = [];

    // Approximate Islamic lunar dates by year (editable by user if moon sighting shifts ±1 day)
    const islamicByYear: Record<number, { fitr: string; fitr2: string; adha: string; adha2: string; muharram: string; mawlid: string }> = {
        2025: { fitr: '2025-03-31', fitr2: '2025-04-01', adha: '2025-06-07', adha2: '2025-06-08', muharram: '2025-06-27', mawlid: '2025-09-05' },
        2026: { fitr: '2026-03-20', fitr2: '2026-03-21', adha: '2026-05-27', adha2: '2026-05-28', muharram: '2026-06-17', mawlid: '2026-08-26' },
        2027: { fitr: '2027-03-10', fitr2: '2027-03-11', adha: '2027-05-17', adha2: '2027-05-18', muharram: '2027-06-06', mawlid: '2027-08-15' },
        2028: { fitr: '2028-02-27', fitr2: '2028-02-28', adha: '2028-05-05', adha2: '2028-05-06', muharram: '2028-05-25', mawlid: '2028-08-03' },
    };
    const isl = islamicByYear[year];

    if (countryCode === 'MA') {
        list.push(
            { date: `${y}-01-01`, name: "Jour de l'An" },
            { date: `${y}-01-11`, name: "Manifeste de l'Indépendance" },
            { date: `${y}-01-14`, name: 'Nouvel An Amazigh' },
            { date: `${y}-05-01`, name: 'Fête du Travail' },
            { date: `${y}-07-30`, name: 'Fête du Trône' },
            { date: `${y}-08-14`, name: 'Allégeance Oued Eddahab' },
            { date: `${y}-08-20`, name: 'Révolution du Roi et du Peuple' },
            { date: `${y}-08-21`, name: 'Fête de la Jeunesse' },
            { date: `${y}-11-06`, name: 'Marche Verte' },
            { date: `${y}-11-18`, name: "Fête de l'Indépendance" }
        );
        if (isl) {
            list.push(
                { date: isl.fitr, name: 'Aïd El Fitr (Jour 1)' },
                { date: isl.fitr2, name: 'Aïd El Fitr (Jour 2)' },
                { date: isl.adha, name: 'Aïd El Adha (Jour 1)' },
                { date: isl.adha2, name: 'Aïd El Adha (Jour 2)' },
                { date: isl.muharram, name: '1er Moharram (Nouvel An Hégire)' },
                { date: isl.mawlid, name: 'Aïd Al Mawlid' }
            );
        }
    } else if (countryCode === 'FR') {
        list.push(
            { date: `${y}-01-01`, name: "Jour de l'An" },
            { date: `${y}-05-01`, name: 'Fête du Travail' },
            { date: `${y}-05-08`, name: 'Victoire 1945' },
            { date: `${y}-07-14`, name: 'Fête Nationale' },
            { date: `${y}-08-15`, name: 'Assomption' },
            { date: `${y}-11-01`, name: 'Toussaint' },
            { date: `${y}-11-11`, name: 'Armistice 1918' },
            { date: `${y}-12-25`, name: 'Noël' }
        );
    } else if (countryCode === 'DZ') {
        list.push(
            { date: `${y}-01-01`, name: "Jour de l'An" },
            { date: `${y}-01-12`, name: 'Yennayer (Nouvel An Amazigh)' },
            { date: `${y}-05-01`, name: 'Fête du Travail' },
            { date: `${y}-07-05`, name: "Fête de l'Indépendance" },
            { date: `${y}-11-01`, name: 'Fête de la Révolution' }
        );
        if (isl) {
            list.push(
                { date: isl.fitr, name: 'Aïd El Fitr' },
                { date: isl.adha, name: 'Aïd El Adha' },
                { date: isl.muharram, name: 'Awal Moharram' },
                { date: isl.mawlid, name: 'Mawlid Ennabaoui' }
            );
        }
    } else if (countryCode === 'TN') {
        list.push(
            { date: `${y}-01-01`, name: "Jour de l'An" },
            { date: `${y}-03-20`, name: "Fête de l'Indépendance" },
            { date: `${y}-04-09`, name: 'Journée des Martyrs' },
            { date: `${y}-05-01`, name: 'Fête du Travail' },
            { date: `${y}-07-25`, name: 'Fête de la République' },
            { date: `${y}-08-13`, name: 'Fête de la Femme' },
            { date: `${y}-10-15`, name: "Fête de l'Évacuation" },
            { date: `${y}-12-17`, name: 'Fête de la Révolution' }
        );
        if (isl) {
            list.push(
                { date: isl.fitr, name: 'Aïd El Fitr' },
                { date: isl.adha, name: 'Aïd El Adha' },
                { date: isl.muharram, name: 'Jour de l\'An Hégire' },
                { date: isl.mawlid, name: 'Mouled' }
            );
        }
    } else if (countryCode === 'SA' || countryCode === 'AE') {
        if (countryCode === 'SA') {
            list.push(
                { date: `${y}-02-22`, name: 'Founding Day' },
                { date: `${y}-09-23`, name: 'Saudi National Day' }
            );
        } else {
            list.push(
                { date: `${y}-01-01`, name: "Jour de l'An" },
                { date: `${y}-12-02`, name: 'UAE National Day' },
                { date: `${y}-12-03`, name: 'UAE National Day (Jour 2)' }
            );
        }
        if (isl) {
            list.push(
                { date: isl.fitr, name: 'Eid Al-Fitr (Jour 1)' },
                { date: isl.fitr2, name: 'Eid Al-Fitr (Jour 2)' },
                { date: isl.adha, name: 'Eid Al-Adha (Jour 1)' },
                { date: isl.adha2, name: 'Eid Al-Adha (Jour 2)' }
            );
        }
    } else if (countryCode === 'BE' || countryCode === 'CH' || countryCode === 'ES' || countryCode === 'DE' || countryCode === 'GB' || countryCode === 'CA' || countryCode === 'US') {
        list.push(
            { date: `${y}-01-01`, name: "Jour de l'An" },
            { date: `${y}-05-01`, name: 'Fête du Travail' },
            { date: `${y}-12-25`, name: 'Noël' }
        );
    }

    return list
        .sort((a, b) => a.date.localeCompare(b.date))
        .map(h => ({ ...h, enabled: true }));
};

/**
 * Fetches official public holidays for a given country & year.
 * Combines online Nager.Date API (110+ countries, free, no API key) with built-in offline fallback
 * (so Islamic holidays & offline usage always work reliably).
 */
export const fetchCountryHolidays = async (countryCode: string, year: number): Promise<CalendarHoliday[]> => {
    if (!countryCode || countryCode === 'NONE') return [];

    const cacheKey = `planex_holidays_v1_${countryCode}_${year}`;
    const offline = getOfflineHolidaysForCountry(countryCode, year);

    try {
        const cached = localStorage.getItem(cacheKey);
        if (cached) {
            const parsed = JSON.parse(cached) as CalendarHoliday[];
            if (Array.isArray(parsed) && parsed.length > 0) return parsed;
        }
    } catch { }

    const mergedMap = new Map<string, CalendarHoliday>();
    offline.forEach(h => mergedMap.set(h.date, h));

    try {
        const controller = new AbortController();
        const timer = window.setTimeout(() => controller.abort(), 4500);
        const res = await fetch(`https://date.nager.at/api/v3/PublicHolidays/${year}/${countryCode}`, {
            signal: controller.signal,
        });
        window.clearTimeout(timer);
        if (res.ok) {
            const data = await res.json();
            if (Array.isArray(data)) {
                data.forEach((item: any) => {
                    if (item?.date && !mergedMap.has(item.date)) {
                        mergedMap.set(item.date, {
                            date: String(item.date),
                            name: String(item.localName || item.name || 'Jour Férié'),
                            enabled: true,
                        });
                    }
                });
            }
        }
    } catch {
        // Offline or country not in Nager.Date -> offline fallback already populated!
    }

    const result = Array.from(mergedMap.values()).sort((a, b) => a.date.localeCompare(b.date));
    try {
        if (result.length > 0) localStorage.setItem(cacheKey, JSON.stringify(result));
    } catch { }
    return result;
};

// ─── Default Ready-to-Use Calendars ──────────────────────────────────────────

export const createDefaultCalendars = (referenceYear = new Date().getFullYear()): WorkCalendar[] => [
    {
        id: 'cal_24h_7d',
        name: 'Arrêt Continu 24H/24',
        mode: '24H',
        shiftDurationH: 24,
        workingDays: [0, 1, 2, 3, 4, 5, 6],
        dailyIntervals: [{ start: '00:00', end: '24:00' }],
        holidaysEnabled: false,
        countryCode: 'MA',
        holidays: [],
        workingExceptions: [],
        isBuiltIn: true,
    },
    {
        id: 'cal_12h_7d',
        name: 'Chantier 7j/7',
        mode: 'SHIFT',
        shiftDurationH: 12,
        workingDays: [0, 1, 2, 3, 4, 5, 6],
        dailyIntervals: [{ start: '07:00', end: '19:00' }],
        holidaysEnabled: false,
        countryCode: 'MA',
        holidays: [],
        workingExceptions: [],
        isBuiltIn: true,
    },
    {
        id: 'cal_8h_6d',
        name: 'Chantier 6j/7',
        mode: 'SHIFT',
        shiftDurationH: 8,
        workingDays: [1, 2, 3, 4, 5, 6], // Dimanche OFF
        dailyIntervals: [{ start: '08:00', end: '16:00' }],
        holidaysEnabled: false,
        countryCode: 'MA',
        holidays: [],
        workingExceptions: [],
        isBuiltIn: true,
    },
    {
        id: 'cal_8h_5d_holidays',
        name: 'Standard 5j/7 (Fériés OFF)',
        mode: 'SHIFT',
        shiftDurationH: 8,
        workingDays: [1, 2, 3, 4, 5], // Samedi & Dimanche OFF
        dailyIntervals: [{ start: '08:00', end: '16:00' }],
        holidaysEnabled: true,
        countryCode: 'MA',
        holidays: getOfflineHolidaysForCountry('MA', referenceYear),
        workingExceptions: [],
        isBuiltIn: true,
    },
];

// ─── Core Calendar Math Engine ───────────────────────────────────────────────

/**
 * Returns the concrete Date working intervals for a specific calendar day.
 * Priority:
 *  1. Working / Non-Working Exception for YYYY-MM-DD
 *  2. Enabled Holiday (if holidaysEnabled) -> []
 *  3. Weekday in workingDays -> intervals (or 00:00-24:00 for 24H)
 */
export const getWorkingIntervalsForDate = (
    date: Date,
    calendar: WorkCalendar
): { start: Date; end: Date }[] => {
    const key = toLocalDateKey(date);
    const y = date.getFullYear();
    const m = date.getMonth();
    const d = date.getDate();

    const makeDateFromMin = (totalMin: number) => {
        if (totalMin >= 1440) return new Date(y, m, d + 1, 0, 0, 0, 0);
        return new Date(y, m, d, Math.floor(totalMin / 60), totalMin % 60, 0, 0);
    };

    const toDateIntervals = (raw: CalendarTimeInterval[]) =>
        raw
            .map(iv => ({ s: parseTimeToMinutes(iv.start), e: parseTimeToMinutes(iv.end) }))
            .filter(iv => iv.e > iv.s)
            .sort((a, b) => a.s - b.s)
            .map(iv => ({ start: makeDateFromMin(iv.s), end: makeDateFromMin(iv.e) }));

    // 1. Explicit date exception (overrides both weekend & holiday)
    const exception = (calendar.workingExceptions || []).find(ex => ex.date === key);
    if (exception) {
        return toDateIntervals(exception.intervals || []);
    }

    // 2. Public / custom holiday
    if (calendar.holidaysEnabled) {
        const isHoliday = (calendar.holidays || []).some(h => h.enabled && h.date === key);
        if (isHoliday) return [];
    }

    // 3. Weekly working days check
    const dow = date.getDay();
    if (!calendar.workingDays.includes(dow)) return [];

    // 4. 24H continuous mode on a working day
    if (calendar.mode === '24H') {
        return [{ start: new Date(y, m, d, 0, 0, 0, 0), end: new Date(y, m, d + 1, 0, 0, 0, 0) }];
    }

    // 5. Regular shift intervals (with optional per-weekday override + configured breaks)
    const rawIntervals =
        calendar.dayOverrides && calendar.dayOverrides[dow]?.length
            ? calendar.dayOverrides[dow]
            : calendar.dailyIntervals;

    const baseIntervals = rawIntervals && rawIntervals.length > 0 ? rawIntervals : [{ start: '08:00', end: '16:00' }];
    const effectiveIntervals = resolveEffectiveIntervals(baseIntervals, calendar.breaks, dow);
    return toDateIntervals(effectiveIntervals);
};

/**
 * Snaps any timestamp forward to the exact next working instant on `calendar`.
 * If `date` is already inside a working interval [start, end), returns `date` unchanged.
 */
export const snapToNextWorkingTime = (date: Date, calendar: WorkCalendar): Date => {
    let cursor = new Date(date.getTime());
    for (let dayOffset = 0; dayOffset < 366; dayOffset++) {
        const dayRef = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate(), 0, 0, 0, 0);
        const intervals = getWorkingIntervalsForDate(dayRef, calendar);
        for (const iv of intervals) {
            if (cursor.getTime() < iv.start.getTime()) {
                return new Date(iv.start.getTime());
            }
            if (cursor.getTime() >= iv.start.getTime() && cursor.getTime() < iv.end.getTime()) {
                return new Date(cursor.getTime());
            }
        }
        // Advance to 00:00 of next day
        cursor = new Date(dayRef.getFullYear(), dayRef.getMonth(), dayRef.getDate() + 1, 0, 0, 0, 0);
    }
    return new Date(date.getTime());
};

/**
 * Core Primavera-style scheduling calculator:
 * Advances `durationH` working hours strictly within `calendar`'s working intervals,
 * automatically stopping at end-of-shift (e.g. 16:00) and resuming the next working day (e.g. 08:00),
 * skipping weekends, breaks, and enabled country/custom holidays!
 */
export const buildCalendarWorkBlocks = (
    rawStart: Date,
    durationH: number,
    calendar: WorkCalendar,
    teamType: string,
    manpower: number
): {
    startDate: Date;
    endDate: Date;
    blocks: CalendarWorkBlock[];
    skippedNonWorkingDays: number;
} => {
    const safeDur = Math.max(0.01, durationH || 0.01);
    const snappedStart = snapToNextWorkingTime(rawStart, calendar);
    const blocks: CalendarWorkBlock[] = [];
    let remainingMs = safeDur * 3600 * 1000;
    let cursor = new Date(snappedStart.getTime());
    let shiftIndex = 1;
    let skippedNonWorkingDays = 0;
    let guardDays = 0;

    while (remainingMs > 1000 && guardDays < 400) {
        guardDays++;
        const dayRef = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate(), 0, 0, 0, 0);
        const intervals = getWorkingIntervalsForDate(dayRef, calendar);

        if (intervals.length === 0) {
            skippedNonWorkingDays++;
            cursor = new Date(dayRef.getFullYear(), dayRef.getMonth(), dayRef.getDate() + 1, 0, 0, 0, 0);
            continue;
        }

        for (const iv of intervals) {
            if (remainingMs <= 1000) break;
            if (cursor.getTime() >= iv.end.getTime()) continue;
            const segStart = new Date(Math.max(cursor.getTime(), iv.start.getTime()));
            const availMs = iv.end.getTime() - segStart.getTime();
            if (availMs <= 0) continue;

            const takeMs = Math.min(remainingMs, availMs);
            const segEnd = new Date(segStart.getTime() + takeMs);
            blocks.push({
                shiftIndex: shiftIndex++,
                teamType,
                startTime: segStart,
                endTime: segEnd,
                durationH: Math.round((takeMs / 3600000) * 100) / 100,
                manpower,
            });
            remainingMs -= takeMs;
            cursor = segEnd;
        }

        if (remainingMs > 1000) {
            cursor = new Date(dayRef.getFullYear(), dayRef.getMonth(), dayRef.getDate() + 1, 0, 0, 0, 0);
        }
    }

    const startDate = blocks.length > 0 ? blocks[0].startTime : snappedStart;
    const endDate = blocks.length > 0 ? blocks[blocks.length - 1].endTime : new Date(snappedStart.getTime() + safeDur * 3600000);
    return { startDate, endDate, blocks, skippedNonWorkingDays };
};

/**
 * Human-readable one-line summary of a calendar for badges and dropdown previews.
 */
export const formatCalendarSummary = (cal: WorkCalendar): string => {
    const daysCount = cal.workingDays.length;
    const weekLabel =
        daysCount === 7
            ? '7j/7'
            : daysCount === 5 && !cal.workingDays.includes(0) && !cal.workingDays.includes(6)
            ? 'Lun–Ven (5j/7)'
            : daysCount === 6 && !cal.workingDays.includes(0)
            ? 'Lun–Sam (6j/7)'
            : `${daysCount}j/7`;

    const effectiveIvs = cal.mode === '24H' ? [] : resolveEffectiveIntervals(cal.dailyIntervals, cal.breaks);
    const hoursLabel =
        cal.mode === '24H'
            ? '00:00–24:00 (24h/j)'
            : effectiveIvs.map(iv => `${iv.start}–${iv.end}`).join(' & ') + ` (${computeDailyHoursFromIntervals(cal.dailyIntervals, cal.breaks)}h/j)`;
    const breaksCount = (cal.breaks || []).length;
    const breaksLabel = cal.mode === 'SHIFT' && breaksCount > 0 ? ` · ${breaksCount} pause${breaksCount > 1 ? 's' : ''}` : '';

    const holLabel = cal.holidaysEnabled
        ? `Fériés ${cal.countryCode !== 'NONE' ? cal.countryCode : 'Perso'} OFF`
        : 'Sans fériés';

    return `${weekLabel} · ${hoursLabel}${breaksLabel} · ${holLabel}`;
};

