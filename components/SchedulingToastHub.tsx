import React, { useEffect, useState } from 'react';
import { Bell, BellOff, X } from 'lucide-react';

export type SchedulingToastTone = 'info' | 'success' | 'warning' | 'danger';

export interface SchedulingToastPayload {
    title: string;
    message?: string;
    tone?: SchedulingToastTone;
    durationMs?: number;
}

interface ToastItem extends SchedulingToastPayload {
    id: string;
    tone: SchedulingToastTone;
}

const NOTIF_STORAGE_KEY = 'planex_notifications_enabled';
const TOAST_EVENT_NAME = 'planex-scheduling-toast';
const TOGGLE_EVENT_NAME = 'planex-notifications-toggle';

export const isSchedulingNotificationsEnabled = (): boolean => {
    try {
        return localStorage.getItem(NOTIF_STORAGE_KEY) !== '0';
    } catch {
        return true;
    }
};

export const setSchedulingNotificationsEnabled = (enabled: boolean): void => {
    try {
        localStorage.setItem(NOTIF_STORAGE_KEY, enabled ? '1' : '0');
    } catch { }
    window.dispatchEvent(new CustomEvent<boolean>(TOGGLE_EVENT_NAME, { detail: enabled }));
};

export const emitSchedulingToast = (payload: SchedulingToastPayload): void => {
    if (!isSchedulingNotificationsEnabled()) return;
    window.dispatchEvent(new CustomEvent<SchedulingToastPayload>(TOAST_EVENT_NAME, { detail: payload }));
};

export const useSchedulingNotificationsToggle = (): [boolean, (next?: boolean) => void] => {
    const [enabled, setEnabled] = useState<boolean>(() => isSchedulingNotificationsEnabled());

    useEffect(() => {
        const onToggle = (e: Event) => {
            const val = (e as CustomEvent<boolean>).detail;
            if (typeof val === 'boolean') setEnabled(val);
        };
        window.addEventListener(TOGGLE_EVENT_NAME, onToggle);
        return () => window.removeEventListener(TOGGLE_EVENT_NAME, onToggle);
    }, []);

    const toggle = (next?: boolean) => {
        const target = typeof next === 'boolean' ? next : !enabled;
        setSchedulingNotificationsEnabled(target);
        setEnabled(target);
    };

    return [enabled, toggle];
};

export const NotificationToggleButton: React.FC<{ compact?: boolean }> = ({ compact = false }) => {
    const [enabled, toggle] = useSchedulingNotificationsToggle();
    return (
        <button
            type="button"
            onClick={() => toggle()}
            title={
                enabled
                    ? 'Notifications d’ordonnancement activées — Cliquer pour passer en mode silencieux'
                    : 'Notifications désactivées (mode silencieux) — Cliquer pour réactiver'
            }
            className={`inline-flex items-center gap-1.5 rounded-xl border text-[11px] font-bold transition-all ${
                compact ? 'px-2.5 py-1.5' : 'px-3 py-1.5'
            } ${
                enabled
                    ? 'bg-emerald-500/10 hover:bg-emerald-500/20 border-emerald-500/35 text-emerald-300'
                    : 'bg-white/[0.03] hover:bg-white/[0.08] border-white/10 text-slate-400'
            }`}
        >
            {enabled ? <Bell className="w-3.5 h-3.5" /> : <BellOff className="w-3.5 h-3.5" />}
            <span className="hidden xl:inline">{enabled ? 'Notifs ON' : 'Silencieux'}</span>
        </button>
    );
};

export const SchedulingToastHub: React.FC = () => {
    const [toasts, setToasts] = useState<ToastItem[]>([]);

    useEffect(() => {
        const onToast = (e: Event) => {
            const detail = (e as CustomEvent<SchedulingToastPayload>).detail;
            if (!detail || !detail.title) return;
            const id = `toast_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
            const item: ToastItem = {
                id,
                title: detail.title,
                message: detail.message,
                tone: detail.tone || 'info',
                durationMs: detail.durationMs || 5000,
            };
            setToasts(prev => [...prev.slice(-3), item]);
            window.setTimeout(() => {
                setToasts(prev => prev.filter(t => t.id !== id));
            }, item.durationMs);
        };
        window.addEventListener(TOAST_EVENT_NAME, onToast);
        return () => window.removeEventListener(TOAST_EVENT_NAME, onToast);
    }, []);

    if (toasts.length === 0) return null;

    const toneStyles: Record<SchedulingToastTone, { box: string; dot: string; title: string }> = {
        info: {
            box: 'bg-[#091226] border-sky-500/40 shadow-sky-950/50',
            dot: 'bg-sky-400',
            title: 'text-sky-200',
        },
        success: {
            box: 'bg-[#081915] border-emerald-500/45 shadow-emerald-950/50',
            dot: 'bg-emerald-400',
            title: 'text-emerald-200',
        },
        warning: {
            box: 'bg-[#1b1407] border-amber-500/45 shadow-amber-950/50',
            dot: 'bg-amber-400',
            title: 'text-amber-200',
        },
        danger: {
            box: 'bg-[#1d0b10] border-rose-500/50 shadow-rose-950/50',
            dot: 'bg-rose-400',
            title: 'text-rose-200',
        },
    };

    return (
        <div className="fixed bottom-4 right-4 z-[260] flex flex-col gap-2 w-[340px] max-w-[calc(100vw-2rem)] pointer-events-none">
            {toasts.map(t => {
                const st = toneStyles[t.tone];
                return (
                    <div
                        key={t.id}
                        className={`pointer-events-auto rounded-2xl border px-3.5 py-2.5 shadow-2xl backdrop-blur-md flex items-start gap-2.5 animate-fade-in ${st.box}`}
                    >
                        <span className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${st.dot}`} />
                        <div className="min-w-0 flex-1">
                            <div className={`text-xs font-black leading-snug ${st.title}`}>{t.title}</div>
                            {t.message && (
                                <div className="text-[11px] text-slate-300 mt-0.5 leading-snug">{t.message}</div>
                            )}
                        </div>
                        <button
                            type="button"
                            onClick={() => setToasts(prev => prev.filter(x => x.id !== t.id))}
                            className="text-slate-500 hover:text-white p-0.5 shrink-0"
                            aria-label="Fermer la notification"
                        >
                            <X className="w-3.5 h-3.5" />
                        </button>
                    </div>
                );
            })}
        </div>
    );
};

