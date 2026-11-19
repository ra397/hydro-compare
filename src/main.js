import { API } from './api.js';
import { getPanelState, initPanel, setVariable } from "./initPanel.js";
import { initMarkers } from "./initMarkers.js";
import { getLabel, initObjectLabels } from "./objectLabels.js";
import { initMenu } from "./menu.js";
import { MarkerLegend } from "./markerLegend.js";
import { map } from "./map.js";
import { pbfLayer } from "./pbfLayer.js";

const riverObjects = await API.getRiverObjects();
const panel = initPanel();
initMenu();
const { ifcMarkers, usgsMarkers } = initMarkers(riverObjects);
initObjectLabels(riverObjects);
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
const riverNetwork = new pbfLayer({
    map,
    name: "parcels",
    tileURL: (zxy) => `/net-tiles/${zxy}.pbf`,
    extent: { north: 42.0, south: 41.4, east: -91.2, west: -91.9 },
    z_min: 6,
    z_max: 18,
    featureStyle: (feature) => ({
        fillColor: feature.getProperty("type") === "A" ? "#3268a8" : "#a83232",
        fillOpacity: 0.5,
        strokeWeight: 1.5,
        clickable: true,
    }),
    clickEvnt: (lid) => {
        // Segments only have discharge.
        setVariable('discharge');
        showSource({
            id: `segment-${lid}`,
            kind: 'segment',
            apiId: lid,
            label: `${lid}`,
        });
    },
});
riverNetwork.show();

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

document.addEventListener('marker:selected', (e) => {
    const { api_id } = e.detail;
    setVariable('stage');
    showSource({
        id: api_id,
        kind: 'object',
        apiId: api_id,
        label: getLabel(api_id),
    });
});

const markerCollections = { usgs: usgsMarkers, ifc: ifcMarkers };

document.addEventListener('marker-collection:change', (e) => {
    const { collection, visible } = e.detail;
    const markers = markerCollections[collection];
    if (!markers) return;

    visible ? markers.showAll() : markers.hideAll();
    markerLegend.setVisible(collection, visible);
});