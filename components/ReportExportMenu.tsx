import React, { useState, useRef, useEffect } from 'react';
import { FileDown, FileText, Presentation, Layers, Loader2, ChevronDown } from 'lucide-react';

interface ReportExportMenuProps {
    label?: string;
    accent?: 'amber' | 'emerald' | 'cyan' | 'blue' | 'indigo';
    onExportPDF: () => Promise<void> | void;
    onExportPPT: () => Promise<void> | void;
    onExportGlobalPDF?: () => Promise<void> | void;
    onExportGlobalPPT?: () => Promise<void> | void;
}

const ACCENT_STYLES: Record<string, string> = {
    amber: 'bg-amber-500/15 hover:bg-amber-500/25 border-amber-500/35 text-amber-300',
    emerald: 'bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-500/35 text-emerald-300',
    cyan: 'bg-cyan-500/15 hover:bg-cyan-500/25 border-cyan-500/35 text-cyan-300',
    blue: 'bg-blue-500/15 hover:bg-blue-500/25 border-blue-500/35 text-blue-300',
    indigo: 'bg-indigo-500/15 hover:bg-indigo-500/25 border-indigo-500/35 text-indigo-300',
};

export const ReportExportMenu: React.FC<ReportExportMenuProps> = ({
    label = 'Exporter',
    accent = 'emerald',
    onExportPDF,
    onExportPPT,
    onExportGlobalPDF,
    onExportGlobalPPT,
}) => {
    const [isOpen, setIsOpen] = useState(false);
    const [busyLabel, setBusyLabel] = useState<string | null>(null);
    const ref = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const handleOutside = (e: MouseEvent) => {
            if (ref.current && !ref.current.contains(e.target as Node)) {
                setIsOpen(false);
            }
        };
        document.addEventListener('mousedown', handleOutside);
        return () => document.removeEventListener('mousedown', handleOutside);
    }, []);

    const runAction = async (name: string, fn: () => Promise<void> | void) => {
        setIsOpen(false);
        setBusyLabel(name);
        try {
            await fn();
        } catch (err) {
            console.error(`[ReportExportMenu] Failed ${name}:`, err);
            alert(`Erreur lors de l'export (${name}). Veuillez réessayer.`);
        } finally {
            setBusyLabel(null);
        }
    };

    const hasGlobal = Boolean(onExportGlobalPDF || onExportGlobalPPT);

    return (
        <div className="relative" ref={ref}>
            <button
                type="button"
                disabled={!!busyLabel}
                onClick={() => setIsOpen(prev => !prev)}
                className={`flex items-center gap-2 px-3.5 py-2 rounded-xl border text-[10px] font-black uppercase tracking-widest transition-all active:scale-95 disabled:opacity-60 ${ACCENT_STYLES[accent]}`}
            >
                {busyLabel ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileDown className="w-3.5 h-3.5" />}
                <span>{busyLabel ? `Génération ${busyLabel}...` : label}</span>
                <ChevronDown className={`w-3 h-3 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
            </button>

            {isOpen && (
                <div className="absolute right-0 top-full mt-2 w-64 bg-slate-900/98 border border-white/15 rounded-2xl shadow-[0_20px_50px_rgba(0,0,0,0.85)] overflow-hidden z-[250] backdrop-blur-2xl animate-in fade-in zoom-in-95 duration-150">
                    <div className="px-3.5 py-2 border-b border-white/10 bg-white/[0.03]">
                        <p className="text-[9px] font-black uppercase tracking-widest text-slate-400">Rapport de cette page</p>
                    </div>
                    <div className="p-1.5 space-y-0.5">
                        <button
                            type="button"
                            onClick={() => runAction('PDF', onExportPDF)}
                            className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left text-xs font-bold text-slate-200 hover:text-white hover:bg-rose-500/15 transition-colors"
                        >
                            <FileText className="w-4 h-4 text-rose-400 shrink-0" />
                            <div>
                                <div className="leading-tight">Exporter en PDF</div>
                                <div className="text-[10px] font-normal text-slate-400">Corporate clair · Graphiques & Tableaux</div>
                            </div>
                        </button>
                        <button
                            type="button"
                            onClick={() => runAction('PPT', onExportPPT)}
                            className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left text-xs font-bold text-slate-200 hover:text-white hover:bg-amber-500/15 transition-colors"
                        >
                            <Presentation className="w-4 h-4 text-amber-400 shrink-0" />
                            <div>
                                <div className="leading-tight">Exporter en PowerPoint</div>
                                <div className="text-[10px] font-normal text-slate-400">Slides 16:9 · Graphiques natifs éditables</div>
                            </div>
                        </button>
                    </div>

                    {hasGlobal && (
                        <>
                            <div className="px-3.5 py-2 border-y border-white/10 bg-indigo-500/10 flex items-center gap-2">
                                <Layers className="w-3.5 h-3.5 text-indigo-400" />
                                <p className="text-[9px] font-black uppercase tracking-widest text-indigo-300">Bonus · Rapport Global 4-en-1</p>
                            </div>
                            <div className="p-1.5 space-y-0.5">
                                {onExportGlobalPDF && (
                                    <button
                                        type="button"
                                        onClick={() => runAction('Global PDF', onExportGlobalPDF)}
                                        className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left text-xs font-bold text-indigo-200 hover:text-white hover:bg-indigo-500/20 transition-colors"
                                    >
                                        <FileText className="w-4 h-4 text-indigo-400 shrink-0" />
                                        <div>
                                            <div className="leading-tight">Global 4-en-1 (PDF)</div>
                                            <div className="text-[10px] font-normal text-slate-400">Aperçu + Readiness + PDR + Coût</div>
                                        </div>
                                    </button>
                                )}
                                {onExportGlobalPPT && (
                                    <button
                                        type="button"
                                        onClick={() => runAction('Global PPT', onExportGlobalPPT)}
                                        className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left text-xs font-bold text-indigo-200 hover:text-white hover:bg-indigo-500/20 transition-colors"
                                    >
                                        <Presentation className="w-4 h-4 text-indigo-400 shrink-0" />
                                        <div>
                                            <div className="leading-tight">Global 4-en-1 (PowerPoint)</div>
                                            <div className="text-[10px] font-normal text-slate-400">Deck Direction complet 16:9</div>
                                        </div>
                                    </button>
                                )}
                            </div>
                        </>
                    )}
                </div>
            )}
        </div>
    );
};

