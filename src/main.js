import { API } from './data-source';
import { DataPanel } from './panel.js';
import { getPanelState } from "./initPanel.js";
import { initMarkers } from "./initMarkers.js";
import {showToast} from "./toast.js";

const panel = new DataPanel(document.getElementById('data-panel'));

const markerData = await API.getRiverObjects();
initMarkers(markerData);

let addSourceEnabled = true;

(function initApp() {
    document.addEventListener('data-panel:selection-changed', async () => {
        const ids = panel.sourceIds;
        panel.setSources([]);
        for (const id of ids) {
            const observedData = await API.getRiverObjectData(id, getPanelState().variable, 400);
            const forecastData = await API.getRiverObjectData(id, getPanelState().variable, getPanelState().model);
            panel.addSource({
                id,
                observed: observedData,
                forecasted: forecastData,
                color: 'black'
            });
        }
        panel.show();
    });

    document.addEventListener('data-panel:add-source', () => {
        addSourceEnabled = true;
        panel.hide();
        showToast("Click on a marker to add data - (Esc) to cancel", 3000);
    });

    document.addEventListener('data-panel:closed', () => {
        panel.setSources([]);
        panel.hide();
    });

    document.addEventListener('marker:selected', async (e) => {
        const {id} = e.detail;
        if (addSourceEnabled) {
            panel.show();

            const observedData = await API.getRiverObjectData(id, getPanelState().variable, 400);
            const forecastData = await API.getRiverObjectData(id, getPanelState().variable, getPanelState().model);

            panel.addSource({
                id,
                observed: observedData,
                forecasted: forecastData,
                color: 'black'
            });

            panel.show();
            addSourceEnabled = false;
        } else {
            panel.setSources([]);
            const observedData = await API.getRiverObjectData(id, getPanelState().variable, 400);
            const forecastData = await API.getRiverObjectData(id, getPanelState().variable, getPanelState().model);

            panel.addSource({
                id,
                observed: observedData,
                forecasted: forecastData,
                color: 'black'
            });

            panel.show();
        }
    });

    // Canceling add source
    document.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        panel.show();
    });
})();