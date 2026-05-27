import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { Visualization3DPayload } from '../../api/types';
import 'vtk.js/Sources/Rendering/Profiles/Geometry';

interface Brain3DViewerProps {
  visualization: Visualization3DPayload | null;
  imageUrl?: string | null;
}

const Brain3DViewer: React.FC<Brain3DViewerProps> = ({ visualization, imageUrl }) => {
  const vtkRef = useRef<HTMLDivElement | null>(null);
  const imageRef = useRef<HTMLDivElement | null>(null);
  const [itkStatus, setItkStatus] = useState<'idle' | 'ready' | 'failed'>('idle');
  const [vtkStatus, setVtkStatus] = useState<'idle' | 'ready' | 'failed'>('idle');
  const [vtkError, setVtkError] = useState<string | null>(null);
  const [imageFallback, setImageFallback] = useState(false);
  const [opacity, setOpacity] = useState(0.8);
  const [sliceIndex, setSliceIndex] = useState(0);
  const [showTumor, setShowTumor] = useState(true);
  const [showTemplateBrain, setShowTemplateBrain] = useState(true);

  const previewSlices = visualization?.previewSlices ?? [];
  const orientationLabel = useMemo(() => 'axial', []);

  useEffect(() => {
    setSliceIndex(0);
  }, [visualization?.scanId]);

  useEffect(() => {
    let genericWindow: any = null;
    let unmounted = false;
    let tumorActor: any = null;

    const run = async () => {
      if (!vtkRef.current || !visualization) return;
      setVtkStatus('idle');
      setVtkError(null);
      try {
        const vtkGenericRenderWindowModule = await import('vtk.js/Sources/Rendering/Misc/GenericRenderWindow');
        const vtkMapperModule = await import('vtk.js/Sources/Rendering/Core/Mapper');
        const vtkActorModule = await import('vtk.js/Sources/Rendering/Core/Actor');
        const vtkPolyDataModule = await import('vtk.js/Sources/Common/DataModel/PolyData');
        const vtkPointsModule = await import('vtk.js/Sources/Common/Core/Points');
        const vtkCellArrayModule = await import('vtk.js/Sources/Common/Core/CellArray');
        const vtkInteractorStyleTrackballCameraModule = await import('vtk.js/Sources/Interaction/Style/InteractorStyleTrackballCamera');

        const vtkGenericRenderWindow = vtkGenericRenderWindowModule.default;
        const vtkMapper = vtkMapperModule.default;
        const vtkActor = vtkActorModule.default;
        const vtkPolyData = vtkPolyDataModule.default;
        const vtkPoints = vtkPointsModule.default;
        const vtkCellArray = vtkCellArrayModule.default;
        const vtkInteractorStyleTrackballCamera = vtkInteractorStyleTrackballCameraModule.default;

        if (unmounted || !vtkRef.current) return;

        const vertices = visualization.mesh?.vertices ?? [];
        const faces = visualization.mesh?.faces ?? [];
        if (!vertices.length || !faces.length) {
          throw new Error('Segmentation completed, but no tumor mesh was generated.');
        }

        genericWindow = vtkGenericRenderWindow.newInstance();
        genericWindow.setContainer(vtkRef.current);
        genericWindow.resize();
        const renderer = genericWindow.getRenderer();
        const renderWindow = genericWindow.getRenderWindow();
        const interactor = renderWindow.getInteractor();
        if (interactor) {
          interactor.setInteractorStyle(vtkInteractorStyleTrackballCamera.newInstance());
        }

        const points = vtkPoints.newInstance();
        const pointsData = new Float32Array(vertices.length * 3);
        vertices.forEach((vertex, idx) => {
          pointsData[idx * 3] = Number(vertex[0]);
          pointsData[idx * 3 + 1] = Number(vertex[1]);
          pointsData[idx * 3 + 2] = Number(vertex[2]);
        });
        points.setData(pointsData, 3);

        const polys = vtkCellArray.newInstance();
        const faceData = new Uint32Array(faces.length * 4);
        faces.forEach((face, idx) => {
          faceData[idx * 4] = 3;
          faceData[idx * 4 + 1] = Number(face[0]);
          faceData[idx * 4 + 2] = Number(face[1]);
          faceData[idx * 4 + 3] = Number(face[2]);
        });
        polys.setData(faceData);

        const tumorPolyData = vtkPolyData.newInstance();
        tumorPolyData.setPoints(points);
        tumorPolyData.setPolys(polys);

        const tumorMapper = vtkMapper.newInstance();
        tumorMapper.setInputData(tumorPolyData);
        tumorActor = vtkActor.newInstance();
        tumorActor.setMapper(tumorMapper);
        tumorActor.getProperty().setColor(0.92, 0.27, 0.27);
        tumorActor.getProperty().setOpacity(showTumor ? opacity : 0);
        renderer.addActor(tumorActor);

        if (showTemplateBrain) {
          const bounds = tumorPolyData.getBounds();
          const cx = (bounds[0] + bounds[1]) / 2;
          const cy = (bounds[2] + bounds[3]) / 2;
          const cz = (bounds[4] + bounds[5]) / 2;
          const rx = Math.max((bounds[1] - bounds[0]) * 2.8, 20);
          const ry = Math.max((bounds[3] - bounds[2]) * 2.8, 24);
          const rz = Math.max((bounds[5] - bounds[4]) * 2.6, 20);

          const vtkSphereSourceModule = await import('vtk.js/Sources/Filters/Sources/SphereSource');
          const vtkSphereSource = vtkSphereSourceModule.default;
          const shellSource = vtkSphereSource.newInstance({ radius: 1, thetaResolution: 34, phiResolution: 34 });
          const shellMapper = vtkMapper.newInstance();
          shellMapper.setInputConnection(shellSource.getOutputPort());
          const shellActor = vtkActor.newInstance();
          shellActor.setMapper(shellMapper);
          shellActor.setScale(rx, ry, rz);
          shellActor.setPosition(cx, cy, cz);
          shellActor.getProperty().setColor(0.62, 0.77, 0.99);
          shellActor.getProperty().setOpacity(0.16);
          renderer.addActor(shellActor);
        }
        renderer.setBackground(0.05, 0.09, 0.16);
        renderer.resetCamera();
        renderWindow.render();
        setVtkStatus('ready');
      } catch (err) {
        if (!unmounted) {
          setVtkStatus('failed');
          setVtkError(err instanceof Error ? err.message : 'Unable to initialize VTK renderer.');
        }
      }
    };
    run();

    return () => {
      unmounted = true;
      if (genericWindow) genericWindow.delete();
    };
  }, [visualization, opacity]);

  useEffect(() => {
    let cancelled = false;
    const loadImage = async () => {
      if (!imageRef.current || !imageUrl) return;
      setImageFallback(false);
      try {
        const cornerstoneCore = (await import('cornerstone-core')).default;
        const webLoader = (await import('cornerstone-web-image-loader')).default;
        webLoader.external.cornerstone = cornerstoneCore;
        const target = imageRef.current;
        cornerstoneCore.enable(target);
        const image = await cornerstoneCore.loadImage(`web:${imageUrl}`);
        if (!cancelled) cornerstoneCore.displayImage(target, image);
      } catch {
        if (!cancelled) setImageFallback(true);
      }
      try {
        await import('itk-wasm');
        if (!cancelled) setItkStatus('ready');
      } catch {
        if (!cancelled) setItkStatus('failed');
      }
    };
    loadImage();
    return () => {
      cancelled = true;
    };
  }, [imageUrl]);

  const selectedPreviewSlice = previewSlices.length > 0
    ? `data:image/png;base64,${previewSlices[Math.max(0, Math.min(sliceIndex, previewSlices.length - 1))]}`
    : null;

  return (
    <div className="space-y-2">
      <div className="text-xs text-gray-500">
        Segmentation 3D pipeline. Orientation: {orientationLabel}. ITK: {itkStatus}. Model: {visualization?.segmentationModel ?? 'n/a'}.
        {' '}Mode: {visualization?.mode ?? 'volumetric-3d'}
      </div>
      {visualization?.clinicalValid === false && visualization.warning && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          {visualization.warning}
        </div>
      )}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-xs text-gray-600">
        <div className="rounded-lg border border-gray-200 px-3 py-2 bg-gray-50">
          Tumor voxels: <span className="font-semibold">{visualization?.tumorVoxelCount ?? 0}</span>
          {' | '}Confidence: <span className="font-semibold">{((visualization?.segmentationConfidence ?? 0) * 100).toFixed(1)}%</span>
          {' | '}Cache: <span className="font-semibold">{visualization?.cached ? 'hit' : 'fresh'}</span>
        </div>
        <div className="rounded-lg border border-gray-200 px-3 py-2 bg-gray-50">
          Processing: <span className="font-semibold">{visualization?.processingTimeMs ?? 0} ms</span>
          {' | '}Mesh vertices: <span className="font-semibold">{visualization?.mesh?.vertices?.length ?? 0}</span>
          {' | '}Faces: <span className="font-semibold">{visualization?.mesh?.faces?.length ?? 0}</span>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-4 rounded-lg border border-gray-200 px-3 py-2 bg-white">
        <label className="text-xs text-gray-700 flex items-center gap-2">
          Tumor Opacity
          <input
            type="range"
            min={0.15}
            max={1}
            step={0.05}
            value={opacity}
            onChange={(event) => setOpacity(Number(event.target.value))}
            className="w-40"
          />
          <span className="text-gray-500">{Math.round(opacity * 100)}%</span>
        </label>
        <label className="text-xs text-gray-700 flex items-center gap-2">
          Slice
          <input
            type="range"
            min={0}
            max={Math.max(0, previewSlices.length - 1)}
            step={1}
            value={Math.min(sliceIndex, Math.max(0, previewSlices.length - 1))}
            onChange={(event) => setSliceIndex(Number(event.target.value))}
            disabled={previewSlices.length <= 1}
            className="w-40"
          />
          <span className="text-gray-500">{previewSlices.length > 0 ? sliceIndex + 1 : 0}/{previewSlices.length}</span>
        </label>
        <label className="text-xs text-gray-700 inline-flex items-center gap-2">
          <input
            type="checkbox"
            checked={showTumor}
            onChange={(event) => setShowTumor(event.target.checked)}
          />
          Show Tumor
        </label>
        <label className="text-xs text-gray-700 inline-flex items-center gap-2">
          <input
            type="checkbox"
            checked={showTemplateBrain}
            onChange={(event) => setShowTemplateBrain(event.target.checked)}
          />
          Show Brain Context
        </label>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <div className="rounded-xl border border-gray-200 overflow-hidden bg-black h-[420px] relative">
          <div ref={imageRef} className="w-full h-full" />
          {selectedPreviewSlice && (
            <img
              src={selectedPreviewSlice}
              alt="Segmented slice preview"
              className="absolute inset-0 w-full h-full object-contain opacity-95 pointer-events-none"
            />
          )}
          {imageUrl ? (
            <img
              src={imageUrl}
              alt="Scan slice fallback"
              className={`absolute inset-0 w-full h-full object-contain pointer-events-none ${imageFallback ? 'opacity-100' : 'opacity-0'}`}
            />
          ) : null}
        </div>
        <div className="relative w-full h-[420px] rounded-xl overflow-hidden border border-gray-200 bg-slate-950/95">
          <div ref={vtkRef} className="w-full h-full" />
          {vtkStatus === 'failed' && (
            <div className="absolute inset-0 flex items-center justify-center px-6 text-center text-xs text-red-200 bg-slate-900/90">
              <span>{vtkError ?? '3D renderer failed to initialize.'}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default Brain3DViewer;
