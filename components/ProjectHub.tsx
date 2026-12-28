import React, { useState, useCallback, useMemo, useEffect } from 'react';
import {
    FolderKanban, Plus, Search, LayoutGrid, List, ArrowLeft, ArrowRight,
    SlidersHorizontal, Pencil, Copy, Trash2, Calendar, Layers, Clock,
    CheckCircle2, Sparkles, Database, X, AlertTriangle
} from 'lucide-react';
import { loadProjectsFromDB, createProjectInDB, updateProjectInDB, deleteProjectFromDB, loadSessionFromDB, saveSessionToDB } from '../services/projectService';

// ─── Types ───────────────────────────────────────────────────────────────────

export type ProjectMode = 'expert' | 'libre';
export type ProjectStatus = 'en_cours' | 'termine';

export interface ProjectData {
    id: string;
    name: string;
    description: string;
    mode: ProjectMode;
    status: ProjectStatus;
    createdAt: string;
    updatedAt: string;
    hasSessionData?: boolean;
}

interface ProjectMetrics {
    taskCount: number;
    scheduledCount: number;
    progressPct: number;
    disciplineCount: number;
    totalManHours: number;
    startDate?: string;
    endDate?: string;
}

interface ProjectHubProps {
    userId?: string;
    onEnterProject: (project: ProjectData, options?: { openSetup?: boolean }) => void;
    onBack: () => void;
    onNavigateToUserManagement?: () => void;
}

// ─── Storage helpers ──────────────────────────────────────────────────────────

const storageKey = (uid?: string) => `planex_projects${uid ? '_' + uid : ''}`;

export const loadProjects = (uid?: string): ProjectData[] => {
    try {
        const raw = localStorage.getItem(storageKey(uid));
        return raw ? JSON.parse(raw) : [];
    } catch { return []; }
};

export const saveProjects = (projects: ProjectData[], uid?: string) => {
    try { localStorage.setItem(storageKey(uid), JSON.stringify(projects)); } catch { }
};

export const markProjectHasData = (projectId: string, uid?: string) => {
    const projects = loadProjects(uid);
    const updated = projects.map(p =>
        p.id === projectId ? { ...p, hasSessionData: true, updatedAt: new Date().toISOString() } : p
    );
    saveProjects(updated, uid);
};

const newId = () => `prj_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

const PROJECTS_PER_PAGE = 20;

// ─── Helpers ──────────────────────────────────────────────────────────────────

const formatDate = (iso: string) => {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '—';
    return d.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' });
};

const formatShortDate = (raw?: string) => {
    if (!raw) return undefined;
    const d = new Date(raw);
    if (isNaN(d.getTime())) return undefined;
    return d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: '2-digit' });
};

const timeAgo = (iso: string) => {
    const now = Date.now();
    const then = new Date(iso).getTime();
    if (isNaN(then)) return '—';
    const diff = Math.max(0, now - then);
    const mins = Math.floor(diff / 60000);
    if (mins < 1) return "À l'instant";
    if (mins < 60) return `Il y a ${mins} min`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `Il y a ${hours}h`;
    const days = Math.floor(hours / 24);
    if (days < 7) return `Il y a ${days}j`;
    const weeks = Math.floor(days / 7);
    if (weeks < 4) return `Il y a ${weeks} sem.`;
    return formatDate(iso);
};

const readLocalProjectMetrics = (projectId: string): ProjectMetrics | null => {
    try {
        const rawSession = localStorage.getItem(`planex_session_${projectId}`);
        if (rawSession) {
            const parsed = JSON.parse(rawSession);
            const schedTasks = parsed?.results?.scheduledTasks || [];
            const stateTasks = parsed?.schedulingState?.tasks || [];
            const tasks = stateTasks.length > 0 ? stateTasks : schedTasks;
            if (tasks.length > 0) {
                const isFromResults = stateTasks.length === 0;
                const scheduledCount = isFromResults
                    ? schedTasks.length
                    : tasks.filter((t: any) => t.isScheduled).length;
                const discSet = new Set(
                    tasks.map((t: any) => String(t.DISCIPLINE || t.discipline || '').trim()).filter(Boolean)
                );
                const totalHH = tasks.reduce(
                    (sum: number, t: any) => {
                        const raw = Number(t['Heures-Homme'] ?? t.manHours ?? 0) || 0;
                        const fallback = (Number(t.DUREE ?? t.duration ?? 0) || 0) * Math.max(1, Number(t.EFFECTIF ?? t.manpower ?? 1) || 1);
                        return sum + (raw > 0 ? raw : fallback);
                    },
                    0
                );
                const p = parsed?.params || parsed?.schedulingState?.shutdownParams;
                return {
                    taskCount: tasks.length,
                    scheduledCount,
                    progressPct: Math.round((scheduledCount / tasks.length) * 100),
                    disciplineCount: discSet.size,
                    totalManHours: Math.round(totalHH),
                    startDate: formatShortDate(p?.shutdownStart),
                    endDate: formatShortDate(p?.shutdownEnd),
                };
            }
        }
        const rawDraft = localStorage.getItem(`planex_draft_${projectId}`);
        if (rawDraft) {
            const draft = JSON.parse(rawDraft);
            const tasks = draft?.tasks || [];
            if (tasks.length > 0) {
                const scheduledCount = tasks.filter((t: any) => t.isScheduled).length;
                const discSet = new Set(tasks.map((t: any) => String(t.DISCIPLINE || '').trim()).filter(Boolean));
                const totalHH = tasks.reduce((sum: number, t: any) => {
                    const raw = Number(t['Heures-Homme'] || 0) || 0;
                    const fallback = (Number(t.DUREE) || 0) * Math.max(1, Number(t.EFFECTIF) || 1);
                    return sum + (raw > 0 ? raw : fallback);
                }, 0);
                return {
                    taskCount: tasks.length,
                    scheduledCount,
                    progressPct: Math.round((scheduledCount / tasks.length) * 100),
                    disciplineCount: discSet.size,
                    totalManHours: Math.round(totalHH),
                    startDate: formatShortDate(draft?.shutdownParams?.shutdownStart),
                    endDate: formatShortDate(draft?.shutdownParams?.shutdownEnd),
                };
            }
        }
    } catch {
        // ignore parse issues
    }
    return null;
};

// ─── Sub-components ───────────────────────────────────────────────────────────

const StatusPill: React.FC<{ status: ProjectStatus; onClick?: (e: React.MouseEvent) => void }> = ({ status, onClick }) => {
    const isOngoing = status === 'en_cours';
    return (
        <button
            type="button"
            onClick={onClick}
            title={isOngoing ? 'Cliquer pour marquer comme Terminé' : 'Cliquer pour repasser En Cours'}
            className={`inline-flex items-center gap-1.5 text-[10px] font-bold px-2.5 py-1 rounded-full border transition-all ${
                isOngoing
                    ? 'bg-amber-500/12 border-amber-500/35 text-amber-300 hover:bg-amber-500/20'
                    : 'bg-emerald-500/12 border-emerald-500/35 text-emerald-300 hover:bg-emerald-500/20'
            }`}
        >
            <span className={`w-1.5 h-1.5 rounded-full ${isOngoing ? 'bg-amber-400' : 'bg-emerald-400'}`} />
            {isOngoing ? 'En Cours' : 'Terminé'}
        </button>
    );
};

const ModeBadge: React.FC<{ mode: ProjectMode }> = ({ mode }) => (
    <span
        className={`inline-flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wider px-2.5 py-0.5 rounded-md border ${
            mode === 'expert'
                ? 'bg-blue-500/12 border-blue-400/30 text-blue-300'
                : 'bg-cyan-500/12 border-cyan-400/30 text-cyan-300'
        }`}
    >
        {mode === 'expert' ? 'Experte' : 'Libre'}
    </span>
);

// ─── Delete Confirmation Modal ────────────────────────────────────────────────

const DeleteConfirmModal: React.FC<{ projectName: string; onConfirm: () => void; onClose: () => void }> = ({ projectName, onConfirm, onClose }) => (
    <div className="fixed inset-0 bg-black/80 z-[300] flex items-center justify-center p-4" onClick={onClose}>
        <div
            className="relative w-full max-w-md bg-[#0e1628] border border-rose-500/30 rounded-3xl overflow-hidden shadow-2xl"
            style={{ animation: 'phScaleIn 0.22s cubic-bezier(0.34,1.56,0.64,1) both' }}
            onClick={e => e.stopPropagation()}
        >
            <div className="h-1 bg-gradient-to-r from-rose-600 via-rose-400 to-rose-600" />
            <div className="p-7 text-center">
                <div className="w-14 h-14 mx-auto mb-4 rounded-2xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center text-rose-400">
                    <AlertTriangle size={26} />
                </div>
                <p className="text-[10px] font-black text-rose-400 uppercase tracking-[0.3em] mb-1.5">Action Irréversible</p>
                <h3 className="text-lg font-black text-white tracking-tight mb-2">Supprimer ce projet ?</h3>
                <p className="text-slate-400 text-sm mb-7 leading-relaxed">
                    Le projet <span className="text-white font-bold">"{projectName}"</span> et toutes ses données associées seront définitivement supprimés.
                </p>
                <div className="flex gap-3">
                    <button
                        onClick={onClose}
                        className="flex-1 py-3 rounded-xl border border-slate-700 bg-slate-800/60 hover:bg-slate-800 text-slate-300 hover:text-white text-xs font-bold transition-all"
                    >
                        Annuler
                    </button>
                    <button
                        onClick={() => { onConfirm(); onClose(); }}
                        className="flex-1 py-3 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-black uppercase tracking-wider transition-all shadow-lg shadow-rose-900/40"
                    >
                        Supprimer
                    </button>
                </div>
            </div>
        </div>
    </div>
);

// ─── Modal: Create / Rename ───────────────────────────────────────────────────

interface ModalProps {
    initial?: Partial<ProjectData>;
    onSave: (data: Pick<ProjectData, 'name' | 'description' | 'mode' | 'status'>) => void;
    onClose: () => void;
}

const ProjectModal: React.FC<ModalProps> = ({ initial, onSave, onClose }) => {
    const [name, setName] = useState(initial?.name || '');
    const [description, setDescription] = useState(initial?.description || '');
    const [mode, setMode] = useState<ProjectMode>(initial?.mode || 'expert');
    const [status, setStatus] = useState<ProjectStatus>(initial?.status || 'en_cours');
    const isEdit = !!initial?.id;

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        if (!name.trim()) return;
        onSave({ name: name.trim(), description: description.trim(), mode, status });
    };

    return (
        <div className="fixed inset-0 bg-black/80 z-[200] flex items-center justify-center p-4" onClick={onClose}>
            <div
                className="relative w-full max-w-lg bg-[#0e1628] border border-slate-700/80 rounded-3xl overflow-hidden shadow-2xl"
                style={{ animation: 'phScaleIn 0.24s cubic-bezier(0.34,1.56,0.64,1) both' }}
                onClick={e => e.stopPropagation()}
            >
                <div className="h-1 bg-gradient-to-r from-emerald-500 via-cyan-400 to-blue-500" />
                <div className="p-7">
                    <div className="flex items-center justify-between mb-6">
                        <div>
                            <p className="text-[10px] font-black text-emerald-400 uppercase tracking-[0.3em] mb-1">Project Hub</p>
                            <h2 className="text-xl font-black text-white tracking-tight">
                                {isEdit ? 'Renommer & Informations' : 'Créer un Nouveau Projet'}
                            </h2>
                        </div>
                        <button
                            onClick={onClose}
                            className="w-9 h-9 rounded-xl bg-slate-800/80 hover:bg-slate-700 text-slate-400 hover:text-white transition-all flex items-center justify-center border border-slate-700"
                        >
                            <X size={16} />
                        </button>
                    </div>

                    <form onSubmit={handleSubmit} className="space-y-5">
                        <div>
                            <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-2">Nom du Projet *</label>
                            <input
                                autoFocus
                                value={name}
                                onChange={e => setName(e.target.value)}
                                placeholder="Ex: Arrêt Technique Four #2 — 2026"
                                className="w-full bg-[#080e1c] border border-slate-700 hover:border-slate-600 focus:border-emerald-500 rounded-xl px-4 py-3 text-white text-sm focus:outline-none transition-all font-medium placeholder-slate-600"
                                required
                            />
                        </div>

                        <div>
                            <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-2">Description / Périmètre</label>
                            <textarea
                                value={description}
                                onChange={e => setDescription(e.target.value)}
                                placeholder="Ex: Révision complète réfractaire, chaudronnerie et instrumentation..."
                                rows={3}
                                className="w-full bg-[#080e1c] border border-slate-700 hover:border-slate-600 focus:border-emerald-500 rounded-xl px-4 py-3 text-white text-sm focus:outline-none transition-all font-medium placeholder-slate-600 resize-none"
                            />
                        </div>

                        <div>
                            <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-2.5">Mode de Planification</label>
                            <div className="grid grid-cols-2 gap-3">
                                {([
                                    ['expert', 'Planification Experte', 'Import GMAO · Fichier Excel', 'border-blue-500 bg-blue-500/12 text-blue-300'],
                                    ['libre', 'Création Libre', 'Construction manuelle', 'border-cyan-500 bg-cyan-500/12 text-cyan-300'],
                                ] as const).map(([m, label, sub, activeStyle]) => (
                                    <button
                                        key={m}
                                        type="button"
                                        onClick={() => setMode(m)}
                                        className={`relative p-4 rounded-2xl border text-left transition-all ${
                                            mode === m
                                                ? activeStyle
                                                : 'border-slate-700/80 bg-[#080e1c] text-slate-400 hover:border-slate-600'
                                        }`}
                                    >
                                        <p className="text-xs font-black text-white mb-0.5">{label}</p>
                                        <p className="text-[11px] text-slate-400">{sub}</p>
                                        {mode === m && (
                                            <CheckCircle2 size={16} className="absolute top-3.5 right-3.5 text-emerald-400" />
                                        )}
                                    </button>
                                ))}
                            </div>
                        </div>

                        {isEdit && (
                            <div>
                                <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-2">Statut du Projet</label>
                                <div className="flex gap-3">
                                    {([['en_cours', 'En Cours'], ['termine', 'Terminé']] as const).map(([s, label]) => (
                                        <button
                                            key={s}
                                            type="button"
                                            onClick={() => setStatus(s)}
                                            className={`flex-1 py-2.5 rounded-xl border text-xs font-bold transition-all ${
                                                status === s
                                                    ? s === 'en_cours'
                                                        ? 'bg-amber-500/15 border-amber-500/50 text-amber-300'
                                                        : 'bg-emerald-500/15 border-emerald-500/50 text-emerald-300'
                                                    : 'bg-[#080e1c] border-slate-700 text-slate-400 hover:text-white'
                                            }`}
                                        >
                                            {label}
                                        </button>
                                    ))}
                                </div>
                            </div>
                        )}

                        <div className="flex gap-3 pt-2">
                            <button
                                type="button"
                                onClick={onClose}
                                className="flex-1 py-3 rounded-xl border border-slate-700 bg-slate-800/60 hover:bg-slate-800 text-slate-300 hover:text-white text-xs font-bold transition-all"
                            >
                                Annuler
                            </button>
                            <button
                                type="submit"
                                disabled={!name.trim()}
                                className="flex-[2] py-3 rounded-xl bg-gradient-to-r from-emerald-600 to-emerald-500 hover:from-emerald-500 hover:to-emerald-400 disabled:opacity-40 text-slate-950 text-xs font-black uppercase tracking-wider transition-all shadow-lg shadow-emerald-900/30"
                            >
                                {isEdit ? 'Enregistrer les modifications' : 'Créer le Projet'}
                            </button>
                        </div>
                    </form>
                </div>
            </div>
        </div>
    );
};

// ─── Project Card (Modern Executive) ──────────────────────────────────────────

interface CardProps {
    project: ProjectData;
    metrics: ProjectMetrics | null;
    onEnter: () => void;
    onConfigure: () => void;
    onEdit: () => void;
    onRequestDelete: () => void;
    onDuplicate: () => void;
    onStatusToggle: () => void;
    index: number;
}

const ProjectCard: React.FC<CardProps> = ({
    project,
    metrics,
    onEnter,
    onConfigure,
    onEdit,
    onRequestDelete,
    onDuplicate,
    onStatusToggle,
    index,
}) => {
    const isExpert = project.mode === 'expert';
    const hasData = project.hasSessionData || !!metrics;
    const progress = metrics?.progressPct ?? 0;

    return (
        <div
            onClick={onEnter}
            className={`group relative rounded-2xl bg-[#0e172a] hover:bg-[#121e36] border border-slate-800 ${
                isExpert ? 'hover:border-blue-500/45' : 'hover:border-cyan-500/45'
            } transition-all duration-200 hover:-translate-y-1 hover:shadow-xl hover:shadow-black/40 flex flex-col cursor-pointer`}
            style={{ animation: `phFadeInUp 0.35s ease ${Math.min(index * 0.04, 0.28)}s both` }}
        >
            {/* Top Accent Bar */}
            <div
                className={`h-1 rounded-t-2xl transition-opacity duration-200 ${
                    isExpert
                        ? 'bg-gradient-to-r from-blue-500 via-indigo-400 to-emerald-400 opacity-75 group-hover:opacity-100'
                        : 'bg-gradient-to-r from-cyan-500 via-teal-400 to-violet-400 opacity-75 group-hover:opacity-100'
                }`}
            />

            <div className="p-5 flex flex-col flex-1 gap-4">
                {/* Top Row: Badges + Clickable Status */}
                <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2 flex-wrap">
                        <ModeBadge mode={project.mode} />
                        {hasData && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-500/25 text-emerald-300">
                                <Database size={10} /> Sauvegardé
                            </span>
                        )}
                    </div>
                    <StatusPill
                        status={project.status}
                        onClick={e => {
                            e.stopPropagation();
                            onStatusToggle();
                        }}
                    />
                </div>

                {/* Title & Description */}
                <div>
                    <h3 className="text-[17px] font-black text-white tracking-tight leading-snug line-clamp-2 group-hover:text-emerald-300 transition-colors">
                        {project.name}
                    </h3>
                    {project.description ? (
                        <p className="text-xs text-slate-400 mt-1.5 line-clamp-2 leading-relaxed">{project.description}</p>
                    ) : (
                        <p className="text-xs text-slate-500 mt-1.5 italic">Aucune description renseignée</p>
                    )}
                </div>

                {/* Shutdown Dates Pill (when available) */}
                {metrics?.startDate && metrics?.endDate && (
                    <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#080f1f] border border-slate-800 text-[11px] font-semibold text-slate-300 w-fit">
                        <Calendar size={12} className="text-emerald-400 shrink-0" />
                        <span className="font-mono">{metrics.startDate}</span>
                        <span className="text-slate-600">→</span>
                        <span className="font-mono">{metrics.endDate}</span>
                    </div>
                )}

                {/* Project Metrics Preview OR Ready-to-Setup Box */}
                {metrics ? (
                    <div className="space-y-3 mt-auto">
                        <div className="grid grid-cols-3 gap-2">
                            <div className="rounded-xl bg-[#080f1f] border border-slate-800/90 px-2.5 py-2 text-center">
                                <div className="text-sm font-black text-white tabular-nums">{metrics.taskCount}</div>
                                <div className="text-[9px] font-bold text-slate-400 uppercase tracking-wider">Tâches</div>
                            </div>
                            <div className="rounded-xl bg-[#080f1f] border border-slate-800/90 px-2.5 py-2 text-center">
                                <div className="text-sm font-black text-blue-300 tabular-nums">{metrics.disciplineCount}</div>
                                <div className="text-[9px] font-bold text-slate-400 uppercase tracking-wider">Disciplines</div>
                            </div>
                            <div className="rounded-xl bg-[#080f1f] border border-slate-800/90 px-2.5 py-2 text-center">
                                <div className="text-sm font-black text-emerald-300 tabular-nums">
                                    {metrics.totalManHours.toLocaleString('fr-FR')}
                                </div>
                                <div className="text-[9px] font-bold text-slate-400 uppercase tracking-wider">H-H</div>
                            </div>
                        </div>

                        {/* Progress Bar */}
                        <div>
                            <div className="flex items-center justify-between text-[10px] font-bold mb-1.5">
                                <span className="text-slate-400">Ordonnancement</span>
                                <span className="text-emerald-400 font-mono">{progress}% ({metrics.scheduledCount}/{metrics.taskCount})</span>
                            </div>
                            <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                                <div
                                    className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-cyan-400 transition-all duration-500"
                                    style={{ width: `${Math.max(progress, progress > 0 ? 4 : 0)}%` }}
                                />
                            </div>
                        </div>
                    </div>
                ) : (
                    <div className="mt-auto rounded-xl bg-[#080f1f] border border-dashed border-slate-800 px-3.5 py-3 flex items-center gap-2.5 text-slate-400">
                        <Sparkles size={14} className="text-indigo-400 shrink-0" />
                        <span className="text-[11px] font-medium">
                            {hasData ? 'Données cloud prêtes — Cliquez sur Reprendre' : 'Prêt à importer votre fichier Excel et vos dates'}
                        </span>
                    </div>
                )}

                {/* Timestamp */}
                <div className="flex items-center justify-between text-[11px] text-slate-500 pt-1 border-t border-slate-800/80">
                    <span className="flex items-center gap-1.5">
                        <Calendar size={11} className="text-slate-600" />
                        {formatDate(project.createdAt)}
                    </span>
                    <span className="flex items-center gap-1.5">
                        <Clock size={11} className="text-slate-600" />
                        {timeAgo(project.updatedAt)}
                    </span>
                </div>

                {/* Footer Action Bar: Primary Open Button + 4 Direct Always-Visible Icon Actions */}
                <div className="flex items-center justify-between gap-2 pt-1" onClick={e => e.stopPropagation()}>
                    <button
                        type="button"
                        onClick={onEnter}
                        className="flex-1 py-2.5 px-4 rounded-xl bg-gradient-to-r from-emerald-600 to-emerald-500 hover:from-emerald-500 hover:to-emerald-400 text-slate-950 font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 transition-all shadow-md shadow-emerald-950/40"
                    >
                        <span>{hasData ? 'Reprendre' : 'Ouvrir'}</span>
                        <ArrowRight size={14} className="group-hover:translate-x-0.5 transition-transform" />
                    </button>

                    <div className="flex items-center gap-1">
                        <button
                            type="button"
                            onClick={onConfigure}
                            title="Modifier le Fichier Excel & les Dates"
                            className="w-9 h-9 rounded-xl bg-slate-800/80 hover:bg-emerald-500/20 border border-slate-700/80 hover:border-emerald-500/40 text-slate-300 hover:text-emerald-300 flex items-center justify-center transition-all"
                        >
                            <SlidersHorizontal size={14} />
                        </button>
                        <button
                            type="button"
                            onClick={onEdit}
                            title="Renommer / Modifier les Infos"
                            className="w-9 h-9 rounded-xl bg-slate-800/80 hover:bg-indigo-500/20 border border-slate-700/80 hover:border-indigo-500/40 text-slate-300 hover:text-indigo-300 flex items-center justify-center transition-all"
                        >
                            <Pencil size={14} />
                        </button>
                        <button
                            type="button"
                            onClick={onDuplicate}
                            title="Dupliquer le projet"
                            className="w-9 h-9 rounded-xl bg-slate-800/80 hover:bg-blue-500/20 border border-slate-700/80 hover:border-blue-500/40 text-slate-300 hover:text-blue-300 flex items-center justify-center transition-all"
                        >
                            <Copy size={14} />
                        </button>
                        <button
                            type="button"
                            onClick={onRequestDelete}
                            title="Supprimer le projet"
                            className="w-9 h-9 rounded-xl bg-rose-500/10 hover:bg-rose-500/25 border border-rose-500/25 hover:border-rose-500/50 text-rose-400 hover:text-rose-300 flex items-center justify-center transition-all"
                        >
                            <Trash2 size={14} />
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
};

// ─── Pagination ───────────────────────────────────────────────────────────────

const Pagination: React.FC<{ currentPage: number; totalPages: number; onPageChange: (p: number) => void }> = ({
    currentPage,
    totalPages,
    onPageChange,
}) => {
    if (totalPages <= 1) return null;

    const pages: (number | '...')[] = [];
    for (let i = 1; i <= totalPages; i++) {
        if (i === 1 || i === totalPages || (i >= currentPage - 1 && i <= currentPage + 1)) {
            pages.push(i);
        } else if (pages[pages.length - 1] !== '...') {
            pages.push('...');
        }
    }

    return (
        <div className="flex items-center justify-center gap-2 mt-8">
            <button
                onClick={() => onPageChange(currentPage - 1)}
                disabled={currentPage === 1}
                className="w-9 h-9 rounded-xl bg-[#0e172a] border border-slate-800 text-slate-400 hover:text-white hover:border-slate-700 disabled:opacity-30 disabled:cursor-not-allowed transition-all flex items-center justify-center"
            >
                <ArrowLeft size={14} />
            </button>

            {pages.map((p, i) =>
                p === '...' ? (
                    <span key={`e${i}`} className="text-slate-600 text-xs font-bold px-1">…</span>
                ) : (
                    <button
                        key={p}
                        onClick={() => onPageChange(p)}
                        className={`w-9 h-9 rounded-xl text-xs font-bold transition-all ${
                            currentPage === p
                                ? 'bg-emerald-500/20 border border-emerald-500/50 text-emerald-300'
                                : 'bg-[#0e172a] border border-slate-800 text-slate-400 hover:text-white hover:border-slate-700'
                        }`}
                    >
                        {p}
                    </button>
                )
            )}

            <button
                onClick={() => onPageChange(currentPage + 1)}
                disabled={currentPage === totalPages}
                className="w-9 h-9 rounded-xl bg-[#0e172a] border border-slate-800 text-slate-400 hover:text-white hover:border-slate-700 disabled:opacity-30 disabled:cursor-not-allowed transition-all flex items-center justify-center"
            >
                <ArrowRight size={14} />
            </button>
        </div>
    );
};

// ─── Main: ProjectHub ─────────────────────────────────────────────────────────

const ProjectHub: React.FC<ProjectHubProps> = ({ userId, onEnterProject, onBack, onNavigateToUserManagement }) => {
    const [projects, setProjects] = useState<ProjectData[]>(() => loadProjects(userId));
    const [isLoading, setIsLoading] = useState(true);
    const [modal, setModal] = useState<{ mode: 'create' | 'edit'; project?: ProjectData } | null>(null);
    const [deleteTarget, setDeleteTarget] = useState<ProjectData | null>(null);
    const [search, setSearch] = useState('');
    const [statusFilter, setStatusFilter] = useState<'all' | ProjectStatus>('all');
    const [sortBy, setSortBy] = useState<'date_desc' | 'date_asc' | 'name'>('date_desc');
    const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
    const [currentPage, setCurrentPage] = useState(1);

    useEffect(() => {
        loadProjectsFromDB().then(async cloudProjects => {
            const localProjects = loadProjects(userId);
            const cloudIds = new Set(cloudProjects.map(p => p.id));
            const toMigrate = localProjects.filter(p => !cloudIds.has(p.id));
            const migrated: ProjectData[] = [];
            for (const p of toMigrate) {
                try {
                    const created = await createProjectInDB({ name: p.name, description: p.description, mode: p.mode, status: p.status });
                    if (created) {
                        try {
                            const oldSession = localStorage.getItem(`planex_session_${p.id}`);
                            if (oldSession) {
                                localStorage.setItem(`planex_session_${created.id}`, oldSession);
                                localStorage.removeItem(`planex_session_${p.id}`);
                            }
                            const oldDraft = localStorage.getItem(`planex_draft_${p.id}`);
                            if (oldDraft) {
                                localStorage.setItem(`planex_draft_${created.id}`, oldDraft);
                                localStorage.removeItem(`planex_draft_${p.id}`);
                            }
                        } catch { }
                        migrated.push({ ...created, hasSessionData: p.hasSessionData });
                    }
                } catch { migrated.push(p); }
            }
            const merged = [...cloudProjects, ...migrated];
            if (merged.length > 0) {
                setProjects(merged);
                saveProjects(merged, userId);
            }
        }).catch(() => { }).finally(() => setIsLoading(false));
    }, [userId]);

    const persist = useCallback((updated: ProjectData[]) => {
        setProjects(updated);
        saveProjects(updated, userId);
    }, [userId]);

    const handleCreate = (data: Pick<ProjectData, 'name' | 'description' | 'mode' | 'status'>) => {
        const now = new Date().toISOString();
        const tempId = newId();
        const optimistic: ProjectData = { id: tempId, ...data, hasSessionData: false, createdAt: now, updatedAt: now };
        persist([optimistic, ...projects]);
        setModal(null);
        createProjectInDB(data).then(created => {
            if (created) {
                setProjects(prev => {
                    const updated = prev.map(p => p.id === tempId ? created : p);
                    saveProjects(updated, userId);
                    return updated;
                });
            }
        }).catch(() => { });
    };

    const handleEdit = (data: Pick<ProjectData, 'name' | 'description' | 'mode' | 'status'>) => {
        if (!modal?.project) return;
        const updated = projects.map(p =>
            p.id === modal.project!.id ? { ...p, ...data, updatedAt: new Date().toISOString() } : p
        );
        persist(updated);
        setModal(null);
        updateProjectInDB(modal.project.id, { name: data.name, description: data.description, status: data.status }).catch(() => { });
    };

    const handleDelete = (id: string) => {
        persist(projects.filter(p => p.id !== id));
        try {
            localStorage.removeItem(`planex_session_${id}`);
            localStorage.removeItem(`planex_draft_${id}`);
        } catch { }
        deleteProjectFromDB(id).catch(() => { });
    };

    const handleDuplicate = async (id: string) => {
        const src = projects.find(p => p.id === id);
        if (!src) return;
        const copyName = `${src.name} (Copie)`;

        const created = await createProjectInDB({
            name: copyName,
            description: src.description,
            mode: src.mode,
            status: 'en_cours',
        });
        if (!created) return;

        const targetId = created.id;
        let copiedAnyData = false;
        try {
            const srcSession = localStorage.getItem(`planex_session_${id}`);
            if (srcSession) {
                localStorage.setItem(`planex_session_${targetId}`, srcSession);
                copiedAnyData = true;
            }
            const srcDraft = localStorage.getItem(`planex_draft_${id}`);
            if (srcDraft) {
                localStorage.setItem(`planex_draft_${targetId}`, srcDraft);
                copiedAnyData = true;
            }
            const srcEval = localStorage.getItem(`plannex_evaldata_${id}`);
            if (srcEval) {
                localStorage.setItem(`plannex_evaldata_${targetId}`, srcEval);
            }
            const srcCals =
                localStorage.getItem(`planex_calendars_${id}`) ||
                localStorage.getItem(`planex_calendars_${src.name}`);
            if (srcCals) {
                localStorage.setItem(`planex_calendars_${targetId}`, srcCals);
            }
            if (copiedAnyData) {
                await saveSessionToDB(targetId, null);
            }
        } catch (err) {
            console.error('Duplicate storage error:', err);
            alert(
                "Espace de stockage local saturé : certaines données volumineuses n'ont pas pu être copiées. Supprimez un ancien projet inutile puis réessayez."
            );
        }

        const finalCopy: ProjectData = {
            ...created,
            hasSessionData: copiedAnyData || !!src.hasSessionData,
        };
        persist([finalCopy, ...projects]);
    };

    const handleStatusToggle = (id: string) => {
        const target = projects.find(p => p.id === id);
        if (!target) return;
        const nextStatus: ProjectStatus = target.status === 'en_cours' ? 'termine' : 'en_cours';
        const updated = projects.map(p =>
            p.id === id ? { ...p, status: nextStatus, updatedAt: new Date().toISOString() } : p
        );
        persist(updated);
        updateProjectInDB(id, { status: nextStatus }).catch(() => { });
    };

    // Memoize local metrics per project id
    const metricsMap = useMemo(() => {
        const map = new Map<string, ProjectMetrics | null>();
        projects.forEach(p => {
            map.set(p.id, readLocalProjectMetrics(p.id));
        });
        return map;
    }, [projects]);

    const filtered = useMemo(() => {
        let result = [...projects];
        if (statusFilter !== 'all') result = result.filter(p => p.status === statusFilter);
        if (search.trim()) {
            const q = search.toLowerCase();
            result = result.filter(p =>
                p.name.toLowerCase().includes(q) ||
                p.description.toLowerCase().includes(q)
            );
        }
        if (sortBy === 'date_desc') result.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        else if (sortBy === 'date_asc') result.sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
        else result.sort((a, b) => a.name.localeCompare(b.name));
        return result;
    }, [projects, search, statusFilter, sortBy]);

    const totalPages = Math.max(1, Math.ceil(filtered.length / PROJECTS_PER_PAGE));
    const safePage = Math.min(currentPage, totalPages);
    const paginatedProjects = filtered.slice((safePage - 1) * PROJECTS_PER_PAGE, safePage * PROJECTS_PER_PAGE);

    useEffect(() => { setCurrentPage(1); }, [search, statusFilter, sortBy]);

    const stats = useMemo(() => {
        const total = projects.length;
        const enCours = projects.filter(p => p.status === 'en_cours').length;
        const termine = projects.filter(p => p.status === 'termine').length;
        const completionPct = total > 0 ? Math.round((termine / total) * 100) : 0;
        return { total, enCours, termine, completionPct };
    }, [projects]);

    return (
        <div
            className="relative min-h-screen text-slate-100 font-sans overflow-x-hidden"
            style={{ background: 'linear-gradient(180deg, #060b16 0%, #0a1224 55%, #070d1a 100%)' }}
        >
            {/* Subtle technical grid (lightweight, 0% idle GPU cost) */}
            <div className="fixed inset-0 bg-[linear-gradient(rgba(148,163,184,0.03)_1px,transparent_1px),linear-gradient(90deg,rgba(148,163,184,0.03)_1px,transparent_1px)] bg-[size:48px_48px] pointer-events-none" />
            <div className="fixed top-0 left-0 right-0 h-px bg-gradient-to-r from-transparent via-emerald-500/40 to-transparent z-30" />

            <div className="relative z-10 w-full px-5 sm:px-8 lg:px-10 py-8">
                {/* ── Header ── */}
                <div
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-5 mb-8"
                    style={{ animation: 'phFadeInDown 0.35s ease both' }}
                >
                    <div className="flex items-center gap-4">
                        <div>
                            <div className="flex items-center gap-2 mb-1">
                                <span className="w-2 h-2 rounded-full bg-emerald-400" />
                                <span className="text-[10px] font-black text-emerald-400 uppercase tracking-[0.3em]">
                                    Portail de Contrôle Arrêts
                                </span>
                            </div>
                            <h1 className="text-3xl font-black tracking-tight text-white leading-none">
                                Project <span className="text-transparent bg-clip-text bg-gradient-to-r from-emerald-400 via-cyan-300 to-blue-400">Hub</span>
                            </h1>
                        </div>
                    </div>

                    <div className="flex items-center gap-3">
                        {onNavigateToUserManagement && (
                            <button
                                onClick={onNavigateToUserManagement}
                                className="inline-flex items-center justify-center gap-2 px-4 py-3 rounded-2xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-slate-200 font-black text-xs uppercase tracking-wider transition-all"
                            >
                                <span>👥 Utilisateurs</span>
                            </button>
                        )}
                        <button
                            onClick={() => setModal({ mode: 'create' })}
                            className="group inline-flex items-center justify-center gap-2.5 px-6 py-3 rounded-2xl bg-gradient-to-r from-emerald-600 to-emerald-500 hover:from-emerald-500 hover:to-emerald-400 text-slate-950 font-black text-xs uppercase tracking-wider transition-all active:scale-95 shadow-lg shadow-emerald-950/50"
                        >
                            <Plus size={16} strokeWidth={3} className="group-hover:rotate-90 transition-transform duration-300" />
                            Nouveau Projet
                        </button>
                    </div>
                </div>

                {/* ── 4 Executive KPI Cards ── */}
                <div
                    className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-7"
                    style={{ animation: 'phFadeInUp 0.35s ease 0.05s both' }}
                >
                    <div className="rounded-2xl bg-[#0e172a] border border-slate-800 p-5 flex items-center gap-4 border-l-4 border-l-indigo-500">
                        <div className="w-11 h-11 rounded-xl bg-indigo-500/15 border border-indigo-500/30 text-indigo-400 flex items-center justify-center shrink-0">
                            <FolderKanban size={20} />
                        </div>
                        <div>
                            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Total Projets</p>
                            <p className="text-2xl font-black text-white tabular-nums mt-0.5">{stats.total}</p>
                        </div>
                    </div>

                    <div className="rounded-2xl bg-[#0e172a] border border-slate-800 p-5 flex items-center gap-4 border-l-4 border-l-amber-500">
                        <div className="w-11 h-11 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-400 flex items-center justify-center shrink-0">
                            <Clock size={20} />
                        </div>
                        <div>
                            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">En Cours</p>
                            <p className="text-2xl font-black text-amber-300 tabular-nums mt-0.5">{stats.enCours}</p>
                        </div>
                    </div>

                    <div className="rounded-2xl bg-[#0e172a] border border-slate-800 p-5 flex items-center gap-4 border-l-4 border-l-emerald-500">
                        <div className="w-11 h-11 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 flex items-center justify-center shrink-0">
                            <CheckCircle2 size={20} />
                        </div>
                        <div>
                            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Terminés</p>
                            <p className="text-2xl font-black text-emerald-300 tabular-nums mt-0.5">{stats.termine}</p>
                        </div>
                    </div>

                    <div className="rounded-2xl bg-[#0e172a] border border-slate-800 p-5 flex flex-col justify-center border-l-4 border-l-cyan-500">
                        <div className="flex items-center justify-between mb-2">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Taux Clôture</span>
                            <span className="text-sm font-black text-cyan-300 tabular-nums">{stats.completionPct}%</span>
                        </div>
                        <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
                            <div
                                className="h-full rounded-full bg-gradient-to-r from-cyan-500 to-emerald-400 transition-all duration-500"
                                style={{ width: `${stats.completionPct}%` }}
                            />
                        </div>
                    </div>
                </div>

                {/* ── Toolbar: Search + Status Filter + Sort + View Mode ── */}
                <div
                    className="flex flex-col md:flex-row items-stretch md:items-center gap-3 mb-6 p-3 rounded-2xl bg-[#0e172a]/90 border border-slate-800"
                    style={{ animation: 'phFadeInUp 0.35s ease 0.1s both' }}
                >
                    <div className="relative flex-1">
                        <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-500" />
                        <input
                            type="text"
                            value={search}
                            onChange={e => setSearch(e.target.value)}
                            placeholder="Rechercher un projet par nom ou description..."
                            className="w-full bg-[#080f1f] border border-slate-800 focus:border-emerald-500/60 rounded-xl pl-10 pr-4 py-2.5 text-sm text-white placeholder-slate-500 focus:outline-none transition-all"
                        />
                    </div>

                    <div className="flex items-center gap-1.5 bg-[#080f1f] p-1 rounded-xl border border-slate-800">
                        {([['all', 'Tous'], ['en_cours', 'En Cours'], ['termine', 'Terminés']] as const).map(([val, label]) => (
                            <button
                                key={val}
                                onClick={() => setStatusFilter(val)}
                                className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all ${
                                    statusFilter === val
                                        ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                                        : 'text-slate-400 hover:text-white border border-transparent'
                                }`}
                            >
                                {label}
                            </button>
                        ))}
                    </div>

                    <div className="flex items-center gap-2">
                        <select
                            value={sortBy}
                            onChange={e => setSortBy(e.target.value as typeof sortBy)}
                            className="bg-[#080f1f] border border-slate-800 hover:border-slate-700 rounded-xl px-3.5 py-2.5 text-slate-300 text-xs font-bold focus:outline-none cursor-pointer"
                        >
                            <option value="date_desc">Plus récent</option>
                            <option value="date_asc">Plus ancien</option>
                            <option value="name">Nom A → Z</option>
                        </select>

                        {/* Grid / List View Switcher */}
                        <div className="flex items-center bg-[#080f1f] p-1 rounded-xl border border-slate-800">
                            <button
                                onClick={() => setViewMode('grid')}
                                title="Vue Cartes"
                                className={`p-2 rounded-lg transition-all ${
                                    viewMode === 'grid' ? 'bg-slate-800 text-emerald-400' : 'text-slate-500 hover:text-white'
                                }`}
                            >
                                <LayoutGrid size={15} />
                            </button>
                            <button
                                onClick={() => setViewMode('list')}
                                title="Vue Tableau"
                                className={`p-2 rounded-lg transition-all ${
                                    viewMode === 'list' ? 'bg-slate-800 text-emerald-400' : 'text-slate-500 hover:text-white'
                                }`}
                            >
                                <List size={15} />
                            </button>
                        </div>

                        <span className="text-xs font-bold text-slate-500 whitespace-nowrap hidden xl:inline pl-1">
                            {filtered.length} projet{filtered.length > 1 ? 's' : ''}
                        </span>
                    </div>
                </div>

                {/* ── Content: Loading / Empty / Grid or List ── */}
                {isLoading ? (
                    <div className="flex flex-col items-center justify-center py-28">
                        <div className="w-10 h-10 border-2 border-emerald-500/25 border-t-emerald-400 rounded-full animate-spin mb-4" />
                        <p className="text-sm font-bold text-slate-400">Chargement de vos projets…</p>
                    </div>
                ) : filtered.length === 0 ? (
                    <div className="flex flex-col items-center justify-center py-24 text-center rounded-3xl bg-[#0e172a] border border-slate-800">
                        <div className="w-16 h-16 rounded-2xl bg-slate-800/80 border border-slate-700 flex items-center justify-center mb-5 text-slate-400">
                            <FolderKanban size={28} />
                        </div>
                        <p className="text-lg font-black text-white tracking-tight mb-1.5">
                            {search || statusFilter !== 'all' ? 'Aucun projet trouvé' : 'Aucun projet créé'}
                        </p>
                        <p className="text-slate-400 text-sm mb-6">
                            {search || statusFilter !== 'all'
                                ? "Essayez d'ajuster vos filtres de recherche."
                                : 'Créez votre premier projet d\'arrêt industriel pour commencer.'}
                        </p>
                        {!search && statusFilter === 'all' && (
                            <button
                                onClick={() => setModal({ mode: 'create' })}
                                className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-black uppercase tracking-wider transition-all"
                            >
                                <Plus size={15} strokeWidth={3} /> Créer un Projet
                            </button>
                        )}
                    </div>
                ) : viewMode === 'grid' ? (
                    <>
                        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-5">
                            {paginatedProjects.map((project, i) => (
                                <ProjectCard
                                    key={project.id}
                                    project={project}
                                    metrics={metricsMap.get(project.id) ?? null}
                                    index={i}
                                    onEnter={() => onEnterProject(project)}
                                    onConfigure={() => onEnterProject(project, { openSetup: true })}
                                    onEdit={() => setModal({ mode: 'edit', project })}
                                    onRequestDelete={() => setDeleteTarget(project)}
                                    onDuplicate={() => handleDuplicate(project.id)}
                                    onStatusToggle={() => handleStatusToggle(project.id)}
                                />
                            ))}

                            {/* Add New Project Card */}
                            {safePage === totalPages && (
                                <button
                                    onClick={() => setModal({ mode: 'create' })}
                                    className="group rounded-2xl border-2 border-dashed border-slate-800 hover:border-emerald-500/45 bg-[#0a1120]/60 hover:bg-emerald-500/[0.04] transition-all flex flex-col items-center justify-center gap-3 py-12 min-h-[260px]"
                                >
                                    <div className="w-12 h-12 rounded-2xl bg-slate-800/80 border border-slate-700 group-hover:border-emerald-500/40 group-hover:bg-emerald-500/15 flex items-center justify-center text-slate-400 group-hover:text-emerald-400 transition-all">
                                        <Plus size={22} className="group-hover:rotate-90 transition-transform duration-300" />
                                    </div>
                                    <span className="text-xs font-black uppercase tracking-widest text-slate-400 group-hover:text-emerald-300 transition-colors">
                                        Nouveau Projet
                                    </span>
                                </button>
                            )}
                        </div>

                        <Pagination currentPage={safePage} totalPages={totalPages} onPageChange={setCurrentPage} />
                    </>
                ) : (
                    /* ── Table / List View ── */
                    <>
                        <div className="rounded-2xl bg-[#0e172a] border border-slate-800 overflow-x-auto">
                            <table className="w-full text-left border-collapse">
                                <thead>
                                    <tr className="border-b border-slate-800 bg-[#080f1f] text-[10px] font-black uppercase tracking-wider text-slate-400">
                                        <th className="py-3.5 px-5">Projet</th>
                                        <th className="py-3.5 px-4">Mode</th>
                                        <th className="py-3.5 px-4">Statut</th>
                                        <th className="py-3.5 px-4">Dates Arrêt</th>
                                        <th className="py-3.5 px-4">Avancement</th>
                                        <th className="py-3.5 px-4">Mis à jour</th>
                                        <th className="py-3.5 px-5 text-right">Actions</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-800/80 text-sm">
                                    {paginatedProjects.map(project => {
                                        const m = metricsMap.get(project.id);
                                        const hasData = project.hasSessionData || !!m;
                                        return (
                                            <tr
                                                key={project.id}
                                                onClick={() => onEnterProject(project)}
                                                className="hover:bg-[#142038] transition-colors cursor-pointer"
                                            >
                                                <td className="py-3.5 px-5">
                                                    <div className="font-bold text-white">{project.name}</div>
                                                    {project.description && (
                                                        <div className="text-xs text-slate-400 truncate max-w-xs">{project.description}</div>
                                                    )}
                                                </td>
                                                <td className="py-3.5 px-4">
                                                    <ModeBadge mode={project.mode} />
                                                </td>
                                                <td className="py-3.5 px-4" onClick={e => e.stopPropagation()}>
                                                    <StatusPill status={project.status} onClick={() => handleStatusToggle(project.id)} />
                                                </td>
                                                <td className="py-3.5 px-4 font-mono text-xs text-slate-300">
                                                    {m?.startDate && m?.endDate ? `${m.startDate} → ${m.endDate}` : '—'}
                                                </td>
                                                <td className="py-3.5 px-4">
                                                    {m ? (
                                                        <div className="w-32">
                                                            <div className="flex justify-between text-[10px] font-bold mb-1">
                                                                <span className="text-slate-400">{m.taskCount} tâches</span>
                                                                <span className="text-emerald-400">{m.progressPct}%</span>
                                                            </div>
                                                            <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                                                                <div
                                                                    className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-cyan-400"
                                                                    style={{ width: `${m.progressPct}%` }}
                                                                />
                                                            </div>
                                                        </div>
                                                    ) : (
                                                        <span className="text-xs text-slate-500">—</span>
                                                    )}
                                                </td>
                                                <td className="py-3.5 px-4 text-xs text-slate-400">{timeAgo(project.updatedAt)}</td>
                                                <td className="py-3.5 px-5" onClick={e => e.stopPropagation()}>
                                                    <div className="flex items-center justify-end gap-1.5">
                                                        <button
                                                            onClick={() => onEnterProject(project)}
                                                            className="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-[11px] uppercase tracking-wider transition-all"
                                                        >
                                                            {hasData ? 'Reprendre' : 'Ouvrir'}
                                                        </button>
                                                        <button
                                                            onClick={() => onEnterProject(project, { openSetup: true })}
                                                            title="Modifier Fichier & Dates"
                                                            className="w-8 h-8 rounded-lg bg-slate-800 hover:bg-emerald-500/20 text-slate-300 hover:text-emerald-300 flex items-center justify-center transition-all"
                                                        >
                                                            <SlidersHorizontal size={13} />
                                                        </button>
                                                        <button
                                                            onClick={() => setModal({ mode: 'edit', project })}
                                                            title="Renommer / Infos"
                                                            className="w-8 h-8 rounded-lg bg-slate-800 hover:bg-indigo-500/20 text-slate-300 hover:text-indigo-300 flex items-center justify-center transition-all"
                                                        >
                                                            <Pencil size={13} />
                                                        </button>
                                                        <button
                                                            onClick={() => handleDuplicate(project.id)}
                                                            title="Dupliquer"
                                                            className="w-8 h-8 rounded-lg bg-slate-800 hover:bg-blue-500/20 text-slate-300 hover:text-blue-300 flex items-center justify-center transition-all"
                                                        >
                                                            <Copy size={13} />
                                                        </button>
                                                        <button
                                                            onClick={() => setDeleteTarget(project)}
                                                            title="Supprimer"
                                                            className="w-8 h-8 rounded-lg bg-rose-500/10 hover:bg-rose-500/25 text-rose-400 hover:text-rose-300 flex items-center justify-center transition-all"
                                                        >
                                                            <Trash2 size={13} />
                                                        </button>
                                                    </div>
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                        <Pagination currentPage={safePage} totalPages={totalPages} onPageChange={setCurrentPage} />
                    </>
                )}
            </div>

            {/* ── Modals ── */}
            {modal && (
                <ProjectModal
                    initial={modal.project}
                    onSave={modal.mode === 'create' ? handleCreate : handleEdit}
                    onClose={() => setModal(null)}
                />
            )}
            {deleteTarget && (
                <DeleteConfirmModal
                    projectName={deleteTarget.name}
                    onConfirm={() => handleDelete(deleteTarget.id)}
                    onClose={() => setDeleteTarget(null)}
                />
            )}

            <style>{`
                @keyframes phFadeInDown { from { opacity:0; transform:translateY(-12px); } to { opacity:1; transform:translateY(0); } }
                @keyframes phFadeInUp { from { opacity:0; transform:translateY(14px); } to { opacity:1; transform:translateY(0); } }
                @keyframes phScaleIn { from { opacity:0; transform:scale(0.94) translateY(8px); } to { opacity:1; transform:scale(1) translateY(0); } }
            `}</style>
        </div>
    );
};

export default ProjectHub;
