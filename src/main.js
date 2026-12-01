import { API } from './api.js';
import { getPanelState, initPanel, setVariable } from "./initPanel.js";
import { initMarkers } from "./initMarkers.js";
import { initMenu } from "./menu.js";
import { MarkerLegend } from "./markerLegend.js";
import { map } from "./map.js";
import { pbfLayer } from "./pbfLayer.js";
import { displayBasin } from "./basinBoundary.js";

const riverObjects = await API.getRiverObjects();
const panel = initPanel();
initMenu();
const { ifcMarkers, usgsMarkers, objectCollection, circleSvg, SIZE } = initMarkers(riverObjects);
const objectLabels = new Map(riverObjects.map(o => [o.ifis_id, o.src_id]));
const objectLinkNo = new Map(riverObjects.map(o => [o.ifis_id, o.link_id]));
const markerLegend = new MarkerLegend(document.querySelector('#marker-legend'), {
    categories: [
        {
            name: 'Markers',
            entries: [
                { key: 'usgs', label: 'USGS Gauges',        icon: usgsMarkers.getStyle(), visible: true },
                { key: 'ifc',  label: 'IFC Stream Sensors', icon: ifcMarkers.getStyle(),  visible: true },
            ],
        },
    ],
});

const clickableSegments = new Set(await API.getClickableSegments());
const isClickableSegment = (id) => clickableSegments.has(id);
const SEGMENT_STYLE = { strokeColor: "#46bcec80", strokeWeight: 1.5, clickable: false };
const CLICKABLE_SEGMENT_STYLE = { ... SEGMENT_STYLE, strokeColor: "#46bcecff", clickable: true };
const riverNetwork = new pbfLayer({
    map,
    name: "parcels",
    tileURL: (zxy) => `/net-tiles/${zxy}.pbf`,
    extent: {
        "south": 40.29764644457849,
        "west": -97.01173778977297,
        "north": 43.77238135207173,
        "east": -90.06288525071047,
    },
    z_min: 6,
    z_max: 18,
    featureStyle: (f) => isClickableSegment(f.getProperty('lid')) ? CLICKABLE_SEGMENT_STYLE : SEGMENT_STYLE,
    clickEvnt: async (lid) => {
        // Cache the clicked segment's shape now, while its tiles are loaded, so
        // the highlight survives zooming (which replaces the tiles).
        const geometries = riverNetwork.getLoadedGeometries(lid);
        if (geometries.length) segmentGeometries.set(String(lid), geometries);

        // Segments only have discharge.
        setVariable('discharge');
        showSource({
            id: `segment-${lid}`,
            kind: 'segment',
            apiId: lid,
            label: `${lid}`,
            variables: ['discharge'],
        });
        const geojson = await API.getBasinGeom(lid);
        displayBasin(map, geojson);
    },
});
riverNetwork.show();

// Segment highlights are drawn as their own Data layers, independent of the tiles.
// lid (string) -> geometries cached at click time; kept so a recolor still works.
const segmentGeometries = new Map();
// lid (string) -> google.maps.Data currently drawn for that segment
const segmentHighlights = new Map();

const SEGMENT_WEIGHT = 3;
const SEGMENT_HOVER_WEIGHT = 6;
const segmentStyle = (color, hovered) => ({
    strokeColor: color,
    strokeWeight: hovered ? SEGMENT_HOVER_WEIGHT : SEGMENT_WEIGHT,
    zIndex: hovered ? 1001 : 1000,
    clickable: false,
});

function highlightSegment(lid, color, hovered = false) {
    unhighlightSegment(lid);
    const geometries = segmentGeometries.get(String(lid));
    if (!geometries?.length) return;

    const layer = new google.maps.Data({ map });
    geometries.forEach((geometry) => layer.add({ geometry }));
    layer.setStyle(segmentStyle(color, hovered));
    segmentHighlights.set(String(lid), layer);
}

function unhighlightSegment(lid) {
    segmentHighlights.get(String(lid))?.setMap(null);
    segmentHighlights.delete(String(lid));
}

// Map features currently drawn in a series color: `${kind}:${apiId}` -> { kind, apiId, color }
let coloredFeatures = new Map();

// Keys of the features whose panel sources are under the pointer (legend row or plot traces).
let hoveredKeys = new Set();
const HOVER_SIZE = Math.round(SIZE * 1.61);

function colorFeature({ kind, apiId, color }) {
    const hovered = hoveredKeys.has(`${kind}:${apiId}`);
    if (kind === 'segment') {
        const layer = segmentHighlights.get(String(apiId));
        // Restyle in place when the layer exists; recreating it would flicker on hover.
        if (layer) layer.setStyle(segmentStyle(color, hovered));
        else highlightSegment(apiId, color, hovered);
    } else {
        const size = hovered ? HOVER_SIZE : SIZE;
        objectCollection.get(apiId)?.changeStyle(apiId, circleSvg(color, size), size,
            { zIndex: hovered ? 1000 : 0 });
    }
}

function restoreFeature({ kind, apiId }) {
    if (kind === 'segment') unhighlightSegment(apiId);
    else objectCollection.get(apiId)?.restoreStyle(apiId);
}

// The panel sends every series while open and an empty list while closed;
// only features whose color actually changed are touched.
document.addEventListener('data-panel:series-colors', (e) => {
    const next = new Map(e.detail.series.map((s) => [`${s.kind}:${s.apiId}`, s]));

    for (const [key, entry] of coloredFeatures) {
        if (next.get(key)?.color !== entry.color) restoreFeature(entry);
    }
    for (const [key, entry] of next) {
        if (coloredFeatures.get(key)?.color !== entry.color) colorFeature(entry);
    }
    coloredFeatures = next;
    applyFocus();
});

/**
 * Focus mode: only markers that are panel sources (visible or hidden on the plot)
 * stay on the map. Inert while the panel is closed or has no marker sources, so
 * the user can always click a marker to get back in.
 */
function applyFocus() {
    const plotted = new Set(
        [...coloredFeatures.values()].filter((s) => s.kind === 'object').map((s) => s.apiId),
    );
    const active = getPanelState().focusMode && panel.isOpen && plotted.size > 0;
    const filter = active ? (id) => plotted.has(id) : null;
    usgsMarkers.setFilter(filter);
    ifcMarkers.setFilter(filter);
}

document.addEventListener('data-panel:focus-mode', applyFocus);

// Enlarge the map objects of the panel sources under the pointer (several when
// plot traces are near-tied). detail is an array of { kind, apiId }.
document.addEventListener('data-panel:hover', (e) => {
    const next = new Set(e.detail.map(({ kind, apiId }) => `${kind}:${apiId}`));
    const changed = [...hoveredKeys, ...next].filter((k) => hoveredKeys.has(k) !== next.has(k));
    hoveredKeys = next;
    for (const key of changed) {
        const entry = coloredFeatures.get(key);
        if (entry) colorFeature(entry);
    }
});

/**
 * Fetches the series for one panel source, using the API that matches its kind:
 * river objects (markers) use getRiverObjectData, network segments use
 * getReferenceTime + getRiverNetworkSegmentData (forecast only).
 */
async function fetchSourceData({ kind, apiId }) {
    const { variable, model } = getPanelState();

    if (kind === 'segment') {
        // Segments only have discharge; plot nothing under another variable's axis.
        if (variable !== 'discharge') return { observed: [], forecasted: [] };

        const refTime = await API.getReferenceTime(model);
        const forecasted = refTime === null
            ? null
            : await API.getRiverNetworkSegmentData(apiId, refTime, model);
        return { observed: [], forecasted };
    }

    const [observed, forecasted] = await Promise.all([
        API.getRiverObjectData(apiId, variable, 1),
        API.getRiverObjectData(apiId, variable, model),
    ]);
    return { observed, forecasted };
}

// In preference order: the first one a source has is the default.
const ALL_VARIABLES = ['discharge', 'stage', 'water_elevation'];

/**
 * Variables a river object has, as a list. If the check fails, all variables
 * are assumed so the buttons are not locked by a network error.
 */
async function fetchObjectVariables(apiId) {
    const result = await API.getRiverObjectVariables(apiId);
    if (result == null) return ALL_VARIABLES;
    return ALL_VARIABLES.filter((v) => Number(result[v]) === 1);
}

/** Adds this source to the panel (or refreshes it if already there) and opens the panel. */
async function showSource(source) {
    const data = await fetchSourceData(source);
    panel.addSource({ ...source, ...data });
    panel.show();
}

document.addEventListener('data-panel:selection-changed', async () => {
    const refs = panel.sourceRefs;
    const sources = await Promise.all(
        refs.map(async (ref) => ({ ...ref, ...(await fetchSourceData(ref)) })),
    );
    panel.changeSources(sources);
});

document.addEventListener('marker:selected', async (e) => {
    const {api_id} = e.detail;
    const basin = API.getBasinGeom(objectLinkNo.get(api_id));

    // Flow if available, then stage, then elevation.
    const variables = await fetchObjectVariables(api_id);
    setVariable(variables[0] ?? 'discharge');
    showSource({
        id: api_id,
        kind: 'object',
        apiId: api_id,
        label: objectLabels.get(api_id) ?? api_id,
        variables,
    });
    displayBasin(map, await basin);
});

const markerCollections = { usgs: usgsMarkers, ifc: ifcMarkers };

document.addEventListener('marker-collection:change', (e) => {
    const { collection, visible } = e.detail;
    const markers = markerCollections[collection];
    if (!markers) return;

    visible ? markers.showAll() : markers.hideAll();
    markerLegend.setVisible(collection, visible);
});