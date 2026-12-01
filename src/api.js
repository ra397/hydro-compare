import {showToast} from "./toast.js";
import {PbfReader} from "pbf";
import {decode as geobufDecode} from "geobuf";

const BASE_URL = '/ifis2025/api3';

// The server's error bodies carry no detail ({"success":0}, or plain text
// mislabeled as JSON), so the status code is all there is to report.
const STATUS_MESSAGES = {
    400: 'the request was invalid',
    404: 'it was not found on the server',
};

// Every failure surfaces here. Replace the body with the toast module later.
function reportError(message, details) {
    console.log(`[data-source] ${message}`, details);

    showToast(message, 5000);
}

// Resolves to the parsed JSON, or to null after reporting a failure.
async function fetchJson(url, description) {
    let response;
    try {
        response = await fetch(url);
    } catch (cause) {
        reportError(`Could not load ${description}: the server could not be reached`, { url, cause });
        return null;
    }

    if (!response.ok) {
        const reason = STATUS_MESSAGES[response.status] ?? `the server responded with HTTP ${response.status}`;
        reportError(`Could not load ${description}: ${reason}`, { url, status: response.status });
        return null;
    }

    try {
        return await response.json();
    } catch (cause) {
        reportError(`Could not load ${description}: the response was not valid JSON`, { url, cause });
        return null;
    }
}

async function fetchArrayBuffer(url, description) {
    let response;
    try {
        response = await fetch(url);
    } catch (cause) {
        reportError(`Could not load ${description}: the server could not be reached`, { url, cause });
    }
    if (!response.ok) {
        const reason = STATUS_MESSAGES[response.status] ?? `the server responded with HTTP ${response.status}`;
        reportError(`Could not load ${description}: ${reason}`, { url, status: response.status });
        return null;
    }
    try {
        return await response.arrayBuffer();
    } catch (cause) {
        reportError(`Could not load ${description}: the response was not valid binary data`, { url, cause });
        return null;
    }
}

async function getRiverObjects() {
    return fetchJson(`/ifis2025/api2/getRvrObj`, 'river objects');
}

/**
 * Time series for a river object (gauge).
 *
 * @param {number|string} object_id
 * @param {'stage'|'water_elevation'|'discharge'} variable
 * @param {400|401|402|403} product
 * @returns {Promise<{timestamps: string[], data: number[]}|null>} null if the
 *   request failed. Empty arrays mean the request was valid but has no data.
 */
async function getRiverObjectData(object_id, variable, product) {
    const params = new URLSearchParams({ oid: object_id, variable, product });
    return fetchJson(
        `${BASE_URL}/river/data?${params}`,
        `${variable} for river object ${object_id} (product ${product})`,
    );
}

/**
 * Forecast time series for a river network segment.
 *
 * The server builds the timestamps from referenceTime and accepts any integer,
 * so pass a value from getReferenceTime.
 *
 * @param {number|string} segment_id
 * @param {number} referenceTime Unix seconds
 * @param {401|402|403} product Segments have no product 400.
 * @returns {Promise<{timestamps: string[], data: number[]}|null>} null if the
 *   request failed.
 */
function getRiverNetworkSegmentData(segment_id, referenceTime, product) {
    const path = [product, referenceTime, segment_id].map(encodeURIComponent).join('/');
    return fetchJson(
        `${BASE_URL}/getFlowHLM/?fcst=/${path}`,
        `forecast for segment ${segment_id} (product ${product})`,
    );
}

/**
 * Variables available for a river object (gauge). Only river objects have this
 * endpoint; network segments only have discharge.
 *
 * @param {number|string} object_id
 * @param {400|401|402|403} [product] Limit the check to one product.
 * @returns {Promise<{stage: 0|1, water_elevation: 0|1, discharge: 0|1}|null>}
 *   null if the request failed.
 */
async function getRiverObjectVariables(object_id, product) {
    const params = new URLSearchParams({ oid: object_id });
    if (product != null) params.set('product', product);
    return fetchJson(
        `${BASE_URL}/river/variables?${params}`,
        `available variables for river object ${object_id}`,
    );
}

async function getClickableSegments() {
    const buf = await fetchArrayBuffer('/data/dat/linkno_202310_strOrd2_sort.dat', 'clickable segments');
    return new Int32Array(buf);
}

async function getBasinGeom(linkno) {
    const buf = await fetchArrayBuffer(`/ifis2025/api2/net-basin/?linkno=${linkno}`, 'basin geometry');
    const pbf = new PbfReader(new Uint8Array(buf));
    return geobufDecode(pbf);
}

/**
 * Latest forecast reference time for a product.
 *
 * @param {401|402|403} product
 * @returns {Promise<number|null>} Unix seconds, or null if the request failed
 *   or the product has no reference time.
 */
async function getReferenceTime(product) {
    const url = `${BASE_URL}/getFlowHLM/refTime/?fcst=${encodeURIComponent(product)}`;
    const description = `reference time for product ${product}`;
    const result = await fetchJson(url, description);
    if (result === null) {
        return null;
    }

    // The server answers HTTP 200 with refTime -1 for an unknown product.
    if (!(result.refTime > 0)) {
        reportError(`Could not load ${description}: the server has none for this product`, { url, result });
        return null;
    }
    return result.refTime;
}

export const API = { getRiverObjectData, getRiverObjectVariables, getRiverNetworkSegmentData, getReferenceTime,
    getClickableSegments, getRiverObjects, getBasinGeom };
