// ==UserScript==
// @id             iitc-plugin-portal-maintainer
// @name           IITC plugin: Portal maintainer
// @category       Misc
// @version        1.0.0
// @description    Portal maintenance helper
// @include        https://intel.ingress.com/*
// @include        https://intel-x.ingress.com/*
// @match          https://intel.ingress.com/*
// @match          https://intel-x.ingress.com/*
// @grant          none
// ==/UserScript==

function wrapper(plugin_info) {
    'use strict';

    // ==== S2 geometry block ====

    const d2r = Math.PI / 180.0;
    const r2d = 180.0 / Math.PI;

    const S2 = {};

    function LatLngToXYZ(latLng) {
        const phi = latLng.lat * d2r;
        const theta = latLng.lng * d2r;
        const cosphi = Math.cos(phi);

        return [Math.cos(theta) * cosphi, Math.sin(theta) * cosphi, Math.sin(phi)];
    }

    function XYZToLatLng(xyz) {
        const lat = Math.atan2(xyz[2], Math.sqrt(xyz[0] * xyz[0] + xyz[1] * xyz[1]));
        const lng = Math.atan2(xyz[1], xyz[0]);

        return {lat: lat * r2d, lng: lng * r2d};
    }

    function largestAbsComponent(xyz) {
        const temp = [Math.abs(xyz[0]), Math.abs(xyz[1]), Math.abs(xyz[2])];

        if (temp[0] > temp[1]) {
            if (temp[0] > temp[2]) {
                return 0;
            }
            return 2;
        }

        if (temp[1] > temp[2]) {
            return 1;
        }

        return 2;
    }

    function faceXYZToUV(face,xyz) {
        let u, v;

        switch (face) {
            case 0: u =	xyz[1] / xyz[0]; v =	xyz[2] / xyz[0]; break;
            case 1: u = -xyz[0] / xyz[1]; v =	xyz[2] / xyz[1]; break;
            case 2: u = -xyz[0] / xyz[2]; v = -xyz[1] / xyz[2]; break;
            case 3: u =	xyz[2] / xyz[0]; v =	xyz[1] / xyz[0]; break;
            case 4: u =	xyz[2] / xyz[1]; v = -xyz[0] / xyz[1]; break;
            case 5: u = -xyz[1] / xyz[2]; v = -xyz[0] / xyz[2]; break;
            default: throw {error: 'Invalid face'};
        }

        return [u,v];
    }

    function XYZToFaceUV(xyz) {
        let face = largestAbsComponent(xyz);

        if (xyz[face] < 0) {
            face += 3;
        }

        const uv = faceXYZToUV(face, xyz);

        return [face, uv];
    }

    function FaceUVToXYZ(face, uv) {
        const u = uv[0];
        const v = uv[1];

        switch (face) {
            case 0: return [1, u, v];
            case 1: return [-u, 1, v];
            case 2: return [-u,-v, 1];
            case 3: return [-1,-v,-u];
            case 4: return [v,-1,-u];
            case 5: return [v, u,-1];
            default: throw {error: 'Invalid face'};
        }
    }

    function STToUV(st) {
        const singleSTtoUV = function (st) {
            if (st >= 0.5) {
                return (1 / 3.0) * (4 * st * st - 1);
            }
            return (1 / 3.0) * (1 - (4 * (1 - st) * (1 - st)));

        };

        return [singleSTtoUV(st[0]), singleSTtoUV(st[1])];
    }

    function UVToST(uv) {
        const singleUVtoST = function (uv) {
            if (uv >= 0) {
                return 0.5 * Math.sqrt (1 + 3 * uv);
            }
            return 1 - 0.5 * Math.sqrt (1 - 3 * uv);

        };

        return [singleUVtoST(uv[0]), singleUVtoST(uv[1])];
    }

    function STToIJ(st,order) {
        const maxSize = 1 << order;

        const singleSTtoIJ = function (st) {
            const ij = Math.floor(st * maxSize);
            return Math.max(0, Math.min(maxSize - 1, ij));
        };

        return [singleSTtoIJ(st[0]), singleSTtoIJ(st[1])];
    }

    function IJToST(ij,order,offsets) {
        const maxSize = 1 << order;

        return [
            (ij[0] + offsets[0]) / maxSize,
            (ij[1] + offsets[1]) / maxSize
        ];
    }

    // S2Cell class
    S2.S2Cell = function () {};

    //static method to construct
    S2.S2Cell.FromLatLng = function (latLng, level) {
        const xyz = LatLngToXYZ(latLng);
        const faceuv = XYZToFaceUV(xyz);
        const st = UVToST(faceuv[1]);
        const ij = STToIJ(st,level);

        return S2.S2Cell.FromFaceIJ(faceuv[0], ij, level);
    };

    S2.S2Cell.FromFaceIJ = function (face, ij, level) {
        const cell = new S2.S2Cell();
        cell.face = face;
        cell.ij = ij;
        cell.level = level;

        return cell;
    };

    S2.S2Cell.prototype.toString = function () {
        return 'F' + this.face + 'ij[' + this.ij[0] + ',' + this.ij[1] + ']@' + this.level;
    };

    S2.S2Cell.prototype.getLatLng = function () {
        const st = IJToST(this.ij, this.level, [0.5, 0.5]);
        const uv = STToUV(st);
        const xyz = FaceUVToXYZ(this.face, uv);

        return XYZToLatLng(xyz);
    };

    S2.S2Cell.prototype.getCornerLatLngs = function () {
        const offsets = [
            [0.0, 0.0],
            [0.0, 1.0],
            [1.0, 1.0],
            [1.0, 0.0]
        ];

        return offsets.map(offset => {
            const st = IJToST(this.ij, this.level, offset);
            const uv = STToUV(st);
            const xyz = FaceUVToXYZ(this.face, uv);

            return XYZToLatLng(xyz);
        });
    };

    // -----------------------------------------------------------------------
    // S2 helper for L14 cells
    // -----------------------------------------------------------------------

    /**
   * Compute the S2 L14 cell id string for a given lat/lng.
   * This uses S2.S2Cell.FromLatLng(...).toString() as the cell key.
   * @param {number} lat
   * @param {number} lng
   * @returns {string}
   */
    function getL14CellIdFromLatLng(lat, lng) {
        // level 14 for our maintenance grids
        var cell = S2.S2Cell.FromLatLng({ lat: lat, lng: lng }, 14);
        return cell.toString(); // e.g. "F1ij[1234,5678]@14"
    }

    /**
 * Parse "F{face}ij[{i},{j}]@{level}" into parts.
 * @param {string} cellIdStr
 * @returns {{face:number,i:number,j:number,level:number}|null}
 */
    function parseL14CellIdString(cellIdStr) {
        var m = /^F(\d+)ij\[(\d+),(\d+)\]@(\d+)$/.exec(cellIdStr || '');
        if (!m) return null;
        return {
            face: parseInt(m[1], 10),
            i: parseInt(m[2], 10),
            j: parseInt(m[3], 10),
            level: parseInt(m[4], 10)
        };
    }

    /**
 * Build S2 cell from L14 id string.
 * @param {string} cellIdStr
 * @returns {any|null} S2.S2Cell
 */
    function s2CellFromL14IdString(cellIdStr) {
        var p = parseL14CellIdString(cellIdStr);
        if (!p) return null;
        return S2.S2Cell.FromFaceIJ(p.face, [p.i, p.j], p.level);
    }

    /**
 * Linear interpolate two lat/lng points.
 * @param {{lat:number,lng:number}} a
 * @param {{lat:number,lng:number}} b
 * @param {number} t
 * @returns {{lat:number,lng:number}}
 */
    function lerpLatLng(a, b, t) {
        return {
            lat: a.lat + (b.lat - a.lat) * t,
            lng: a.lng + (b.lng - a.lng) * t
        };
    }


    /**
   * Convenience wrapper that uses IITC portal object.
   * @param {any} portal Leaflet portal object from window.portals[guid]
   * @returns {{cellId:string, title:string, lat:number, lng:number}|null}
   */
    function getL14FromPortal(portal) {
        if (!portal || !portal.options || !portal.options.data) return null;
        var d = portal.options.data;
        // IITC portal has .options.data.latE6 / lngE6 in most builds
        var lat = d.latE6 / 1e6;
        var lng = d.lngE6 / 1e6;
        var title = d.title || '';
        var cellId = getL14CellIdFromLatLng(lat, lng);
        return {
            cellId: cellId,
            title: title,
            lat: lat,
            lng: lng
        };
    }


    // Ensure IITC plugin stub is a function, as IITC expects
    if (typeof window.plugin !== 'function') window.plugin = function () {};

    // Create our plugin namespace
    window.plugin.portalMaintainer = window.plugin.portalMaintainer || {};
    var pm = window.plugin.portalMaintainer;

    // Missing portals overlay
    pm.missingPortalLayer = null;
    pm.missingLayerEnabled = false;

    // Watched cells overlay (L14)
    pm.watchedCellLayer = null;
    pm.watchedCellLayerEnabled = false;

    pm.WATCHED_CELL_MIN_ZOOM = 15;

    // How far inner quad is pulled towards center (0..1)
    pm.WATCHED_CELL_INNER_SHRINK = 0.02;

    pm.WATCHED_CELL_PANE_NAME = 'portal-maintainer-cells';

    // -----------------------------------------------------------------------
    // Data model (types, documented as JSDoc for reference)
    // -----------------------------------------------------------------------

    /**
   * @typedef {Object} DimensionState
   * @property {'unknown'|'ok'|'suspectedManual'|'suspectedAuto'|'materialsReady'|'submitted'|'waitingResult'|'fixed'|'rejected'|'abandoned'} status
   * @property {number} lastChangedAt   // timestamp (ms)
   * @property {'manual'|'intelDiff'|'import'} lastChangedSource
   * @property {string=} lastChangedEventId
   */

    /**
   * @typedef {Object} PortalRecord
   * @property {string} portalId
   * @property {string} lastKnownTitle
   * @property {{lat:number,lng:number}} lastKnownLocation
   * @property {'present'|'missing'|'removed'|'unknown'} lastKnownExistence
   * @property {string} lastKnownS2CellL14
   * @property {number|null} lastIntelSeenAt
   * @property {{
   *   photo: DimensionState,
   *   location: DimensionState,
   *   text: DimensionState,
   *   existence: DimensionState
   * }} dimensions
   */

    /**
   * @typedef {Object} PortalEvent
   * @property {string} eventId
   * @property {string} portalId
   * @property {'photo'|'location'|'text'|'existence'=} dimension
   * @property {'manual_mark_issue'|'manual_mark_ok'|'manual_mark_materialsReady'|'manual_mark_abandoned'|'manual_reset_unknown'|'intel_title_changed'|'intel_location_changed'|'intel_portal_deleted'|'intel_portal_found'|'submission_created'|'submission_result'|'field_visit'|'note'} type
   * @property {number} timestamp
   * @property {'manual'|'intelDiff'|'import'} source
   * @property {{
   *   oldTitle?: string,
   *   newTitle?: string,
   *   oldLocation?: {lat:number,lng:number},
   *   newLocation?: {lat:number,lng:number},
   *   channel?: 'recon'|'support'|'other',
   *   ticketId?: string,
   *   descriptionText?: string,
   *   result?: 'accepted'|'rejected'|'other',
   *   visitNote?: string,
   *   note?: string,
   *   oldExistence?: 'present'|'missing'|'removed'|'unknown',
   *   newExistence?: 'present'|'missing'|'removed'|'unknown'
   * }=} payload
   */

    /**
   * @typedef {Object} CellSummary
   * @property {string} cellIdL14
   * @property {number} totalPortals
   * @property {number} healthyPortals
   * @property {number} portalsWithIssues
   * @property {number} abandonedPortals
   * @property {number} removedPortals
   * @property {number|null} lastAnyVisitAt
   * @property {number|null} lastFullScanAt
   * @property {string[]=} tags
   * @property {string=} note
   */

    /**
   * @typedef {Object} WatchedCellInfo
   * @property {number} addedAt
   * @property {string=} label
   * @property {string=} note
   */

    /**
   * @typedef {Object} Db
   * @property {{[portalId:string]: PortalRecord}} portals
   * @property {PortalEvent[]} events
   * @property {{[cellId:string]: string[]}} byCellL14
   * @property {{[cellId:string]: CellSummary}} cellSummary
   * @property {{
   *   createdAt: number,
   *   watchedCellsL14: {[cellId:string]: WatchedCellInfo}
   *   watchedPortals: {[portalId:string]: boolean}
   * }} settings
   * @property {number} version
   */

    // -----------------------------------------------------------------------
    // DimensionStatus constants / labels
    // -----------------------------------------------------------------------

    /** @type {('unknown'|'ok'|'suspectedManual'|'suspectedAuto'|'materialsReady'|'submitted'|'waitingResult'|'fixed'|'rejected'|'abandoned')[]} */
    var DIMENSION_STATUS_VALUES = [
        'unknown',
        'ok',
        'suspectedManual',
        'suspectedAuto',
        'materialsReady',
        'submitted',
        'waitingResult',
        'fixed',
        'rejected',
        'abandoned'
    ];

    /** @type {{[status:string]: string}} */
    var DIMENSION_STATUS_LABELS = {
        unknown: 'Unknown',
        ok: 'OK',
        suspectedManual: 'Suspected (manual)',
        suspectedAuto: 'Suspected (auto)',
        materialsReady: 'Materials ready',
        submitted: 'Edit Submitted',
        waitingResult: 'Waiting result',
        fixed: 'Fixed',
        rejected: 'Edit Rejected',
        abandoned: 'Abandoned'
    };

    /** @type {('photo'|'location'|'text'|'existence')[]} */
    var DIMENSION_KEYS = ['photo', 'location', 'text', 'existence'];

    /** @type {{[dim:string]: string}} */
    var DIMENSION_KEY_LABELS = {
        photo: 'Photo',
        location: 'Location',
        text: 'Text',
        existence: 'Existence'
    };

    // Statuses that can currently be set manually for any dimension.
    /** @type {{[status:string]: boolean}} */
    var DIMENSION_STATUS_ALLOWED_MANUAL = {
        unknown: true,
        ok: true,
        suspectedManual: true,
        materialsReady: true,
        submitted: true,
        waitingResult: true,
        fixed: true,
        rejected: true,
        abandoned: true
        // suspectedAuto remains not manually settable (see handler below)
    };

    // Fill plugin_info for IITC plugin list (optional but nice)
    plugin_info = plugin_info || {};
    plugin_info.script = plugin_info.script || {};
    plugin_info.script.version = plugin_info.script.version || '0.0.2';
    plugin_info.script.name = plugin_info.script.name || 'Portal maintainer';
    plugin_info.script.description = plugin_info.script.description || 'Portal maintenance helper (step 1 skeleton, fixed)';

    // -----------------------------------------------------------------------
    // DB helpers: create, load, save
    // -----------------------------------------------------------------------

    /**
   * Create a fresh empty DB object.
   * @returns {Db}
   */
    pm.createEmptyDb = function () {
        return {
            portals: {},
            events: [],
            byCellL14: {},
            cellSummary: {},
            settings: {
                // plugin settings
                createdAt: Date.now(),
                watchedCellsL14: {},
                watchedPortals: {},
                topPanelCollapsed: true,
                dimensionsPanelCollapsed: true,
            },
            version: 1
        };
    };

    /**
   * Load DB from localStorage (if available), otherwise create a new one.
   * Performs a minimal shape check to avoid crashing on broken data.
   * @returns {Db}
   */
    pm.loadDb = function () {
        var STORAGE_KEY = 'plugin-portal-maintainer-db';
        var raw = null;
        try {
            raw = localStorage.getItem(STORAGE_KEY);
        } catch (e) {
            console.warn('Portal maintainer: localStorage not available, using in-memory DB only', e);
            pm.db = pm.createEmptyDb();
            return pm.db;
        }

        if (!raw) {
            // nothing stored yet
            pm.db = pm.createEmptyDb();
            return pm.db;
        }

        try {
            var parsed = JSON.parse(raw);

            // Minimal shape check
            if (!parsed || typeof parsed !== 'object') throw new Error('Invalid DB format');
            if (!parsed.portals || typeof parsed.portals !== 'object') parsed.portals = {};
            if (!parsed.events || !Array.isArray(parsed.events)) parsed.events = [];
            if (!parsed.byCellL14 || typeof parsed.byCellL14 !== 'object') parsed.byCellL14 = {};
            if (!parsed.cellSummary || typeof parsed.cellSummary !== 'object') parsed.cellSummary = {};
            if (!parsed.settings || typeof parsed.settings !== 'object') parsed.settings = {};
            if (!parsed.settings.watchedCellsL14 || typeof parsed.settings.watchedCellsL14 !== 'object') {
                parsed.settings.watchedCellsL14 = {};
            }
            if (!parsed.settings.watchedPortals || typeof parsed.settings.watchedPortals !== 'object') {
                parsed.settings.watchedPortals = {};
            }
            if (typeof parsed.settings.createdAt !== 'number') {
                parsed.settings.createdAt = Date.now();
            }
            if (typeof parsed.version !== 'number') parsed.version = 1;
            if (typeof parsed.settings.topPanelCollapsed !== 'boolean') {
                parsed.settings.topPanelCollapsed = true;
            }
            if (typeof parsed.settings.dimensionsPanelCollapsed !== 'boolean') {
                parsed.settings.dimensionsPanelCollapsed = false;
            }

            pm.db = /** @type {Db} */ (parsed);
        } catch (e2) {
            console.warn('Portal maintainer: failed to parse DB, resetting to empty', e2);
            pm.db = pm.createEmptyDb();
        }

        return pm.db;
    };

    pm.saveDb = function (skipLayerUpdates) {
        var STORAGE_KEY = 'plugin-portal-maintainer-db';
        if (!pm.db) {
            console.warn('Portal maintainer: saveDb called before db initialized');
            return;
        }
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(pm.db));
        } catch (e) {
            console.warn('Portal maintainer: failed to save DB', e);
        }

        if (!skipLayerUpdates) {
            pm.updateWatchedCellLayer();
        }
    };

    // --------------------------------------------------------------
    // DB export helpers
    // --------------------------------------------------------------

    pm._pad2 = function (n) {
        n = Number(n) || 0;
        return (n < 10 ? '0' : '') + String(n);
    };

    pm._makeDbExportFileName = function () {
        var d = new Date();
        var y = d.getFullYear();
        var mo = pm._pad2(d.getMonth() + 1);
        var da = pm._pad2(d.getDate());
        var hh = pm._pad2(d.getHours());
        var mm = pm._pad2(d.getMinutes());
        var ss = pm._pad2(d.getSeconds());
        return 'portal-maintainer-db-' + y + mo + da + '-' + hh + mm + ss + '.json';
    };

    pm._downloadTextFile = function (text, filename, mime) {
        try {
            var blob = new Blob([text], { type: mime || 'text/plain' });
            var url = URL.createObjectURL(blob);

            var a = document.createElement('a');
            a.href = url;
            a.download = filename || 'download.txt';
            document.body.appendChild(a);
            a.click();

            setTimeout(function () {
                try { URL.revokeObjectURL(url); } catch (e) {}
                try { a.remove(); } catch (e2) {}
            }, 0);
        } catch (e) {
            console.warn('Portal maintainer: export download failed', e);
            alert('Portal maintainer: export failed. See console for details.');
        }
    };

    pm.exportDbToFile = function () {
        if (!pm.db) {
            alert('Portal maintainer: DB not initialized.');
            return;
        }

        var pluginVer = (plugin_info && plugin_info.script && plugin_info.script.version) ? plugin_info.script.version : 'unknown';
        var payload = {
            format: 'portal-maintainer-db',
            exportedAt: Date.now(),
            pluginVersion: pluginVer,
            db: pm.db
        };

        var text = JSON.stringify(payload);
        var filename = pm._makeDbExportFileName();
        pm._downloadTextFile(text, filename, 'application/json');
    };

    // ------------------------
    // DB import (replace)
    // ------------------------
    pm._ensureDbShape = function (parsed) {
        // Keep it aligned with pm.loadDb minimal shape check
        if (!parsed || typeof parsed !== 'object') throw new Error('Invalid DB format');

        if (!parsed.portals || typeof parsed.portals !== 'object') parsed.portals = {};
        if (!parsed.events || !Array.isArray(parsed.events)) parsed.events = [];
        if (!parsed.byCellL14 || typeof parsed.byCellL14 !== 'object') parsed.byCellL14 = {};
        if (!parsed.cellSummary || typeof parsed.cellSummary !== 'object') parsed.cellSummary = {};
        if (!parsed.settings || typeof parsed.settings !== 'object') parsed.settings = {};

        if (!parsed.settings.watchedCellsL14 || typeof parsed.settings.watchedCellsL14 !== 'object') {
            parsed.settings.watchedCellsL14 = {};
        }
        if (!parsed.settings.watchedPortals || typeof parsed.settings.watchedPortals !== 'object') {
            parsed.settings.watchedPortals = {};
        }
        if (typeof parsed.settings.createdAt !== 'number') parsed.settings.createdAt = Date.now();
        if (typeof parsed.version !== 'number') parsed.version = 1;

        if (typeof parsed.settings.topPanelCollapsed !== 'boolean') parsed.settings.topPanelCollapsed = true;
        if (typeof parsed.settings.dimensionsPanelCollapsed !== 'boolean') parsed.settings.dimensionsPanelCollapsed = false;

        return parsed;
    };

    pm._extractDbFromImportPayload = function (obj) {
        // Support two formats:
        // 1) export wrapper: { format, exportedAt, db }
        // 2) raw db object
        if (obj && typeof obj === 'object' && obj.db && typeof obj.db === 'object') return obj.db;
        return obj;
    };

    pm._refreshUiAfterDbReplace = function () {
        // Update watched cell count line
        var info = document.getElementById('portal-maintainer-watched-info');
        if (info) info.textContent = 'Watched L14 cells: ' + pm.listWatchedCells().length;

        // Rebuild overlays (respect existing toggles)
        pm.updateWatchedCellLayer();
        pm.updatePortalStatusLayer();
        pm.updateMissingPortalLayer();

        // Sync checkboxes/buttons for currently selected portal
        pm.updateSelectedPortalCheckboxes();

        // Refresh bottom panel for selected portal (dimensions/events UI)
        if (window.selectedPortal && pm.onPortalSelected) {
            pm.onPortalSelected({ guid: window.selectedPortal });
        }
    };

    pm.applyImportedDbReplace = function (importText, sourceName) {
        var obj;
        try {
            obj = JSON.parse(importText);
        } catch (e) {
            alert('Portal maintainer: invalid JSON.');
            return;
        }

        var db0;
        try {
            db0 = pm._extractDbFromImportPayload(obj);
            db0 = pm._ensureDbShape(db0);
        } catch (e2) {
            alert('Portal maintainer: invalid DB structure.');
            console.warn('Portal maintainer: import failed', e2);
            return;
        }

        // One safety confirm (optional but recommended)
        var name = sourceName ? ('\n\nFile: ' + sourceName) : '';
        if (!confirm('Replace local DB with imported DB?' + name)) return;

        pm.db = db0;
        pm.saveDb(true);          // persist only
        pm._refreshUiAfterDbReplace();

        console.log('Portal maintainer: DB imported (replace) from', sourceName || '(unknown)');
    };



    // -----------------------------------------------------------------------
    // Watched L14 cell helpers
    // -----------------------------------------------------------------------

    /**
   * Check if a given L14 cell is in the watched list.
   * @param {string} cellIdL14
   * @returns {boolean}
   */
    pm.isCellWatched = function (cellIdL14) {
        if (!pm.db || !pm.db.settings || !pm.db.settings.watchedCellsL14) return false;
        return !!pm.db.settings.watchedCellsL14[cellIdL14];
    };

    /**
   * Add a L14 cell to the watched list.
   * This does not backfill portals; it only affects future tracking logic.
   * @param {string} cellIdL14
   * @param {string=} label
   */
    pm.addWatchedCell = function (cellIdL14, label) {
        if (!pm.db) pm.db = pm.createEmptyDb();
        var map = pm.db.settings.watchedCellsL14 || (pm.db.settings.watchedCellsL14 = {});
        if (!map[cellIdL14]) {
            map[cellIdL14] = /** @type {WatchedCellInfo} */ ({
                addedAt: Date.now()
            });
        }
        if (label !== undefined) {
            map[cellIdL14].label = label;
        }
        pm.saveDb();
        console.log('Portal maintainer: added watched cell', cellIdL14, label);
        // After adding a watched cell, mark already loaded portals in this cell as watched
        pm.backfillWatchedPortalsForCell(cellIdL14);
        // 更新当前选中portal的复选框状态
        pm.updateSelectedPortalCheckboxes();
        pm.updateWatchedCellLayer();
        // 如果当前选中portal在这个cell里，刷新维度面板 +++
        if (window.selectedPortal) {
            var guid = window.selectedPortal;
            var portal = window.portals && window.portals[guid];
            if (portal) {
                var info = getL14FromPortal(portal);
                if (info && info.cellId === cellIdL14) {
                    pm.renderDimensionStatusBlock(guid);
                }
            }
        }
    };

    /**
 * Remove a L14 cell from the watched list.
 * @param {string} cellIdL14
 * @param {boolean=} removePortals  // true=同时取消该 cell 内所有 portal 的关注
 */
    pm.removeWatchedCell = function (cellIdL14, removePortals) {
        if (!pm.db || !pm.db.settings || !pm.db.settings.watchedCellsL14) return;
        if (pm.db.settings.watchedCellsL14[cellIdL14]) {
            delete pm.db.settings.watchedCellsL14[cellIdL14];

            if (removePortals) {
                var list = (pm.db.byCellL14 && pm.db.byCellL14[cellIdL14]) || [];
                for (var i = 0; i < list.length; i++) {
                    // 已有保护：若 portal 位于被关注 cell 内则拒绝取关
                    pm.removeWatchedPortal(list[i]); // 保护逻辑见源码。
                }
            }

            pm.saveDb();
            console.log('Portal maintainer: removed watched cell', cellIdL14, 'cascade=', !!removePortals);

            // +++ 如果当前选中portal在这个cell里，刷新维度面板 +++
            if (window.selectedPortal) {
                var guid = window.selectedPortal;
                var portal = window.portals && window.portals[guid];
                if (portal) {
                    var info = getL14FromPortal(portal);
                    if (info && info.cellId === cellIdL14) {
                        pm.renderDimensionStatusBlock(guid);
                    }
                }
            }
        }
        // 更新当前选中portal的复选框状态
        pm.updateSelectedPortalCheckboxes();
        pm.updateWatchedCellLayer();
    };

    /**
   * List all watched L14 cells as an array.
   * @returns {{cellId:string, info:WatchedCellInfo}[]}
   */
    pm.listWatchedCells = function () {
        var result = [];
        if (!pm.db || !pm.db.settings || !pm.db.settings.watchedCellsL14) return result;
        var map = pm.db.settings.watchedCellsL14;
        for (var id in map) {
            if (!map.hasOwnProperty(id)) continue;
            result.push({ cellId: id, info: map[id] });
        }
        return result;
    };

    /**
   * Add the L14 cell of the given IITC portal object to watched list.
   * @param {any} portal Leaflet portal object from window.portals[guid]
   */
    pm.addWatchedCellForPortal = function (portal) {
        var info = getL14FromPortal(portal);
        if (!info) {
            console.warn('Portal maintainer: cannot get L14 cell from portal', portal);
            return;
        }
        var label = info.title || info.cellId;
        pm.addWatchedCell(info.cellId, label);
    };

    /**
   * Add the L14 cell of the currently selected portal (if any) to watched list.
   */
    pm.addWatchedCellForSelectedPortal = function () {
        if (!window.selectedPortal) {
            alert('Portal maintainer: no portal selected.');
            return;
        }
        var guid = window.selectedPortal;
        var portal = window.portals && window.portals[guid];
        if (!portal) {
            alert('Portal maintainer: selected portal not found in window.portals.');
            return;
        }
        pm.addWatchedCellForPortal(portal);
        alert('Portal maintainer: current portal L14 cell added to watched list.\nCheck console for details.');
    };

    // -----------------------------------------------------------------------
    // Watched portal helpers
    // -----------------------------------------------------------------------

    /**
     * Internal helper: ensure watchedPortals map exists and return it.
     * @returns {{[portalId:string]: boolean}}
     */
    function getWatchedPortalsMap() {
        if (!pm.db) pm.db = pm.createEmptyDb();
        if (!pm.db.settings) pm.db.settings = /** @type any */ ({
            createdAt: Date.now(),
            watchedCellsL14: {},
            watchedPortals: {}
        });
        var map = pm.db.settings.watchedPortals;
        if (!map || typeof map !== 'object') {
            map = {};
            pm.db.settings.watchedPortals = map;
        }
        return map;
    }

    /**
     * Check if a given portal GUID is watched.
     * @param {string} guid
     * @returns {boolean}
     */
    pm.isPortalWatched = function (guid) {
        if (!guid) return false;
        if (!pm.db || !pm.db.settings || !pm.db.settings.watchedPortals) return false;
        return !!pm.db.settings.watchedPortals[guid];
    };

    /**
     * Add a portal GUID to the watched portal list.
     * @param {string} guid
     */
    pm.addWatchedPortal = function (guid) {
        if (!guid) return;
        var map = getWatchedPortalsMap();
        if (!map[guid]) {
            map[guid] = true;
            pm.saveDb();
            console.log('Portal maintainer: added watched portal', guid);

            if (window.selectedPortal === guid) {
                pm.renderDimensionStatusBlock(guid);
            }
            // 更新当前选中portal的复选框状态
            if (window.selectedPortal === guid) {
                pm.updateSelectedPortalCheckboxes();
            }
        }
    };

    /**
     * Remove a portal GUID from the watched portal list.
     * It is not allowed to unwatch a portal that is currently inside a watched L14 cell.
     * @param {string} guid
     * @returns {boolean} true if removed, false otherwise
     */
    pm.removeWatchedPortal = function (guid) {
        if (!guid) return false;
        if (!pm.db || !pm.db.settings || !pm.db.settings.watchedPortals) return false;

        // Do not allow unwatch if the portal is currently in a watched cell
        var rec = pm.db.portals && pm.db.portals[guid];
        if (rec && rec.lastKnownS2CellL14 && pm.isCellWatched(rec.lastKnownS2CellL14)) {
            console.warn('Portal maintainer: cannot unwatch portal inside a watched cell', guid);
            return false;
        }

        if (!pm.db.settings.watchedPortals[guid]) return false;

        delete pm.db.settings.watchedPortals[guid];
        pm.saveDb();
        console.log('Portal maintainer: removed watched portal', guid);

        // 若当前选中的是这个portal，刷新维度面板 +++
        if (window.selectedPortal === guid) {
            pm.renderDimensionStatusBlock(guid);
        }

        // 更新当前选中portal的复选框状态
        if (window.selectedPortal === guid) {
            // 更新当前选中portal的复选框状态
            pm.updateSelectedPortalCheckboxes();

        }
        return true;
    };

    /**
     * List all watched portal ids.
     * @returns {string[]}
     */
    pm.listWatchedPortals = function () {
        var result = [];
        if (!pm.db || !pm.db.settings || !pm.db.settings.watchedPortals) return result;
        var map = pm.db.settings.watchedPortals;
        for (var id in map) {
            if (!Object.prototype.hasOwnProperty.call(map, id)) continue;
            if (map[id]) result.push(id);
        }
        return result;
    };

    /**
     * Helper: when a L14 cell is added to watched list, mark portals
     * that are already loaded in this cell as watched.
     * This only uses currently visible portals in window.portals.
     * @param {string} cellIdL14
     */
    pm.backfillWatchedPortalsForCell = function (cellIdL14) {
        if (!window.portals) return;
        for (var guid in window.portals) {
            if (!Object.prototype.hasOwnProperty.call(window.portals, guid)) continue;
            var portal = window.portals[guid];
            if (!portal || !portal.options || !portal.options.data) continue;
            var info = getL14FromPortal(portal);
            if (!info) continue;
            if (info.cellId === cellIdL14) {
                pm.addWatchedPortal(guid);
                // ensure there is a PortalRecord, even if this cell has just been watched
                pm.ensurePortalRecordFromPortalObject(portal, true);
            }
        }
    };

    /**
 * 更新当前选中portal的侧边栏复选框状态
 * 包括：关注portal复选框、关注cell复选框
 */
    pm.updateSelectedPortalCheckboxes = function () {
        if (!window.selectedPortal) return;

        var guid = window.selectedPortal;
        var chkPortalWatch = document.getElementById('pm-toggle-selected-portal');
        var chkCellWatch = document.getElementById('pm-toggle-cell-of-selected');
        var bulkBtn = document.getElementById('pm-bulk-cell-allok-btn');

        if (!chkPortalWatch && !chkCellWatch && !bulkBtn) return;

        // Portal checkbox
        if (chkPortalWatch) chkPortalWatch.checked = !!pm.isPortalWatched(guid);

        // Compute selected portal's L14 cell once
        var cellIdNow = null;
        var portalObj = window.portals && window.portals[guid];
        if (portalObj) {
            var info0 = getL14FromPortal(portalObj);
            cellIdNow = info0 && info0.cellId;
        } else if (pm.db && pm.db.portals && pm.db.portals[guid]) {
            cellIdNow = pm.db.portals[guid].lastKnownS2CellL14 || null;
        }

        // Cell checkbox
        if (chkCellWatch) {
            chkCellWatch.checked = !!(cellIdNow && pm.isCellWatched(cellIdNow));
        }

        // Bulk cell button
        if (bulkBtn) {
            var enabled = !!(cellIdNow && pm.isCellWatched(cellIdNow));
            bulkBtn.disabled = !enabled;
            bulkBtn.title = enabled
                ? 'Mark ALL portals in this watched L14 cell as OK'
            : 'Only available when selected portal is in a watched L14 cell';
        }
    };

    // -----------------------------------------------------------------------
    // Portal tracking based on watched L14 cells
    // -----------------------------------------------------------------------

    /**
   * Create a fresh DimensionState with status 'unknown'.
   * @param {'manual'|'intelDiff'|'import'} source
   * @returns {DimensionState}
   */
    function createInitialDimensionState(source) {
        var now = Date.now();
        return {
            status: 'unknown',
            lastChangedAt: now,
            lastChangedSource: source,
            lastChangedEventId: undefined
        };
    }

    /**
   * Rebuild CellSummary for a single L14 cell based on db.portals / byCellL14.
   * This only counts portals whose lastKnownExistence !== 'removed'.
   * If the cell has no portals and no removed portals, the summary is deleted.
   * @param {string} cellIdL14
   */
    pm.rebuildCellSummary = function (cellIdL14) {
        if (!pm.db) return;

        // 如果这个 cell 已经不在关注列表，直接清掉统计
        if (!pm.isCellWatched(cellIdL14)) {
            delete pm.db.cellSummary[cellIdL14];
            return;
        }

        var db = pm.db;
        var ids = db.byCellL14[cellIdL14] || [];

        var total = 0;
        var removed = 0;
        var healthy = 0;
        var issues = 0;
        var abandoned = 0;
        var lastAny = null;

        var issueStates = {
            suspectedManual: true,
            suspectedAuto: true,
            materialsReady: true,
            submitted: true,
            waitingResult: true,
            rejected: true
        };

        var dimKeys = ['photo', 'location', 'text', 'existence'];

        for (var i = 0; i < ids.length; i++) {
            var pid = ids[i];
            var p = db.portals[pid];
            if (!p) continue;

            if (p.lastKnownExistence === 'removed') {
                removed++;
                continue;
            }

            total++;

            var dims = p.dimensions;
            var hasIssue = false;
            var isAbandoned = false;
            var allOk = true;

            for (var j = 0; j < dimKeys.length; j++) {
                var key = dimKeys[j];
                var d = dims && dims[key];
                if (!d) continue;

                var s = d.status;

                if (s === 'abandoned') {
                    isAbandoned = true;
                }
                if (issueStates[s]) {
                    hasIssue = true;
                }
                if (!(s === 'ok' || s === 'fixed')) {
                    allOk = false;
                }

                if (typeof d.lastChangedAt === 'number') {
                    if (lastAny === null || d.lastChangedAt > lastAny) {
                        lastAny = d.lastChangedAt;
                    }
                }
            }

            if (hasIssue) issues++;
            if (isAbandoned) abandoned++;
            if (allOk) healthy++;
        }

        var prev = db.cellSummary[cellIdL14] || {};

        if (total === 0 && removed === 0) {
            delete db.cellSummary[cellIdL14];
            return;
        }

        db.cellSummary[cellIdL14] = {
            cellIdL14: cellIdL14,
            totalPortals: total,
            healthyPortals: healthy,
            portalsWithIssues: issues,
            abandonedPortals: abandoned,
            removedPortals: removed,
            lastAnyVisitAt: lastAny,
            lastFullScanAt: prev.lastFullScanAt || null,
            tags: prev.tags || [],
            note: prev.note
        };
    };

    /**
 * Cell is healthy iff ALL tracked portals in this cell have ALL dimensions in:
 * ok / fixed / abandoned. Missing portals are included (we read from DB index).
 * If the cell has 0 portals in DB, treat it as NOT healthy (unknown).
 * @param {string} cellIdL14
 * @returns {boolean}
 */
    pm.isWatchedCellHealthy = function (cellIdL14) {
        if (!pm.db || !pm.db.byCellL14 || !pm.db.portals) return false;

        var ids = pm.db.byCellL14[cellIdL14] || [];
        if (!ids.length) return false;

        var allowed = { ok: true, fixed: true, abandoned: true };
        var dimKeys = ['photo', 'location', 'text', 'existence'];

        for (var i = 0; i < ids.length; i++) {
            var pid = ids[i];
            var rec = pm.db.portals[pid];
            if (!rec || !rec.dimensions) return false;

            for (var k = 0; k < dimKeys.length; k++) {
                var d = dimKeys[k];
                var st = rec.dimensions[d] ? rec.dimensions[d].status : 'unknown';
                if (!allowed[st]) return false;
            }
        }
        return true;
    };

    /**
 * Ensure a PortalRecord exists/updated for a given IITC portal object.
 * By default we only track portals whose L14 cell is in the watched list
 * or whose GUID is already in watchedPortals. If forceTrack is true,
 * we will always track this portal.
 * Also: if title or location changed compared to DB snapshot, we create
 * intel_* events and set the corresponding dimension to suspectedAuto.
 * @param {any} portal Leaflet portal from window.portals[guid]
 * @param {boolean=} forceTrack
 */
    pm.ensurePortalRecordFromPortalObject = function (portal, forceTrack) {
        if (!portal || !portal.options || !portal.options.data) return;

        var guid = portal.options.guid ||
            (portal.options.data && portal.options.data.guid);
        if (!guid) {
            console.warn('Portal maintainer: portal object without guid', portal);
            return;
        }

        var info = getL14FromPortal(portal);
        if (!info) return;

        var cellId = info.cellId;

        // Only track portals inside watched cells or explicitly watched portals,
        // unless forceTrack is set to true.
        if (!forceTrack && !pm.isCellWatched(cellId) && !pm.isPortalWatched(guid)) {
            return;
        }

        if (!pm.db) pm.db = pm.createEmptyDb();
        var db = pm.db;

        var now = Date.now();
        var rec = db.portals[guid];
        var oldCellId = null;

        if (!rec) {
            // New PortalRecord: first time we see this portal
            rec = {
                portalId: guid,
                lastKnownTitle: info.title || '',
                lastKnownLocation: { lat: info.lat, lng: info.lng },
                lastKnownExistence: 'present',
                lastKnownS2CellL14: cellId,
                lastIntelSeenAt: now,
                dimensions: {
                    photo: createInitialDimensionState('import'),
                    location: createInitialDimensionState('import'),
                    text: createInitialDimensionState('import'),
                    existence: createInitialDimensionState('import')
                }
            };
            db.portals[guid] = rec;

            // Index by cell
            if (!db.byCellL14[cellId]) db.byCellL14[cellId] = [];
            if (db.byCellL14[cellId].indexOf(guid) === -1) {
                db.byCellL14[cellId].push(guid);
            }

            // Rebuild summary for this cell
            pm.rebuildCellSummary(cellId);
        } else {
            // Existing PortalRecord: detect changes and update snapshot
            oldCellId = rec.lastKnownS2CellL14 || null;

            var oldTitle = rec.lastKnownTitle;
            var oldLat = rec.lastKnownLocation.lat;
            var oldLng = rec.lastKnownLocation.lng;

            var newTitle = info.title || oldTitle;
            var newLat = info.lat;
            var newLng = info.lng;

            var titleChanged = !!info.title && info.title !== oldTitle;
            var locChanged = (newLat !== oldLat) || (newLng !== oldLng);

            // ----- existence: detect transition back to "present" -----
            var oldExistence = rec.lastKnownExistence || 'unknown';
            var existenceWasPresent = (oldExistence === 'present');

            // Update snapshot
            rec.lastKnownTitle = newTitle;
            rec.lastKnownLocation.lat = newLat;
            rec.lastKnownLocation.lng = newLng;
            rec.lastKnownExistence = 'present';
            rec.lastIntelSeenAt = now;

            // If previously not "present" (unknown / missing / removed), and now we
            // see this portal again, mark existence change and auto-suspect.
            if (!existenceWasPresent) {
                rec.lastKnownExistence = 'present';

                var eventIdExist = 'evt-intel-existence-' + now + '-' + Math.random().toString(36).slice(2, 8);
                /** @type {PortalEvent} */
                var evExist = {
                    eventId: eventIdExist,
                    portalId: guid,
                    dimension: 'existence',
                    type: 'intel_portal_found',
                    timestamp: now,
                    source: 'intelDiff',
                    payload: {
                        oldExistence: oldExistence,
                        newExistence: 'present'
                    }
                };
                db.events.push(evExist);
                pm.applyDimensionStatusChange(rec, 'existence', 'suspectedAuto', 'intelDiff', eventIdExist);
            } else {
                // normal case: we already considered it present
                rec.lastKnownExistence = 'present';
            }

            // If title changed, create intel_title_changed event and set text dimension to suspectedAuto
            if (titleChanged) {
                var eventIdTitle = 'evt-intel-title-' + now + '-' + Math.random().toString(36).slice(2, 8);
                /** @type {PortalEvent} */
                var evTitle = {
                    eventId: eventIdTitle,
                    portalId: guid,
                    dimension: 'text',
                    type: 'intel_title_changed',
                    timestamp: now,
                    source: 'intelDiff',
                    payload: {
                        oldTitle: oldTitle,
                        newTitle: newTitle
                    }
                };
                db.events.push(evTitle);
                pm.applyDimensionStatusChange(rec, 'text', 'suspectedAuto', 'intelDiff', eventIdTitle);
            }

            // If location changed, create intel_location_changed event and set location dimension to suspectedAuto
            if (locChanged) {
                var eventIdLoc = 'evt-intel-loc-' + now + '-' + Math.random().toString(36).slice(2, 8);
                /** @type {PortalEvent} */
                var evLoc = {
                    eventId: eventIdLoc,
                    portalId: guid,
                    dimension: 'location',
                    type: 'intel_location_changed',
                    timestamp: now,
                    source: 'intelDiff',
                    payload: {
                        oldLocation: { lat: oldLat, lng: oldLng },
                        newLocation: { lat: newLat, lng: newLng }
                    }
                };
                db.events.push(evLoc);
                pm.applyDimensionStatusChange(rec, 'location', 'suspectedAuto', 'intelDiff', eventIdLoc);
            }

            // Cell index update if portal moved to another L14 cell
            if (oldCellId !== cellId) {
                // Remove from old cell index
                if (oldCellId && db.byCellL14[oldCellId]) {
                    var arr = db.byCellL14[oldCellId];
                    var idx = arr.indexOf(guid);
                    if (idx !== -1) arr.splice(idx, 1);
                    if (!arr.length) delete db.byCellL14[oldCellId];
                }
                // Add to new cell
                if (!db.byCellL14[cellId]) db.byCellL14[cellId] = [];
                if (db.byCellL14[cellId].indexOf(guid) === -1) {
                    db.byCellL14[cellId].push(guid);
                }
                rec.lastKnownS2CellL14 = cellId;
            }

            // Rebuild summaries for affected cells
            pm.rebuildCellSummary(cellId);
            if (oldCellId && oldCellId !== cellId) {
                pm.rebuildCellSummary(oldCellId);
            }
        }

        // If the portal is inside a watched cell, make sure it is also in watchedPortals
        if (pm.isCellWatched(cellId)) {
            if (pm.addWatchedPortal) {
                pm.addWatchedPortal(guid);
            }
        }
    };

    /**
   * IITC hook: called whenever a portal is added to the map.
   * We only track portals whose L14 cell is in the watched list.
   */
    pm.onPortalAdded = function (data) {
        if (!data || !data.portal) return;
        pm.ensurePortalRecordFromPortalObject(data.portal);
        pm.saveDb();
        if (pm.portalStatusLayer) {
            pm.updatePortalStatusLayer();
        }
    };

    // -----------------------------------------------------------------------
    // Missing check core logic (no waiting/trigger)
    // -----------------------------------------------------------------------

    /**
     * Run missing check immediately using current map bounds and window.portals.
     * This function assumes that the current viewport's portals are already
     * loaded. It is usually called after waitForPortals-style logic.
     */
    pm.runMissingCheckNow = function () {
        if (!window.map || typeof window.map.getBounds !== 'function') return;
        if (!pm.db) return;

        var zoom = window.map.getZoom ? window.map.getZoom() : 0;
        var MIN_ZOOM_FOR_MISSING_CHECK = 15;
        if (zoom < MIN_ZOOM_FOR_MISSING_CHECK) {
            return;
        }

        var bounds = window.map.getBounds();
        if (!bounds) return;

        var south = bounds.getSouth();
        var north = bounds.getNorth();
        var west = bounds.getWest();
        var east = bounds.getEast();

        var latSpan = north - south;
        var lngSpan = east - west;

        var marginFactor = 0.05; // 5% margin on each side
        var latMargin = latSpan * marginFactor;
        var lngMargin = lngSpan * marginFactor;

        var innerSouth = south + latMargin;
        var innerNorth = north - latMargin;
        var innerWest = west + lngMargin;
        var innerEast = east - lngMargin;

        function inInnerBounds(lat, lng) {
            if (lat < innerSouth || lat > innerNorth) return false;
            if (lng < innerWest || lng > innerEast) return false;
            return true;
        }

        // Collect all portal GUIDs actually present in the current (shrunk) viewport
        /** @type {{[guid:string]: boolean}} */
        var visibleInViewport = {};

        if (window.portals) {
            for (var guid in window.portals) {
                if (!Object.prototype.hasOwnProperty.call(window.portals, guid)) continue;
                var portal = window.portals[guid];
                if (!portal || !portal.options || !portal.options.data) continue;

                var d = portal.options.data;
                var lat = d.latE6 / 1e6;
                var lng = d.lngE6 / 1e6;

                if (!inInnerBounds(lat, lng)) continue;

                // Ensure this portal is tracked if it is inside watched cells
                // or explicitly watched. This may also auto-add it to
                // watchedPortals if its cell is watched.
                pm.ensurePortalRecordFromPortalObject(portal);

                visibleInViewport[guid] = true;
            }
        }

        var db = pm.db;
        if (!db.settings || !db.settings.watchedPortals) return;

        var watchedMap = db.settings.watchedPortals;
        var changed = false;
        var now = Date.now();

        // For each watched portal, check if it should be in viewport but is missing
        for (var wGuid in watchedMap) {
            if (!Object.prototype.hasOwnProperty.call(watchedMap, wGuid)) continue;
            if (!watchedMap[wGuid]) continue;

            var rec = db.portals[wGuid];
            if (!rec) continue;

            // Only consider portals whose lastKnownExistence is "present".
            // We do not re-mark already missing/removed ones here.
            if (rec.lastKnownExistence !== 'present') continue;

            var loc = rec.lastKnownLocation;
            if (!loc) continue;

            var lat2 = loc.lat;
            var lng2 = loc.lng;

            // If not within inner bounds, skip: not "expected" to appear now.
            if (!inInnerBounds(lat2, lng2)) continue;

            // If this GUID is actually in the current viewport, it's fine.
            if (visibleInViewport[wGuid]) continue;

            // At this point: watched portal, lastKnownExistence='present',
            // lastKnownLocation is inside viewport, but no portal object loaded.
            // Mark as "missing" and auto-suspect existence dimension.
            var oldExistence = rec.lastKnownExistence;
            rec.lastKnownExistence = 'missing';

            var eventId = 'evt-intel-missing-' + now + '-' + Math.random().toString(36).slice(2, 8);
            /** @type {PortalEvent} */
            var ev = {
                eventId: eventId,
                portalId: wGuid,
                dimension: 'existence',
                type: 'intel_portal_deleted', // reused here for "suspected missing"
                timestamp: now,
                source: 'intelDiff',
                payload: {
                    oldExistence: oldExistence,
                    newExistence: 'missing'
                }
            };
            db.events.push(ev);

            pm.applyDimensionStatusChange(rec, 'existence', 'suspectedAuto', 'intelDiff', eventId);

            // Rebuild summary for the cell if we know it
            if (rec.lastKnownS2CellL14) {
                pm.rebuildCellSummary(rec.lastKnownS2CellL14);
            }

            changed = true;
        }

        if (changed) {
            pm.saveDb();
            console.log('Portal maintainer: missing check updated some watched portals.');
        } else {
            console.log('Portal maintainer: missing check found no changes.');
        }

        // After updating existence status, refresh missing portals overlay
        pm.updateMissingPortalLayer();
        pm.updatePortalStatusLayer();
    };

    // -----------------------------------------------------------------------
    // Wait for IITC to finish loading portals (innerstatus 'done')
    // -----------------------------------------------------------------------

    /**
     * Schedule a missing check after IITC reports that portal loading
     * is finished (status bar "map" span shows "done").
     * If multiple refresh events happen quickly, only the latest one
     * will actually run the check.
     */
    pm.scheduleMissingCheckAfterPortalsLoaded = function () {
        // Token to cancel older scheduled checks when a new refresh arrives
        if (typeof pm._missingCheckToken !== 'number') {
            pm._missingCheckToken = 0;
        }
        var myToken = ++pm._missingCheckToken;

        // If jQuery is not available for some reason, fall back to immediate run.
        if (typeof window.$ !== 'function') {
            pm.runMissingCheckNow();
            return;
        }

        var check = function () {
            // If a newer refresh has been scheduled, abort this one.
            if (myToken !== pm._missingCheckToken) {
                return;
            }

            var span = $('#innerstatus > span.map > span');
            var status = span && span.length ? span.html() : null;

            if (status === 'done') {
                // Small delay to let IITC finish any final updates
                setTimeout(function () {
                    if (myToken !== pm._missingCheckToken) return;
                    pm.runMissingCheckNow();
                }, 500);
            } else {
                // Still loading, re-check later
                setTimeout(check, 1000);
            }
        };

        // Start the polling loop
        setTimeout(check, 0);
    };

    // -----------------------------------------------------------------------
    // IITC hook: map data refresh finished
    // -----------------------------------------------------------------------

    /**
     * IITC hook: called when map data refresh finishes.
     * We only schedule a missing check here; the actual logic runs
     * after the status bar reports "done".
     * @param {Object} data
     */
    pm.onMapDataRefreshEnd = function (data) {
        pm.scheduleMissingCheckAfterPortalsLoaded();
    };



    // -----------------------------------------------------------------------
    // Generic dimension status change + portalSelected UI (all 4 dimensions)
    // -----------------------------------------------------------------------

    /**
   * Apply a DimensionStatus change to one dimension of a PortalRecord.
   * @param {PortalRecord} rec
   * @param {'photo'|'location'|'text'|'existence'} dimension
   * @param {string} newStatus
   * @param {'manual'|'intelDiff'|'import'} source
   * @param {string} eventId
   */
    pm.applyDimensionStatusChange = function (rec, dimension, newStatus, source, eventId) {
        if (!rec.dimensions) rec.dimensions = /** @type any */ ({});
        var now = Date.now();

        /** @type {DimensionState} */
        var state = rec.dimensions[dimension];
        if (!state) {
            state = createInitialDimensionState(source);
            rec.dimensions[dimension] = state;
        }

        state.status = /** @type any */ (newStatus);
        state.lastChangedAt = now;
        state.lastChangedSource = source;
        state.lastChangedEventId = eventId;
    };

    /**
   * Handle manual change of a dimension status from dropdown.
   * Uniform logic for photo/location/text/existence.
   * For now we only allow: unknown / ok / suspectedManual.
   * @param {string} guid
   * @param {'photo'|'location'|'text'|'existence'} dimension
   * @param {HTMLSelectElement} selectEl
   */
    pm.handleDimensionStatusChange = function (guid, dimension, selectEl) {
        if (!pm.db || !pm.db.portals) return;
        var rec = pm.db.portals[guid];
        if (!rec) {
            alert('Portal maintainer: this portal is not tracked (its L14 cell is not watched).');
            return;
        }

        var dims = rec.dimensions || {};
        /** @type {DimensionState} */
        var dimState = dims[dimension] || createInitialDimensionState('manual');
        if (!dims[dimension]) {
            rec.dimensions[dimension] = dimState;
        }

        var oldStatus = dimState.status || 'unknown';
        var newStatus = /** @type any */ (selectEl.value);

        // Do not allow setting suspectedAuto manually
        if (newStatus === 'suspectedAuto') {
            alert('Portal maintainer: status "suspectedAuto" cannot be set manually.');
            selectEl.value = oldStatus;
            return;
        }

        // Only some statuses are implemented for now
        if (!DIMENSION_STATUS_ALLOWED_MANUAL[newStatus]) {
            alert('Portal maintainer: this status is not yet implemented for manual selection.');
            selectEl.value = oldStatus;
            return;
        }

        if (newStatus === oldStatus) {
            return;
        }

        /** @type {PortalEvent['type']} */
        var eventType;
        var extraPayload = {};

        if (newStatus === 'unknown') {
            eventType = 'manual_reset_unknown';
        } else if (newStatus === 'ok') {
            eventType = 'manual_mark_ok';
        } else if (newStatus === 'suspectedManual') {
            eventType = 'manual_mark_issue';
        } else if (newStatus === 'materialsReady') {
            eventType = 'manual_mark_materialsReady';
        } else if (newStatus === 'submitted') {
            // 视为“创建/记录一次提交”
            eventType = 'submission_created';
        } else if (newStatus === 'waitingResult') {
            // 也视为提交流程的一部分，只是阶段不同
            eventType = 'submission_created';
            extraPayload.stage = 'waitingResult';
        } else if (newStatus === 'fixed') {
            // 视为“提交结果已接受/问题解决”
            eventType = 'submission_result';
            extraPayload.result = 'accepted';
        } else if (newStatus === 'rejected') {
            // 视为“提交结果被拒绝”
            eventType = 'submission_result';
            extraPayload.result = 'rejected';
        } else if (newStatus === 'abandoned') {
            // 放弃处理
            eventType = 'manual_mark_abandoned'; // 如果你的 JSDoc 里是拼成 abondoned，需要同步改一下
        } else {
            // 理论上不会走到这里，因为前面做了 allowed 检查
            eventType = 'note';
        }

        var now = Date.now();
        var eventId = 'evt-' + now + '-' + Math.random().toString(36).slice(2, 8);

        var payload = {
            oldStatus: oldStatus,
            newStatus: newStatus
        };
        // 合并额外字段（例如 result / stage）
        for (var k in extraPayload) {
            if (Object.prototype.hasOwnProperty.call(extraPayload, k)) {
                payload[k] = extraPayload[k];
            }
        }

        /** @type {PortalEvent} */
        var ev = {
            eventId: eventId,
            portalId: guid,
            dimension: dimension,
            type: eventType,
            timestamp: now,
            source: 'manual',
            payload: payload
        };

        pm.db.events.push(ev);
        pm.applyDimensionStatusChange(rec, dimension, newStatus, 'manual', eventId);


        if (rec.lastKnownS2CellL14) {
            pm.rebuildCellSummary(rec.lastKnownS2CellL14);
        }

        pm.saveDb();

        // Ensure the select reflects the final status
        selectEl.value = rec.dimensions[dimension].status;

        pm.updatePortalStatusLayer();
        pm.updateWatchedCellLayer();

        // Re-render sidebar block to refresh timestamps and Events list
        setTimeout(function () {
            pm.renderDimensionStatusBlock(guid);
        }, 0);
    };

    // -----------------------------------------------------------------------
    // Bulk operations (core logic, no UI)
    // -----------------------------------------------------------------------

    pm.ALL_DIMENSIONS = ['photo', 'location', 'text', 'existence'];

    /**
     * Mark all dimension statuses of a single portal as "ok".
     * Restriction: only allowed for watched portal (NOT just watched cell).
     * @param {string} guid
     * @returns {boolean} whether any change happened
     */
    pm.bulkMarkPortalAllDimensionsOk = function (guid) {
        if (!guid) return false;

        // Only watched portal can do this (per requirement)
        if (!pm.isPortalWatched(guid)) {
            alert('Portal maintainer: this action is only allowed for watched portals.');
            return false;
        }

        // Ensure record exists if we have a live portal object
        var portalObj = window.portals && window.portals[guid];
        if (portalObj) {
            pm.ensurePortalRecordFromPortalObject(portalObj, true);
        }

        if (!pm.db || !pm.db.portals || !pm.db.portals[guid]) {
            alert('Portal maintainer: portal record not found.');
            return false;
        }

        var rec = pm.db.portals[guid];
        if (!rec.dimensions) rec.dimensions = /** @type any */ ({});
        if (!pm.db.events) pm.db.events = [];

        var changed = false;

        for (var i = 0; i < pm.ALL_DIMENSIONS.length; i++) {
            var dim = pm.ALL_DIMENSIONS[i];

            var state = rec.dimensions[dim];
            var oldStatus = (state && state.status) ? state.status : 'unknown';

            if (oldStatus === 'ok') continue;

            var now = Date.now();
            var eventId = 'evt-bulk-ok-' + now + '-' + Math.random().toString(36).slice(2, 8);

            /** @type {PortalEvent} */
            var ev = {
                eventId: eventId,
                portalId: guid,
                dimension: /** @type any */ (dim),
                type: 'manual_mark_ok',
                timestamp: now,
                source: 'manual',
                payload: {
                    oldStatus: oldStatus,
                    newStatus: 'ok',
                    bulk: 'portal'
                }
            };

            pm.db.events.push(ev);
            pm.applyDimensionStatusChange(rec, /** @type any */ (dim), 'ok', 'manual', eventId);
            changed = true;
        }

        if (!changed) return false;

        if (rec.lastKnownS2CellL14) {
            pm.rebuildCellSummary(rec.lastKnownS2CellL14);
        }

        pm.saveDb();

        pm.updatePortalStatusLayer();
        pm.updateMissingPortalLayer();
        pm.updateWatchedCellLayer();

        // Refresh sidebar UI (will keep your sticky scroll behavior)
        pm.renderDimensionStatusBlock(guid);

        return true;
    };


    /**
     * Mark all dimension statuses of all tracked portals in a cell as "ok".
     * Restriction: only allowed for watched cell.
     * Note: this applies to tracked portals in DB + currently loaded portals in that cell.
     * @param {string} cellIdL14
     * @param {string=} focusGuid re-render this portal in sidebar after changes
     * @returns {boolean} whether any change happened
     */
    pm.bulkMarkCellAllPortalsAllDimensionsOk = function (cellIdL14, focusGuid) {
        if (!cellIdL14) return false;

        // Only watched cell can do this (per requirement)
        if (!pm.isCellWatched(cellIdL14)) {
            alert('Portal maintainer: this action is only allowed for watched L14 cells.');
            return false;
        }

        if (!pm.db) pm.db = pm.createEmptyDb();
        if (!pm.db.events) pm.db.events = [];
        if (!pm.db.byCellL14) pm.db.byCellL14 = {};

        // Build portalId set: DB index + currently loaded portals in this cell
        var idSet = Object.create(null);

        var list = pm.db.byCellL14[cellIdL14] || [];
        for (var i = 0; i < list.length; i++) {
            idSet[list[i]] = true;
        }

        if (window.portals) {
            for (var guid in window.portals) {
                if (!Object.prototype.hasOwnProperty.call(window.portals, guid)) continue;
                var p = window.portals[guid];
                if (!p || !p.options || !p.options.data) continue;

                var info = getL14FromPortal(p);
                if (!info || info.cellId !== cellIdL14) continue;

                pm.ensurePortalRecordFromPortalObject(p, true);
                idSet[guid] = true;
            }
        }

        var portalIds = Object.keys(idSet);
        if (!portalIds.length) return false;

        var changedAny = false;

        for (var pi = 0; pi < portalIds.length; pi++) {
            var pid = portalIds[pi];
            var rec = pm.db.portals && pm.db.portals[pid];
            if (!rec) continue;

            if (!rec.dimensions) rec.dimensions = /** @type any */ ({});

            for (var di = 0; di < pm.ALL_DIMENSIONS.length; di++) {
                var dim = pm.ALL_DIMENSIONS[di];
                var state = rec.dimensions[dim];
                var oldStatus = (state && state.status) ? state.status : 'unknown';
                if (oldStatus === 'ok') continue;

                var now = Date.now();
                var eventId = 'evt-bulk-ok-' + now + '-' + Math.random().toString(36).slice(2, 8);

                /** @type {PortalEvent} */
                var ev = {
                    eventId: eventId,
                    portalId: pid,
                    dimension: /** @type any */ (dim),
                    type: 'manual_mark_ok',
                    timestamp: now,
                    source: 'manual',
                    payload: {
                        oldStatus: oldStatus,
                        newStatus: 'ok',
                        bulk: 'cell',
                        cellIdL14: cellIdL14
                    }
                };

                pm.db.events.push(ev);
                pm.applyDimensionStatusChange(rec, /** @type any */ (dim), 'ok', 'manual', eventId);
                changedAny = true;
            }
        }

        if (!changedAny) return false;

        pm.rebuildCellSummary(cellIdL14);

        pm.saveDb();

        pm.updatePortalStatusLayer();
        pm.updateMissingPortalLayer();
        pm.updateWatchedCellLayer();

        if (focusGuid) {
            pm.renderDimensionStatusBlock(focusGuid);
        }

        return true;
    };


    // -----------------------------------------------------------------------
    // portalSelected hook + render a unified block for all dimensions
    // -----------------------------------------------------------------------

    pm.onPortalSelectedPending = false;

    /**
   * Hook handler for portalSelected / portalDetailsUpdated.
   * @param {Object} data
   */
    pm.onPortalSelected = function (data) {
        console.log('Portal maintainer: portalSelected hook fired with data =', data);

        var guid = null;

        // 尝试从 hook 的 data 里取 guid（不同 IITC 版本字段名可能不同）
        if (data) {
            if (data.selectedPortalGuid) guid = data.selectedPortalGuid;
            else if (data.guid) guid = data.guid;
            else if (data.portalGuid) guid = data.portalGuid;
        }

        // 兜底：如果全都没有，就尝试用 window.selectedPortal（有些版本还保留）
        if (!guid && typeof window.selectedPortal !== 'undefined') {
            guid = window.selectedPortal;
        }

        // 没 guid：视为取消选中，不需要删除任何东西（因为现在在侧边栏底部渲染）
        if (!guid) {
            pm.renderDimensionStatusBlock(null);

            var bulkBtn = document.getElementById('pm-bulk-cell-allok-btn');
            if (bulkBtn) {
                bulkBtn.disabled = true;
                bulkBtn.title = 'Select a portal in a watched L14 cell to use this action.';
            }

            return;
        }

        if (!pm.onPortalSelectedPending) {
            pm.onPortalSelectedPending = true;
            setTimeout(function () {
                pm.onPortalSelectedPending = false;
                pm.renderDimensionStatusBlock(guid);
                window.selectedPortal = guid;

                // —— 同步侧栏两个复选框状态 —— //
                //                 var chkPortal = document.getElementById('pm-toggle-selected-portal');
                //                 if (chkPortal) chkPortal.checked = !!pm.isPortalWatched(guid);

                //                 var chkCell = document.getElementById('pm-toggle-cell-of-selected');
                //                 if (chkCell) {
                //                     var cellIdNow = null;
                //                     var portalObj = window.portals && window.portals[guid];
                //                     if (portalObj) {
                //                         var info0 = getL14FromPortal(portalObj);
                //                         cellIdNow = info0 && info0.cellId;
                //                     } else if (pm.db && pm.db.portals && pm.db.portals[guid]) {
                //                         cellIdNow = pm.db.portals[guid].lastKnownS2CellL14 || null;
                //                     }
                //                     chkCell.checked = !!(cellIdNow && pm.isCellWatched(cellIdNow));
                //                 }
                window.selectedPortal = guid;
                pm.updateSelectedPortalCheckboxes();
            }, 0);
        }
    };

    // -----------------------------------------------------------------------
    // Events UI: sticky scroll behavior
    // -----------------------------------------------------------------------

    pm.uiState = pm.uiState || {};
    pm.uiState.portalEventsScroll = pm.uiState.portalEventsScroll || {};
    pm.EVENTS_STICKY_THRESHOLD_PX = 8;

    /**
     * Get portal events (old -> new). Keep only the latest N to avoid heavy DOM.
     * @param {string} portalId
     * @param {number=} limit
     * @returns {PortalEvent[]}
     */
    pm.getPortalEventsForPortal = function (portalId, limit) {
        var all = (pm.db && pm.db.events) ? pm.db.events : [];
        var out = [];
        for (var i = 0; i < all.length; i++) {
            var ev = all[i];
            if (ev && ev.portalId === portalId) out.push(ev);
        }
        out.sort(function (a, b) {
            return (a.timestamp || 0) - (b.timestamp || 0);
        });
        var cap = (typeof limit === 'number' && limit > 0) ? limit : 200;
        if (out.length > cap) out = out.slice(out.length - cap);
        return out;
    };

    pm.addManualPortalEvent = function (guid, type, text) {
        // B: only allow tracked portal to add
        if (!pm.isPortalTracked(guid)) {
            alert('Portal maintainer: only tracked portals can be modified.');
            return false;
        }

        if (!pm.db) pm.db = pm.createEmptyDb();
        if (!pm.db.events) pm.db.events = [];

        var content = (text == null) ? '' : String(text);
        content = content.trim();
        if (!content) return false;

        // Prevent localStorage blow-up (simple guard)
        if (content.length > 5000) content = content.slice(0, 5000);

        var now = Date.now();
        var eventId = 'evt-manual-' + now + '-' + Math.random().toString(36).slice(2, 8);

        /** @type {PortalEvent} */
        var ev = {
            eventId: eventId,
            portalId: guid,
            type: type,
            timestamp: now,
            source: 'manual',
            payload: {}
        };

        if (type === 'note') {
            ev.payload.note = content;
        } else if (type === 'submission_created') {
            ev.payload.descriptionText = content;
        } else {
            // Should not happen with current UI
            ev.payload.note = content;
        }

        pm.db.events.push(ev);

        // Save + refresh UI (keep your sticky-scroll logic)
        pm.saveDb(true);
        pm.renderDimensionStatusBlock(guid);

        return true;
    };

    pm.openAddManualEventDialog = function (guid) {
        // B: only allow tracked portal to add
        if (!pm.isPortalTracked(guid)) {
            alert('Portal maintainer: only tracked portals can be modified.');
            return;
        }

        var wrap = document.createElement('div');

        var row1 = document.createElement('div');
        row1.style.display = 'flex';
        row1.style.alignItems = 'center';
        row1.style.gap = '8px';
        row1.style.marginBottom = '8px';

        var lbl = document.createElement('span');
        lbl.textContent = 'Type:';
        row1.appendChild(lbl);

        var sel = document.createElement('select');
        var optNote = document.createElement('option');
        optNote.value = 'note';
        optNote.textContent = 'note';
        sel.appendChild(optNote);

        var optSub = document.createElement('option');
        optSub.value = 'submission_created';
        optSub.textContent = 'submission_created';
        sel.appendChild(optSub);

        row1.appendChild(sel);
        wrap.appendChild(row1);

        var ta = document.createElement('textarea');
        ta.placeholder = 'Write the event content here...';
        ta.style.width = '100%';
        ta.style.height = '180px';
        ta.style.boxSizing = 'border-box';
        wrap.appendChild(ta);

        window.dialog({
            title: 'Add event',
            html: wrap,
            width: 700,
            buttons: {
                'Add': function () {
                    var ok = pm.addManualPortalEvent(guid, sel.value, ta.value);
                    if (ok) $(this).dialog('close');
                },
                'Cancel': function () {
                    $(this).dialog('close');
                }
            }
        });
    };


    /**
 * Compute whether the user is "sticking to bottom".
 * @param {HTMLElement} el
 * @returns {{stickBottom:boolean, scrollTop:number}}
 */
    pm._computeStickyScrollState = function (el) {
        var dist = el.scrollHeight - el.scrollTop - el.clientHeight;
        var stick = dist <= pm.EVENTS_STICKY_THRESHOLD_PX;
        return { stickBottom: stick, scrollTop: el.scrollTop };
    };

    /**
 * Capture current events list scroll state (if any) before re-render.
 */
    pm.capturePortalEventsScrollStateFromDom = function () {
        var el = document.getElementById('pm-portal-events-list');
        if (!el) return;
        var portalId = el.getAttribute('data-portal-id') || '';
        if (!portalId) return;
        pm.uiState.portalEventsScroll[portalId] = pm._computeStickyScrollState(el);
    };

    /**
 * Attach scroll listener to keep state in sync.
 * @param {string} portalId
 * @param {HTMLElement} el
 */
    pm.attachPortalEventsScrollListener = function (portalId, el) {
        el.addEventListener('scroll', function () {
            pm.uiState.portalEventsScroll[portalId] = pm._computeStickyScrollState(el);
        });
    };

    /**
 * Restore scroll position after events list has been rendered.
 * If the user was at bottom, keep bottom; otherwise keep previous scrollTop.
 * @param {string} portalId
 */
    pm.restorePortalEventsScrollState = function (portalId) {
        var el = document.getElementById('pm-portal-events-list');
        if (!el) return;
        if ((el.getAttribute('data-portal-id') || '') !== portalId) return;

        var st = pm.uiState.portalEventsScroll[portalId];
        if (!st) st = { stickBottom: true, scrollTop: 0 };

        if (st.stickBottom) {
            el.scrollTop = el.scrollHeight;
        } else {
            el.scrollTop = Math.min(st.scrollTop, el.scrollHeight);
        }

        pm.uiState.portalEventsScroll[portalId] = pm._computeStickyScrollState(el);
    };

    /**
     * Format event time.
     * @param {number} ts
     * @returns {string}
     */
    pm.formatPortalEventTime = function (ts) {
        try {
            var d = new Date(ts);
            if (!isFinite(d.getTime())) return '';
            return d.toLocaleString();
        } catch (e) {
            return '';
        }
    };

    /**
     * Format event summary.
     * @param {PortalEvent} ev
     * @returns {string}
     */
    pm.formatPortalEventSummary = function (ev) {
        var parts = [];
        if (ev.dimension) parts.push(ev.dimension);
        if (ev.type && ev.type !== ev.dimension) parts.push(ev.type);

        var base = parts.length ? parts.join(' / ') : 'event';

        var detail = '';
        if (ev && ev.payload) {
            var p = ev.payload;
            if (typeof p.oldStatus === 'string' || typeof p.newStatus === 'string') {
                detail = String(p.oldStatus || '') + ' → ' + String(p.newStatus || '');
            } else if (typeof p.oldExistence === 'string' || typeof p.newExistence === 'string') {
                detail = String(p.oldExistence || '') + ' → ' + String(p.newExistence || '');
            }
        }

        if (detail) base += ' (' + detail + ')';
        if (ev && ev.source) base += ' [' + ev.source + ']';

        var content = pm.getPortalEventContentText(ev);
        if (content && !detail) {
            var oneLine = content.replace(/\s+/g, ' ').trim();
            if (oneLine.length > 40) oneLine = oneLine.slice(0, 40) + '…';
            if (oneLine) base += ': ' + oneLine;
        }

        return base;
    };

    // Returns the “content text” carried by an event (if any).
    pm.getPortalEventContentText = function (ev) {
        if (!ev || !ev.payload) return '';
        var p = ev.payload;
        var t = (p.note || p.descriptionText || p.visitNote || '');
        return (t == null) ? '' : String(t);
    };

    pm.openPortalEventContentDialog = function (ev) {
        var text = pm.getPortalEventContentText(ev);
        if (!text) return;

        var wrap = document.createElement('div');

        var pre = document.createElement('pre');
        pre.style.whiteSpace = 'pre-wrap';
        pre.style.wordBreak = 'break-word';
        pre.style.margin = '0';
        pre.textContent = text;

        wrap.appendChild(pre);

        window.dialog({
            title: 'Event content',
            html: wrap,
            width: 620
        });
    };




    /**
 * Render a block showing 4 dimensions with dropdowns in sidebar bottom panel.
 * @param {string} guid
 */
    pm.renderDimensionStatusBlock = function (guid) {
        // 查找或创建侧边栏底部的专用容器
        var sidebarBottom = document.getElementById('portal-maintainer-bottom-panel');
        if (!sidebarBottom) {
            sidebarBottom = document.createElement('div');
            sidebarBottom.id = 'portal-maintainer-bottom-panel';
            sidebarBottom.style.marginTop = '10px';
            sidebarBottom.style.padding = '8px';
            sidebarBottom.style.background = 'rgba(0, 0, 0, 0.4)';
            sidebarBottom.style.borderTop = '1px solid rgba(255, 255, 255, 0.2)';

            var sidebar = document.getElementById('sidebar');
            if (sidebar) {
                // 插入到侧边栏的底部，但要在#playerstat元素之后
                var playerStat = document.getElementById('playerstat');
                if (playerStat && playerStat.parentNode === sidebar) {
                    // 在playerstat之后插入
                    sidebar.insertBefore(sidebarBottom, playerStat.nextSibling);
                } else {
                    // 否则插入到侧边栏末尾
                    sidebar.appendChild(sidebarBottom);
                }
            } else {
                console.warn('Portal maintainer: sidebar not found');
                return;
            }
        }

        // Capture events list scroll state before re-render
        pm.capturePortalEventsScrollStateFromDom();

        // 清除旧内容
        sidebarBottom.innerHTML = '';

        // --- Collapsible header for "Portal maintainer: dimensions" ---
        if (!pm.db) pm.db = pm.createEmptyDb();
        if (!pm.db.settings) pm.db.settings = { createdAt: Date.now(), watchedCellsL14: {}, watchedPortals: {}, dimensionsPanelCollapsed: false };

        var collapsed = !!pm.db.settings.dimensionsPanelCollapsed;

        var header = document.createElement('div');
        header.id = 'pm-dimensions-collapse-header';
        header.style.display = 'flex';
        header.style.alignItems = 'center';
        header.style.cursor = 'pointer';
        header.style.userSelect = 'none';

        var arrow = document.createElement('span');
        arrow.id = 'pm-dimensions-collapse-arrow';
        arrow.style.display = 'inline-block';
        arrow.style.width = '14px';
        arrow.style.marginRight = '4px';

        var headerText = document.createElement('span');
        headerText.textContent = 'Portal maintainer: dimensions';
        headerText.style.fontWeight = 'bold';
        headerText.style.color = '#ddd';

        header.appendChild(arrow);
        header.appendChild(headerText);

        var body = document.createElement('div');
        body.id = 'pm-dimensions-collapse-body';

        function applyCollapseState() {
            arrow.textContent = collapsed ? '▶' : '▼';
            body.style.display = collapsed ? 'none' : 'block';
            header.style.marginBottom = collapsed ? '0px' : '8px';
        }

        header.addEventListener('click', function () {
            collapsed = !collapsed;
            pm.db.settings.dimensionsPanelCollapsed = collapsed;
            pm.saveDb(true); // only persist UI state, no layer update
            applyCollapseState();
        });

        applyCollapseState();

        sidebarBottom.appendChild(header);
        sidebarBottom.appendChild(body);


        if (!guid) {
            // 如果没有选中portal，显示空状态
            var emptyMsg = document.createElement('div');
            emptyMsg.style.fontStyle = 'italic';
            emptyMsg.style.color = '#888';
            emptyMsg.textContent = 'No portal selected';
            body.appendChild(emptyMsg);
            return;
        }

        // Try to ensure PortalRecord exists if cell is watched
        var portal = window.portals && window.portals[guid];
        if (portal) {
            pm.ensurePortalRecordFromPortalObject(portal);
        }

        var rec = pm.db && pm.db.portals ? pm.db.portals[guid] : null;

        var block = document.createElement('div');
        block.id = 'portal-maintainer-dimensions-block';
        block.style.fontSize = '11px';

        // 检查portal是否被关注
        var isPortalWatched = pm.isPortalWatched(guid);
        var isCellWatched = false;
        var cellId = null;

        if (rec && rec.lastKnownS2CellL14) {
            cellId = rec.lastKnownS2CellL14;
            isCellWatched = pm.isCellWatched(cellId);
        }

        var isTracked = isPortalWatched || isCellWatched;

        // 如果portal没有被关注，显示提示
        if (!isTracked && rec) {
            var warning = document.createElement('div');
            warning.style.marginBottom = '8px';
            warning.style.padding = '4px 6px';
            warning.style.background = 'rgba(255, 165, 0, 0.2)';
            warning.style.border = '1px solid rgba(255, 165, 0, 0.5)';
            warning.style.borderRadius = '3px';
            warning.style.color = '#ffa500';
            warning.style.fontSize = '10px';

            var warningText = 'This portal is not currently being watched. ';
            if (cellId) {
                warningText += 'Its L14 cell (' + cellId + ') is ';
                warningText += isCellWatched ? 'watched.' : 'not watched.';
            }
            warningText += ' Changes will not be tracked.';

            warning.textContent = warningText;
            block.appendChild(warning);
        }

        if (!rec) {
            var msg = document.createElement('div');
            msg.style.marginTop = '3px';
            msg.style.color = '#ff6b6b';
            msg.textContent = 'This portal is not tracked (its L14 cell is not watched).';
            block.appendChild(msg);
            body.appendChild(block);
            return;
        }

        var dims = rec.dimensions || (rec.dimensions = /** @type any */ ({}));

        // ------------------------------------------------------------
        // Bulk action row: All OK (only enabled for watched portal)
        // ------------------------------------------------------------
        var bulkRow = document.createElement('div');
        bulkRow.id = 'pm-dimensions-bulk-row';
        bulkRow.style.display = 'flex';
        bulkRow.style.justifyContent = 'flex-end';
        bulkRow.style.margin = '4px 0 6px 0';

        var allOkBtn = document.createElement('button');
        allOkBtn.textContent = 'All OK';
        allOkBtn.style.fontSize = '11px';
        allOkBtn.style.padding = '2px 6px';

        var canBulk = !!pm.isPortalWatched(guid);
        allOkBtn.disabled = !canBulk;
        allOkBtn.title = canBulk
            ? 'Mark all dimension statuses as OK for this portal'
        : 'Only available for watched portals';
        allOkBtn.style.cursor = canBulk ? 'pointer' : 'not-allowed';

        allOkBtn.addEventListener('click', function (e) {
            e.preventDefault();
            e.stopPropagation();
            pm.bulkMarkPortalAllDimensionsOk(guid);
        });

        bulkRow.appendChild(allOkBtn);
        block.appendChild(bulkRow);


        for (var i = 0; i < DIMENSION_KEYS.length; i++) {
            var dim = DIMENSION_KEYS[i];
            var dimLabel = DIMENSION_KEY_LABELS[dim] || dim;

            /** @type {DimensionState} */
            var dimState = dims[dim] || createInitialDimensionState('import');
            if (!dims[dim]) {
                dims[dim] = dimState;
            }
            var currentStatus = dimState.status || 'unknown';

            var row = document.createElement('div');
            row.style.marginBottom = '5px';
            row.style.display = 'flex';
            row.style.alignItems = 'center';

            var label = document.createElement('span');
            label.textContent = dimLabel + ': ';
            label.style.minWidth = '70px';
            label.style.fontWeight = 'bold';
            label.style.color = '#ccc';
            row.appendChild(label);

            var select = document.createElement('select');
            select.style.flex = '1';
            select.style.fontSize = '11px';
            select.style.padding = '2px 4px';
            select.style.background = 'rgba(0, 0, 0, 0.5)';
            select.style.color = '#fff';
            select.style.border = '1px solid rgba(255, 255, 255, 0.2)';

            for (var j = 0; j < DIMENSION_STATUS_VALUES.length; j++) {
                var st = DIMENSION_STATUS_VALUES[j];
                var opt = document.createElement('option');
                opt.value = st;
                opt.textContent = DIMENSION_STATUS_LABELS[st] || st;
                if (st === 'suspectedAuto') {
                    opt.disabled = true; // visible but not manually selectable
                }
                if (st === currentStatus) {
                    opt.selected = true;
                }
                select.appendChild(opt);
            }

            // Bind change handler for this dimension
            (function (guidInner, dimInner, selectInner) {
                selectInner.addEventListener('change', function () {
                    // 检查是否被关注
                    if (!pm.isPortalWatched(guidInner)) {
                        var cellId = null;
                        var rec = pm.db && pm.db.portals ? pm.db.portals[guidInner] : null;
                        if (rec && rec.lastKnownS2CellL14) {
                            if (!pm.isCellWatched(rec.lastKnownS2CellL14)) {
                                alert('Portal maintainer: this portal is not being watched. Please watch it or its cell first.');
                                // 恢复之前的值
                                selectInner.value = currentStatus;
                                return;
                            }
                        } else {
                            alert('Portal maintainer: this portal is not being watched. Please watch it first.');
                            selectInner.value = currentStatus;
                            return;
                        }
                    }
                    // 被关注则允许修改
                    pm.handleDimensionStatusChange(guidInner, dimInner, selectInner);
                });
            })(guid, dim, select);

            row.appendChild(select);

            // Extra dropdown for existence value (present/unknown/missing/removed), shown as a second line.
            var existenceValueRow = null;

            if (dim === 'existence') {
                // Tighten spacing because we will add a second line below.
                row.style.marginBottom = '2px';

                existenceValueRow = document.createElement('div');
                existenceValueRow.style.marginTop = '2px';
                existenceValueRow.style.marginBottom = '5px';
                existenceValueRow.style.display = 'flex';
                existenceValueRow.style.alignItems = 'center';
                existenceValueRow.style.opacity = '0.9';

                var valueLabel = document.createElement('span');
                valueLabel.textContent = 'Value:';
                valueLabel.style.minWidth = '70px'; // align with the main label column
                valueLabel.style.color = '#888';
                valueLabel.style.fontSize = '10px';
                existenceValueRow.appendChild(valueLabel);

                var existenceSelect = document.createElement('select');
                existenceSelect.style.flex = '1';
                existenceSelect.style.fontSize = '11px';
                existenceSelect.style.padding = '2px 4px';
                existenceSelect.style.background = 'rgba(0, 0, 0, 0.35)'; // slightly different from status row
                existenceSelect.style.color = '#fff';
                existenceSelect.style.border = '1px solid rgba(255, 255, 255, 0.2)';

                var existenceValues = ['present', 'unknown', 'missing', 'removed'];
                var currentExist = rec.lastKnownExistence || 'unknown';

                var portalObj = window.portals && window.portals[guid];
                var isPresentAndLoaded = (currentExist === 'present' && !!portalObj);

                for (var k = 0; k < existenceValues.length; k++) {
                    var ev = existenceValues[k];
                    var optExist = document.createElement('option');
                    optExist.value = ev;
                    optExist.textContent = ev;

                    // Rule 1: for a present portal that is currently loaded, do NOT allow selecting other states.
                    if (isPresentAndLoaded && ev !== 'present') optExist.disabled = true;

                    // Rule 2: for unknown/missing/removed, do NOT allow choosing "present".
                    if (!isPresentAndLoaded && ev === 'present' && currentExist !== 'present') optExist.disabled = true;

                    if (ev === currentExist) optExist.selected = true;
                    existenceSelect.appendChild(optExist);
                }

                existenceSelect.addEventListener('change', (function (guidInner) {
                    return function () {
                        var newVal = existenceSelect.value;
                        var oldVal = rec.lastKnownExistence || 'unknown';
                        if (newVal === oldVal) return;

                        // Guard: only allow changing existence value for tracked portals (watched portal OR watched cell)
                        var tracked =
                            pm.isPortalWatched(guidInner) ||
                            (rec.lastKnownS2CellL14 && pm.isCellWatched(rec.lastKnownS2CellL14));

                        if (!tracked) {
                            alert('Portal maintainer: this portal is not being watched. Please watch it or its cell first.');
                            existenceSelect.value = oldVal; // rollback UI
                            return;
                        }

                        rec.lastKnownExistence = newVal;

                        var now2 = Date.now();
                        var eventId2 = 'evt-manual-existence-' + now2 + '-' + Math.random().toString(36).slice(2, 8);
                        /** @type {PortalEvent} */
                        var evExistManual = {
                            eventId: eventId2,
                            portalId: guidInner,
                            dimension: 'existence',
                            type: 'manual_existence_state_change',
                            timestamp: now2,
                            source: 'manual',
                            payload: { oldExistence: oldVal, newExistence: newVal }
                        };
                        pm.db.events.push(evExistManual);

                        if (rec.lastKnownS2CellL14) pm.rebuildCellSummary(rec.lastKnownS2CellL14);
                        pm.saveDb();

                        pm.updateMissingPortalLayer();
                        pm.updatePortalStatusLayer();

                        // Re-render to refresh Events list and keep sticky scroll behavior
                        setTimeout(function () {
                            pm.renderDimensionStatusBlock(guidInner);
                        }, 0);
                    };
                })(guid));

                existenceValueRow.appendChild(existenceSelect);
            }


            // Optional: last change time
            if (typeof dimState.lastChangedAt === 'number') {
                var timeSpan = document.createElement('span');
                timeSpan.style.marginLeft = '8px';
                timeSpan.style.fontSize = '9px';
                timeSpan.style.color = '#aaa';
                var dt = new Date(dimState.lastChangedAt);
                timeSpan.textContent = '(' + dt.toLocaleDateString() + ')';
                row.appendChild(timeSpan);
            }

            block.appendChild(row);
            if (existenceValueRow) {
                block.appendChild(existenceValueRow);
            }

        }

        // -------------------------------------------------------------------
        // Events (scrollable list, old -> new, sticky-to-bottom when appropriate)
        // -------------------------------------------------------------------
        var evs = pm.getPortalEventsForPortal(guid, 200);

        var evHeader = document.createElement('div');
        evHeader.className = 'pm-section-title pm-events-header';

        var evTitleText = document.createElement('span');
        evTitleText.textContent = 'Events' + (evs.length ? ' (' + evs.length + ')' : '');
        evHeader.appendChild(evTitleText);

        var addBtn = document.createElement('button');
        addBtn.type = 'button';
        addBtn.className = 'pm-event-add-btn';
        addBtn.textContent = 'Add';
        addBtn.title = 'Add a manual event';

        // B: only allow tracked portal to add/modify
        addBtn.disabled = !pm.isPortalTracked(guid);

        addBtn.addEventListener('click', function (e) {
            e.preventDefault();
            e.stopPropagation();
            pm.openAddManualEventDialog(guid);
        });

        evHeader.appendChild(addBtn);
        block.appendChild(evHeader);

        var evList = document.createElement('div');
        evList.id = 'pm-portal-events-list';
        evList.className = 'pm-events-list';
        evList.setAttribute('data-portal-id', guid);
        block.appendChild(evList);

        if (!evs.length) {
            var noEv = document.createElement('div');
            noEv.style.fontStyle = 'italic';
            noEv.style.color = '#888';
            noEv.textContent = 'No events yet';
            evList.appendChild(noEv);
        } else {
            for (var ei = 0; ei < evs.length; ei++) {
                var e0 = evs[ei];
                var item = document.createElement('div');
                item.className = 'pm-event-item';

                var t = document.createElement('span');
                t.className = 'pm-event-time';
                t.textContent = pm.formatPortalEventTime(e0.timestamp || 0);
                item.appendChild(t);

                var tx = document.createElement('span');
                tx.className = 'pm-event-text';
                tx.textContent = pm.formatPortalEventSummary(e0);
                item.appendChild(tx);

                (function (evCopy) {
                    var content = pm.getPortalEventContentText(evCopy);
                    if (!content) return;

                    var viewBtn = document.createElement('button');
                    viewBtn.type = 'button';
                    viewBtn.className = 'pm-event-view-btn';
                    viewBtn.textContent = 'View';
                    viewBtn.title = 'Show full content';

                    viewBtn.addEventListener('click', function (e) {
                        e.preventDefault();
                        e.stopPropagation();
                        pm.openPortalEventContentDialog(evCopy);
                    });

                    item.appendChild(viewBtn);
                })(e0);

                evList.appendChild(item);
            }
        }

        pm.attachPortalEventsScrollListener(guid, evList);

        body.appendChild(block);

        // Restore events list scroll position (do not auto-scroll if user is not at bottom)
        setTimeout(function () {
            pm.restorePortalEventsScrollState(guid);
        }, 0);

    };

    /**
 * 检查portal是否被关注（直接关注或通过cell关注）
 * @param {string} guid
 * @returns {boolean}
 */
    pm.isPortalTracked = function (guid) {
        if (!guid) return false;

        // 检查是否直接关注
        if (pm.isPortalWatched(guid)) {
            return true;
        }

        // 检查是否通过cell关注
        var rec = pm.db && pm.db.portals ? pm.db.portals[guid] : null;
        if (rec && rec.lastKnownS2CellL14) {
            return pm.isCellWatched(rec.lastKnownS2CellL14);
        }

        return false;
    };

    /**
     * Show a missing portal's dimension block in the #portaldetails panel.
     * This does not select a real IITC portal; it only clears the details UI
     * and renders our custom block for the given guid.
     * @param {string} guid
     */
    /**
 * Show a missing portal's dimension block in the sidebar bottom panel.
 * This does not select a real IITC portal; it only renders our custom block for the given guid.
 * @param {string} guid
 */
    pm.showMissingPortalDetails = function (guid) {
        // 直接调用渲染函数，它会渲染到侧边栏底部
        pm.renderDimensionStatusBlock(guid);
    };

    /**
     * Update the missing portals layer according to current viewport.
     * Only portals with lastKnownExistence === 'missing' and inside the
     * current map bounds (viewport) are shown.
     */
    pm.updateMissingPortalLayer = function () {
        if (!window.map || !window.L) return;
        if (!pm.missingPortalLayer) return;
        if (!pm.db) return;

        // Clear old markers
        pm.missingPortalLayer.clearLayers();

        // If layer is disabled via sidebar toggle, do nothing
        if (!pm.missingLayerEnabled) return;

        var bounds = window.map.getBounds();
        if (!bounds) return;

        var db = pm.db;
        var watched = (db.settings && db.settings.watchedPortals) || {};
        for (var guid in watched) {
            if (!Object.prototype.hasOwnProperty.call(watched, guid)) continue;
            if (!watched[guid]) continue;

            var rec = db.portals[guid];
            if (!rec) continue;
            if (rec.lastKnownExistence !== 'missing') continue;

            var loc = rec.lastKnownLocation;
            if (!loc) continue;

            var lat = loc.lat;
            var lng = loc.lng;

            if (!bounds.contains(window.L.latLng(lat, lng))) continue;

            // Create a marker for this missing portal
            var marker = window.L.circleMarker([lat, lng], {
                radius: 6,
                weight: 2,
                opacity: 1,
                fillOpacity: 0.7
                // 颜色用默认即可，必要时你可以自己调
            });

            var title = rec.lastKnownTitle || guid;
            marker.bindTooltip('[missing] ' + title, {
                direction: 'top',
                offset: window.L.point(0, -6)
            });

            (function (guidInner) {
                marker.on('click', function () {
                    // Clicking a missing portal does not select a real portal,
                    // but clears the details panel and shows our block.
                    pm.showMissingPortalDetails(guidInner);
                });
            })(guid);

            pm.missingPortalLayer.addLayer(marker);
        }
    };

    // -----------------------------------------------------------------------
    // DimensionStatus → coarse category → color (for map visualization)
    // -----------------------------------------------------------------------

    /**
     * Group fine-grained DimensionStatus into coarse categories:
     *  - good: ok / fixed
     *  - issue: suspected*, rejected
     *  - inProgress: materialsReady / submitted / waitingResult
     *  - neutral: unknown / abandoned / others
     * @param {DimensionStatus|string} status
     * @returns {'good'|'issue'|'inProgress'|'neutral'}
     */
    function getStatusCategory(status) {
        switch (status) {
            case 'ok':
            case 'fixed':
                return 'good';
            case 'suspectedManual':
            case 'suspectedAuto':
            case 'rejected':
                return 'issue';
            case 'materialsReady':
            case 'submitted':
            case 'waitingResult':
                return 'inProgress';
            case 'unknown':
            case 'abandoned':
            default:
                return 'neutral';
        }
    }

    /**
     * Map coarse category to color:
     *  - good → green
     *  - issue → red
     *  - inProgress → yellow
     *  - neutral → gray
     * @param {'good'|'issue'|'inProgress'|'neutral'} category
     * @returns {string}
     */
    function getCategoryColor(category) {
        switch (category) {
            case 'good':
                return '#00ff00'; // green
            case 'issue':
                return '#ff0000'; // red
            case 'inProgress':
                return '#ffff00'; // yellow
            case 'neutral':
            default:
                return '#aaaaaa'; // gray
        }
    }

    /**
     * Convenience: directly from DimensionState to color.
     * @param {DimensionState|undefined} dimState
     * @returns {string}
     */
    function getDimensionColor(dimState) {
        var status = (dimState && dimState.status) || 'unknown';
        var cat = getStatusCategory(status);
        return getCategoryColor(cat);
    }

    /**
     * Build a Leaflet layerGroup with 4 short line segments around a portal.
     * Order (clockwise from top): photo, location, text, existence.
     * Lines are short, non-interactive, so the original portal marker stays clickable.
     * @param {PortalRecord} rec
     * @param {L.LatLng} latLng
     * @returns {L.LayerGroup}
     */
    pm.buildPortalStatusSegments = function (rec, latLng) {
        if (!window.map || !window.L) return null;

        var map = window.map;
        var L = window.L;

        var dims = rec.dimensions || {};

        // Convert center latLng to layer point (pixel coordinates on current zoom)
        var center = map.latLngToLayerPoint(latLng);

        // Distance from portal center to the segment, in pixels
        var half = 12;      // how far from center
        var halfSeg = 5;    // half of segment length

        function makeSegment(dx1, dy1, dx2, dy2, dimState) {
            var p1 = map.layerPointToLatLng(L.point(center.x + dx1, center.y + dy1));
            var p2 = map.layerPointToLatLng(L.point(center.x + dx2, center.y + dy2));
            return L.polyline([p1, p2], {
                color: getDimensionColor(dimState),
                weight: 3,
                opacity: 1,
                interactive: false // do not block portal clicks
            });
        }

        // photo: top side
        var segTop = makeSegment(-halfSeg, -half, halfSeg, -half, dims.photo);
        // location: right side
        var segRight = makeSegment(half, -halfSeg, half, halfSeg, dims.location);
        // text: bottom side
        var segBottom = makeSegment(-halfSeg, half, halfSeg, half, dims.text);
        // existence: left side
        var segLeft = makeSegment(-half, -halfSeg, -half, halfSeg, dims.existence);

        return L.layerGroup([segTop, segRight, segBottom, segLeft]);
    };

    /**
     * Render non-interactive status segments for watched portals.
     * For each watched portal in the current viewport, draw 4 short lines
     * (photo / location / text / existence) around the portal.
     */
    pm.updatePortalStatusLayer = function () {
        if (!window.map || !window.L) return;
        if (!pm.portalStatusLayer) return;
        if (!pm.db || !pm.db.settings) return;

        var zoom = window.map.getZoom ? window.map.getZoom() : 0;

        // Hide everything when layer disabled or zoom < 15
        if (!pm.portalStatusLayerEnabled || zoom < 15) {
            if (window.map.hasLayer(pm.portalStatusLayer)) {
                window.map.removeLayer(pm.portalStatusLayer);
            }
            // Also clear shapes to avoid memory growth
            pm.portalStatusLayer.clearLayers();
            pm.portalStatusMarkers = {};
            return;
        }

        // Ensure layer is on map
        if (!window.map.hasLayer(pm.portalStatusLayer)) {
            pm.portalStatusLayer.addTo(window.map);
        }

        var bounds = window.map.getBounds();
        if (!bounds) return;

        var db = pm.db;
        var watchedPortals = db.settings.watchedPortals || {};
        var portalsMap = db.portals || {};

        // Rebuild all shapes from scratch
        pm.portalStatusLayer.clearLayers();
        pm.portalStatusMarkers = {};

        for (var guid in watchedPortals) {
            if (!Object.prototype.hasOwnProperty.call(watchedPortals, guid)) continue;
            if (!watchedPortals[guid]) continue;

            var rec = portalsMap[guid];
            if (!rec) continue;

            var isMissing = rec.lastKnownExistence === 'missing';
            var lat, lng;

            if (isMissing) {
                if (!rec.lastKnownLocation) continue;
                lat = rec.lastKnownLocation.lat;
                lng = rec.lastKnownLocation.lng;
            } else {
                var portal = window.portals && window.portals[guid];
                if (!portal || !portal.options || !portal.options.data) continue;

                var d = portal.options.data;
                lat = d.latE6 / 1e6;
                lng = d.lngE6 / 1e6;
            }

            var latLng = window.L.latLng(lat, lng);
            if (!bounds.contains(latLng)) continue;

            var group = pm.buildPortalStatusSegments(rec, latLng);
            if (!group) continue;

            pm.portalStatusLayer.addLayer(group);
            pm.portalStatusMarkers[guid] = group;
        }
    };

    /**
 * Ensure a dedicated pane for watched cells.
 */
    pm.ensureWatchedCellPane = function () {
        if (!window.map || !window.map.createPane) return;
        if (window.map.getPane(pm.WATCHED_CELL_PANE_NAME)) return;

        var pane = window.map.createPane(pm.WATCHED_CELL_PANE_NAME);
        // Draw below markers (markerPane is usually 600)
        pane.style.zIndex = 350;
        pane.style.pointerEvents = 'none';
    };

    /**
 * Build a layerGroup for one watched cell:
 * - outer boundary polygon (thin, neutral)
 * - inner quad polygon (thicker, color = health)
 * @param {string} cellIdL14
 * @returns {any|null} Leaflet layerGroup
 */
    pm.buildWatchedCellLayerForCell = function (cellIdL14) {
        if (!window.L) return null;

        var cell = s2CellFromL14IdString(cellIdL14);
        if (!cell) return null;

        var corners = cell.getCornerLatLngs(); // [{lat,lng}...]
        if (!corners || corners.length !== 4) return null;

        var center = cell.getLatLng();
        var t = pm.WATCHED_CELL_INNER_SHRINK;

        var inner = [
            lerpLatLng(corners[0], center, t),
            lerpLatLng(corners[1], center, t),
            lerpLatLng(corners[2], center, t),
            lerpLatLng(corners[3], center, t)
        ];

        var healthy = pm.isWatchedCellHealthy(cellIdL14);
        var innerColor = healthy ? getCategoryColor('good') : getCategoryColor('issue');

        var outerPoly = window.L.polygon(corners, {
            pane: pm.WATCHED_CELL_PANE_NAME,
            interactive: false,
            stroke: true,
            color: '#aaaaaa',
            weight: 1,
            opacity: 0.6,
            fill: false
        });

        var innerPoly = window.L.polygon(inner, {
            pane: pm.WATCHED_CELL_PANE_NAME,
            interactive: false,
            stroke: true,
            color: innerColor,
            weight: 3,
            opacity: 0.9,
            fill: false
        });

        return window.L.layerGroup([outerPoly, innerPoly]);
    };

    /**
 * Refresh watched cell overlay.
 * Rule: only show when enabled AND zoom >= pm.WATCHED_CELL_MIN_ZOOM.
 */
    pm.updateWatchedCellLayer = function () {
        if (!window.map || !window.L) return;
        if (!pm.watchedCellLayer) return;

        var z = window.map.getZoom ? window.map.getZoom() : 0;

        if (!pm.watchedCellLayerEnabled || z < pm.WATCHED_CELL_MIN_ZOOM) {
            if (window.map.hasLayer(pm.watchedCellLayer)) {
                window.map.removeLayer(pm.watchedCellLayer);
            }
            return;
        }

        if (!window.map.hasLayer(pm.watchedCellLayer)) {
            pm.watchedCellLayer.addTo(window.map);
        }

        pm.watchedCellLayer.clearLayers();

        if (!pm.db || !pm.db.settings || !pm.db.settings.watchedCellsL14) return;

        var cells = pm.db.settings.watchedCellsL14;
        for (var cellId in cells) {
            if (!Object.prototype.hasOwnProperty.call(cells, cellId)) continue;
            var g = pm.buildWatchedCellLayerForCell(cellId);
            if (g) pm.watchedCellLayer.addLayer(g);
        }
    };


    // Expose db handle; will be assigned in setup()
    /** @type {Db} */
    pm.db = pm.createEmptyDb();

    // Non-interactive overlay for watched portal status rings
    pm.portalStatusLayer = null;
    pm.portalStatusLayerEnabled = false;

    // Pane for portal-status rings, drawn below portal markers
    pm.portalRingPane = null;

    pm.portalStatusMarkers = {}; // guid → L.Marker

    // -------------------------------------------------------------------------
    // Main setup function
    // -------------------------------------------------------------------------
    // 在 pm.setup 函数开头添加
    var addStyles = function() {
        var style = document.createElement('style');
        style.textContent = `
        #portal-maintainer-bottom-panel {
          font-size: 11px;
          line-height: 1.3;
        }

        #portal-maintainer-bottom-panel select {
          font-family: inherit;
          cursor: pointer;
        }

        #portal-maintainer-bottom-panel select:disabled {
          opacity: 0.5;
          cursor: not-allowed;
        }

        #portal-maintainer-bottom-panel option {
          background: #333;
          color: #fff;
        }

        /* Portal maintainer: events list */
        #portal-maintainer-bottom-panel .pm-section-title {
          margin-top: 10px;
          margin-bottom: 4px;
          font-weight: bold;
          color: #ddd;
        }

        #portal-maintainer-bottom-panel .pm-events-list {
          max-height: 140px;
          overflow-y: auto;
          padding: 6px;
          background: rgba(0, 0, 0, 0.25);
          border: 1px solid rgba(255, 255, 255, 0.15);
          border-radius: 4px;
        }

        #portal-maintainer-bottom-panel .pm-event-item {
          display: flex;
          gap: 6px;
          padding: 2px 0;
          border-bottom: 1px solid rgba(255, 255, 255, 0.08);
        }

        #portal-maintainer-bottom-panel .pm-event-item:last-child {
          border-bottom: none;
        }

        #portal-maintainer-bottom-panel .pm-event-time {
          color: #aaa;
          white-space: nowrap;
          font-size: 9px;
          flex: 0 0 auto;
        }

        #portal-maintainer-bottom-panel .pm-event-text {
          color: #ddd;
          font-size: 10px;
          white-space: normal;
          word-break: break-word;
          flex: 1 1 auto;
        }

        #portal-maintainer-bottom-panel .pm-events-header {
          display: flex;
          align-items: center;
          justify-content: space-between;
        }

        #portal-maintainer-bottom-panel .pm-event-add-btn,
        #portal-maintainer-bottom-panel .pm-event-view-btn {
          font-size: 10px;
          padding: 1px 6px;
          background: rgba(0,0,0,0.35);
          color: #fff;
          border: 1px solid rgba(255,255,255,0.25);
          border-radius: 3px;
          cursor: pointer;
        }

        #portal-maintainer-bottom-panel .pm-event-add-btn:disabled {
          opacity: 0.5;
          cursor: not-allowed;
        }

        #portal-maintainer-bottom-panel .pm-event-item {
          align-items: center;
        }

      `;
        document.head.appendChild(style);
    };

    pm.setup = function () {
        console.log('Portal maintainer plugin: setup called');

        addStyles();

        // Initialize or load DB
        var db = pm.loadDb();
        console.log('Portal maintainer plugin: DB loaded', db);

        if (window.L && window.map) {
            // Non-interactive rings for watched portals
            pm.portalStatusLayer = window.L.layerGroup();
            pm.portalStatusLayerEnabled = false;
        }

        pm.ensureWatchedCellPane();
        pm.watchedCellLayer = window.L.layerGroup();
        pm.watchedCellLayerEnabled = false;

        if (window.map && window.map.on) {
            window.map.on('moveend zoomend', function () {
                pm.updatePortalStatusLayer();
                pm.updateWatchedCellLayer();
            });
        }


        // Create missing portals overlay layer
        if (window.L && window.map) {
            pm.missingPortalLayer = window.L.layerGroup();
            pm.missingLayerEnabled = false;
        }

        // When map view changes, refresh missing portals overlay
        if (window.map && window.map.on) {
            window.map.on('moveend', function () {
                pm.updateMissingPortalLayer();
            });
        }

        // Create a small status element in the sidebar
        var container = document.createElement('div');
        container.id = 'portal-maintainer-status';
        container.style.padding = '3px 6px';
        container.style.margin = '3px 0';
        container.style.fontSize = '11px';
        container.style.background = 'rgba(0, 0, 0, 0.4)';
        container.style.color = '#ffffff';

        // Collapsible header + body
        var headerRow = document.createElement('div');
        headerRow.id = 'portal-maintainer-status-header';
        headerRow.style.cursor = 'pointer';
        headerRow.style.display = 'flex';
        headerRow.style.alignItems = 'center';
        headerRow.style.userSelect = 'none';
        headerRow.title = 'Click to expand/collapse';

        var headerArrow = document.createElement('span');
        headerArrow.id = 'portal-maintainer-status-arrow';
        headerArrow.style.marginRight = '4px';

        var headerText = document.createElement('span');
        headerText.textContent = 'Portal maintainer: menu';

        headerRow.appendChild(headerArrow);
        headerRow.appendChild(headerText);
        container.appendChild(headerRow);

        var body = document.createElement('div');
        body.id = 'portal-maintainer-status-body';
        body.style.marginTop = '2px';
        container.appendChild(body);

        // Apply initial collapsed state
        var collapsed = !!(pm.db && pm.db.settings && pm.db.settings.topPanelCollapsed);
        var applyCollapseState = function () {
            body.style.display = collapsed ? 'none' : 'block';
            headerArrow.textContent = collapsed ? '▶' : '▼';
        };
        applyCollapseState();

        headerRow.addEventListener('click', function () {
            collapsed = !collapsed;
            if (pm.db && pm.db.settings) {
                pm.db.settings.topPanelCollapsed = collapsed;
                pm.saveDb();
            }
            applyCollapseState();
        });


        // Small line showing watched cells count
        var info = document.createElement('div');
        info.id = 'portal-maintainer-watched-info';
        info.style.marginTop = '2px';
        var watchedCount = pm.listWatchedCells().length;
        info.textContent = 'Watched L14 cells: ' + watchedCount;
        body.appendChild(info);

        // Checkbox: watch/unwatch L14 of selected portal
        var lblCellWatch = document.createElement('label');
        lblCellWatch.style.display = 'block';
        lblCellWatch.style.marginTop = '3px';
        lblCellWatch.style.cursor = 'pointer';

        var chkCellWatch = document.createElement('input');
        chkCellWatch.type = 'checkbox';
        chkCellWatch.id = 'pm-toggle-cell-of-selected';
        chkCellWatch.style.marginRight = '4px';

        lblCellWatch.appendChild(chkCellWatch);
        lblCellWatch.appendChild(document.createTextNode('Watch L14 of selected portal'));
        body.appendChild(lblCellWatch);

        // 勾=关注；去勾=取消。取消时弹一次确认：是否同时取消 cell 内所有 portal 的关注
        chkCellWatch.addEventListener('change', function () {
            if (!window.selectedPortal) { alert('Portal maintainer: no portal selected.'); chkCellWatch.checked = false; return; }
            var guid = window.selectedPortal;
            var portal = window.portals && window.portals[guid];
            var cellId = null;

            if (portal) {
                var info = getL14FromPortal(portal);
                cellId = info && info.cellId;
            } else if (pm.db && pm.db.portals && pm.db.portals[guid]) {
                cellId = pm.db.portals[guid].lastKnownS2CellL14 || null;
            }
            if (!cellId) { alert('Portal maintainer: L14 cell not available.'); chkCellWatch.checked = false; return; }

            var isWatched = pm.isCellWatched(cellId);
            if (chkCellWatch.checked) {
                if (!isWatched) pm.addWatchedCell(cellId, cellId);
            } else {
                if (isWatched) {
                    var cascade = confirm('Also unwatch all portals inside this cell?');
                    pm.removeWatchedCell(cellId, !!cascade);
                }
            }

            var c = document.getElementById('portal-maintainer-watched-info');
            if (c) c.textContent = 'Watched L14 cells: ' + pm.listWatchedCells().length; // 计数元素位置。

            pm.updateWatchedCellLayer();
            pm.updatePortalStatusLayer();
            pm.updateMissingPortalLayer();
            pm.updateSelectedPortalCheckboxes();
        });


        // Checkbox: watch/unwatch selected portal
        var lblPortalWatch = document.createElement('label');
        lblPortalWatch.style.display = 'block';
        lblPortalWatch.style.marginTop = '3px';
        lblPortalWatch.style.cursor = 'pointer';

        var chkPortalWatch = document.createElement('input');
        chkPortalWatch.type = 'checkbox';
        chkPortalWatch.id = 'pm-toggle-selected-portal';
        chkPortalWatch.style.marginRight = '4px';

        lblPortalWatch.appendChild(chkPortalWatch);
        lblPortalWatch.appendChild(document.createTextNode('Watch selected portal'));
        body.appendChild(lblPortalWatch);

        chkPortalWatch.addEventListener('change', function () {
            if (!window.selectedPortal) { alert('Portal maintainer: no portal selected.'); chkPortalWatch.checked = false; return; }
            var guid = window.selectedPortal;
            var portal = window.portals && window.portals[guid];

            if (chkPortalWatch.checked) {
                if (!pm.isPortalWatched(guid)) {
                    pm.addWatchedPortal(guid);
                    if (portal) pm.ensurePortalRecordFromPortalObject(portal, true);
                }
            } else {
                // 若位于被关注 cell 内，removeWatchedPortal 会拒绝并返回 false（已有保护）。
                var ok = pm.removeWatchedPortal(guid);
                if (!ok) {
                    alert('Portal maintainer: cannot unwatch a portal inside a watched cell.');
                    chkPortalWatch.checked = true; // 回滚 UI 状态
                }
            }

            pm.saveDb();
            pm.updatePortalStatusLayer();
            pm.updateMissingPortalLayer();
        });


        // Checkbox: toggle missing portals overlay
        var lblMissing = document.createElement('label');
        lblMissing.style.display = 'block';
        lblMissing.style.marginTop = '4px';
        lblMissing.style.cursor = 'pointer';

        var chkMissing = document.createElement('input');
        chkMissing.type = 'checkbox';
        chkMissing.id = 'portal-maintainer-missing-toggle';
        chkMissing.style.marginRight = '4px';

        lblMissing.appendChild(chkMissing);
        lblMissing.appendChild(document.createTextNode('Show missing watched portals'));
        body.appendChild(lblMissing);

        chkMissing.addEventListener('change', function () {
            pm.missingLayerEnabled = chkMissing.checked;

            if (!window.map || !pm.missingPortalLayer) return;

            if (pm.missingLayerEnabled) {
                if (!window.map.hasLayer(pm.missingPortalLayer)) {
                    pm.missingPortalLayer.addTo(window.map);
                }
                pm.updateMissingPortalLayer();
            } else {
                if (window.map.hasLayer(pm.missingPortalLayer)) {
                    window.map.removeLayer(pm.missingPortalLayer);
                }
            }
        });

        // Checkbox: toggle watched portal status status
        var lblRings = document.createElement('label');
        lblRings.style.display = 'block';
        lblRings.style.marginTop = '3px';
        lblRings.style.cursor = 'pointer';

        var chkRings = document.createElement('input');
        chkRings.type = 'checkbox';
        chkRings.id = 'portal-maintainer-rings-toggle';
        chkRings.style.marginRight = '4px';

        lblRings.appendChild(chkRings);
        lblRings.appendChild(document.createTextNode('Show watched portal status'));
        body.appendChild(lblRings);

        chkRings.addEventListener('change', function () {
            pm.portalStatusLayerEnabled = chkRings.checked;

            if (!window.map || !pm.portalStatusLayer) return;

            if (pm.portalStatusLayerEnabled) {
                if (!window.map.hasLayer(pm.portalStatusLayer)) {
                    pm.portalStatusLayer.addTo(window.map);
                }
                pm.updatePortalStatusLayer();
            } else {
                if (window.map.hasLayer(pm.portalStatusLayer)) {
                    window.map.removeLayer(pm.portalStatusLayer);
                }
            }
        });

        // Checkbox: toggle watched cell boundaries (L14)
        var lblCells = document.createElement('label');
        lblCells.style.display = 'block';
        lblCells.style.marginTop = '3px';
        lblCells.style.cursor = 'pointer';

        var chkCells = document.createElement('input');
        chkCells.type = 'checkbox';
        chkCells.id = 'portal-maintainer-cells-toggle';
        chkCells.style.marginRight = '4px';

        lblCells.appendChild(chkCells);
        lblCells.appendChild(document.createTextNode('Show watched cell boundaries'));
        body.appendChild(lblCells);

        chkCells.addEventListener('change', function () {
            pm.watchedCellLayerEnabled = chkCells.checked;
            pm.updateWatchedCellLayer();
        });

        // Bulk action: mark ALL portals in selected portal's L14 cell as OK (watched cell only)
        var bulkCellRow = document.createElement('div');
        bulkCellRow.style.marginTop = '6px';

        var bulkCellBtn = document.createElement('button');
        bulkCellBtn.type = 'button';
        bulkCellBtn.id = 'pm-bulk-cell-allok-btn';
        bulkCellBtn.textContent = 'Cell: All OK';
        bulkCellBtn.style.width = '100%';
        bulkCellBtn.style.fontSize = '11px';
        bulkCellBtn.style.padding = '2px 6px';
        bulkCellBtn.disabled = true;
        bulkCellBtn.title = 'Select a portal in a watched L14 cell to use this action.';
        bulkCellRow.appendChild(bulkCellBtn);
        body.appendChild(bulkCellRow);

        bulkCellBtn.addEventListener('click', function (e) {
            e.preventDefault();
            e.stopPropagation();

            if (!window.selectedPortal) {
                alert('Portal maintainer: no portal selected.');
                return;
            }

            var guid = window.selectedPortal;
            var portal = window.portals && window.portals[guid];
            var cellId = null;

            if (portal) {
                var info = getL14FromPortal(portal);
                cellId = info && info.cellId;
            } else if (pm.db && pm.db.portals && pm.db.portals[guid]) {
                cellId = pm.db.portals[guid].lastKnownS2CellL14 || null;
            }

            if (!cellId) {
                alert('Portal maintainer: L14 cell not available.');
                return;
            }

            if (!pm.isCellWatched(cellId)) {
                alert('Portal maintainer: this action is only allowed for watched L14 cells.');
                return;
            }

            // Optional safety confirm (single question)
            if (!confirm('Mark ALL dimensions as OK for ALL portals in this watched L14 cell?')) return;

            // Call your existing helper (from Step 1)
            pm.bulkMarkCellAllPortalsAllDimensionsOk(cellId, guid);

            // Refresh button enabled/disabled state after changes
            pm.updateSelectedPortalCheckboxes();
        });

        // ------------------------
        // DB I/O UI (Export + Import Replace)
        // ------------------------
        var dbIoRow = document.createElement('div');
        dbIoRow.style.marginTop = '6px';

        var exportBtn = document.createElement('button');
        exportBtn.type = 'button';
        exportBtn.textContent = 'Export DB';
        exportBtn.style.width = '100%';
        exportBtn.style.fontSize = '11px';
        exportBtn.style.padding = '2px 6px';

        var importBtn = document.createElement('button');
        importBtn.type = 'button';
        importBtn.textContent = 'Import DB (Replace)';
        importBtn.style.width = '100%';
        importBtn.style.fontSize = '11px';
        importBtn.style.padding = '2px 6px';
        importBtn.style.marginTop = '4px';

        // Hidden file input
        var importInput = document.createElement('input');
        importInput.type = 'file';
        importInput.accept = 'application/json,.json';
        importInput.style.display = 'none';

        exportBtn.addEventListener('click', function (e) {
            e.preventDefault();
            e.stopPropagation();
            pm.exportDbToFile();
        });

        importBtn.addEventListener('click', function (e) {
            e.preventDefault();
            e.stopPropagation();

            // Force export-before-import
            if (typeof pm.exportDbToFile === 'function') {
                pm.exportDbToFile();
            } else {
                alert('Portal maintainer: exportDbToFile not found.');
                return;
            }

            // Open picker (same click gesture)
            importInput.value = '';
            importInput.click();
        });

        importInput.addEventListener('change', function () {
            var file = importInput.files && importInput.files[0];
            if (!file) return;

            var reader = new FileReader();
            reader.onload = function () {
                var text = String(reader.result || '');
                pm.applyImportedDbReplace(text, file.name);
            };
            reader.onerror = function () {
                alert('Portal maintainer: failed to read file.');
            };
            reader.readAsText(file);
        });

        dbIoRow.appendChild(exportBtn);
        dbIoRow.appendChild(importBtn);
        dbIoRow.appendChild(importInput);
        body.appendChild(dbIoRow);



        var sidebar = document.getElementById('sidebar');
        if (sidebar && sidebar.firstChild) {
            sidebar.insertBefore(container, sidebar.firstChild);
        } else if (sidebar) {
            sidebar.appendChild(container);
        }

        console.log('Portal maintainer plugin: UI status element added');

        // Register IITC hooks
        if (window.addHook) {
            window.addHook('portalAdded', pm.onPortalAdded);

            // Selection / details
            window.addHook('portalSelected', pm.onPortalSelected);
            window.addHook('portalDetailsUpdated', pm.onPortalSelected);

            // Map data refresh: used for missing-portal detection
            if (pm.onMapDataRefreshEnd) {
                window.addHook('mapDataRefreshEnd', pm.onMapDataRefreshEnd);
            }

            console.log('Portal maintainer plugin: hooks portalAdded, portalSelected, portalDetailsUpdated & mapDataRefreshEnd registered');
        } else {
            console.warn('Portal maintainer plugin: addHook not available');
        }
    };

    var setup = pm.setup;

    // Standard IITC boot hook
    if (window.iitcLoaded) {
        setup();
    } else {
        if (!window.bootPlugins) window.bootPlugins = [];
        window.bootPlugins.push(setup);
    }
}

// Inject the plugin into the page context
var script = document.createElement('script');

// Pass basic metadata from Tampermonkey to IITC, if available
var info = {};
if (typeof GM_info !== 'undefined' && GM_info && GM_info.script) {
    info.script = {
        version: GM_info.script.version,
        name: GM_info.script.name,
        description: GM_info.script.description,
    };
}

script.appendChild(document.createTextNode('(' + wrapper + ')(' + JSON.stringify(info) + ');'));
(document.body || document.head || document.documentElement).appendChild(script);
