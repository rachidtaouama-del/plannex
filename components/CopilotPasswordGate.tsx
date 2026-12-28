import React, { useEffect, useState } from 'react';
import { Lock, Eye, EyeOff, KeyRound, ArrowLeft, ShieldCheck } from 'lucide-react';

const PIN_STORAGE_KEY = 'planex_copilot_access_hash';
const SESSION_UNLOCK_KEY = 'planex_copilot_session_unlocked';
const UNLOCK_EVENT = 'planex-copilot-auth-change';
const DEFAULT_PIN = '123';

const encodePin = (pin: string): string => {
    try {
        return btoa(`plx_guard::${pin}`);
    } catch {
        return `plx_guard::${pin}`;
    }
};

export const verifyCopilotPassword = (candidate: string): boolean => {
    let expectedHash = encodePin(DEFAULT_PIN);
    try {
        const stored = localStorage.getItem(PIN_STORAGE_KEY);
        if (stored) expectedHash = stored;
    } catch { }
    return encodePin(candidate) === expectedHash;
};

export const updateCopilotPassword = (currentPin: string, nextPin: string): { ok: boolean; error?: string } => {
    if (!verifyCopilotPassword(currentPin)) {
        return { ok: false, error: 'Code actuel incorrect.' };
    }
    const trimmed = nextPin.trim();
    if (trimmed.length < 2) {
        return { ok: false, error: 'Le nouveau code doit contenir au moins 2 caractères.' };
    }
    try {
        localStorage.setItem(PIN_STORAGE_KEY, encodePin(trimmed));
    } catch {
        return { ok: false, error: 'Impossible de sauvegarder le nouveau code.' };
    }
    return { ok: true };
};

export const isCopilotSessionUnlocked = (): boolean => {
    try {
        return sessionStorage.getItem(SESSION_UNLOCK_KEY) === '1';
    } catch {
        return false;
    }
};

export const setCopilotSessionUnlocked = (unlocked: boolean): void => {
    try {
        if (unlocked) sessionStorage.setItem(SESSION_UNLOCK_KEY, '1');
        else sessionStorage.removeItem(SESSION_UNLOCK_KEY);
    } catch { }
    window.dispatchEvent(new CustomEvent<boolean>(UNLOCK_EVENT, { detail: unlocked }));
};

export const useCopilotAuth = (): [boolean, () => void] => {
    const [unlocked, setUnlocked] = useState<boolean>(() => isCopilotSessionUnlocked());

    useEffect(() => {
        const onAuth = (e: Event) => {
            const val = (e as CustomEvent<boolean>).detail;
            setUnlocked(Boolean(val));
        };
        window.addEventListener(UNLOCK_EVENT, onAuth);
        return () => window.removeEventListener(UNLOCK_EVENT, onAuth);
    }, []);

    const lockNow = () => {
        setCopilotSessionUnlocked(false);
        setUnlocked(false);
    };

    return [unlocked, lockNow];
};

export const CopilotSecurityControls: React.FC = () => {
    const [, lockNow] = useCopilotAuth();
    const [isChangeOpen, setIsChangeOpen] = useState(false);
    const [curPin, setCurPin] = useState('');
    const [newPin, setNewPin] = useState('');
    const [confirmPin, setConfirmPin] = useState('');
    const [err, setErr] = useState('');
    const [successMsg, setSuccessMsg] = useState('');

    const handleSaveNewPin = (e: React.FormEvent) => {
        e.preventDefault();
        setErr('');
        if (newPin !== confirmPin) {
            setErr('La confirmation ne correspond pas au nouveau code.');
            return;
        }
        const res = updateCopilotPassword(curPin, newPin);
        if (!res.ok) {
            setErr(res.error || 'Erreur lors de la mise à jour.');
            return;
        }
        setSuccessMsg('Code mis à jour avec succès !');
        setTimeout(() => {
            setIsChangeOpen(false);
            setCurPin('');
            setNewPin('');
            setConfirmPin('');
            setSuccessMsg('');
        }, 900);
    };

    return (
        <>
            <button
                type="button"
                onClick={() => {
                    setErr('');
                    setSuccessMsg('');
                    setIsChangeOpen(true);
                }}
                title="Modifier le mot de passe d'accès à Copilot IA"
                className="px-2.5 py-1.5 rounded-xl bg-white/[0.04] hover:bg-white/[0.09] border border-white/10 text-[10px] font-black uppercase tracking-wider text-slate-300 hover:text-white flex items-center gap-1.5 transition-all"
            >
                <KeyRound className="w-3.5 h-3.5 text-cyan-400" />
                <span className="hidden sm:inline">Code</span>
            </button>
            <button
                type="button"
                onClick={lockNow}
                title="Verrouiller immédiatement l'accès à Copilot IA"
                className="px-2.5 py-1.5 rounded-xl bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/35 text-[10px] font-black uppercase tracking-wider text-amber-200 flex items-center gap-1.5 transition-all"
            >
                <Lock className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Verrouiller</span>
            </button>

            {isChangeOpen && (
                <div
                    className="fixed inset-0 z-[300] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
                    onClick={() => setIsChangeOpen(false)}
                >
                    <form
                        onSubmit={handleSaveNewPin}
                        onClick={e => e.stopPropagation()}
                        className="w-full max-w-sm rounded-3xl bg-[#070e20] border border-cyan-500/35 shadow-2xl p-6 space-y-4"
                    >
                        <div className="flex items-center gap-2.5">
                            <div className="w-9 h-9 rounded-xl bg-cyan-500/15 border border-cyan-500/35 flex items-center justify-center text-cyan-300">
                                <KeyRound className="w-4 h-4" />
                            </div>
                            <div>
                                <h3 className="text-sm font-black text-white">Modifier le code Copilot IA</h3>
                                <p className="text-[11px] text-slate-400">Protège l&apos;accès aux crédits OpenRouter</p>
                            </div>
                        </div>

                        <div className="space-y-2.5">
                            <input
                                type="password"
                                value={curPin}
                                onChange={e => setCurPin(e.target.value)}
                                placeholder="Code actuel"
                                autoFocus
                                required
                                className="w-full bg-[#0c1630] border border-white/10 focus:border-cyan-400 rounded-xl px-3.5 py-2.5 text-xs font-bold text-white focus:outline-none"
                            />
                            <input
                                type="password"
                                value={newPin}
                                onChange={e => setNewPin(e.target.value)}
                                placeholder="Nouveau code"
                                required
                                className="w-full bg-[#0c1630] border border-white/10 focus:border-cyan-400 rounded-xl px-3.5 py-2.5 text-xs font-bold text-white focus:outline-none"
                            />
                            <input
                                type="password"
                                value={confirmPin}
                                onChange={e => setConfirmPin(e.target.value)}
                                placeholder="Confirmer le nouveau code"
                                required
                                className="w-full bg-[#0c1630] border border-white/10 focus:border-cyan-400 rounded-xl px-3.5 py-2.5 text-xs font-bold text-white focus:outline-none"
                            />
                        </div>

                        {err && <p className="text-xs font-bold text-rose-400">{err}</p>}
                        {successMsg && <p className="text-xs font-bold text-emerald-400">{successMsg}</p>}

                        <div className="flex items-center justify-end gap-2 pt-1">
                            <button
                                type="button"
                                onClick={() => setIsChangeOpen(false)}
                                className="px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-xs font-bold text-slate-300"
                            >
                                Annuler
                            </button>
                            <button
                                type="submit"
                                className="px-4 py-2 rounded-xl bg-gradient-to-r from-cyan-500 to-emerald-500 text-slate-950 text-xs font-black"
                            >
                                Enregistrer
                            </button>
                        </div>
                    </form>
                </div>
            )}
        </>
    );
};

export const CopilotPasswordGateView: React.FC<{ onBack?: () => void; compactModal?: boolean }> = ({
    onBack,
    compactModal = false,
}) => {
    const [password, setPassword] = useState('');
    const [showPassword, setShowPassword] = useState(false);
    const [error, setError] = useState('');

    const handleUnlock = (e: React.FormEvent) => {
        e.preventDefault();
        if (verifyCopilotPassword(password)) {
            setError('');
            setPassword('');
            setCopilotSessionUnlocked(true);
        } else {
            setError('Mot de passe incorrect. Accès refusé.');
            setPassword('');
        }
    };

    return (
        <div
            className={
                compactModal
                    ? 'flex flex-col items-center justify-center h-full p-6 bg-[#060b18] text-white'
                    : 'min-h-[78vh] flex items-center justify-center p-4'
            }
        >
            <div className="w-full max-w-md rounded-3xl bg-[#070e20] border border-cyan-500/30 shadow-[0_25px_80px_rgba(0,0,0,0.85)] overflow-hidden">
                <div className="h-1.5 w-full bg-gradient-to-r from-cyan-500 via-emerald-400 to-blue-500" />
                <form onSubmit={handleUnlock} className="p-7 space-y-5">
                    <div className="flex items-center gap-3.5">
                        <div className="w-12 h-12 rounded-2xl bg-cyan-500/15 border border-cyan-500/35 flex items-center justify-center text-cyan-300 shrink-0 shadow-lg shadow-cyan-500/10">
                            <Lock className="w-5 h-5" />
                        </div>
                        <div>
                            <div className="flex items-center gap-1.5">
                                <span className="text-[10px] font-black uppercase tracking-widest text-cyan-400">
                                    Accès Restreint
                                </span>
                                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                            </div>
                            <h2 className="text-lg font-black text-white tracking-tight">PlanneX Copilot IA</h2>
                        </div>
                    </div>

                    <p className="text-xs text-slate-300 leading-relaxed">
                        L&apos;accès à l&apos;assistant d&apos;intelligence artificielle est protégé par mot de passe. Veuillez saisir le code d&apos;autorisation pour continuer.
                    </p>

                    <div className="space-y-2">
                        <label className="block text-[10px] font-black uppercase tracking-wider text-slate-400">
                            Mot de passe d&apos;accès
                        </label>
                        <div className="relative">
                            <input
                                type={showPassword ? 'text' : 'password'}
                                value={password}
                                onChange={e => {
                                    setPassword(e.target.value);
                                    if (error) setError('');
                                }}
                                placeholder="Saisir le mot de passe..."
                                autoFocus
                                className="w-full bg-[#0b152c] border border-white/15 focus:border-cyan-400 rounded-2xl pl-4 pr-11 py-3 text-sm font-bold text-white placeholder:text-slate-500 focus:outline-none transition-colors"
                            />
                            <button
                                type="button"
                                onClick={() => setShowPassword(v => !v)}
                                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white p-1"
                                tabIndex={-1}
                                aria-label="Afficher ou masquer le mot de passe"
                            >
                                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                            </button>
                        </div>
                        {error && (
                            <p className="text-xs font-bold text-rose-400 flex items-center gap-1.5 pt-0.5">
                                <span>⚠️</span>
                                <span>{error}</span>
                            </p>
                        )}
                    </div>

                    <div className="flex items-center justify-between gap-2.5 pt-2">
                        {onBack ? (
                            <button
                                type="button"
                                onClick={onBack}
                                className="px-4 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold text-slate-300 hover:text-white flex items-center gap-1.5 transition-all"
                            >
                                <ArrowLeft className="w-3.5 h-3.5" />
                                <span>Retour</span>
                            </button>
                        ) : (
                            <div />
                        )}
                        <button
                            type="submit"
                            disabled={!password.trim()}
                            className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-cyan-500 to-emerald-500 hover:from-cyan-400 hover:to-emerald-400 disabled:opacity-40 text-slate-950 font-black text-xs shadow-lg shadow-cyan-500/20 transition-all"
                        >
                            Déverrouiller Copilot →
                        </button>
                    </div>
                </form>
            </div>
        </div>
    );
};

