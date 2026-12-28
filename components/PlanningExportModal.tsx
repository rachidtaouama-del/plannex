
import React, { useState, useEffect, useMemo } from 'react';
import type { CalculationResults, AppParameters, ScheduledTask } from '../types';
import { exportPlanningToPDF } from '../services/planningPdfExportService';
import { ExportPreviewModal, PreviewData } from './ExportPreviewModal';

declare var JSZip: any;

interface PlanningExportModalProps {
    isOpen: boolean;
    onClose: () => void;
    results: CalculationResults;
    parameters: AppParameters;
    specialTasks: ScheduledTask[];
    title: string;
    setTitle: (title: string) => void;
    familyOrder: string[];
    setFamilyOrder: (order: string[]) => void;
}

const AVAILABLE_COLUMNS = [
    { key: 'action', label: 'Action', default: true },
    { key: 'ot', label: 'OT', default: true },
    { key: 'avis', label: 'Avis', default: false },
    { key: 'equipment', label: 'Équipement', default: true },
    { key: 'discipline', label: 'Discipline', default: true },
    { key: 'maintenanceType', label: 'Type Maint.', default: true },
    { key: 'startTime', label: 'Début', default: true },
    { key: 'endTime', label: 'Fin', default: true },
    { key: 'manpower', label: 'Pers.', default: true },
    { key: 'duration', label: 'Durée (h)', default: true },
    { key: 'manHours', label: 'Total H-H', default: true }
];

// Helper to get local date string YYYY-MM-DD to avoid UTC shift issues
const getLocalDateKey = (date: Date) => {
    const year = date.getFullYear();
    const month = (date.getMonth() + 1).toString().padStart(2, '0');
    const day = date.getDate().toString().padStart(2, '0');
    return `${year}-${month}-${day}`;
};

export const PlanningExportModal: React.FC<PlanningExportModalProps> = ({
    isOpen,
    onClose,
    results,
    parameters,
    specialTasks,
    title,
    setTitle,
    familyOrder,
    setFamilyOrder
}) => {
    const [isDownloading, setIsDownloading] = useState(false);
    const [isSharing, setIsSharing] = useState(false);
    const [orderInputs, setOrderInputs] = useState<Record<string, string>>({});
    const [localFamilyOrder, setLocalFamilyOrder] = useState<string[]>([]);
    const [searchTerm, setSearchTerm] = useState('');

    const [filterMode, setFilterMode] = useState<'all' | 'range' | 'daily'>('all');
    const [rangeStart, setRangeStart] = useState('');
    const [rangeEnd, setRangeEnd] = useState('');

    // Cycle Management
    const [cycleStartTime, setCycleStartTime] = useState('06:00');
    const [ignoreEmptyDays, setIgnoreEmptyDays] = useState(true);

    // Advanced Content Filters
    const [maintTypeFilter, setMaintTypeFilter] = useState<string>('all');
    const [disciplineFilter, setDisciplineFilter] = useState<string>('all');
    const [manpowerFilter, setManpowerFilter] = useState<string>('');

    // Export Options
    const [showChronology, setShowChronology] = useState(true);
    const [showSubtotals, setShowSubtotals] = useState(true);

    // Dashboard & Granular Options
    const [showDashboard, setShowDashboard] = useState(false); // Default: NO
    const [dashboardOptions, setDashboardOptions] = useState({
        kpis: true,
        charts: true, // Includes Manpower Chart
        hse: true,
        density: true,
        scope: true // Renamed conceptually to "Maintenance Distribution" but key stays for compatibility
    });

    const [selectedColumnKeys, setSelectedColumnKeys] = useState<string[]>(
        AVAILABLE_COLUMNS.filter(c => c.default).map(c => c.key)
    );

    const [isPreviewModalOpen, setIsPreviewModalOpen] = useState(false);
    const [previewData, setPreviewData] = useState<PreviewData | null>(null);

    useEffect(() => {
        if (isOpen) {
            if (Object.keys(orderInputs).length === 0) {
                setLocalFamilyOrder(familyOrder);
            }
            setSearchTerm('');
            setFilterMode('all');
            setIsPreviewModalOpen(false);
            setPreviewData(null);

            // Reset advanced filters
            setMaintTypeFilter('all');
            setDisciplineFilter('all');
            setManpowerFilter('');

            // Reset Dashboard Options
            setShowDashboard(false);
            setDashboardOptions({ kpis: true, charts: true, hse: true, density: true, scope: true });

            // Reset cycle defaults
            setCycleStartTime('06:00');
            setIgnoreEmptyDays(true);

            const start = new Date(parameters.shutdownStart);
            const end = new Date(parameters.shutdownEnd);
            const toDateTimeLocal = (date: Date) => {
                const tzoffset = date.getTimezoneOffset() * 60000;
                return new Date(date.getTime() - tzoffset).toISOString().slice(0, 16);
            };
            setRangeStart(toDateTimeLocal(start));
            setRangeEnd(toDateTimeLocal(end));
        }
    }, [isOpen, familyOrder, parameters]);

    const uniqueMaintenanceTypes = useMemo(() => {
        const types = new Set<string>();
        results.scheduledTasks.forEach(t => {
            if (t.maintenanceType) types.add(t.maintenanceType);
        });
        return Array.from(types).sort();
    }, [results.scheduledTasks]);

    const uniqueDisciplines = useMemo(() => {
        const discs = new Set<string>();
        results.scheduledTasks.forEach(t => {
            const disc = (t.discipline || (t.team ? t.team.split(' ')[0] : '') || '').trim();
            if (disc) discs.add(disc);
        });
        return Array.from(discs).sort();
    }, [results.scheduledTasks]);

    const nextAvailableNumber = useMemo(() => {
        const numbers = Object.values(orderInputs)
            .map(val => parseInt(val, 10))
            .filter(num => !isNaN(num));
        if (numbers.length === 0) return 1;
        return Math.max(...numbers) + 1;
    }, [orderInputs]);

    const liveStats = useMemo(() => {
        const scheduled = results.scheduledTasks || [];
        const totalHH = scheduled.reduce((s, t) => s + (t.manHours || t.duration * t.manpower || 0), 0);
        return {
            tasks: scheduled.length,
            hh: Math.round(totalHH),
            families: localFamilyOrder.length,
        };
    }, [results.scheduledTasks, localFamilyOrder.length]);

    if (!isOpen) return null;

    const handleOrderChange = (family: string, value: string) => {
        const newOrderInputs = { ...orderInputs, [family]: value.replace(/[^0-9]/g, '') };
        setOrderInputs(newOrderInputs);

        const sorted = [...localFamilyOrder].sort((a: string, b: string) => {
            const numA = newOrderInputs[a] ? parseInt(newOrderInputs[a], 10) : Infinity;
            const numB = newOrderInputs[b] ? parseInt(newOrderInputs[b], 10) : Infinity;
            if (numA !== Infinity && numB !== Infinity) {
                if (numA === numB) return a.localeCompare(b);
                return numA - numB;
            }
            if (numA !== Infinity) return -1;
            if (numB !== Infinity) return 1;
            return a.localeCompare(b);
        });

        setLocalFamilyOrder(sorted);
    };

    const handleResetOrder = () => {
        setOrderInputs({});
        setLocalFamilyOrder([...localFamilyOrder].sort((a, b) => a.localeCompare(b)));
    };

    const toggleDashboardOption = (key: keyof typeof dashboardOptions) => {
        setDashboardOptions(prev => ({ ...prev, [key]: !prev[key] }));
    };

    const applyContentFilters = (tasks: ScheduledTask[]): ScheduledTask[] => {
        return tasks.filter(t => {
            if (maintTypeFilter !== 'all') {
                if (t.maintenanceType !== maintTypeFilter) return false;
            }
            if (disciplineFilter !== 'all') {
                if (t.discipline !== disciplineFilter) return false;
            }
            if (manpowerFilter !== '') {
                const mp = parseInt(manpowerFilter, 10);
                if (!isNaN(mp) && t.manpower !== mp) return false;
            }
            return true;
        });
    };

    const getCycleOffsetMs = () => {
        const [hours, minutes] = cycleStartTime.split(':').map(Number);
        return (hours * 3600 * 1000) + (minutes * 60 * 1000);
    };

    const generatePreview = () => {
        const totalTasksInProject = results.scheduledTasks.length;
        let baseTasks = applyContentFilters(results.scheduledTasks);
        let finalTasks = baseTasks;
        let chartData: { label: string; value: number; color?: string; isOverloaded?: boolean }[] = [];
        let chartType: 'families' | 'days' = 'families';
        let warnings: string[] = [];
        let dailyResourceData: PreviewData['dailyResourceData'] = [];

        // Filter Logic
        if (filterMode === 'range') {
            const start = new Date(rangeStart).getTime();
            const end = new Date(rangeEnd).getTime();
            finalTasks = baseTasks.filter(t => t.startTime.getTime() < end && t.endTime.getTime() > start);
        } else if (filterMode === 'daily') {
            chartType = 'days';
        }

        if (finalTasks.length === 0) {
            warnings.push("Attention : Vos filtres actuels ne retournent aucun résultat.");
        }

        // Health Check Logic
        const healthStats = { missingDuration: 0, missingManpower: 0, outOfBounds: 0 };
        const shutdownEndTs = new Date(parameters.shutdownEnd).getTime();
        finalTasks.forEach(t => {
            if (t.duration <= 0) healthStats.missingDuration++;
            if (t.manpower <= 0) healthStats.missingManpower++;
            if (t.endTime.getTime() > shutdownEndTs) healthStats.outOfBounds++;
        });

        // Chart Data: Total Man-Hours per Discipline (Vertical Bar Chart)
        if (chartType === 'families') {
            const discManHours: Record<string, number> = {};
            finalTasks.forEach(t => {
                const disc = t.team.split(' ')[0] || 'Général';
                discManHours[disc] = (discManHours[disc] || 0) + t.manHours;
            });
            chartData = Object.entries(discManHours)
                .map(([label, value]) => ({ label, value, color: 'bg-indigo-500' }))
                .sort((a, b) => b.value - a.value); // Sort Descending
        } else {
            // Daily task count chart (existing logic for 'daily' mode preview)
            const counts: Record<string, number> = {};
            const cycleOffset = getCycleOffsetMs();
            const tasksToChart = filterMode === 'daily' ? baseTasks : finalTasks;

            tasksToChart.forEach(t => {
                const shiftedStart = new Date(t.startTime.getTime() - cycleOffset);
                const shiftedEnd = new Date(t.endTime.getTime() - cycleOffset);
                let current = new Date(shiftedStart);
                current.setHours(0, 0, 0, 0);
                while (current <= shiftedEnd) {
                    const dayKey = getLocalDateKey(current);
                    counts[dayKey] = (counts[dayKey] || 0) + 1;
                    current.setDate(current.getDate() + 1);
                }
            });
            chartData = Object.entries(counts)
                .sort((a, b) => a[0].localeCompare(b[0]))
                .map(([dateStr, value]) => ({
                    label: new Date(dateStr).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric' }),
                    value,
                    color: 'bg-blue-500',
                }));
        }

        // --- STACKED HISTOGRAM: SUM BY ACTIVE TEAMS, NOT TASKS ---
        const resourceUsage: Record<string, Record<string, number>> = {};
        const disciplines = new Set<string>();

        const start = new Date(parameters.shutdownStart); start.setHours(0, 0, 0, 0);
        const end = new Date(parameters.shutdownEnd); end.setHours(23, 59, 59, 999);
        const actualEnd = finalTasks.length > 0 ? new Date(Math.max(end.getTime(), ...finalTasks.map(t => t.endTime.getTime()))) : end;
        actualEnd.setHours(23, 59, 59, 999);

        for (let d = new Date(start); d <= actualEnd; d.setDate(d.getDate() + 1)) {
            resourceUsage[getLocalDateKey(d)] = {};
        }

        const activeTeamsPerDay: Record<string, Record<string, number>> = {};

        finalTasks.forEach(task => {
            const disc = task.team.split(' ')[0] || task.team;
            disciplines.add(disc);
            const teamName = task.team;

            let cursor = new Date(task.startTime);
            while (cursor < task.endTime) {
                const dayKey = getLocalDateKey(cursor);

                if (resourceUsage[dayKey]) {
                    if (!activeTeamsPerDay[dayKey]) activeTeamsPerDay[dayKey] = {};
                    const currentRecorded = activeTeamsPerDay[dayKey][teamName] || 0;
                    if (task.manpower > currentRecorded) {
                        activeTeamsPerDay[dayKey][teamName] = task.manpower;
                    }
                }
                cursor.setDate(cursor.getDate() + 1);
                cursor.setHours(0, 0, 0, 0);
            }
        });

        Object.entries(activeTeamsPerDay).forEach(([dayKey, teamsMap]) => {
            Object.entries(teamsMap).forEach(([teamName, count]) => {
                const disc = teamName.split(' ')[0] || teamName;
                resourceUsage[dayKey][disc] = (resourceUsage[dayKey][disc] || 0) + count;
            });
        });

        const colors = ['#3b82f6', '#10b981', '#f59e0b', '#8b5cf6', '#ef4444', '#06b6d4', '#ec4899', '#64748b'];
        const sortedDisciplines = Array.from(disciplines).sort();

        dailyResourceData = Object.entries(resourceUsage).map(([date, values]) => {
            return {
                date,
                disciplines: sortedDisciplines.map((disc, idx) => ({
                    name: disc,
                    value: values[disc] || 0,
                    color: colors[idx % colors.length]
                })).filter(d => d.value > 0)
            };
        }).sort((a, b) => a.date.localeCompare(b.date));


        // Maintenance Type Stats for Donut
        const maintCounts: Record<string, number> = {};
        finalTasks.forEach(t => {
            const type = t.maintenanceType?.toUpperCase() || 'AUTRES';
            maintCounts[type] = (maintCounts[type] || 0) + 1;
        });
        const total = finalTasks.length;

        const getColor = (type: string) => {
            if (type.includes('PREV') || type.includes('PRÉV')) return '#10b981';
            if (type.includes('CORR')) return '#f59e0b';
            if (type.includes('SYS')) return '#3b82f6';
            if (type.includes('MOD') || type.includes('NEUF')) return '#8b5cf6';
            return '#64748b';
        };

        const maintenanceStats = Object.entries(maintCounts).map(([label, count]) => ({
            label,
            count,
            percentage: total > 0 ? (count / total) * 100 : 0,
            color: getColor(label)
        })).sort((a, b) => b.count - a.count);


        const totalManHours = finalTasks.reduce((sum, t) => sum + t.manHours, 0);
        const uniqueFamilies = new Set(finalTasks.map(t => t.family)).size;
        const estPages = Math.ceil(finalTasks.length / 18) + uniqueFamilies + (showChronology ? 1 : 0) + (showDashboard ? 1 : 0);

        const data: PreviewData = {
            totalTasksInProject,
            totalTasks: finalTasks.length,
            totalManHours,
            familyCount: uniqueFamilies,
            estimatedPages: estPages,
            chartData,
            chartType,
            maintenanceStats,
            sampleTasks: finalTasks.slice(0, 5) as ScheduledTask[],
            warnings,
            healthStats,
            dailyResourceData
        };

        setPreviewData(data);
        setIsPreviewModalOpen(true);
    };


    const handleAction = async (actionType: 'download' | 'share') => {
        const finalOrder = localFamilyOrder;
        setFamilyOrder(finalOrder);

        const sortedSelectedColumns = AVAILABLE_COLUMNS
            .filter(col => selectedColumnKeys.includes(col.key))
            .map(col => ({ key: col.key, label: col.label }));

        const isDownload = actionType === 'download';
        if (isDownload) setIsDownloading(true); else setIsSharing(true);

        try {
            const contentFilters = {
                maintenanceType: maintTypeFilter !== 'all' ? [maintTypeFilter] : undefined,
                discipline: disciplineFilter !== 'all' ? [disciplineFilter] : undefined,
                manpower: manpowerFilter ? parseInt(manpowerFilter, 10) : undefined
            };

            const options = {
                showChronology,
                showSubtotals,
                showDashboard,
                dashboardOptions,
                selectedColumns: sortedSelectedColumns,
                contentFilters
            };

            if (filterMode === 'all') {
                const doc = await exportPlanningToPDF(results, parameters, title, finalOrder, specialTasks, null, options);
                if (isDownload) doc.save(`${title}.pdf`);
                else await shareDoc(doc, `${title}.pdf`);

            } else if (filterMode === 'range') {
                if (!rangeStart || !rangeEnd) {
                    alert("Veuillez sélectionner une plage de dates valide.");
                    return;
                }
                const filter = { start: new Date(rangeStart), end: new Date(rangeEnd) };
                const doc = await exportPlanningToPDF(results, parameters, title, finalOrder, specialTasks, filter, options);
                if (isDownload) doc.save(`${title}_Filtre.pdf`);
                else await shareDoc(doc, `${title}_Filtre.pdf`);

            } else if (filterMode === 'daily') {
                const filteredBaseTasks = applyContentFilters(results.scheduledTasks);

                if (filteredBaseTasks.length === 0) {
                    alert("Aucune tâche ne correspond à vos filtres.");
                    return;
                }

                const minStart = Math.min(...filteredBaseTasks.map(t => t.startTime.getTime()));
                const maxEnd = Math.max(...filteredBaseTasks.map(t => t.endTime.getTime()));

                const [cycleH, cycleM] = cycleStartTime.split(':').map(Number);

                let cursor = new Date(minStart);
                cursor.setHours(cycleH, cycleM, 0, 0);
                if (cursor.getTime() > minStart) {
                    cursor.setDate(cursor.getDate() - 1);
                }

                const filesToGenerate: { date: Date, filter: { start: Date, end: Date }, count: number }[] = [];

                while (cursor.getTime() < maxEnd) {
                    const shiftStart = new Date(cursor);
                    const shiftEnd = new Date(cursor);
                    shiftEnd.setDate(shiftEnd.getDate() + 1);

                    const tasksInShift = filteredBaseTasks.filter(t =>
                        t.startTime.getTime() < shiftEnd.getTime() && t.endTime.getTime() > shiftStart.getTime()
                    );

                    if (tasksInShift.length > 0 || !ignoreEmptyDays) {
                        filesToGenerate.push({
                            date: new Date(shiftStart),
                            filter: { start: shiftStart, end: shiftEnd },
                            count: tasksInShift.length
                        });
                    }
                    cursor.setDate(cursor.getDate() + 1);
                }

                if (filesToGenerate.length === 0) {
                    alert("Aucun fichier à générer avec les paramètres actuels.");
                    return;
                }

                if (isDownload) {
                    if (typeof JSZip === 'undefined') {
                        alert("La librairie de compression (JSZip) n'a pas pu être chargée. Veuillez vérifier votre connexion internet et réessayer.");
                        return;
                    }
                    if (filesToGenerate.length > 20) {
                        if (!window.confirm(`Vous allez compresser ${filesToGenerate.length} fichiers PDF dans une archive ZIP. Continuer ?`)) {
                            setIsDownloading(false);
                            return;
                        }
                    }

                    const zip = new JSZip();

                    for (const fileData of filesToGenerate) {
                        const y = fileData.date.getFullYear();
                        const m = (fileData.date.getMonth() + 1).toString().padStart(2, '0');
                        const d = fileData.date.getDate().toString().padStart(2, '0');
                        const dateStr = `${y}-${m}-${d}`;

                        const shiftTitle = `${title} - ${dateStr}`;
                        const doc = await exportPlanningToPDF(results, parameters, shiftTitle, finalOrder, specialTasks, fileData.filter, options);
                        const pdfBlob = doc.output('blob');
                        zip.file(`${title.replace(/[^a-z0-9]/gi, '_')}_${dateStr}.pdf`, pdfBlob);
                    }

                    const zipBlob = await zip.generateAsync({ type: "blob" });
                    const link = document.createElement('a');
                    link.href = URL.createObjectURL(zipBlob);
                    const zipFileName = `${title.replace(/[^a-z0-9]/gi, '_')}_Batch_${new Date().toISOString().split('T')[0]}.zip`;
                    link.download = zipFileName;
                    document.body.appendChild(link);
                    link.click();
                    document.body.removeChild(link);
                    URL.revokeObjectURL(link.href);

                } else { // Share
                    alert("Le partage de plusieurs fichiers en batch n'est pas supporté. Veuillez utiliser le téléchargement pour obtenir une archive ZIP.");
                }
            }
            if (actionType !== 'download') {
                onClose();
            }
        } finally {
            if (isDownload) setIsDownloading(false); else setIsSharing(false);
        }
    };

    const shareDoc = async (doc: any, fileName: string) => {
        const file = new File([doc.output('blob')], fileName, { type: 'application/pdf' });
        await shareFiles([file], title);
    };

    const shareFiles = async (files: File[], title: string) => {
        if (!navigator.share) {
            alert("La fonction de partage n'est pas supportée sur ce navigateur.");
            return;
        }
        try {
            if (navigator.canShare && navigator.canShare({ files })) {
                await navigator.share({ files, title: title });
            } else {
                alert("Le partage de fichiers n'est pas supporté.");
            }
        } catch (error) {
            if (error instanceof Error && error.name !== 'AbortError') console.error('Share error:', error);
        }
    };

    return (
        <>
            <ExportPreviewModal
                isOpen={isPreviewModalOpen}
                onClose={() => setIsPreviewModalOpen(false)}
                data={previewData}
                selectedColumns={AVAILABLE_COLUMNS.filter(col => selectedColumnKeys.includes(col.key))}
            />
            <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex justify-center items-center z-[130] p-3 sm:p-4">
                <div
                    className="bg-[#070e20] rounded-3xl shadow-2xl w-full max-w-5xl max-h-[94vh] border border-white/10 flex flex-col overflow-hidden"
                    onClick={e => e.stopPropagation()}
                >
                    <div className="h-1 w-full bg-gradient-to-r from-emerald-500 via-cyan-400 to-blue-500 shrink-0" />

                    {/* Compact 1-Line Obsidian Tactical Header */}
                    <header className="flex flex-wrap justify-between items-center gap-3 px-6 py-3.5 border-b border-white/[0.07] bg-[#0a1226] shrink-0">
                        <div className="flex items-center gap-3">
                            <div className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-500/35 text-emerald-400 flex items-center justify-center shrink-0">
                                <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="16" y1="13" x2="8" y2="13" /><line x1="16" y1="17" x2="8" y2="17" /></svg>
                            </div>
                            <div>
                                <h2 className="text-base sm:text-lg font-black text-white tracking-tight">
                                    Exporter le Planning par Famille
                                </h2>
                                <p className="text-[11px] text-slate-400 font-semibold">
                                    {liveStats.tasks} tâches · {liveStats.hh.toLocaleString('fr-FR')} H-H · {liveStats.families} famille(s) · Couverture Corporate Claire
                                </p>
                            </div>
                        </div>

                        <div className="flex items-center gap-2">
                            <button
                                type="button"
                                onClick={generatePreview}
                                className="px-3.5 py-2 rounded-xl bg-white/[0.05] hover:bg-white/10 border border-white/10 text-cyan-300 text-xs font-bold transition-all flex items-center gap-1.5"
                                title="Vérifier le contenu avant génération"
                            >
                                <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.4}><path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" /><path strokeLinecap="round" strokeLinejoin="round" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" /></svg>
                                <span className="hidden sm:inline">Aperçu</span>
                            </button>
                            <button
                                onClick={() => handleAction('share')}
                                disabled={isDownloading || isSharing || !navigator.share || filterMode === 'daily'}
                                className="px-3.5 py-2 rounded-xl bg-white/[0.05] hover:bg-white/10 border border-white/10 text-slate-200 text-xs font-bold transition-all disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1.5"
                            >
                                {isSharing ? <span className="w-3.5 h-3.5 rounded-full border-2 border-cyan-400 border-t-transparent animate-spin" /> : <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><circle cx="18" cy="5" r="3" /><circle cx="6" cy="12" r="3" /><circle cx="18" cy="19" r="3" /><line x1="8.59" y1="13.51" x2="15.42" y2="17.49" /><line x1="15.41" y1="6.51" x2="8.59" y2="10.49" /></svg>}
                                <span className="hidden sm:inline">Partager</span>
                            </button>
                            <button
                                onClick={() => handleAction('download')}
                                disabled={isDownloading || isSharing}
                                className="px-5 py-2 rounded-xl bg-gradient-to-r from-emerald-500 to-cyan-500 hover:from-emerald-400 hover:to-cyan-400 text-slate-950 font-black text-xs shadow-lg shadow-emerald-500/20 transition-all disabled:opacity-50 flex items-center gap-1.5"
                            >
                                {isDownloading ? <span className="w-3.5 h-3.5 rounded-full border-2 border-slate-950 border-t-transparent animate-spin" /> : <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" /></svg>}
                                <span>{filterMode === 'daily' ? 'Télécharger (.zip)' : 'Télécharger PDF'}</span>
                            </button>
                            <button
                                onClick={onClose}
                                className="w-8 h-8 rounded-xl bg-white/5 hover:bg-red-500/20 border border-white/10 text-slate-400 hover:text-red-300 flex items-center justify-center transition-all"
                                aria-label="Fermer"
                            >
                                ✕
                            </button>
                        </div>
                    </header>

                    {/* Compact 2-Column Body (Full Overview without excessive scrolling) */}
                    <main className="p-5 flex-1 overflow-y-auto custom-scrollbar">
                        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                            {/* LEFT (7 cols): Title, Period, Filters, Family Order */}
                            <div className="lg:col-span-7 space-y-4">
                                <div className="rounded-2xl bg-[#0b1327] border border-white/[0.07] p-4 space-y-3">
                                    <div>
                                        <label htmlFor="planning-title" className="block text-[10px] font-black text-slate-400 uppercase tracking-wider mb-1.5">
                                            Titre du Document
                                        </label>
                                        <input
                                            id="planning-title"
                                            type="text"
                                            value={title}
                                            onChange={(e) => setTitle(e.target.value)}
                                            className="w-full bg-[#050a16] border border-white/10 rounded-xl px-3.5 py-2 text-sm text-white font-bold focus:outline-none focus:border-emerald-500/60"
                                        />
                                    </div>

                                    <div>
                                        <label className="block text-[10px] font-black text-slate-400 uppercase tracking-wider mb-1.5">
                                            Période d&apos;Exportation
                                        </label>
                                        <div className="grid grid-cols-3 gap-2">
                                            {[
                                                { id: 'all' as const, label: 'Projet Complet', desc: 'Du début à la fin' },
                                                { id: 'range' as const, label: 'Plage Définie', desc: 'Fenêtre ciblée' },
                                                { id: 'daily' as const, label: 'Batch Quotidien', desc: 'Archive ZIP / jour' },
                                            ].map(m => (
                                                <button
                                                    key={m.id}
                                                    type="button"
                                                    onClick={() => setFilterMode(m.id)}
                                                    className={`p-2.5 rounded-xl border text-left transition-all ${
                                                        filterMode === m.id
                                                            ? 'bg-emerald-500/15 border-emerald-400/60 text-white'
                                                            : 'bg-[#050a16] border-white/10 text-slate-400 hover:text-white hover:border-white/20'
                                                    }`}
                                                >
                                                    <p className={`text-xs font-black ${filterMode === m.id ? 'text-emerald-300' : 'text-slate-200'}`}>
                                                        {m.label}
                                                    </p>
                                                    <p className="text-[10px] text-slate-500 mt-0.5">{m.desc}</p>
                                                </button>
                                            ))}
                                        </div>

                                        {filterMode === 'range' && (
                                            <div className="grid grid-cols-2 gap-3 mt-3 p-3 rounded-xl bg-[#050a16] border border-white/10">
                                                <div>
                                                    <label htmlFor="range-start" className="block text-[10px] font-bold text-slate-400 mb-1 uppercase">Début (Inclus)</label>
                                                    <input id="range-start" type="datetime-local" value={rangeStart} onChange={e => setRangeStart(e.target.value)} className="w-full bg-[#0b1327] border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white" />
                                                </div>
                                                <div>
                                                    <label htmlFor="range-end" className="block text-[10px] font-bold text-slate-400 mb-1 uppercase">Fin (Exclus)</label>
                                                    <input id="range-end" type="datetime-local" value={rangeEnd} onChange={e => setRangeEnd(e.target.value)} className="w-full bg-[#0b1327] border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-white" />
                                                </div>
                                            </div>
                                        )}

                                        {filterMode === 'daily' && (
                                            <div className="mt-3 p-3 rounded-xl bg-[#050a16] border border-white/10 flex flex-wrap items-center justify-between gap-3">
                                                <div className="flex items-center gap-2">
                                                    <label htmlFor="cycle-start" className="text-xs font-bold text-slate-300">Coupure poste :</label>
                                                    <input id="cycle-start" type="time" value={cycleStartTime} onChange={e => setCycleStartTime(e.target.value)} className="bg-[#0b1327] border border-white/10 rounded-lg px-2.5 py-1 text-xs text-emerald-400 font-mono font-bold" />
                                                </div>
                                                <label className="flex items-center gap-2 cursor-pointer text-xs text-slate-300 font-semibold">
                                                    <input type="checkbox" checked={ignoreEmptyDays} onChange={e => setIgnoreEmptyDays(e.target.checked)} className="accent-emerald-500 rounded" />
                                                    <span>Ignorer jours sans tâche</span>
                                                </label>
                                            </div>
                                        )}
                                    </div>

                                    {/* Content Filters */}
                                    <div className="grid grid-cols-3 gap-2.5 pt-1">
                                        <div>
                                            <label className="block text-[10px] font-black text-slate-400 uppercase tracking-wider mb-1">Discipline</label>
                                            <select value={disciplineFilter} onChange={e => setDisciplineFilter(e.target.value)} className="w-full bg-[#050a16] border border-white/10 rounded-xl text-xs px-2.5 py-2 text-slate-200 outline-none">
                                                <option value="all">Toutes disciplines</option>
                                                {uniqueDisciplines.map(d => <option key={d} value={d}>{d}</option>)}
                                            </select>
                                        </div>
                                        <div>
                                            <label className="block text-[10px] font-black text-slate-400 uppercase tracking-wider mb-1">Maintenance</label>
                                            <select value={maintTypeFilter} onChange={e => setMaintTypeFilter(e.target.value)} className="w-full bg-[#050a16] border border-white/10 rounded-xl text-xs px-2.5 py-2 text-slate-200 outline-none">
                                                <option value="all">Tous types</option>
                                                {uniqueMaintenanceTypes.map(t => <option key={t} value={t}>{t}</option>)}
                                            </select>
                                        </div>
                                        <div>
                                            <label className="block text-[10px] font-black text-slate-400 uppercase tracking-wider mb-1">Effectif requis</label>
                                            <input type="number" value={manpowerFilter} onChange={e => setManpowerFilter(e.target.value)} placeholder="Tous" className="w-full bg-[#050a16] border border-white/10 rounded-xl text-xs px-2.5 py-2 text-slate-200 outline-none placeholder:text-slate-600" />
                                        </div>
                                    </div>
                                </div>

                                {/* Ordre d'impression des familles (visible directly!) */}
                                <div className="rounded-2xl bg-[#0b1327] border border-white/[0.07] p-4 space-y-2.5">
                                    <div className="flex items-center justify-between gap-2">
                                        <span className="text-[10px] font-black text-slate-400 uppercase tracking-wider">
                                            Ordre d&apos;impression des Familles ({localFamilyOrder.length})
                                        </span>
                                        <div className="flex items-center gap-2">
                                            <input
                                                type="text"
                                                value={searchTerm}
                                                onChange={(e) => setSearchTerm(e.target.value)}
                                                placeholder="Filtrer..."
                                                className="bg-[#050a16] border border-white/10 rounded-lg px-2.5 py-1 text-[11px] text-slate-200 w-32 outline-none"
                                            />
                                            <button onClick={handleResetOrder} className="text-[10px] font-black text-red-400 hover:text-red-300 px-2 py-1 rounded-lg bg-red-500/10">
                                                Réinit.
                                            </button>
                                        </div>
                                    </div>
                                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-[120px] overflow-y-auto custom-scrollbar pr-1">
                                        {localFamilyOrder
                                            .filter(family => family.toLowerCase().includes(searchTerm.toLowerCase()))
                                            .map((family, i) => (
                                                <div key={family} className="flex items-center p-1.5 bg-[#050a16] border border-white/10 rounded-xl">
                                                    <input
                                                        type="text"
                                                        value={orderInputs[family] || ''}
                                                        onChange={(e) => handleOrderChange(family, e.target.value)}
                                                        className="w-8 text-center bg-[#0b1327] border border-white/10 rounded-lg px-1 py-0.5 mr-2 text-[11px] font-mono text-emerald-400 outline-none"
                                                        placeholder={String(i + 1)}
                                                    />
                                                    <span className="truncate text-[11px] font-bold text-slate-200" title={family}>{family}</span>
                                                </div>
                                            ))}
                                    </div>
                                </div>
                            </div>

                            {/* RIGHT (5 cols): Layout toggles & Columns */}
                            <div className="lg:col-span-5 space-y-4">
                                <div className="rounded-2xl bg-[#0b1327] border border-white/[0.07] p-4 space-y-2.5">
                                    <label className="block text-[10px] font-black text-slate-400 uppercase tracking-wider">
                                        Mise en page du Rapport
                                    </label>

                                    <div className="rounded-xl bg-[#050a16] p-3 border border-white/[0.07]">
                                        <label className="flex items-center justify-between cursor-pointer">
                                            <div>
                                                <span className="text-xs font-black text-white">Tableau de Bord Exécutif</span>
                                                <span className="block text-[10px] text-slate-400">Page KPIs &amp; graphiques en tête</span>
                                            </div>
                                            <div className={`relative inline-flex h-5 w-10 items-center rounded-full transition-colors ${showDashboard ? 'bg-emerald-500' : 'bg-slate-700'}`}>
                                                <input type="checkbox" className="sr-only" checked={showDashboard} onChange={e => setShowDashboard(e.target.checked)} />
                                                <span className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${showDashboard ? 'translate-x-5' : 'translate-x-1'}`} />
                                            </div>
                                        </label>
                                        {showDashboard && (
                                            <div className="mt-2.5 pt-2.5 border-t border-white/[0.07] grid grid-cols-2 gap-1.5">
                                                {[
                                                    { key: 'kpis' as const, label: 'Chiffres Clés' },
                                                    { key: 'charts' as const, label: 'Graphiques' },
                                                    { key: 'density' as const, label: 'Densité' },
                                                    { key: 'scope' as const, label: 'Répartition' }
                                                ].map(opt => (
                                                    <label key={opt.key} className="flex items-center gap-1.5 cursor-pointer text-[11px] text-slate-300">
                                                        <input type="checkbox" checked={dashboardOptions[opt.key]} onChange={() => toggleDashboardOption(opt.key)} className="accent-emerald-500 rounded" />
                                                        <span>{opt.label}</span>
                                                    </label>
                                                ))}
                                            </div>
                                        )}
                                    </div>

                                    <label className="flex items-center justify-between p-3 bg-[#050a16] rounded-xl border border-white/[0.07] cursor-pointer">
                                        <div>
                                            <span className="text-xs font-black text-white">Chronologie Maîtresse</span>
                                            <span className="block text-[10px] text-slate-400">Événements clés de l&apos;arrêt</span>
                                        </div>
                                        <div className={`relative inline-flex h-5 w-10 items-center rounded-full transition-colors ${showChronology ? 'bg-amber-500' : 'bg-slate-700'}`}>
                                            <input type="checkbox" className="sr-only" checked={showChronology} onChange={e => setShowChronology(e.target.checked)} />
                                            <span className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${showChronology ? 'translate-x-5' : 'translate-x-1'}`} />
                                        </div>
                                    </label>

                                    <label className="flex items-center justify-between p-3 bg-[#050a16] rounded-xl border border-white/[0.07] cursor-pointer">
                                        <div>
                                            <span className="text-xs font-black text-white">Sous-totaux par Groupe</span>
                                            <span className="block text-[10px] text-slate-400">Durée et H-H cumulés / famille</span>
                                        </div>
                                        <div className={`relative inline-flex h-5 w-10 items-center rounded-full transition-colors ${showSubtotals ? 'bg-emerald-500' : 'bg-slate-700'}`}>
                                            <input type="checkbox" className="sr-only" checked={showSubtotals} onChange={e => setShowSubtotals(e.target.checked)} />
                                            <span className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${showSubtotals ? 'translate-x-5' : 'translate-x-1'}`} />
                                        </div>
                                    </label>
                                </div>

                                <div className="rounded-2xl bg-[#0b1327] border border-white/[0.07] p-4">
                                    <div className="flex justify-between items-center mb-3">
                                        <label className="text-[10px] font-black text-slate-400 uppercase tracking-wider">Colonnes du Tableau</label>
                                        <span className="text-[10px] font-mono bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 px-2 py-0.5 rounded-md font-black">
                                            {selectedColumnKeys.length} sél.
                                        </span>
                                    </div>
                                    <div className="flex flex-wrap gap-1.5">
                                        {AVAILABLE_COLUMNS.map(col => {
                                            const isActive = selectedColumnKeys.includes(col.key);
                                            return (
                                                <button
                                                    key={col.key}
                                                    type="button"
                                                    onClick={() => {
                                                        setSelectedColumnKeys(prev => prev.includes(col.key) ? prev.filter(k => k !== col.key) : [...prev, col.key]);
                                                    }}
                                                    className={`px-2.5 py-1.5 text-[11px] font-bold rounded-lg border transition-all ${
                                                        isActive
                                                            ? 'bg-emerald-500/15 border-emerald-400/50 text-emerald-200'
                                                            : 'bg-[#050a16] border-white/10 text-slate-500 hover:text-slate-300'
                                                    }`}
                                                >
                                                    {col.label}
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>
                            </div>
                        </div>
                    </main>
                </div>
            </div>
        </>
    );
};
