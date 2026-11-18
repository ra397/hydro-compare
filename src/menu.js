export function initMenu() {
    const container = document.querySelector('.menu-container');
    const icons = container.querySelectorAll('.icons .icon');
    const menus = container.querySelectorAll('.menus .menu');
    let hideTimeout = null;

    function open(name) {
        clearTimeout(hideTimeout);
        menus.forEach(m => m.classList.toggle('active', m.dataset.menu === name));
        icons.forEach(icon => icon.classList.toggle('active', icon.dataset.menu === name));
        container.classList.add('active');
    }

    function close() {
        icons.forEach(icon => icon.classList.remove('active'));
        container.classList.remove('active');
    }

    icons.forEach(icon => {
        icon.addEventListener('mouseenter', () => open(icon.dataset.menu));
    });

    container.addEventListener('mouseenter', () => clearTimeout(hideTimeout));

    container.addEventListener('mouseleave', () => {
        clearTimeout(hideTimeout);
        hideTimeout = setTimeout(close, 300);
    });

    const markerMenu = container.querySelector('div[data-menu="markers"]');

    const markerCheckboxes = {
        usgs: markerMenu.querySelector('input[name="usgs_rs"]'),
        ifc: markerMenu.querySelector('input[name="ifc_rs"]'),
    };

    Object.entries(markerCheckboxes).forEach(([collection, checkbox]) => {
        checkbox.addEventListener('change', () => {
            document.dispatchEvent(new CustomEvent('marker-collection:change', {
                detail: {
                    collection,
                    visible: checkbox.checked
                }
            }));
        });
    });
}