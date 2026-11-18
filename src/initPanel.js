// State
import {DataPanel} from "./panel.js";

const panelState = {
    variable: 'stage',
    model: '403'
};

const labelMap = {
    'stage': {
        label: 'Stage',
        unit: 'ft',
    },
    'water_elevation': {
        label: 'Elevation',
        unit: 'ft',
    },
    'discharge': {
        label: 'Flow',
        unit: 'cfs',
    }
};

export function getPanelState() {
    return panelState;
}

const panelEvents = {
    selectionChanged : new CustomEvent('data-panel:selection-changed'),
};

// DOM
export function initPanel() {
    const panelEl = document.getElementById('data-panel');
    if (!panelEl) return;

    const panel = new DataPanel(panelEl);
    panel.setAxis(labelMap[panelState.variable].label, labelMap[panelState.variable].unit);

    const variableSelect = panelEl.querySelectorAll('.ifis-dp-seg');
    const modelSelect = panelEl.querySelector('.ifis-dp-model select');

    // Variable selection
    panelEl.querySelector('.ifis-dp-segmented').addEventListener('click', (e) => {
        const btn = e.target.closest('.ifis-dp-seg');
        if (!btn) return;

        panelState.variable = btn.dataset.variable;
        variableSelect.forEach((btn) => {
            const active = btn.dataset.variable === panelState.variable;
            btn.classList.toggle('selected', active);
        });

        document.dispatchEvent(panelEvents.selectionChanged);
        panel.setAxis(labelMap[panelState.variable].label, labelMap[panelState.variable].unit);
    });

    // Model selection
    modelSelect.addEventListener('change', (e) => {
        panelState.model = e.target.value;

        document.dispatchEvent(panelEvents.selectionChanged);
        panel.setAxis(labelMap[panelState.variable].label, labelMap[panelState.variable].unit);
    });

    // Close btn
    const closeBtn = panelEl.querySelector('.close-button');
    closeBtn.addEventListener('click', () => {
        panel.removeUnpinnedSources();
        panel.hide();
    });

    return panel;
}