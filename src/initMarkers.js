import { Markers } from "./markers.js";
import { map } from "./map.js";

function createMarkerSelectedEvent(id) {
    return new CustomEvent('marker:selected', {
        detail: {
            api_id: id
        }
    });
}

export function initMarkers(markerData) {
    const SIZE = 30;

    const IFC_STYLE = `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 40 40">
        <circle cx="20" cy="20" r="7" fill="#0000d9" stroke="white" stroke-width="1.5"/>
        </svg>`;

    const USGS_STYLE = `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 40 40">
        <circle cx="20" cy="20" r="7" fill="#22864a" stroke="white" stroke-width="1.5"/>
        </svg>`;

    const SELECTED_STYLE = '<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 28 28">' +
        '<circle cx="14" cy="14" r="11" fill="#ef6c00" fill-opacity="0.25"/>' +
        '<circle cx="14" cy="14" r="7" fill="#ef6c00" stroke="#ffffff" stroke-width="1.5"/></svg>';

    const ifcMarkers = new Markers(map, IFC_STYLE, SELECTED_STYLE, SIZE);
    const usgsMarkers = new Markers(map, USGS_STYLE, SELECTED_STYLE, SIZE);

    for (const marker of markerData) {
        const { ifis_id: api_id, src, lat, lng, status } = marker;
        if (status === 1) {
            if (src === 'usgs_rs') {
                usgsMarkers.add(api_id, lat, lng);
            } else if (src === 'ifc_rs') {
                ifcMarkers.add(api_id, lat, lng);
            }
        }
    }

    Markers.onGlobalClick(async (id) => {
        const event = createMarkerSelectedEvent(id);
        document.dispatchEvent(event);
    });

    return { ifcMarkers, usgsMarkers };
}