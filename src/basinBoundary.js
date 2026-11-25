let currentBasin = null;

export function displayBasin(map, geojson) {
    if (currentBasin) {
        currentBasin.setMap(null);
        currentBasin = null;
    }
    const basin = new google.maps.Data();
    basin.addGeoJson(geojson);
    basin.setStyle({
        zIndex: 99,
        clickable: 0,
        strokeOpacity:1,
        strokeColor: 'rgb(232,30,0)',
        fillColor: 'rgba(42,96,232,0.3)',
        strokeWeight: 1.5
    });
    basin.setMap(map);
    currentBasin = basin;
    return basin;
}