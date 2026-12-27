import { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, ChevronRight, LocateFixed, Users, Loader } from 'lucide-react';
import { fetchMap, saveMessageLocation, clearMessageLocation, fetchUserLocations, fetchGasilskeRegije } from '../utils/api.js';
import { geocodeAddress, parseLocation } from '../utils/parseLocation.js';
import { useSite } from '../context/SiteContext.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { getCountryCenter } from '../utils/countryCenters.js';
import { regijaColor } from '../utils/gasilskeRegije.js';
import repeatersSI from '../data/repeaters.si.json';
import { mapModeOptions, mapAgeOptions, readPreference, writePreference, visibleLocations, mergeLocations, hasCoordinates, isServerIntersection, isServerUnitAddress, approximateLocationLabel } from '../utils/alnzDisplay.mjs';

const TILE_URL  = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
const TILE_ATTR = '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
function safeColor(value, fallback = '#00ff9d') {
  return /^#[0-9a-f]{3,8}$/i.test(String(value)) ? value : fallback;
}

function fmtTime(ts, locale, hour12) {
  return new Date(ts).toLocaleString(locale, { hour12,
    day:'2-digit', month:'2-digit', year:'numeric', hour:'2-digit', minute:'2-digit' });
}

function Badge({ label, color }) {
  if (!label) return null;
  return (
    <span style={{ fontSize:'0.65rem', fontWeight:600, padding:'0.1rem 0.4rem',
      borderRadius:'0.75rem', color, background:color+'22', border:`1px solid ${color}44`, whiteSpace:'nowrap' }}>
      {label}
    </span>
  );
}

function Flash({ msg }) {
  if (!msg) return null;
  return <div style={{ padding:'0.4rem 0.75rem', borderRadius:'0.4rem', fontSize:'0.75rem', fontFamily:'monospace',
    color:'var(--accent-amber)', background:'color-mix(in srgb, var(--accent-amber) 10%, transparent)',
    border:'1px solid color-mix(in srgb, var(--accent-amber) 30%, transparent)',
    margin:'0.5rem 0.75rem' }}>{msg}</div>;
}

export default function MapView({ messages: liveMessages, flyToMsg, onFlyComplete, onLocationResolved, visible, resetKey, locationSharing }) {
  const { t } = useTranslation();
  const { mapDotColor = '#00ff9d', mapMaxAgeDays = 30, geocodeCountry = '', locale, hour12, enableInterventions } = useSite();
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';

  const mapRef         = useRef(null);
  const mapDivRef      = useRef(null);
  const markersRef     = useRef({});        // id → L.marker (always created)
  const clusterRef     = useRef(null);      // L.markerClusterGroup
  const heatRef        = useRef(null);      // L.heatLayer
  const popupHtmlRef = useRef(null);
  const previousLiveCoords = useRef(new Set());
  const mapMessagesRef = useRef([]);        // always-current mirror of mapMessages, for use in stable callbacks
  const [locationRows, setLocationRows] = useState([]);
  const [mapMode, setMapMode] = useState(() => readPreference('alnz.map.mode', mapModeOptions, 'capcode'));
  const [mapAge, setMapAge] = useState(() => readPreference('alnz.map.age', mapAgeOptions, '120'));
  const [clock, setClock] = useState(() => Date.now());
  const deletedIdsRef = useRef(new Set());
  const requestGeneration = useRef(0);
  useEffect(() => { writePreference('alnz.map.mode', mapMode); }, [mapMode]);
  useEffect(() => { writePreference('alnz.map.age', mapAge); }, [mapAge]);
  useEffect(() => {
    const tick = () => setClock(Date.now());
    const timer = setInterval(tick, 30000);
    document.addEventListener('visibilitychange', tick);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', tick); };
  }, []);
  const [selected,    setSelected]    = useState(null);
  const [loading,     setLoading]     = useState(true);
  const [geocoding,   setGeocoding]   = useState(false);

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [layerMode,   setLayerMode]   = useState('markers'); // 'markers' | 'cluster' | 'heat'
  const [showRepeaters, setShowRepeaters] = useState(false);
  const repeaterLayerRef = useRef(null);
  const [showRegije, setShowRegije] = useState(false);
  const regijeLayerRef = useRef(null); // L.geoJSON — fetched lazily on first toggle-on, kept afterwards
  const [dateFrom,    setDateFrom]    = useState('');
  const [dateTo,      setDateTo]      = useState('');
  const mapMessages = useMemo(() => visibleLocations(locationRows, {
    now: clock, siteDays: mapMaxAgeDays, age: mapAge, mode: mapMode, dateFrom, dateTo,
  }), [locationRows, clock, mapMaxAgeDays, mapAge, mapMode, dateFrom, dateTo]);
  const total = mapMessages.length;
  // Bound the in-memory rolling pool to the existing site window. Historical
  // range rows stay available until the user exits that range.
  useEffect(() => {
    if (dateFrom && dateTo) return;
    const cutoff = clock - mapMaxAgeDays * 86400000;
    setLocationRows(prev => {
      const next = prev.filter(m => Date.parse(m.timestamp) >= cutoff);
      return next.length === prev.length ? prev : next;
    });
  }, [clock, mapMaxAgeDays, dateFrom, dateTo]);
  // Do not let expired/superseded pins persist in the selected state.
  useEffect(() => {
    setSelected(prev => prev && !mapMessages.some(m => String(m.id) === String(prev.id)) ? null : prev);
  }, [mapMessages]);
  const mergeRows = useCallback(rows => setLocationRows(prev => mergeLocations(prev,
    rows.filter(m => !deletedIdsRef.current.has(String(m.id))))), []);

  const [mapReady, setMapReady] = useState(false);
  const pendingFlyRef = useRef(null);

  // ── User live location sharing (driven by App-level hook) ─────────────────
  const geoState    = locationSharing?.state    ?? 'idle';
  const geoPosition = locationSharing?.position ?? null;
  const myMarkerRef = useRef(null);

  // ── Admin: show other users' locations ────────────────────────────────────
  const [showUsers,    setShowUsers]    = useState(false);
  const userMarkersRef = useRef({});
  const usersIntervalRef = useRef(null);

  // Init Leaflet map
  useEffect(() => {
    if (mapRef.current || !mapDivRef.current || !window.L) return;
    const L   = window.L;
    const { lat: cLat, lon: cLon, zoom: cZoom } = getCountryCenter(geocodeCountry);
    const map = L.map(mapDivRef.current, { center:[cLat, cLon], zoom:cZoom });
    L.tileLayer(TILE_URL, { attribution:TILE_ATTR, maxZoom:19 }).addTo(map);

    // Create cluster group (hidden by default)
    if (L.markerClusterGroup) {
      clusterRef.current = L.markerClusterGroup({
        showCoverageOnHover: false,
        maxClusterRadius: 50,
        iconCreateFunction: (cluster) => L.divIcon({
          html: `<div style="
            width:36px;height:36px;border-radius:50%;
            background:${mapDotColor};opacity:0.85;
            display:flex;align-items:center;justify-content:center;
            font-weight:700;font-size:0.75rem;color:#000;
            border:2px solid #fff;box-shadow:0 0 8px ${mapDotColor};
            font-family:monospace;
          ">${cluster.getChildCount()}</div>`,
          className: '', iconSize:[36,36], iconAnchor:[18,18],
        }),
      });
    }

    mapRef.current = map;
    setMapReady(true);
    return () => { map.remove(); markersRef.current = {}; mapRef.current = null; clusterRef.current = null; heatRef.current = null; regijeLayerRef.current = null; setMapReady(false); };
  }, []);

  // ── Repeater sites overlay (Slovenia only) ────────────────────────────────
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !window.L) return;
    const L = window.L;

    if (geocodeCountry !== 'si' || !showRepeaters) {
      if (repeaterLayerRef.current) { try { map.removeLayer(repeaterLayerRef.current); } catch (_) {} }
      return;
    }

    const group = L.layerGroup(repeatersSI.map(site => L.marker([site.lat, site.lon], {
      icon: L.divIcon({
        className: '',
        html: `<div style="display:flex;align-items:center;justify-content:center;width:18px;height:18px;
          border-radius:50%;background:#8b5cf6;border:2px solid #fff;box-shadow:0 0 6px #8b5cf6;
          font-size:0.65rem;line-height:1;">📡</div>`,
        iconSize:[18,18], iconAnchor:[9,9], popupAnchor:[0,-9],
      }),
      zIndexOffset: 800,
    }).bindPopup(`<div style="font-family:monospace;font-size:0.8rem">
        <strong style="color:#8b5cf6">${site.name}</strong><br/>
        <span style="color:#888;font-size:0.7rem">ReCO ${site.reco} · ${site.region}</span><br/>
        <span style="color:#888;font-size:0.7rem">Kanal ${site.channel} · ${site.elevation} m n.m.</span><br/>
        <span style="color:#888;font-size:0.7rem">Rx ${site.rxFreq?.toFixed(4)} MHz</span>
      </div>`)));

    group.addTo(map);
    repeaterLayerRef.current = group;
    return () => { try { map.removeLayer(group); } catch (_) {} };
  }, [showRepeaters, geocodeCountry, mapReady]);

  // ── Gasilska regija overlay (Slovenia only) — fetched once on first toggle-on
  // (a few MB, not worth downloading for everyone who never opens this layer) and
  // kept in regijeLayerRef afterwards so re-toggling just adds/removes it.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !window.L) return;

    if (geocodeCountry !== 'si' || !showRegije) {
      if (regijeLayerRef.current && map.hasLayer(regijeLayerRef.current)) map.removeLayer(regijeLayerRef.current);
      return;
    }
    if (regijeLayerRef.current) { regijeLayerRef.current.addTo(map); return; }

    let cancelled = false;
    fetchGasilskeRegije().then(geojson => {
      if (cancelled || !mapRef.current) return;
      const layer = window.L.geoJSON(geojson, {
        style: f => {
          const c = regijaColor(f.properties.regija);
          return { color: c, weight: 2, fillColor: c, fillOpacity: 0.1 };
        },
      });
      layer.eachLayer(l => l.bindTooltip(l.feature.properties.regija, { sticky: true }));
      regijeLayerRef.current = layer;
      layer.addTo(mapRef.current);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [showRegije, geocodeCountry, mapReady]);

  // ── Sync blue "my location" dot from hook position ───────────────────────
  useEffect(() => {
    if (!mapRef.current || !window.L) return;
    if (geoPosition) {
      const { lat, lng } = geoPosition;
      if (myMarkerRef.current) {
        myMarkerRef.current.setLatLng([lat, lng]);
      } else {
        myMarkerRef.current = window.L.marker([lat, lng], {
          icon: window.L.divIcon({
            className: '',
            html: `<div style="width:14px;height:14px;border-radius:50%;background:#3b82f6;border:3px solid #fff;box-shadow:0 0 0 4px #3b82f655;"></div>`,
            iconSize:[14,14], iconAnchor:[7,7],
          }),
          zIndexOffset: 1000,
        }).bindPopup(`<div style="font-family:monospace;font-size:0.8rem"><strong style="color:#3b82f6">${t('mapView.you')}</strong><br/>${user?.username}</div>`)
          .addTo(mapRef.current);
      }
    } else {
      if (myMarkerRef.current) {
        try { mapRef.current?.removeLayer(myMarkerRef.current); } catch (_) {}
        myMarkerRef.current = null;
      }
    }
  }, [geoPosition, mapReady]);

  // ── Show users (admin) ────────────────────────────────────────────────────
  const refreshUserMarkers = useCallback(() => {
    if (!mapRef.current || !window.L) return;
    const L = window.L;
    fetchUserLocations().then(users => {
      const seen = new Set();
      users.forEach(u => {
        if (u.user_id === user?.id) return; // skip self — shown by myMarker
        seen.add(u.username);
        const existing = userMarkersRef.current[u.username];
        if (existing) {
          existing.setLatLng([u.lat, u.lng]);
        } else {
          const color = '#f59e0b';
          const marker = L.marker([u.lat, u.lng], {
            icon: L.divIcon({
              className: '',
              html: `<div style="display:flex;flex-direction:column;align-items:center;gap:2px">
                <div style="background:${color};color:#000;font-family:monospace;font-size:0.6rem;font-weight:700;padding:1px 5px;border-radius:3px;white-space:nowrap;box-shadow:0 1px 4px rgba(0,0,0,0.4)">${u.username}</div>
                <div style="width:10px;height:10px;border-radius:50%;background:${color};border:2px solid #fff;box-shadow:0 0 6px ${color}"></div>
              </div>`,
              iconSize:[60,28], iconAnchor:[30,28],
            }),
            zIndexOffset: 900,
          }).bindPopup(`<div style="font-family:monospace;font-size:0.8rem"><strong style="color:${color}">${u.username}</strong><br/><span style="color:#888;font-size:0.7rem">${u.lat.toFixed(5)}, ${u.lng.toFixed(5)}</span><br/><span style="color:#888;font-size:0.65rem">${fmtTime(u.updated_at + 'Z', locale, hour12)}</span></div>`)
            .addTo(mapRef.current);
          userMarkersRef.current[u.username] = marker;
        }
      });
      // Remove stale markers
      Object.keys(userMarkersRef.current).forEach(name => {
        if (!seen.has(name)) {
          try { mapRef.current?.removeLayer(userMarkersRef.current[name]); } catch (_) {}
          delete userMarkersRef.current[name];
        }
      });
    }).catch(() => {});
  }, [user, locale, hour12]);

  useEffect(() => {
    if (!isAdmin) return;
    if (showUsers) {
      refreshUserMarkers();
      usersIntervalRef.current = setInterval(refreshUserMarkers, 30_000);
    } else {
      clearInterval(usersIntervalRef.current);
      Object.values(userMarkersRef.current).forEach(m => {
        try { mapRef.current?.removeLayer(m); } catch (_) {}
      });
      userMarkersRef.current = {};
    }
    return () => clearInterval(usersIntervalRef.current);
  }, [showUsers, isAdmin]);

  // Refresh on tab entry and when the document resumes from background.
  useEffect(() => {
    if (visible) { mapRef.current?.invalidateSize(); setClock(Date.now()); }
  }, [visible, mapReady]);

  const DOT_SIZE = 20;

  function makeIcon(color, count, approximate = false) {
    const col = safeColor(color, safeColor(mapDotColor));
    const badge = count > 1
      ? `<div style="position:absolute;top:-9px;right:-9px;min-width:19px;height:19px;padding:0 4px;
          border-radius:10px;background:#ff4444;color:#fff;font-size:0.68rem;font-weight:700;
          font-family:monospace;line-height:17px;text-align:center;border:2px solid #fff;">${count > 99 ? '99+' : count}</div>`
      : '';
    return window.L.divIcon({
      className: '',
      html: `<div style="position:relative;width:${DOT_SIZE}px;height:${DOT_SIZE}px;">
        <div style="width:${DOT_SIZE}px;height:${DOT_SIZE}px;border-radius:50%;background:${col};border:2px ${approximate ? "dashed" : "solid"} #fff;box-shadow:0 0 7px ${col};display:grid;place-items:center;color:#fff;font-weight:bold;">${approximate ? "?" : ""}</div>
        ${badge}
      </div>`,
      iconSize:[DOT_SIZE,DOT_SIZE], iconAnchor:[DOT_SIZE/2,DOT_SIZE/2], popupAnchor:[0,-DOT_SIZE/2-2],
    });
  }

  // Build popup HTML listing every message that shares this marker's exact location
  function buildLocationPopupHtml(lat, lng) {
    const key = `${Number(lat).toFixed(5)},${Number(lng).toFixed(5)}`;
    const group = mapMessagesRef.current
      .filter(m => hasCoordinates(m) && `${m.lat.toFixed(5)},${m.lng.toFixed(5)}` === key)
      .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));

    const items = group.map(msg => {
      const color = safeColor(msg.alias_color, safeColor(mapDotColor));
      const label = msg.alias_name || msg.capcode;
      return `<div style="padding:6px 0;border-top:1px solid #ffffff22;">
        <strong style="color:${color}">${escapeHtml(label)}</strong>
        <span style="color:#888;font-size:0.68rem"> · ${escapeHtml(msg.capcode)} · ${escapeHtml(fmtTime(msg.timestamp, locale, hour12))}</span>
        ${msg.location_approximate ? '<div style="color:#f59e0b;font-weight:700">' + approximateLocationLabel(msg) + ' — exact incident location unverified</div>' : ''}
        <div style="margin-top:2px;word-break:break-word">${escapeHtml(msg.message || t('mapView.noText'))}</div>
        <button onclick="window.__pmDeleteLocation(${Number(msg.id)})" style="margin-top:4px;padding:2px 8px;font-size:0.7rem;font-family:monospace;cursor:pointer;border-radius:4px;border:1px solid #ff444466;background:transparent;color:#ff6666;">${t('mapView.deleteLocation')}</button>
      </div>`;
    }).join('');

    const header = group.length > 1
      ? `<div style="font-size:0.7rem;color:var(--accent-amber,#ffb800);font-weight:700;">${t('mapView.unitsAtLocation', { count: group.length })}</div>`
      : '';

    return `<div style="font-family:monospace;font-size:0.8rem;min-width:200px;max-height:280px;overflow-y:auto">
      ${header}${items}
    </div>`;
  }

  const deleteLocation = useCallback((id) => {
    clearMessageLocation(id).then(() => {
      deletedIdsRef.current.add(String(id));
      setLocationRows(prev => prev.filter(m => String(m.id) !== String(id)));
      setSelected(prev => String(prev?.id) === String(id) ? null : prev);
    }).catch(e => console.warn('[MapView] clear location failed:', e));
  }, []);

  useEffect(() => {
    window.__pmDeleteLocation = deleteLocation;
    return () => { delete window.__pmDeleteLocation; };
  }, [deleteLocation]);

  // ALNZ: reconcile all visual layers from the same filtered snapshot.
  // Never delete stored coordinates as part of display expiry/grouping.
  useEffect(() => {
    const map = mapRef.current, L = window.L;
    if (!mapReady || !map || !L) return;
    mapMessagesRef.current = mapMessages;
    popupHtmlRef.current = buildLocationPopupHtml;
    const wanted = new Set(mapMessages.map(m => String(m.id)));
    const cluster = clusterRef.current;
    // Clear membership before changing markers, including markers in a hidden cluster.
    if (cluster) { map.removeLayer(cluster); cluster.clearLayers(); }
    if (heatRef.current) { map.removeLayer(heatRef.current); heatRef.current = null; }
    const counts = new Map();
    for (const m of mapMessages) {
      const key = `${m.lat.toFixed(5)},${m.lng.toFixed(5)}`;
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    for (const [id, marker] of Object.entries(markersRef.current)) {
      if (!wanted.has(id)) { map.removeLayer(marker); delete markersRef.current[id]; }
      else if (layerMode !== 'markers') map.removeLayer(marker);
    }
    for (const msg of mapMessages) {
      const id = String(msg.id), key = `${msg.lat.toFixed(5)},${msg.lng.toFixed(5)}`;
      const icon = makeIcon(msg.alias_color || mapDotColor, counts.get(key), Boolean(msg.location_approximate));
      let marker = markersRef.current[id];
      if (!marker) {
        marker = L.marker([msg.lat, msg.lng], { icon }).bindPopup('', { maxWidth:320 });
        marker.on('click', () => {
          const current = mapMessagesRef.current.find(m => String(m.id) === id);
          if (!current) return;
          setSelected(current);
          marker.setPopupContent(popupHtmlRef.current(current.lat, current.lng));
        });
        markersRef.current[id] = marker;
      } else {
        const old = marker.getLatLng();
        if (old.lat !== msg.lat || old.lng !== msg.lng) marker.setLatLng([msg.lat,msg.lng]);
        marker.setIcon(icon);
        if (marker.isPopupOpen()) marker.setPopupContent(buildLocationPopupHtml(msg.lat,msg.lng));
      }
      if (layerMode === 'cluster' && cluster) cluster.addLayer(marker);
      else if (layerMode !== 'heat' || !L.heatLayer || msg.location_approximate) { if (!map.hasLayer(marker)) marker.addTo(map); }
    }
    if (layerMode === 'cluster' && cluster) cluster.addTo(map);
    if (layerMode === 'heat' && L.heatLayer) {
      heatRef.current = L.heatLayer(mapMessages.filter(m => !m.location_approximate).map(m => [m.lat,m.lng,0.5]), {
        radius:25, blur:15, maxZoom:17,
        gradient:{0.2:'#00ff9d',0.5:'#ffb800',0.8:'#ff4444'},
      }).addTo(map);
    }
  }, [mapMessages, mapReady, layerMode, mapDotColor, locale, hour12, t]);

  // Execute pending fly once map is ready
  useEffect(() => {
    if (!mapReady || !pendingFlyRef.current) return;
    const msg = pendingFlyRef.current;
    pendingFlyRef.current = null;
    setTimeout(() => flyTo(msg), 100);
  }, [mapReady]);

  // Fly to a message when navigated from feed via map pin button
  useEffect(() => {
    if (!flyToMsg) return;
    if (!mapRef.current) {
      pendingFlyRef.current = flyToMsg;
      onFlyComplete?.();
      return;
    }
    flyTo(flyToMsg);
    onFlyComplete?.();
  }, [flyToMsg]);
  // Fetch the site's allowed window or explicit historical date range.
  // Old responses cannot overwrite a newer request, reset or date selection.
  const geocodedRef = useRef(new Set());
  useEffect(() => {
    requestGeneration.current++;
    setLocationRows([]);
    setSelected(null);
  }, [mapMaxAgeDays, dateFrom, dateTo, resetKey]);

  useEffect(() => {
    const generation = requestGeneration.current;
    let cancelled = false;
    setLoading(true);
    fetchMap(dateFrom && dateTo ? 5000 : 2000, mapMaxAgeDays, dateFrom || null, dateTo || null)
      .then(rows => {
        if (!cancelled && generation === requestGeneration.current && Array.isArray(rows)) mergeRows(rows);
      })
      .catch(console.warn)
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [mapMaxAgeDays, dateFrom, dateTo, visible, resetKey, mergeRows]);

  // Preserve existing reset semantics: do not reinsert pre-reset live snapshots.
  const lastResetRef = useRef(resetKey);
  useEffect(() => {
    if (lastResetRef.current === resetKey) return;
    lastResetRef.current = resetKey;
    for (const m of liveMessages || []) deletedIdsRef.current.add(String(m.id));
    geocodedRef.current = new Set();
  }, [resetKey, liveMessages]);

  // Watch live messages — geocode any with addresses
  useEffect(() => {
    if (!liveMessages?.length) return;
    const cutoffMs = Date.now() - mapMaxAgeDays * 24 * 60 * 60 * 1000;

    // Honour location-cleared WebSocket updates, not just local delete buttons.
    const previous = previousLiveCoords.current;
    const cleared = liveMessages.filter(m => previous.has(String(m.id)) && !hasCoordinates(m));
    previousLiveCoords.current = new Set(liveMessages.filter(hasCoordinates).map(m => String(m.id)));
    if (cleared.length) {
      const ids = new Set(cleared.map(m => String(m.id)));
      for (const id of ids) deletedIdsRef.current.add(id);
      setLocationRows(prev => prev.filter(m => !ids.has(String(m.id))));
    }
    const historic = Boolean(dateFrom && dateTo);
    mergeRows(liveMessages.filter(m => hasCoordinates(m) && (historic || Date.parse(m.timestamp) >= cutoffMs)));
    liveMessages.forEach(msg => {
      if (deletedIdsRef.current.has(String(msg.id))) return;
      // Skip messages outside the age window so re-geocoded old messages
      // don't bypass the mapMaxAgeDays filter via WebSocket
      if (msg.timestamp && new Date(msg.timestamp).getTime() < cutoffMs) return;

      // Already geocoded: merged above. Hidden rows are retained for mode changes.
      if (hasCoordinates(msg)) return;

      // Skip if already geocoded in this session
      if (geocodedRef.current.has(msg.id)) return;

      // All NZ pager locations are resolved by the offline server parser.
      // Never bypass its precision labels, explicit GPS/metadata handling or
      // rejection of status reports with a browser Nominatim request.
      if (String(geocodeCountry).toLowerCase() === 'nz' && /^(?:FLEX|POCSAG)/i.test(String(msg.protocol))) return;

      // Keep NZ ambulance junctions in the offline server resolver as well.
      if (isServerIntersection(msg, geocodeCountry) || isServerUnitAddress(msg, geocodeCountry)) return;

      // Try to parse an address from the message text
      const loc = parseLocation(msg.message || '', geocodeCountry);
      if (!loc || loc.type !== 'address') return;

      // Mark as being geocoded
      geocodedRef.current.add(msg.id);
      setGeocoding(true);

      // Pass full location object so geocodeAddress can use the best query
      geocodeAddress(loc, geocodeCountry)
        .then(result => {
          if (!result) return;
          const enriched = { ...msg, lat: result.lat, lng: result.lng };

          if (deletedIdsRef.current.has(String(enriched.id))) return;
          mergeRows([enriched]);

          // Persist to DB and notify feed to show 📍 button
          if (enriched.id) {
            saveMessageLocation(enriched.id, result.lat, result.lng)
              .then(() => {
                onLocationResolved?.(enriched.id, result.lat, result.lng);
              })
              .catch(e => console.warn('[MapView] saveMessageLocation failed:', e));
          }
        })
        .catch(() => {})
        .finally(() => setGeocoding(false));
    });
  }, [liveMessages, mapMaxAgeDays, dateFrom, dateTo, geocodeCountry, mergeRows]);

  const flyTo = (msg) => {
    if (!msg || !hasCoordinates(msg)) return;
    setSelected(msg);
    if (!mapRef.current) return;
    // A feed jump may center an older incident, but never re-create an excluded pin.
    // Use All markers / an appropriate date range to display that historical pin.
    mapRef.current.flyTo([msg.lat, msg.lng], 15, { duration:0.8 });
    setTimeout(() => {
      const marker = markersRef.current[msg.id];
      if (!marker) return;
      marker.setPopupContent(buildLocationPopupHtml(msg.lat, msg.lng));
      marker.openPopup();
    }, 900);
    if (window.innerWidth <= 640) setSidebarOpen(false);
  };

  const SidebarContent = () => (
    <>
      <div style={{ padding:'0.6rem 0.75rem', borderBottom:'1px solid var(--border)',
        fontSize:'0.72rem', color:'var(--text-3)', fontFamily:'monospace',
        display:'flex', alignItems:'center', justifyContent:'space-between', gap:'0.5rem' }}>
        <span>📍 {t('mapView.locationCount', { count: total })}</span>
        <div style={{ display:'flex', gap:'0.5rem' }}>
          {geocoding && <span style={{ color:'var(--accent-amber)' }}>{t('mapView.geocoding')}</span>}
          {loading   && <span>{t('mapView.loading')}</span>}
        </div>
      </div>

      {/* Share my location */}
      <div style={{ padding:'0.4rem 0.5rem', borderBottom:'1px solid var(--border)',
        display:'flex', alignItems:'center', gap:'0.4rem', flexWrap:'wrap' }}>
        {geoState !== 'denied' ? (
          <button
            onClick={() => geoState === 'active' ? locationSharing?.stop() : locationSharing?.start()}
            style={{
              display:'flex', alignItems:'center', gap:'0.3rem',
              padding:'0.22rem 0.5rem', borderRadius:'0.35rem', fontSize:'0.72rem',
              fontWeight:500, cursor:'pointer', transition:'all 0.15s', flex:1,
              border: geoState === 'active'
                ? '1px solid color-mix(in srgb, #3b82f6 40%, transparent)'
                : '1px solid var(--border)',
              background: geoState === 'active'
                ? 'color-mix(in srgb, #3b82f6 12%, transparent)'
                : 'var(--bg-3)',
              color: geoState === 'active' ? '#3b82f6' : 'var(--text-2)',
            }}>
            {geoState === 'asking'
              ? <><Loader size={11} style={{ animation:'spin 1s linear infinite' }}/> {t('mapView.locating')}</>
              : <><LocateFixed size={11}/> {geoState === 'active' ? t('mapView.sharingLocation') : t('mapView.shareMyLocation')}</>}
          </button>
        ) : (
          <span style={{ fontSize:'0.68rem', color:'var(--accent-amber)', fontFamily:'monospace' }}>{t('mapView.locationBlocked')}</span>
        )}
        {isAdmin && (
          <button
            onClick={() => setShowUsers(s => !s)}
            title={t('mapView.showUsersTitle')}
            style={{
              display:'flex', alignItems:'center', gap:'0.3rem',
              padding:'0.22rem 0.5rem', borderRadius:'0.35rem', fontSize:'0.72rem',
              fontWeight:500, cursor:'pointer', transition:'all 0.15s',
              border: showUsers
                ? '1px solid color-mix(in srgb, var(--accent-amber) 40%, transparent)'
                : '1px solid var(--border)',
              background: showUsers
                ? 'color-mix(in srgb, var(--accent-amber) 12%, transparent)'
                : 'var(--bg-3)',
              color: showUsers ? 'var(--accent-amber)' : 'var(--text-2)',
            }}>
            <Users size={11}/> {t('mapView.users')}
          </button>
        )}
      </div>
      {/* ALNZ display-only map settings */}
      <div style={{ padding:'0.5rem', borderBottom:'1px solid var(--border)', display:'grid', gap:'0.35rem', flexShrink:0 }}>
        <label style={{ fontSize:'0.72rem', color:'var(--text-2)' }}>Incident markers</label>
        <select aria-label="Incident marker display mode" value={mapMode} onChange={e => setMapMode(e.target.value)}
          style={{ background:'var(--bg-2)', color:'var(--text-1)', border:'1px solid var(--border)', borderRadius:'0.3rem', padding:'0.3rem', width:'100%', fontSize:'0.75rem' }}>
          {mapModeOptions.map(([id,label]) => <option key={id} value={id}>{label}</option>)}
        </select>
        <label style={{ fontSize:'0.72rem', color:'var(--text-2)' }}>Automatically hide markers older than</label>
        <select aria-label="Marker retention" value={mapAge} onChange={e => { setMapAge(e.target.value); setClock(Date.now()); }}
          disabled={Boolean(dateFrom && dateTo)}
          style={{ background:'var(--bg-2)', color:'var(--text-1)', border:'1px solid var(--border)', borderRadius:'0.3rem', padding:'0.3rem', width:'100%', fontSize:'0.75rem' }}>
          {mapAgeOptions.map(([id,label]) => <option key={id} value={id}>{label}</option>)}
        </select>
        <span style={{ fontSize:'0.65rem', color:'var(--text-3)' }}>
          {dateFrom && dateTo ? 'Historical range: rolling expiry paused.' : `Checked every 30s; site maximum ${Math.round(mapMaxAgeDays * 24 * 60) / 60}h.`}
          {' '}Display only; stored messages unchanged. Locations are reported incidents, not GPS tracking.
        </span>
      </div>
      {/* Date range picker */}
      <div style={{ padding:'0.4rem 0.5rem', borderBottom:'1px solid var(--border)',
        display:'flex', alignItems:'center', gap:'0.3rem', flexWrap:'wrap' }}>
        <input type="date" value={dateFrom} max={dateTo || new Date().toISOString().slice(0,10)}
          onChange={e => setDateFrom(e.target.value)}
          style={{ flex:1, minWidth:0, fontSize:'0.7rem', fontFamily:'monospace', padding:'0.2rem 0.3rem',
            background:'var(--bg-2)', color:'var(--text-1)', border:'1px solid var(--border)',
            borderRadius:'0.3rem', colorScheme:'dark' }} />
        <span style={{ color:'var(--text-3)', fontSize:'0.7rem', flexShrink:0 }}>→</span>
        <input type="date" value={dateTo} min={dateFrom || undefined} max={new Date().toISOString().slice(0,10)}
          onChange={e => setDateTo(e.target.value)}
          style={{ flex:1, minWidth:0, fontSize:'0.7rem', fontFamily:'monospace', padding:'0.2rem 0.3rem',
            background:'var(--bg-2)', color:'var(--text-1)', border:'1px solid var(--border)',
            borderRadius:'0.3rem', colorScheme:'dark' }} />
        {(dateFrom || dateTo) && (
          <button onClick={() => { setDateFrom(''); setDateTo(''); }}
            title={t('mapView.resetRange')}
            style={{ flexShrink:0, fontSize:'0.7rem', padding:'0.2rem 0.4rem', borderRadius:'0.3rem',
              background:'transparent', border:'1px solid var(--border)', color:'var(--text-2)',
              cursor:'pointer', fontFamily:'monospace', lineHeight:1 }}>×</button>
        )}
      </div>
      <div style={{ padding:'0.2rem 0.5rem 0.3rem', fontSize:'0.65rem', color:'var(--text-3)',
        fontFamily:'monospace', borderBottom:'1px solid var(--border)' }}>
        {dateFrom && dateTo
          ? t('mapView.rangeUpTo5000')
          : t('mapView.defaultUpTo2000')}
      </div>
      <div style={{ flex:1, overflowY:'auto' }}>
        {mapMessages.length === 0 && !loading ? (
          <div style={{ padding:'1.5rem 1rem', color:'var(--text-3)', fontSize:'0.8rem',
            fontFamily:'monospace', textAlign:'center', lineHeight:1.7 }}>
            {t('mapView.noneYet')}<br/>
            {t('mapView.messagesContaining')}<br/>
            <code style={{ color:'var(--accent-amber)' }}>46.0569,14.5058</code><br/>
            {t('mapView.orAddressesLike')}<br/>
            <code style={{ color:'var(--accent-amber)' }}>Dunajska cesta 5</code><br/>
            {t('mapView.willAppearHere')}
          </div>
        ) : mapMessages.map(msg => (
          <div key={msg.id} onClick={() => flyTo(msg)} style={{
            padding:'0.5rem 0.75rem', cursor:'pointer',
            borderBottom:'1px solid var(--border-soft)',
            background: selected?.id===msg.id ? 'color-mix(in srgb, var(--accent-green) 8%, var(--bg-2))' : 'transparent',
            borderLeft: selected?.id===msg.id ? `3px solid var(--accent-green)` : '3px solid transparent',
            transition:'background 0.1s',
          }}>
            <div style={{ display:'flex', alignItems:'center', gap:'0.4rem', marginBottom:'0.2rem', flexWrap:'wrap' }}>
              <Badge label={msg.alias_name} color={msg.alias_color || '#4ade80'} />
              <Badge label={msg.group_name} color={msg.group_color || '#a855f7'} />
            </div>
            <div style={{ fontFamily:'monospace', fontSize:'0.7rem', color:'var(--text-3)', marginBottom:'0.2rem' }}>
              {msg.capcode} · {fmtTime(msg.timestamp, locale, hour12)}
            </div>
            <div style={{ fontFamily:'monospace', fontSize:'0.78rem', color:'var(--text-1)',
              overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>
              {msg.message || t('mapView.noText')}
            </div>
            <div style={{ fontFamily:'monospace', fontSize:'0.65rem', color:'var(--text-3)', marginTop:'0.15rem' }}>
              {msg.location_approximate && <span style={{ color:'var(--accent-amber)' }}>{approximateLocationLabel(msg)} · </span>}
              {msg.lat?.toFixed(6)}, {msg.lng?.toFixed(6)}
            </div>
          </div>
        ))}
      </div>
    </>
  );

  return (
    <>
      <div style={{ display:'flex', height:'100%', overflow:'hidden', position:'relative' }}>

        {/* ── Desktop sidebar ──────────────────────────────────── */}
        <div className="map-sidebar-desktop" style={{
          width:'260px', flexShrink:0, display:'flex', flexDirection:'column',
          background:'var(--bg-1)', borderRight:'1px solid var(--border)', overflow:'hidden',
        }}>
          {SidebarContent()}
        </div>

        {/* ── Map ──────────────────────────────────────────────── */}
        <div style={{ flex:1, position:'relative', minWidth:0 }}>
          <div ref={mapDivRef} style={{ width:'100%', height:'100%' }} />

          {/* Layer mode toggle — top right of map */}
          <div style={{ position:'absolute', top:'0.6rem', right:'0.6rem', zIndex:1000,
            display:'flex', gap:'0.3rem', background:'var(--bg-1)',
            border:'1px solid var(--border)', borderRadius:'0.5rem',
            padding:'0.25rem', boxShadow:'0 2px 8px rgba(0,0,0,0.3)' }}>
            {[
              { id:'markers', label:'📍',   title:t('mapView.individualMarkers') },
              { id:'cluster', label:<svg width="14" height="14" viewBox="0 0 14 14" fill="none" xmlns="http://www.w3.org/2000/svg">
                  <circle cx="5" cy="5" r="3.5" stroke="currentColor" strokeWidth="1.3"/>
                  <circle cx="9.5" cy="9.5" r="3.5" stroke="currentColor" strokeWidth="1.3"/>
                  <circle cx="4" cy="10" r="2" fill="currentColor" opacity="0.4"/>
                </svg>, title:t('mapView.clusteredMarkers'), disabled: !window.L?.markerClusterGroup },
              { id:'heat',    label:'🌡',   title:t('mapView.heatmapDensity'),   disabled: !window.L?.heatLayer },
            ].map(({ id, label, title, disabled }) => (
              <button key={id} onClick={() => !disabled && setLayerMode(id)} title={title}
                disabled={disabled}
                style={{
                  width:'28px', height:'26px', borderRadius:'0.3rem', border:'none',
                  cursor: disabled ? 'not-allowed' : 'pointer',
                  fontSize:'0.85rem', display:'flex', alignItems:'center', justifyContent:'center',
                  color: layerMode === id ? 'var(--accent-green)' : 'var(--text-2)',
                  background: layerMode === id
                    ? 'color-mix(in srgb, var(--accent-green) 20%, var(--bg-3))'
                    : 'transparent',
                  outline: layerMode === id ? '1px solid var(--accent-green)' : 'none',
                  opacity: disabled ? 0.4 : 1,
                  transition:'all 0.15s',
                }}>
                {label}
              </button>
            ))}
            {geocodeCountry === 'si' && (
              <button onClick={() => setShowRepeaters(s => !s)} title="Repetitorji ReCO"
                style={{
                  width:'28px', height:'26px', borderRadius:'0.3rem', border:'none', cursor:'pointer',
                  fontSize:'0.85rem', display:'flex', alignItems:'center', justifyContent:'center',
                  color: showRepeaters ? '#8b5cf6' : 'var(--text-2)',
                  background: showRepeaters
                    ? 'color-mix(in srgb, #8b5cf6 20%, var(--bg-3))'
                    : 'transparent',
                  outline: showRepeaters ? '1px solid #8b5cf6' : 'none',
                  transition:'all 0.15s',
                }}>
                📡
              </button>
            )}
            {geocodeCountry === 'si' && enableInterventions && (
              <button onClick={() => setShowRegije(s => !s)} title="Gasilske regije"
                style={{
                  width:'28px', height:'26px', borderRadius:'0.3rem', border:'none', cursor:'pointer',
                  fontSize:'0.85rem', display:'flex', alignItems:'center', justifyContent:'center',
                  color: showRegije ? '#22c55e' : 'var(--text-2)',
                  background: showRegije
                    ? 'color-mix(in srgb, #22c55e 20%, var(--bg-3))'
                    : 'transparent',
                  outline: showRegije ? '1px solid #22c55e' : 'none',
                  transition:'all 0.15s',
                }}>
                🗺️
              </button>
            )}
          </div>

          {/* Mobile: toggle sidebar button — shown by CSS on small screens */}
          <button className="map-sidebar-toggle" onClick={() => setSidebarOpen(o => !o)}
            style={{ display:'none', position:'absolute', top:'0.6rem', left:'0.6rem', zIndex:1000,
              background:'var(--bg-1)', border:'1px solid var(--border)', borderRadius:'0.4rem',
              padding:'0.4rem 0.6rem', cursor:'pointer', color:'var(--text-1)',
              fontSize:'0.75rem', fontFamily:'monospace', boxShadow:'0 2px 8px rgba(0,0,0,0.3)',
              alignItems:'center', gap:'0.35rem' }}>
            {sidebarOpen ? <ChevronLeft size={14}/> : <ChevronRight size={14}/>}
            {sidebarOpen ? t('mapView.hideList') : `📍 ${total}`}
          </button>
        </div>

        {/* ── Mobile sidebar overlay ───────────────────────────── */}
        {sidebarOpen && (
          <div className="map-sidebar-mobile" style={{
            position:'absolute', top:0, left:0, bottom:0, width:'85%', maxWidth:'300px',
            zIndex:999, display:'flex', flexDirection:'column',
            background:'var(--bg-1)', borderRight:'1px solid var(--border)',
            boxShadow:'4px 0 16px rgba(0,0,0,0.4)',
          }}>
            {SidebarContent()}
          </div>
        )}

        {/* Backdrop to close sidebar on mobile */}
        {sidebarOpen && (
          <div className="map-sidebar-mobile" onClick={() => setSidebarOpen(false)}
            style={{ position:'absolute', inset:0, zIndex:998,
              background:'rgba(0,0,0,0.3)' }} />
        )}
      </div>

      <style>{`
        @media (max-width: 640px) {
          .map-sidebar-desktop { display: none !important; }
          .map-sidebar-toggle  { display: flex !important; }
        }
      `}</style>
    </>
  );
}
