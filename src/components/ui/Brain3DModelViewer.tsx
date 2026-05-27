import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { Visualization3DPayload } from '../../api/types';
import 'vtk.js/Sources/Rendering/Profiles/Geometry';

interface Brain3DModelViewerProps {
  visualization: Visualization3DPayload | null;
  imageUrl?: string | null;
  tumorType?: string | null;
}

interface Mesh {
  vertices: number[][];
  faces: number[][];
}

const normalizeMesh = (mesh: Mesh): Mesh => {
  if (!mesh.vertices.length) return mesh;
  const center = [0, 0, 0];
  for (const v of mesh.vertices) {
    center[0] += v[0];
    center[1] += v[1];
    center[2] += v[2];
  }
  center[0] /= mesh.vertices.length;
  center[1] /= mesh.vertices.length;
  center[2] /= mesh.vertices.length;

  let maxAbs = 1e-6;
  const centered = mesh.vertices.map((v) => {
    const p: [number, number, number] = [v[0] - center[0], v[1] - center[1], v[2] - center[2]];
    maxAbs = Math.max(maxAbs, Math.abs(p[0]), Math.abs(p[1]), Math.abs(p[2]));
    return p;
  });

  return {
    vertices: centered.map((v) => [v[0] / maxAbs, v[1] / maxAbs, v[2] / maxAbs]),
    faces: mesh.faces,
  };
};

const Brain3DModelViewer: React.FC<Brain3DModelViewerProps> = ({
  visualization,
  imageUrl,
  tumorType,
}) => {
  const vtkRef = useRef<HTMLDivElement | null>(null);
  const brainActorRef = useRef<any | null>(null);
  const tumorActorRef = useRef<any | null>(null);
  const renderWindowRef = useRef<any | null>(null);
  const rendererRef = useRef<any | null>(null);
  const initialCameraRef = useRef<{
    position: [number, number, number];
    focalPoint: [number, number, number];
    viewUp: [number, number, number];
    bounds: [number, number, number, number, number, number];
  } | null>(null);
  const [vtkStatus, setVtkStatus] = useState<'idle' | 'loading' | 'ready' | 'failed'>('idle');
  const [vtkError, setVtkError] = useState<string | null>(null);
  const [brainOpacity, setBrainOpacity] = useState(0.98);
  const [tumorOpacity, setTumorOpacity] = useState(0.8);
  const [showBrain, setShowBrain] = useState(true);
  const [showTumor, setShowTumor] = useState(true);
  const [brainRenderSource, setBrainRenderSource] = useState<'GLB' | 'Backend Mesh'>('Backend Mesh');

  const getTumorVisual = (type?: string | null): { label: string; color: [number, number, number] } => {
    const key = (type || '').trim().toLowerCase();
    if (key.includes('glioma')) {
      return { label: 'Glioma', color: [0.86, 0.20, 0.19] };
    }
    if (key.includes('meningioma')) {
      return { label: 'Meningioma', color: [0.95, 0.56, 0.14] };
    }
    if (key.includes('pituitary')) {
      return { label: 'Pituitary', color: [0.18, 0.62, 0.92] };
    }
    return { label: type || 'Unknown', color: [0.92, 0.20, 0.14] };
  };

  const tumorVisual = useMemo(() => getTumorVisual(tumorType), [tumorType]);

  const brainModel = useMemo(() => (
    visualization?.brainModel ?? visualization?.brain_model ?? null
  ), [visualization]);

  const tumorMesh = useMemo(() => (
    visualization?.tumorMesh ?? visualization?.tumor_mesh ?? null
  ), [visualization]);

  const hasTumorMesh = useMemo(
    () => Boolean(tumorMesh && tumorMesh.vertices && tumorMesh.vertices.length > 0),
    [tumorMesh]
  );

  const handleResetCamera = () => {
    const renderer = rendererRef.current;
    const renderWindow = renderWindowRef.current;
    const initialCamera = initialCameraRef.current;
    if (!renderer || !renderWindow || !initialCamera) return;

    const camera = renderer.getActiveCamera();
    camera.setPosition(...initialCamera.position);
    camera.setFocalPoint(...initialCamera.focalPoint);
    camera.setViewUp(...initialCamera.viewUp);
    renderer.resetCameraClippingRange(initialCamera.bounds);
    renderWindow.render();
  };

  useEffect(() => {
    if (!hasTumorMesh) {
      setShowTumor(false);
    }
  }, [hasTumorMesh]);

  /**
   * Convert flat vertices/faces arrays to VTK PolyData
   */
  const meshToPolyData = async (
    mesh: Mesh,
    vtkPolyData: any,
    vtkPoints: any,
    vtkCellArray: any
  ): Promise<any> => {
    const points = vtkPoints.newInstance({ numberOfComponents: 3 });
    const cellArray = vtkCellArray.newInstance({ numberOfComponents: 3 });

    // Add vertices
    const flatVertices = mesh.vertices.flat();
    points.setData(new Float32Array(flatVertices), 3);

    // Add faces (triangles)
    const faceCells = mesh.faces.map((face: number[]) => [3, ...face]).flat();
    cellArray.setData(new Uint32Array(faceCells));

    const polyData = vtkPolyData.newInstance();
    polyData.setPoints(points);
    polyData.setPolys(cellArray);

    return polyData;
  };

  useEffect(() => {
    let genericWindow: any = null;
    let unmounted = false;
    let renderWindow: any = null;
    let resizeObserver: ResizeObserver | null = null;

    const run = async () => {
      if (!vtkRef.current || !brainModel) return;
      setVtkStatus('loading');
      setVtkError(null);

      try {
        // Dynamic imports
        const vtkGenericRenderWindowModule = await import(
          'vtk.js/Sources/Rendering/Misc/GenericRenderWindow'
        );
        const vtkMapperModule = await import('vtk.js/Sources/Rendering/Core/Mapper');
        const vtkActorModule = await import('vtk.js/Sources/Rendering/Core/Actor');
        const vtkPolyDataModule = await import('vtk.js/Sources/Common/DataModel/PolyData');
        const vtkPointsModule = await import('vtk.js/Sources/Common/Core/Points');
        const vtkCellArrayModule = await import('vtk.js/Sources/Common/Core/CellArray');
        const vtkPolyDataNormalsModule = await import('vtk.js/Sources/Filters/Core/PolyDataNormals');
        const gltfLoaderModule = await import('three/examples/jsm/loaders/GLTFLoader.js');
        const vtkInteractorStyleModule = await import(
          'vtk.js/Sources/Interaction/Style/InteractorStyleTrackballCamera'
        );

        if (unmounted) return;

        const vtkGenericRenderWindow = vtkGenericRenderWindowModule.default;
        const vtkMapper = vtkMapperModule.default;
        const vtkActor = vtkActorModule.default;
        const vtkPolyData = vtkPolyDataModule.default;
        const vtkPoints = vtkPointsModule.default;
        const vtkCellArray = vtkCellArrayModule.default;
        const vtkPolyDataNormals = vtkPolyDataNormalsModule.default;
        const GLTFLoader = gltfLoaderModule.GLTFLoader;
        const vtkInteractorStyleTrackballCamera =
          vtkInteractorStyleModule.default;

        const withNormals = (polyData: any) => {
          const normals = vtkPolyDataNormals.newInstance({
            splitting: false,
            consistency: true,
            autoOrientNormals: true,
            featureAngle: 120,
          });
          normals.setInputData(polyData);
          normals.update();
          return normals.getOutputData();
        };

        // Create render window
        genericWindow = vtkGenericRenderWindow.newInstance({
          background: [0.09, 0.10, 0.12],
        });

        genericWindow.setContainer(vtkRef.current);
        genericWindow.resize();

        renderWindow = genericWindow.getRenderWindow();
        renderWindowRef.current = renderWindow;
        const renderer = genericWindow.getRenderer();
        rendererRef.current = renderer;
        const interactor = genericWindow.getInteractor();

        // Set up trackball camera interaction
        const style = vtkInteractorStyleTrackballCamera.newInstance();
        interactor.setInteractorStyle(style);

        // Use GLB brain model as primary source.
        let brainPolyData: any = null;
        let usedGlbSource = false;
        try {
          const glbUrl = '/models/brain.glb';
          const head = await fetch(glbUrl, { method: 'GET', cache: 'no-cache' });
          if (head.ok) {
            const loader = new GLTFLoader();
            const gltf = await loader.loadAsync(glbUrl);
            const mergedVertices: number[][] = [];
            const mergedFaces: number[][] = [];
            let vertexOffset = 0;

            gltf.scene.updateMatrixWorld(true);
            gltf.scene.traverse((obj: any) => {
              if (!obj?.isMesh || !obj?.geometry) return;

              const mesh = obj as any;
              const geom = mesh.geometry.clone();
              geom.applyMatrix4(mesh.matrixWorld);

              const pos = geom.getAttribute?.('position');
              const idx = geom.getIndex?.();
              if (!pos || pos.count < 3) return;

              const vertices: number[][] = [];
              for (let i = 0; i < pos.count; i++) {
                vertices.push([pos.getX(i), pos.getY(i), pos.getZ(i)]);
              }

              const faces: number[][] = [];
              if (idx && idx.count >= 3) {
                for (let i = 0; i < idx.count - 2; i += 3) {
                  faces.push([idx.getX(i), idx.getX(i + 1), idx.getX(i + 2)]);
                }
              } else {
                for (let i = 0; i < pos.count - 2; i += 3) {
                  faces.push([i, i + 1, i + 2]);
                }
              }

              // Ignore tiny fragments/noise pieces.
              if (faces.length < 300 || vertices.length < 300) return;

              for (const v of vertices) {
                mergedVertices.push(v);
              }
              for (const f of faces) {
                mergedFaces.push([
                  f[0] + vertexOffset,
                  f[1] + vertexOffset,
                  f[2] + vertexOffset,
                ]);
              }
              vertexOffset += vertices.length;
            });

            if (mergedFaces.length > 0 && mergedVertices.length > 0) {
              const glbMesh = normalizeMesh({
                vertices: mergedVertices,
                faces: mergedFaces,
              });
              brainPolyData = await meshToPolyData(
                glbMesh,
                vtkPolyData,
                vtkPoints,
                vtkCellArray
              );
              usedGlbSource = true;
            }
          }
        } catch {
          brainPolyData = null;
        }

        // Fallback: backend mesh if GLB cannot be loaded.
        if (!brainPolyData) {
          const brainMesh: Mesh = {
            vertices: brainModel.vertices || [],
            faces: brainModel.faces || [],
          };
          if (!brainMesh.vertices.length || !brainMesh.faces.length) {
            throw new Error('Brain model is empty.');
          }
          brainPolyData = await meshToPolyData(
            brainMesh,
            vtkPolyData,
            vtkPoints,
            vtkCellArray
          );
          usedGlbSource = false;
        }

        setBrainRenderSource(usedGlbSource ? 'GLB' : 'Backend Mesh');

        brainPolyData = withNormals(brainPolyData);

        const brainMapper = vtkMapper.newInstance();
        brainMapper.setInputData(brainPolyData);

        const brainActor = vtkActor.newInstance();
        brainActor.setMapper(brainMapper);
        brainActor.getProperty().setColor(0.63, 0.64, 0.66); // Matte gray like reference
        brainActor.getProperty().setOpacity(brainOpacity);
        brainActor.getProperty().setAmbient(0.30);
        brainActor.getProperty().setDiffuse(0.72);
        brainActor.getProperty().setSpecular(0.08);
        brainActor.getProperty().setSpecularPower(10.0);
        brainActor.getProperty().setInterpolationToPhong();
        brainActor.getProperty().setBackfaceCulling(false);
        brainActor.getProperty().setFrontfaceCulling(false);
        brainActor.setVisibility(showBrain);
        brainActorRef.current = brainActor;

        renderer.addActor(brainActor);

        // Tumor mesh (if available)
        if (tumorMesh && tumorMesh.vertices.length > 0) {
          const tumorMeshData: Mesh = {
            vertices: tumorMesh.vertices || [],
            faces: tumorMesh.faces || [],
          };

          let tumorPolyData = await meshToPolyData(
            tumorMeshData,
            vtkPolyData,
            vtkPoints,
            vtkCellArray
          );
          tumorPolyData = withNormals(tumorPolyData);

          const tumorMapper = vtkMapper.newInstance();
          tumorMapper.setInputData(tumorPolyData);

          const tumorActor = vtkActor.newInstance();
          tumorActor.setMapper(tumorMapper);
          tumorActor.getProperty().setColor(...tumorVisual.color);
          tumorActor.getProperty().setOpacity(tumorOpacity);
          tumorActor.getProperty().setAmbient(0.16);
          tumorActor.getProperty().setDiffuse(0.88);
          tumorActor.getProperty().setSpecular(0.45);
          tumorActor.getProperty().setSpecularPower(28.0);
          tumorActor.getProperty().setEdgeVisibility(true);
          tumorActor.getProperty().setEdgeColor(0.15, 0.05, 0.05);
          tumorActor.getProperty().setLineWidth(1.0);
          tumorActor.getProperty().setInterpolationToPhong();
          tumorActor.setVisibility(showTumor);
          tumorActorRef.current = tumorActor;

          renderer.addActor(tumorActor);
        }

        // Fit camera around brain bounds for a stable, centered first view.
        const bounds = brainActor.getBounds();
        const cx = (bounds[0] + bounds[1]) * 0.5;
        const cy = (bounds[2] + bounds[3]) * 0.5;
        const cz = (bounds[4] + bounds[5]) * 0.5;
        const xSize = bounds[1] - bounds[0];
        const ySize = bounds[3] - bounds[2];
        const zSize = bounds[5] - bounds[4];
        const radius = Math.max(xSize, ySize, zSize) * 0.65;

        renderer.resetCamera(bounds);
        const camera = renderer.getActiveCamera();
        camera.setFocalPoint(cx, cy, cz);
        // Use a stable frontal full-brain viewpoint by default.
        camera.setPosition(cx, cy, cz + radius * 2.6);
        camera.setViewUp(0, 1, 0);
        renderer.resetCameraClippingRange(bounds);
        initialCameraRef.current = {
          position: [cx, cy, cz + radius * 2.6],
          focalPoint: [cx, cy, cz],
          viewUp: [0, 1, 0],
          bounds: [bounds[0], bounds[1], bounds[2], bounds[3], bounds[4], bounds[5]],
        };

        if (vtkRef.current && typeof ResizeObserver !== 'undefined') {
          resizeObserver = new ResizeObserver(() => {
            if (!unmounted && genericWindow && renderWindowRef.current) {
              genericWindow.resize();
              renderWindowRef.current.render();
            }
          });
          resizeObserver.observe(vtkRef.current);
        }

        renderWindow.render();

        setVtkStatus('ready');
      } catch (error) {
        const msg = error instanceof Error ? error.message : 'Unknown error';
        setVtkError(msg);
        setVtkStatus('failed');
        console.error('VTK initialization error:', error);
      }
    };

    run();

    return () => {
      unmounted = true;
      if (genericWindow) {
        genericWindow.delete();
      }
      if (resizeObserver) {
        resizeObserver.disconnect();
      }
      brainActorRef.current = null;
      tumorActorRef.current = null;
      renderWindowRef.current = null;
      rendererRef.current = null;
      initialCameraRef.current = null;
    };
  }, [brainModel, tumorMesh, tumorVisual]);

  // Update actor visibility and opacity without recreating scene
  useEffect(() => {
    if (brainActorRef.current) {
      brainActorRef.current.getProperty().setOpacity(brainOpacity);
      brainActorRef.current.setVisibility(showBrain);
    }
    if (tumorActorRef.current) {
      tumorActorRef.current.getProperty().setOpacity(tumorOpacity);
      tumorActorRef.current.setVisibility(showTumor);
    }
    if (renderWindowRef.current) {
      renderWindowRef.current.render();
    }
  }, [brainOpacity, tumorOpacity, showBrain, showTumor]);

  return (
    <div className="w-full h-full flex flex-col gap-3">
      <div className="flex-1 min-h-[56vh] bg-gray-900 rounded-lg overflow-hidden relative" ref={vtkRef}>
        {vtkStatus === 'ready' && (
          <div className="absolute top-3 left-3 z-20 rounded-md bg-black/65 px-3 py-2 text-xs text-white shadow-lg">
            <p className="font-semibold">Tumor: {hasTumorMesh ? tumorVisual.label : 'None detected'}</p>
            <p className="text-gray-200">Brain Source: {brainRenderSource}</p>
          </div>
        )}

        {vtkStatus === 'loading' && (
          <div className="absolute inset-0 flex items-center justify-center bg-black bg-opacity-50">
            <div className="text-white text-center">
              <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-white mx-auto mb-2" />
              <p>Loading 3D brain model...</p>
            </div>
          </div>
        )}

        {vtkStatus === 'failed' && vtkError && (
          <div className="absolute inset-0 flex items-center justify-center bg-red-900 bg-opacity-75">
            <div className="text-white text-center max-w-md">
              <p className="font-bold mb-2">Rendering Error</p>
              <p className="text-sm">{vtkError}</p>
            </div>
          </div>
        )}
      </div>

      {/* Warning banner */}
      {(visualization?.clinicalValid === false || visualization?.clinical_valid === false) && visualization?.warning && (
        <div className="bg-yellow-100 border-l-4 border-yellow-500 p-3 mt-3">
          <p className="text-yellow-700 text-sm font-semibold">⚠ Non-Clinical Visualization</p>
          <p className="text-yellow-600 text-xs">{visualization.warning}</p>
        </div>
      )}

      {/* Controls */}
      {vtkStatus === 'ready' && (
        <div className="border-t border-gray-200 p-4 space-y-3 bg-gray-50">
          <div className="grid grid-cols-2 gap-3">
            <label className="flex items-center space-x-2 cursor-pointer">
              <input
                type="checkbox"
                checked={showBrain}
                onChange={(e) => setShowBrain(e.target.checked)}
                className="rounded"
              />
              <span className="text-sm font-medium">Show Brain</span>
            </label>

            <label className="flex items-center space-x-2 cursor-pointer">
              <input
                type="checkbox"
                checked={showTumor}
                onChange={(e) => setShowTumor(e.target.checked)}
                className="rounded"
                disabled={!hasTumorMesh}
              />
              <span className={`text-sm font-medium ${!hasTumorMesh ? 'text-gray-400' : ''}`}>
                {hasTumorMesh ? 'Show Tumor' : 'No Tumor Detected'}
              </span>
            </label>
          </div>

          <div>
            <button
              type="button"
              onClick={handleResetCamera}
              className="inline-flex items-center rounded-md bg-gray-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-gray-700"
            >
              Reset Camera
            </button>
          </div>

          {hasTumorMesh && (
          <div className="rounded-lg border border-gray-200 bg-white p-3">
            <p className="text-xs font-semibold text-gray-700 mb-2">Tumor Color Code</p>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2 text-xs text-gray-700">
              <div className="flex items-center gap-2">
                <span className="inline-block w-3 h-3 rounded-full" style={{ backgroundColor: '#db3430' }} />
                Glioma
              </div>
              <div className="flex items-center gap-2">
                <span className="inline-block w-3 h-3 rounded-full" style={{ backgroundColor: '#f28f24' }} />
                Meningioma
              </div>
              <div className="flex items-center gap-2">
                <span className="inline-block w-3 h-3 rounded-full" style={{ backgroundColor: '#2e9eea' }} />
                Pituitary
              </div>
            </div>
            <p className="text-xs text-gray-500 mt-2">Current tumor type: <span className="font-semibold text-gray-700">{tumorVisual.label}</span></p>
          </div>
          )}

          <div>
            <label className="text-sm font-medium block mb-2">Brain Opacity</label>
            <input
              type="range"
              min="0"
              max="1"
              step="0.1"
              value={brainOpacity}
              onChange={(e) => setBrainOpacity(parseFloat(e.target.value))}
              className="w-full"
            />
            <span className="text-xs text-gray-600">{(brainOpacity * 100).toFixed(0)}%</span>
          </div>

          {hasTumorMesh && (
          <div>
            <label className="text-sm font-medium block mb-2">Tumor Opacity</label>
            <input
              type="range"
              min="0"
              max="1"
              step="0.1"
              value={tumorOpacity}
              onChange={(e) => setTumorOpacity(parseFloat(e.target.value))}
              className="w-full"
            />
            <span className="text-xs text-gray-600">{(tumorOpacity * 100).toFixed(0)}%</span>
          </div>
          )}

          {visualization?.processing_time_ms && (
            <p className="text-xs text-gray-600 mt-2">
              Processing time: {visualization.processing_time_ms}ms
            </p>
          )}
        </div>
      )}
    </div>
  );
};

export default Brain3DModelViewer;
