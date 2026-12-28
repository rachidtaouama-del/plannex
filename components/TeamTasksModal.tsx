import React from 'react';
import { X, ListChecks, Clock, Users, Wrench } from 'lucide-react';
import type { SchedulingTaskData } from '../types';

interface TeamTasksModalProps {
  isOpen: boolean;
  onClose: () => void;
  teamName: string;
  tasks: SchedulingTaskData[];
}

export const TeamTasksModal: React.FC<TeamTasksModalProps> = ({ isOpen, onClose, teamName, tasks }) => {
  if (!isOpen) return null;

  const sortedTasks = [...tasks].sort(
    (a, b) => (a['START DATE'] ? new Date(a['START DATE']).getTime() : 0) - (b['START DATE'] ? new Date(b['START DATE']).getTime() : 0)
  );

  const totalDuration = sortedTasks.reduce((s, t) => s + (t.DUREE || 0), 0);
  const totalHH = sortedTasks.reduce((s, t) => {
    const hh = Number(t['Heures-Homme']);
    return s + (hh > 0 ? hh : (t.DUREE || 0) * (t.EFFECTIF || 1));
  }, 0);
  const maxPax = Math.max(0, ...sortedTasks.map(t => t.EFFECTIF || 0));

  return (
    <div className="fixed inset-0 z-[10000] flex items-center justify-center p-4 lg:p-10 bg-black/80" onClick={onClose}>
      <div
        className="relative w-full max-w-5xl max-h-[88vh] bg-[#0b1220] border border-slate-700/80 rounded-3xl shadow-2xl flex flex-col overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        <div className="h-1 bg-gradient-to-r from-emerald-500 via-cyan-400 to-blue-500 shrink-0" />

        {/* Header */}
        <div className="px-6 py-5 border-b border-slate-800 flex flex-wrap justify-between items-center gap-4 bg-[#080e1c]">
          <div className="flex items-center gap-3.5">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 flex items-center justify-center">
              <ListChecks size={19} />
            </div>
            <div>
              <h2 className="text-lg font-black text-white tracking-tight">
                Détail des Tâches — <span className="text-emerald-400">{teamName}</span>
              </h2>
              <div className="flex items-center gap-3 text-xs text-slate-400 mt-0.5 flex-wrap">
                <span><strong className="text-white">{sortedTasks.length}</strong> opération{sortedTasks.length > 1 ? 's' : ''}</span>
                <span>·</span>
                <span><strong className="text-amber-300 font-mono">{totalDuration.toFixed(1)}h</strong> planifiées</span>
                <span>·</span>
                <span><strong className="text-cyan-300 font-mono">{totalHH.toFixed(1)} H-H</strong></span>
                {maxPax > 0 && (
                  <>
                    <span>·</span>
                    <span><strong className="text-blue-300">{maxPax} pers.</strong></span>
                  </>
                )}
              </div>
            </div>
          </div>

          <button
            onClick={onClose}
            title="Fermer"
            className="w-9 h-9 rounded-xl bg-slate-800/80 hover:bg-slate-700 text-slate-400 hover:text-white transition-all border border-slate-700 flex items-center justify-center"
          >
            <X size={16} />
          </button>
        </div>

        {/* Content */}
        <main className="flex-1 overflow-y-auto p-6">
          <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-[#080f1d]">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#0e172a] border-b border-slate-800 text-[10px] font-black text-slate-400 uppercase tracking-wider">
                  <th className="px-4 py-3.5 w-24">OT</th>
                  <th className="px-4 py-3.5">Tâche / Action</th>
                  <th className="px-4 py-3.5">Équipement</th>
                  <th className="px-4 py-3.5 text-center whitespace-nowrap">Début</th>
                  <th className="px-4 py-3.5 text-center whitespace-nowrap">Fin</th>
                  <th className="px-4 py-3.5 text-right whitespace-nowrap">Durée</th>
                  <th className="px-4 py-3.5 text-right whitespace-nowrap">Charge</th>
                  <th className="px-4 py-3.5 text-right whitespace-nowrap">Effectif</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {sortedTasks.map((task, idx) => {
                  const st = task['START DATE'] ? new Date(task['START DATE']) : null;
                  const en = task['END DATE'] ? new Date(task['END DATE']) : null;
                  const hh = Number(task['Heures-Homme']) > 0 ? Number(task['Heures-Homme']) : (task.DUREE || 0) * (task.EFFECTIF || 1);
                  return (
                    <tr key={`${task.id}-${idx}`} className="hover:bg-slate-800/40 transition-colors">
                      <td className="px-4 py-3.5 font-mono text-[11px] font-bold text-blue-300 whitespace-nowrap">
                        {task.OT || '—'}
                      </td>
                      <td className="px-4 py-3.5 font-bold text-slate-100 max-w-md">
                        {task['GLOBAL TASKS']}
                      </td>
                      <td className="px-4 py-3.5 text-slate-400">
                        <div className="flex items-center gap-1.5">
                          <Wrench size={11} className="text-slate-500 shrink-0" />
                          <span>{task['Nom Equipement'] || '—'}</span>
                        </div>
                      </td>
                      <td className="px-4 py-3.5 text-center font-mono text-[11px] font-bold text-emerald-300 whitespace-nowrap">
                        {st ? st.toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—'}
                      </td>
                      <td className="px-4 py-3.5 text-center font-mono text-[11px] font-bold text-amber-300 whitespace-nowrap">
                        {en ? en.toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—'}
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono font-bold text-white whitespace-nowrap">
                        <span className="inline-flex items-center gap-1">
                          <Clock size={11} className="text-slate-500" />
                          {(task.DUREE || 0).toFixed(1)}h
                        </span>
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono font-bold text-cyan-300 whitespace-nowrap">
                        {hh.toFixed(1)} H-H
                      </td>
                      <td className="px-4 py-3.5 text-right whitespace-nowrap">
                        <span className="inline-flex items-center gap-1 bg-blue-500/15 text-blue-300 px-2.5 py-0.5 rounded-full border border-blue-500/25 text-[11px] font-bold">
                          <Users size={10} /> {task.EFFECTIF || 1}
                        </span>
                      </td>
                    </tr>
                  );
                })}
                {sortedTasks.length === 0 && (
                  <tr>
                    <td colSpan={8} className="px-6 py-16 text-center text-slate-500 font-bold">
                      Aucune tâche assignée à cette équipe.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </main>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-slate-800 bg-[#080e1c] flex justify-end">
          <button
            onClick={onClose}
            className="px-6 py-2.5 bg-slate-800 hover:bg-slate-700 text-white font-black text-xs uppercase tracking-wider rounded-xl border border-slate-700 transition-all"
          >
            Fermer
          </button>
        </div>
      </div>
    </div>
  );
};
