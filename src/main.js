import { API } from './api.js';
import { getPanelState, initPanel } from "./initPanel.js";
import { initMarkers } from "./initMarkers.js";
import {getLabel, initObjectLabels} from "./objectLabels.js";
import {initMenu} from "./menu.js";

const riverObjects = await API.getRiverObjects();
const panel = initPanel();
initMenu();
const { ifcMarkers, usgsMarkers } = initMarkers(riverObjects);
initObjectLabels(riverObjects);

document.addEventListener('data-panel:selection-changed', async () => {
    const sources = [];
    const ids = panel.sourceIds;
    for (const id of ids) {
        const observedData = await API.getRiverObjectData(id, getPanelState().variable, 400);
        const forecastData = await API.getRiverObjectData(id, getPanelState().variable, getPanelState().model);

        const source = {
            id,
            observed: observedData,
            forecasted: forecastData,
        };
        sources.push(source);
    }
    panel.changeSources(sources);
});

document.addEventListener('marker:selected', async (e) => {
    const {api_id} = e.detail;

    const observedData = await API.getRiverObjectData(api_id, getPanelState().variable, 400);
    const forecastData = await API.getRiverObjectData(api_id, getPanelState().variable, getPanelState().model);

    panel.removeUnpinnedSources();
    panel.addSource({
        id: api_id,
        observed: observedData,
        forecasted: forecastData,
        label: getLabel(api_id),
    });

    panel.show();
});

document.addEventListener('marker-collection:change', (e) => {
    const { collection, visible } = e.detail;

    if (collection === 'usgs') {
        if (visible) usgsMarkers.showAll();
        else usgsMarkers.hideAll();
    } else if (collection === 'ifc') {
        if (visible) ifcMarkers.showAll();
        else ifcMarkers.hideAll();
    }
});