import React, { useState, useEffect } from 'react';
import {
    Calendar, Plus, Trash2, Copy, Star, Sun, RefreshCw, Globe,
    Clock, Check, X, ShieldAlert
} from 'lucide-react';
import type { WorkCalendar, CalendarTimeInterval, CalendarBreak, CalendarBreakMode } from '../types';
import {
    SUPPORTED_COUNTRIES,
    WEEKDAY_LABELS,
    computeDailyHoursFromIntervals,
    resolveEffectiveIntervals,
    fetchCountryHolidays,
    formatCalendarSummary,
} from '../services/calendarEngine';

interface CalendarManagerModalProps {
    isOpen: boolean;
    onClose: () => void;
    calendars: WorkCalendar[];
    defaultCalendarId: string;
    onSaveCalendars: (calendars: WorkCalendar[], defaultCalendarId: string) => void;
    referenceYear?: number;
}

export const CalendarManagerModal: React.FC<CalendarManagerModalProps> = ({
    isOpen,
    onClose,
    calendars,
    defaultCalendarId,
    onSaveCalendars,
    referenceYear = new Date().getFullYear(),
}) => {
    const [localCalendars, setLocalCalendars] = useState<WorkCalendar[]>(calendars);
    const [localDefaultId, setLocalDefaultId] = useState<string>(defaultCalendarId);
    const [selectedId, setSelectedId] = useState<string>(defaultCalendarId || calendars[0]?.id || '');
    const [holidayYear, setHolidayYear] = useState<number>(referenceYear);
    const [loadingHolidays, setLoadingHolidays] = useState(false);

    // Custom holiday / exception inputs
    const [newHolDate, setNewHolDate] = useState('');
    const [newHolName, setNewHolName] = useState('');
    const [newExcDate, setNewExcDate] = useState('');
    const [newExcName, setNewExcName] = useState('');
    const [newExcType, setNewExcType] = useState<'work' | 'off'>('work');
    const [newExcStart, setNewExcStart] = useState('08:00');
    const [newExcEnd, setNewExcEnd] = useState('16:00');

    useEffect(() => {
        if (isOpen) {
            setLocalCalendars(calendars);
            setLocalDefaultId(defaultCalendarId);
            setSelectedId(prev => (calendars.some(c => c.id === prev) ? prev : defaultCalendarId || calendars[0]?.id || ''));
            setHolidayYear(referenceYear);
        }
    }, [isOpen, calendars, defaultCalendarId, referenceYear]);

    if (!isOpen) return null;

    const selectedCal = localCalendars.find(c => c.id === selectedId) || localCalendars[0];

    const updateSelected = (updater: (cal: WorkCalendar) => WorkCalendar) => {
        if (!selectedCal) return;
        setLocalCalendars(prev => prev.map(c => (c.id === selectedCal.id ? updater(c) : c)));
    };

    const handleCreateCalendar = () => {
        const id = `cal_custom_${Date.now()}`;
        const fresh: WorkCalendar = {
            id,
            name: `Calendrier Personnalisé ${localCalendars.length + 1}`,
            mode: 'SHIFT',
            shiftDurationH: 8,
            workingDays: [1, 2, 3, 4, 5],
            dailyIntervals: [{ start: '08:00', end: '16:00' }],
            holidaysEnabled: true,
            countryCode: 'MA',
            holidays: [],
            workingExceptions: [],
            isBuiltIn: false,
        };
        setLocalCalendars(prev => [...prev, fresh]);
        setSelectedId(id);
        // Auto-load holidays for Morocco on new calendar
        setLoadingHolidays(true);
        fetchCountryHolidays('MA', holidayYear)
            .then(hols => {
                setLocalCalendars(prev => prev.map(c => (c.id === id ? { ...c, holidays: hols } : c)));
            })
            .finally(() => setLoadingHolidays(false));
    };

    const handleDuplicate = (cal: WorkCalendar) => {
        const id = `cal_custom_${Date.now()}`;
        const copy: WorkCalendar = {
            ...JSON.parse(JSON.stringify(cal)),
            id,
            name: `${cal.name} (Copie)`,
            isBuiltIn: false,
        };
        setLocalCalendars(prev => [...prev, copy]);
        setSelectedId(id);
    };

    const handleDelete = (id: string) => {
        if (localCalendars.length <= 1) return;
        const remaining = localCalendars.filter(c => c.id !== id);
        setLocalCalendars(remaining);
        if (selectedId === id) setSelectedId(remaining[0].id);
        if (localDefaultId === id) setLocalDefaultId(remaining[0].id);
    };

    const handleLoadCountryHolidays = async (countryCode: string, year: number) => {
        if (!selectedCal) return;
        setLoadingHolidays(true);
        try {
            const fetched = await fetchCountryHolidays(countryCode, year);
            updateSelected(c => {
                // Keep custom holidays, replace auto ones for that year
                const customOnes = (c.holidays || []).filter(h => h.isCustom);
                const otherYears = (c.holidays || []).filter(h => !h.isCustom && !h.date.startsWith(`${year}-`));
                const merged = [...otherYears, ...fetched, ...customOnes].sort((a, b) => a.date.localeCompare(b.date));
                return { ...c, countryCode, holidays: merged };
            });
        } finally {
            setLoadingHolidays(false);
        }
    };

    const handleIntervalChange = (idx: number, field: 'start' | 'end', val: string) => {
        updateSelected(c => {
            const next = c.dailyIntervals.map((iv, i) => (i === idx ? { ...iv, [field]: val } : iv));
            return {
                ...c,
                dailyIntervals: next,
                shiftDurationH: computeDailyHoursFromIntervals(next, c.breaks) || c.shiftDurationH,
            };
        });
    };

    const handleAddInterval = () => {
        updateSelected(c => {
            const lastEnd = c.dailyIntervals[c.dailyIntervals.length - 1]?.end || '12:00';
            const [lh] = lastEnd.split(':').map(Number);
            const nextStartH = Math.min(22, (isNaN(lh) ? 12 : lh) + 1);
            const nextEndH = Math.min(24, nextStartH + 4);
            const next: CalendarTimeInterval[] = [
                ...c.dailyIntervals,
                { start: `${String(nextStartH).padStart(2, '0')}:00`, end: `${String(nextEndH).padStart(2, '0')}:00` },
            ];
            return {
                ...c,
                dailyIntervals: next,
                shiftDurationH: computeDailyHoursFromIntervals(next, c.breaks) || c.shiftDurationH,
            };
        });
    };

    const handleRemoveInterval = (idx: number) => {
        updateSelected(c => {
            if (c.dailyIntervals.length <= 1) return c;
            const next = c.dailyIntervals.filter((_, i) => i !== idx);
            return {
                ...c,
                dailyIntervals: next,
                shiftDurationH: computeDailyHoursFromIntervals(next, c.breaks) || c.shiftDurationH,
            };
        });
    };

    const handleAddBreak = (preset?: { name: string; start: string; end: string; mode: CalendarBreakMode; days?: number[] }) => {
        updateSelected(c => {
            const newBreak: CalendarBreak = {
                id: `brk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                name: preset?.name || 'Pause Déjeuner',
                start: preset?.start || '12:00',
                end: preset?.end || '13:00',
                mode: preset?.mode || 'exclude_shift',
                days: preset?.days,
            };
            const nextBreaks = [...(c.breaks || []), newBreak];
            return {
                ...c,
                breaks: nextBreaks,
                shiftDurationH: computeDailyHoursFromIntervals(c.dailyIntervals, nextBreaks) || c.shiftDurationH,
            };
        });
    };

    const handleUpdateBreak = (breakId: string, patch: Partial<CalendarBreak>) => {
        updateSelected(c => {
            const nextBreaks = (c.breaks || []).map(b => (b.id === breakId ? { ...b, ...patch } : b));
            return {
                ...c,
                breaks: nextBreaks,
                shiftDurationH: computeDailyHoursFromIntervals(c.dailyIntervals, nextBreaks) || c.shiftDurationH,
            };
        });
    };

    const handleRemoveBreak = (breakId: string) => {
        updateSelected(c => {
            const nextBreaks = (c.breaks || []).filter(b => b.id !== breakId);
            return {
                ...c,
                breaks: nextBreaks,
                shiftDurationH: computeDailyHoursFromIntervals(c.dailyIntervals, nextBreaks) || c.shiftDurationH,
            };
        });
    };

    const handleToggleDay = (day: number) => {
        updateSelected(c => {
            const exists = c.workingDays.includes(day);
            const next = exists ? c.workingDays.filter(d => d !== day) : [...c.workingDays, day];
            if (next.length === 0) return c; // Must keep at least 1 working day
            return { ...c, workingDays: next };
        });
    };

    const handleAddCustomHoliday = () => {
        if (!newHolDate || !newHolName.trim()) return;
        updateSelected(c => ({
            ...c,
            holidaysEnabled: true,
            holidays: [
                ...(c.holidays || []).filter(h => h.date !== newHolDate),
                { date: newHolDate, name: newHolName.trim(), enabled: true, isCustom: true },
            ].sort((a, b) => a.date.localeCompare(b.date)),
        }));
        setNewHolDate('');
        setNewHolName('');
    };

    const handleAddException = () => {
        if (!newExcDate || !newExcName.trim()) return;
        updateSelected(c => ({
            ...c,
            workingExceptions: [
                ...(c.workingExceptions || []).filter(e => e.date !== newExcDate),
                {
                    date: newExcDate,
                    name: newExcName.trim(),
                    intervals: newExcType === 'work' ? [{ start: newExcStart, end: newExcEnd }] : [],
                },
            ].sort((a, b) => a.date.localeCompare(b.date)),
        }));
        setNewExcDate('');
        setNewExcName('');
    };

    const handleSaveAndClose = () => {
        onSaveCalendars(localCalendars, localDefaultId);
        onClose();
    };

    return (
        <div className="fixed inset-0 z-[400] flex items-center justify-center p-4 bg-black/85" onClick={onClose}>
            <div
                className="w-full max-w-6xl max-h-[92vh] bg-[#0b1220] border border-slate-700/80 rounded-3xl shadow-2xl overflow-hidden flex flex-col"
                onClick={e => e.stopPropagation()}
            >
                <div className="h-1 bg-gradient-to-r from-emerald-500 via-cyan-400 to-blue-500 shrink-0" />

                {/* Header */}
                <div className="px-6 py-4 bg-[#080e1c] border-b border-slate-800 flex items-center justify-between gap-4 shrink-0">
                    <div className="flex items-center gap-3.5">
                        <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 flex items-center justify-center">
                            <Calendar size={20} />
                        </div>
                        <div>
                            <h2 className="text-base font-black text-white uppercase tracking-wide">
                                Gestionnaire de Calendriers de Travail
                            </h2>
                            <p className="text-xs text-slate-400">
                                Horaires stricts par jour, pauses, semaines 5j/6j/7j, jours fériés par pays et exceptions
                            </p>
                        </div>
                    </div>
                    <button
                        onClick={onClose}
                        className="w-9 h-9 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-400 hover:text-white flex items-center justify-center"
                    >
                        <X size={16} />
                    </button>
                </div>

                {/* Main Split View */}
                <div className="flex-1 flex flex-col lg:flex-row overflow-hidden">
                    {/* Left Sidebar: Calendar List */}
                    <aside className="w-full lg:w-80 border-b lg:border-b-0 lg:border-r border-slate-800 bg-[#080e1c]/60 p-4 flex flex-col gap-3 overflow-y-auto shrink-0">
                        <button
                            type="button"
                            onClick={handleCreateCalendar}
                            className="w-full py-2.5 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 transition-all shadow"
                        >
                            <Plus size={15} strokeWidth={3} /> Nouveau Calendrier
                        </button>

                        <div className="space-y-2 flex-1">
                            {localCalendars.map(cal => {
                                const isSel = cal.id === selectedCal?.id;
                                const isDef = cal.id === localDefaultId;
                                return (
                                    <button
                                        key={cal.id}
                                        type="button"
                                        onClick={() => setSelectedId(cal.id)}
                                        className={`w-full text-left p-3.5 rounded-2xl border transition-all ${
                                            isSel
                                                ? 'bg-blue-500/15 border-blue-500/50 shadow-md'
                                                : 'bg-[#0e172a] border-slate-800 hover:border-slate-700'
                                        }`}
                                    >
                                        <div className="flex items-center justify-between gap-2 mb-1">
                                            <span className="text-xs font-black text-white truncate">{cal.name}</span>
                                            {isDef && (
                                                <span className="px-1.5 py-0.5 rounded bg-amber-500/20 border border-amber-500/40 text-amber-300 text-[9px] font-black uppercase shrink-0 flex items-center gap-0.5">
                                                    <Star size={9} fill="currentColor" /> Défaut
                                                </span>
                                            )}
                                        </div>
                                        <p className="text-[10px] text-slate-400 leading-snug">{formatCalendarSummary(cal)}</p>
                                    </button>
                                );
                            })}
                        </div>
                    </aside>

                    {/* Right Editor Panel */}
                    {selectedCal && (
                        <div className="flex-1 overflow-y-auto p-6 space-y-6">
                            {/* Name + Actions */}
                            <div className="flex flex-wrap items-end justify-between gap-3 pb-4 border-b border-slate-800">
                                <div className="flex-1 min-w-[240px]">
                                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-wider block mb-1.5">
                                        Nom du Calendrier
                                    </label>
                                    <input
                                        type="text"
                                        value={selectedCal.name}
                                        onChange={e => updateSelected(c => ({ ...c, name: e.target.value }))}
                                        className="w-full bg-[#0e172a] border border-slate-700 focus:border-emerald-500 rounded-xl px-4 py-2.5 text-sm font-bold text-white focus:outline-none"
                                    />
                                </div>
                                <div className="flex items-center gap-2 flex-wrap">
                                    <button
                                        type="button"
                                        onClick={() => setLocalDefaultId(selectedCal.id)}
                                        disabled={localDefaultId === selectedCal.id}
                                        className={`px-3.5 py-2.5 rounded-xl text-xs font-bold border flex items-center gap-1.5 transition-all ${
                                            localDefaultId === selectedCal.id
                                                ? 'bg-amber-500/15 border-amber-500/40 text-amber-300 cursor-default'
                                                : 'bg-[#0e172a] border-slate-700 text-slate-300 hover:border-amber-500/50 hover:text-amber-300'
                                        }`}
                                    >
                                        <Star size={13} fill={localDefaultId === selectedCal.id ? 'currentColor' : 'none'} />
                                        {localDefaultId === selectedCal.id ? 'Calendrier par défaut' : 'Définir par défaut'}
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => handleDuplicate(selectedCal)}
                                        className="px-3 py-2.5 rounded-xl bg-[#0e172a] hover:bg-slate-800 border border-slate-700 text-slate-300 text-xs font-bold flex items-center gap-1.5"
                                    >
                                        <Copy size={13} /> Dupliquer
                                    </button>
                                    {localCalendars.length > 1 && (
                                        <button
                                            type="button"
                                            onClick={() => handleDelete(selectedCal.id)}
                                            className="px-3 py-2.5 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-rose-400 text-xs font-bold flex items-center gap-1.5"
                                        >
                                            <Trash2 size={13} /> Supprimer
                                        </button>
                                    )}
                                </div>
                            </div>

                            {/* 1. Mode & Daily Working Hours */}
                            <div className="rounded-2xl bg-[#0e172a] border border-slate-800 p-5 space-y-4">
                                <div className="flex items-center justify-between flex-wrap gap-2">
                                    <h3 className="text-xs font-black text-white uppercase tracking-wider flex items-center gap-2">
                                        <Clock size={14} className="text-emerald-400" />
                                        1. Régime &amp; Plages Horaires de Travail
                                    </h3>
                                    <span className="text-xs font-mono font-bold text-emerald-300">
                                        {selectedCal.mode === '24H'
                                            ? '00:00 → 24:00 (24h / jour)'
                                            : `${computeDailyHoursFromIntervals(selectedCal.dailyIntervals, selectedCal.breaks)}h effectives / jour`}
                                    </span>
                                </div>

                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                    <button
                                        type="button"
                                        onClick={() =>
                                            updateSelected(c => ({
                                                ...c,
                                                mode: 'SHIFT',
                                                dailyIntervals:
                                                    c.dailyIntervals.length && c.dailyIntervals[0].end !== '24:00'
                                                        ? c.dailyIntervals
                                                        : [{ start: '08:00', end: '16:00' }],
                                                shiftDurationH:
                                                    c.dailyIntervals.length && c.dailyIntervals[0].end !== '24:00'
                                                        ? computeDailyHoursFromIntervals(c.dailyIntervals)
                                                        : 8,
                                            }))
                                        }
                                        className={`p-3.5 rounded-xl border text-left transition-all flex items-center gap-3 ${
                                            selectedCal.mode === 'SHIFT'
                                                ? 'bg-emerald-500/15 border-emerald-500/50 text-white'
                                                : 'bg-[#080f1f] border-slate-800 text-slate-400 hover:border-slate-700'
                                        }`}
                                    >
                                        <Sun size={18} className="text-emerald-400 shrink-0" />
                                        <div>
                                            <div className="text-xs font-black">☀️ Travail de Jour (1 équipe · Arrêt la nuit)</div>
                                            <div className="text-[10px] text-slate-400">Ex: 08:00–16:00 ou 07:00–19:00 · Travail suspendu la nuit</div>
                                        </div>
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() =>
                                            updateSelected(c => ({
                                                ...c,
                                                mode: '24H',
                                                shiftDurationH: 24,
                                                dailyIntervals: [{ start: '00:00', end: '24:00' }],
                                            }))
                                        }
                                        className={`p-3.5 rounded-xl border text-left transition-all flex items-center gap-3 ${
                                            selectedCal.mode === '24H'
                                                ? 'bg-blue-500/15 border-blue-500/50 text-white'
                                                : 'bg-[#080f1f] border-slate-800 text-slate-400 hover:border-slate-700'
                                        }`}
                                    >
                                        <RefreshCw size={18} className="text-blue-400 shrink-0" />
                                        <div>
                                            <div className="text-xs font-black">🔄 Travail Continu 24H/24 (Relève Jour/Nuit)</div>
                                            <div className="text-[10px] text-slate-400">00:00 → 24:00 sans arrêt nocturne · Active les relèves 2×12h ou 3×8h</div>
                                        </div>
                                    </button>
                                </div>

                                {selectedCal.mode === 'SHIFT' ? (
                                    <div className="space-y-3 pt-1">
                                        <div className="flex flex-wrap gap-1.5">
                                            {[
                                                { label: '08:00–16:00 (8h)', ivs: [{ start: '08:00', end: '16:00' }] },
                                                { label: '08:00–12:00 & 13:00–17:00 (8h + pause)', ivs: [{ start: '08:00', end: '12:00' }, { start: '13:00', end: '17:00' }] },
                                                { label: '08:00–18:00 (10h)', ivs: [{ start: '08:00', end: '18:00' }] },
                                                { label: '07:00–19:00 (12h)', ivs: [{ start: '07:00', end: '19:00' }] },
                                            ].map(preset => (
                                                <button
                                                    key={preset.label}
                                                    type="button"
                                                    onClick={() =>
                                                        updateSelected(c => ({
                                                            ...c,
                                                            dailyIntervals: preset.ivs,
                                                            shiftDurationH: computeDailyHoursFromIntervals(preset.ivs),
                                                        }))
                                                    }
                                                    className="px-2.5 py-1 rounded-lg bg-[#080f1f] hover:bg-slate-800 border border-slate-800 text-[10px] font-bold text-slate-300"
                                                >
                                                    {preset.label}
                                                </button>
                                            ))}
                                        </div>

                                        <div className="space-y-2">
                                            {selectedCal.dailyIntervals.map((iv, idx) => (
                                                <div key={idx} className="flex items-center gap-2.5 bg-[#080f1f] border border-slate-800 rounded-xl px-3.5 py-2">
                                                    <span className="text-[10px] font-black text-slate-500 uppercase w-16">
                                                        Plage {idx + 1}
                                                    </span>
                                                    <input
                                                        type="time"
                                                        value={iv.start}
                                                        onChange={e => handleIntervalChange(idx, 'start', e.target.value)}
                                                        className="bg-[#0e172a] border border-slate-700 rounded-lg px-2.5 py-1 text-xs font-mono font-bold text-white [color-scheme:dark]"
                                                    />
                                                    <span className="text-slate-500 font-bold">→</span>
                                                    <input
                                                        type="time"
                                                        value={iv.end}
                                                        onChange={e => handleIntervalChange(idx, 'end', e.target.value)}
                                                        className="bg-[#0e172a] border border-slate-700 rounded-lg px-2.5 py-1 text-xs font-mono font-bold text-white [color-scheme:dark]"
                                                    />
                                                    {selectedCal.dailyIntervals.length > 1 && (
                                                        <button
                                                            type="button"
                                                            onClick={() => handleRemoveInterval(idx)}
                                                            className="ml-auto p-1 text-slate-500 hover:text-rose-400"
                                                        >
                                                            <Trash2 size={13} />
                                                        </button>
                                                    )}
                                                </div>
                                            ))}
                                        </div>

                                        {selectedCal.dailyIntervals.length < 3 && (
                                            <button
                                                type="button"
                                                onClick={handleAddInterval}
                                                className="text-[11px] font-bold text-slate-400 hover:text-emerald-300 flex items-center gap-1"
                                            >
                                                <Plus size={13} /> Ajouter une 2ᵉ plage de travail (ex: poste coupé matin / soir)
                                            </button>
                                        )}

                                        {/* Pauses dans le poste (Déjeuner / Prière / HSE) */}
                                        <div className="mt-3 pt-3.5 border-t border-slate-800/90 space-y-3">
                                            <div className="flex items-center justify-between flex-wrap gap-2">
                                                <div>
                                                    <div className="text-[11px] font-black text-amber-300 uppercase tracking-wider">
                                                        Pauses dans le Poste (Déjeuner / Prière / HSE)
                                                    </div>
                                                    <p className="text-[10px] text-slate-400">
                                                        Choisissez si chaque pause décale la fin du poste, réduit la durée effective, ou reste incluse.
                                                    </p>
                                                </div>
                                                <div className="flex items-center gap-1.5 flex-wrap">
                                                    <button
                                                        type="button"
                                                        onClick={() => handleAddBreak({ name: 'Pause Déjeuner', start: '12:00', end: '13:00', mode: 'exclude_shift' })}
                                                        className="px-2.5 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 text-[10px] font-bold text-amber-200"
                                                    >
                                                        + Déjeuner (12h–13h)
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => handleAddBreak({ name: 'Prière Vendredi', start: '12:30', end: '14:00', mode: 'exclude_shift', days: [5] })}
                                                        className="px-2.5 py-1 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/35 text-[10px] font-bold text-cyan-200"
                                                    >
                                                        + Prière Ven (12h30–14h)
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => handleAddBreak({ name: 'Pause', start: '10:00', end: '10:30', mode: 'deduct_fixed' })}
                                                        className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[10px] font-bold text-slate-200"
                                                    >
                                                        + Autre pause
                                                    </button>
                                                </div>
                                            </div>

                                            {(selectedCal.breaks || []).length > 0 && (
                                                <div className="space-y-2">
                                                    {(selectedCal.breaks || []).map(br => (
                                                        <div key={br.id} className="bg-[#080f1f] border border-slate-800 rounded-xl p-3 space-y-2">
                                                            <div className="flex flex-wrap items-center gap-2">
                                                                <input
                                                                    type="text"
                                                                    value={br.name}
                                                                    onChange={e => handleUpdateBreak(br.id, { name: e.target.value })}
                                                                    placeholder="Nom (ex: Déjeuner)"
                                                                    className="flex-1 min-w-[130px] bg-[#0e172a] border border-slate-700 rounded-lg px-2.5 py-1 text-xs font-bold text-white focus:outline-none focus:border-amber-500"
                                                                />
                                                                <input
                                                                    type="time"
                                                                    value={br.start}
                                                                    onChange={e => handleUpdateBreak(br.id, { start: e.target.value })}
                                                                    className="bg-[#0e172a] border border-slate-700 rounded-lg px-2 py-1 text-xs font-mono font-bold text-white [color-scheme:dark]"
                                                                />
                                                                <span className="text-slate-500 font-bold">→</span>
                                                                <input
                                                                    type="time"
                                                                    value={br.end}
                                                                    onChange={e => handleUpdateBreak(br.id, { end: e.target.value })}
                                                                    className="bg-[#0e172a] border border-slate-700 rounded-lg px-2 py-1 text-xs font-mono font-bold text-white [color-scheme:dark]"
                                                                />
                                                                <select
                                                                    value={br.days && br.days.length === 1 && br.days[0] === 5 ? 'fri' : 'all'}
                                                                    onChange={e => handleUpdateBreak(br.id, { days: e.target.value === 'fri' ? [5] : undefined })}
                                                                    className="bg-[#0e172a] border border-slate-700 rounded-lg px-2 py-1 text-[11px] font-bold text-slate-200"
                                                                >
                                                                    <option value="all">Tous les jours ouvrés</option>
                                                                    <option value="fri">Vendredi uniquement</option>
                                                                </select>
                                                                <button
                                                                    type="button"
                                                                    onClick={() => handleRemoveBreak(br.id)}
                                                                    className="p-1 text-slate-500 hover:text-rose-400"
                                                                    title="Supprimer la pause"
                                                                >
                                                                    <Trash2 size={13} />
                                                                </button>
                                                            </div>
                                                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
                                                                {[
                                                                    {
                                                                        mode: 'exclude_shift' as CalendarBreakMode,
                                                                        title: 'Exclure & décaler la fin',
                                                                        sub: 'Garde les heures effectives (ex: 8h → fin +1h)',
                                                                    },
                                                                    {
                                                                        mode: 'deduct_fixed' as CalendarBreakMode,
                                                                        title: 'Déduire de la plage',
                                                                        sub: 'Fin fixe (ex: 08h–16h → 7h effectives)',
                                                                    },
                                                                    {
                                                                        mode: 'include_continuous' as CalendarBreakMode,
                                                                        title: 'Incluse (travail continu)',
                                                                        sub: 'Informative / roulement, sans arrêt',
                                                                    },
                                                                ].map(opt => (
                                                                    <button
                                                                        key={opt.mode}
                                                                        type="button"
                                                                        onClick={() => handleUpdateBreak(br.id, { mode: opt.mode })}
                                                                        className={`px-2.5 py-1.5 rounded-lg border text-left transition-all ${
                                                                            br.mode === opt.mode
                                                                                ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-200'
                                                                                : 'bg-[#0e172a] border-slate-800 text-slate-400 hover:border-slate-700'
                                                                        }`}
                                                                    >
                                                                        <div className="text-[10px] font-black">{opt.title}</div>
                                                                        <div className="text-[9px] opacity-80">{opt.sub}</div>
                                                                    </button>
                                                                ))}
                                                            </div>
                                                        </div>
                                                    ))}

                                                    {/* Live Resulting Schedule Preview */}
                                                    <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/25 px-3 py-2 text-[11px] text-emerald-200 flex flex-wrap items-center justify-between gap-2">
                                                        <span>
                                                            <strong>Résultat effectif (jour standard) :</strong>{' '}
                                                            <span className="font-mono font-bold text-white">
                                                                {resolveEffectiveIntervals(selectedCal.dailyIntervals, selectedCal.breaks, 1)
                                                                    .map(iv => `${iv.start}–${iv.end}`)
                                                                    .join(' & ') || 'Aucun créneau'}
                                                            </span>
                                                        </span>
                                                        <span className="font-mono font-black text-emerald-300">
                                                            {computeDailyHoursFromIntervals(selectedCal.dailyIntervals, selectedCal.breaks, 1)}h effectives
                                                        </span>
                                                    </div>
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                ) : (
                                    <div className="rounded-xl bg-[#080f1f] border border-blue-500/20 px-4 py-3 text-xs text-slate-300 leading-relaxed">
                                        Plage active : <strong className="text-blue-300 font-mono">00:00 → 24:00</strong> sur chaque jour ouvré.
                                        <span className="block text-[11px] text-slate-400 mt-0.5">
                                            Le calendrier ne gère que le temps ; le choix des équipes et la durée des postes (ex: 8h ou 12h) se règlent directement dans l'Assistant d'Ordonnancement.
                                        </span>
                                    </div>
                                )}
                            </div>

                            {/* 2. Working Days of the Week */}
                            <div className="rounded-2xl bg-[#0e172a] border border-slate-800 p-5 space-y-3.5">
                                <div className="flex items-center justify-between flex-wrap gap-2">
                                    <h3 className="text-xs font-black text-white uppercase tracking-wider">
                                        2. Jours Ouvrés de la Semaine
                                    </h3>
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                        {[
                                            { label: '7j/7', days: [0, 1, 2, 3, 4, 5, 6] },
                                            { label: '6j/7 (Dim OFF)', days: [1, 2, 3, 4, 5, 6] },
                                            { label: '5j/7 (Sam-Dim OFF)', days: [1, 2, 3, 4, 5] },
                                            { label: '5j/7 (Ven-Sam OFF)', days: [0, 1, 2, 3, 4] },
                                        ].map(p => (
                                            <button
                                                key={p.label}
                                                type="button"
                                                onClick={() => updateSelected(c => ({ ...c, workingDays: p.days }))}
                                                className="px-2.5 py-1 rounded-lg bg-[#080f1f] hover:bg-slate-800 border border-slate-800 text-[10px] font-bold text-slate-300"
                                            >
                                                {p.label}
                                            </button>
                                        ))}
                                    </div>
                                </div>

                                <div className="grid grid-cols-7 gap-2">
                                    {WEEKDAY_LABELS.map(wd => {
                                        const active = selectedCal.workingDays.includes(wd.day);
                                        return (
                                            <button
                                                key={wd.day}
                                                type="button"
                                                onClick={() => handleToggleDay(wd.day)}
                                                className={`py-2.5 rounded-xl border text-center transition-all ${
                                                    active
                                                        ? 'bg-emerald-500/15 border-emerald-500/45 text-emerald-300'
                                                        : 'bg-[#080f1f] border-slate-800 text-slate-500'
                                                }`}
                                            >
                                                <div className="text-xs font-black">{wd.short}</div>
                                                <div className="text-[9px] font-bold uppercase mt-0.5">{active ? 'ON' : 'OFF'}</div>
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>

                            {/* 3. Country Public Holidays + Custom Holidays */}
                            <div className="rounded-2xl bg-[#0e172a] border border-slate-800 p-5 space-y-4">
                                <div className="flex items-center justify-between flex-wrap gap-3">
                                    <h3 className="text-xs font-black text-white uppercase tracking-wider flex items-center gap-2">
                                        <Globe size={14} className="text-blue-400" />
                                        3. Jours Fériés par Pays &amp; Jours Chômés Personnalisés
                                    </h3>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            const nextEnabled = !selectedCal.holidaysEnabled;
                                            updateSelected(c => ({ ...c, holidaysEnabled: nextEnabled }));
                                            if (nextEnabled && selectedCal.holidays.length === 0 && selectedCal.countryCode !== 'NONE') {
                                                handleLoadCountryHolidays(selectedCal.countryCode, holidayYear);
                                            }
                                        }}
                                        className={`px-3.5 py-1.5 rounded-full text-[10px] font-black uppercase tracking-wider border transition-all ${
                                            selectedCal.holidaysEnabled
                                                ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300'
                                                : 'bg-slate-800 border-slate-700 text-slate-400'
                                        }`}
                                    >
                                        Jours Fériés : {selectedCal.holidaysEnabled ? 'ACTIFS (OFF)' : 'IGNORÉS (TRAVAILLÉS)'}
                                    </button>
                                </div>

                                {selectedCal.holidaysEnabled && (
                                    <div className="space-y-4">
                                        <div className="flex flex-wrap items-center gap-2.5">
                                            <select
                                                value={selectedCal.countryCode}
                                                onChange={e => handleLoadCountryHolidays(e.target.value, holidayYear)}
                                                className="bg-[#080f1f] border border-slate-700 rounded-xl px-3.5 py-2 text-xs font-bold text-white focus:outline-none"
                                            >
                                                {SUPPORTED_COUNTRIES.map(c => (
                                                    <option key={c.code} value={c.code}>
                                                        {c.flag} {c.name}
                                                    </option>
                                                ))}
                                            </select>
                                            <select
                                                value={holidayYear}
                                                onChange={e => {
                                                    const yr = Number(e.target.value);
                                                    setHolidayYear(yr);
                                                    handleLoadCountryHolidays(selectedCal.countryCode, yr);
                                                }}
                                                className="bg-[#080f1f] border border-slate-700 rounded-xl px-3 py-2 text-xs font-mono font-bold text-white focus:outline-none"
                                            >
                                                {[2025, 2026, 2027, 2028].map(y => (
                                                    <option key={y} value={y}>{y}</option>
                                                ))}
                                            </select>
                                            <button
                                                type="button"
                                                onClick={() => handleLoadCountryHolidays(selectedCal.countryCode, holidayYear)}
                                                disabled={loadingHolidays}
                                                className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold flex items-center gap-1.5"
                                            >
                                                <RefreshCw size={12} className={loadingHolidays ? 'animate-spin' : ''} />
                                                Actualiser fériés {holidayYear}
                                            </button>
                                        </div>

                                        {/* Add Custom Holiday */}
                                        <div className="flex flex-wrap items-center gap-2 bg-[#080f1f] border border-slate-800 rounded-xl p-2.5">
                                            <input
                                                type="date"
                                                value={newHolDate}
                                                onChange={e => setNewHolDate(e.target.value)}
                                                className="bg-[#0e172a] border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white [color-scheme:dark]"
                                            />
                                            <input
                                                type="text"
                                                value={newHolName}
                                                onChange={e => setNewHolName(e.target.value)}
                                                placeholder="Nom du jour férié / chômé (ex: Aïd, Journée Sécurité...)"
                                                className="flex-1 min-w-[200px] bg-[#0e172a] border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-white placeholder-slate-500"
                                            />
                                            <button
                                                type="button"
                                                onClick={handleAddCustomHoliday}
                                                disabled={!newHolDate || !newHolName.trim()}
                                                className="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-slate-950 text-xs font-black"
                                            >
                                                + Ajouter
                                            </button>
                                        </div>

                                        {/* Holidays List */}
                                        {selectedCal.holidays.length > 0 ? (
                                            <div className="max-h-44 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1.5 pr-1">
                                                {selectedCal.holidays.map(hol => (
                                                    <div
                                                        key={hol.date}
                                                        className={`flex items-center justify-between gap-2 px-3 py-2 rounded-xl border text-xs ${
                                                            hol.enabled
                                                                ? 'bg-rose-500/8 border-rose-500/25 text-slate-200'
                                                                : 'bg-[#080f1f] border-slate-800 text-slate-500 line-through'
                                                        }`}
                                                    >
                                                        <label className="flex items-center gap-2 min-w-0 cursor-pointer flex-1">
                                                            <input
                                                                type="checkbox"
                                                                checked={hol.enabled}
                                                                onChange={() =>
                                                                    updateSelected(c => ({
                                                                        ...c,
                                                                        holidays: c.holidays.map(h =>
                                                                            h.date === hol.date ? { ...h, enabled: !h.enabled } : h
                                                                        ),
                                                                    }))
                                                                }
                                                                className="rounded accent-emerald-500"
                                                            />
                                                            <span className="font-mono text-[11px] text-amber-300 shrink-0">{hol.date}</span>
                                                            <span className="truncate font-semibold">{hol.name}</span>
                                                        </label>
                                                        {hol.isCustom && (
                                                            <button
                                                                type="button"
                                                                onClick={() =>
                                                                    updateSelected(c => ({
                                                                        ...c,
                                                                        holidays: c.holidays.filter(h => h.date !== hol.date),
                                                                    }))
                                                                }
                                                                className="text-slate-500 hover:text-rose-400"
                                                            >
                                                                <X size={12} />
                                                            </button>
                                                        )}
                                                    </div>
                                                ))}
                                            </div>
                                        ) : (
                                            <p className="text-xs text-slate-500 italic">Aucun jour férié chargé pour ce calendrier.</p>
                                        )}
                                    </div>
                                )}
                            </div>

                            {/* 4. Working / Non-Working Exceptions */}
                            <div className="rounded-2xl bg-[#0e172a] border border-slate-800 p-5 space-y-3">
                                <h3 className="text-xs font-black text-white uppercase tracking-wider flex items-center gap-2">
                                    <ShieldAlert size={14} className="text-amber-400" />
                                    4. Exceptions Ponctuelles (ex: Samedi travaillé exceptionnel ou Arrêt exceptionnel)
                                </h3>
                                <div className="flex flex-wrap items-center gap-2 bg-[#080f1f] border border-slate-800 rounded-xl p-2.5">
                                    <input
                                        type="date"
                                        value={newExcDate}
                                        onChange={e => setNewExcDate(e.target.value)}
                                        className="bg-[#0e172a] border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white [color-scheme:dark]"
                                    />
                                    <select
                                        value={newExcType}
                                        onChange={e => setNewExcType(e.target.value as 'work' | 'off')}
                                        className="bg-[#0e172a] border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-bold text-white"
                                    >
                                        <option value="work">Travaillé (exception)</option>
                                        <option value="off">OFF / Non travaillé</option>
                                    </select>
                                    {newExcType === 'work' && (
                                        <div className="flex items-center gap-1">
                                            <input
                                                type="time"
                                                value={newExcStart}
                                                onChange={e => setNewExcStart(e.target.value)}
                                                className="bg-[#0e172a] border border-slate-700 rounded-lg px-2 py-1 text-xs font-mono text-white [color-scheme:dark]"
                                            />
                                            <span className="text-slate-500">→</span>
                                            <input
                                                type="time"
                                                value={newExcEnd}
                                                onChange={e => setNewExcEnd(e.target.value)}
                                                className="bg-[#0e172a] border border-slate-700 rounded-lg px-2 py-1 text-xs font-mono text-white [color-scheme:dark]"
                                            />
                                        </div>
                                    )}
                                    <input
                                        type="text"
                                        value={newExcName}
                                        onChange={e => setNewExcName(e.target.value)}
                                        placeholder="Motif (ex: Samedi rattrapage)"
                                        className="flex-1 min-w-[160px] bg-[#0e172a] border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-white placeholder-slate-500"
                                    />
                                    <button
                                        type="button"
                                        onClick={handleAddException}
                                        disabled={!newExcDate || !newExcName.trim()}
                                        className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white text-xs font-black"
                                    >
                                        + Ajouter
                                    </button>
                                </div>

                                {(selectedCal.workingExceptions || []).length > 0 && (
                                    <div className="space-y-1.5">
                                        {selectedCal.workingExceptions.map(ex => (
                                            <div
                                                key={ex.date}
                                                className="flex items-center justify-between px-3 py-2 rounded-xl bg-[#080f1f] border border-slate-800 text-xs"
                                            >
                                                <div className="flex items-center gap-2.5">
                                                    <span className="font-mono text-amber-300">{ex.date}</span>
                                                    <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${ex.intervals.length > 0 ? 'bg-emerald-500/15 text-emerald-300' : 'bg-rose-500/15 text-rose-300'}`}>
                                                        {ex.intervals.length > 0 ? `Travaillé ${ex.intervals[0].start}–${ex.intervals[0].end}` : 'OFF'}
                                                    </span>
                                                    <span className="text-slate-300 font-semibold">{ex.name}</span>
                                                </div>
                                                <button
                                                    type="button"
                                                    onClick={() =>
                                                        updateSelected(c => ({
                                                            ...c,
                                                            workingExceptions: c.workingExceptions.filter(e => e.date !== ex.date),
                                                        }))
                                                    }
                                                    className="text-slate-500 hover:text-rose-400"
                                                >
                                                    <Trash2 size={13} />
                                                </button>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        </div>
                    )}
                </div>

                {/* Footer */}
                <div className="px-6 py-4 bg-[#080e1c] border-t border-slate-800 flex items-center justify-between gap-4 shrink-0">
                    <p className="text-xs text-slate-400">
                        <strong className="text-white">{localCalendars.length}</strong> calendrier(s) configuré(s) · Défaut :{' '}
                        <strong className="text-amber-300">{localCalendars.find(c => c.id === localDefaultId)?.name}</strong>
                    </p>
                    <div className="flex items-center gap-2.5">
                        <button
                            type="button"
                            onClick={onClose}
                            className="px-5 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 text-xs font-bold"
                        >
                            Annuler
                        </button>
                        <button
                            type="button"
                            onClick={handleSaveAndClose}
                            className="px-6 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-black uppercase tracking-wider flex items-center gap-2 shadow-lg shadow-emerald-950/40"
                        >
                            <Check size={15} strokeWidth={3} /> Enregistrer les Calendriers
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
};

