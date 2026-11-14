// State
const panelState = {
    variable: 'stage',
    model: '403'
};

export function getPanelState() {
    return panelState;
}

const panelEvents = {
    selectionChanged : new CustomEvent('data-panel:selection-changed'),
    addSource : new CustomEvent('data-panel:add-source'),
    panelClosed : new CustomEvent('data-panel:closed'),
};

// DOM
(function initPanel() {
    const panelEl = document.getElementById('data-panel');
    if (!panelEl) return;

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
    });

    // Model selection
    modelSelect.addEventListener('change', (e) => {
        panelState.model = e.target.value;

        document.dispatchEvent(panelEvents.selectionChanged);
    });

    // Add source button
    const addSourceBtn = panelEl.querySelector('#add-data-source');
    addSourceBtn.addEventListener('click', () => {
        document.dispatchEvent(panelEvents.addSource);
    });

    // Close btn
    const closeBtn = panelEl.querySelector('.close-button');
    closeBtn.addEventListener('click', () => {
        document.dispatchEvent(panelEvents.panelClosed);
    });
})();