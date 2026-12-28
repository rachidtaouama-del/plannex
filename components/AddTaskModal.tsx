import React, { useState, useMemo, useEffect, useRef } from 'react';
import type { SchedulingTaskData, CostHubEntry } from '../types';
import { TaskSelector } from './TaskSelector';
import { XCircle, PenTool, Activity, CheckCircle } from 'lucide-react';

interface CreatableSearchableSelectProps {
    label: string;
    name: string;
    value: string;
    onChange: (name: string, value: string) => void;
    options: string[];
    placeholder?: string;
    className?: string;
}

const CreatableSearchableSelect: React.FC<CreatableSearchableSelectProps> = ({ label, name, value, onChange, options, placeholder, className }) => {
    const [showOptions, setShowOptions] = useState(false);
    const wrapperRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        function handleClickOutside(event: MouseEvent) {
            if (wrapperRef.current && !wrapperRef.current.contains(event.target as Node)) {
                setShowOptions(false);
            }
        }
        document.addEventListener("mousedown", handleClickOutside);
        return () => document.removeEventListener("mousedown", handleClickOutside);
    }, [wrapperRef]);

    const filteredOptions = useMemo(() => {
        if (!value) return options;
        return options.filter(option =>
            option.toLowerCase().includes(value.toLowerCase())
        );
    }, [options, value]);

    const handleSelectOption = (option: string) => {
        onChange(name, option);
        setShowOptions(false);
    };

    return (
        <div ref={wrapperRef} className={`relative group ${className}`}>
            <label htmlFor={name} className="block text-[10px] font-black text-slate-500 uppercase tracking-widest mb-1.5 ml-1 group-focus-within:text-blue-400 transition-colors">
                {label}
            </label>
            <div className="relative">
                <input
                    type="text"
                    id={name}
                    name={name}
                    value={value}
                    onChange={e => onChange(name, e.target.value)}
                    onFocus={() => setShowOptions(true)}
                    placeholder={placeholder}
                    className="w-full bg-slate-900/50 border border-white/10 rounded-xl px-4 py-2.5 text-white placeholder:text-slate-600 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500/50 transition-all text-sm shadow-inner"
                    autoComplete="off"
                />
                <div className="absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none opacity-40">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3"><path d="M6 9l6 6 6-6" /></svg>
                </div>
            </div>
            {showOptions && (
                <div className="absolute top-full mt-2 w-full bg-slate-900 border border-white/10 rounded-xl shadow-2xl z-[80] max-h-48 overflow-y-auto custom-scrollbar backdrop-blur-xl animate-in fade-in zoom-in-95 duration-200">
                    {filteredOptions.length > 0 ? (
                        filteredOptions.map(option => (
                            <div
                                key={option}
                                onClick={() => handleSelectOption(option)}
                                className="px-4 py-2.5 hover:bg-white/5 cursor-pointer text-slate-300 hover:text-white text-sm transition-colors border-b border-white/5 last:border-0"
                            >
                                {option}
                            </div>
                        ))
                    ) : (
                        <div className="px-4 py-3 text-slate-500 text-xs italic">Aucune option. Tapez pour créer...</div>
                    )}
                </div>
            )}
        </div>
    );
};

interface AddTaskModalProps {
    isOpen: boolean;
    onClose: () => void;
    onSave: (
        newTasks: Omit<SchedulingTaskData, 'id' | 'isScheduled' | 'START DATE' | 'END DATE' | 'TYPE D\'EQUIPE' | 'EQUIPE NUMBER' | 'MAX HOUR' | 'isKeyEvent' | 'predecessor'>[],
        insertAfterId: number | null
    ) => void;
    allTasks: SchedulingTaskData[];
    costData?: any[];
    costHubEntries?: CostHubEntry[]; // New prop for Cost Hub lookups
}

const initialFormState: Partial<SchedulingTaskData> = {
    'GLOBAL TASKS': '',
    'Nom Equipement': '',
    'FAMILLE': '',
    'DISCIPLINE': '',
    'ZONE': '',
    'DUREE': 0.5,
    'EFFECTIF': 1,
    'Heures-Homme': 0.5,
    'AVIS': 'NA',
    'OT': 'NA',
    'COMMENTAIRE HSE': 0,
    'Type de Maintenance': 'PREVENTIVE',
    'COMPANY': '',
    'Unite': '',
    'QT': 0,
    'Prix U': 0,
    'Additional Cost': 0,
    'Latitude': undefined,
    'Longitude': undefined,
};

export const AddTaskModal: React.FC<AddTaskModalProps> = ({ isOpen, onClose, onSave, allTasks }) => {
    const [formData, setFormData] = useState<Partial<SchedulingTaskData>>(initialFormState);
    const [mode, setMode] = useState<'single' | 'multi'>('single');
    const [multiDisciplineData, setMultiDisciplineData] = useState<{ id: string; discipline: string; effectif: number }[]>([]);
    const [insertAfterId, setInsertAfterId] = useState<number | null>(null);
    const [alertConfig, setAlertConfig] = useState<{ isOpen: boolean; title: string; message: string }>({
        isOpen: false,
        title: '',
        message: ''
    });

    useEffect(() => {
        if (isOpen) {
            setFormData(initialFormState);
            setMode('single');
            setMultiDisciplineData([]);
            setInsertAfterId(null);
            setAlertConfig({ isOpen: false, title: '', message: '' });
        }
    }, [isOpen]);

    useEffect(() => {
        if (mode === 'single') {
            const duration = formData['DUREE'] || 0;
            const manpower = formData['EFFECTIF'] || 1;
            setFormData(prev => ({
                ...prev,
                'Heures-Homme': parseFloat((duration * manpower).toFixed(2))
            }));
        }
    }, [formData['DUREE'], formData['EFFECTIF'], mode]);

    const { families, disciplines, equipments, companies, zones } = useMemo(() => ({
        families: [...new Set(allTasks.map(t => t.FAMILLE).filter(Boolean))].sort(),
        disciplines: [...new Set(allTasks.map(t => t.DISCIPLINE).filter(Boolean))].sort(),
        equipments: [...new Set(allTasks.map(t => t['Nom Equipement']).filter(Boolean))].sort(),
        companies: [...new Set(allTasks.map(t => t.COMPANY).filter(Boolean))].sort(),
        zones: [...new Set(allTasks.map(t => t.ZONE).filter(Boolean))].sort(),
    }), [allTasks]);

    if (!isOpen) return null;

    const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
        const { name, value, type } = e.target;
        let processedValue: string | number = value;

        const numericSelects = [
            'COMMENTAIRE HSE', 'QT', 'Prix U', 'Additional Cost'
        ];

        if (name === 'Latitude' || name === 'Longitude') {
            processedValue = value === '' ? (undefined as any) : Number(value);
        } else if (type === 'number' || numericSelects.includes(name)) {
            processedValue = Number(value);
            if (isNaN(processedValue as number)) processedValue = 0;
        }

        setFormData(prev => {
            const newData = {
                ...prev,
                [name]: processedValue,
            };

            if (name === 'DUREE' || name === 'EFFECTIF') {
                const duration = name === 'DUREE' ? (processedValue as number) : (prev.DUREE || 0);
                const manpower = name === 'EFFECTIF' ? (processedValue as number) : (prev.EFFECTIF || 0);
                newData['Heures-Homme'] = parseFloat((duration * manpower).toFixed(2));
            }

            return newData;
        });
    };

    const handleSelectChange = (name: string, value: string) => {
        setFormData(prev => ({ ...prev, [name]: value }));
    };

    const addDiscipline = () => {
        setMultiDisciplineData(prev => [...prev, { id: crypto.randomUUID(), discipline: '', effectif: 1 }]);
    };

    const updateDiscipline = (id: string, field: 'discipline' | 'effectif', value: string | number) => {
        setMultiDisciplineData(prev => prev.map(item => item.id === id ? { ...item, [field]: value } : item));
    };

    const removeDiscipline = (id: string) => {
        setMultiDisciplineData(prev => prev.filter(item => item.id !== id));
    };

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();

        const newTasks: Omit<SchedulingTaskData, 'id' | 'isScheduled' | 'START DATE' | 'END DATE' | 'TYPE D\'EQUIPE' | 'EQUIPE NUMBER' | 'MAX HOUR' | 'isKeyEvent' | 'predecessor'>[] = [];

        const qty = Number(formData['QT']) || 0;
        const priceU = Number(formData['Prix U']) || 0;
        const addCost = Number(formData['Additional Cost']) || 0;
        const directCost = (qty * priceU) + addCost;

        const baseTaskData = {
            'GLOBAL TASKS': formData['GLOBAL TASKS'] || '',
            'Nom Equipement': formData['Nom Equipement'] || '',
            'FAMILLE': formData['FAMILLE'] || '',
            'Type de Maintenance': formData['Type de Maintenance'] || 'PREVENTIVE',
            'DUREE': formData['DUREE'] || 0,
            'AVIS': formData['AVIS'] || 'NA',
            'OT': formData['OT'] || 'NA',
            'COMMENTAIRE HSE': formData['COMMENTAIRE HSE'] || 0,
            'ZONE': formData['ZONE'] || '',
            'COMPANY': formData['COMPANY'] || '',
            'Unite': formData['Unite'] || '',
            'QT': qty,
            'Prix U': priceU,
            'Additional Cost': addCost,
            'DATA_COST': directCost,
            'TOTAL_COST': directCost,
            'Latitude': formData['Latitude'] !== undefined && formData['Latitude'] !== null && String(formData['Latitude']) !== '' ? Number(formData['Latitude']) : undefined,
            'Longitude': formData['Longitude'] !== undefined && formData['Longitude'] !== null && String(formData['Longitude']) !== '' ? Number(formData['Longitude']) : undefined,
        };

        if (mode === 'single') {
            const discipline = formData['DISCIPLINE'] || '';
            const effectif = formData['EFFECTIF'] || 1;
            if (!discipline) {
                setAlertConfig({
                    isOpen: true,
                    title: 'Discipline Manquante',
                    message: 'Veuillez sélectionner une discipline pour cette tâche.'
                });
                return;
            }
            newTasks.push({
                ...baseTaskData,
                DISCIPLINE: discipline,
                EFFECTIF: effectif,
                'Heures-Homme': (baseTaskData.DUREE * effectif),
            });
        } else {
            if (multiDisciplineData.length === 0 || multiDisciplineData.some(d => !d.discipline)) {
                setAlertConfig({
                    isOpen: true,
                    title: 'Configuration Multi-Disciplines',
                    message: 'Veuillez ajouter au moins une discipline et renseigner tous les champs.'
                });
                return;
            }
            const multiDisciplineId = crypto.randomUUID();
            multiDisciplineData.forEach(item => {
                newTasks.push({
                    ...baseTaskData,
                    DISCIPLINE: item.discipline,
                    EFFECTIF: item.effectif,
                    'Heures-Homme': (baseTaskData.DUREE * item.effectif),
                    multiDisciplineId: multiDisciplineId,
                });
            });
        }

        onSave(newTasks as any[], insertAfterId);
        onClose();
    };

    const computedHH =
        mode === 'single'
            ? parseFloat(((Number(formData.DUREE) || 0) * (Number(formData.EFFECTIF) || 0)).toFixed(2))
            : parseFloat(
                  multiDisciplineData.reduce((sum, d) => sum + (Number(formData.DUREE) || 0) * (d.effectif || 0), 0).toFixed(2)
              );
    const computedCost =
        (Number(formData['QT']) || 0) * (Number(formData['Prix U']) || 0) + (Number(formData['Additional Cost']) || 0);

    return (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex justify-center items-center z-[150] p-3 sm:p-4 overflow-y-auto">
            <div className="bg-[#070e20] rounded-3xl shadow-2xl w-full max-w-5xl border border-white/10 my-auto flex flex-col max-h-[94vh] overflow-hidden">
                <div className="h-1 w-full bg-gradient-to-r from-emerald-500 via-cyan-400 to-blue-500 shrink-0" />

                <header className="flex flex-wrap justify-between items-center gap-3 px-6 py-3.5 bg-[#0a1226] border-b border-white/[0.07] shrink-0">
                    <div className="flex items-center gap-3">
                        <span className="w-8 h-8 rounded-xl bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 flex items-center justify-center font-black text-base">
                            +
                        </span>
                        <div>
                            <h2 className="text-base sm:text-lg font-black text-white tracking-tight">
                                Ajouter une Nouvelle Tâche
                            </h2>
                            <p className="text-[10px] text-slate-400 font-semibold">
                                Création rapide — synchronisée avec Ordonnancement, Base de Données &amp; Coûts
                            </p>
                        </div>
                    </div>

                    <div className="flex items-center gap-2.5">
                        <div className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30">
                            <span className="text-[9px] font-black uppercase text-emerald-400">Charge</span>
                            <span className="text-xs font-mono font-black text-emerald-200">{computedHH} H-H</span>
                        </div>
                        <div className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-xl bg-amber-500/10 border border-amber-500/30">
                            <span className="text-[9px] font-black uppercase text-amber-400">Coût</span>
                            <span className="text-xs font-mono font-black text-amber-200">
                                {new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(computedCost)} MAD
                            </span>
                        </div>
                        <button
                            type="button"
                            onClick={onClose}
                            className="w-8 h-8 flex items-center justify-center rounded-xl bg-white/5 text-slate-400 hover:text-white hover:bg-white/10 transition-all"
                        >
                            <XCircle className="w-5 h-5" />
                        </button>
                    </div>
                </header>

                <form id="add-task-form" onSubmit={handleSubmit} className="p-5 overflow-y-auto flex-1 custom-scrollbar">
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                        {/* ── COLONNE GAUCHE : IDENTIFICATION, ACTIF & TARIFICATION ── */}
                        <div className="lg:col-span-7 space-y-4">
                            <div className="rounded-2xl bg-[#0b1327] border border-white/[0.07] p-4 space-y-3.5">
                                <div>
                                    <label className="block text-[10px] font-black text-slate-400 uppercase tracking-wider mb-1.5">
                                        Libellé de l&apos;intervention <span className="text-red-400">*</span>
                                    </label>
                                    <textarea
                                        name="GLOBAL TASKS"
                                        value={formData['GLOBAL TASKS']}
                                        onChange={handleChange}
                                        required
                                        rows={2}
                                        placeholder="Ex : Inspection et remplacement des joints de dilatation du four..."
                                        className="w-full bg-[#050a16] border border-white/10 rounded-xl px-3.5 py-2.5 text-white focus:outline-none focus:border-emerald-500/60 transition-all text-sm font-bold resize-none"
                                    />
                                </div>

                                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                                    <CreatableSearchableSelect label="Équipement" name="Nom Equipement" value={formData['Nom Equipement'] || ''} onChange={handleSelectChange} options={equipments} />
                                    <CreatableSearchableSelect label="Famille" name="FAMILLE" value={formData['FAMILLE'] || ''} onChange={handleSelectChange} options={families} />
                                    <CreatableSearchableSelect label="Zone" name="ZONE" value={formData['ZONE'] || ''} onChange={handleSelectChange} options={zones} />
                                </div>

                                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
                                    <div>
                                        <label className="block text-[10px] font-black text-slate-400 uppercase tracking-wider mb-1">N° Avis</label>
                                        <input type="text" name="AVIS" value={formData['AVIS']} onChange={handleChange} placeholder="AVIS" className="w-full bg-[#050a16] border border-white/10 rounded-xl px-3 py-2 text-xs text-white font-mono focus:outline-none focus:border-emerald-500/50" />
                                    </div>
                                    <div>
                                        <label className="block text-[10px] font-black text-slate-400 uppercase tracking-wider mb-1">N° OT</label>
                                        <input type="text" name="OT" value={formData['OT']} onChange={handleChange} placeholder="OT" className="w-full bg-[#050a16] border border-white/10 rounded-xl px-3 py-2 text-xs text-white font-mono focus:outline-none focus:border-emerald-500/50" />
                                    </div>
                                    <div>
                                        <label className="block text-[10px] font-black text-slate-400 uppercase tracking-wider mb-1">Maintenance</label>
                                        <select name="Type de Maintenance" value={formData['Type de Maintenance']} onChange={handleChange} className="w-full bg-[#050a16] border border-white/10 rounded-xl px-2.5 py-2 text-xs font-bold text-white outline-none cursor-pointer">
                                            <option value="PREVENTIVE">PRÉVENTIVE</option>
                                            <option value="CORRECTIVE">CORRECTIVE</option>
                                            <option value="AMELIORATIVE">AMÉLIORATIVE</option>
                                        </select>
                                    </div>
                                    <div>
                                        <label className="block text-[10px] font-black text-slate-400 uppercase tracking-wider mb-1">Haut Risque HSE</label>
                                        <button
                                            type="button"
                                            onClick={() =>
                                                setFormData(prev => ({
                                                    ...prev,
                                                    'COMMENTAIRE HSE': Number(prev['COMMENTAIRE HSE']) === 1 ? 0 : 1,
                                                }))
                                            }
                                            className={`w-full py-2 px-2.5 rounded-xl text-xs font-black border transition-all ${
                                                Number(formData['COMMENTAIRE HSE']) === 1
                                                    ? 'bg-red-500/20 border-red-500/50 text-red-300'
                                                    : 'bg-[#050a16] border-white/10 text-slate-400 hover:text-white'
                                            }`}
                                        >
                                            {Number(formData['COMMENTAIRE HSE']) === 1 ? '🔴 OUI (THR)' : '⚪ NON'}
                                        </button>
                                    </div>
                                </div>
                            </div>

                            {/* Tarification & GPS */}
                            <div className="rounded-2xl bg-[#0b1327] border border-white/[0.07] p-4 space-y-3">
                                <div className="flex items-center justify-between">
                                    <div className="flex items-center gap-2">
                                        <Activity className="w-4 h-4 text-emerald-400" />
                                        <h3 className="text-[11px] font-black text-white uppercase tracking-wider">
                                            Prestataire, Tarification &amp; Localisation GPS
                                        </h3>
                                    </div>
                                    <span className="text-[11px] font-mono font-black text-emerald-300">
                                        Total : {new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 0 }).format(computedCost)} MAD
                                    </span>
                                </div>

                                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                                    <div className="col-span-2 sm:col-span-2">
                                        <CreatableSearchableSelect label="Prestataire" name="COMPANY" value={formData['COMPANY'] || ''} onChange={handleSelectChange} options={companies} />
                                    </div>
                                    <div>
                                        <label className="block text-[10px] font-black text-slate-400 uppercase tracking-wider mb-1">Unité</label>
                                        <input type="text" name="Unite" value={formData['Unite'] || ''} onChange={handleChange} placeholder="H, U, Fft" className="w-full bg-[#050a16] border border-white/10 rounded-xl px-2.5 py-2 text-xs text-white" />
                                    </div>
                                    <div>
                                        <label className="block text-[10px] font-black text-slate-400 uppercase tracking-wider mb-1">Quantité</label>
                                        <input type="number" name="QT" value={formData['QT'] ?? 0} onChange={handleChange} className="w-full bg-[#050a16] border border-white/10 rounded-xl px-2.5 py-2 text-xs text-white font-mono" />
                                    </div>
                                    <div>
                                        <label className="block text-[10px] font-black text-slate-400 uppercase tracking-wider mb-1">Prix Unit.</label>
                                        <input type="number" name="Prix U" value={formData['Prix U'] ?? 0} onChange={handleChange} className="w-full bg-[#050a16] border border-white/10 rounded-xl px-2.5 py-2 text-xs text-white font-mono" />
                                    </div>
                                </div>

                                <div className="grid grid-cols-3 gap-2.5 pt-1">
                                    <div>
                                        <label className="block text-[10px] font-black text-slate-400 uppercase tracking-wider mb-1">Coût Additionnel</label>
                                        <input type="number" name="Additional Cost" value={formData['Additional Cost'] ?? 0} onChange={handleChange} className="w-full bg-[#050a16] border border-white/10 rounded-xl px-2.5 py-2 text-xs text-white font-mono" />
                                    </div>
                                    <div>
                                        <label className="block text-[10px] font-black text-slate-400 uppercase tracking-wider mb-1">Latitude GPS</label>
                                        <input type="number" step="any" name="Latitude" value={formData['Latitude'] ?? ''} onChange={handleChange} placeholder="33.1234" className="w-full bg-[#050a16] border border-white/10 rounded-xl px-2.5 py-2 text-xs text-white font-mono" />
                                    </div>
                                    <div>
                                        <label className="block text-[10px] font-black text-slate-400 uppercase tracking-wider mb-1">Longitude GPS</label>
                                        <input type="number" step="any" name="Longitude" value={formData['Longitude'] ?? ''} onChange={handleChange} placeholder="-8.1234" className="w-full bg-[#050a16] border border-white/10 rounded-xl px-2.5 py-2 text-xs text-white font-mono" />
                                    </div>
                                </div>
                            </div>
                        </div>

                        {/* ── COLONNE DROITE : DURÉE, RESSOURCES & POSITIONNEMENT ── */}
                        <div className="lg:col-span-5 space-y-4">
                            <div className="rounded-2xl bg-[#0b1327] border border-white/[0.07] p-4 space-y-3.5">
                                <h3 className="text-[11px] font-black text-emerald-300 uppercase tracking-wider">
                                    Charge, Durée &amp; Ressources
                                </h3>

                                <div>
                                    <div className="flex items-center justify-between mb-1.5">
                                        <label className="text-[10px] font-black text-slate-400 uppercase tracking-wider">
                                            Durée (Heures) <span className="text-red-400">*</span>
                                        </label>
                                        <div className="flex items-center gap-1">
                                            {[4, 8, 12, 24, 48].map(h => (
                                                <button
                                                    key={h}
                                                    type="button"
                                                    onClick={() => setFormData(prev => ({ ...prev, DUREE: h }))}
                                                    className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-black border transition-all ${
                                                        Number(formData.DUREE) === h
                                                            ? 'bg-emerald-500 text-slate-950 border-emerald-400'
                                                            : 'bg-white/5 text-slate-300 border-white/10 hover:bg-white/10'
                                                    }`}
                                                >
                                                    {h}h
                                                </button>
                                            ))}
                                        </div>
                                    </div>
                                    <input
                                        type="number"
                                        step="0.5"
                                        name="DUREE"
                                        value={formData['DUREE']}
                                        onChange={handleChange}
                                        required
                                        className="w-full bg-[#050a16] border border-white/10 rounded-xl px-3.5 py-2 text-sm text-white font-mono font-black focus:outline-none focus:border-emerald-500/60"
                                    />
                                </div>

                                <div className="bg-[#050a16] p-1 rounded-xl flex gap-1 border border-white/[0.07]">
                                    <button
                                        type="button"
                                        onClick={() => setMode('single')}
                                        className={`flex-1 py-2 rounded-lg text-[10px] font-black uppercase tracking-wider transition-all ${
                                            mode === 'single' ? 'bg-emerald-500 text-slate-950 shadow' : 'text-slate-400 hover:text-white'
                                        }`}
                                    >
                                        Discipline Unique
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setMode('multi')}
                                        className={`flex-1 py-2 rounded-lg text-[10px] font-black uppercase tracking-wider transition-all ${
                                            mode === 'multi' ? 'bg-emerald-500 text-slate-950 shadow' : 'text-slate-400 hover:text-white'
                                        }`}
                                    >
                                        Multi-Disciplines
                                    </button>
                                </div>

                                {mode === 'single' ? (
                                    <div className="grid grid-cols-3 gap-3">
                                        <div className="col-span-2">
                                            <CreatableSearchableSelect label="Discipline" name="DISCIPLINE" value={formData['DISCIPLINE'] || ''} onChange={handleSelectChange} options={disciplines} />
                                        </div>
                                        <div>
                                            <label className="block text-[10px] font-black text-slate-400 uppercase tracking-wider mb-1">Effectif</label>
                                            <input
                                                type="number"
                                                min={1}
                                                name="EFFECTIF"
                                                value={formData['EFFECTIF']}
                                                onChange={handleChange}
                                                className="w-full bg-[#050a16] border border-white/10 rounded-xl px-3 py-2 text-sm text-white font-mono font-black"
                                            />
                                        </div>
                                    </div>
                                ) : (
                                    <div className="space-y-2.5 max-h-[150px] overflow-y-auto pr-1 custom-scrollbar">
                                        {multiDisciplineData.map((item, idx) => (
                                            <div key={item.id} className="grid grid-cols-[1fr_64px_auto] gap-2 items-end">
                                                <CreatableSearchableSelect label={`Discipline ${idx + 1}`} name={`disc-${item.id}`} value={item.discipline} onChange={(_, v) => updateDiscipline(item.id, 'discipline', v)} options={disciplines} />
                                                <input type="number" min={1} value={item.effectif} onChange={e => updateDiscipline(item.id, 'effectif', parseInt(e.target.value) || 1)} className="bg-[#050a16] border border-white/10 rounded-xl px-2 py-2 text-white text-xs font-mono" />
                                                <button type="button" onClick={() => removeDiscipline(item.id)} className="p-2 text-red-400 hover:bg-red-500/10 rounded-lg transition-colors">
                                                    <XCircle size={14} />
                                                </button>
                                            </div>
                                        ))}
                                        <button type="button" onClick={addDiscipline} className="w-full py-2 rounded-xl border border-dashed border-white/15 text-slate-300 hover:text-white text-[10px] uppercase font-black">
                                            + Ajouter une discipline
                                        </button>
                                    </div>
                                )}

                                <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/25 px-4 py-2.5 flex items-center justify-between">
                                    <span className="text-[10px] font-black uppercase tracking-wider text-emerald-300">
                                        Charge Totale Calculée
                                    </span>
                                    <span className="text-base font-mono font-black text-emerald-200">{computedHH} H-H</span>
                                </div>
                            </div>

                            {/* Positionnement Séquentiel */}
                            <div className="relative z-20 rounded-2xl bg-[#0b1327] border border-blue-500/25 p-4 space-y-2.5 overflow-visible">
                                <div className="flex items-center gap-2">
                                    <PenTool className="w-3.5 h-3.5 text-blue-400" />
                                    <h3 className="text-[11px] font-black text-white uppercase tracking-wider">
                                        Positionnement dans le tableau
                                    </h3>
                                </div>
                                <TaskSelector
                                    tasks={allTasks}
                                    selectedIds={insertAfterId ? [insertAfterId] : []}
                                    onChange={(ids) => setInsertAfterId(ids.length > 0 ? ids[0] : null)}
                                    placeholder="Insérer à la fin du tableau..."
                                    singleSelection={true}
                                />
                            </div>
                        </div>
                    </div>
                </form>

                <footer className="px-6 py-3.5 flex justify-end gap-3 bg-[#0a1226] border-t border-white/[0.07] shrink-0">
                    <button
                        type="button"
                        onClick={onClose}
                        className="px-5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 hover:text-white font-bold text-xs transition-all"
                    >
                        Annuler
                    </button>
                    <button
                        form="add-task-form"
                        type="submit"
                        className="px-7 py-2 rounded-xl bg-gradient-to-r from-emerald-500 to-cyan-500 hover:from-emerald-400 hover:to-cyan-400 text-slate-950 font-black text-xs shadow-lg shadow-emerald-500/20 transition-all flex items-center gap-2"
                    >
                        <span>Enregistrer la Tâche</span>
                        <CheckCircle size={14} />
                    </button>
                </footer>
            </div>

            {alertConfig.isOpen && (
                <div className="fixed inset-0 bg-slate-950/90 flex items-center justify-center z-[180] p-4">
                    <div className="bg-slate-900 border border-white/10 rounded-3xl w-full max-w-sm overflow-hidden shadow-2xl">
                        <div className="h-1 w-full bg-amber-500" />
                        <div className="p-6 space-y-4 text-center">
                            <Activity className="w-10 h-10 text-amber-500 mx-auto" />
                            <h3 className="text-base font-black text-white uppercase">{alertConfig.title}</h3>
                            <p className="text-xs text-slate-400 font-medium">{alertConfig.message}</p>
                            <button
                                onClick={() => setAlertConfig(prev => ({ ...prev, isOpen: false }))}
                                className="w-full py-2.5 rounded-xl bg-white/5 hover:bg-white/10 text-white text-xs font-black uppercase tracking-wider transition-all border border-white/10"
                            >
                                Compris
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};