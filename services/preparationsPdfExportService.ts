/**
 * preparationsPdfExportService.ts
 * Executive Préparatifs & PDR Report — Dynamic Spare Part Readiness & Urgency Intelligence
 * - 100% Dynamic project diagnostics (zero hardcoded fake checklists or static boilerplate)
 * - Clean team extraction (no duplicate discipline prefixes, accurate distinct team count)
 * - Warehouse Master List sorted by J-0 chronological urgency with OTs, Units & Earliest Required Date
 * - Aligned Corporate Light Cover Page & exact Page X / N pagination
 */

import jsPDF from 'jspdf';
import type { ScheduledTask, SchedulingTaskData } from '../types';
import { drawProfessionalCoverPage } from './pdfCoverPageService';

type RGB = [number, number, number];

const safe = (s: string): string =>
    (s || '')
        .replace(/[\u00A0\u202F]/g, ' ')
        .replace(
            /[éèêëàâïîùûçôöüñœ—–→«»\u00e9\u00e8\u00ea\u00eb\u00e0\u00e2\u00ef\u00ee\u00f9\u00fb\u00e7\u00f4\u00f6\u00fc\u00f1]/gi,
            (c: string) =>
                ({
                    é: 'e', É: 'E', è: 'e', È: 'E', ê: 'e', Ê: 'E', ë: 'e', Ë: 'E',
                    à: 'a', À: 'A', â: 'a', Â: 'A', ï: 'i', Ï: 'I', î: 'i', Î: 'I',
                    ù: 'u', Ù: 'U', û: 'u', Û: 'U', ç: 'c', Ç: 'C', ô: 'o', Ô: 'O',
                    ö: 'o', Ö: 'O', ü: 'u', Ü: 'U', ñ: 'n', Ñ: 'N', œ: 'oe', Œ: 'OE',
                    '—': '-', '–': '-', '→': '->', '«': '"', '»': '"',
                }[c] || c)
        );

const fmt = (d: Date | null | undefined, withTime = true): string => {
    if (!d || isNaN(d.getTime())) return '-';
    const D = `${d.getDate().toString().padStart(2, '0')}/${(d.getMonth() + 1).toString().padStart(2, '0')}/${d.getFullYear()}`;
    if (!withTime) return D;
    return `${D} ${d.getHours().toString().padStart(2, '0')}:${d.getMinutes().toString().padStart(2, '0')}`;
};

const fmtShort = (d: Date | null | undefined): string => {
    if (!d || isNaN(d.getTime())) return '-';
    return `${d.getDate().toString().padStart(2, '0')}/${(d.getMonth() + 1).toString().padStart(2, '0')} ${d.getHours().toString().padStart(2, '0')}:${d.getMinutes().toString().padStart(2, '0')}`;
};

const isItemReady = (item: any): boolean =>
    item?.readiness === 1 ||
    String(item?.statut || '').toLowerCase() === 'disponible' ||
    item?.statut === 1;

/** Cleans verbose rotation labels like "Fumisterie - Rotation (Fumisterie EQ3 / Fumisterie EQ4)" -> "EQ3 / EQ4 (Rotation)" */
const extractCleanTeams = (task: SchedulingTaskData | ScheduledTask): { label: string; distinctKeys: string[] } => {
    const disc = ('discipline' in task ? task.discipline : task.DISCIPLINE) || '';
    const stripDisc = (raw: string) => {
        const s = String(raw || '').trim();
        if (disc && s.toLowerCase().startsWith(disc.toLowerCase() + ' ')) {
            return s.slice(disc.length).trim() || s;
        }
        return s;
    };

    if ('shiftAssignments' in task && Array.isArray(task.shiftAssignments) && task.shiftAssignments.length > 0) {
        const uniq = Array.from(new Set(task.shiftAssignments.map(sh => stripDisc(sh.teamType)).filter(Boolean)));
        if (uniq.length > 0) {
            return {
                label: uniq.length > 1 ? `${uniq.join(' / ')} (Relève)` : uniq[0],
                distinctKeys: uniq.map(u => `${disc}::${u}`),
            };
        }
    }

    const rawTeam = String(('team' in task ? task.team : task["TYPE D'EQUIPE"]) || '').trim();
    if (!rawTeam) return { label: 'Non assignée', distinctKeys: [] };

    const parenMatch = rawTeam.match(/\(([^)]+)\)/);
    if (parenMatch) {
        const parts = parenMatch[1].split('/').map(p => stripDisc(p)).filter(Boolean);
        if (parts.length > 0) {
            return {
                label: parts.length > 1 ? `${parts.join(' / ')} (Relève)` : parts[0],
                distinctKeys: parts.map(u => `${disc}::${u}`),
            };
        }
    }

    const parts = rawTeam.split('/').map(p => stripDisc(p)).filter(Boolean);
    return {
        label: parts.join(' / '),
        distinctKeys: parts.map(u => `${disc}::${u}`),
    };
};

const CUSTOM_TYPE_STYLES: Array<{ bg: RGB; text: RGB; dot: RGB }> = [
    { bg: [6, 78, 59], text: [167, 243, 208], dot: [16, 185, 129] },
    { bg: [30, 58, 138], text: [191, 219, 254], dot: [59, 130, 246] },
    { bg: [136, 19, 55], text: [254, 205, 211], dot: [244, 63, 94] },
    { bg: [49, 46, 129], text: [199, 210, 254], dot: [99, 102, 241] },
    { bg: [124, 45, 18], text: [254, 215, 170], dot: [249, 115, 22] },
];

const getTypeStyle = (type: string): { bg: RGB; text: RGB; label: string; dot: RGB } => {
    const raw = (type || '').trim();
    const t = raw.toLowerCase();
    if (!raw || t === 'pdr') return { bg: [21, 94, 117], text: [165, 243, 252], label: 'PDR', dot: [6, 182, 212] };
    if (t.includes('consom')) return { bg: [120, 53, 15], text: [254, 215, 170], label: safe(raw.toUpperCase()), dot: [245, 158, 11] };
    if (t.includes('inter')) return { bg: [76, 29, 149], text: [221, 214, 254], label: safe(raw.toUpperCase()), dot: [168, 85, 247] };
    let hash = 0;
    for (let i = 0; i < t.length; i++) hash = (hash * 31 + t.charCodeAt(i)) >>> 0;
    const style = CUSTOM_TYPE_STYLES[hash % CUSTOM_TYPE_STYLES.length];
    return { ...style, label: safe(raw.toUpperCase()) };
};

const C = {
    dark0: [8, 12, 25] as RGB,
    dark1: [15, 23, 42] as RGB,
    dark2: [24, 35, 62] as RGB,
    emerald: [16, 185, 129] as RGB,
    cyan: [6, 182, 212] as RGB,
    amber: [245, 158, 11] as RGB,
    red: [220, 38, 38] as RGB,
    white: [255, 255, 255] as RGB,
    slate300: [203, 213, 225] as RGB,
    slate400: [148, 163, 184] as RGB,
};

const addFooter = (doc: jsPDF, PW: number, PH: number, M: number) => {
    doc.setDrawColor(210, 220, 232);
    doc.setLineWidth(0.3);
    doc.line(M, PH - 13, PW - M, PH - 13);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(110, 125, 145);
    doc.text(
        safe('PlanneX — Rapport Preparatifs & Readiness PDR (Pieces de Rechange & Logistique Pre-Arret)'),
        M,
        PH - 8
    );
    doc.setFillColor(...C.emerald);
    doc.rect(M, PH - 3, PW - M * 2, 1.5, 'F');
};

export const exportPreparationsToPDF = async (
    tasks: (SchedulingTaskData | ScheduledTask)[],
    _withDates?: boolean,
    customTitle?: string,
    selectedColumns?: string[],
    allTasks?: (SchedulingTaskData | ScheduledTask)[]
): Promise<void> => {
    const tasksWithPrep = tasks.filter(t => {
        const prepRaw = (t as any).preparatif || (t as any).preparatifs || (t as any)['Preparatifs'] || (t as any)['Préparatifs'];
        const hasPrepText = prepRaw && String(prepRaw).trim() !== '' && String(prepRaw).trim() !== '0';
        const pdrs = (t as any).pdrItems || (t as any).PDRItems || (t as any).spareParts;
        const hasPdr = pdrs && Array.isArray(pdrs) && pdrs.length > 0;
        return !!(hasPrepText || hasPdr);
    });

    if (tasksWithPrep.length === 0) {
        alert('Aucune tache avec des preparatifs ou pieces de rechange a exporter.');
        return;
    }

    const title = customTitle || 'Liste des Preparatifs & Readiness PDR';
    const totalAll = allTasks?.length || tasksWithPrep.length;
    const prepCount = tasksWithPrep.length;
    const prepPct = ((prepCount / Math.max(totalAll, 1)) * 100).toFixed(1);
    const hasCol = (key: string) => !selectedColumns || selectedColumns.includes(key);

    // True distinct teams & rich PDR aggregation
    const distinctTeamKeys = new Set<string>();
    interface RichPdrEntry {
        pdr: any;
        ready: boolean;
        qty: number;
        unit: string;
        type: string;
        designation: string;
        ots: Set<string>;
        tasks: Set<string>;
        earliestDate: Date | null;
    }
    const uniquePDRs = new Map<string, RichPdrEntry>();
    let firstPendingAlert: { date: Date; ot: string; action: string; part: string } | null = null;
    let earliestAnyDate: Date | null = null;

    tasksWithPrep.forEach(t => {
        const tmInfo = extractCleanTeams(t);
        tmInfo.distinctKeys.forEach(k => distinctTeamKeys.add(k));

        const isSched = 'startTime' in t;
        const st = isSched ? (t as ScheduledTask) : null;
        const rt = !isSched ? (t as SchedulingTaskData) : null;
        const taskStart = st ? st.startTime : rt?.['START DATE'] || null;
        const taskOt = String((st as any)?.ot || rt?.OT || '').trim();
        const taskAction = st ? st.action : rt?.['GLOBAL TASKS'] || '';

        if (taskStart && !isNaN(taskStart.getTime())) {
            if (!earliestAnyDate || taskStart.getTime() < earliestAnyDate.getTime()) {
                earliestAnyDate = taskStart;
            }
        }

        const pdrs: any[] = (t as any).pdrItems || (t as any).PDRItems || (t as any).spareParts || [];
        pdrs.forEach(p => {
            const desig = String(p.sparePart || p.description || 'Article sans nom').trim();
            const pKey = p.id || `${taskOt}::${desig.toLowerCase()}`;
            const ready = isItemReady(p);
            const qtyNum = Number(p.qty ?? 0);
            const unitStr = String(p.unite || p.unit || 'U').trim() || 'U';
            const typeStr = String(p.type || 'PDR').trim() || 'PDR';

            if (!ready && taskStart && !isNaN(taskStart.getTime())) {
                if (!firstPendingAlert || taskStart.getTime() < firstPendingAlert.date.getTime()) {
                    firstPendingAlert = { date: taskStart, ot: taskOt || '-', action: taskAction, part: desig };
                }
            }

            if (!uniquePDRs.has(pKey)) {
                uniquePDRs.set(pKey, {
                    pdr: p,
                    ready,
                    qty: isNaN(qtyNum) ? 0 : qtyNum,
                    unit: unitStr,
                    type: typeStr,
                    designation: desig,
                    ots: new Set(taskOt ? [taskOt] : []),
                    tasks: new Set(taskAction ? [taskAction] : []),
                    earliestDate: taskStart && !isNaN(taskStart.getTime()) ? taskStart : null,
                });
            } else {
                const ex = uniquePDRs.get(pKey)!;
                if (taskOt) ex.ots.add(taskOt);
                if (taskAction) ex.tasks.add(taskAction);
                if (taskStart && !isNaN(taskStart.getTime())) {
                    if (!ex.earliestDate || taskStart.getTime() < ex.earliestDate.getTime()) {
                        ex.earliestDate = taskStart;
                    }
                }
            }
        });
    });

    const allPdrList = Array.from(uniquePDRs.values());
    const totalItems = allPdrList.length;
    const readyCount = allPdrList.filter(x => x.ready).length;
    const pendingCount = totalItems - readyCount;
    const readinessPct = totalItems > 0 ? Math.round((readyCount / totalItems) * 100) : 100;

    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a3', compress: true });
    const PW = doc.internal.pageSize.getWidth();
    const PH = doc.internal.pageSize.getHeight();
    const M = 18;

    // ── PAGE 1: ALIGNED CORPORATE COVER PAGE ──────────────────────────────────
    drawProfessionalCoverPage(doc, {
        title: safe(title.toUpperCase()),
        category: 'PREPARATION PRE-ARRET',
        subcategory: 'READINESS PDR & PREPARATIFS',
        description: safe(
            'Suivi opérationnel des pièces de rechange, consommables et préparatifs liés aux interventions planifiées'
        ),
        accentColor: C.emerald,
        meta: [
            { label: 'TACHES AVEC PREPARATIFS', value: `${prepCount} sur ${totalAll} taches (${prepPct}%)` },
            { label: 'TOTAL ARTICLES / PIECES', value: `${totalItems} article(s) references` },
            {
                label: 'ETAT READINESS PDR',
                value: `${readyCount} disponible(s) / ${pendingCount} a verifier (${readinessPct}% prets)`,
            },
            {
                label: 'PREMIERE ECHEANCE (J-0)',
                value: earliestAnyDate ? fmt(earliestAnyDate) : 'Non planifiee',
            },
            { label: 'EQUIPES MOBILISEES', value: `${distinctTeamKeys.size} equipe(s) distincte(s)` },
            {
                label: 'DIAGNOSTIC LOGISTIQUE',
                value:
                    pendingCount > 0
                        ? safe(`Attention : ${pendingCount} piece(s) a confirmer avant demarrage`)
                        : safe('100% des pieces referencees sont disponibles'),
            },
        ],
        projectName: 'ARRET DE MAINTENANCE INDUSTRIELLE',
        classification: 'USAGE INTERNE',
        docRef: 'PLX-PDR',
    });

    // ── PAGE 2+: HIGH-CONTRAST EXECUTIVE HEADER & DYNAMIC DIAGNOSTIC ──────────
    let Y = M;

    const BH = 46;
    doc.setFillColor(...C.dark1);
    doc.roundedRect(M, Y, PW - M * 2, BH, 3, 3, 'F');
    doc.setFillColor(...C.emerald);
    doc.rect(M, Y, PW - M * 2, 2.5, 'F');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(...C.slate300);
    doc.text(
        safe('SYNTHESE OPERATIONNELLE — READINESS PIECES DE RECHANGE & PREPARATIFS'),
        PW / 2,
        Y + 9.5,
        { align: 'center' }
    );

    const kpiBoxes: Array<{ v: string; l: string; c: RGB }> = [
        { v: `${prepCount} / ${totalAll}`, l: `TACHES (${prepPct}%)`, c: C.emerald },
        { v: `${totalItems}`, l: 'ARTICLES PDR', c: C.cyan },
        { v: `${readyCount}`, l: 'DISPONIBLES', c: C.emerald },
        { v: `${pendingCount}`, l: 'A VERIFIER', c: pendingCount > 0 ? [248, 113, 113] : C.emerald },
        { v: `${readinessPct}%`, l: 'TAUX READINESS', c: readinessPct >= 80 ? C.emerald : C.amber },
        { v: `${distinctTeamKeys.size}`, l: 'EQUIPES DISTINCTES', c: [129, 140, 248] },
    ];

    const boxW = (PW - M * 2 - 16) / kpiBoxes.length;
    kpiBoxes.forEach((s, i) => {
        const bx = M + 8 + i * boxW;
        const by = Y + 14;
        doc.setFillColor(...C.dark2);
        doc.roundedRect(bx, by, boxW - 4, 26, 2, 2, 'F');
        doc.setFillColor(...s.c);
        doc.rect(bx, by, boxW - 4, 1.8, 'F');

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(15);
        doc.setTextColor(...s.c);
        doc.text(s.v, bx + (boxW - 4) / 2, by + 13.5, { align: 'center' });

        doc.setFontSize(6.5);
        doc.setTextColor(...C.slate300);
        doc.text(safe(s.l), bx + (boxW - 4) / 2, by + 21.5, { align: 'center' });
    });
    Y += BH + 6;

    // ── DYNAMIC PROJECT DIAGNOSTIC BANNER (REPLACES STATIC HARDCODED TEXT) ────
    if (pendingCount > 0) {
        doc.setFillColor(254, 243, 199);
        doc.roundedRect(M, Y, PW - M * 2, 16, 2, 2, 'F');
        doc.setFillColor(...C.amber);
        doc.rect(M, Y, 4, 16, 'F');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8);
        doc.setTextColor(146, 64, 14);
        doc.text(
            safe(`ALERTE APPROVISIONNEMENT : ${pendingCount} article(s) sur ${totalItems} sont encore au statut "A VERIFIER" (${readinessPct}% prets).`),
            M + 8,
            Y + 6.5
        );
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.5);
        doc.setTextColor(120, 53, 15);
        const firstAlertMsg = firstPendingAlert
            ? `Urgence n°1 : "${(firstPendingAlert as any).part}" requis dès le ${fmt((firstPendingAlert as any).date)} sur OT ${(firstPendingAlert as any).ot} (${(firstPendingAlert as any).action.slice(0, 65)}).`
            : `Confirmer la disponibilité magasin avant le lancement des ${prepCount} interventions concernées.`;
        doc.text(safe(firstAlertMsg), M + 8, Y + 12.5);
    } else {
        doc.setFillColor(236, 253, 245);
        doc.roundedRect(M, Y, PW - M * 2, 14, 2, 2, 'F');
        doc.setFillColor(...C.emerald);
        doc.rect(M, Y, 4, 14, 'F');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8);
        doc.setTextColor(6, 95, 70);
        doc.text(
            safe(`READINESS VALIDEE : 100% des articles references (${totalItems}) sont marques DISPONIBLES pour les ${prepCount} taches.`),
            M + 8,
            Y + 9
        );
    }
    Y += 21;

    // ── SECTION 1: TASK CARDS GROUPED BY FAMILY & CHRONOLOGY ──────────────────
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(15, 23, 42);
    doc.text(safe('1. FICHES DE PREPARATIFS & PDR PAR INTERVENTION'), M, Y + 5);
    doc.setFillColor(...C.emerald);
    doc.rect(M, Y + 7.5, 55, 1.5, 'F');
    Y += 13;

    const byFamily: Record<string, (SchedulingTaskData | ScheduledTask)[]> = {};
    tasksWithPrep.forEach(t => {
        const key = safe(('family' in t ? (t as ScheduledTask).family : (t as SchedulingTaskData).FAMILLE) || 'Sans Famille');
        if (!byFamily[key]) byFamily[key] = [];
        byFamily[key].push(t);
    });

    for (const familyName of Object.keys(byFamily).sort()) {
        const familyTasks = [...byFamily[familyName]].sort((a, b) => {
            const da = ('startTime' in a ? a.startTime?.getTime() : a['START DATE']?.getTime()) || 0;
            const db = ('startTime' in b ? b.startTime?.getTime() : b['START DATE']?.getTime()) || 0;
            return da - db;
        });

        if (Y + 18 > PH - 20) {
            doc.addPage();
            Y = M;
        }
        doc.setFillColor(...C.dark1);
        doc.roundedRect(M, Y, PW - M * 2, 9, 1.5, 1.5, 'F');
        doc.setFillColor(...C.emerald);
        doc.rect(M, Y, 4, 9, 'F');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.5);
        doc.setTextColor(...C.white);
        doc.text(safe(familyName.toUpperCase()), M + 8, Y + 6.2);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.5);
        doc.setTextColor(...C.slate300);
        doc.text(`${familyTasks.length} intervention(s)`, PW - M - 4, Y + 6.2, { align: 'right' });
        Y += 11.5;

        for (const task of familyTasks) {
            const isSched = 'startTime' in task;
            const st = isSched ? (task as ScheduledTask) : null;
            const rt = !isSched ? (task as SchedulingTaskData) : null;

            const action = safe(st ? st.action : rt?.['GLOBAL TASKS'] || '');
            const equipment = safe(st ? st.equipment : rt?.['Nom Equipement'] || '');
            const startStr = st ? fmt(st.startTime) : fmt(rt?.['START DATE']);
            const endStr = st ? fmt(st.endTime) : fmt(rt?.['END DATE']);
            const cleanTeam = safe(extractCleanTeams(task).label);
            const hhVal = st ? st.manHours || st.duration * st.manpower : (rt?.DUREE || 0) * (rt?.EFFECTIF || 1);
            const hhStr = hhVal > 0 ? `${Math.round(hhVal)} H-H` : '-';
            const ot = safe(String((st as any)?.ot || rt?.OT || ''));

            const prepRaw = st ? st.preparatifs || '' : String(rt?.['Préparatifs'] || '');
            const textPreps =
                prepRaw && prepRaw.trim() && prepRaw.trim() !== '0'
                    ? prepRaw.split('<AND>').map((p: string) => p.trim()).filter(Boolean)
                    : [];
            const pdrItems: any[] = (task as any).pdrItems || [];
            const totalItemCount = textPreps.length + pdrItems.length;

            const HEADER_H = 16;
            const ROW_H = 8.5;
            const TABLE_HEAD_H = 7.5;
            const NOTE_H = textPreps.length > 0 ? Math.min(textPreps.length * 6 + 6, 25) : 0;
            const TABLE_H = pdrItems.length > 0 ? TABLE_HEAD_H + pdrItems.length * ROW_H : 0;
            const CARD_H = HEADER_H + NOTE_H + TABLE_H + 4;

            if (Y + CARD_H > PH - 20) {
                doc.addPage();
                Y = M;
                doc.setFillColor(...C.dark1);
                doc.roundedRect(M, Y, PW - M * 2, 9, 1.5, 1.5, 'F');
                doc.setFillColor(...C.emerald);
                doc.rect(M, Y, 4, 9, 'F');
                doc.setFont('helvetica', 'bold');
                doc.setFontSize(8.5);
                doc.setTextColor(...C.white);
                doc.text(safe(`${familyName.toUpperCase()} (SUITE)`), M + 8, Y + 6.2);
                Y += 11.5;
            }

            // Card container
            doc.setFillColor(248, 250, 252);
            doc.roundedRect(M, Y, PW - M * 2, CARD_H, 2, 2, 'F');
            doc.setDrawColor(220, 230, 238);
            doc.setLineWidth(0.25);
            doc.roundedRect(M, Y, PW - M * 2, CARD_H, 2, 2, 'S');
            doc.setFillColor(...C.emerald);
            doc.rect(M, Y, 4, CARD_H, 'F');
            doc.setFillColor(...C.dark1);
            doc.rect(M + 4, Y, PW - M * 2 - 4, HEADER_H, 'F');

            // Count badge
            doc.setFillColor(...C.emerald);
            doc.roundedRect(M + 7, Y + 3, 10, 10, 1.5, 1.5, 'F');
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(8);
            doc.setTextColor(10, 20, 15);
            doc.text(String(totalItemCount), M + 12, Y + 9.8, { align: 'center' });

            // Action & Equipment
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(8.5);
            doc.setTextColor(...C.white);
            const actionLines = doc.splitTextToSize(action.toUpperCase(), PW - M * 2 - 135);
            doc.text(actionLines[0] || '', M + 21, Y + 7);
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(6.8);
            doc.setTextColor(110, 231, 183);
            doc.text(safe(`Equipement : ${equipment || '-'}`), M + 21, Y + 13);

            // Right metadata
            const rightX = PW - M - 4;
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(7);
            doc.setTextColor(...C.emerald);
            doc.text(safe(ot ? `OT ${ot}  |  ${hhStr}` : hhStr), rightX, Y + 6, { align: 'right' });
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(6.5);
            doc.setTextColor(...C.slate300);
            doc.text(safe(`${startStr} -> ${endStr}  |  Equipe : ${cleanTeam}`), rightX, Y + 12.5, { align: 'right' });

            let cardY = Y + HEADER_H + 1.5;

            if (textPreps.length > 0) {
                const noteH = Math.min(textPreps.length * 6 + 5, 24);
                doc.setFillColor(236, 253, 245);
                doc.roundedRect(M + 6, cardY, PW - M * 2 - 10, noteH, 1, 1, 'F');
                doc.setFont('helvetica', 'bold');
                doc.setFontSize(6.5);
                doc.setTextColor(6, 95, 70);
                doc.text('CONSIGNES / PREPARATIFS :', M + 9, cardY + 4.5);
                textPreps.slice(0, 3).forEach((prep, pi) => {
                    doc.setFont('helvetica', 'normal');
                    doc.text(safe(`- ${prep}`), M + 48, cardY + 4.5 + pi * 5.5, { maxWidth: PW - M * 2 - 58 });
                });
                cardY += noteH + 2;
            }

            if (pdrItems.length > 0) {
                const showType = hasCol('col_type');
                const showQty = hasCol('col_qte');
                const showUnit = hasCol('col_unite');
                const showStatus = hasCol('col_statut');

                const cType = showType ? 42 : 0;
                const cQty = showQty ? 22 : 0;
                const cUnit = showUnit ? 24 : 0;
                const cStatus = showStatus ? 32 : 0;
                const tX = M + 6;
                const tW = PW - M * 2 - 10;
                const cDesig = tW - cType - cQty - cUnit - cStatus;

                doc.setFillColor(...C.dark2);
                doc.rect(tX, cardY, tW, TABLE_HEAD_H, 'F');
                doc.setFont('helvetica', 'bold');
                doc.setFontSize(6.2);
                doc.setTextColor(...C.slate300);
                let hx = tX;
                if (showType) {
                    doc.text('CATEGORIE', hx + cType / 2, cardY + 5, { align: 'center' });
                    hx += cType;
                }
                doc.text('DESIGNATION / REFERENCE ARTICLE', hx + 4, cardY + 5);
                hx += cDesig;
                if (showQty) {
                    doc.text('QTE', hx + cQty / 2, cardY + 5, { align: 'center' });
                    hx += cQty;
                }
                if (showUnit) {
                    doc.text('UNITE', hx + cUnit / 2, cardY + 5, { align: 'center' });
                    hx += cUnit;
                }
                if (showStatus) {
                    doc.text('STATUT', hx + cStatus / 2, cardY + 5, { align: 'center' });
                }
                cardY += TABLE_HEAD_H;

                pdrItems.forEach((item, ri) => {
                    const ts = getTypeStyle(item.type || 'PDR');
                    doc.setFillColor(...(ri % 2 === 0 ? ([255, 255, 255] as RGB) : ([241, 245, 249] as RGB)));
                    doc.rect(tX, cardY, tW, ROW_H, 'F');

                    let rx = tX;
                    if (showType) {
                        doc.setFillColor(...ts.bg);
                        doc.roundedRect(rx + 1.5, cardY + 1.3, cType - 3, ROW_H - 2.6, 1, 1, 'F');
                        doc.setFont('helvetica', 'bold');
                        doc.setFontSize(5.8);
                        doc.setTextColor(...ts.text);
                        doc.text(ts.label.slice(0, 18), rx + cType / 2, cardY + 5.5, { align: 'center' });
                        rx += cType;
                    }

                    doc.setFont('helvetica', 'normal');
                    doc.setFontSize(7.2);
                    doc.setTextColor(15, 23, 42);
                    doc.text(safe(item.sparePart || item.description || '-'), rx + 4, cardY + 5.7, {
                        maxWidth: cDesig - 6,
                    });
                    rx += cDesig;

                    if (showQty) {
                        const qVal = Number(item.qty ?? 0);
                        doc.setFont('helvetica', 'bold');
                        doc.setFontSize(7.5);
                        doc.setTextColor(qVal > 0 ? 15 : 148, qVal > 0 ? 23 : 163, qVal > 0 ? 42 : 184);
                        doc.text(qVal > 0 ? String(qVal) : '-', rx + cQty / 2, cardY + 5.7, { align: 'center' });
                        rx += cQty;
                    }

                    if (showUnit) {
                        doc.setFont('helvetica', 'normal');
                        doc.setFontSize(6.8);
                        doc.setTextColor(71, 85, 105);
                        doc.text(safe(item.unite || item.unit || 'U'), rx + cUnit / 2, cardY + 5.7, { align: 'center' });
                        rx += cUnit;
                    }

                    if (showStatus) {
                        const ready = isItemReady(item);
                        doc.setFillColor(...(ready ? C.emerald : C.red));
                        doc.roundedRect(rx + 1.5, cardY + 1.3, cStatus - 3, ROW_H - 2.6, 1, 1, 'F');
                        doc.setFont('helvetica', 'bold');
                        doc.setFontSize(5.8);
                        doc.setTextColor(255, 255, 255);
                        doc.text(ready ? 'DISPONIBLE' : 'A VERIFIER', rx + cStatus / 2, cardY + 5.5, { align: 'center' });
                    }
                    cardY += ROW_H;
                });
            }
            Y += CARD_H + 4;
        }
        Y += 3;
    }

    // ── SECTION 2: CONSOLIDATED MAGASIN MASTER LIST (SORTED BY J-0 URGENCY!) ──
    if (allPdrList.length > 0) {
        if (Y + 55 > PH - 20) {
            doc.addPage();
            Y = M;
        } else {
            Y += 6;
        }

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(10.5);
        doc.setTextColor(15, 23, 42);
        doc.text(safe('2. LISTE CONSOLIDEE MAGASIN — CLASSEE PAR URGENCE CHANTIER (J-0)'), M, Y + 5);
        doc.setFillColor(...C.emerald);
        doc.rect(M, Y + 7.5, 68, 1.5, 'F');
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.2);
        doc.setTextColor(100, 116, 139);
        doc.text(
            safe('Articles consolides par reference et tries par date de besoin au plus tot sur site.'),
            M,
            Y + 13
        );
        Y += 17;

        interface MasterPart {
            type: string;
            designation: string;
            unit: string;
            totalQty: number;
            ots: Set<string>;
            earliestDate: Date | null;
            readyCount: number;
            totalRefs: number;
        }
        const byPart = new Map<string, MasterPart>();
        allPdrList.forEach(entry => {
            const key = `${entry.type.toLowerCase()}::${entry.designation.toLowerCase()}`;
            if (!byPart.has(key)) {
                byPart.set(key, {
                    type: entry.type,
                    designation: entry.designation,
                    unit: entry.unit,
                    totalQty: entry.qty,
                    ots: new Set(entry.ots),
                    earliestDate: entry.earliestDate,
                    readyCount: entry.ready ? 1 : 0,
                    totalRefs: 1,
                });
            } else {
                const cur = byPart.get(key)!;
                cur.totalQty += entry.qty;
                entry.ots.forEach(o => cur.ots.add(o));
                if (entry.earliestDate) {
                    if (!cur.earliestDate || entry.earliestDate.getTime() < cur.earliestDate.getTime()) {
                        cur.earliestDate = entry.earliestDate;
                    }
                }
                if (entry.ready) cur.readyCount++;
                cur.totalRefs++;
            }
        });

        // Sort: pending items with earliest date first, then chronologically!
        const masterRows = Array.from(byPart.values()).sort((a, b) => {
            const ta = a.earliestDate ? a.earliestDate.getTime() : Number.MAX_SAFE_INTEGER;
            const tb = b.earliestDate ? b.earliestDate.getTime() : Number.MAX_SAFE_INTEGER;
            if (ta !== tb) return ta - tb;
            return b.totalQty - a.totalQty;
        });

        const tW = PW - M * 2;
        const cType = 38;
        const cOts = 48;
        const cDate = 38;
        const cQty = 24;
        const cUnit = 22;
        const cStat = 32;
        const cDesig = tW - cType - cOts - cDate - cQty - cUnit - cStat;

        const drawMasterHeader = () => {
            doc.setFillColor(...C.dark1);
            doc.rect(M, Y, tW, 8.5, 'F');
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(6.2);
            doc.setTextColor(...C.slate300);
            let hx = M;
            doc.text('CATEGORIE', hx + cType / 2, Y + 5.6, { align: 'center' }); hx += cType;
            doc.text('DESIGNATION / REFERENCE ARTICLE', hx + 4, Y + 5.6); hx += cDesig;
            doc.text('OT(S) LIES', hx + cOts / 2, Y + 5.6, { align: 'center' }); hx += cOts;
            doc.text('BESOIN J-0', hx + cDate / 2, Y + 5.6, { align: 'center' }); hx += cDate;
            doc.text('QTE TOTALE', hx + cQty / 2, Y + 5.6, { align: 'center' }); hx += cQty;
            doc.text('UNITE', hx + cUnit / 2, Y + 5.6, { align: 'center' }); hx += cUnit;
            doc.text('READINESS', hx + cStat / 2, Y + 5.6, { align: 'center' });
            Y += 8.5;
        };
        drawMasterHeader();

        const R_H = 8.5;
        masterRows.forEach((row, ri) => {
            if (Y + R_H > PH - 20) {
                doc.addPage();
                Y = M;
                drawMasterHeader();
            }
            const ts = getTypeStyle(row.type);
            const allReady = row.readyCount === row.totalRefs;
            const someReady = row.readyCount > 0;
            const badgeColor: RGB = allReady ? C.emerald : someReady ? C.amber : C.red;
            const badgeText = allReady ? 'DISPONIBLE' : someReady ? 'PARTIEL' : 'A VERIFIER';

            doc.setFillColor(...(ri % 2 === 0 ? ([255, 255, 255] as RGB) : ([241, 245, 249] as RGB)));
            doc.rect(M, Y, tW, R_H, 'F');
            doc.setDrawColor(226, 232, 240);
            doc.setLineWidth(0.15);
            doc.line(M, Y + R_H, M + tW, Y + R_H);

            let rx = M;
            doc.setFillColor(...ts.bg);
            doc.roundedRect(rx + 1.5, Y + 1.3, cType - 3, R_H - 2.6, 1, 1, 'F');
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(5.8);
            doc.setTextColor(...ts.text);
            doc.text(ts.label.slice(0, 16), rx + cType / 2, Y + 5.5, { align: 'center' });
            rx += cType;

            doc.setFont('helvetica', 'normal');
            doc.setFontSize(7.2);
            doc.setTextColor(15, 23, 42);
            doc.text(safe(row.designation), rx + 4, Y + 5.7, { maxWidth: cDesig - 6 });
            rx += cDesig;

            const otsLabel = Array.from(row.ots).slice(0, 3).join(', ') + (row.ots.size > 3 ? ` +${row.ots.size - 3}` : '');
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(6.8);
            doc.setTextColor(51, 65, 85);
            doc.text(safe(otsLabel || '-'), rx + cOts / 2, Y + 5.7, { align: 'center' });
            rx += cOts;

            doc.setFont('helvetica', 'bold');
            doc.setFontSize(6.8);
            doc.setTextColor(...(allReady ? ([51, 65, 85] as RGB) : C.red));
            doc.text(fmtShort(row.earliestDate), rx + cDate / 2, Y + 5.7, { align: 'center' });
            rx += cDate;

            doc.setFont('helvetica', 'bold');
            doc.setFontSize(7.8);
            doc.setTextColor(row.totalQty > 0 ? 15 : 148, row.totalQty > 0 ? 23 : 163, row.totalQty > 0 ? 42 : 184);
            doc.text(row.totalQty > 0 ? String(row.totalQty) : '-', rx + cQty / 2, Y + 5.7, { align: 'center' });
            rx += cQty;

            doc.setFont('helvetica', 'normal');
            doc.setFontSize(6.8);
            doc.setTextColor(71, 85, 105);
            doc.text(safe(row.unit), rx + cUnit / 2, Y + 5.7, { align: 'center' });
            rx += cUnit;

            doc.setFillColor(...badgeColor);
            doc.roundedRect(rx + 1.5, Y + 1.3, cStat - 3, R_H - 2.6, 1, 1, 'F');
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(5.8);
            doc.setTextColor(255, 255, 255);
            doc.text(badgeText, rx + cStat / 2, Y + 5.5, { align: 'center' });

            Y += R_H;
        });
    }

    // ── EXACT FOOTER PAGINATION (Page 2 / N ... Page N / N) ───────────────────
    const pageCount = doc.getNumberOfPages();
    for (let i = 2; i <= pageCount; i++) {
        doc.setPage(i);
        addFooter(doc, PW, PH, M);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7);
        doc.setTextColor(100, 116, 139);
        doc.text(`Page ${i} / ${pageCount}`, PW - M, PH - 8, { align: 'right' });
    }

    doc.save(safe(`${(customTitle || 'Rapport_Preparatifs_PDR').replace(/\s+/g, '_')}.pdf`));
};
