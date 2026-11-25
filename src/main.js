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
        // Segments only have discharge.
        setVariable('discharge');
        showSource({
            id: `segment-${lid}`,
            kind: 'segment',
            apiId: lid,
            label: `${lid}`,
        });
        const geojson = await API.getBasinGeom(lid);
        displayBasin(map, geojson);
    },
});
riverNetwork.show();

// Map features currently drawn in a series color: `${kind}:${apiId}` -> { kind, apiId, color }
let coloredFeatures = new Map();

function colorFeature({ kind, apiId, color }) {
    if (kind === 'segment') riverNetwork.setFeatureOverride(apiId, { strokeColor: color });
    else objectCollection.get(apiId)?.changeStyle(apiId, circleSvg(color), SIZE);
}

function restoreFeature({ kind, apiId }) {
    if (kind === 'segment') riverNetwork.clearFeatureOverride(apiId);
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
        API.getRiverObjectData(apiId, variable, 400),
        API.getRiverObjectData(apiId, variable, model),
    ]);
    return { observed, forecasted };
}

/** Replaces the unpinned sources with this one and opens the panel. */
async function showSource(source) {
    const data = await fetchSourceData(source);
    panel.removeUnpinnedSources();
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
    setVariable('stage');
    showSource({
        id: api_id,
        kind: 'object',
        apiId: api_id,
        label: objectLabels.get(api_id) ?? api_id,
    });
    const linkno = objectLinkNo.get(api_id);
    const geojson = await API.getBasinGeom(linkno);
    displayBasin(map, geojson);
});

const markerCollections = { usgs: usgsMarkers, ifc: ifcMarkers };

document.addEventListener('marker-collection:change', (e) => {
    const { collection, visible } = e.detail;
    const markers = markerCollections[collection];
    if (!markers) return;

    visible ? markers.showAll() : markers.hideAll();
    markerLegend.setVisible(collection, visible);
});