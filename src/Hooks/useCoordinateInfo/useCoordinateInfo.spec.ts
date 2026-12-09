import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import Logger from '@terrestris/base-util/dist/Logger';
import { getUid } from 'ol';
import OlFeature from 'ol/Feature';
import OlPoint from 'ol/geom/Point';
import OlImageLayer from 'ol/layer/Image';
import OlLayer from 'ol/layer/Layer';
import OlTileLayer from 'ol/layer/Tile';
import OlVectorLayer from 'ol/layer/Vector';
import OlVectorTileLayer from 'ol/layer/VectorTile';
import OlMap from 'ol/Map';
import OlMapBrowserEvent from 'ol/MapBrowserEvent';
import OlImageWMS from 'ol/source/ImageWMS';
import OlVectorSource from 'ol/source/Vector';
import OlWMTS from 'ol/source/WMTS';
import OlWMTSTileGrid from 'ol/tilegrid/WMTS';
import OlView from 'ol/View';

import useMap from '../useMap/useMap';
import { useCoordinateInfo, UseCoordinateInfoArgs } from './useCoordinateInfo';

jest.mock('../useMap/useMap');

describe('useCoordinateInfo', () => {

  const toReversedDescriptor = Object.getOwnPropertyDescriptor(Array.prototype, 'toReversed');
  const pointerEventDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'PointerEvent');

  beforeAll(() => {
    // The Jest DOM environment does not provide these browser APIs on all runtimes.
    if (!Array.prototype.toReversed) {
      Object.defineProperty(Array.prototype, 'toReversed', {
        configurable: true,
        value: function <T>(this: T[]) { return this.slice().reverse(); }
      });
    }
    if (typeof PointerEvent === 'undefined') {
      Object.defineProperty(globalThis, 'PointerEvent', {
        configurable: true,
        value: MouseEvent
      });
    }
  });

  afterAll(() => {
    if (toReversedDescriptor) {
      Object.defineProperty(Array.prototype, 'toReversed', toReversedDescriptor);
    } else {
      Reflect.deleteProperty(Array.prototype, 'toReversed');
    }
    if (pointerEventDescriptor) {
      Object.defineProperty(globalThis, 'PointerEvent', pointerEventDescriptor);
    } else {
      Reflect.deleteProperty(globalThis, 'PointerEvent');
    }
  });

  it.each([false, true])('preserves OpenLayers instances without traversing canvas proxies (drillDown: %s)',
    async drillDown => {
      const feature = new OlFeature(new OlPoint([0, 0]));
      feature.setId('companies.1');
      const source = new OlVectorSource({ features: [feature] });
      const layer = new OlVectorLayer({ source });
      const basemap = new OlVectorTileLayer();
      const recordCanvasWrite = jest.fn(() => true);
      const canvasContext = {};
      Object.defineProperty(canvasContext, Symbol.toStringTag, {
        value: 'CanvasRenderingContext2D',
        configurable: true
      });
      // Like OpenLayers' deferred canvas proxy, record property writes rather
      // than applying them. Lodash's type detection writes Symbol.toStringTag.
      basemap.set('canvasContext', new Proxy(canvasContext, {
        get: () => undefined,
        set: recordCanvasWrite
      }));
      const map = new OlMap({
        layers: [basemap, layer],
        view: new OlView({ center: [0, 0], zoom: 10 })
      });
      jest.mocked(useMap).mockReturnValue(map);
      jest.spyOn(map, 'getTargetElement').mockReturnValue(document.createElement('div'));
      jest.spyOn(map, 'getEventPixel').mockReturnValue([0, 0]);
      const onError = jest.fn();
      const onSuccess = jest.fn();
      const layerFilter = jest.fn(candidate => candidate === layer);
      const { result, unmount } = renderHook(() => useCoordinateInfo({
        active: true,
        drillDown,
        layerFilter,
        onError,
        onSuccess
      }));

      try {
        act(() => {
          const event = new OlMapBrowserEvent('click', map, new KeyboardEvent('keydown'));
          event.coordinate = [0, 0];
          map.dispatchEvent(event);
        });

        await waitFor(() => expect(result.current.features).toHaveLength(1));
        expect(result.current.features?.[0].layer).toBe(layer);
        expect(result.current.features?.[0].feature).toBe(feature);
        expect(result.current.features?.[0].featureType).toBe('companies');
        expect(recordCanvasWrite).not.toHaveBeenCalled();
        expect(onError).not.toHaveBeenCalled();
        expect(onSuccess).toHaveBeenCalledTimes(1);
        expect(result.current.loading).toBe(false);
      } finally {
        unmount();
        map.dispose();
        jest.restoreAllMocks();
      }
    });

  describe('general functionality', () => {
    let map: OlMap;
    let fetchMock: jest.Mock;
    const fetchDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'fetch');

    const createVectorLayer = (id: string, coordinate = [0, 0]) => {
      const feature = new OlFeature(new OlPoint(coordinate));
      feature.setId(id);
      return new OlVectorLayer({
        source: new OlVectorSource({ features: [feature] })
      });
    };

    const setup = (layers: OlLayer[], args: Partial<UseCoordinateInfoArgs> = {}) => {
      map = new OlMap({
        layers,
        view: new OlView({ center: [0, 0], zoom: 10 })
      });
      jest.mocked(useMap).mockReturnValue(map);
      jest.spyOn(map, 'getTargetElement').mockReturnValue(document.createElement('div'));
      jest.spyOn(map, 'getEventPixel').mockReturnValue([10, 20]);
      const options: UseCoordinateInfoArgs = {
        active: true,
        layerFilter: () => true,
        getInfoFormat: () => 'application/json',
        fetchOpts: {},
        onError: jest.fn(),
        onSuccess: jest.fn(),
        ...args
      };
      return renderHook((props: UseCoordinateInfoArgs) => useCoordinateInfo(props), {
        initialProps: options
      });
    };

    const click = (coordinate = [0, 0], type = 'click') => {
      const event = new OlMapBrowserEvent(type, map, new KeyboardEvent('keydown'));
      event.coordinate = coordinate;
      act(() => map.dispatchEvent(event));
      return event;
    };

    const createWmsLayer = () => {
      const layer = new OlImageLayer({
        source: new OlImageWMS({
          url: 'https://example.com/wms',
          params: { LAYERS: 'companies' }
        })
      });
      jest.spyOn(layer, 'getData').mockReturnValue(new Uint8ClampedArray([0, 0, 0, 255]));
      return layer;
    };

    const featureCollection = {
      type: 'FeatureCollection',
      features: [{
        type: 'Feature',
        id: 'companies.42',
        geometry: { type: 'Point', coordinates: [0, 0] },
        properties: { name: 'Example company' }
      }]
    };

    beforeEach(() => {
      fetchMock = jest.fn().mockResolvedValue({
        json: async () => featureCollection
      });
      Object.defineProperty(globalThis, 'fetch', {
        configurable: true,
        writable: true,
        value: fetchMock
      });
    });

    afterEach(() => {
      cleanup();
      map?.dispose();
      jest.restoreAllMocks();
      jest.mocked(useMap).mockReset();
      if (fetchDescriptor) {
        Object.defineProperty(globalThis, 'fetch', fetchDescriptor);
      } else {
        Reflect.deleteProperty(globalThis, 'fetch');
      }
    });

    it('returns idle state when no map is available', () => {
      jest.mocked(useMap).mockReturnValue(null);
      const { result } = renderHook(() => useCoordinateInfo({ active: true }));
      expect(result.current).toEqual({
        clickCoordinate: undefined,
        pixelCoordinate: undefined,
        features: undefined,
        loading: false
      });
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('ignores clicks while inactive and starts querying after activation', async () => {
      const layer = createVectorLayer('companies.1');
      const { result, rerender } = setup([layer], { active: false });
      click();
      expect(result.current.clickCoordinate).toBeUndefined();
      expect(result.current.features).toBeUndefined();

      rerender({ active: true });
      click();
      await waitFor(() => expect(result.current.features).toHaveLength(1));
    });

    it.each([false, true])('respects layer order and drillDown=%s', async drillDown => {
      const bottom = createVectorLayer('bottom.1');
      const top = createVectorLayer('top.1');
      const { result } = setup([bottom, top], { drillDown });
      click();
      await waitFor(() => expect(result.current.features).toHaveLength(drillDown ? 2 : 1));
      expect(result.current.features?.map(item => item.layer)).toEqual(drillDown ? [top, bottom] : [top]);
    });

    it('skips empty upper layers when drill-down is disabled', async () => {
      const bottom = createVectorLayer('bottom.1');
      const top = createVectorLayer('top.1', [100, 100]);
      const { result } = setup([bottom, top]);
      click();
      await waitFor(() => expect(result.current.features).toHaveLength(1));
      expect(result.current.features?.[0].layer).toBe(bottom);
    });

    it('excludes filtered layers from queries', async () => {
      const included = createVectorLayer('included.1');
      const excluded = createVectorLayer('excluded.1');
      const excludedQuery = jest.spyOn(excluded.getSource()!, 'getFeaturesAtCoordinate');
      const { result } = setup([included, excluded], {
        drillDown: true,
        layerFilter: layer => layer === included
      });
      click();
      await waitFor(() => expect(result.current.features).toHaveLength(1));
      expect(result.current.features?.[0].layer).toBe(included);
      expect(excludedQuery).not.toHaveBeenCalled();
    });

    it('copies click coordinates and replaces results on subsequent clicks', async () => {
      const layer = createVectorLayer('companies.1');
      const { result } = setup([layer]);
      const coordinate = [0, 0];
      click(coordinate);
      await waitFor(() => expect(result.current.features).toHaveLength(1));
      expect(result.current.clickCoordinate).toEqual(coordinate);
      expect(result.current.clickCoordinate).not.toBe(coordinate);

      click([100, 100]);
      await waitFor(() => expect(result.current.features).toEqual([]));
      expect(result.current.clickCoordinate).toEqual([100, 100]);
    });

    it('supports double-click querying and stops event propagation', async () => {
      const { result } = setup([createVectorLayer('companies.1')], { clickEvent: 'dblclick' });
      click();
      expect(result.current.clickCoordinate).toBeUndefined();
      const event = click([0, 0], 'dblclick');
      expect(event.propagationStopped).toBe(true);
      await waitFor(() => expect(result.current.features).toHaveLength(1));
    });

    it('does not register click queries when registerOnClick is false', () => {
      const { result } = setup([createVectorLayer('companies.1')], { registerOnClick: false });
      click();
      expect(result.current.clickCoordinate).toBeUndefined();
    });

    it('removes click listeners on unmount', () => {
      const { unmount } = setup([createVectorLayer('companies.1')]);
      expect(map.hasListener('click')).toBe(true);
      unmount();
      expect(map.hasListener('click')).toBe(false);
    });

    it.each(['callback', 'record'])('queries WMS with %s request options and parses GeoJSON', async mode => {
      const layer = createWmsLayer();
      const requestOptions = { headers: { 'X-Test': 'feature-info' } };
      const getRequestOptions = jest.fn((_candidate: OlLayer) => requestOptions);
      const fetchOpts = mode === 'callback'
        ? (candidate: OlLayer) => getRequestOptions(candidate)
        : { [getUid(layer)]: requestOptions };
      const { result } = setup([layer], { featureCount: 7, fetchOpts });
      click();
      await waitFor(() => expect(result.current.features).toHaveLength(1));
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, options] = fetchMock.mock.calls[0];
      const params = new URL(url).searchParams;
      expect(params.get('REQUEST')).toBe('GetFeatureInfo');
      expect(params.get('INFO_FORMAT')).toBe('application/json');
      expect(params.get('FEATURE_COUNT')).toBe('7');
      expect(options.headers).toEqual(requestOptions.headers);
      expect(options.signal.aborted).toBe(false);
      expect(result.current.features?.[0].feature.get('name')).toBe('Example company');
      expect(result.current.features?.[0].featureType).toBe('companies');
      expect(result.current.features?.[0].layer).toBe(layer);
      if (typeof fetchOpts === 'function') {
        expect(getRequestOptions).toHaveBeenCalledWith(layer);
      }
    });

    it('reports loading and resets the cursor after a WMS response', async () => {
      let resolveResponse!: (response: { json: () => Promise<typeof featureCollection> }) => void;
      fetchMock.mockReturnValue(new Promise(resolve => { resolveResponse = resolve; }));
      const { result } = setup([createWmsLayer()]);
      click();
      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
      expect(result.current.loading).toBe(true);
      expect(map.getTargetElement().style.cursor).toBe('wait');
      await act(async () => resolveResponse({ json: async () => featureCollection }));
      await waitFor(() => expect(result.current.loading).toBe(false));
      expect(result.current.features).toHaveLength(1);
      expect(map.getTargetElement().style.cursor).toBe('auto');
    });

    it('aborts pending WMS requests on unmount', async () => {
      fetchMock.mockReturnValue(new Promise(() => {}));
      const { unmount } = setup([createWmsLayer()]);
      click();
      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
      const signal: AbortSignal = fetchMock.mock.calls[0][1].signal;
      expect(signal.aborted).toBe(false);
      unmount();
      expect(signal.aborted).toBe(true);
    });

    it('constructs WMTS feature-info URLs from the tile grid and template', async () => {
      const layer = new OlTileLayer({
        source: new OlWMTS({
          url: 'https://example.com/tiles',
          layer: 'companies',
          matrixSet: 'test-grid',
          style: 'default',
          tileGrid: new OlWMTSTileGrid({
            origin: [0, 256],
            resolutions: [1],
            matrixIds: ['matrix-0'],
            tileSize: 256
          })
        })
      });
      layer.set('featureInfoTemplates', {
        'application/json': 'https://example.com/info/{style}/{TileMatrixSet}/{TileMatrix}/{TileCol}/{TileRow}/{I}/{J}'
      });
      const { result } = setup([layer]);
      click([10, 246]);
      await waitFor(() => expect(result.current.features).toHaveLength(1));
      expect(fetchMock.mock.calls[0][0]).toBe('https://example.com/info/default/test-grid/matrix-0/0/0/10/10');
      expect(result.current.features?.[0].layer).toBe(layer);
    });

    it('reports query errors and clears loading state', async () => {
      const layer = createVectorLayer('companies.1');
      const error = new Error('Feature lookup failed');
      jest.spyOn(layer.getSource()!, 'getFeaturesAtCoordinate').mockImplementation(() => { throw error; });
      jest.spyOn(Logger, 'error').mockImplementation(() => {});
      const onError = jest.fn();
      const onSuccess = jest.fn();
      const { result } = setup([layer], { onError, onSuccess });
      click();
      await waitFor(() => expect(onError).toHaveBeenCalledWith(error));
      expect(onSuccess).not.toHaveBeenCalled();
      await waitFor(() => expect(result.current.loading).toBe(false));
      expect(map.getTargetElement().style.cursor).toBe('auto');
    });
  });

});
