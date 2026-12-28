import React, { useEffect, useRef, useState } from 'react';
import { Clock, Globe, ChevronDown, Check } from 'lucide-react';

export interface CountryClockOption {
    code: string;
    name: string;
    flag: string;
    timeZone: string; // 'LOCAL' for PC local timezone or IANA tz
    shortTz: string;
}

export const CLOCK_COUNTRIES: CountryClockOption[] = [
    { code: 'MA', name: 'Maroc', flag: 'MA', timeZone: 'Etc/GMT-1', shortTz: 'UTC+1' },
    { code: 'FR', name: 'France', flag: 'FR', timeZone: 'Europe/Paris', shortTz: 'CET' },
    { code: 'DZ', name: 'Algérie', flag: 'DZ', timeZone: 'Etc/GMT-1', shortTz: 'UTC+1' },
    { code: 'TN', name: 'Tunisie', flag: 'TN', timeZone: 'Etc/GMT-1', shortTz: 'UTC+1' },
    { code: 'BE', name: 'Belgique', flag: 'BE', timeZone: 'Europe/Brussels', shortTz: 'CET' },
    { code: 'CH', name: 'Suisse', flag: 'CH', timeZone: 'Europe/Zurich', shortTz: 'CET' },
    { code: 'ES', name: 'Espagne', flag: 'ES', timeZone: 'Europe/Madrid', shortTz: 'CET' },
    { code: 'DE', name: 'Allemagne', flag: 'DE', timeZone: 'Europe/Berlin', shortTz: 'CET' },
    { code: 'GB', name: 'Royaume-Uni', flag: 'GB', timeZone: 'Europe/London', shortTz: 'GMT' },
    { code: 'SA', name: 'Arabie Saoudite', flag: 'SA', timeZone: 'Etc/GMT-3', shortTz: 'UTC+3' },
    { code: 'AE', name: 'Émirats Arabes Unis', flag: 'AE', timeZone: 'Etc/GMT-4', shortTz: 'UTC+4' },
    { code: 'QA', name: 'Qatar', flag: 'QA', timeZone: 'Etc/GMT-3', shortTz: 'UTC+3' },
    { code: 'CA', name: 'Canada (Montréal)', flag: 'CA', timeZone: 'America/Toronto', shortTz: 'EST' },
    { code: 'US', name: 'États-Unis (New York)', flag: 'US', timeZone: 'America/New_York', shortTz: 'EST' },
    { code: 'LOCAL', name: 'Heure Locale du PC', flag: 'PC', timeZone: 'LOCAL', shortTz: 'Local' },
];

const STORAGE_KEY = 'planex_clock_country';

interface LiveCountryClockProps {
    shutdownStart?: string;
    shutdownEnd?: string;
    compact?: boolean;
}

export const LiveCountryClock: React.FC<LiveCountryClockProps> = ({
    shutdownStart,
    shutdownEnd,
    compact = false,
}) => {
    const [countryCode, setCountryCode] = useState<string>(() => {
        try {
            const saved = localStorage.getItem(STORAGE_KEY);
            if (saved && CLOCK_COUNTRIES.some(c => c.code === saved)) return saved;
        } catch { }
        return 'MA';
    });
    const [now, setNow] = useState<Date>(() => new Date());
    const [isOpen, setIsOpen] = useState(false);
    const popoverRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const timer = setInterval(() => setNow(new Date()), 1000);
        return () => clearInterval(timer);
    }, []);

    // Sync across multiple mounted clocks (e.g. Layout + SchedulingPage)
    useEffect(() => {
        const onClockChange = (e: Event) => {
            const code = (e as CustomEvent<string>).detail;
            if (code && CLOCK_COUNTRIES.some(c => c.code === code)) {
                setCountryCode(code);
            }
        };
        window.addEventListener('planex-clock-country-change', onClockChange);
        return () => window.removeEventListener('planex-clock-country-change', onClockChange);
    }, []);

    useEffect(() => {
        if (!isOpen) return;
        const onClickOutside = (e: MouseEvent) => {
            if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
                setIsOpen(false);
            }
        };
        document.addEventListener('mousedown', onClickOutside);
        return () => document.removeEventListener('mousedown', onClickOutside);
    }, [isOpen]);

    const selected = CLOCK_COUNTRIES.find(c => c.code === countryCode) || CLOCK_COUNTRIES[0];
    const tzOption = selected.timeZone === 'LOCAL' ? undefined : selected.timeZone;

    let dateLabel = '';
    let timeLabel = '';
    let fullDateLabel = '';
    try {
        dateLabel = new Intl.DateTimeFormat('fr-FR', {
            weekday: 'short',
            day: '2-digit',
            month: '2-digit',
            timeZone: tzOption,
        }).format(now);
        timeLabel = new Intl.DateTimeFormat('fr-FR', {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hour12: false,
            timeZone: tzOption,
        }).format(now);
        fullDateLabel = new Intl.DateTimeFormat('fr-FR', {
            weekday: 'long',
            day: '2-digit',
            month: 'long',
            year: 'numeric',
            timeZone: tzOption,
        }).format(now);
    } catch {
        dateLabel = now.toLocaleDateString('fr-FR', { weekday: 'short', day: '2-digit', month: '2-digit' });
        timeLabel = now.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
        fullDateLabel = now.toLocaleDateString('fr-FR', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' });
    }

    const handleSelectCountry = (code: string) => {
        setCountryCode(code);
        try {
            localStorage.setItem(STORAGE_KEY, code);
        } catch { }
        window.dispatchEvent(new CustomEvent('planex-clock-country-change', { detail: code }));
        setIsOpen(false);
    };

    // Optional live shutdown status relative to current time
    let shutdownStatus: { text: string; tone: string } | null = null;
    if (shutdownStart && shutdownEnd) {
        const sMs = new Date(shutdownStart).getTime();
        const eMs = new Date(shutdownEnd).getTime();
        const nowMs = now.getTime();
        if (!isNaN(sMs) && !isNaN(eMs) && eMs > sMs) {
            if (nowMs < sMs) {
                const diffH = Math.max(0, Math.floor((sMs - nowMs) / 3_600_000));
                const d = Math.floor(diffH / 24);
                const h = diffH % 24;
                shutdownStatus = {
                    text: `⏳ Début d'arrêt dans ${d}j ${h}h`,
                    tone: 'bg-sky-500/15 border-sky-500/35 text-sky-200',
                };
            } else if (nowMs <= eMs) {
                const totalDays = Math.max(1, Math.ceil((eMs - sMs) / (24 * 3_600_000)));
                const curDay = Math.min(totalDays, Math.floor((nowMs - sMs) / (24 * 3_600_000)) + 1);
                shutdownStatus = {
                    text: `🟢 Arrêt en cours — Jour ${curDay} / ${totalDays}`,
                    tone: 'bg-emerald-500/15 border-emerald-500/35 text-emerald-200',
                };
            } else {
                shutdownStatus = {
                    text: '🏁 Arrêt clôturé',
                    tone: 'bg-slate-700/40 border-slate-600/40 text-slate-300',
                };
            }
        }
    }

    return (
        <div className="relative shrink-0" ref={popoverRef}>
            <button
                type="button"
                onClick={() => setIsOpen(prev => !prev)}
                title={`Heure en direct (${selected.name} · ${selected.shortTz}) — Cliquer pour changer de pays`}
                className={`flex items-center gap-2 rounded-2xl border transition-all active:scale-95 ${
                    compact ? 'px-2.5 py-1.5' : 'px-3 py-1.5 h-11'
                } ${
                    isOpen
                        ? 'bg-cyan-500/15 border-cyan-400/50 text-white'
                        : 'bg-white/[0.03] hover:bg-white/[0.07] border-white/10 hover:border-cyan-500/40 text-slate-200'
                }`}
            >
                <span className="px-1.5 py-0.5 rounded-md bg-cyan-500/15 border border-cyan-500/30 text-[10px] font-mono font-black text-cyan-300 leading-none">
                    {selected.flag}
                </span>
                <div className="flex flex-col items-start leading-tight">
                    <span className="text-[10px] font-bold text-slate-400 capitalize whitespace-nowrap">
                        {dateLabel}
                    </span>
                    <span className="text-xs font-mono font-black text-cyan-300 tracking-tight whitespace-nowrap">
                        {timeLabel}
                    </span>
                </div>
                <ChevronDown className={`w-3.5 h-3.5 text-slate-500 transition-transform ${isOpen ? 'rotate-180 text-cyan-300' : ''}`} />
            </button>

            {isOpen && (
                <div className="absolute right-0 top-full mt-2 w-72 rounded-2xl bg-[#091124]/95 border border-white/15 shadow-2xl backdrop-blur-xl z-[200] overflow-hidden">
                    <div className="px-4 py-3 bg-white/[0.03] border-b border-white/[0.07] space-y-1.5">
                        <div className="flex items-center justify-between">
                            <span className="text-[10px] font-black uppercase tracking-wider text-cyan-300 flex items-center gap-1.5">
                                <Globe className="w-3.5 h-3.5" /> Horloge Site / Pays
                            </span>
                            <span className="text-[10px] font-mono text-slate-400">{selected.shortTz}</span>
                        </div>
                        <div className="text-xs font-bold text-white capitalize">{fullDateLabel}</div>
                        <div className="text-lg font-mono font-black text-emerald-300 flex items-center gap-1.5">
                            <Clock className="w-4 h-4 text-emerald-400" />
                            <span>{timeLabel}</span>
                        </div>
                        {shutdownStatus && (
                            <div className={`mt-1 px-2.5 py-1 rounded-lg border text-[10px] font-bold ${shutdownStatus.tone}`}>
                                {shutdownStatus.text}
                            </div>
                        )}
                    </div>

                    <div className="max-h-64 overflow-y-auto p-1.5 space-y-0.5 custom-scrollbar">
                        {CLOCK_COUNTRIES.map(c => {
                            const isActive = c.code === selected.code;
                            return (
                                <button
                                    key={c.code}
                                    type="button"
                                    onClick={() => handleSelectCountry(c.code)}
                                    className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-left text-xs transition-all ${
                                        isActive
                                            ? 'bg-emerald-500/15 text-emerald-200 font-black border border-emerald-500/35'
                                            : 'text-slate-300 hover:bg-white/[0.06] hover:text-white font-semibold'
                                    }`}
                                >
                                    <span className="flex items-center gap-2 truncate">
                                        <span className="w-6 text-center px-1 py-0.5 rounded bg-white/[0.06] text-[10px] font-mono font-black text-cyan-300 shrink-0">
                                            {c.flag}
                                        </span>
                                        <span className="truncate">{c.name}</span>
                                    </span>
                                    <span className="flex items-center gap-1.5 shrink-0">
                                        <span className="text-[10px] font-mono text-slate-500">{c.shortTz}</span>
                                        {isActive && <Check className="w-3.5 h-3.5 text-emerald-400" />}
                                    </span>
                                </button>
                            );
                        })}
                    </div>
                </div>
            )}
        </div>
    );
};

