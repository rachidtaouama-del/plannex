import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
    MapPin, Navigation, Search, Compass, Circle, CheckCircle2,
    Filter, Wind, Droplets, AlertTriangle,
    Cloud, RefreshCw, X, ExternalLink, Map as MapIcon, FileText, QrCode, Layers
} from 'lucide-react';
import { QRCodeCanvas } from 'qrcode.react';
import {
    searchPlacesUniversal,
    reverseGeocodeRich,
    evaluateHseWeather,
    generateExecutiveLiveMapReportPDF,
    getGoogleMapsUrl,
    hasValidTaskGps,
    resolveTaskTeamLabel,
    WMO_CODES,
    HSE_MODE_LABELS,
    CATEGORY_BADGES,
    type HseWeatherMode,
    type SiteLocation,
    type PlaceSuggestion,
    type WeatherDay,
    type SiteWeather,
} from '../services/liveMapReportService';
import type { SchedulingTaskData } from '../types';

interface LiveNavigationPageProps {
    tasks: SchedulingTaskData[];
    onBack: () => void;
    projectId?: string;
    projectName?: string;
}

// ─── Storage & Parsing Helpers ────────────────────────────────────────────────
const RECENT_LOCS_KEY = 'planex_site_recent_locs_v1';
const DEFAULT_LOC_KEY = 'planex_site_loc_default_v1';
const projectLocKey = (projectId?: string) => (projectId ? `planex_site_loc_${projectId}` : DEFAULT_LOC_KEY);

const loadRecentLocations = (): SiteLocation[] => {
    try {
        const raw = localStorage.getItem(RECENT_LOCS_KEY);
        return raw ? JSON.parse(raw) : [];
    } catch {
        return [];
    }
};

const persistSiteLocation = (loc: SiteLocation, projectId?: string) => {
    try {
        if (projectId) {
            localStorage.setItem(projectLocKey(projectId), JSON.stringify(loc));
        }
        localStorage.setItem(DEFAULT_LOC_KEY, JSON.stringify(loc));
        const key = `${loc.lat.toFixed(4)},${loc.lng.toFixed(4)}`;
        const existing = loadRecentLocations().filter(x => `${x.lat.toFixed(4)},${x.lng.toFixed(4)}` !== key);
        localStorage.setItem(RECENT_LOCS_KEY, JSON.stringify([loc, ...existing].slice(0, 6)));
    } catch {
        // ignore storage quota errors
    }
};

const loadInitialSiteLocation = (
    projectId?: string,
    taskCoords?: { lat: number; lng: number } | null
): SiteLocation | null => {
    try {
        if (projectId) {
            const savedProj = localStorage.getItem(projectLocKey(projectId));
            if (savedProj) {
                const parsed = JSON.parse(savedProj);
                if (parsed && typeof parsed.lat === 'number' && typeof parsed.lng === 'number') return parsed;
            }
        }
        if (taskCoords) {
            return {
                lat: taskCoords.lat,
                lng: taskCoords.lng,
                name: 'Site Projet (Coordonnées DATA)',
                suggestedZoom: 16,
                source: 'tasks',
            };
        }
        const savedDefault = localStorage.getItem(DEFAULT_LOC_KEY);
        if (savedDefault) {
            const parsed = JSON.parse(savedDefault);
            if (parsed && typeof parsed.lat === 'number' && typeof parsed.lng === 'number') return parsed;
        }
    } catch {
        // ignore
    }
    return null;
};

/**
 * Extracts GPS coordinates from a Google Maps URL or raw "lat, lng" input.
 */
const parseCoordsOrMapsUrl = (raw: string): { lat: number; lng: number } | null => {
    const s = raw.trim();
    if (!s) return null;

    const validate = (latStr: string, lngStr: string) => {
        const lat = parseFloat(latStr);
        const lng = parseFloat(lngStr);
        if (!isNaN(lat) && !isNaN(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180 && (lat !== 0 || lng !== 0)) {
            return { lat, lng };
        }
        return null;
    };

    const pinMatch = s.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/);
    if (pinMatch) {
        const res = validate(pinMatch[1], pinMatch[2]);
        if (res) return res;
    }

    const atMatch = s.match(/@(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/);
    if (atMatch) {
        const res = validate(atMatch[1], atMatch[2]);
        if (res) return res;
    }

    const qMatch = s.match(/(?:[?&](?:q|ll|query|center)=|\/place\/)(-?\d+(?:\.\d+)?)(?:,|%2C|\s)+(-?\d+(?:\.\d+)?)/i);
    if (qMatch) {
        const res = validate(qMatch[1], qMatch[2]);
        if (res) return res;
    }

    const rawMatch = s.match(/^\s*(-?\d{1,2}(?:\.\d+)?)\s*[,;\s]+\s*(-?\d{1,3}(?:\.\d+)?)\s*$/);
    if (rawMatch) {
        return validate(rawMatch[1], rawMatch[2]);
    }

    return null;
};

const parseAnyDate = (raw: any): Date | null => {
    if (!raw && raw !== 0) return null;
    if (raw instanceof Date) return isNaN(raw.getTime()) ? null : raw;
    if (typeof raw === 'number') {
        const d = new Date(Math.round((raw - 25569) * 86400 * 1000));
        return isNaN(d.getTime()) ? null : d;
    }
    try {
        const d = new Date(String(raw));
        return isNaN(d.getTime()) ? null : d;
    } catch {
        return null;
    }
};

const fmtDate = (raw: any, includeTime = false): string => {
    const d = parseAnyDate(raw);
    if (!d) return '—';
    const datePart = d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: '2-digit' });
    if (!includeTime) return datePart;
    const timePart = d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
    return `${datePart} ${timePart}`;
};

const toIsoDate = (d: Date): string => d.toISOString().split('T')[0];

const resolveMaintenanceType = (task: SchedulingTaskData): string => {
    return String(task['Type de Maintenance'] || (task as any)['Type de maintenance'] || '').trim();
};

// ─── Lazy Leaflet Loader for Interactive Map Picker ───────────────────────────
let leafletPromise: Promise<any> | null = null;
const ensureLeafletLoaded = (): Promise<any> => {
    if ((window as any).L) return Promise.resolve((window as any).L);
    if (leafletPromise) return leafletPromise;

    leafletPromise = new Promise((resolve, reject) => {
        if (!document.getElementById('leaflet-cdn-css')) {
            const link = document.createElement('link');
            link.id = 'leaflet-cdn-css';
            link.rel = 'stylesheet';
            link.href = 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css';
            document.head.appendChild(link);
        }
        const script = document.createElement('script');
        script.src = 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js';
        script.async = true;
        script.onload = () => resolve((window as any).L);
        script.onerror = () => {
            leafletPromise = null;
            reject(new Error('Impossible de charger la carte interactive (vérifiez votre connexion internet).'));
        };
        document.head.appendChild(script);
    });
    return leafletPromise;
};

// ─── Shared Rich Place Suggestion Row ─────────────────────────────────────────
const PlaceSuggestionList: React.FC<{
    suggestions: PlaceSuggestion[];
    onPick: (s: PlaceSuggestion) => void;
    className?: string;
}> = ({ suggestions, onPick, className = '' }) => {
    if (suggestions.length === 0) return null;
    return (
        <div className={`bg-[#0f172a] border border-white/15 rounded-xl shadow-2xl overflow-hidden max-h-72 overflow-y-auto ${className}`}>
            {suggestions.map(s => {
                const badge = CATEGORY_BADGES[s.category] || CATEGORY_BADGES.landmark;
                return (
                    <button
                        key={s.id}
                        type="button"
                        onClick={() => onPick(s)}
                        className="w-full px-4 py-2.5 text-left hover:bg-blue-500/10 border-b border-white/5 last:border-b-0 flex items-center justify-between gap-3 transition-colors"
                    >
                        <div className="flex items-start gap-2.5 min-w-0 flex-1">
                            <span className={`mt-0.5 px-1.5 py-0.5 rounded text-[8px] font-black uppercase tracking-wider border shrink-0 ${badge.colorClass}`}>
                                {badge.short}
                            </span>
                            <div className="min-w-0 flex-1">
                                <div className="text-xs font-black text-white truncate">{s.name}</div>
                                {s.subtitle && <div className="text-[10px] text-slate-400 truncate">{s.subtitle}</div>}
                            </div>
                        </div>
                        <span className="text-[10px] font-mono text-emerald-400/90 shrink-0">
                            {s.latitude.toFixed(4)}, {s.longitude.toFixed(4)}
                        </span>
                    </button>
                );
            })}
        </div>
    );
};

// ─── Interactive Map Picker Modal (Satellite Hybride + Satellite Pur + Plan) ──
const InteractiveMapPickerModal: React.FC<{
    initialLocation: SiteLocation | null;
    onSelect: (loc: SiteLocation) => void;
    onClose: () => void;
}> = ({ initialLocation, onSelect, onClose }) => {
    const defaultLat = initialLocation?.lat ?? 33.595;
    const defaultLng = initialLocation?.lng ?? -7.618;
    const [pickedLat, setPickedLat] = useState<number>(defaultLat);
    const [pickedLng, setPickedLng] = useState<number>(defaultLng);
    const [pickedZoom, setPickedZoom] = useState<number>(initialLocation?.suggestedZoom ?? 16);
    const [siteLabel, setSiteLabel] = useState<string>(initialLocation?.name || '');
    const [siteAddress, setSiteAddress] = useState<string | undefined>(initialLocation?.addressLine);
    const [siteRegion, setSiteRegion] = useState<string | undefined>(initialLocation?.region);
    const [siteCountry, setSiteCountry] = useState<string | undefined>(initialLocation?.country);
    const [siteCategory, setSiteCategory] = useState<SiteLocation['category']>(initialLocation?.category);
    const [layerType, setLayerType] = useState<'hybrid' | 'satellite' | 'street'>('hybrid');
    const [mapReady, setMapReady] = useState(false);
    const [mapError, setMapError] = useState('');
    const [searchQuery, setSearchQuery] = useState('');
    const [suggestions, setSuggestions] = useState<PlaceSuggestion[]>([]);
    const [isSearching, setIsSearching] = useState(false);

    const mapContainerRef = useRef<HTMLDivElement | null>(null);
    const mapInstanceRef = useRef<any>(null);
    const markerRef = useRef<any>(null);
    const layerGroupRef = useRef<any>(null);

    const updatePointFromMap = useCallback(async (lat: number, lng: number, fly = false, zoom = 17) => {
        const cleanLat = Number(lat.toFixed(6));
        const cleanLng = Number(lng.toFixed(6));
        setPickedLat(cleanLat);
        setPickedLng(cleanLng);
        setPickedZoom(zoom);
        if (markerRef.current) {
            markerRef.current.setLatLng([cleanLat, cleanLng]);
        }
        if (fly && mapInstanceRef.current) {
            mapInstanceRef.current.setView([cleanLat, cleanLng], zoom);
        }
        const rev = await reverseGeocodeRich(cleanLat, cleanLng);
        if (rev) {
            setSiteLabel(rev.name);
            setSiteAddress(rev.addressLine);
            setSiteRegion(rev.region);
            setSiteCountry(rev.country);
            setSiteCategory(rev.category);
        } else {
            setSiteLabel(prev => prev || `Site (${cleanLat.toFixed(4)}, ${cleanLng.toFixed(4)})`);
        }
    }, []);

    useEffect(() => {
        let cancelled = false;
        ensureLeafletLoaded()
            .then(L => {
                if (cancelled || !mapContainerRef.current) return;
                const map = L.map(mapContainerRef.current, {
                    center: [defaultLat, defaultLng],
                    zoom: initialLocation ? (initialLocation.suggestedZoom ?? 15) : 7,
                    zoomControl: true,
                });
                mapInstanceRef.current = map;
                layerGroupRef.current = L.layerGroup().addTo(map);

                const customIcon = L.divIcon({
                    className: 'planex-map-pin',
                    html: `<div style="width:28px;height:28px;border-radius:50%;background:#10b981;border:3px solid #ffffff;box-shadow:0 4px 18px rgba(0,0,0,0.75);display:flex;align-items:center;justify-content:center;"><div style="width:7px;height:7px;border-radius:50%;background:#fff;"></div></div>`,
                    iconSize: [28, 28],
                    iconAnchor: [14, 14],
                });

                const marker = L.marker([defaultLat, defaultLng], { draggable: true, icon: customIcon }).addTo(map);
                markerRef.current = marker;

                marker.on('dragend', () => {
                    const pos = marker.getLatLng();
                    updatePointFromMap(pos.lat, pos.lng, false, map.getZoom());
                });

                map.on('click', (e: any) => {
                    updatePointFromMap(e.latlng.lat, e.latlng.lng, false, map.getZoom());
                });

                map.on('zoomend', () => {
                    setPickedZoom(map.getZoom());
                });

                setMapReady(true);
                setTimeout(() => map.invalidateSize(), 150);
            })
            .catch(err => {
                if (!cancelled) setMapError(err?.message || 'Erreur de chargement de la carte');
            });

        return () => {
            cancelled = true;
            if (mapInstanceRef.current) {
                try { mapInstanceRef.current.remove(); } catch { }
                mapInstanceRef.current = null;
            }
        };
    }, []);

    // Switch Hybride / Satellite / Plan layers
    useEffect(() => {
        const L = (window as any).L;
        const group = layerGroupRef.current;
        if (!L || !group || !mapReady) return;
        group.clearLayers();

        if (layerType === 'hybrid' || layerType === 'satellite') {
            L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
                maxZoom: 19,
                attribution: 'Esri Satellite',
            }).addTo(group);

            if (layerType === 'hybrid') {
                L.tileLayer('https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}', {
                    maxZoom: 19,
                }).addTo(group);
                L.tileLayer('https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', {
                    maxZoom: 19,
                }).addTo(group);
            }
        } else {
            L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}', {
                maxZoom: 19,
                attribution: 'Esri Street Map',
            }).addTo(group);
        }
    }, [layerType, mapReady]);

    // Universal Place + Monument + Factory + City search inside modal
    const parsedUrlCoords = useMemo(() => parseCoordsOrMapsUrl(searchQuery), [searchQuery]);

    useEffect(() => {
        const q = searchQuery.trim();
        if (q.length < 2 || parsedUrlCoords) {
            setSuggestions([]);
            return;
        }
        const timer = setTimeout(async () => {
            setIsSearching(true);
            try {
                const list = await searchPlacesUniversal(q);
                setSuggestions(list);
            } catch {
                setSuggestions([]);
            } finally {
                setIsSearching(false);
            }
        }, 280);
        return () => clearTimeout(timer);
    }, [searchQuery, parsedUrlCoords]);

    const handlePickSuggestion = (s: PlaceSuggestion) => {
        setPickedLat(Number(s.latitude.toFixed(6)));
        setPickedLng(Number(s.longitude.toFixed(6)));
        setPickedZoom(s.suggestedZoom);
        setSiteLabel(s.name);
        setSiteAddress(s.subtitle);
        setSiteRegion(s.region);
        setSiteCountry(s.country);
        setSiteCategory(s.category);
        if (markerRef.current) markerRef.current.setLatLng([s.latitude, s.longitude]);
        if (mapInstanceRef.current) mapInstanceRef.current.setView([s.latitude, s.longitude], s.suggestedZoom);
        setSuggestions([]);
        setSearchQuery('');
    };

    return (
        <div className="fixed inset-0 z-[500] flex items-center justify-center p-4 bg-black/85">
            <div className="w-full max-w-4xl bg-[#0b1222] border border-white/15 rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
                {/* Header */}
                <div className="px-6 py-4 border-b border-white/10 flex flex-wrap items-center justify-between gap-3 bg-[#070c18]">
                    <div className="flex items-center gap-3">
                        <div className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
                            <MapIcon size={18} />
                        </div>
                        <div>
                            <h3 className="text-xs font-black text-white uppercase tracking-widest">Sélectionner un Lieu, Site Industriel ou Ville</h3>
                            <p className="text-[10px] text-slate-400">Ex: Mosquée Hassan II, Complexe Jorf Lasfar, Port Tanger Med, adresse ou clic direct</p>
                        </div>
                    </div>
                    <div className="flex items-center gap-2">
                        <div className="flex items-center bg-black/50 border border-white/10 rounded-xl p-1">
                            <button
                                onClick={() => setLayerType('hybrid')}
                                className={`px-3 py-1.5 rounded-lg text-[9px] font-black uppercase tracking-widest transition-all flex items-center gap-1.5 ${layerType === 'hybrid' ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-white'}`}
                            >
                                <Layers size={11} /> Satellite + Noms
                            </button>
                            <button
                                onClick={() => setLayerType('satellite')}
                                className={`px-2.5 py-1.5 rounded-lg text-[9px] font-black uppercase tracking-widest transition-all ${layerType === 'satellite' ? 'bg-teal-600 text-white' : 'text-slate-400 hover:text-white'}`}
                            >
                                Satellite Pur
                            </button>
                            <button
                                onClick={() => setLayerType('street')}
                                className={`px-3 py-1.5 rounded-lg text-[9px] font-black uppercase tracking-widest transition-all flex items-center gap-1.5 ${layerType === 'street' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'}`}
                            >
                                <MapIcon size={11} /> Plan
                            </button>
                        </div>
                        <button onClick={onClose} className="w-8 h-8 rounded-xl bg-white/5 hover:bg-white/10 text-slate-400 hover:text-white flex items-center justify-center">
                            <X size={16} />
                        </button>
                    </div>
                </div>

                {/* Universal Place Search Bar inside modal */}
                <div className="px-6 py-3 bg-[#090f1d] border-b border-white/5 relative z-[1000]">
                    <div className="relative">
                        <Search size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-500" />
                        <input
                            type="text"
                            value={searchQuery}
                            onChange={e => setSearchQuery(e.target.value)}
                            onKeyDown={e => {
                                if (e.key === 'Enter') {
                                    if (parsedUrlCoords) {
                                        updatePointFromMap(parsedUrlCoords.lat, parsedUrlCoords.lng, true, 17);
                                        setSearchQuery('');
                                    } else if (suggestions.length > 0) {
                                        handlePickSuggestion(suggestions[0]);
                                    }
                                }
                            }}
                            placeholder="Rechercher un lieu précis (ex: Mosquée Hassan II, Usine, Port, Aéroport), une ville ou un lien Google Maps..."
                            className="w-full bg-white/[0.04] border border-white/10 focus:border-emerald-500/50 rounded-xl pl-10 pr-9 py-2.5 text-xs text-white focus:outline-none"
                        />
                        {isSearching && <RefreshCw size={13} className="animate-spin text-emerald-400 absolute right-3.5 top-1/2 -translate-y-1/2" />}
                    </div>

                    {parsedUrlCoords && (
                        <button
                            onClick={() => {
                                updatePointFromMap(parsedUrlCoords.lat, parsedUrlCoords.lng, true, 17);
                                setSearchQuery('');
                            }}
                            className="mt-2 w-full px-4 py-2.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 text-xs font-bold flex items-center justify-between"
                        >
                            <span>📍 Point GPS détecté : {parsedUrlCoords.lat.toFixed(5)}, {parsedUrlCoords.lng.toFixed(5)}</span>
                            <span className="text-[10px] font-black uppercase tracking-widest bg-emerald-500 text-black px-2.5 py-1 rounded-lg">Centrer sur ce point</span>
                        </button>
                    )}

                    {suggestions.length > 0 && (
                        <PlaceSuggestionList
                            suggestions={suggestions}
                            onPick={handlePickSuggestion}
                            className="absolute left-6 right-6 top-full mt-1 z-[1100]"
                        />
                    )}
                </div>

                {/* Map Canvas */}
                <div className="relative w-full h-[390px] bg-[#050810]">
                    {mapError ? (
                        <div className="inset-0 absolute flex flex-col items-center justify-center text-center p-6">
                            <p className="text-xs font-bold text-rose-400 mb-2">{mapError}</p>
                            <p className="text-[11px] text-slate-500">Vous pouvez quand même saisir un lieu ou des coordonnées manuellement.</p>
                        </div>
                    ) : (
                        <div ref={mapContainerRef} className="w-full h-full" />
                    )}
                </div>

                {/* Footer: Editable Site Name + Address + Coords + Confirm */}
                <div className="px-6 py-4 bg-[#070c18] border-t border-white/10 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-4">
                    <div className="flex-1 flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                        <div className="flex-1">
                            <label className="text-[8px] font-black text-slate-500 uppercase tracking-widest block mb-1">
                                Nom du Lieu / Site / Usine (affiché sur le rapport)
                            </label>
                            <input
                                type="text"
                                value={siteLabel}
                                onChange={e => setSiteLabel(e.target.value)}
                                placeholder="Ex: Mosquée Hassan II / Complexe Jorf Lasfar"
                                className="w-full bg-white/[0.04] border border-white/10 focus:border-emerald-500/50 rounded-xl px-3.5 py-2 text-xs font-bold text-white focus:outline-none"
                            />
                            {siteAddress && (
                                <p className="text-[9px] text-slate-400 truncate mt-1">📍 {siteAddress}</p>
                            )}
                        </div>
                        <div className="sm:w-52">
                            <label className="text-[8px] font-black text-slate-500 uppercase tracking-widest block mb-1">Coordonnées GPS</label>
                            <div className="px-3 py-2 rounded-xl bg-black/40 border border-white/5 text-[11px] font-mono text-emerald-400 flex items-center justify-between">
                                <span>{pickedLat.toFixed(5)}, {pickedLng.toFixed(5)}</span>
                                <a
                                    href={getGoogleMapsUrl(pickedLat, pickedLng)}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    title="Vérifier sur Google Maps"
                                    className="text-slate-400 hover:text-white"
                                >
                                    <ExternalLink size={12} />
                                </a>
                            </div>
                        </div>
                    </div>

                    <div className="flex items-center gap-2 justify-end">
                        <button
                            onClick={onClose}
                            className="px-4 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 text-slate-300 text-[10px] font-black uppercase tracking-widest"
                        >
                            Annuler
                        </button>
                        <button
                            onClick={() =>
                                onSelect({
                                    lat: pickedLat,
                                    lng: pickedLng,
                                    name: siteLabel.trim() || `Site (${pickedLat.toFixed(4)}, ${pickedLng.toFixed(4)})`,
                                    addressLine: siteAddress,
                                    region: siteRegion,
                                    country: siteCountry,
                                    category: siteCategory || 'landmark',
                                    suggestedZoom: pickedZoom,
                                    source: 'map',
                                })
                            }
                            className="px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black text-[10px] font-black uppercase tracking-widest shadow-lg shadow-emerald-900/30"
                        >
                            ✓ Valider ce Lieu
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
};

// ─── Weather Fetch (16 Days Loaded Once for Instant 7/10/14/16 Switching) ─────
const fetchWeather = async (lat: number, lng: number): Promise<SiteWeather> => {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&daily=temperature_2m_max,temperature_2m_min,windspeed_10m_max,windgusts_10m_max,precipitation_probability_max,precipitation_sum,weathercode&current_weather=true&windspeed_unit=kmh&timezone=auto&forecast_days=16`;
    const res = await fetch(url);
    if (!res.ok) throw new Error('API');
    const data = await res.json();
    const daily = data.daily;
    const dayNames = ['DIM', 'LUN', 'MAR', 'MER', 'JEU', 'VEN', 'SAM'];
    const forecast: WeatherDay[] = (daily.time as string[]).map((dateStr, i) => {
        const base = {
            maxTemp: daily.temperature_2m_max?.[i] ?? 20,
            minTemp: daily.temperature_2m_min?.[i] ?? 10,
            windSpeed: daily.windspeed_10m_max?.[i] ?? 0,
            windGusts: daily.windgusts_10m_max?.[i] ?? daily.windspeed_10m_max?.[i] ?? 0,
            precipProb: daily.precipitation_probability_max?.[i] ?? 0,
            precipSum: daily.precipitation_sum?.[i] ?? 0,
            weatherCode: daily.weathercode?.[i] ?? 0,
        };
        const { status, alerts } = evaluateHseWeather(base, 'general');
        const [yyyy, mm, dd] = dateStr.split('-').map(Number);
        const d = new Date(yyyy, (mm || 1) - 1, dd || 1);
        const shortDate = `${String(dd).padStart(2, '0')}/${String(mm).padStart(2, '0')}`;
        return {
            date: dateStr,
            label: i === 0 ? 'AUJ.' : dayNames[d.getDay()],
            shortDate,
            ...base,
            status,
            alerts,
        };
    });
    return {
        current: {
            temp: data.current_weather?.temperature ?? 0,
            wind: data.current_weather?.windspeed ?? 0,
            precipProb: forecast[0]?.precipProb ?? 0,
            weatherCode: data.current_weather?.weathercode ?? 0,
            label: WMO_CODES[data.current_weather?.weathercode]?.label || 'Dégagé',
        },
        forecast,
        lat,
        lng,
        loadedAt: new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }),
    };
};

// ─── Weather Dashboard Card ──────────────────────────────────────────────────
const WeatherDashboard: React.FC<{
    activeLocation: SiteLocation | null;
    onSelectLocation: (loc: SiteLocation) => void;
    onOpenMapPicker: () => void;
    forecastDays: number;
    onChangeForecastDays: (d: number) => void;
    mode: HseWeatherMode;
    onChangeMode: (m: HseWeatherMode) => void;
    onWeatherLoaded: (w: SiteWeather | null) => void;
    onExportWeatherPdf: () => void;
    isExportingPdf: boolean;
}> = ({
    activeLocation,
    onSelectLocation,
    onOpenMapPicker,
    forecastDays,
    onChangeForecastDays,
    mode,
    onChangeMode,
    onWeatherLoaded,
    onExportWeatherPdf,
    isExportingPdf,
}) => {
    const [wx, setWx] = useState<SiteWeather | null>(null);
    const [loading, setLoading] = useState(false);
    const [fetchErr, setFetchErr] = useState('');
    const [activeDayIdx, setActiveDayIdx] = useState(0);
    const [isEditingLocation, setIsEditingLocation] = useState(!activeLocation);

    const [placeInput, setPlaceInput] = useState('');
    const [suggestions, setSuggestions] = useState<PlaceSuggestion[]>([]);
    const [geoSearching, setGeoSearching] = useState(false);
    const [geoError, setGeoError] = useState('');
    const [recentLocs, setRecentLocs] = useState<SiteLocation[]>(() => loadRecentLocations());

    useEffect(() => {
        if (activeLocation) {
            setIsEditingLocation(false);
            setRecentLocs(loadRecentLocations());
        } else {
            setIsEditingLocation(true);
        }
    }, [activeLocation?.lat, activeLocation?.lng, activeLocation?.name]);

    const load = useCallback(async () => {
        if (!activeLocation) return;
        setLoading(true);
        setFetchErr('');
        try {
            const data = await fetchWeather(activeLocation.lat, activeLocation.lng);
            setWx(data);
            onWeatherLoaded(data);
        } catch {
            setFetchErr('Impossible de récupérer la météo (vérifiez la connexion internet).');
        } finally {
            setLoading(false);
        }
    }, [activeLocation?.lat, activeLocation?.lng, onWeatherLoaded]);

    useEffect(() => {
        load();
    }, [load]);

    // Universal Place + Landmark + Factory + City autocomplete
    const parsedDirectCoords = useMemo(() => parseCoordsOrMapsUrl(placeInput), [placeInput]);

    useEffect(() => {
        const q = placeInput.trim();
        if (q.length < 2 || parsedDirectCoords) {
            setSuggestions([]);
            return;
        }
        const timer = setTimeout(async () => {
            setGeoSearching(true);
            setGeoError('');
            try {
                const list = await searchPlacesUniversal(q);
                setSuggestions(list);
            } catch {
                setSuggestions([]);
            } finally {
                setGeoSearching(false);
            }
        }, 280);
        return () => clearTimeout(timer);
    }, [placeInput, parsedDirectCoords]);

    const applyDirectCoords = async (lat: number, lng: number) => {
        setGeoSearching(true);
        const rev = await reverseGeocodeRich(lat, lng);
        setGeoSearching(false);
        const loc: SiteLocation = {
            lat: Number(lat.toFixed(6)),
            lng: Number(lng.toFixed(6)),
            name: rev?.name || `Site GPS (${lat.toFixed(4)}, ${lng.toFixed(4)})`,
            addressLine: rev?.addressLine,
            region: rev?.region,
            country: rev?.country,
            category: rev?.category || 'landmark',
            suggestedZoom: 17,
            source: 'manual',
        };
        setPlaceInput('');
        setSuggestions([]);
        onSelectLocation(loc);
    };

    const pickSuggestion = (s: PlaceSuggestion) => {
        setPlaceInput('');
        setSuggestions([]);
        onSelectLocation({
            lat: s.latitude,
            lng: s.longitude,
            name: s.name,
            addressLine: s.subtitle,
            region: s.region,
            country: s.country,
            category: s.category,
            suggestedZoom: s.suggestedZoom,
            source: 'manual',
        });
    };

    const handlePlaceSubmit = async () => {
        const q = placeInput.trim();
        if (!q) return;
        if (parsedDirectCoords) {
            await applyDirectCoords(parsedDirectCoords.lat, parsedDirectCoords.lng);
            return;
        }
        if (suggestions.length > 0) {
            pickSuggestion(suggestions[0]);
            return;
        }
        setGeoSearching(true);
        setGeoError('');
        try {
            const list = await searchPlacesUniversal(q);
            if (!list.length) {
                setGeoError('Lieu introuvable. Essayez un autre nom, collez un lien Google Maps ou choisissez directement sur la carte.');
                return;
            }
            pickSuggestion(list[0]);
        } catch {
            setGeoError('Erreur de recherche. Vérifiez votre connexion internet.');
        } finally {
            setGeoSearching(false);
        }
    };

    const visibleDays = useMemo(() => (wx ? wx.forecast.slice(0, forecastDays) : []), [wx, forecastDays]);

    useEffect(() => {
        if (activeDayIdx >= visibleDays.length && visibleDays.length > 0) {
            setActiveDayIdx(0);
        }
    }, [visibleDays.length, activeDayIdx]);

    const summaryStats = useMemo(() => {
        let safe = 0;
        let warning = 0;
        let danger = 0;
        let maxWind = 0;
        let maxGust = 0;
        let totalRain = 0;
        visibleDays.forEach(d => {
            const st = evaluateHseWeather(d, mode).status;
            if (st === 'danger') danger++;
            else if (st === 'warning') warning++;
            else safe++;
            if (d.windSpeed > maxWind) maxWind = d.windSpeed;
            if (d.windGusts > maxGust) maxGust = d.windGusts;
            totalRain += d.precipSum || 0;
        });
        return { safe, warning, danger, maxWind, maxGust, totalRain };
    }, [visibleDays, mode]);

    const activeDay = visibleDays[activeDayIdx] || visibleDays[0];
    const activeDayEval = activeDay ? evaluateHseWeather(activeDay, mode) : { status: 'safe' as const, alerts: [] };

    const locationTitle = activeLocation
        ? [activeLocation.name, activeLocation.region, activeLocation.country]
              .filter(Boolean)
              .filter((v, idx, arr) => arr.indexOf(v) === idx)
              .join(', ')
        : null;

    return (
        <div className="px-5 py-4 shrink-0">
            <div className="bg-[#0b1220] border border-white/10 rounded-[1.75rem] overflow-visible shadow-2xl flex flex-col">
                {/* Top Header */}
                <div className="px-6 py-4 flex flex-wrap items-center justify-between gap-4 border-b border-white/5">
                    <div className="flex items-center gap-3 min-w-0">
                        <div className="w-9 h-9 rounded-xl bg-blue-500/10 flex items-center justify-center border border-blue-500/20 shrink-0">
                            <Cloud size={17} className="text-blue-400" />
                        </div>
                        <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                                <h2 className="text-[11px] font-black text-white uppercase tracking-widest">
                                    Site & Météo Opérationnelle
                                </h2>
                                {activeLocation && (
                                    <a
                                        href={getGoogleMapsUrl(activeLocation.lat, activeLocation.lng)}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="px-2.5 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/25 text-emerald-400 text-[9px] font-bold flex items-center gap-1 hover:bg-emerald-500/20 transition-colors"
                                        title="Ouvrir ce lieu exact dans Google Maps"
                                    >
                                        <MapPin size={9} />
                                        <span className="truncate max-w-[300px]">{locationTitle}</span>
                                        <ExternalLink size={8} />
                                    </a>
                                )}
                            </div>
                            <p className="text-[9px] text-slate-500 font-bold truncate">
                                {activeLocation
                                    ? `${activeLocation.addressLine ? activeLocation.addressLine + ' · ' : ''}GPS ${activeLocation.lat.toFixed(4)}, ${activeLocation.lng.toFixed(4)} · Horizon ${forecastDays}J · Màj ${wx?.loadedAt || '--:--'}`
                                    : 'Recherchez un lieu précis (ex: Mosquée Hassan II, Usine, Port), une ville, ou cliquez sur la carte'}
                            </p>
                        </div>
                    </div>

                    <div className="flex items-center gap-2 flex-wrap">
                        {/* Operational Mode Selector */}
                        {activeLocation && (
                            <div className="flex items-center gap-1 p-1 bg-black/40 rounded-xl border border-white/5">
                                {(
                                    [
                                        ['general', 'Général', 'bg-blue-600'],
                                        ['crane', 'Grue / Levage', 'bg-amber-600'],
                                        ['welding', 'Soudage / Ext.', 'bg-purple-600'],
                                        ['concrete', 'Béton / Réfract.', 'bg-orange-600'],
                                    ] as [HseWeatherMode, string, string][]
                                ).map(([mKey, mLbl, activeBg]) => (
                                    <button
                                        key={mKey}
                                        onClick={() => onChangeMode(mKey)}
                                        className={`px-2.5 py-1.5 rounded-lg text-[9px] font-black uppercase tracking-wider transition-all ${mode === mKey ? `${activeBg} text-white shadow` : 'text-slate-500 hover:text-white'}`}
                                    >
                                        {mLbl}
                                    </button>
                                ))}
                            </div>
                        )}

                        {/* Forecast Horizon Selector (Default 14 Days) */}
                        {activeLocation && (
                            <div className="flex items-center gap-1 bg-black/40 border border-white/5 rounded-xl px-2.5 py-1">
                                <span className="text-[8px] font-black text-slate-500 uppercase tracking-widest mr-1">Horizon</span>
                                {[7, 10, 14, 16].map(d => (
                                    <button
                                        key={d}
                                        onClick={() => onChangeForecastDays(d)}
                                        className={`px-2 h-6 rounded-md text-[9px] font-black transition-all ${forecastDays === d ? 'bg-blue-600 text-white' : 'text-slate-500 hover:text-white'}`}
                                    >
                                        {d}J
                                    </button>
                                ))}
                            </div>
                        )}

                        {/* Interactive Map Picker Button */}
                        <button
                            onClick={onOpenMapPicker}
                            className="px-3 py-1.5 rounded-xl text-[9px] font-black text-emerald-400 bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/25 transition-all uppercase tracking-widest flex items-center gap-1.5"
                        >
                            <MapIcon size={11} /> Carte Satellite
                        </button>

                        {/* Toggle Place / City Selector */}
                        {activeLocation && (
                            <button
                                onClick={() => setIsEditingLocation(v => !v)}
                                className={`px-3 py-1.5 rounded-xl text-[9px] font-black border transition-all uppercase tracking-widest flex items-center gap-1.5 ${isEditingLocation ? 'bg-blue-600 text-white border-blue-500' : 'text-slate-400 hover:text-white border-white/10 hover:border-white/20'}`}
                            >
                                <Search size={10} /> Changer de lieu
                            </button>
                        )}

                        {/* Direct Executive Dossier (Maps + Charts + 14J Matrix) PDF Button */}
                        {wx && activeLocation && (
                            <button
                                onClick={onExportWeatherPdf}
                                disabled={isExportingPdf}
                                className="px-3.5 py-1.5 rounded-xl text-[9px] font-black bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white transition-all uppercase tracking-widest flex items-center gap-1.5 shadow-lg shadow-blue-900/30"
                                title="Exporter le Dossier Complet : Cartes Satellite & Plan + Graphiques + Matrice HSE 14 Jours"
                            >
                                {isExportingPdf ? <RefreshCw size={11} className="animate-spin" /> : <FileText size={11} />}
                                {isExportingPdf ? 'Cartes & PDF...' : `Dossier Cartes & Météo ${forecastDays}J`}
                            </button>
                        )}

                        {activeLocation && (
                            <button onClick={load} className="p-2 text-slate-500 hover:text-white transition-colors" title="Actualiser la météo">
                                <RefreshCw size={13} className={loading ? 'animate-spin text-blue-400' : ''} />
                            </button>
                        )}
                    </div>
                </div>

                {/* Collapsible / Initial Universal Place & City Selector */}
                {isEditingLocation && (
                    <div className="px-6 py-5 bg-[#080d19] border-b border-white/5 relative z-30">
                        <div className="flex items-center justify-between mb-2.5">
                            <p className="text-[9px] text-emerald-400 uppercase tracking-widest font-black">
                                📍 Rechercher un Lieu précis (Monument, Usine, Port, Adresse), une Ville ou un Lien Google Maps
                            </p>
                            {activeLocation && (
                                <button onClick={() => setIsEditingLocation(false)} className="text-[9px] font-bold text-slate-500 hover:text-white">
                                    Fermer
                                </button>
                            )}
                        </div>

                        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 relative">
                            <div className="relative flex-1">
                                <Search size={13} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-500" />
                                <input
                                    type="text"
                                    value={placeInput}
                                    onChange={e => setPlaceInput(e.target.value)}
                                    onKeyDown={e => e.key === 'Enter' && handlePlaceSubmit()}
                                    placeholder="Ex: Mosquée Hassan II, Complexe Jorf Lasfar, Port Tanger Med, Casablanca, lien Google Maps..."
                                    className="w-full bg-white/[0.04] border border-white/10 focus:border-blue-500/50 rounded-xl pl-9 pr-9 py-2.5 text-xs text-white font-medium focus:outline-none placeholder:text-slate-600"
                                />
                                {geoSearching && <RefreshCw size={13} className="animate-spin text-blue-400 absolute right-3.5 top-1/2 -translate-y-1/2" />}

                                {/* Universal Rich Autocomplete Dropdown */}
                                {suggestions.length > 0 && (
                                    <PlaceSuggestionList
                                        suggestions={suggestions}
                                        onPick={pickSuggestion}
                                        className="absolute left-0 right-0 top-full mt-1.5 z-50"
                                    />
                                )}
                            </div>

                            <button
                                onClick={handlePlaceSubmit}
                                disabled={geoSearching || !placeInput.trim()}
                                className="px-5 py-2.5 bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white font-black text-[10px] uppercase tracking-widest rounded-xl transition-all flex items-center justify-center gap-2 shrink-0"
                            >
                                {geoSearching ? <RefreshCw size={12} className="animate-spin" /> : <Cloud size={12} />}
                                Charger ce Lieu
                            </button>

                            <button
                                onClick={onOpenMapPicker}
                                className="px-4 py-2.5 bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 font-black text-[10px] uppercase tracking-widest rounded-xl transition-all flex items-center justify-center gap-2 shrink-0"
                            >
                                <MapIcon size={12} /> Choisir sur Carte
                            </button>
                        </div>

                        {/* Direct Google Maps URL / Coords Detection Banner */}
                        {parsedDirectCoords && (
                            <div className="mt-2.5 px-4 py-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-between gap-3">
                                <span className="text-xs font-bold text-emerald-300">
                                    📍 Point GPS détecté : <span className="font-mono">{parsedDirectCoords.lat.toFixed(5)}, {parsedDirectCoords.lng.toFixed(5)}</span>
                                </span>
                                <button
                                    onClick={() => applyDirectCoords(parsedDirectCoords.lat, parsedDirectCoords.lng)}
                                    className="px-3.5 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-black text-[10px] font-black uppercase tracking-widest"
                                >
                                    Utiliser ce point GPS
                                </button>
                            </div>
                        )}

                        {geoError && <p className="text-[10px] text-rose-400 font-bold mt-2">{geoError}</p>}

                        {/* Recent / Saved Sites Quick Chips */}
                        {recentLocs.length > 0 && (
                            <div className="mt-3 flex items-center gap-2 flex-wrap">
                                <span className="text-[9px] font-black text-slate-600 uppercase tracking-widest">Lieux récents :</span>
                                {recentLocs.map((r, idx) => (
                                    <button
                                        key={`${r.lat}-${r.lng}-${idx}`}
                                        onClick={() => onSelectLocation(r)}
                                        className="px-2.5 py-1 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] border border-white/10 text-[10px] font-bold text-slate-300 hover:text-white flex items-center gap-1.5 transition-all"
                                    >
                                        <MapPin size={9} className="text-emerald-400" />
                                        <span>{r.name}</span>
                                        {r.country && <span className="text-slate-500 text-[9px]">({r.country})</span>}
                                    </button>
                                ))}
                            </div>
                        )}
                    </div>
                )}

                {/* Weather Content */}
                {!activeLocation ? null : loading && !wx ? (
                    <div className="px-8 py-10 flex items-center justify-center gap-3 text-slate-500">
                        <RefreshCw size={18} className="animate-spin text-blue-400" />
                        <span className="text-[11px] font-bold uppercase tracking-widest">Chargement des prévisions {forecastDays} jours...</span>
                    </div>
                ) : fetchErr && !wx ? (
                    <div className="px-6 py-6 text-center text-xs font-bold text-rose-400">{fetchErr}</div>
                ) : wx ? (
                    <>
                        {/* Current Weather + 14-Day HSE Summary Strip */}
                        <div className="px-6 py-4 flex flex-wrap items-center justify-between gap-6 border-b border-white/5 bg-white/[0.01]">
                            <div className="flex items-center gap-5">
                                <span className="text-5xl">{WMO_CODES[wx.current.weatherCode || 0]?.icon || '🌤️'}</span>
                                <div>
                                    <div className="flex items-baseline gap-1">
                                        <span className="text-4xl font-black text-white">{wx.current.temp.toFixed(0)}</span>
                                        <span className="text-lg font-bold text-slate-500">°C</span>
                                        <span className="ml-2 text-[10px] font-black text-slate-400 uppercase tracking-widest">{wx.current.label}</span>
                                    </div>
                                    <div className="flex items-center gap-4 mt-1 text-[11px] font-bold text-slate-400">
                                        <span className="flex items-center gap-1 text-cyan-400"><Wind size={12} /> {wx.current.wind.toFixed(0)} km/h</span>
                                        <span className="flex items-center gap-1 text-blue-400"><Droplets size={12} /> {wx.current.precipProb}% pluie</span>
                                    </div>
                                </div>
                            </div>

                            {/* 14-Day HSE Operational Summary Pills */}
                            <div className="flex items-center gap-2.5 flex-wrap">
                                <div className="px-3.5 py-2 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-center min-w-[95px]">
                                    <div className="text-base font-black text-emerald-400 leading-none">{summaryStats.safe} j</div>
                                    <div className="text-[8px] font-black text-emerald-300/70 uppercase tracking-widest mt-1">Favorables</div>
                                </div>
                                <div className="px-3.5 py-2 rounded-xl bg-amber-500/10 border border-amber-500/25 text-center min-w-[95px]">
                                    <div className="text-base font-black text-amber-400 leading-none">{summaryStats.warning} j</div>
                                    <div className="text-[8px] font-black text-amber-300/70 uppercase tracking-widest mt-1">Vigilance</div>
                                </div>
                                <div className="px-3.5 py-2 rounded-xl bg-rose-500/10 border border-rose-500/25 text-center min-w-[95px]">
                                    <div className="text-base font-black text-rose-400 leading-none">{summaryStats.danger} j</div>
                                    <div className="text-[8px] font-black text-rose-300/70 uppercase tracking-widest mt-1">Critiques</div>
                                </div>
                                <div className="px-3.5 py-2 rounded-xl bg-white/[0.03] border border-white/10 text-center min-w-[110px]">
                                    <div className="text-sm font-black text-cyan-300 leading-none">
                                        {summaryStats.maxWind.toFixed(0)} <span className="text-[10px] text-slate-400">km/h</span>
                                    </div>
                                    <div className="text-[8px] font-black text-slate-500 uppercase tracking-widest mt-1">
                                        Pic Vent (Raf. {summaryStats.maxGust.toFixed(0)})
                                    </div>
                                </div>
                            </div>
                        </div>

                        {/* 7-column Grid (2 clean rows of 7 for 14 Days) */}
                        <div className="px-6 py-4 grid grid-cols-2 sm:grid-cols-4 md:grid-cols-7 gap-2.5">
                            {visibleDays.map((d, i) => {
                                const { status } = evaluateHseWeather(d, mode);
                                const isSelected = activeDayIdx === i;
                                const statusColors =
                                    status === 'danger'
                                        ? 'border-rose-500/40 bg-rose-500/[0.06]'
                                        : status === 'warning'
                                        ? 'border-amber-500/35 bg-amber-500/[0.04]'
                                        : 'border-white/[0.07] bg-white/[0.015]';
                                const dotColor =
                                    status === 'danger' ? 'bg-rose-500' : status === 'warning' ? 'bg-amber-400' : 'bg-emerald-400';

                                return (
                                    <button
                                        key={d.date}
                                        onClick={() => setActiveDayIdx(i)}
                                        className={`relative flex flex-col items-center py-3 px-2 rounded-2xl border transition-all ${statusColors} ${isSelected ? 'ring-2 ring-blue-500 border-blue-400 bg-blue-500/10' : 'hover:border-white/25'}`}
                                    >
                                        <span className={`absolute top-2.5 right-2.5 w-2 h-2 rounded-full ${dotColor}`} />
                                        <span className="text-[10px] font-black text-white uppercase tracking-wider">{d.label}</span>
                                        <span className="text-[9px] font-mono text-slate-500 mb-1.5">{d.shortDate}</span>
                                        <span className="text-2xl mb-1.5">{WMO_CODES[d.weatherCode]?.icon || '🌤️'}</span>
                                        <div className="flex items-baseline gap-1 mb-1">
                                            <span className="text-sm font-black text-white">{d.maxTemp.toFixed(0)}°</span>
                                            <span className="text-[10px] font-bold text-slate-500">/{d.minTemp.toFixed(0)}°</span>
                                        </div>
                                        <div className="flex items-center gap-2 text-[9px] font-bold text-slate-400">
                                            <span className="flex items-center gap-0.5 text-cyan-400/90"><Wind size={9} />{d.windSpeed.toFixed(0)}</span>
                                            <span className="flex items-center gap-0.5 text-blue-400/90"><Droplets size={9} />{d.precipProb}%</span>
                                        </div>
                                    </button>
                                );
                            })}
                        </div>

                        {/* Selected Day Multi-Trade HSE Diagnostic Footer */}
                        {activeDay && (
                            <div className="px-6 py-3.5 bg-black/40 border-t border-white/5 flex flex-col lg:flex-row lg:items-center justify-between gap-3 rounded-b-[1.75rem]">
                                <div className="flex-1">
                                    <div className="flex items-center gap-2 mb-1">
                                        <AlertTriangle
                                            size={13}
                                            className={
                                                activeDayEval.status === 'danger'
                                                    ? 'text-rose-500'
                                                    : activeDayEval.status === 'warning'
                                                    ? 'text-amber-400'
                                                    : 'text-emerald-400'
                                            }
                                        />
                                        <span className="text-[10px] font-black text-white uppercase tracking-widest">
                                            Diagnostic HSE ({HSE_MODE_LABELS[mode]}) — {activeDay.label} {activeDay.shortDate}
                                        </span>
                                        <span className="text-[10px] text-slate-500 font-mono">
                                            (Vent {activeDay.windSpeed.toFixed(0)} km/h · Rafales {activeDay.windGusts.toFixed(0)} km/h · Pluie {activeDay.precipProb}% / {activeDay.precipSum.toFixed(1)} mm)
                                        </span>
                                    </div>
                                    {activeDayEval.alerts.length > 0 ? (
                                        <ul className="flex flex-wrap gap-x-5 gap-y-1">
                                            {activeDayEval.alerts.map((a, idx) => (
                                                <li key={idx} className="text-[11px] font-bold text-amber-200/90 flex items-center gap-1.5">
                                                    <span className="w-1.5 h-1.5 bg-rose-500 rounded-full" /> {a}
                                                </li>
                                            ))}
                                        </ul>
                                    ) : (
                                        <p className="text-[11px] font-bold text-emerald-400">
                                            Aucune restriction météo — Conditions opérationnelles favorables pour {HSE_MODE_LABELS[mode].toLowerCase()}.
                                        </p>
                                    )}
                                </div>

                                {/* Quick 3-trade badges for the active day */}
                                <div className="flex items-center gap-2 shrink-0 flex-wrap">
                                    {(
                                        [
                                            ['Levage', evaluateHseWeather(activeDay, 'crane').status],
                                            ['Soudage/Ext.', evaluateHseWeather(activeDay, 'welding').status],
                                            ['Béton/Réf.', evaluateHseWeather(activeDay, 'concrete').status],
                                        ] as [string, 'safe' | 'warning' | 'danger'][]
                                    ).map(([lbl, st]) => (
                                        <span
                                            key={lbl}
                                            className={`px-2.5 py-1 rounded-lg text-[9px] font-black uppercase tracking-wider border ${
                                                st === 'danger'
                                                    ? 'bg-rose-500/15 border-rose-500/35 text-rose-300'
                                                    : st === 'warning'
                                                    ? 'bg-amber-500/15 border-amber-500/35 text-amber-300'
                                                    : 'bg-emerald-500/10 border-emerald-500/25 text-emerald-300'
                                            }`}
                                        >
                                            {lbl}: {st === 'danger' ? 'CRITIQUE' : st === 'warning' ? 'VIGILANCE' : 'OK'}
                                        </span>
                                    ))}
                                </div>
                            </div>
                        )}
                    </>
                ) : null}
            </div>
        </div>
    );
};

// ─── Task Card ────────────────────────────────────────────────────────────────
const TaskCard: React.FC<{
    task: SchedulingTaskData;
    isSelected: boolean;
    onToggleSelect: (id: number) => void;
    taskWeather: { icon: string; maxTemp: number; minTemp: number; windSpeed: number; precipProb: number; status: 'safe' | 'warning' | 'danger'; alerts: string[] } | null;
}> = ({ task, isSelected, onToggleSelect, taskWeather }) => {
    const [showQrPreview, setShowQrPreview] = useState(false);
    const lat = Number(task.Latitude);
    const lng = Number(task.Longitude);
    const hasGps = hasValidTaskGps(task);
    const borderAcc =
        taskWeather?.status === 'danger'
            ? 'border-l-red-500/70'
            : taskWeather?.status === 'warning'
            ? 'border-l-amber-500/60'
            : 'border-l-transparent';
    const teamVal = resolveTaskTeamLabel(task);
    const maintType = resolveMaintenanceType(task);

    return (
        <div className={`group relative flex flex-col bg-[#0a0f1a] hover:bg-[#0d1520] border border-white/[0.07] hover:border-white/15 rounded-2xl overflow-hidden transition-all duration-200 border-l-2 ${borderAcc}`}>
            <div className="px-4 pt-4 pb-0 flex items-start gap-2">
                <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5 mb-2 flex-wrap">
                        <span className="px-2 py-0.5 bg-blue-500/10 border border-blue-500/20 text-blue-400 text-[8px] font-black uppercase tracking-widest rounded-full">
                            {task.DISCIPLINE || '—'}
                        </span>
                        {maintType && (
                            <span className="px-1.5 py-0.5 bg-purple-500/10 border border-purple-500/15 text-purple-400 text-[8px] font-bold rounded-full">
                                {maintType}
                            </span>
                        )}
                        <span className="text-[8px] font-mono text-slate-500">OT {task.OT}</span>
                    </div>
                    <h3 className="text-[11px] font-black text-white leading-tight mb-1 line-clamp-2 uppercase">{task['GLOBAL TASKS']}</h3>
                    <p className="text-[9px] text-slate-500 font-medium truncate">{task['Nom Equipement']}</p>
                </div>
                <button
                    onClick={e => {
                        e.stopPropagation();
                        onToggleSelect(task.id);
                    }}
                    className={`shrink-0 transition-all mt-0.5 ${isSelected ? 'text-emerald-500 scale-110' : 'text-slate-700 hover:text-slate-400'}`}
                >
                    {isSelected ? <CheckCircle2 size={20} /> : <Circle size={20} />}
                </button>
            </div>

            <div className="px-4 py-2 grid grid-cols-3 gap-2 mt-2">
                <div className="bg-white/[0.025] rounded-lg px-2.5 py-1.5 border border-white/[0.04]">
                    <p className="text-[7px] font-black text-slate-600 uppercase tracking-widest mb-0.5">É Q U I P E</p>
                    <p className="text-[9px] font-bold text-slate-300 truncate" title={teamVal}>{teamVal}</p>
                </div>
                <div className="bg-white/[0.025] rounded-lg px-2.5 py-1.5 border border-white/[0.04]">
                    <p className="text-[7px] font-black text-slate-600 uppercase tracking-widest mb-0.5">D É B U T</p>
                    <p className="text-[9px] font-mono text-emerald-400 truncate">{fmtDate(task['START DATE'], false)}</p>
                </div>
                <div className="bg-white/[0.025] rounded-lg px-2.5 py-1.5 border border-white/[0.04]">
                    <p className="text-[7px] font-black text-slate-600 uppercase tracking-widest mb-0.5">F I N</p>
                    <p className="text-[9px] font-mono text-rose-400 truncate">{fmtDate(task['END DATE'], false)}</p>
                </div>
            </div>

            {taskWeather && (
                <div
                    className={`px-4 py-2 flex items-center gap-3 border-t ${
                        taskWeather.status === 'danger'
                            ? 'border-red-500/20 bg-red-500/[0.06]'
                            : taskWeather.status === 'warning'
                            ? 'border-amber-500/20 bg-amber-500/[0.04]'
                            : 'border-white/5 bg-white/[0.01]'
                    }`}
                >
                    <span className="text-base shrink-0">{taskWeather.icon}</span>
                    <div className="flex items-center gap-2 flex-wrap text-[9px]">
                        <span className="text-white font-black">
                            {taskWeather.maxTemp.toFixed(0)}°<span className="text-slate-500 font-normal">/{taskWeather.minTemp.toFixed(0)}°</span>
                        </span>
                        <span className="flex items-center gap-0.5 text-cyan-400/80">
                            <Wind size={8} />
                            {taskWeather.windSpeed.toFixed(0)} km/h
                        </span>
                        <span className="flex items-center gap-0.5 text-blue-400/80">
                            <Droplets size={8} />
                            {taskWeather.precipProb}%
                        </span>
                    </div>
                </div>
            )}

            <div className="px-4 pb-4 pt-3 flex items-center gap-2">
                {hasGps ? (
                    <>
                        <div className="flex items-center gap-1 flex-1 min-w-0">
                            <MapPin size={10} className="text-emerald-500 shrink-0" />
                            <span className="text-[9px] font-mono text-slate-400 truncate">
                                {lat.toFixed(4)}, {lng.toFixed(4)}
                            </span>
                        </div>
                        <button
                            onClick={() => setShowQrPreview(v => !v)}
                            className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-slate-300 hover:text-white border border-white/10 transition-all"
                            title="Afficher le QR Code Google Maps"
                        >
                            <QrCode size={12} />
                        </button>
                        <a
                            href={getGoogleMapsUrl(lat, lng)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex items-center gap-1 px-3 py-1.5 bg-emerald-500 hover:bg-emerald-400 text-black text-[9px] font-black rounded-lg transition-all"
                        >
                            <Navigation size={10} /> GPS
                        </a>
                    </>
                ) : (
                    <div className="flex items-center gap-1.5 text-slate-600 text-[9px]">
                        <MapPin size={9} /> Pas de GPS
                    </div>
                )}
            </div>

            {showQrPreview && hasGps && (
                <div className="px-4 pb-4 pt-2 border-t border-white/5 bg-black/40 flex items-center gap-3">
                    <div className="p-1.5 bg-white rounded-lg shrink-0">
                        <QRCodeCanvas value={getGoogleMapsUrl(lat, lng)} size={72} marginSize={1} level="M" />
                    </div>
                    <div className="min-w-0 flex-1">
                        <p className="text-[9px] font-black text-emerald-400 uppercase tracking-widest mb-0.5">Scan Accès Terrain</p>
                        <p className="text-[9px] text-slate-400 leading-snug">Scannez avec un smartphone pour ouvrir l'itinéraire Google Maps vers cet équipement.</p>
                    </div>
                </div>
            )}
        </div>
    );
};

// ─── Main Page ────────────────────────────────────────────────────────────────
export const LiveNavigationPage: React.FC<LiveNavigationPageProps> = ({ tasks, onBack, projectId, projectName }) => {
    const [searchTerm, setSearchTerm] = useState('');
    const [debouncedSearch, setDebouncedSearch] = useState('');
    const [selectedTaskIds, setSelectedTaskIds] = useState<number[]>([]);
    const [showFilters, setShowFilters] = useState(false);
    const [showWithoutGps, setShowWithoutGps] = useState(false);
    const [siteWeather, setSiteWeather] = useState<SiteWeather | null>(null);
    const [forecastDays, setForecastDays] = useState<number>(14);
    const [wxMode, setWxMode] = useState<HseWeatherMode>('general');
    const [isMapPickerOpen, setIsMapPickerOpen] = useState(false);
    const [isExportingPdf, setIsExportingPdf] = useState(false);

    const [fDiscipline, setFDiscipline] = useState('');
    const [fFamille, setFFamille] = useState('');
    const [fMaintenance, setFMaintenance] = useState('');
    const [fStartDate, setFStartDate] = useState('');
    const [fEndDate, setFEndDate] = useState('');

    useEffect(() => {
        const t = setTimeout(() => setDebouncedSearch(searchTerm), 250);
        return () => clearTimeout(t);
    }, [searchTerm]);

    const locatableTasks = useMemo(() => tasks.filter(hasValidTaskGps), [tasks]);
    const taskSiteCoords = useMemo(
        () => (locatableTasks.length ? { lat: Number(locatableTasks[0].Latitude), lng: Number(locatableTasks[0].Longitude) } : null),
        [locatableTasks]
    );

    const [siteLocation, setSiteLocation] = useState<SiteLocation | null>(() =>
        loadInitialSiteLocation(projectId, taskSiteCoords)
    );

    useEffect(() => {
        const loaded = loadInitialSiteLocation(projectId, taskSiteCoords);
        if (loaded && (!siteLocation || projectId)) {
            setSiteLocation(loaded);
        }
    }, [projectId, taskSiteCoords?.lat, taskSiteCoords?.lng]);

    useEffect(() => {
        if (siteLocation?.source === 'tasks' && siteLocation.name.startsWith('Site Projet')) {
            let cancelled = false;
            reverseGeocodeRich(siteLocation.lat, siteLocation.lng).then(rev => {
                if (!cancelled && rev) {
                    setSiteLocation(prev =>
                        prev && prev.source === 'tasks'
                            ? {
                                  ...prev,
                                  name: rev.name,
                                  addressLine: rev.addressLine,
                                  region: rev.region,
                                  country: rev.country,
                                  category: rev.category,
                              }
                            : prev
                    );
                }
            });
            return () => {
                cancelled = true;
            };
        }
    }, [siteLocation?.lat, siteLocation?.lng, siteLocation?.source]);

    const handleSelectLocation = useCallback(
        (loc: SiteLocation) => {
            setSiteLocation(loc);
            persistSiteLocation(loc, projectId);
        },
        [projectId]
    );

    const baseTasks = useMemo(() => (showWithoutGps ? tasks : locatableTasks), [showWithoutGps, tasks, locatableTasks]);
    const disciplines = useMemo(() => [...new Set(baseTasks.map(t => t.DISCIPLINE).filter(Boolean))].sort(), [baseTasks]);
    const familles = useMemo(() => [...new Set(baseTasks.map(t => t.FAMILLE).filter(Boolean))].sort(), [baseTasks]);
    const maintenanceTypes = useMemo(() => [...new Set(baseTasks.map(resolveMaintenanceType).filter(Boolean))].sort(), [baseTasks]);

    const filteredTasks = useMemo(() => {
        const s = debouncedSearch.toLowerCase().trim();
        return baseTasks.filter(t => {
            if (fDiscipline && t.DISCIPLINE !== fDiscipline) return false;
            if (fFamille && t.FAMILLE !== fFamille) return false;
            if (fMaintenance && resolveMaintenanceType(t) !== fMaintenance) return false;
            if (fStartDate) {
                const d = parseAnyDate(t['START DATE']);
                if (!d || toIsoDate(d) < fStartDate) return false;
            }
            if (fEndDate) {
                const d = parseAnyDate(t['END DATE']);
                if (!d || toIsoDate(d) > fEndDate) return false;
            }
            if (s) {
                const n = String(t['GLOBAL TASKS'] || '').toLowerCase();
                const e = String(t['Nom Equipement'] || '').toLowerCase();
                const f = String(t.FAMILLE || '').toLowerCase();
                const o = String(t.OT || '').toLowerCase();
                if (!n.includes(s) && !e.includes(s) && !f.includes(s) && !o.includes(s)) return false;
            }
            return true;
        });
    }, [baseTasks, debouncedSearch, fDiscipline, fFamille, fMaintenance, fStartDate, fEndDate]);

    const activeFilters = [fDiscipline, fFamille, fMaintenance, fStartDate, fEndDate].filter(Boolean).length;
    const clearFilters = () => {
        setFDiscipline('');
        setFFamille('');
        setFMaintenance('');
        setFStartDate('');
        setFEndDate('');
    };
    const toggleSelect = (id: number) => setSelectedTaskIds(p => (p.includes(id) ? p.filter(x => x !== id) : [...p, id]));

    const getTaskWeather = useCallback(
        (task: SchedulingTaskData) => {
            if (!siteWeather) return null;
            const startD = parseAnyDate(task['START DATE']);
            const dateKey = startD ? toIsoDate(startD) : null;
            const day = dateKey ? siteWeather.forecast.find(d => d.date === dateKey) : siteWeather.forecast[0];
            if (!day) return null;
            const ev = evaluateHseWeather(day, wxMode);
            return {
                icon: WMO_CODES[day.weatherCode]?.icon || '🌡️',
                maxTemp: day.maxTemp,
                minTemp: day.minTemp,
                windSpeed: day.windSpeed,
                precipProb: day.precipProb,
                status: ev.status,
                alerts: ev.alerts,
            };
        },
        [siteWeather, wxMode]
    );

    const selectedVisibleTasks = useMemo(() => {
        const idSet = new Set(selectedTaskIds);
        return filteredTasks.filter(t => idSet.has(t.id));
    }, [filteredTasks, selectedTaskIds]);

    const handleExportDossierSiteOnly = useCallback(async () => {
        if (!siteWeather || !siteLocation || isExportingPdf) return;
        setIsExportingPdf(true);
        try {
            await generateExecutiveLiveMapReportPDF({
                siteWeather,
                siteLocation,
                forecastDays,
                mode: wxMode,
                selectedTasks: [],
                projectName,
                includeTasks: false,
            });
        } finally {
            setIsExportingPdf(false);
        }
    }, [siteWeather, siteLocation, forecastDays, wxMode, projectName, isExportingPdf]);

    const handleExportCombinedReport = useCallback(async () => {
        if (selectedVisibleTasks.length === 0 || isExportingPdf) return;
        setIsExportingPdf(true);
        try {
            await generateExecutiveLiveMapReportPDF({
                siteWeather,
                siteLocation,
                forecastDays,
                mode: wxMode,
                selectedTasks: selectedVisibleTasks,
                projectName,
                includeTasks: true,
            });
        } finally {
            setIsExportingPdf(false);
        }
    }, [siteWeather, siteLocation, forecastDays, wxMode, selectedVisibleTasks, projectName, isExportingPdf]);

    return (
        <div className="flex flex-col h-full bg-[#050810] text-slate-200 overflow-y-auto lnp-scroll" style={{ fontFamily: 'Inter, sans-serif' }}>
            <style>{`.lnp-scroll::-webkit-scrollbar{width:5px}.lnp-scroll::-webkit-scrollbar-track{background:transparent}.lnp-scroll::-webkit-scrollbar-thumb{background:rgba(255,255,255,0.08);border-radius:10px}.sel-input{background:#050810;border:1px solid rgba(255,255,255,0.08);color:#e2e8f0;border-radius:8px;padding:5px 8px;font-size:10px;font-weight:600;width:100%;outline:none;appearance:none}.date-input{background:#050810;border:1px solid rgba(255,255,255,0.08);color:#94a3b8;border-radius:8px;padding:5px 8px;font-size:10px;width:100%;outline:none;color-scheme:dark}`}</style>

            {/* Hidden local QR code canvases for Site + Selected GPS Tasks (instant offline PDF embedding) */}
            <div className="hidden" aria-hidden="true">
                {siteLocation && (
                    <QRCodeCanvas
                        id="planex-site-qr-canvas"
                        value={getGoogleMapsUrl(siteLocation.lat, siteLocation.lng)}
                        size={240}
                        marginSize={1}
                        level="M"
                    />
                )}
                {selectedVisibleTasks.filter(hasValidTaskGps).map(t => (
                    <QRCodeCanvas
                        key={t.id}
                        id={`planex-qr-canvas-${t.id}`}
                        value={getGoogleMapsUrl(Number(t.Latitude), Number(t.Longitude))}
                        size={200}
                        marginSize={1}
                        level="M"
                    />
                ))}
            </div>

            {/* Top Navigation Bar */}
            <div className="px-5 py-4 bg-black border-b border-white/5 flex flex-wrap items-center justify-between gap-3 shrink-0 sticky top-0 z-40">
                <div className="flex items-center gap-3">
                    <div className="w-10 h-10 bg-emerald-500/10 rounded-xl flex items-center justify-center border border-emerald-500/20">
                        <Compass className="w-5 h-5 text-emerald-400" />
                    </div>
                    <div>
                        <h1 className="text-sm font-black text-white uppercase tracking-tighter">Live Map, Météo 14J & QR Navigation</h1>
                        <p className="text-[9px] text-slate-500 font-bold uppercase tracking-widest">
                            {siteLocation ? `${siteLocation.name} · ` : ''}
                            {locatableTasks.length} tâche{locatableTasks.length > 1 ? 's' : ''} géolocalisée{locatableTasks.length > 1 ? 's' : ''}
                            {showWithoutGps ? ` · ${filteredTasks.length} affichées` : ''}
                        </p>
                    </div>
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                    <button
                        onClick={onBack}
                        className="px-4 py-2 text-[9px] font-black text-slate-400 uppercase tracking-widest hover:text-white transition-all"
                    >
                        Quitter
                    </button>

                    <button
                        onClick={handleExportDossierSiteOnly}
                        disabled={!siteWeather || !siteLocation || isExportingPdf}
                        className="px-4 py-2.5 bg-blue-600 hover:bg-blue-500 disabled:opacity-35 disabled:cursor-not-allowed text-white font-black rounded-xl uppercase tracking-widest text-[9px] flex items-center gap-2 transition-all shadow-lg shadow-blue-900/30"
                        title="Télécharger le Dossier Complet : Cartes Satellite & Plan + Courbes Météo + Matrice HSE 14 Jours (PDF)"
                    >
                        {isExportingPdf ? <RefreshCw size={12} className="animate-spin" /> : <FileText size={12} />}
                        {isExportingPdf ? 'Génération Cartes & PDF...' : `Rapport Cartes & Météo ${forecastDays}J (PDF)`}
                    </button>

                    <button
                        onClick={handleExportCombinedReport}
                        disabled={selectedVisibleTasks.length === 0 || isExportingPdf}
                        className="px-4 py-2.5 bg-emerald-500 hover:bg-emerald-400 disabled:opacity-35 disabled:cursor-not-allowed text-black font-black rounded-xl uppercase tracking-widest text-[9px] flex items-center gap-2 transition-all shadow-lg shadow-emerald-900/40"
                        title="Télécharger le Dossier Complet + Plan de Masse des Tâches + Fiches Terrain QR Code"
                    >
                        <QrCode size={12} /> Dossier + Fiches QR ({selectedVisibleTasks.length})
                    </button>
                </div>
            </div>

            {/* Flexible 14-Day Weather Dashboard */}
            <WeatherDashboard
                activeLocation={siteLocation}
                onSelectLocation={handleSelectLocation}
                onOpenMapPicker={() => setIsMapPickerOpen(true)}
                forecastDays={forecastDays}
                onChangeForecastDays={setForecastDays}
                mode={wxMode}
                onChangeMode={setWxMode}
                onWeatherLoaded={setSiteWeather}
                onExportWeatherPdf={handleExportDossierSiteOnly}
                isExportingPdf={isExportingPdf}
            />

            {/* Task Search & Filters Bar */}
            <div className="px-5 py-2 flex items-center gap-3 shrink-0 flex-wrap">
                <div className="relative flex-1 min-w-[260px]">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-600" size={12} />
                    <input
                        type="text"
                        placeholder="Rechercher une tâche géolocalisée..."
                        value={searchTerm}
                        onChange={e => setSearchTerm(e.target.value)}
                        className="w-full bg-white/[0.03] border border-white/8 rounded-xl pl-8 pr-4 py-2 text-[11px] text-white focus:outline-none"
                    />
                </div>
                {tasks.length > locatableTasks.length && (
                    <button
                        onClick={() => setShowWithoutGps(v => !v)}
                        className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-[9px] font-black uppercase tracking-widest border transition-all ${
                            showWithoutGps
                                ? 'bg-amber-500/10 border-amber-500/30 text-amber-400'
                                : 'border-emerald-500/20 text-emerald-400 bg-emerald-500/5 hover:bg-emerald-500/10'
                        }`}
                    >
                        <MapPin size={11} />
                        {showWithoutGps ? `Toutes (${tasks.length})` : `GPS uniquement (${locatableTasks.length})`}
                    </button>
                )}
                <button
                    onClick={() => setShowFilters(!showFilters)}
                    className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-[9px] font-black uppercase tracking-widest border transition-all ${
                        showFilters ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400' : 'border-white/8 text-slate-500 bg-white/[0.02]'
                    }`}
                >
                    <Filter size={11} /> Filtres{activeFilters > 0 ? ` (${activeFilters})` : ''}
                </button>
                {filteredTasks.length > 0 && (
                    <button
                        onClick={() =>
                            setSelectedTaskIds(
                                selectedVisibleTasks.length === filteredTasks.length ? [] : filteredTasks.map(t => t.id)
                            )
                        }
                        className="text-[9px] font-black text-emerald-500 hover:text-emerald-400 uppercase tracking-widest px-2"
                    >
                        {selectedVisibleTasks.length === filteredTasks.length ? 'Tout désélectionner' : 'Tout choisir'}
                    </button>
                )}
            </div>

            {showFilters && (
                <div className="px-5 py-3 flex flex-wrap items-end gap-4 border-b border-white/5 bg-black/40">
                    <div className="w-40">
                        <label className="text-[8px] text-slate-600 font-black uppercase mb-1 block">Discipline</label>
                        <select value={fDiscipline} onChange={e => setFDiscipline(e.target.value)} className="sel-input">
                            <option value="">Toutes</option>
                            {disciplines.map(d => (
                                <option key={d} value={d}>{d}</option>
                            ))}
                        </select>
                    </div>
                    <div className="w-40">
                        <label className="text-[8px] text-slate-600 font-black uppercase mb-1 block">Famille</label>
                        <select value={fFamille} onChange={e => setFFamille(e.target.value)} className="sel-input">
                            <option value="">Toutes</option>
                            {familles.map(f => (
                                <option key={f} value={f}>{f}</option>
                            ))}
                        </select>
                    </div>
                    <div className="w-40">
                        <label className="text-[8px] text-slate-600 font-black uppercase mb-1 block">Maintenance</label>
                        <select value={fMaintenance} onChange={e => setFMaintenance(e.target.value)} className="sel-input">
                            <option value="">Tous</option>
                            {maintenanceTypes.map(m => (
                                <option key={m} value={m}>{m}</option>
                            ))}
                        </select>
                    </div>
                    <div className="w-32">
                        <label className="text-[8px] text-slate-600 font-black uppercase mb-1 block">Début ≥</label>
                        <input type="date" value={fStartDate} onChange={e => setFStartDate(e.target.value)} className="date-input" />
                    </div>
                    <div className="w-32">
                        <label className="text-[8px] text-slate-600 font-black uppercase mb-1 block">Fin ≤</label>
                        <input type="date" value={fEndDate} onChange={e => setFEndDate(e.target.value)} className="date-input" />
                    </div>
                    {activeFilters > 0 && (
                        <button
                            onClick={clearFilters}
                            className="px-3 py-1.5 rounded-lg text-[9px] font-black uppercase tracking-widest text-rose-400 hover:bg-rose-500/10 border border-rose-500/20 transition-all"
                        >
                            Réinitialiser
                        </button>
                    )}
                </div>
            )}

            {/* Task Cards Grid */}
            <div className="flex-1 px-5 py-4">
                {locatableTasks.length === 0 && !showWithoutGps ? (
                    <div className="flex flex-col items-center justify-center py-14 px-6 text-center bg-[#0a0f1a] border border-white/[0.06] rounded-[2rem] max-w-2xl mx-auto my-4">
                        <div className="w-14 h-14 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center mb-4 text-emerald-400">
                            <MapPin size={24} />
                        </div>
                        <h3 className="text-xs font-black text-white uppercase tracking-widest mb-2">Aucune tâche géolocalisée</h3>
                        <p className="text-xs text-slate-400 max-w-md leading-relaxed mb-5">
                            Vous pouvez exporter le <span className="text-blue-400 font-bold">Rapport Cartes &amp; Météo {forecastDays}J (PDF)</span> ci-dessus (avec cartes Satellite &amp; Plan du lieu choisi, graphiques météo et matrice HSE). Pour ajouter aussi des fiches QR Code par tâche, renseignez <span className="text-slate-200 font-semibold">Latitude</span> et <span className="text-slate-200 font-semibold">Longitude</span> dans vos tâches.
                        </p>
                        {tasks.length > 0 && (
                            <button
                                onClick={() => setShowWithoutGps(true)}
                                className="px-5 py-2.5 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 text-slate-300 hover:text-white text-[10px] font-black uppercase tracking-widest transition-all"
                            >
                                Afficher les {tasks.length} tâches avec Météo Prévue (sans GPS)
                            </button>
                        )}
                    </div>
                ) : filteredTasks.length === 0 ? (
                    <div className="flex flex-col items-center justify-center py-16 text-center text-slate-500">
                        <Search size={24} className="mb-3 opacity-40" />
                        <p className="text-xs font-black uppercase tracking-widest">Aucune tâche ne correspond aux filtres</p>
                    </div>
                ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                        {filteredTasks.map(task => (
                            <TaskCard
                                key={task.id}
                                task={task}
                                isSelected={selectedTaskIds.includes(task.id)}
                                onToggleSelect={toggleSelect}
                                taskWeather={getTaskWeather(task)}
                            />
                        ))}
                    </div>
                )}
            </div>

            {/* Interactive Map Picker Modal */}
            {isMapPickerOpen && (
                <InteractiveMapPickerModal
                    initialLocation={siteLocation}
                    onSelect={loc => {
                        handleSelectLocation(loc);
                        setIsMapPickerOpen(false);
                    }}
                    onClose={() => setIsMapPickerOpen(false)}
                />
            )}
        </div>
    );
};
