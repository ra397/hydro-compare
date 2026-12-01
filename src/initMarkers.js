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

    // size scales the whole icon (the circle is drawn in a 40x40 viewBox).
    const circleSvg = (fill, size = SIZE) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 40 40">
        <circle cx="20" cy="20" r="7" fill="${fill}" stroke="white" stroke-width="1.5"/>
        </svg>`;

    const ifcMarkers = new Markers(map, circleSvg('#0000d9'), SIZE);
    const usgsMarkers = new Markers(map, circleSvg('#22864a'), SIZE);
    const objectCollection = new Map(); // api_id -> the Markers collection holding it

    for (const marker of markerData) {
        const { ifis_id: api_id, src, lat, lng, status } = marker;
        if (status === 1) {
            if (src === 'usgs_rs') {
                usgsMarkers.add(api_id, lat, lng);
                objectCollection.set(api_id, usgsMarkers);
            } else if (src === 'ifc_rs') {
                ifcMarkers.add(api_id, lat, lng);
                objectCollection.set(api_id, ifcMarkers);
            }
        }
    }

    Markers.onGlobalClick(async (id) => {
        const event = createMarkerSelectedEvent(id);
        document.dispatchEvent(event);
    });

    return { ifcMarkers, usgsMarkers, objectCollection, circleSvg, SIZE };
}