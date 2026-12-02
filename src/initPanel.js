// State
import {DataPanel} from "./panel.js";
import {makeDraggable} from "./draggable.js";

const panelState = {
    variable: 'discharge',
    model: '403',
    focusMode: false,
};

// Key order is the preference order when picking a fallback variable.
const labelMap = {
    'discharge': {
        label: 'Flow',
        unit: 'cfs',
    },
    'stage': {
        label: 'Stage',
        unit: 'ft',
    },
    'water_elevation': {
        label: 'Elevation',
        unit: 'ft',
    },
};

export function getPanelState() {
    return panelState;
}

// Set by initPanel once the DOM is ready.
let applyVariable = null;

/** Selects a variable as if its button were clicked (updates UI, axis, refetches). */
export function setVariable(variable) {
    applyVariable?.(variable);
}

const panelEvents = {
    selectionChanged : new CustomEvent('data-panel:selection-changed'),
    focusModeChanged : (enabled) => new CustomEvent('data-panel:focus-mode', { detail: { enabled } }),
};

// DOM
export function initPanel() {
    const panelEl = document.getElementById('data-panel');
    if (!panelEl) return;

    makeDraggable(panelEl, panelEl.querySelector('.ifis-dp-toolbar'));

    const panel = new DataPanel(panelEl, {
        height: 325,
    });
    panel.setAxis(labelMap[panelState.variable].label, labelMap[panelState.variable].unit);

    const variableSelect = panelEl.querySelectorAll('.ifis-dp-seg');
    const modelSelect = panelEl.querySelector('.ifis-dp-model select');

    // Variable selection
    applyVariable = (variable) => {
        if (variable === panelState.variable) return;

        panelState.variable = variable;
        variableSelect.forEach((btn) => {
            const active = btn.dataset.variable === panelState.variable;
            btn.classList.toggle('selected', active);
        });

        document.dispatchEvent(panelEvents.selectionChanged);
        panel.setAxis(labelMap[panelState.variable].label, labelMap[panelState.variable].unit);
    };

    // Disable variables that no source on the panel has. If the selected one
    // became unavailable (e.g. its source was removed), switch to one that is.
    document.addEventListener('data-panel:sources-changed', () => {
        const available = panel.availableVariables(Object.keys(labelMap));
        variableSelect.forEach((btn) => {
            btn.disabled = available != null && !available.has(btn.dataset.variable);
        });
        if (available?.size && !available.has(panelState.variable)) {
            applyVariable(Object.keys(labelMap).find((v) => available.has(v)));
        }
    });

    panelEl.querySelector('.ifis-dp-segmented').addEventListener('click', (e) => {
        const btn = e.target.closest('.ifis-dp-seg');
        if (!btn || btn.disabled) return;
        applyVariable(btn.dataset.variable);
    });

    // Model selection
    modelSelect.addEventListener('change', (e) => {
        panelState.model = e.target.value;

        document.dispatchEvent(panelEvents.selectionChanged);
        panel.setAxis(labelMap[panelState.variable].label, labelMap[panelState.variable].unit);
    });

    // Focus mode: hide markers that are not data sources on the plot
    const focusCheckbox = panelEl.querySelector('.ifis-dp-focus input');
    focusCheckbox.checked = panelState.focusMode;
    focusCheckbox.addEventListener('change', () => {
        panelState.focusMode = focusCheckbox.checked;
        document.dispatchEvent(panelEvents.focusModeChanged(panelState.focusMode));
    });

    // Close btn
    const closeBtn = panelEl.querySelector('.close-button');
    closeBtn.addEventListener('click', () => {
        panel.reset();
    });

    return panel;
}