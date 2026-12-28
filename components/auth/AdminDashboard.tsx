import React, { useState, useEffect, useMemo } from 'react';
import { FolderKanban, Users, ArrowRight, Clock, CheckCircle2, Layers, Sparkles } from 'lucide-react';
import { loadProjects, type ProjectData } from '../ProjectHub';
import { loadProjectsFromDB } from '../../services/projectService';

interface AdminDashboardProps {
    userId?: string;
    currentUserRole?: string;
    username?: string;
    onNavigateToUserManagement: () => void;
    onNavigateToProjectHub: () => void;
}

const AdminDashboard: React.FC<AdminDashboardProps> = ({
    userId,
    currentUserRole,
    username,
    onNavigateToUserManagement,
    onNavigateToProjectHub,
}) => {
    const [now, setNow] = useState(() => new Date());
    const [projects, setProjects] = useState<ProjectData[]>(() => loadProjects(userId));
    const [showNotification, setShowNotification] = useState(() => {
        if (sessionStorage.getItem('plannex_welcome_shown')) return false;
        sessionStorage.setItem('plannex_welcome_shown', '1');
        return true;
    });

    useEffect(() => {
        const id = setInterval(() => setNow(new Date()), 1000);
        return () => clearInterval(id);
    }, []);

    useEffect(() => {
        if (!showNotification) return;
        const timer = setTimeout(() => setShowNotification(false), 5000);
        return () => clearTimeout(timer);
    }, [showNotification]);

    useEffect(() => {
        let cancelled = false;
        setProjects(loadProjects());
        if (userId) {
            loadProjectsFromDB()
                .then(dbList => {
                    if (!cancelled && Array.isArray(dbList) && dbList.length > 0) {
                        setProjects(dbList);
                    }
                })
                .catch(() => { });
        }
        return () => {
            cancelled = true;
        };
    }, [userId]);

    const stats = useMemo(() => {
        const total = projects.length;
        const active = projects.filter(p => p.status !== 'termine').length;
        const completed = projects.filter(p => p.status === 'termine').length;
        return { total, active, completed };
    }, [projects]);

    const recentProjects = useMemo(() => {
        return [...projects]
            .sort((a, b) => new Date(b.updatedAt || b.createdAt).getTime() - new Date(a.updatedAt || a.createdAt).getTime())
            .slice(0, 6);
    }, [projects]);

    const timeStr = now.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const dateStr = now.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    const displayUser = username || 'Opérateur';

    return (
        <div className="relative min-h-[calc(100vh-64px)] bg-[#030611] text-slate-100 overflow-hidden py-8 px-6 md:px-10 font-sans">
            {/* Subtle Ambient Grid */}
            <div className="absolute inset-0 bg-[linear-gradient(rgba(16,185,129,0.025)_1px,transparent_1px),linear-gradient(90deg,rgba(16,185,129,0.025)_1px,transparent_1px)] bg-[size:44px_44px] pointer-events-none" />
            <div className="absolute top-0 left-1/3 w-[700px] h-[350px] bg-emerald-500/[0.04] rounded-full blur-[140px] pointer-events-none" />

            {/* Welcome Toast */}
            {showNotification && (
                <div className="fixed top-16 right-6 z-50 bg-[#0b1327]/95 backdrop-blur-xl border border-emerald-500/35 rounded-2xl px-4 py-3 shadow-2xl flex items-center gap-3">
                    <div className="w-8 h-8 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
                        <CheckCircle2 className="w-4 h-4" />
                    </div>
                    <div>
                        <p className="text-[10px] font-black uppercase tracking-widest text-emerald-400">Bienvenue sur PlanneX</p>
                        <p className="text-xs font-bold text-white">{displayUser}</p>
                    </div>
                    <button
                        type="button"
                        onClick={() => setShowNotification(false)}
                        className="text-slate-500 hover:text-white ml-2 text-xs"
                    >
                        ✕
                    </button>
                </div>
            )}

            <div className="relative z-10 max-w-6xl mx-auto space-y-6">
                {/* ── 1-LINE EXECUTIVE COMMAND HEADER ── */}
                <div className="rounded-3xl bg-[#070e20]/90 border border-white/[0.08] px-6 py-5 flex flex-wrap items-center justify-between gap-4 shadow-xl">
                    <div>
                        <div className="flex items-center gap-2 mb-1">
                            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                            <span className="text-[10px] font-black uppercase tracking-[0.25em] text-emerald-400">
                                {currentUserRole === 'admin' ? "Console d'Administration" : 'Espace de Pilotage'}
                            </span>
                        </div>
                        <h1 className="text-2xl md:text-3xl font-black text-white tracking-tight">
                            Portail de{' '}
                            <span className="text-transparent bg-clip-text bg-gradient-to-r from-emerald-400 via-cyan-300 to-blue-400">
                                Contrôle
                            </span>
                        </h1>
                        <p className="text-xs text-slate-400 mt-1 capitalize">
                            {dateStr} · <span className="font-mono text-emerald-300 font-bold">{timeStr}</span>
                        </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5">
                        <button
                            type="button"
                            onClick={onNavigateToProjectHub}
                            className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-emerald-500 to-cyan-500 hover:from-emerald-400 hover:to-cyan-400 text-slate-950 text-xs font-black shadow-lg shadow-emerald-500/20 transition-all flex items-center gap-2"
                        >
                            <FolderKanban className="w-4 h-4" />
                            <span>Ouvrir le Hub Projets</span>
                            <ArrowRight className="w-4 h-4" />
                        </button>
                        {currentUserRole === 'admin' && (
                            <button
                                type="button"
                                onClick={onNavigateToUserManagement}
                                className="px-4 py-2.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-xs font-black text-slate-200 transition-all flex items-center gap-2"
                            >
                                <Users className="w-4 h-4 text-emerald-400" />
                                <span>Utilisateurs</span>
                            </button>
                        )}
                    </div>
                </div>

                {/* ── 3 COMPACT GLOBAL KPIs ── */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div className="rounded-2xl bg-[#070e20] border border-white/[0.08] p-4 flex items-center justify-between">
                        <div>
                            <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">Projets d&apos;Arrêt</p>
                            <p className="text-3xl font-black text-white mt-1 font-mono">{stats.total}</p>
                        </div>
                        <div className="w-11 h-11 rounded-2xl bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center text-indigo-400">
                            <Layers className="w-5 h-5" />
                        </div>
                    </div>
                    <div className="rounded-2xl bg-[#070e20] border border-white/[0.08] p-4 flex items-center justify-between">
                        <div>
                            <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">En Cours</p>
                            <p className="text-3xl font-black text-emerald-400 mt-1 font-mono">{stats.active}</p>
                        </div>
                        <div className="w-11 h-11 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
                            <Clock className="w-5 h-5" />
                        </div>
                    </div>
                    <div className="rounded-2xl bg-[#070e20] border border-white/[0.08] p-4 flex items-center justify-between">
                        <div>
                            <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">Terminés / Archivés</p>
                            <p className="text-3xl font-black text-cyan-300 mt-1 font-mono">{stats.completed}</p>
                        </div>
                        <div className="w-11 h-11 rounded-2xl bg-cyan-500/15 border border-cyan-500/30 flex items-center justify-center text-cyan-400">
                            <CheckCircle2 className="w-5 h-5" />
                        </div>
                    </div>
                </div>

                {/* ── RECENT PROJECTS DIRECT OVERVIEW ── */}
                <div className="rounded-3xl bg-[#070e20]/80 border border-white/[0.08] p-5 space-y-4">
                    <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2">
                            <Sparkles className="w-4 h-4 text-emerald-400" />
                            <h2 className="text-sm font-black uppercase tracking-wider text-white">
                                Projets Récents ({recentProjects.length})
                            </h2>
                        </div>
                        <button
                            type="button"
                            onClick={onNavigateToProjectHub}
                            className="text-xs font-bold text-cyan-300 hover:text-cyan-200 flex items-center gap-1"
                        >
                            <span>Voir tout &amp; créer</span>
                            <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                    </div>

                    {recentProjects.length === 0 ? (
                        <div className="rounded-2xl border border-dashed border-white/10 bg-white/[0.02] p-8 text-center">
                            <p className="text-sm font-bold text-slate-300">Aucun projet d&apos;arrêt créé pour le moment.</p>
                            <p className="text-xs text-slate-500 mt-1">
                                Cliquez sur « Ouvrir le Hub Projets » pour lancer votre premier arrêt industriel.
                            </p>
                        </div>
                    ) : (
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
                            {recentProjects.map(proj => {
                                const isDone = proj.status === 'termine';
                                return (
                                    <button
                                        key={proj.id}
                                        type="button"
                                        onClick={onNavigateToProjectHub}
                                        className="group text-left rounded-2xl bg-[#0b1327] hover:bg-[#101c38] border border-white/[0.08] hover:border-emerald-500/40 p-4 transition-all flex flex-col justify-between gap-3"
                                    >
                                        <div className="flex items-start justify-between gap-2">
                                            <div className="min-w-0">
                                                <h3 className="text-sm font-black text-white group-hover:text-emerald-300 truncate transition-colors">
                                                    {proj.name}
                                                </h3>
                                                <p className="text-[11px] text-slate-400 line-clamp-1 mt-0.5">
                                                    {proj.description || 'Arrêt industriel PlanneX'}
                                                </p>
                                            </div>
                                            <span
                                                className={`shrink-0 px-2 py-0.5 rounded-md text-[9px] font-black uppercase border ${
                                                    isDone
                                                        ? 'bg-cyan-500/15 border-cyan-500/35 text-cyan-300'
                                                        : 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                                                }`}
                                            >
                                                {isDone ? 'Terminé' : 'En cours'}
                                            </span>
                                        </div>

                                        <div className="flex items-center justify-between pt-2 border-t border-white/[0.06] text-[10px]">
                                            <span className="text-slate-500 font-mono">
                                                Maj : {new Date(proj.updatedAt || proj.createdAt).toLocaleDateString('fr-FR')}
                                            </span>
                                            <span className="font-black text-emerald-400 group-hover:translate-x-0.5 transition-transform">
                                                Ouvrir →
                                            </span>
                                        </div>
                                    </button>
                                );
                            })}
                        </div>
                    )}
                </div>

                {/* ── QUICK MODULE ACCESS CARDS ── */}
                <div className={`grid grid-cols-1 ${currentUserRole === 'admin' ? 'md:grid-cols-2' : ''} gap-4`}>
                    <button
                        type="button"
                        onClick={onNavigateToProjectHub}
                        className="group text-left rounded-2xl bg-[#070e20] hover:bg-[#0c1630] border border-indigo-500/25 hover:border-indigo-400/55 p-5 transition-all flex items-center justify-between gap-4"
                    >
                        <div className="flex items-center gap-4">
                            <div className="w-12 h-12 rounded-2xl bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center text-indigo-400 shrink-0">
                                <FolderKanban className="w-6 h-6" />
                            </div>
                            <div>
                                <h3 className="text-base font-black text-white group-hover:text-indigo-300 transition-colors">
                                    Hub des Projets d&apos;Arrêt
                                </h3>
                                <p className="text-xs text-slate-400 mt-0.5">
                                    Créer, dupliquer, ouvrir et suivre l&apos;ensemble de vos plannings d&apos;arrêt.
                                </p>
                            </div>
                        </div>
                        <ArrowRight className="w-5 h-5 text-indigo-400 shrink-0 group-hover:translate-x-1 transition-transform" />
                    </button>

                    {currentUserRole === 'admin' && (
                        <button
                            type="button"
                            onClick={onNavigateToUserManagement}
                            className="group text-left rounded-2xl bg-[#070e20] hover:bg-[#0c1630] border border-emerald-500/25 hover:border-emerald-400/55 p-5 transition-all flex items-center justify-between gap-4"
                        >
                            <div className="flex items-center gap-4">
                                <div className="w-12 h-12 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400 shrink-0">
                                    <Users className="w-6 h-6" />
                                </div>
                                <div>
                                    <h3 className="text-base font-black text-white group-hover:text-emerald-300 transition-colors">
                                        Gestion des Utilisateurs
                                    </h3>
                                    <p className="text-xs text-slate-400 mt-0.5">
                                        Créer des comptes, gérer les rôles et les droits d&apos;accès opérateurs.
                                    </p>
                                </div>
                            </div>
                            <ArrowRight className="w-5 h-5 text-emerald-400 shrink-0 group-hover:translate-x-1 transition-transform" />
                        </button>
                    )}
                </div>
            </div>
        </div>
    );
};

export default AdminDashboard;
