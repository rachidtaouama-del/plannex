import React, { useMemo, useState } from 'react';
import {
    AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
    BarChart, Bar, Legend, ReferenceLine
} from 'recharts';
import { Users, Zap, Clock, AlertTriangle, X, BarChart3, Sun, Moon } from 'lucide-react';
import type { SchedulingTaskData } from '../types';

interface DisciplineAnalysisModalProps {
    isOpen: boolean;
    onClose: () => void;
    discipline: string;
    teams: any[];
    dailyDurationLimit: number;
}

const CustomTooltip = ({ active, payload, label }: any) => {
    if (!active || !payload?.length) return null;
    return (
        <div className="bg-[#0e172a] border border-slate-700 rounded-xl p-3 shadow-2xl text-xs">
            <p className="text-[10px] font-black text-slate-400 uppercase tracking-wider mb-1.5">
                {new Date(label).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })}
            </p>
            {payload.map((p: any) => (
                <div key={p.name} className="flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full" style={{ backgroundColor: p.color }} />
                    <span className="font-bold text-white">{p.name} : {Number(p.value || 0).toFixed(1)}</span>
                </div>
            ))}
        </div>
    );
};

export const DisciplineAnalysisModal: React.FC<DisciplineAnalysisModalProps> = ({
    isOpen, onClose, discipline, teams, dailyDurationLimit
}) => {
    const [activeTab, setActiveTab] = useState<'charts' | 'teams'>('charts');

    const workloadData = useMemo(() => {
        const aggregated: Record<string, { hours: number; manHours: number }> = {};
        teams.forEach(team => {
            (team.allScheduledTasks || []).forEach((task: SchedulingTaskData) => {
                if (!task['START DATE'] || !task['END DATE']) return;
                const start = new Date(task['START DATE']);
                const end = new Date(task['END DATE']);
                const mp = task.EFFECTIF || team.effectif || 1;
                let current = new Date(start);
                while (current < end) {
                    const dayKey = current.toISOString().split('T')[0];
                    const endOfDay = new Date(current);
                    endOfDay.setHours(23, 59, 59, 999);
                    const endForThisDay = Math.min(end.getTime(), endOfDay.getTime() + 1);
                    const startForThisDay = Math.max(start.getTime(), current.getTime());
                    if (endForThisDay > startForThisDay) {
                        const segH = (endForThisDay - startForThisDay) / 3600000;
                        if (!aggregated[dayKey]) aggregated[dayKey] = { hours: 0, manHours: 0 };
                        aggregated[dayKey].hours += segH;
                        aggregated[dayKey].manHours += segH * mp;
                    }
                    current.setDate(current.getDate() + 1);
                    current.setHours(0, 0, 0, 0);
                }
            });
        });
        return Object.entries(aggregated)
            .map(([date, val]) => ({
                date,
                hours: parseFloat(val.hours.toFixed(1)),
                manHours: parseFloat(val.manHours.toFixed(1)),
            }))
            .sort((a, b) => a.date.localeCompare(b.date));
    }, [teams]);

    const teamComparisonData = useMemo(
        () =>
            teams
                .map(t => ({
                    name: t.teamName,
                    manHours: parseFloat((t.totalHours || 0).toFixed(1)),
                    durationH: parseFloat((t.totalDurationH || 0).toFixed(1)),
                    pax: t.effectif || 1,
                }))
                .sort((a, b) => b.manHours - a.manHours)
                .slice(0, 15),
        [teams]
    );

    const totalPersonnel = teams.reduce((s, t) => s + (t.effectif || 0), 0);
    const totalHours = teams.reduce((s, t) => s + (t.totalHours || 0), 0);
    const totalDuration = teams.reduce((s, t) => s + (t.totalDurationH || 0), 0);
    const criticalCount = teams.filter(t => t.status === 'Surchargé').length;

    if (!isOpen) return null;

    return (
        <div className="fixed inset-0 z-[9999] flex flex-col bg-[#060b16] text-slate-100">
            {/* Top Header */}
            <header className="shrink-0 flex flex-wrap items-center justify-between gap-4 px-8 py-4 border-b border-slate-800 bg-[#080e1c]">
                <div className="flex items-center gap-4">
                    <div className="w-10 h-10 rounded-xl bg-blue-500/15 border border-blue-500/30 text-blue-400 flex items-center justify-center">
                        <BarChart3 size={20} />
                    </div>
                    <div>
                        <p className="text-[10px] font-black text-emerald-400 uppercase tracking-[0.25em]">Analyse de Discipline</p>
                        <div className="flex items-center gap-3">
                            <h2 className="text-xl font-black text-white uppercase tracking-tight">{discipline}</h2>
                            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/10 border border-emerald-500/25 text-emerald-300">
                                {teams.length} équipe{teams.length > 1 ? 's' : ''}
                            </span>
                        </div>
                    </div>
                </div>

                <div className="flex items-center gap-3">
                    <div className="flex items-center bg-[#0e172a] p-1 rounded-xl border border-slate-800">
                        <button
                            onClick={() => setActiveTab('charts')}
                            className={`px-4 py-1.5 rounded-lg text-xs font-bold transition-all ${
                                activeTab === 'charts' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'
                            }`}
                        >
                            Graphiques &amp; Charge
                        </button>
                        <button
                            onClick={() => setActiveTab('teams')}
                            className={`px-4 py-1.5 rounded-lg text-xs font-bold transition-all ${
                                activeTab === 'teams' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'
                            }`}
                        >
                            Équipes ({teams.length})
                        </button>
                    </div>

                    <button
                        onClick={onClose}
                        className="w-9 h-9 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 hover:text-white flex items-center justify-center"
                    >
                        <X size={16} />
                    </button>
                </div>
            </header>

            {/* KPI Strip */}
            <div className="shrink-0 grid grid-cols-2 lg:grid-cols-4 gap-4 px-8 py-5 border-b border-slate-800/80 bg-[#080e1c]/60">
                <div className="rounded-2xl bg-[#0e172a] border border-slate-800 p-4 flex items-center gap-3">
                    <Users size={18} className="text-blue-400" />
                    <div>
                        <p className="text-[10px] font-bold uppercase text-slate-400">Effectif Déployé</p>
                        <p className="text-2xl font-black text-white tabular-nums">{totalPersonnel} <span className="text-xs text-slate-400">pers.</span></p>
                    </div>
                </div>
                <div className="rounded-2xl bg-[#0e172a] border border-slate-800 p-4 flex items-center gap-3">
                    <Zap size={18} className="text-cyan-400" />
                    <div>
                        <p className="text-[10px] font-bold uppercase text-slate-400">Charge Totale</p>
                        <p className="text-2xl font-black text-cyan-300 tabular-nums">{totalHours.toFixed(1)} <span className="text-xs text-slate-400">H-H</span></p>
                    </div>
                </div>
                <div className="rounded-2xl bg-[#0e172a] border border-slate-800 p-4 flex items-center gap-3">
                    <Clock size={18} className="text-amber-400" />
                    <div>
                        <p className="text-[10px] font-bold uppercase text-slate-400">Durée Cumulée</p>
                        <p className="text-2xl font-black text-amber-300 tabular-nums">{totalDuration.toFixed(1)} <span className="text-xs text-slate-400">H</span></p>
                    </div>
                </div>
                <div className="rounded-2xl bg-[#0e172a] border border-slate-800 p-4 flex items-center gap-3">
                    <AlertTriangle size={18} className={criticalCount > 0 ? 'text-rose-400' : 'text-emerald-400'} />
                    <div>
                        <p className="text-[10px] font-bold uppercase text-slate-400">Surcharges</p>
                        <p className={`text-2xl font-black tabular-nums ${criticalCount > 0 ? 'text-rose-400' : 'text-emerald-400'}`}>{criticalCount}</p>
                    </div>
                </div>
            </div>

            {/* Body */}
            <main className="flex-1 overflow-y-auto px-8 py-6">
                {activeTab === 'charts' ? (
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                        {/* Daily Man-Hours Curve */}
                        <div className="rounded-2xl bg-[#0e172a] border border-slate-800 p-5">
                            <h3 className="text-xs font-black text-white uppercase tracking-wider mb-4">
                                Charge Journalière Cumulée (Heures-Homme / Jour)
                            </h3>
                            <div className="h-[320px]">
                                <ResponsiveContainer width="100%" height="100%">
                                    <AreaChart data={workloadData}>
                                        <defs>
                                            <linearGradient id="hhGrad" x1="0" y1="0" x2="0" y2="1">
                                                <stop offset="5%" stopColor="#06b6d4" stopOpacity={0.35} />
                                                <stop offset="95%" stopColor="#06b6d4" stopOpacity={0.02} />
                                            </linearGradient>
                                        </defs>
                                        <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.1)" />
                                        <XAxis
                                            dataKey="date"
                                            tick={{ fill: '#94a3b8', fontSize: 11 }}
                                            tickFormatter={v => {
                                                const p = String(v).split('-');
                                                return p.length === 3 ? `${p[2]}/${p[1]}` : v;
                                            }}
                                        />
                                        <YAxis tick={{ fill: '#94a3b8', fontSize: 11 }} />
                                        <Tooltip content={<CustomTooltip />} />
                                        <Area
                                            type="monotone"
                                            dataKey="manHours"
                                            name="Charge (H-H)"
                                            stroke="#06b6d4"
                                            strokeWidth={2.5}
                                            fill="url(#hhGrad)"
                                        />
                                        <ReferenceLine
                                            y={dailyDurationLimit * Math.max(1, totalPersonnel)}
                                            stroke="#f59e0b"
                                            strokeDasharray="4 4"
                                            label={{ value: 'Capacité max/j', fill: '#f59e0b', fontSize: 10, position: 'insideTopRight' }}
                                        />
                                    </AreaChart>
                                </ResponsiveContainer>
                            </div>
                        </div>

                        {/* Charge & Duration per Team */}
                        <div className="rounded-2xl bg-[#0e172a] border border-slate-800 p-5">
                            <h3 className="text-xs font-black text-white uppercase tracking-wider mb-4">
                                Comparatif Charge (H-H) &amp; Durée (H) par Équipe
                            </h3>
                            <div className="h-[320px]">
                                <ResponsiveContainer width="100%" height="100%">
                                    <BarChart data={teamComparisonData}>
                                        <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.1)" />
                                        <XAxis dataKey="name" tick={{ fill: '#e2e8f0', fontSize: 11, fontWeight: 700 }} />
                                        <YAxis tick={{ fill: '#94a3b8', fontSize: 11 }} />
                                        <Tooltip
                                            contentStyle={{ backgroundColor: '#0e172a', border: '1px solid #334155', borderRadius: 12, color: '#fff', fontSize: 12 }}
                                        />
                                        <Legend wrapperStyle={{ fontSize: 11 }} />
                                        <Bar dataKey="manHours" name="Charge (H-H)" fill="#06b6d4" radius={[6, 6, 0, 0]} />
                                        <Bar dataKey="durationH" name="Durée (H)" fill="#10b981" radius={[6, 6, 0, 0]} />
                                    </BarChart>
                                </ResponsiveContainer>
                            </div>
                        </div>
                    </div>
                ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                        {teams.map(t => (
                            <div key={t.key || t.teamName} className="rounded-2xl bg-[#0e172a] border border-slate-800 p-5 space-y-4">
                                <div className="flex items-center justify-between">
                                    <div>
                                        <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">{discipline}</span>
                                        <h4 className="text-lg font-black text-white">{t.teamName}</h4>
                                    </div>
                                    <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold border ${
                                        t.status === 'Surchargé'
                                            ? 'bg-rose-500/15 border-rose-500/35 text-rose-300'
                                            : t.status === 'Nuit'
                                            ? 'bg-indigo-500/15 border-indigo-500/35 text-indigo-300'
                                            : 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                                    }`}>
                                        {t.status === 'Surchargé' ? <AlertTriangle size={11} /> : t.status === 'Nuit' ? <Moon size={11} /> : <Sun size={11} />}
                                        {t.status === 'Surchargé' ? 'Surcharge' : t.status === 'Nuit' ? 'Poste Nuit' : 'Poste Jour'}
                                    </span>
                                </div>

                                <div className="grid grid-cols-3 gap-2">
                                    <div className="rounded-xl bg-[#080f1f] border border-slate-800 p-3 text-center">
                                        <div className="text-base font-black text-white">{t.effectif}</div>
                                        <div className="text-[9px] font-bold text-slate-400 uppercase">Pers.</div>
                                    </div>
                                    <div className="rounded-xl bg-[#080f1f] border border-slate-800 p-3 text-center">
                                        <div className="text-base font-black text-cyan-300">{(t.totalHours || 0).toFixed(1)}</div>
                                        <div className="text-[9px] font-bold text-slate-400 uppercase">H-H</div>
                                    </div>
                                    <div className="rounded-xl bg-[#080f1f] border border-slate-800 p-3 text-center">
                                        <div className="text-base font-black text-amber-300">{(t.totalDurationH || 0).toFixed(1)}h</div>
                                        <div className="text-[9px] font-bold text-slate-400 uppercase">Durée</div>
                                    </div>
                                </div>

                                <div className="text-xs text-slate-400 font-mono bg-[#080f1f] border border-slate-800 rounded-xl px-3 py-2 flex justify-between">
                                    <span className="text-emerald-300">
                                        {t.firstStart ? new Date(t.firstStart).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—'}
                                    </span>
                                    <span className="text-slate-600">→</span>
                                    <span className="text-blue-300">
                                        {t.lastEnd ? new Date(t.lastEnd).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—'}
                                    </span>
                                </div>
                            </div>
                        ))}
                    </div>
                )}
            </main>

            {/* Footer */}
            <footer className="shrink-0 px-8 py-4 border-t border-slate-800 bg-[#080e1c] flex justify-end">
                <button
                    onClick={onClose}
                    className="px-6 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-white text-xs font-black uppercase tracking-wider transition-all"
                >
                    Fermer
                </button>
            </footer>
        </div>
    );
};
