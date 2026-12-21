import type { PermitRecord } from '../types';

export interface PermitVisual {
  hex: string;
  rgb: [number, number, number];
  dotBgClass: string;
  dotShadowClass: string;
  textClass: string;
  buttonBgClass: string;
  buttonHoverClass: string;
  badgeBgClass: string;
  badgeBorderClass: string;
}

export const PERMIT_PALETTE: PermitVisual[] = [
  {
    hex: '#ef4444', rgb: [220, 38, 38],
    dotBgClass: 'bg-red-600', dotShadowClass: 'shadow-red-500/50',
    textClass: 'text-red-400', buttonBgClass: 'bg-red-500 shadow-lg shadow-red-500/20', buttonHoverClass: 'hover:bg-red-600',
    badgeBgClass: 'bg-red-500/15', badgeBorderClass: 'border-red-500/30',
  },
  {
    hex: '#f97316', rgb: [234, 88, 12],
    dotBgClass: 'bg-orange-600', dotShadowClass: 'shadow-orange-500/50',
    textClass: 'text-orange-400', buttonBgClass: 'bg-orange-500 shadow-lg shadow-orange-500/20', buttonHoverClass: 'hover:bg-orange-600',
    badgeBgClass: 'bg-orange-500/15', badgeBorderClass: 'border-orange-500/30',
  },
  {
    hex: '#a855f7', rgb: [147, 51, 234],
    dotBgClass: 'bg-purple-600', dotShadowClass: 'shadow-purple-500/50',
    textClass: 'text-purple-400', buttonBgClass: 'bg-purple-500 shadow-lg shadow-purple-500/20', buttonHoverClass: 'hover:bg-purple-600',
    badgeBgClass: 'bg-purple-500/15', badgeBorderClass: 'border-purple-500/30',
  },
  {
    hex: '#3b82f6', rgb: [37, 99, 235],
    dotBgClass: 'bg-blue-600', dotShadowClass: 'shadow-blue-500/50',
    textClass: 'text-blue-400', buttonBgClass: 'bg-blue-500 shadow-lg shadow-blue-500/20', buttonHoverClass: 'hover:bg-blue-600',
    badgeBgClass: 'bg-blue-500/15', badgeBorderClass: 'border-blue-500/30',
  },
  {
    hex: '#f59e0b', rgb: [180, 83, 9],
    dotBgClass: 'bg-amber-600', dotShadowClass: 'shadow-amber-500/50',
    textClass: 'text-amber-400', buttonBgClass: 'bg-amber-500 shadow-lg shadow-amber-500/20', buttonHoverClass: 'hover:bg-amber-600',
    badgeBgClass: 'bg-amber-500/15', badgeBorderClass: 'border-amber-500/30',
  },
  {
    hex: '#10b981', rgb: [16, 185, 129],
    dotBgClass: 'bg-emerald-500', dotShadowClass: 'shadow-emerald-500/50',
    textClass: 'text-emerald-400', buttonBgClass: 'bg-emerald-500 shadow-lg shadow-emerald-500/20', buttonHoverClass: 'hover:bg-emerald-600',
    badgeBgClass: 'bg-emerald-500/15', badgeBorderClass: 'border-emerald-500/30',
  },
  {
    hex: '#06b6d4', rgb: [6, 182, 212],
    dotBgClass: 'bg-cyan-500', dotShadowClass: 'shadow-cyan-500/50',
    textClass: 'text-cyan-400', buttonBgClass: 'bg-cyan-500 shadow-lg shadow-cyan-500/20', buttonHoverClass: 'hover:bg-cyan-600',
    badgeBgClass: 'bg-cyan-500/15', badgeBorderClass: 'border-cyan-500/30',
  },
  {
    hex: '#ec4899', rgb: [236, 72, 153],
    dotBgClass: 'bg-pink-500', dotShadowClass: 'shadow-pink-500/50',
    textClass: 'text-pink-400', buttonBgClass: 'bg-pink-500 shadow-lg shadow-pink-500/20', buttonHoverClass: 'hover:bg-pink-600',
    badgeBgClass: 'bg-pink-500/15', badgeBorderClass: 'border-pink-500/30',
  },
  {
    hex: '#6366f1', rgb: [99, 102, 241],
    dotBgClass: 'bg-indigo-500', dotShadowClass: 'shadow-indigo-500/50',
    textClass: 'text-indigo-400', buttonBgClass: 'bg-indigo-500 shadow-lg shadow-indigo-500/20', buttonHoverClass: 'hover:bg-indigo-600',
    badgeBgClass: 'bg-indigo-500/15', badgeBorderClass: 'border-indigo-500/30',
  },
  {
    hex: '#14b8a6', rgb: [20, 184, 166],
    dotBgClass: 'bg-teal-500', dotShadowClass: 'shadow-teal-500/50',
    textClass: 'text-teal-400', buttonBgClass: 'bg-teal-500 shadow-lg shadow-teal-500/20', buttonHoverClass: 'hover:bg-teal-600',
    badgeBgClass: 'bg-teal-500/15', badgeBorderClass: 'border-teal-500/30',
  },
];

export const LEGACY_PERMITS = [
  {
    name: 'Permis Travail Hauteur',
    match: (low: string) => low.includes('hauteur') || low.includes('height'),
    reqField: 'permisTravailHauteur',
    altReqField: 'permis Travail Hauteur',
    readField: 'permis Travail Hauteur Readiness',
    paletteIdx: 0,
  },
  {
    name: 'Permis Feu',
    match: (low: string) => low.includes('feu') || low.includes('fire') || low.includes('hot'),
    reqField: 'permisFeu',
    altReqField: 'permis Feu',
    readField: 'permis Feu Readiness',
    paletteIdx: 1,
  },
  {
    name: 'Permis Pénétration',
    match: (low: string) => low.includes('pénétration') || low.includes('penetration') || low.includes('confin'),
    reqField: 'permisPenetration',
    altReqField: 'permis Penetration',
    readField: 'permis Penetration Readiness',
    paletteIdx: 2,
  },
  {
    name: 'Permis Levage',
    match: (low: string) => low.includes('levage') || low.includes('lifting'),
    reqField: 'permisLevage',
    altReqField: 'permis Levage',
    readField: 'permis Levage Readiness',
    paletteIdx: 3,
  },
  {
    name: 'Permis Excavation',
    match: (low: string) => low.includes('excav'),
    reqField: 'permisExcavation',
    altReqField: 'permis Excavation',
    readField: 'permis Excavation Readiness',
    paletteIdx: 4,
  },
];

export function normalizePermitName(raw?: string | null): string {
  return String(raw ?? '').trim().replace(/\s+/g, ' ');
}

export function getPermitVisual(permitName: string, fallbackIndex = 0): PermitVisual {
  const low = normalizePermitName(permitName).toLowerCase();
  for (const lp of LEGACY_PERMITS) {
    if (lp.match(low)) return PERMIT_PALETTE[lp.paletteIdx];
  }
  let hash = 0;
  for (let i = 0; i < low.length; i++) hash = (hash * 31 + low.charCodeAt(i)) >>> 0;
  const idx = (5 + (hash % (PERMIT_PALETTE.length - 5))) % PERMIT_PALETTE.length;
  return PERMIT_PALETTE[fallbackIndex > 0 ? (5 + (fallbackIndex % (PERMIT_PALETTE.length - 5))) : idx];
}

/**
 * Returns all PermitRecords for a task (SchedulingTaskData or ScheduledTask),
 * combining task.permitRecords with any legacy boolean columns for backward compatibility.
 */
export function getTaskPermits(task: any): PermitRecord[] {
  if (!task) return [];
  const ot = String(task.OT ?? task.ot ?? '').trim();
  const seen = new Map<string, PermitRecord>();

  if (Array.isArray(task.permitRecords)) {
    for (const pr of task.permitRecords) {
      const name = normalizePermitName(pr?.permitName);
      if (!name) continue;
      const key = name.toLowerCase();
      const readiness = pr.readiness === 1 || String(pr.readiness) === '1' || String(pr.readiness).toLowerCase() === 'true' ? 1 : 0;
      const existing = seen.get(key);
      if (!existing || readiness === 1) {
        seen.set(key, { OT: String(pr.OT ?? ot).trim(), permitName: existing?.permitName || name, readiness });
      }
    }
  }

  // Backward compatibility: include legacy boolean flags if not already represented in permitRecords
  for (const lp of LEGACY_PERMITS) {
    const isReq = task[lp.reqField] === 1 || task[lp.altReqField] === 1;
    if (isReq) {
      const alreadyPresent = Array.from(seen.keys()).some(k => lp.match(k));
      if (!alreadyPresent) {
        const readiness = task[lp.readField] === 1 ? 1 : 0;
        seen.set(lp.name.toLowerCase(), { OT: ot, permitName: lp.name, readiness });
      }
    }
  }

  return Array.from(seen.values());
}

export function taskHasPermit(task: any, permitName: string): boolean {
  const target = normalizePermitName(permitName).toLowerCase();
  if (!target) return false;
  return getTaskPermits(task).some(pr => normalizePermitName(pr.permitName).toLowerCase() === target);
}

export function getTaskPermitReadiness(task: any, permitName: string): number {
  const target = normalizePermitName(permitName).toLowerCase();
  if (!target) return 0;
  const found = getTaskPermits(task).find(pr => normalizePermitName(pr.permitName).toLowerCase() === target);
  return found && found.readiness === 1 ? 1 : 0;
}

/**
 * Collects all unique canonical permit names across tasks (and optional global permitRecords).
 */
export function getUniquePermitNames(tasks: any[], extraRecords?: PermitRecord[]): string[] {
  const map = new Map<string, { name: string; count: number }>();

  const add = (rawName: string) => {
    const name = normalizePermitName(rawName);
    if (!name) return;
    const key = name.toLowerCase();
    const cur = map.get(key);
    if (cur) cur.count++;
    else map.set(key, { name, count: 1 });
  };

  for (const t of tasks || []) {
    for (const pr of getTaskPermits(t)) {
      add(pr.permitName);
    }
  }
  for (const pr of extraRecords || []) {
    if (pr?.permitName) {
      const name = normalizePermitName(pr.permitName);
      if (name && !map.has(name.toLowerCase())) {
        map.set(name.toLowerCase(), { name, count: 0 });
      }
    }
  }

  return Array.from(map.values())
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .map(x => x.name);
}

