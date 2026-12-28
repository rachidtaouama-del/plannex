/**
 * services/liveMapReportService.ts
 * 1. Universal Place / Landmark / Industrial Site / City Search (Photon + Nominatim + Open-Meteo)
 * 2. Offscreen High-Res Map Tile Stitcher (Satellite Hybrid & Street Plan PNGs with pins, scale, compass)
 * 3. 14-Day Weather Charts Renderer (Thermal Curve + Wind/Gusts/Rain with Crane Limit Line)
 * 4. Multi-Page Executive PDF Generator (Cover + Geo/Maps Page + Charts Page + 14-Day HSE Matrix + Task QR Cards)
 */

import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { drawProfessionalCoverPage } from './pdfCoverPageService';
import { sanitizePdfText } from './reportDataBuilder';
import type { SchedulingTaskData } from '../types';

export type HseWeatherMode = 'general' | 'crane' | 'welding' | 'concrete';
export type PlaceCategory = 'landmark' | 'industrial' | 'address' | 'city';

export interface SiteLocation {
    lat: number;
    lng: number;
    name: string;
    addressLine?: string;
    region?: string;
    country?: string;
    category?: PlaceCategory;
    suggestedZoom?: number;
    source: 'manual' | 'map' | 'tasks';
}

export interface PlaceSuggestion {
    id: string;
    name: string;
    subtitle: string;
    latitude: number;
    longitude: number;
    region?: string;
    country?: string;
    category: PlaceCategory;
    suggestedZoom: number;
}

export interface WeatherDay {
    date: string;
    label: string;
    shortDate: string;
    maxTemp: number;
    minTemp: number;
    windSpeed: number;
    windGusts: number;
    precipProb: number;
    precipSum: number;
    weatherCode: number;
    status: 'safe' | 'warning' | 'danger';
    alerts: string[];
}

export interface SiteWeather {
    current: { temp: number; wind: number; precipProb: number; weatherCode: number; label: string };
    forecast: WeatherDay[];
    lat: number;
    lng: number;
    loadedAt: string;
}

export const WMO_CODES: Record<number, { label: string; icon: string }> = {
    0: { label: 'Dégagé', icon: '☀️' },
    1: { label: 'Principalement dégagé', icon: '🌤️' },
    2: { label: 'Partiellement nuageux', icon: '⛅' },
    3: { label: 'Couvert', icon: '☁️' },
    45: { label: 'Brouillard', icon: '🌫️' },
    48: { label: 'Brouillard givrant', icon: '🌫️' },
    51: { label: 'Bruine légère', icon: '🌦️' },
    53: { label: 'Bruine modérée', icon: '🌦️' },
    55: { label: 'Bruine dense', icon: '🌧️' },
    61: { label: 'Pluie légère', icon: '🌧️' },
    63: { label: 'Pluie modérée', icon: '🌧️' },
    65: { label: 'Pluie forte', icon: '⛈️' },
    71: { label: 'Neige légère', icon: '🌨️' },
    73: { label: 'Neige modérée', icon: '🌨️' },
    75: { label: 'Neige forte', icon: '❄️' },
    80: { label: 'Averses légères', icon: '🌦️' },
    81: { label: 'Averses modérées', icon: '🌧️' },
    82: { label: 'Averses violentes', icon: '⛈️' },
    95: { label: 'Orage', icon: '⛈️' },
    96: { label: 'Orage avec grêle', icon: '⛈️' },
    99: { label: 'Orage violent', icon: '⛈️' },
};

export const HSE_MODE_LABELS: Record<HseWeatherMode, string> = {
    general: 'Général HSE',
    crane: 'Levage & Grue',
    welding: 'Soudage / Peinture Ext.',
    concrete: 'Béton / Réfractaire',
};

export const CATEGORY_BADGES: Record<PlaceCategory, { label: string; short: string; colorClass: string }> = {
    landmark: { label: 'Lieu / Monument', short: 'LIEU', colorClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' },
    industrial: { label: 'Site Industriel / Port', short: 'SITE IND.', colorClass: 'bg-amber-500/15 text-amber-300 border-amber-500/30' },
    address: { label: 'Adresse / Quartier', short: 'ADRESSE', colorClass: 'bg-purple-500/15 text-purple-300 border-purple-500/30' },
    city: { label: 'Ville / Commune', short: 'VILLE', colorClass: 'bg-blue-500/15 text-blue-300 border-blue-500/30' },
};

export const evaluateHseWeather = (
    w: { maxTemp: number; minTemp: number; windSpeed: number; windGusts?: number; precipProb: number; precipSum?: number; weatherCode?: number },
    mode: HseWeatherMode
): { status: 'safe' | 'warning' | 'danger'; alerts: string[] } => {
    const alerts: string[] = [];
    let status: 'safe' | 'warning' | 'danger' = 'safe';
    const gusts = w.windGusts ?? w.windSpeed;
    const rainMm = w.precipSum ?? 0;
    const isStorm = (w.weatherCode ?? 0) >= 95;

    const escalate = (next: 'warning' | 'danger') => {
        if (next === 'danger') status = 'danger';
        else if (status === 'safe') status = 'warning';
    };

    if (isStorm) {
        alerts.push('Risque orageux — Suspension travaux extérieurs & hauteur');
        escalate('danger');
    }

    if (mode === 'crane') {
        if (w.windSpeed > 45 || gusts > 60) {
            alerts.push(`Levage INTERDIT : Vent ${w.windSpeed.toFixed(0)} km/h (rafales ${gusts.toFixed(0)} km/h)`);
            escalate('danger');
        } else if (w.windSpeed > 30 || gusts > 45) {
            alerts.push(`Vigilance levage : Vent ${w.windSpeed.toFixed(0)} km/h (rafales ${gusts.toFixed(0)} km/h)`);
            escalate('warning');
        }
        if (w.precipProb > 80) {
            alerts.push('Visibilité / adhérence réduite (forte pluie)');
            escalate('warning');
        }
    } else if (mode === 'welding') {
        if (w.precipProb > 70 || rainMm >= 5) {
            alerts.push(`Pluie élevée (${w.precipProb}% · ${rainMm.toFixed(1)} mm) — Bâchage / report soudage & peinture ext.`);
            escalate('danger');
        } else if (w.precipProb > 45 || rainMm >= 1.5) {
            alerts.push(`Risque d'averses (${w.precipProb}%) — Prévoir abri étanche`);
            escalate('warning');
        }
        if (w.windSpeed > 35) {
            alerts.push(`Vent ${w.windSpeed.toFixed(0)} km/h — Protection gaz soudage TIG/MIG requise`);
            escalate('warning');
        }
    } else if (mode === 'concrete') {
        if (w.maxTemp > 35 || w.minTemp < 5) {
            alerts.push(`Température critique (${w.minTemp.toFixed(0)}°C / ${w.maxTemp.toFixed(0)}°C) — Cure béton / réfractaire à risque`);
            escalate('danger');
        } else if (w.maxTemp > 30 || w.minTemp < 8) {
            alerts.push(`Conditions thermiques marginales (${w.minTemp.toFixed(0)}°C / ${w.maxTemp.toFixed(0)}°C)`);
            escalate('warning');
        }
        if (rainMm >= 8 || w.precipProb > 80) {
            alerts.push('Forte pluie — Protection coulée / séchage indispensable');
            escalate('warning');
        }
    } else {
        if (w.windSpeed > 50 || gusts > 65) {
            alerts.push(`Vents critiques (${w.windSpeed.toFixed(0)} km/h) — Arrêt levage & travaux en hauteur`);
            escalate('danger');
        } else if (w.windSpeed > 35 || gusts > 50) {
            alerts.push(`Vents forts (${w.windSpeed.toFixed(0)} km/h) — Vigilance échafaudages & grues`);
            escalate('warning');
        }
        if (w.precipProb > 75 || rainMm >= 8) {
            alerts.push(`Forte probabilité de pluie (${w.precipProb}% · ${rainMm.toFixed(1)} mm)`);
            escalate(rainMm >= 15 ? 'danger' : 'warning');
        } else if (w.precipProb > 50) {
            alerts.push(`Risque pluie modéré (${w.precipProb}%)`);
            escalate('warning');
        }
        if (w.maxTemp > 38 || w.minTemp < 3) {
            alerts.push(`Stress thermique (${w.minTemp.toFixed(0)}°C / ${w.maxTemp.toFixed(0)}°C) — Plan hydratation / pauses HSE`);
            escalate('warning');
        }
    }
    return { status, alerts };
};

// ─── 1. Universal Place / Landmark / Industrial / City Search ─────────────────

const classifyOsmFeature = (osmKey?: string, osmValue?: string, type?: string, rawName?: string): { category: PlaceCategory; zoom: number } => {
    const k = (osmKey || '').toLowerCase();
    const v = (osmValue || type || '').toLowerCase();
    const n = (rawName || '').toLowerCase();

    if (
        k === 'industrial' ||
        v.includes('industrial') ||
        v.includes('plant') ||
        v.includes('factory') ||
        v.includes('refinery') ||
        v.includes('port') ||
        v.includes('harbour') ||
        v.includes('quarry') ||
        v.includes('mine') ||
        n.includes('usine') ||
        n.includes('zone industrielle') ||
        n.includes('complexe') ||
        n.includes('raffinerie') ||
        n.includes('jorf') ||
        n.includes('port ')
    ) {
        return { category: 'industrial', zoom: 16 };
    }

    if (
        k === 'place' && ['city', 'town', 'village', 'municipality', 'county', 'state'].includes(v) ||
        ['city', 'town', 'village', 'administrative', 'municipality'].includes(v)
    ) {
        return { category: 'city', zoom: 13 };
    }

    if (
        k === 'highway' ||
        ['street', 'road', 'residential', 'suburb', 'neighbourhood', 'quarter', 'district', 'house'].includes(v)
    ) {
        return { category: 'address', zoom: 16 };
    }

    return { category: 'landmark', zoom: 17 };
};

export const searchPlacesUniversal = async (query: string): Promise<PlaceSuggestion[]> => {
    const q = query.trim();
    if (q.length < 2) return [];

    // Normalize common shorthand e.g. "mosque hassan 2" -> helps OSM match "Hassan II" as well
    const results: PlaceSuggestion[] = [];

    const photonFetch = async (): Promise<PlaceSuggestion[]> => {
        const res = await fetch(`https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&lang=fr&limit=7`);
        if (!res.ok) return [];
        const data = await res.json();
        return (data.features || []).map((f: any, idx: number) => {
            const p = f.properties || {};
            const coords = f.geometry?.coordinates || [0, 0];
            const lng = Number(coords[0]);
            const lat = Number(coords[1]);
            const primaryName = p.name || p.street || p.city || q;
            const { category, zoom } = classifyOsmFeature(p.osm_key, p.osm_value, p.type, primaryName);
            const parts = [p.street, p.district || p.locality, p.city, p.state, p.country]
                .filter(Boolean)
                .filter((x: string) => x.toLowerCase() !== String(primaryName).toLowerCase());
            const uniqueParts = Array.from(new Set(parts));
            return {
                id: `ph-${idx}-${lat.toFixed(4)}`,
                name: String(primaryName),
                subtitle: uniqueParts.join(', '),
                latitude: lat,
                longitude: lng,
                region: p.state || p.city,
                country: p.country,
                category,
                suggestedZoom: zoom,
            } as PlaceSuggestion;
        });
    };

    const nominatimFetch = async (): Promise<PlaceSuggestion[]> => {
        // Also prepare Roman numeral variant for "2" -> "II" (very common in Morocco/France: Hassan 2 -> Hassan II, Mohammed 5 -> Mohammed V)
        const qRoman = q
            .replace(/\bhassan\s*2\b/gi, 'Hassan II')
            .replace(/\bmohammed\s*5\b/gi, 'Mohammed V')
            .replace(/\bmohammed\s*6\b/gi, 'Mohammed VI');
        const effectiveQ = qRoman;
        const res = await fetch(
            `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=6&accept-language=fr&q=${encodeURIComponent(effectiveQ)}`
        );
        if (!res.ok) return [];
        const data = await res.json();
        return (Array.isArray(data) ? data : []).map((item: any, idx: number) => {
            const addr = item.address || {};
            const lat = Number(item.lat);
            const lng = Number(item.lon);
            const rawDisplay = String(item.display_name || '');
            const firstSegment = rawDisplay.split(',')[0]?.trim();
            const primaryName = item.name || firstSegment || q;
            const { category, zoom } = classifyOsmFeature(item.category, item.type, item.addresstype, primaryName);
            const city = addr.city || addr.town || addr.municipality || addr.village || addr.county;
            const region = addr.state || addr.region;
            const country = addr.country;
            const subParts = [addr.road, addr.suburb || addr.neighbourhood, city, region, country]
                .filter(Boolean)
                .filter((x: string) => x.toLowerCase() !== String(primaryName).toLowerCase());
            return {
                id: `nom-${idx}-${lat.toFixed(4)}`,
                name: String(primaryName),
                subtitle: Array.from(new Set(subParts)).join(', '),
                latitude: lat,
                longitude: lng,
                region: city || region,
                country,
                category,
                suggestedZoom: zoom,
            } as PlaceSuggestion;
        });
    };

    const openMeteoFetch = async (): Promise<PlaceSuggestion[]> => {
        const res = await fetch(
            `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=4&language=fr&format=json`
        );
        if (!res.ok) return [];
        const data = await res.json();
        return (data.results || []).map((r: any, idx: number) => ({
            id: `om-${idx}-${r.latitude}`,
            name: String(r.name),
            subtitle: [r.admin1, r.country].filter(Boolean).join(', '),
            latitude: Number(r.latitude),
            longitude: Number(r.longitude),
            region: r.admin1,
            country: r.country,
            category: 'city' as PlaceCategory,
            suggestedZoom: 13,
        }));
    };

    const settled = await Promise.allSettled([nominatimFetch(), photonFetch(), openMeteoFetch()]);
    settled.forEach(s => {
        if (s.status === 'fulfilled' && Array.isArray(s.value)) {
            results.push(...s.value);
        }
    });

    // Deduplicate nearby results (~300m & similar name) while prioritizing specific landmarks/industrial sites first
    const deduped: PlaceSuggestion[] = [];
    for (const item of results) {
        if (isNaN(item.latitude) || isNaN(item.longitude)) continue;
        const isDup = deduped.some(existing => {
            const dLat = Math.abs(existing.latitude - item.latitude);
            const dLng = Math.abs(existing.longitude - item.longitude);
            const closeCoords = dLat < 0.003 && dLng < 0.003;
            const sameName = existing.name.toLowerCase() === item.name.toLowerCase() && dLat < 0.03 && dLng < 0.03;
            return closeCoords || sameName;
        });
        if (!isDup) {
            deduped.push(item);
        }
    }

    return deduped.slice(0, 8);
};

export const reverseGeocodeRich = async (
    lat: number,
    lng: number
): Promise<{ name: string; addressLine?: string; region?: string; country?: string; category?: PlaceCategory } | null> => {
    try {
        const res = await fetch(
            `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&zoom=17&accept-language=fr`
        );
        if (!res.ok) return null;
        const data = await res.json();
        const addr = data?.address || {};
        const poi =
            data?.name ||
            addr.amenity ||
            addr.industrial ||
            addr.building ||
            addr.tourism ||
            addr.aeroway ||
            addr.harbour;
        const city = addr.city || addr.town || addr.municipality || addr.village || addr.county;
        const primary = poi || addr.road || addr.suburb || city;
        if (!primary) return null;
        const addressParts = [addr.road, addr.suburb || addr.neighbourhood, city, addr.state, addr.country]
            .filter(Boolean)
            .filter((x: string) => x.toLowerCase() !== String(primary).toLowerCase());
        const { category } = classifyOsmFeature(data?.category, data?.type, data?.addresstype, String(primary));
        return {
            name: String(primary),
            addressLine: Array.from(new Set(addressParts)).join(', '),
            region: city || addr.state,
            country: addr.country,
            category,
        };
    } catch {
        return null;
    }
};

export const formatDMS = (lat: number, lng: number): string => {
    const toDms = (deg: number, pos: string, neg: string) => {
        const dir = deg >= 0 ? pos : neg;
        const abs = Math.abs(deg);
        const d = Math.floor(abs);
        const mFloat = (abs - d) * 60;
        const m = Math.floor(mFloat);
        const s = ((mFloat - m) * 60).toFixed(1);
        return `${d} deg ${String(m).padStart(2, '0')}' ${s}" ${dir}`;
    };
    return `${toDms(lat, 'N', 'S')}   ${toDms(lng, 'E', 'W')}`;
};

// ─── 2. Offscreen Static Map Tile Stitcher (Satellite Hybrid & Street Plan) ───

const lonToTileX = (lon: number, zoom: number): number => ((lon + 180) / 360) * Math.pow(2, zoom);
const latToTileY = (lat: number, zoom: number): number => {
    const rad = (lat * Math.PI) / 180;
    return ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * Math.pow(2, zoom);
};

const loadCorsImage = (url: string, timeoutMs = 4200): Promise<HTMLImageElement | null> =>
    new Promise(resolve => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        const timer = window.setTimeout(() => {
            img.onload = null;
            img.onerror = null;
            resolve(null);
        }, timeoutMs);
        img.onload = () => {
            window.clearTimeout(timer);
            resolve(img);
        };
        img.onerror = () => {
            window.clearTimeout(timer);
            resolve(null);
        };
        img.src = url;
    });

export interface MapPinMarker {
    lat: number;
    lng: number;
    label?: string;
    color?: string;
}

export const renderStaticMapPNG = async (opts: {
    centerLat: number;
    centerLng: number;
    zoom: number;
    style: 'satellite_hybrid' | 'street';
    width?: number;
    height?: number;
    markers?: MapPinMarker[];
    badgeTitle?: string;
}): Promise<string> => {
    const width = opts.width ?? 900;
    const height = opts.height ?? 540;
    const zoom = Math.max(3, Math.min(18, Math.round(opts.zoom)));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return '';

    // Background fallback (tactical dark slate for satellite, soft slate for street)
    ctx.fillStyle = opts.style === 'satellite_hybrid' ? '#0b192c' : '#e2e8f0';
    ctx.fillRect(0, 0, width, height);

    const centerTileX = lonToTileX(opts.centerLng, zoom);
    const centerTileY = latToTileY(opts.centerLat, zoom);
    const centerPxX = centerTileX * 256;
    const centerPxY = centerTileY * 256;

    const topLeftPxX = centerPxX - width / 2;
    const topLeftPxY = centerPxY - height / 2;

    const startTileX = Math.floor(topLeftPxX / 256);
    const endTileX = Math.floor((topLeftPxX + width) / 256);
    const startTileY = Math.floor(topLeftPxY / 256);
    const endTileY = Math.floor((topLeftPxY + height) / 256);
    const maxTile = Math.pow(2, zoom);

    const tileJobs: Promise<void>[] = [];
    let loadedCount = 0;

    for (let tx = startTileX; tx <= endTileX; tx++) {
        for (let ty = startTileY; ty <= endTileY; ty++) {
            if (ty < 0 || ty >= maxTile) continue;
            const wrappedTx = ((tx % maxTile) + maxTile) % maxTile;
            const drawX = Math.round(tx * 256 - topLeftPxX);
            const drawY = Math.round(ty * 256 - topLeftPxY);

            if (opts.style === 'satellite_hybrid') {
                const satUrl = `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${zoom}/${ty}/${wrappedTx}`;
                const lblUrl = `https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/${zoom}/${ty}/${wrappedTx}`;
                const roadUrl = `https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/${zoom}/${ty}/${wrappedTx}`;

                tileJobs.push(
                    (async () => {
                        const [satImg, roadImg, lblImg] = await Promise.all([
                            loadCorsImage(satUrl),
                            loadCorsImage(roadUrl),
                            loadCorsImage(lblUrl),
                        ]);
                        if (satImg) {
                            ctx.drawImage(satImg, drawX, drawY, 256, 256);
                            loadedCount++;
                        }
                        if (roadImg) ctx.drawImage(roadImg, drawX, drawY, 256, 256);
                        if (lblImg) ctx.drawImage(lblImg, drawX, drawY, 256, 256);
                    })()
                );
            } else {
                const streetUrl = `https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/${zoom}/${ty}/${wrappedTx}`;
                const fallbackOsm = `https://tile.openstreetmap.org/${zoom}/${wrappedTx}/${ty}.png`;
                tileJobs.push(
                    (async () => {
                        let img = await loadCorsImage(streetUrl);
                        if (!img) img = await loadCorsImage(fallbackOsm);
                        if (img) {
                            ctx.drawImage(img, drawX, drawY, 256, 256);
                            loadedCount++;
                        }
                    })()
                );
            }
        }
    }

    await Promise.all(tileJobs);

    // Subtle tactical grid if offline / 0 tiles loaded
    if (loadedCount === 0) {
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
        ctx.lineWidth = 1;
        for (let gx = 0; gx < width; gx += 45) {
            ctx.beginPath();
            ctx.moveTo(gx, 0);
            ctx.lineTo(gx, height);
            ctx.stroke();
        }
        for (let gy = 0; gy < height; gy += 45) {
            ctx.beginPath();
            ctx.moveTo(0, gy);
            ctx.lineTo(width, gy);
            ctx.stroke();
        }
    }

    // Target reticle around center
    const cx = width / 2;
    const cy = height / 2;
    ctx.save();
    ctx.strokeStyle = opts.style === 'satellite_hybrid' ? 'rgba(16, 185, 129, 0.55)' : 'rgba(37, 99, 235, 0.45)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 5]);
    ctx.beginPath();
    ctx.arc(cx, cy, 48, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    // Draw markers
    const markers =
        opts.markers && opts.markers.length > 0
            ? opts.markers
            : [{ lat: opts.centerLat, lng: opts.centerLng, color: '#10b981' }];

    markers.forEach(m => {
        const mx = lonToTileX(m.lng, zoom) * 256 - topLeftPxX;
        const my = latToTileY(m.lat, zoom) * 256 - topLeftPxY;
        if (mx < -30 || mx > width + 30 || my < -30 || my > height + 30) return;

        const pinColor = m.color || '#10b981';

        // Outer halo
        ctx.beginPath();
        ctx.arc(mx, my, 18, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(16, 185, 129, 0.25)';
        ctx.fill();

        // Teardrop / circle marker with shadow
        ctx.save();
        ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
        ctx.shadowBlur = 10;
        ctx.shadowOffsetY = 3;

        ctx.beginPath();
        ctx.arc(mx, my, 12, 0, Math.PI * 2);
        ctx.fillStyle = pinColor;
        ctx.fill();
        ctx.lineWidth = 3.5;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();
        ctx.restore();

        if (m.label) {
            ctx.font = 'bold 11px Inter, Arial, sans-serif';
            ctx.fillStyle = '#ffffff';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(m.label, mx, my + 0.5);
        } else {
            ctx.beginPath();
            ctx.arc(mx, my, 4, 0, Math.PI * 2);
            ctx.fillStyle = '#ffffff';
            ctx.fill();
        }
    });

    // Top-left Mode Badge
    const badgeTxt = opts.badgeTitle || (opts.style === 'satellite_hybrid' ? 'VUE SATELLITE HYBRIDE' : 'PLAN ROUTIER & ACCES');
    ctx.save();
    ctx.fillStyle = 'rgba(15, 23, 42, 0.86)';
    ctx.beginPath();
    ctx.roundRect(16, 16, Math.max(195, badgeTxt.length * 8 + 26), 32, 8);
    ctx.fill();
    ctx.fillStyle = opts.style === 'satellite_hybrid' ? '#10b981' : '#3b82f6';
    ctx.beginPath();
    ctx.arc(30, 32, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.font = 'bold 12px Inter, Arial, sans-serif';
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(badgeTxt, 42, 32.5);
    ctx.restore();

    // Top-right Compass Rose ("N")
    ctx.save();
    const compX = width - 38;
    const compY = 38;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.86)';
    ctx.beginPath();
    ctx.arc(compX, compY, 22, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.25)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    // North red triangle
    ctx.fillStyle = '#ef4444';
    ctx.beginPath();
    ctx.moveTo(compX, compY - 14);
    ctx.lineTo(compX - 5, compY);
    ctx.lineTo(compX + 5, compY);
    ctx.closePath();
    ctx.fill();
    // South white triangle
    ctx.fillStyle = '#cbd5e1';
    ctx.beginPath();
    ctx.moveTo(compX, compY + 11);
    ctx.lineTo(compX - 5, compY);
    ctx.lineTo(compX + 5, compY);
    ctx.closePath();
    ctx.fill();
    ctx.font = 'bold 9px Arial, sans-serif';
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.fillText('N', compX, compY - 15);
    ctx.restore();

    // Bottom HUD Bar with Scale & Coordinates
    const metersPerPx = (156543.03392 * Math.cos((opts.centerLat * Math.PI) / 180)) / Math.pow(2, zoom);
    const rawScaleM = metersPerPx * 110;
    let niceScaleM = 100;
    const niceSteps = [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 25000];
    for (const st of niceSteps) {
        if (rawScaleM >= st * 0.7) niceScaleM = st;
    }
    const scalePx = Math.min(160, Math.max(45, Math.round(niceScaleM / metersPerPx)));
    const scaleLabel = niceScaleM >= 1000 ? `${niceScaleM / 1000} km` : `${niceScaleM} m`;

    ctx.save();
    ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
    ctx.fillRect(0, height - 36, width, 36);
    ctx.font = 'bold 11px Consolas, monospace';
    ctx.fillStyle = '#e2e8f0';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(`GPS: ${opts.centerLat.toFixed(5)}, ${opts.centerLng.toFixed(5)}   |   ZOOM z${zoom}`, 16, height - 18);

    // Scale bar on right
    const sbRight = width - 20;
    const sbLeft = sbRight - scalePx;
    const sbY = height - 14;
    ctx.strokeStyle = '#10b981';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(sbLeft, sbY - 5);
    ctx.lineTo(sbLeft, sbY);
    ctx.lineTo(sbRight, sbY);
    ctx.lineTo(sbRight, sbY - 5);
    ctx.stroke();
    ctx.font = 'bold 10px Arial, sans-serif';
    ctx.fillStyle = '#10b981';
    ctx.textAlign = 'center';
    ctx.fillText(scaleLabel, (sbLeft + sbRight) / 2, sbY - 8);
    ctx.restore();

    // High-quality JPEG (0.85) reduces satellite aerial maps from ~3.5MB PNG to ~200KB with identical visual fidelity
    return canvas.toDataURL('image/jpeg', 0.85);
};

// ─── 3. High-Resolution 14-Day Weather Charts (Offscreen Canvas) ──────────────

export const renderTempForecastChartPNG = (days: WeatherDay[]): string => {
    const w = 960;
    const h = 420;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx || days.length === 0) return '';

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);

    // Border
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, w - 2, h - 2);

    // Title
    ctx.font = 'bold 17px Arial, sans-serif';
    ctx.fillStyle = '#0f172a';
    ctx.fillText(`COURBE THERMIQUE (${days.length} JOURS) — MIN / MAX (°C)`, 28, 34);

    // Legend
    ctx.font = 'bold 12px Arial, sans-serif';
    ctx.fillStyle = '#ef4444';
    ctx.fillRect(w - 230, 22, 14, 4);
    ctx.fillText('T° Max', w - 210, 28);
    ctx.fillStyle = '#3b82f6';
    ctx.fillRect(w - 130, 22, 14, 4);
    ctx.fillText('T° Min', w - 110, 28);

    const padL = 56;
    const padR = 34;
    const padT = 68;
    const padB = 64;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;

    const allTemps = days.flatMap(d => [d.minTemp, d.maxTemp]);
    const minVal = Math.floor((Math.min(...allTemps) - 3) / 5) * 5;
    const maxVal = Math.ceil((Math.max(...allTemps) + 4) / 5) * 5;
    const span = Math.max(10, maxVal - minVal);

    const getX = (i: number) => padL + (days.length === 1 ? plotW / 2 : (i / (days.length - 1)) * plotW);
    const getY = (val: number) => padT + plotH - ((val - minVal) / span) * plotH;

    // Grid lines
    ctx.font = '11px Arial, sans-serif';
    for (let step = 0; step <= 5; step++) {
        const v = minVal + (span * step) / 5;
        const y = getY(v);
        ctx.strokeStyle = '#f1f5f9';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(padL, y);
        ctx.lineTo(w - padR, y);
        ctx.stroke();
        ctx.fillStyle = '#64748b';
        ctx.textAlign = 'right';
        ctx.fillText(`${v.toFixed(0)}°`, padL - 10, y + 4);
    }

    // Shaded band between Min and Max
    ctx.beginPath();
    days.forEach((d, i) => {
        const x = getX(i);
        const y = getY(d.maxTemp);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
    });
    for (let i = days.length - 1; i >= 0; i--) {
        ctx.lineTo(getX(i), getY(days[i].minTemp));
    }
    ctx.closePath();
    const grad = ctx.createLinearGradient(0, padT, 0, padT + plotH);
    grad.addColorStop(0, 'rgba(239, 68, 68, 0.16)');
    grad.addColorStop(1, 'rgba(59, 130, 246, 0.12)');
    ctx.fillStyle = grad;
    ctx.fill();

    // Max line
    ctx.strokeStyle = '#ef4444';
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    days.forEach((d, i) => {
        const x = getX(i);
        const y = getY(d.maxTemp);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
    });
    ctx.stroke();

    // Min line
    ctx.strokeStyle = '#3b82f6';
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    days.forEach((d, i) => {
        const x = getX(i);
        const y = getY(d.minTemp);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
    });
    ctx.stroke();

    // Points & labels
    days.forEach((d, i) => {
        const x = getX(i);
        const yMax = getY(d.maxTemp);
        const yMin = getY(d.minTemp);

        ctx.fillStyle = '#ef4444';
        ctx.beginPath();
        ctx.arc(x, yMax, 4.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.font = 'bold 11px Arial, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(`${d.maxTemp.toFixed(0)}°`, x, yMax - 10);

        ctx.fillStyle = '#2563eb';
        ctx.beginPath();
        ctx.arc(x, yMin, 4.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillText(`${d.minTemp.toFixed(0)}°`, x, yMin + 17);

        // X axis labels
        ctx.fillStyle = '#0f172a';
        ctx.font = 'bold 11px Arial, sans-serif';
        ctx.fillText(d.label, x, h - 32);
        ctx.fillStyle = '#64748b';
        ctx.font = '10px Arial, sans-serif';
        ctx.fillText(d.shortDate, x, h - 17);
    });

    return canvas.toDataURL('image/png');
};

export const renderWindRainChartPNG = (days: WeatherDay[]): string => {
    const w = 960;
    const h = 420;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx || days.length === 0) return '';

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, w - 2, h - 2);

    ctx.font = 'bold 17px Arial, sans-serif';
    ctx.fillStyle = '#0f172a';
    ctx.fillText('VENT, RAFALES (KM/H) & SEUIL LIMITE GRUE + PLUIE (%)', 28, 34);

    // Legend
    ctx.font = 'bold 11px Arial, sans-serif';
    ctx.fillStyle = '#0ea5e9';
    ctx.fillRect(w - 335, 19, 12, 10);
    ctx.fillText('Vent moyen', w - 318, 28);

    ctx.fillStyle = '#f59e0b';
    ctx.fillRect(w - 225, 19, 12, 10);
    ctx.fillText('Rafales', w - 208, 28);

    ctx.fillStyle = '#dc2626';
    ctx.fillRect(w - 135, 22, 14, 3);
    ctx.fillText('Seuil Grue 45', w - 116, 28);

    const padL = 56;
    const padR = 34;
    const padT = 68;
    const padB = 66;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;

    const maxWindVal = Math.max(55, ...days.map(d => Math.max(d.windSpeed, d.windGusts))) + 8;
    const maxScale = Math.ceil(maxWindVal / 10) * 10;
    const getY = (v: number) => padT + plotH - (v / maxScale) * plotH;

    // Horizontal grid
    ctx.font = '11px Arial, sans-serif';
    for (let step = 0; step <= 5; step++) {
        const v = (maxScale * step) / 5;
        const y = getY(v);
        ctx.strokeStyle = '#f1f5f9';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(padL, y);
        ctx.lineTo(w - padR, y);
        ctx.stroke();
        ctx.fillStyle = '#64748b';
        ctx.textAlign = 'right';
        ctx.fillText(`${v.toFixed(0)}`, padL - 10, y + 4);
    }

    // Bars per day
    const slotW = plotW / days.length;
    const barW = Math.min(18, slotW * 0.28);

    days.forEach((d, i) => {
        const cx = padL + slotW * i + slotW / 2;

        // Wind Speed bar
        const yW = getY(d.windSpeed);
        ctx.fillStyle = d.windSpeed > 45 ? '#dc2626' : '#0ea5e9';
        ctx.fillRect(cx - barW - 1, yW, barW, padT + plotH - yW);

        // Gusts bar
        const yG = getY(d.windGusts);
        ctx.fillStyle = d.windGusts > 60 ? '#ef4444' : '#f59e0b';
        ctx.fillRect(cx + 1, yG, barW, padT + plotH - yG);

        // Wind value label above tallest bar
        const topY = Math.min(yW, yG);
        ctx.font = 'bold 10px Arial, sans-serif';
        ctx.fillStyle = '#334155';
        ctx.textAlign = 'center';
        ctx.fillText(`${d.windSpeed.toFixed(0)}`, cx, topY - 6);

        // Rain probability pill under X axis
        if (d.precipProb > 0) {
            ctx.fillStyle = d.precipProb >= 60 ? '#dbeafe' : '#f1f5f9';
            ctx.fillRect(cx - 17, padT + plotH + 4, 34, 14);
            ctx.fillStyle = d.precipProb >= 60 ? '#1d4ed8' : '#475569';
            ctx.font = 'bold 9.5px Arial, sans-serif';
            ctx.fillText(`${d.precipProb}%`, cx, padT + plotH + 14);
        }

        // Day & Date
        ctx.fillStyle = '#0f172a';
        ctx.font = 'bold 10.5px Arial, sans-serif';
        ctx.fillText(d.label, cx, h - 22);
        ctx.fillStyle = '#64748b';
        ctx.font = '9.5px Arial, sans-serif';
        ctx.fillText(d.shortDate, cx, h - 9);
    });

    // Critical Crane Threshold Line (45 km/h)
    if (45 <= maxScale) {
        const yCrane = getY(45);
        ctx.save();
        ctx.strokeStyle = '#dc2626';
        ctx.lineWidth = 2.2;
        ctx.setLineDash([7, 5]);
        ctx.beginPath();
        ctx.moveTo(padL, yCrane);
        ctx.lineTo(w - padR, yCrane);
        ctx.stroke();
        ctx.restore();
    }

    // Vigilance Line (30 km/h)
    if (30 <= maxScale) {
        const yVig = getY(30);
        ctx.save();
        ctx.strokeStyle = '#d97706';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(padL, yVig);
        ctx.lineTo(w - padR, yVig);
        ctx.stroke();
        ctx.restore();
    }

    return canvas.toDataURL('image/png');
};

// ─── 4. Executive Multi-Page PDF Report Generator ─────────────────────────────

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

export const getGoogleMapsUrl = (lat: number, lng: number) =>
    `https://www.google.com/maps/place/${lat},${lng}/@${lat},${lng},17z`;

export const hasValidTaskGps = (task: SchedulingTaskData): boolean => {
    if (task.Latitude === null || task.Latitude === undefined || String(task.Latitude).trim() === '') return false;
    if (task.Longitude === null || task.Longitude === undefined || String(task.Longitude).trim() === '') return false;
    const lat = Number(task.Latitude);
    const lng = Number(task.Longitude);
    return !isNaN(lat) && !isNaN(lng) && lat !== 0 && lng !== 0;
};

export const resolveTaskTeamLabel = (task: SchedulingTaskData): string => {
    if (Array.isArray(task.shiftAssignments) && task.shiftAssignments.length > 0) {
        const uniqueTeams = Array.from(
            new Set(task.shiftAssignments.map(s => String(s.teamType || '').trim()).filter(Boolean))
        );
        if (uniqueTeams.length > 0) return uniqueTeams.join(' / ');
    }
    const rawTeam =
        task["TYPE D'EQUIPE"] ||
        (task as any).EQUIPE ||
        (task as any).TEAM ||
        (task as any).team ||
        (task as any).Equipe ||
        '';
    return String(rawTeam).trim() || '—';
};

export const generateExecutiveLiveMapReportPDF = async (opts: {
    siteWeather: SiteWeather | null;
    siteLocation: SiteLocation | null;
    forecastDays: number;
    mode: HseWeatherMode;
    selectedTasks: SchedulingTaskData[];
    projectName?: string;
    includeTasks: boolean;
}): Promise<void> => {
    const { siteWeather, siteLocation, forecastDays, mode, selectedTasks, projectName, includeTasks } = opts;
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4', compress: true });
    const pw = doc.internal.pageSize.getWidth(); // 297
    const ph = doc.internal.pageSize.getHeight(); // 210

    const siteNameClean = sanitizePdfText(siteLocation?.name || 'Site Non Specifie');
    const siteSubtitleClean = sanitizePdfText(
        siteLocation?.addressLine ||
            [siteLocation?.region, siteLocation?.country].filter(Boolean).join(', ') ||
            'Localisation GPS Directe'
    );
    const fullSiteLabel = sanitizePdfText(
        [siteLocation?.name, siteLocation?.region, siteLocation?.country].filter(Boolean).join(', ') || 'Site'
    );
    const coordsLabel = siteLocation ? `${siteLocation.lat.toFixed(5)}, ${siteLocation.lng.toFixed(5)}` : 'N/A';
    const dmsLabel = siteLocation ? formatDMS(siteLocation.lat, siteLocation.lng) : 'N/A';
    const nowStr = new Date().toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric' });
    const days = siteWeather ? siteWeather.forecast.slice(0, forecastDays) : [];

    // Pre-render high-resolution Panoramic Satellite Hybrid map!
    const satZoom = siteLocation?.suggestedZoom ?? 16;
    let satMapPng = '';
    if (siteLocation) {
        satMapPng = await renderStaticMapPNG({
            centerLat: siteLocation.lat,
            centerLng: siteLocation.lng,
            zoom: satZoom,
            style: 'satellite_hybrid',
            width: 1100,
            height: 1020,
            badgeTitle: 'IMPLANTATION SATELLITE HYBRIDE',
        });
    }

    // ── PAGE 1: Professional Cover Page ───────────────────────────────────────
    // Note: drawProfessionalCoverPage automatically calls doc.addPage() at the end!
    drawProfessionalCoverPage(doc, {
        title:
            includeTasks && selectedTasks.length > 0
                ? `DOSSIER CARTOGRAPHIQUE, METEO ${forecastDays}J & FICHES QR`
                : `DOSSIER D'IMPLANTATION SITE & METEO ${forecastDays} JOURS`,
        category: 'CARTOGRAPHIE & HSE',
        subcategory: sanitizePdfText(HSE_MODE_LABELS[mode]).toUpperCase(),
        description: sanitizePdfText(
            `Implantation satellite hybride du site, analyse graphique des previsions ${forecastDays} jours et recommandations HSE.`
        ),
        accentColor: [16, 185, 129],
        projectName: sanitizePdfText(projectName || 'Projet Arret Technique'),
        dateLabel: sanitizePdfText(nowStr),
        classification: 'RAPPORT EXECUTIF PROJET & HSE',
        docRef: `PLX-GEO-${forecastDays}J-${new Date().toISOString().slice(0, 10)}`,
        meta: [
            { label: 'LIEU / SITE SELECTIONNE', value: siteNameClean },
            { label: 'ADRESSE / REGION', value: siteSubtitleClean },
            { label: 'COORDONNEES GPS', value: coordsLabel },
            {
                label: 'CONTENU DU DOSSIER',
                value:
                    includeTasks && selectedTasks.length > 0
                        ? `Carte Satellite + Meteo ${days.length}J + ${selectedTasks.length} Fiche(s) QR`
                        : `Carte Satellite Hybride + Bulletin Meteo ${days.length || forecastDays}J`,
            },
        ],
    });

    // Helper: uses the page already added by drawProfessionalCoverPage first, then adds new pages after
    let firstContentPageUsed = false;
    const nextContentPage = () => {
        if (!firstContentPageUsed) {
            firstContentPageUsed = true;
        } else {
            doc.addPage();
        }
    };

    const drawPageHeader = (title: string, subtitle: string) => {
        doc.setFillColor(15, 23, 42);
        doc.rect(0, 0, pw, 18, 'F');
        doc.setFillColor(16, 185, 129);
        doc.rect(0, 18, pw, 1, 'F');

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(10.5);
        doc.setTextColor(255, 255, 255);
        doc.text(sanitizePdfText(title), 14, 8.2);

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.8);
        doc.setTextColor(148, 163, 184);
        doc.text(sanitizePdfText(subtitle), 14, 14);

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(9);
        doc.setTextColor(16, 185, 129);
        doc.text('PLANNEX GEO-HSE', pw - 14, 11.5, { align: 'right' });
    };

    // ── PAGE 2: Option A — Grande Carte Satellite Panoramique (65%) + Colonne Identité & QR (35%)
    if (siteLocation) {
        nextContentPage();
        drawPageHeader(
            `IMPLANTATION GEOGRAPHIQUE & ACCES AU SITE — ${siteNameClean.toUpperCase()}`,
            `${siteSubtitleClean}  |  GPS : ${coordsLabel}  |  DMS : ${dmsLabel}`
        );

        const contentY = 23;
        const contentH = ph - contentY - 12; // ~175 mm
        const leftMapW = 172; // ~64% of 269 mm
        const rightColX = 14 + leftMapW + 6; // 192 mm
        const rightColW = pw - 14 - rightColX; // 91 mm

        // Left: Large Panoramic Satellite Hybrid Card
        doc.setFillColor(248, 250, 252);
        doc.setDrawColor(203, 213, 225);
        doc.roundedRect(14, contentY, leftMapW, contentH, 2.5, 2.5, 'FD');
        if (satMapPng) {
            doc.addImage(satMapPng, 'JPEG', 15.5, contentY + 1.5, leftMapW - 3, contentH - 10, undefined, 'FAST');
        }
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.5);
        doc.setTextColor(15, 23, 42);
        doc.text(
            `VUE AERIENNE SATELLITE HYBRIDE HAUTE DEFINITION (Zoom z${satZoom} - Axes Routiers & Reperes)`,
            18,
            contentY + contentH - 3.2
        );

        // Right: Vertical Identity & QR Code Card
        doc.setFillColor(248, 250, 252);
        doc.setDrawColor(203, 213, 225);
        doc.roundedRect(rightColX, contentY, rightColW, contentH, 2.5, 2.5, 'FD');
        doc.setFillColor(16, 185, 129);
        doc.rect(rightColX, contentY, rightColW, 3, 'F');

        const innerX = rightColX + 6;
        const innerW = rightColW - 12;
        let ry = contentY + 11;

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.5);
        doc.setTextColor(16, 185, 129);
        doc.text("FICHE D'IDENTITE DU SITE", innerX, ry);
        ry += 3.5;
        doc.setDrawColor(226, 232, 240);
        doc.setLineWidth(0.3);
        doc.line(innerX, ry, rightColX + rightColW - 6, ry);
        ry += 6;

        const catBadge = siteLocation.category ? CATEGORY_BADGES[siteLocation.category].label : 'Site Selectionne';
        const liveCond = siteWeather
            ? `${siteWeather.current.temp.toFixed(0)} C - ${siteWeather.current.label} (Vent ${siteWeather.current.wind.toFixed(0)} km/h, Pluie ${siteWeather.current.precipProb}%)`
            : 'Non chargee';

        const verticalFields: [string, string][] = [
            ['LIEU / SITE SELECTIONNE', `${siteNameClean} (${sanitizePdfText(catBadge)})`],
            ['LOCALISATION / ADRESSE', siteSubtitleClean],
            ['COORDONNEES WGS84 (DECIMALES)', coordsLabel],
            ['COORDONNEES SEXAGESIMALES (DMS)', dmsLabel],
            ['METEO EN DIRECT SUR SITE', sanitizePdfText(liveCond)],
        ];

        verticalFields.forEach(([lbl, val]) => {
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(6.3);
            doc.setTextColor(100, 116, 139);
            doc.text(lbl, innerX, ry);

            doc.setFont('helvetica', 'bold');
            doc.setFontSize(8);
            doc.setTextColor(15, 23, 42);
            const lines = doc.splitTextToSize(val || '—', innerW).slice(0, 2);
            doc.text(lines, innerX, ry + 4.3);
            ry += 4.3 + lines.length * 3.8 + 3.2;
        });

        // Large Centered Site QR Code Box at bottom of Right Column
        const siteQrCanvas = document.getElementById('planex-site-qr-canvas') as HTMLCanvasElement | null;
        const mapsUrl = getGoogleMapsUrl(siteLocation.lat, siteLocation.lng);
        const remainingH = contentY + contentH - ry - 4;
        const qrBoxH = Math.max(54, remainingH);
        const qrImgSize = Math.min(44, qrBoxH - 15);
        const qrBoxY = contentY + contentH - qrBoxH - 4;

        doc.setFillColor(255, 255, 255);
        doc.setDrawColor(16, 185, 129);
        doc.setLineWidth(0.4);
        doc.roundedRect(innerX, qrBoxY, innerW, qrBoxH, 2.5, 2.5, 'FD');

        if (siteQrCanvas && qrImgSize > 20) {
            try {
                const qrUrl = siteQrCanvas.toDataURL('image/png');
                const qrImgX = rightColX + (rightColW - qrImgSize) / 2;
                doc.addImage(qrUrl, 'PNG', qrImgX, qrBoxY + 3, qrImgSize, qrImgSize, undefined, 'FAST');
            } catch { }
        }

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.2);
        doc.setTextColor(16, 185, 129);
        doc.text('SCAN -> ITINERAIRE GOOGLE MAPS', rightColX + rightColW / 2, qrBoxY + qrBoxH - 7, { align: 'center' });

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(6.3);
        doc.setTextColor(37, 99, 235);
        doc.text('Cliquer ou scanner pour lancer le GPS', rightColX + rightColW / 2, qrBoxY + qrBoxH - 3, { align: 'center' });
        doc.link(innerX, qrBoxY, innerW, qrBoxH, { url: mapsUrl });
    }

    // ── PAGE 3: Analyse Graphique & Tendances Météo 14 Jours ──────────────────
    if (siteWeather && days.length > 0) {
        nextContentPage();
        drawPageHeader(
            `ANALYSE VISUELLE & COURBES METEO (${days.length} JOURS) — ${siteNameClean.toUpperCase()}`,
            `Mode d'evaluation HSE : ${HSE_MODE_LABELS[mode]}  |  Analyse thermique, eolienne (seuil grue 45 km/h) et pluviometrique`
        );

        let safeCount = 0;
        let warnCount = 0;
        let dangerCount = 0;
        let maxWindDay = days[0];
        let rainTotal = 0;
        let bestStreakStart = '';
        let bestStreakEnd = '';
        let bestStreakLen = 0;
        let curStart = '';
        let curLen = 0;

        days.forEach(d => {
            const st = evaluateHseWeather(d, mode).status;
            if (st === 'danger') dangerCount++;
            else if (st === 'warning') warnCount++;
            else safeCount++;

            if (d.windSpeed > maxWindDay.windSpeed) maxWindDay = d;
            rainTotal += d.precipSum || 0;

            if (st === 'safe') {
                if (curLen === 0) curStart = `${d.label} ${d.shortDate}`;
                curLen++;
                if (curLen > bestStreakLen) {
                    bestStreakLen = curLen;
                    bestStreakStart = curStart;
                    bestStreakEnd = `${d.label} ${d.shortDate}`;
                }
            } else {
                curLen = 0;
            }
        });

        const bestWindowText =
            bestStreakLen >= 2
                ? `${bestStreakStart} -> ${bestStreakEnd} (${bestStreakLen}j)`
                : bestStreakLen === 1
                ? `${bestStreakStart} (1j)`
                : 'Aucune fenetre continue';

        const kpis: { label: string; val: string; sub: string; color: [number, number, number] }[] = [
            {
                label: 'METEO ACTUELLE',
                val: `${siteWeather.current.temp.toFixed(0)} C`,
                sub: sanitizePdfText(`${siteWeather.current.label} | ${siteWeather.current.wind.toFixed(0)} km/h`),
                color: [37, 99, 235],
            },
            {
                label: 'JOURS FAVORABLES',
                val: `${safeCount} / ${days.length} j`,
                sub: 'Execution normale autorisee',
                color: [16, 185, 129],
            },
            {
                label: 'JOURS VIGILANCE',
                val: `${warnCount} / ${days.length} j`,
                sub: 'Surveillance HSE vent / pluie',
                color: [245, 158, 11],
            },
            {
                label: 'JOURS CRITIQUES',
                val: `${dangerCount} / ${days.length} j`,
                sub: 'Restrictions levage / exterieur',
                color: [220, 38, 38],
            },
            {
                label: 'JOUR LE PLUS VENTE',
                val: `${maxWindDay.windSpeed.toFixed(0)} km/h`,
                sub: sanitizePdfText(`${maxWindDay.label} ${maxWindDay.shortDate} (Raf. ${maxWindDay.windGusts.toFixed(0)})`),
                color: [14, 116, 144],
            },
            {
                label: 'MEILLEURE FENETRE HSE',
                val: `${bestStreakLen} jour(s)`,
                sub: sanitizePdfText(bestWindowText),
                color: [124, 58, 237],
            },
        ];

        const gap = 3.5;
        const kw = (pw - 28 - gap * (kpis.length - 1)) / kpis.length;
        kpis.forEach((k, idx) => {
            const x = 14 + idx * (kw + gap);
            const y = 24;
            doc.setFillColor(248, 250, 252);
            doc.setDrawColor(226, 232, 240);
            doc.roundedRect(x, y, kw, 21, 2, 2, 'FD');
            doc.setFillColor(k.color[0], k.color[1], k.color[2]);
            doc.rect(x, y, 2, 21, 'F');

            doc.setFont('helvetica', 'bold');
            doc.setFontSize(6);
            doc.setTextColor(100, 116, 139);
            doc.text(k.label, x + 4.2, y + 5.5);

            doc.setFontSize(11);
            doc.setTextColor(15, 23, 42);
            doc.text(k.val, x + 4.2, y + 12.5);

            doc.setFont('helvetica', 'normal');
            doc.setFontSize(6);
            doc.setTextColor(71, 85, 105);
            doc.text(doc.splitTextToSize(k.sub, kw - 6)[0] || '', x + 4.2, y + 17.8);
        });

        const tempChartPng = renderTempForecastChartPNG(days);
        const windChartPng = renderWindRainChartPNG(days);
        const chartW = (pw - 34) / 2;
        const chartH = 92;
        const chartY = 51;

        if (tempChartPng) {
            doc.addImage(tempChartPng, 'PNG', 14, chartY, chartW, chartH, undefined, 'FAST');
        }
        if (windChartPng) {
            doc.addImage(windChartPng, 'PNG', 14 + chartW + 6, chartY, chartW, chartH, undefined, 'FAST');
        }

        // Synthesis Box underneath charts
        const synY = chartY + chartH + 6;
        doc.setFillColor(241, 245, 249);
        doc.setDrawColor(203, 213, 225);
        doc.roundedRect(14, synY, pw - 28, ph - synY - 12, 2, 2, 'FD');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8);
        doc.setTextColor(15, 23, 42);
        doc.text('SYNTHESE OPERATIONNELLE & CONSIGNES DE PLANIFICATION :', 19, synY + 7);

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.5);
        doc.setTextColor(51, 65, 85);
        const synthBullets = [
            `1. Bilan sur ${days.length} jours pour ${fullSiteLabel} : ${safeCount} jour(s) favorables, ${warnCount} jour(s) sous vigilance et ${dangerCount} jour(s) critiques (cumul pluie estime : ${rainTotal.toFixed(1)} mm).`,
            `2. Fenetre optimale recommandee pour les operations critiques (levage lourd, travaux exterieurs continus) : ${sanitizePdfText(bestWindowText)}.`,
            `3. Rappel seuils HSE : Vigilance grue des 30 km/h de vent ; arret levage imperatif au-dela de 45 km/h (ou rafales > 60 km/h). Protection soudage / sablage des 50% de risque pluie.`,
        ];
        synthBullets.forEach((line, li) => {
            doc.text(sanitizePdfText(line), 19, synY + 14 + li * 6.2);
        });

        // ── PAGE 4: Matrice Opérationnelle HSE 14 Jours ───────────────────────
        doc.addPage();
        drawPageHeader(
            `MATRICE OPERATIONNELLE HSE JOUR PAR JOUR (${days.length} JOURS) — ${siteNameClean.toUpperCase()}`,
            `Statut detaille par corps de metier : Levage / Grue, Soudage / Travaux Exterieurs, Beton / Refractaire`
        );

        const statusLabel = (st: 'safe' | 'warning' | 'danger') =>
            st === 'danger' ? 'CRITIQUE' : st === 'warning' ? 'VIGILANCE' : 'FAVORABLE';

        const tableBody = days.map(d => {
            const craneSt = evaluateHseWeather(d, 'crane');
            const weldSt = evaluateHseWeather(d, 'welding');
            const concSt = evaluateHseWeather(d, 'concrete');
            const modeSt = evaluateHseWeather(d, mode);
            const allAlerts = Array.from(new Set([...modeSt.alerts, ...craneSt.alerts, ...weldSt.alerts]));
            const rec =
                allAlerts.length > 0
                    ? sanitizePdfText(allAlerts.slice(0, 2).join(' | '))
                    : 'Conditions optimales - Execution standard autorisee';

            return [
                sanitizePdfText(`${d.label} ${d.shortDate}`),
                sanitizePdfText(WMO_CODES[d.weatherCode]?.label || 'Standard'),
                `${d.minTemp.toFixed(0)} C / ${d.maxTemp.toFixed(0)} C`,
                `${d.windSpeed.toFixed(0)} km/h (raf. ${d.windGusts.toFixed(0)})`,
                `${d.precipProb}% (${d.precipSum.toFixed(1)} mm)`,
                statusLabel(craneSt.status),
                statusLabel(weldSt.status),
                statusLabel(concSt.status),
                rec,
            ];
        });

        autoTable(doc, {
            startY: 23,
            margin: { left: 14, right: 14 },
            head: [[
                'JOUR & DATE',
                'CONDITIONS',
                'TEMP (MIN/MAX)',
                'VENT & RAFALES',
                'PLUIE (% / MM)',
                'LEVAGE / GRUE',
                'SOUDAGE / EXT.',
                'BETON / REFR.',
                'CONSIGNES & RECOMMANDATIONS HSE',
            ]],
            body: tableBody,
            styles: {
                fontSize: 7.4,
                cellPadding: 2.6,
                textColor: [30, 41, 59],
                lineColor: [226, 232, 240],
                lineWidth: 0.15,
            },
            headStyles: {
                fillColor: [15, 23, 42],
                textColor: [255, 255, 255],
                fontStyle: 'bold',
                fontSize: 7.2,
            },
            alternateRowStyles: {
                fillColor: [248, 250, 252],
            },
            columnStyles: {
                0: { fontStyle: 'bold', cellWidth: 23 },
                1: { cellWidth: 31 },
                2: { cellWidth: 24, halign: 'center' },
                3: { cellWidth: 31, halign: 'center' },
                4: { cellWidth: 24, halign: 'center' },
                5: { cellWidth: 24, halign: 'center', fontStyle: 'bold' },
                6: { cellWidth: 24, halign: 'center', fontStyle: 'bold' },
                7: { cellWidth: 24, halign: 'center', fontStyle: 'bold' },
                8: { cellWidth: 'auto' },
            },
            didParseCell: data => {
                if (data.section === 'body' && (data.column.index === 5 || data.column.index === 6 || data.column.index === 7)) {
                    const txt = String(data.cell.raw || '');
                    if (txt === 'CRITIQUE') {
                        data.cell.styles.fillColor = [254, 226, 226];
                        data.cell.styles.textColor = [185, 28, 28];
                    } else if (txt === 'VIGILANCE') {
                        data.cell.styles.fillColor = [254, 243, 199];
                        data.cell.styles.textColor = [180, 83, 9];
                    } else {
                        data.cell.styles.fillColor = [220, 252, 231];
                        data.cell.styles.textColor = [21, 128, 61];
                    }
                }
            },
        });
    }

    // ── PAGES 5+: Selected Tasks Overview Map + Individual Field QR Cards ─────
    if (includeTasks && selectedTasks.length > 0) {
        const gpsTasks = selectedTasks.filter(hasValidTaskGps);

        // If at least 1 selected task has GPS, render a Global Satellite Overview Map with numbered pins!
        if (gpsTasks.length > 0) {
            const avgLat = gpsTasks.reduce((s, t) => s + Number(t.Latitude), 0) / gpsTasks.length;
            const avgLng = gpsTasks.reduce((s, t) => s + Number(t.Longitude), 0) / gpsTasks.length;
            const latSpread = Math.max(...gpsTasks.map(t => Number(t.Latitude))) - Math.min(...gpsTasks.map(t => Number(t.Latitude)));
            const lngSpread = Math.max(...gpsTasks.map(t => Number(t.Longitude))) - Math.min(...gpsTasks.map(t => Number(t.Longitude)));
            const maxSpread = Math.max(latSpread, lngSpread);
            const overviewZoom = maxSpread < 0.002 ? 17 : maxSpread < 0.01 ? 15 : maxSpread < 0.05 ? 13 : 11;

            const overviewMapPng = await renderStaticMapPNG({
                centerLat: avgLat,
                centerLng: avgLng,
                zoom: overviewZoom,
                style: 'satellite_hybrid',
                width: 960,
                height: 540,
                badgeTitle: `PLAN DE MASSE DES TACHES GEOLOCALISEES (${gpsTasks.length})`,
                markers: gpsTasks.map((t, i) => ({
                    lat: Number(t.Latitude),
                    lng: Number(t.Longitude),
                    label: String(i + 1),
                    color: '#2563eb',
                })),
            });

            nextContentPage();
            drawPageHeader(
                `PLAN DE MASSE SATELLITE DES INTERVENTIONS TERRAIN (${gpsTasks.length} POINT(S) GPS)`,
                `Reperage numerote des taches selectionnees sur le site`
            );

            const leftMapW = 165;
            if (overviewMapPng) {
                doc.addImage(overviewMapPng, 'JPEG', 14, 24, leftMapW, 102, undefined, 'FAST');
            }

            // Legend table on the right
            autoTable(doc, {
                startY: 24,
                margin: { left: 14 + leftMapW + 5, right: 14 },
                head: [['#', 'OT', 'TACHE / EQUIPEMENT', 'EQUIPE']],
                body: gpsTasks.slice(0, 14).map((t, idx) => [
                    `#${idx + 1}`,
                    sanitizePdfText(String(t.OT || '—')),
                    sanitizePdfText(`${t['GLOBAL TASKS'] || ''} (${t['Nom Equipement'] || '—'})`).slice(0, 48),
                    sanitizePdfText(resolveTaskTeamLabel(t)),
                ]),
                styles: { fontSize: 6.8, cellPadding: 2 },
                headStyles: { fillColor: [37, 99, 235], textColor: [255, 255, 255], fontStyle: 'bold' },
                columnStyles: {
                    0: { cellWidth: 9, fontStyle: 'bold', halign: 'center' },
                    1: { cellWidth: 16 },
                    2: { cellWidth: 'auto' },
                    3: { cellWidth: 22 },
                },
            });
        }

        // Individual Field Cards (4 per page, 2x2 grid)
        const cardsPerPage = 4;
        for (let i = 0; i < selectedTasks.length; i += cardsPerPage) {
            nextContentPage();
            drawPageHeader(
                `FICHES D'ACCES TERRAIN & QR CODE GPS (${i + 1}-${Math.min(i + cardsPerPage, selectedTasks.length)} / ${selectedTasks.length})`,
                `Scannez le QR Code avec un smartphone pour ouvrir l'itineraire Google Maps vers l'equipement`
            );

            const chunk = selectedTasks.slice(i, i + cardsPerPage);
            const gridW = (pw - 34) / 2;
            const gridH = (ph - 34) / 2;

            chunk.forEach((t, idx) => {
                const col = idx % 2;
                const row = Math.floor(idx / 2);
                const x = 14 + col * (gridW + 6);
                const y = 24 + row * (gridH + 5);

                doc.setFillColor(248, 250, 252);
                doc.setDrawColor(203, 213, 225);
                doc.roundedRect(x, y, gridW, gridH - 2, 2.5, 2.5, 'FD');

                doc.setFillColor(16, 185, 129);
                doc.rect(x, y, 2.5, gridH - 2, 'F');

                const hasGps = hasValidTaskGps(t);
                const lat = Number(t.Latitude);
                const lng = Number(t.Longitude);

                const qrBoxW = 32;
                if (hasGps) {
                    const qrCanvas = document.getElementById(`planex-qr-canvas-${t.id}`) as HTMLCanvasElement | null;
                    if (qrCanvas) {
                        try {
                            const dataUrl = qrCanvas.toDataURL('image/png');
                            doc.setFillColor(255, 255, 255);
                            doc.setDrawColor(226, 232, 240);
                            doc.roundedRect(x + gridW - qrBoxW - 4, y + 5, qrBoxW, qrBoxW + 10, 2, 2, 'FD');
                            doc.addImage(dataUrl, 'PNG', x + gridW - qrBoxW - 1.5, y + 7, qrBoxW - 5, qrBoxW - 5, undefined, 'FAST');
                            doc.setFont('helvetica', 'bold');
                            doc.setFontSize(6);
                            doc.setTextColor(16, 185, 129);
                            doc.text('SCAN -> MAPS', x + gridW - qrBoxW / 2 - 4, y + qrBoxW + 7.5, { align: 'center' });
                            doc.setFont('helvetica', 'normal');
                            doc.setFontSize(5.5);
                            doc.setTextColor(100, 116, 139);
                            doc.text(`${lat.toFixed(4)}, ${lng.toFixed(4)}`, x + gridW - qrBoxW / 2 - 4, y + qrBoxW + 11.5, { align: 'center' });
                            doc.link(x + gridW - qrBoxW - 4, y + 5, qrBoxW, qrBoxW + 10, { url: getGoogleMapsUrl(lat, lng) });
                        } catch { }
                    }
                }

                const textMaxW = hasGps ? gridW - qrBoxW - 12 : gridW - 10;

                doc.setFont('helvetica', 'bold');
                doc.setFontSize(7);
                doc.setTextColor(37, 99, 235);
                doc.text(sanitizePdfText(`${t.DISCIPLINE || 'DISCIPLINE'}  |  OT ${t.OT || '—'}`), x + 6, y + 7);

                doc.setFont('helvetica', 'bold');
                doc.setFontSize(9);
                doc.setTextColor(15, 23, 42);
                const titleLines = doc.splitTextToSize(sanitizePdfText(t['GLOBAL TASKS'] || 'Tache'), textMaxW).slice(0, 2);
                doc.text(titleLines, x + 6, y + 13);

                doc.setFont('helvetica', 'normal');
                doc.setFontSize(7.5);
                doc.setTextColor(71, 85, 105);
                doc.text(
                    doc.splitTextToSize(sanitizePdfText(`Equipement : ${t['Nom Equipement'] || '—'}`), textMaxW)[0] || '',
                    x + 6,
                    y + 23
                );

                const metaPairs: [string, string][] = [
                    ['Equipe', sanitizePdfText(resolveTaskTeamLabel(t))],
                    ['Zone / Famille', sanitizePdfText([t.ZONE, t.FAMILLE].filter(Boolean).join(' / ') || '—')],
                    ['Debut', sanitizePdfText(fmtDate(t['START DATE'], true))],
                    ['Fin', sanitizePdfText(fmtDate(t['END DATE'], true))],
                    ['Duree / Eff.', `${t.DUREE || 0}h  (${t.EFFECTIF || 0} pers.)`],
                    ['Entreprise', sanitizePdfText(t.COMPANY || 'Interne')],
                ];

                metaPairs.forEach(([mLbl, mVal], mIdx) => {
                    const mCol = mIdx % 2;
                    const mRow = Math.floor(mIdx / 2);
                    const mx = x + 6 + mCol * (textMaxW / 2);
                    const my = y + 32 + mRow * 12;
                    doc.setFont('helvetica', 'bold');
                    doc.setFontSize(6);
                    doc.setTextColor(148, 163, 184);
                    doc.text(mLbl.toUpperCase(), mx, my);
                    doc.setFont('helvetica', 'bold');
                    doc.setFontSize(7.2);
                    doc.setTextColor(30, 41, 59);
                    doc.text(doc.splitTextToSize(mVal, textMaxW / 2 - 3)[0] || '—', mx, my + 4.2);
                });

                if (siteWeather) {
                    const startD = parseAnyDate(t['START DATE']);
                    const dk = startD ? startD.toISOString().split('T')[0] : null;
                    const day = dk ? siteWeather.forecast.find(f => f.date === dk) : siteWeather.forecast[0];
                    if (day) {
                        const tw = evaluateHseWeather(day, mode);
                        const wy = y + gridH - 9;
                        const badgeColor: [number, number, number] =
                            tw.status === 'danger' ? [220, 38, 38] : tw.status === 'warning' ? [217, 119, 6] : [16, 185, 129];
                        doc.setFont('helvetica', 'bold');
                        doc.setFontSize(6.8);
                        doc.setTextColor(badgeColor[0], badgeColor[1], badgeColor[2]);
                        doc.text(
                            sanitizePdfText(
                                `Meteo prevue (${day.shortDate}) : ${day.minTemp.toFixed(0)}/${day.maxTemp.toFixed(0)} C, Vent ${day.windSpeed.toFixed(0)} km/h, Pluie ${day.precipProb}% — ${tw.status === 'danger' ? 'CRITIQUE' : tw.status === 'warning' ? 'VIGILANCE' : 'FAVORABLE'}`
                            ),
                            x + 6,
                            wy
                        );
                    }
                }
            });
        }
    }

    // Footer page numbering
    const pageCount = doc.getNumberOfPages();
    for (let p = 2; p <= pageCount; p++) {
        doc.setPage(p);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7);
        doc.setTextColor(148, 163, 184);
        doc.text(sanitizePdfText(`PlanneX Geo-HSE — ${fullSiteLabel} — Genere le ${nowStr}`), 14, ph - 5);
        doc.text(`Page ${p} / ${pageCount}`, pw - 14, ph - 5, { align: 'right' });
    }

    const safeSlug = siteNameClean.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 30) || 'Site';
    const prefix =
        includeTasks && selectedTasks.length > 0
            ? 'PlanneX_Dossier_Carto_QR_Meteo'
            : `PlanneX_Dossier_Site_Meteo_${forecastDays}J`;
    doc.save(`${prefix}_${safeSlug}_${new Date().toISOString().slice(0, 10)}.pdf`);
};

