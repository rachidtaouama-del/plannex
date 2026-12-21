import React, { useState } from 'react';
import { Plus } from 'lucide-react';
import type { SchedulingTaskData, CostHubEntry, SimopsRecord, PDRItem, ScaffoldingRecord, HandlingRecord, PermitRecord } from '../types';

interface BaseModalProps {
    isOpen: boolean;
    onClose: () => void;
    task: SchedulingTaskData;
    onSave: (record: any) => void;
    suggestions?: {
        companies?: string[];
        types?: string[];
        unites?: string[];
        statuses?: string[];
        handlingTypes?: string[];
        permitNames?: string[];
    };
}

interface CostModalProps extends BaseModalProps {
    costHubEntries?: CostHubEntry[];
}

export const QuickAddSimopsModal: React.FC<BaseModalProps> = ({ isOpen, onClose, task, onSave }) => {
    const [newSimops, setNewSimops] = useState<Partial<SimopsRecord>>({
        OT: String(task.OT || ''),
        simopsOT: ''
    });

    if (!isOpen) return null;

    const handleSaveSimops = () => {
        onSave({
            id: Date.now().toString(),
            OT: newSimops.OT,
            simopsOT: newSimops.simopsOT,
            dateAdded: new Date().toISOString()
        });
        onClose();
    };

    return (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-[500] p-4 md:p-6 animate-in fade-in duration-300">
            <div className="bg-slate-950 border border-white/5 rounded-[2rem] md:rounded-[3rem] w-full max-w-lg shadow-2xl animate-in zoom-in-95 duration-500 overflow-hidden flex flex-col max-h-[90vh]">
                <div className="p-6 md:p-8 border-b border-white/5 bg-slate-900/50 flex justify-between items-center bg-orange-600/10">
                    <h2 className="text-lg md:text-xl font-black text-white uppercase italic tracking-tight">Ajouter SIMOPS</h2>
                    <button onClick={onClose} className="text-slate-500 hover:text-white"><Plus className="w-8 h-8 rotate-45" /></button>
                </div>
                <div className="p-6 md:p-8 overflow-y-auto custom-scrollbar flex-1 bg-black/20">
                    <div className="space-y-6">
                        <div className="space-y-2">
                            <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">OT</label>
                            <input type="text" value={newSimops.OT} disabled className="w-full bg-slate-900/50 border border-white/10 rounded-2xl px-5 py-4 text-slate-500 text-sm cursor-not-allowed" />
                        </div>
                        <div className="space-y-2">
                            <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">SIMOPS OT (Sibling)</label>
                            <input type="text" value={newSimops.simopsOT} onChange={e => setNewSimops({ ...newSimops, simopsOT: e.target.value })} className="w-full bg-slate-900/50 border border-white/10 rounded-2xl px-5 py-4 text-white text-sm focus:ring-2 focus:ring-orange-500/20" placeholder="Ex: 400082..." />
                        </div>
                    </div>
                </div>
                <div className="p-6 md:p-8 border-t border-white/5 bg-slate-900/30 flex justify-end gap-4">
                    <button onClick={onClose} className="px-6 py-3 text-[10px] font-black text-slate-500 uppercase">Annuler</button>
                    <button onClick={handleSaveSimops} className="px-8 py-4 bg-orange-600 hover:bg-orange-500 text-white font-black rounded-2xl uppercase tracking-widest text-xs shadow-xl shadow-orange-900/40">Ajouter</button>
                </div>
            </div>
        </div>
    );
};

export const QuickAddPdrModal: React.FC<BaseModalProps> = ({ isOpen, onClose, task, onSave, suggestions }) => {
    const [newPDR, setNewPDR] = useState<Partial<PDRItem>>({
        OT: String(task.OT || ''),
        sparePart: '',
        type: '',
        unite: '',
        qty: 0,
        priceU: 0,
        totalPrice: 0,
        readiness: 0,
        dueDate: '',
        status: suggestions?.statuses?.[0] || 'En Stock',
        comment: ''
    });

    if (!isOpen) return null;

    const handleSavePDR = () => {
        const qty = Number(newPDR.qty) || 0;
        const priceU = Number(newPDR.priceU) || 0;
        onSave({
            id: Date.now().toString(),
            ...newPDR,
            qty,
            priceU,
            totalPrice: qty * priceU,
            type: (newPDR.type || '').trim(),
            unite: (newPDR.unite || '').trim(),
            status: (newPDR.status || '').trim() || 'En Stock'
        });
        onClose();
    };

    return (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-[500] p-4 md:p-6 animate-in fade-in duration-300">
            <div className="bg-slate-950 border border-white/5 rounded-[2rem] md:rounded-[3rem] w-full max-w-2xl shadow-2xl animate-in zoom-in-95 duration-500 overflow-hidden flex flex-col max-h-[90vh]">
                <div className="p-6 md:p-8 border-b border-white/5 bg-slate-900/50 flex justify-between items-center bg-amber-600/10">
                    <h2 className="text-lg md:text-xl font-black text-white uppercase italic tracking-tight">Ajouter PDR (Pièce de Rechange)</h2>
                    <button onClick={onClose} className="text-slate-500 hover:text-white"><Plus className="w-8 h-8 rotate-45" /></button>
                </div>
                <div className="p-6 md:p-8 overflow-y-auto custom-scrollbar flex-1 bg-black/20">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                        <div className="space-y-2">
                            <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">ID / OT REF</label>
                            <input type="text" value={newPDR.OT} disabled className="w-full bg-slate-900/50 border border-white/10 rounded-2xl px-5 py-4 text-slate-500 text-sm cursor-not-allowed" />
                        </div>
                        <div className="space-y-2">
                            <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">Spare Part Name</label>
                            <input type="text" value={newPDR.sparePart} onChange={e => setNewPDR({ ...newPDR, sparePart: e.target.value })} className="w-full bg-slate-900/50 border border-white/10 rounded-2xl px-5 py-4 text-white text-sm" />
                        </div>
                        <div className="space-y-2">
                            <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">Type</label>
                            <input type="text" list="quick-pdr-types" value={newPDR.type} onChange={e => setNewPDR({ ...newPDR, type: e.target.value })} className="w-full bg-slate-900/50 border border-white/10 rounded-2xl px-5 py-4 text-white text-sm" placeholder="Ex: Consomable, PDR..." />
                            <datalist id="quick-pdr-types">{(suggestions?.types || []).map(v => <option key={v} value={v} />)}</datalist>
                        </div>
                        <div className="space-y-2">
                            <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">Unité</label>
                            <input type="text" list="quick-pdr-unites" value={newPDR.unite} onChange={e => setNewPDR({ ...newPDR, unite: e.target.value })} className="w-full bg-slate-900/50 border border-white/10 rounded-2xl px-5 py-4 text-white text-sm" placeholder="Ex: PSC, LTR..." />
                            <datalist id="quick-pdr-unites">{(suggestions?.unites || []).map(v => <option key={v} value={v} />)}</datalist>
                        </div>
                        <div className="space-y-2">
                            <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">Quantité (QTY)</label>
                            <input type="number" value={newPDR.qty} onChange={e => {
                                const qty = parseFloat(e.target.value) || 0;
                                setNewPDR({ ...newPDR, qty, totalPrice: qty * (newPDR.priceU || 0) });
                            }} className="w-full bg-slate-900/50 border border-white/10 rounded-2xl px-5 py-4 text-white text-sm" />
                        </div>
                        <div className="space-y-2">
                            <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">Prix Unitaire (PRICE U)</label>
                            <input type="number" value={newPDR.priceU} onChange={e => {
                                const priceU = parseFloat(e.target.value) || 0;
                                setNewPDR({ ...newPDR, priceU, totalPrice: (newPDR.qty || 0) * priceU });
                            }} className="w-full bg-slate-900/50 border border-white/10 rounded-2xl px-5 py-4 text-white text-sm" />
                        </div>
                        <div className="space-y-2">
                            <label className="text-[10px] font-black text-blue-400 uppercase tracking-widest ml-1">Total Price (Auto)</label>
                            <div className="w-full bg-slate-900/50 border border-white/10 rounded-2xl px-5 py-4 text-blue-400 text-sm font-black tabular-nums">
                                {new Intl.NumberFormat('fr-FR').format((newPDR.qty || 0) * (newPDR.priceU || 0))} MAD
                            </div>
                        </div>
                        <div className="space-y-2">
                            <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">Availability (Readiness)</label>
                            <select value={newPDR.readiness} onChange={e => setNewPDR({ ...newPDR, readiness: parseInt(e.target.value) })} className="w-full bg-slate-900/50 border border-white/10 rounded-2xl px-5 py-4 text-[10px] font-black uppercase text-amber-500 tracking-widest appearance-none transition-all">
                                <option value="0">NOT IN STOCK</option>
                                <option value="1">READY / STOCK</option>
                            </select>
                        </div>
                        <div className="space-y-2">
                            <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">Due Date</label>
                            <input type="text" value={newPDR.dueDate || ''} onChange={e => setNewPDR({ ...newPDR, dueDate: e.target.value })} className="w-full bg-slate-900/50 border border-white/10 rounded-2xl px-5 py-4 text-white text-sm" placeholder="Ex: 12-mai-26" />
                        </div>
                        <div className="space-y-2">
                            <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">Logistics Status</label>
                            <input
                                type="text"
                                list="quick-pdr-statuses"
                                value={newPDR.status || ''}
                                onChange={e => setNewPDR({ ...newPDR, status: e.target.value })}
                                placeholder="Ex: En Stock, Appel d'offres..."
                                className="w-full bg-slate-900/50 border border-white/10 rounded-2xl px-5 py-4 text-[10px] font-black uppercase text-amber-500 tracking-widest"
                            />
                            <datalist id="quick-pdr-statuses">{(suggestions?.statuses || []).map(v => <option key={v} value={v} />)}</datalist>
                        </div>
                    </div>
                    <div className="mt-6 space-y-2">
                        <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">Commentaire</label>
                        <textarea value={newPDR.comment || ''} onChange={e => setNewPDR({ ...newPDR, comment: e.target.value })} className="w-full bg-slate-900/50 border border-white/10 rounded-2xl px-5 py-4 text-white text-sm italic h-24 resize-none" />
                    </div>
                </div>
                <div className="p-6 md:p-8 border-t border-white/5 bg-slate-900/30 flex justify-end gap-4">
                    <button onClick={onClose} className="px-6 py-3 text-[10px] font-black text-slate-500 uppercase">Annuler</button>
                    <button onClick={handleSavePDR} className="px-8 py-4 bg-amber-600 hover:bg-amber-500 text-white font-black rounded-2xl uppercase tracking-widest text-xs shadow-xl shadow-amber-900/40">Sauvegarder</button>
                </div>
            </div>
        </div>
    );
};

export const QuickAddScaffoldingModal: React.FC<CostModalProps> = ({ isOpen, onClose, task, onSave, suggestions }) => {
    const [newScaffolding, setNewScaffolding] = useState<Partial<ScaffoldingRecord>>({
        OT: String(task.OT || ''),
        company: String(task.COMPANY || ''),
        unite: '',
        QT: 0,
        priceU: 0,
        additionalCost: 0,
        totalPrice: 0,
        readiness: 0,
        comment: ''
    });

    if (!isOpen) return null;

    const handleSaveScaffolding = () => {
        const QT = Number(newScaffolding.QT) || 0;
        const priceU = Number(newScaffolding.priceU) || 0;
        const additionalCost = Number(newScaffolding.additionalCost) || 0;
        onSave({
            id: Date.now().toString(),
            ...newScaffolding,
            QT,
            priceU,
            additionalCost,
            totalPrice: (QT * priceU) + additionalCost
        });
        onClose();
    };

    return (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-[500] p-4 md:p-6 animate-in fade-in duration-300">
            <div className="bg-slate-950 border border-white/5 rounded-[2rem] md:rounded-[3rem] w-full max-w-2xl shadow-2xl animate-in zoom-in-95 duration-500 overflow-hidden flex flex-col max-h-[90vh]">
                <div className="p-6 md:p-8 border-b border-white/5 bg-slate-900/50 flex justify-between items-center bg-indigo-600/10">
                    <h2 className="text-lg md:text-xl font-black text-white uppercase italic tracking-tight">Ajouter Échafaudage</h2>
                    <button onClick={onClose} className="text-slate-500 hover:text-white"><Plus className="w-8 h-8 rotate-45" /></button>
                </div>
                <div className="p-6 md:p-8 overflow-y-auto custom-scrollbar flex-1 bg-black/20">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                        <div className="space-y-2">
                            <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">OT</label>
                            <input type="text" value={newScaffolding.OT} disabled className="w-full bg-slate-900/50 border border-white/10 rounded-2xl px-5 py-4 text-slate-500 text-sm cursor-not-allowed" />
                        </div>
                        <div className="space-y-2">
                            <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">Company</label>
                            <input
                                type="text"
                                list="quick-scaff-companies"
                                value={newScaffolding.company}
                                onChange={e => setNewScaffolding({ ...newScaffolding, company: e.target.value })}
                                className="w-full bg-slate-900/50 border border-white/10 rounded-2xl px-5 py-4 text-white text-sm focus:ring-2 focus:ring-indigo-500/20"
                                placeholder="Sélectionner ou saisir..."
                            />
                            <datalist id="quick-scaff-companies">{(suggestions?.companies || []).map(v => <option key={v} value={v} />)}</datalist>
                        </div>
                        <div className="space-y-2">
                            <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">Unité</label>
                            <input
                                type="text"
                                list="quick-scaff-unites"
                                value={newScaffolding.unite || ''}
                                onChange={e => setNewScaffolding({ ...newScaffolding, unite: e.target.value })}
                                className="w-full bg-slate-900/50 border border-white/10 rounded-2xl px-5 py-4 text-white text-sm"
                                placeholder="Ex: m³, m², Forfait..."
                            />
                            <datalist id="quick-scaff-unites">{(suggestions?.unites || []).map(v => <option key={v} value={v} />)}</datalist>
                        </div>
                        <div className="space-y-2">
                            <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">Quantity (QT)</label>
                            <input
                                type="number"
                                value={newScaffolding.QT}
                                onChange={e => {
                                    const QT = parseFloat(e.target.value) || 0;
                                    setNewScaffolding({ ...newScaffolding, QT, totalPrice: (QT * (newScaffolding.priceU || 0)) + (newScaffolding.additionalCost || 0) });
                                }}
                                className="w-full bg-slate-900/50 border border-white/10 rounded-2xl px-5 py-4 text-white text-sm"
                            />
                        </div>
                        <div className="space-y-2">
                            <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">Prix Unitaire (Prix U)</label>
                            <input
                                type="number"
                                value={newScaffolding.priceU || 0}
                                onChange={e => {
                                    const priceU = parseFloat(e.target.value) || 0;
                                    setNewScaffolding({ ...newScaffolding, priceU, totalPrice: ((newScaffolding.QT || 0) * priceU) + (newScaffolding.additionalCost || 0) });
                                }}
                                className="w-full bg-slate-900/50 border border-white/10 rounded-2xl px-5 py-4 text-white text-sm"
                            />
                        </div>
                        <div className="space-y-2">
                            <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">Additional Cost</label>
                            <input
                                type="number"
                                value={newScaffolding.additionalCost || 0}
                                onChange={e => {
                                    const additionalCost = parseFloat(e.target.value) || 0;
                                    setNewScaffolding({ ...newScaffolding, additionalCost, totalPrice: ((newScaffolding.QT || 0) * (newScaffolding.priceU || 0)) + additionalCost });
                                }}
                                className="w-full bg-slate-900/50 border border-white/10 rounded-2xl px-5 py-4 text-white text-sm"
                            />
                        </div>
                        <div className="space-y-2">
                            <label className="text-[10px] font-black text-emerald-400 uppercase tracking-widest ml-1">Total Price (Auto)</label>
                            <div className="w-full bg-slate-900/50 border border-white/10 rounded-2xl px-5 py-4 text-emerald-400 font-black text-sm tabular-nums">
                                {new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2 }).format(newScaffolding.totalPrice || 0)} MAD
                            </div>
                        </div>
                        <div className="space-y-2">
                            <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">Readiness</label>
                            <select value={newScaffolding.readiness} onChange={e => setNewScaffolding({ ...newScaffolding, readiness: parseInt(e.target.value) })} className="w-full bg-slate-900/50 border border-white/10 rounded-2xl px-5 py-4 text-[10px] font-black uppercase text-indigo-500 tracking-widest appearance-none transition-all">
                                <option value="0">PLANIFIÉ (P)</option>
                                <option value="1">PRÊT (R)</option>
                            </select>
                        </div>
                        <div className="md:col-span-2 space-y-2">
                            <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">Commentaire</label>
                            <input
                                type="text"
                                value={newScaffolding.comment || ''}
                                onChange={e => setNewScaffolding({ ...newScaffolding, comment: e.target.value })}
                                className="w-full bg-slate-900/50 border border-white/10 rounded-2xl px-5 py-4 text-white text-sm italic"
                                placeholder="Observations..."
                            />
                        </div>
                    </div>
                </div>
                <div className="p-6 md:p-8 border-t border-white/5 bg-slate-900/30 flex justify-end gap-4">
                    <button onClick={onClose} className="px-6 py-3 text-[10px] font-black text-slate-500 uppercase">Annuler</button>
                    <button onClick={handleSaveScaffolding} className="px-8 py-4 bg-indigo-600 hover:bg-indigo-500 text-white font-black rounded-2xl uppercase tracking-widest text-xs shadow-xl shadow-indigo-900/40">Ajouter</button>
                </div>
            </div>
        </div>
    );
};

export const QuickAddHandlingModal: React.FC<CostModalProps> = ({ isOpen, onClose, task, onSave, suggestions }) => {
    const [newHandling, setNewHandling] = useState<Partial<HandlingRecord>>({
        OT: String(task.OT || ''),
        company: String(task.COMPANY || ''),
        handlingType: '',
        unite: '',
        QT: 0,
        hours: 0,
        priceU: 0,
        additionalCost: 0,
        totalPrice: 0,
        readiness: 0,
        comment: ''
    });

    if (!isOpen) return null;

    const handleSaveHandling = () => {
        const qt = Number(newHandling.QT ?? newHandling.hours) || 0;
        const priceU = Number(newHandling.priceU) || 0;
        const additionalCost = Number(newHandling.additionalCost) || 0;
        onSave({
            id: Date.now().toString(),
            ...newHandling,
            QT: qt,
            hours: qt,
            priceU,
            additionalCost,
            totalPrice: (qt * priceU) + additionalCost
        });
        onClose();
    };

    return (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-[500] p-4 md:p-6 animate-in fade-in duration-300">
            <div className="bg-slate-950 border border-white/5 rounded-[2rem] md:rounded-[3rem] w-full max-w-2xl shadow-2xl animate-in zoom-in-95 duration-500 overflow-hidden flex flex-col max-h-[90vh]">
                <div className="p-6 md:p-8 border-b border-white/5 bg-slate-900/50 flex justify-between items-center bg-purple-600/10">
                    <h2 className="text-lg md:text-xl font-black text-white uppercase italic tracking-tight">Ajouter Manutention</h2>
                    <button onClick={onClose} className="text-slate-500 hover:text-white"><Plus className="w-8 h-8 rotate-45" /></button>
                </div>
                <div className="p-6 md:p-8 overflow-y-auto custom-scrollbar flex-1 bg-black/20">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                        <div className="space-y-2">
                            <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">OT</label>
                            <input type="text" value={newHandling.OT} disabled className="w-full bg-slate-900/50 border border-white/10 rounded-2xl px-5 py-4 text-slate-500 text-sm cursor-not-allowed" />
                        </div>
                        <div className="space-y-2">
                            <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">Company</label>
                            <input
                                type="text"
                                list="quick-hand-companies"
                                value={newHandling.company}
                                onChange={e => setNewHandling({ ...newHandling, company: e.target.value })}
                                className="w-full bg-slate-900/50 border border-white/10 rounded-2xl px-5 py-4 text-white text-sm focus:ring-2 focus:ring-purple-500/20"
                                placeholder="Sélectionner ou saisir..."
                            />
                            <datalist id="quick-hand-companies">{(suggestions?.companies || []).map(v => <option key={v} value={v} />)}</datalist>
                        </div>
                        <div className="space-y-2">
                            <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">Handling Type (Engin)</label>
                            <input type="text" list="quick-handling-types" value={newHandling.handlingType} onChange={e => setNewHandling({ ...newHandling, handlingType: e.target.value })} placeholder="Ex: Grue 50T, Nacelle, Chariot..." className="w-full bg-slate-900/50 border border-white/10 rounded-2xl px-5 py-4 text-white text-sm" />
                            <datalist id="quick-handling-types">{(suggestions?.handlingTypes || []).map(v => <option key={v} value={v} />)}</datalist>
                        </div>
                        <div className="space-y-2">
                            <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">Unité</label>
                            <input
                                type="text"
                                list="quick-hand-unites"
                                value={newHandling.unite || ''}
                                onChange={e => setNewHandling({ ...newHandling, unite: e.target.value })}
                                className="w-full bg-slate-900/50 border border-white/10 rounded-2xl px-5 py-4 text-white text-sm"
                                placeholder="Ex: H, Jour, Levage..."
                            />
                            <datalist id="quick-hand-unites">{(suggestions?.unites || []).map(v => <option key={v} value={v} />)}</datalist>
                        </div>
                        <div className="space-y-2">
                            <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">Quantité (QT)</label>
                            <input
                                type="number"
                                value={newHandling.QT ?? newHandling.hours ?? 0}
                                onChange={e => {
                                    const qt = parseFloat(e.target.value) || 0;
                                    setNewHandling({
                                        ...newHandling,
                                        QT: qt,
                                        hours: qt,
                                        totalPrice: (qt * (newHandling.priceU || 0)) + (newHandling.additionalCost || 0)
                                    });
                                }}
                                className="w-full bg-slate-900/50 border border-white/10 rounded-2xl px-5 py-4 text-white text-sm"
                            />
                        </div>
                        <div className="space-y-2">
                            <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">Prix Unitaire (Prix U)</label>
                            <input
                                type="number"
                                value={newHandling.priceU || 0}
                                onChange={e => {
                                    const priceU = parseFloat(e.target.value) || 0;
                                    const qt = newHandling.QT ?? newHandling.hours ?? 0;
                                    setNewHandling({
                                        ...newHandling,
                                        priceU,
                                        totalPrice: (qt * priceU) + (newHandling.additionalCost || 0)
                                    });
                                }}
                                className="w-full bg-slate-900/50 border border-white/10 rounded-2xl px-5 py-4 text-white text-sm"
                            />
                        </div>
                        <div className="space-y-2">
                            <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">Additional Cost</label>
                            <input
                                type="number"
                                value={newHandling.additionalCost || 0}
                                onChange={e => {
                                    const additionalCost = parseFloat(e.target.value) || 0;
                                    const qt = newHandling.QT ?? newHandling.hours ?? 0;
                                    setNewHandling({
                                        ...newHandling,
                                        additionalCost,
                                        totalPrice: (qt * (newHandling.priceU || 0)) + additionalCost
                                    });
                                }}
                                className="w-full bg-slate-900/50 border border-white/10 rounded-2xl px-5 py-4 text-white text-sm"
                            />
                        </div>
                        <div className="space-y-2">
                            <label className="text-[10px] font-black text-emerald-400 uppercase tracking-widest ml-1">Total Price (Auto)</label>
                            <div className="w-full bg-slate-900/50 border border-white/10 rounded-2xl px-5 py-4 text-emerald-400 font-black text-sm tabular-nums">
                                {new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2 }).format(newHandling.totalPrice || 0)} MAD
                            </div>
                        </div>
                        <div className="space-y-2">
                            <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">Readiness</label>
                            <select value={newHandling.readiness} onChange={e => setNewHandling({ ...newHandling, readiness: parseInt(e.target.value) })} className="w-full bg-slate-900/50 border border-white/10 rounded-2xl px-5 py-4 text-[10px] font-black uppercase text-purple-500 tracking-widest appearance-none">
                                <option value="0">PLANIFIÉ (P)</option>
                                <option value="1">PRÊT (R)</option>
                            </select>
                        </div>
                        <div className="md:col-span-2 space-y-2">
                            <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">Commentaire</label>
                            <input
                                type="text"
                                value={newHandling.comment || ''}
                                onChange={e => setNewHandling({ ...newHandling, comment: e.target.value })}
                                className="w-full bg-slate-900/50 border border-white/10 rounded-2xl px-5 py-4 text-white text-sm italic"
                                placeholder="Observations..."
                            />
                        </div>
                    </div>
                </div>
                <div className="p-6 md:p-8 border-t border-white/5 bg-slate-900/30 flex justify-end gap-4">
                    <button onClick={onClose} className="px-6 py-3 text-[10px] font-black text-slate-500 uppercase">Annuler</button>
                    <button onClick={handleSaveHandling} className="px-8 py-4 bg-purple-600 hover:bg-purple-500 text-white font-black rounded-2xl uppercase tracking-widest text-xs shadow-xl shadow-purple-900/40">Ajouter</button>
                </div>
            </div>
        </div>
    );
};

export const QuickAddPermitModal: React.FC<BaseModalProps> = ({ isOpen, onClose, task, onSave, suggestions }) => {
    const [newPermit, setNewPermit] = useState<Partial<PermitRecord>>({
        OT: String(task.OT || ''),
        permitName: '',
        readiness: 0
    });

    if (!isOpen) return null;

    const handleSavePermit = () => {
        if (!newPermit.permitName?.trim()) return;
        onSave({
            id: Date.now().toString(),
            OT: String(newPermit.OT || '').trim(),
            permitName: newPermit.permitName.trim(),
            readiness: newPermit.readiness ?? 0
        });
        onClose();
    };

    return (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-[500] p-4 md:p-6 animate-in fade-in duration-300">
            <div className="bg-slate-950 border border-white/5 rounded-[2rem] md:rounded-[3rem] w-full max-w-lg shadow-2xl animate-in zoom-in-95 duration-500 overflow-hidden flex flex-col max-h-[90vh]">
                <div className="p-6 md:p-8 border-b border-white/5 bg-slate-900/50 flex justify-between items-center bg-sky-600/10">
                    <h2 className="text-lg md:text-xl font-black text-white uppercase italic tracking-tight">Ajouter Permis</h2>
                    <button onClick={onClose} className="text-slate-500 hover:text-white"><Plus className="w-8 h-8 rotate-45" /></button>
                </div>
                <div className="p-6 md:p-8 overflow-y-auto custom-scrollbar flex-1 bg-black/20 text-white">
                    <div className="space-y-6">
                        <div className="space-y-2">
                            <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">OT</label>
                            <input type="text" value={newPermit.OT} disabled className="w-full bg-slate-900/50 border border-white/10 rounded-2xl px-5 py-4 text-slate-500 text-sm cursor-not-allowed" />
                        </div>
                        <div className="space-y-2">
                            <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">Permit Name</label>
                            <input type="text" list="quick-permit-names" value={newPermit.permitName} onChange={e => setNewPermit({ ...newPermit, permitName: e.target.value })} placeholder="Ex: Permis Feu, LOTO, Radiographie..." className="w-full bg-slate-900/50 border border-white/10 rounded-2xl px-5 py-4 text-white text-sm" />
                            <datalist id="quick-permit-names">{(suggestions?.permitNames || []).map(v => <option key={v} value={v} />)}</datalist>
                        </div>
                        <div className="space-y-2">
                            <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">Readiness</label>
                            <select value={newPermit.readiness} onChange={e => setNewPermit({ ...newPermit, readiness: parseInt(e.target.value) })} className="w-full bg-slate-900/50 border border-white/10 rounded-2xl px-5 py-4 text-[10px] font-black uppercase text-sky-500 tracking-widest appearance-none">
                                <option value="0">EN ATTENTE (P)</option>
                                <option value="1">VALIDÉ (R)</option>
                            </select>
                        </div>
                    </div>
                </div>
                <div className="p-6 md:p-8 border-t border-white/5 bg-slate-900/30 flex justify-end gap-4">
                    <button onClick={onClose} className="px-6 py-3 text-[10px] font-black text-slate-500 uppercase">Annuler</button>
                    <button onClick={handleSavePermit} className="px-8 py-4 bg-sky-600 hover:bg-sky-500 text-white font-black rounded-2xl uppercase tracking-widest text-xs shadow-xl shadow-sky-900/40">Ajouter</button>
                </div>
            </div>
        </div>
    );
};
