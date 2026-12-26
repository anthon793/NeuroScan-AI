import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  HiOutlineArrowPath,
  HiOutlineArrowTopRightOnSquare,
  HiOutlineClock,
  HiOutlineDocumentText,
  HiOutlinePhoto,
  HiOutlineTrash,
  HiOutlineUser,
} from 'react-icons/hi2';
import { scanService } from '../../api';
import type { ScanRecord, Visualization3DPayload } from '../../api/types';
import { useAuth } from '../../context/AuthContext';
import Modal from '../../components/ui/Modal';
import Brain3DModelViewer from '../../components/ui/Brain3DModelViewer';
import { showDeleteSuccessAlert } from '../../utils/alerts';

interface DerivedView {
  key: string;
  label: string;
  url: string;
}

const isMeaningfulExplanation = (value?: string | null): boolean => {
  const text = (value || '').trim();
  if (!text) return false;

  const normalized = text.toLowerCase();
  if (normalized.includes('gemini_api_key not configured')) return false;
  if (normalized.includes('clinical nlp interpretation unavailable')) return false;

  return true;
};

const ScanLogs: React.FC = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const { hasRole } = useAuth();
  const [logs, setLogs] = useState<ScanRecord[]>([]);
  const [logsLoading, setLogsLoading] = useState(false);
  const [logsError, setLogsError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [selectedScanIds, setSelectedScanIds] = useState<string[]>([]);
  const [deleteTarget, setDeleteTarget] = useState<ScanRecord | null>(null);
  const [bulkDeleteTargets, setBulkDeleteTargets] = useState<ScanRecord[]>([]);
  const [deletingScan, setDeletingScan] = useState(false);
  const [highlightedScanId, setHighlightedScanId] = useState<string | null>(null);
  const [previewScan, setPreviewScan] = useState<ScanRecord | null>(null);
  const [previewType, setPreviewType] = useState<'image' | 'pdf' | '3d' | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [reportAnnotatedDataUrl, setReportAnnotatedDataUrl] = useState<string | null>(null);
  const [reportExplanationDataUrl, setReportExplanationDataUrl] = useState<string | null>(null);
  const [reportDerivedViews, setReportDerivedViews] = useState<DerivedView[]>([]);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [visualization3d, setVisualization3d] = useState<Visualization3DPayload | null>(null);
  const [threeDDownloadUrl, setThreeDDownloadUrl] = useState<string | null>(null);
  const previewUrlRef = useRef<string | null>(null);
  const threeDDownloadUrlRef = useRef<string | null>(null);
  const scanRowRefs = useRef<Record<string, HTMLTableRowElement | null>>({});
  const visualizationCacheRef = useRef<Record<string, Visualization3DPayload>>({});
  const visualizationRequestRef = useRef<Record<string, Promise<Visualization3DPayload> | null>>({});
  const reportModelLabel = 'YOLOv8m + CBAM + Refinement Block';

  const loadLogs = useCallback(async () => {
    try {
      setLogsLoading(true);
      setLogsError(null);
      const params: any = {
        page,
        pageSize,
        sortBy: 'date',
        sortOrder: 'desc',
      };
      if (search) params.search = search;
      if (statusFilter && statusFilter !== 'all') params.status = statusFilter;
      const response = await scanService.list(params);
      // Remove duplicates by id
      const uniqueLogs = Object.values(
        response.items.reduce((acc, item) => {
          acc[item.id] = item;
          return acc;
        }, {} as Record<string, ScanRecord>)
      );
      setLogs(uniqueLogs);
      setSelectedScanIds((prev) => prev.filter((id) => uniqueLogs.some((scan) => scan.id === id)));
      setTotal(response.total);
      setTotalPages(response.totalPages);
    } catch {
      setLogsError('Unable to load scan logs right now.');
    } finally {
      setLogsLoading(false);
    }
  }, [page, pageSize, search, statusFilter]);

  useEffect(() => {
    loadLogs();
  }, [loadLogs]);

  useEffect(() => {
    const focusState = location.state as { focusScanId?: string; focusSource?: string } | null;
    const focusScanId = focusState?.focusScanId;
    if (!focusScanId || logsLoading) return;

    let cancelled = false;
    let clearHighlightTimer: number | null = null;

    const focusScan = async () => {
      let targetScan = logs.find((scan) => scan.id === focusScanId) || null;

      if (!targetScan) {
        try {
          targetScan = await scanService.getById(focusScanId);
          if (cancelled) return;
          setLogs((prev) => (
            prev.some((scan) => scan.id === targetScan!.id)
              ? prev
              : [targetScan!, ...prev]
          ));
        } catch {
          if (!cancelled) {
            setLogsError('Could not open the selected scan in Scan Logs.');
          }
          return;
        }
      }

      if (cancelled) return;

      setHighlightedScanId(focusScanId);
      window.setTimeout(() => {
        scanRowRefs.current[focusScanId]?.scrollIntoView({
          behavior: 'smooth',
          block: 'center',
        });
      }, 120);

      clearHighlightTimer = window.setTimeout(() => {
        setHighlightedScanId((current) => (current === focusScanId ? null : current));
      }, 5000);

      navigate(location.pathname, { replace: true, state: null });
    };

    void focusScan();

    return () => {
      cancelled = true;
      if (clearHighlightTimer !== null) {
        window.clearTimeout(clearHighlightTimer);
      }
    };
  }, [location.pathname, location.state, logs, logsLoading, navigate]);

  useEffect(() => {
    return () => {
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
      }
      if (threeDDownloadUrlRef.current) {
        URL.revokeObjectURL(threeDDownloadUrlRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (threeDDownloadUrlRef.current) {
      URL.revokeObjectURL(threeDDownloadUrlRef.current);
      threeDDownloadUrlRef.current = null;
    }

    if (previewType !== '3d' || !visualization3d) {
      setThreeDDownloadUrl(null);
      return;
    }

    try {
      const blob = new Blob([JSON.stringify(visualization3d, null, 2)], {
        type: 'application/json;charset=utf-8;',
      });
      const url = URL.createObjectURL(blob);
      threeDDownloadUrlRef.current = url;
      setThreeDDownloadUrl(url);
    } catch {
      setThreeDDownloadUrl(null);
    }

    return () => {
      if (threeDDownloadUrlRef.current) {
        URL.revokeObjectURL(threeDDownloadUrlRef.current);
        threeDDownloadUrlRef.current = null;
      }
    };
  }, [previewType, visualization3d]);

  const triggerBlobDownload = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const setNextPreviewUrl = (url: string) => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
    }
    previewUrlRef.current = url;
    setPreviewUrl(url);
  };

  const blobToDataUrl = (blob: Blob): Promise<string> => (
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Unable to read report asset'));
      reader.readAsDataURL(blob);
    })
  );

  const escapeHtml = (value: string): string => (
    value
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;')
  );

  const generateDerivedViews = useCallback(async (sourceUrl: string): Promise<DerivedView[]> => {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const next = new Image();
      next.onload = () => resolve(next);
      next.onerror = () => reject(new Error('Could not process image for derived views.'));
      next.src = sourceUrl;
    });

    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;
    if (!width || !height) return [];

    const baseCanvas = document.createElement('canvas');
    baseCanvas.width = width;
    baseCanvas.height = height;
    const baseCtx = baseCanvas.getContext('2d');
    if (!baseCtx) return [];

    baseCtx.drawImage(img, 0, 0, width, height);
    const baseImageData = baseCtx.getImageData(0, 0, width, height);
    const src = baseImageData.data;
    const pixelCount = width * height;
    const intensity = new Float32Array(pixelCount);

    let minI = Number.POSITIVE_INFINITY;
    let maxI = Number.NEGATIVE_INFINITY;

    for (let i = 0, p = 0; p < pixelCount; p += 1, i += 4) {
      const v = 0.299 * src[i] + 0.587 * src[i + 1] + 0.114 * src[i + 2];
      intensity[p] = v;
      if (v < minI) minI = v;
      if (v > maxI) maxI = v;
    }

    const range = Math.max(1, maxI - minI);
    const normalize = (v: number): number => (v - minI) / range;
    const clamp255 = (v: number) => Math.max(0, Math.min(255, Math.round(v)));

    const renderSingleChannel = (mapper: (index: number) => [number, number, number]) => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return '';

      const out = ctx.createImageData(width, height);
      for (let p = 0, i = 0; p < pixelCount; p += 1, i += 4) {
        const [r, g, b] = mapper(p);
        out.data[i] = r;
        out.data[i + 1] = g;
        out.data[i + 2] = b;
        out.data[i + 3] = 255;
      }
      ctx.putImageData(out, 0, 0);
      return canvas.toDataURL('image/png');
    };

    const contrastGray = renderSingleChannel((p) => {
      const n = normalize(intensity[p]);
      const gammaAdjusted = Math.pow(n, 0.78);
      const v = clamp255(gammaAdjusted * 255);
      return [v, v, v];
    });

    const edgeMap = renderSingleChannel((p) => {
      const x = p % width;
      const y = Math.floor(p / width);
      const idx = (xx: number, yy: number) => yy * width + xx;
      const left = intensity[idx(Math.max(0, x - 1), y)];
      const right = intensity[idx(Math.min(width - 1, x + 1), y)];
      const up = intensity[idx(x, Math.max(0, y - 1))];
      const down = intensity[idx(x, Math.min(height - 1, y + 1))];
      const gx = right - left;
      const gy = down - up;
      const mag = Math.min(255, Math.sqrt(gx * gx + gy * gy) * 1.2);
      const v = clamp255(mag);
      return [v, v, v];
    });

    const toHeatColor = (n: number): [number, number, number] => {
      const t = Math.max(0, Math.min(1, n));
      if (t < 0.25) return [0, clamp255((t / 0.25) * 255), 255];
      if (t < 0.5) return [0, 255, clamp255((1 - (t - 0.25) / 0.25) * 255)];
      if (t < 0.75) return [clamp255(((t - 0.5) / 0.25) * 255), 255, 0];
      return [255, clamp255((1 - (t - 0.75) / 0.25) * 255), 0];
    };

    const heatmap = renderSingleChannel((p) => toHeatColor(normalize(intensity[p])));

    const overlay = renderSingleChannel((p) => {
      const n = normalize(intensity[p]);
      const [hr, hg, hb] = toHeatColor(n);
      const base = clamp255(Math.pow(n, 0.9) * 255);
      const alpha = 0.42;
      const r = clamp255(base * (1 - alpha) + hr * alpha);
      const g = clamp255(base * (1 - alpha) + hg * alpha);
      const b = clamp255(base * (1 - alpha) + hb * alpha);
      return [r, g, b];
    });

    return [
      { key: 'contrast', label: 'A: Enhanced Contrast', url: contrastGray },
      { key: 'edge', label: 'B: Edge Map', url: edgeMap },
      { key: 'heatmap', label: 'C: Perfusion-like Heatmap', url: heatmap },
      { key: 'overlay', label: 'D: Heatmap Overlay', url: overlay },
    ];
  }, []);

  const buildClinicalReportHtml = (
    scan: ScanRecord,
    annotatedDataUrl: string | null,
    explanationDataUrl: string | null,
    derivedViews: DerivedView[],
  ) => {
    const now = new Date(scan.createdAt || scan.date || Date.now()).toLocaleString();
    const orientationValue = scan.orientation || 'axial';
    const orientationPct = confidenceToPercent(scan.orientationConfidence ?? 0).toFixed(1);
    const explanationText = (scan.nlpInterpretation || '').trim();
    const hasExplanationText = isMeaningfulExplanation(explanationText);
    const hasExplanationImage = Boolean(explanationDataUrl);

    return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>NeuroScan AI Clinical Report</title>
    <style>
      body { font-family: 'Segoe UI', Tahoma, sans-serif; color: #0f172a; margin: 18px; }
      .brand { background: #ffffff; border: 1px solid #dbe3ee; padding: 14px 16px; border-radius: 10px; }
      .brand h1 { margin: 0; font-size: 22px; color: #0f4c81; }
      .brand p { margin: 4px 0 0; font-size: 12px; color: #334155; }
      .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-top: 12px; }
      .card { border: 1px solid #dbe3ee; border-radius: 8px; background: #f8fafc; padding: 10px; }
      .label { font-size: 11px; color: #64748b; text-transform: uppercase; font-weight: 700; letter-spacing: .02em; }
      .value { font-size: 14px; color: #0f172a; font-weight: 600; margin-top: 4px; }
      table { width: 100%; border-collapse: collapse; margin-top: 12px; }
      th, td { text-align: left; padding: 8px; border-bottom: 1px solid #e2e8f0; font-size: 12px; }
      thead th { background: #eaf3fb; color: #0f4c81; font-weight: 700; }
      .section { margin-top: 12px; border: 1px solid #dbe3ee; border-radius: 8px; overflow: hidden; }
      .section h3 { margin: 0; padding: 8px 10px; background: #eaf3fb; color: #0f4c81; font-size: 12px; text-transform: uppercase; letter-spacing: .03em; }
      .image-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; padding: 10px; background: #fff; }
      .image-grid.single { grid-template-columns: 1fr; }
      .image-card { border: 1px solid #e2e8f0; border-radius: 8px; overflow: hidden; }
      .image-cap { padding: 6px 8px; font-size: 11px; background: #f8fafc; color: #334155; font-weight: 600; }
      .image-wrap { padding: 10px; background: #0b1220; text-align: center; min-height: 240px; display: flex; align-items: center; justify-content: center; }
      .image-wrap img { max-width: 100%; max-height: 280px; object-fit: contain; }
      .copy { padding: 12px; background: #fff; font-size: 14px; line-height: 1.7; }
      .derived-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; padding: 10px; background: #fff; }
      .derived-item { border: 1px solid #e2e8f0; border-radius: 8px; overflow: hidden; }
      .derived-cap { padding: 6px 8px; font-size: 11px; background: #f8fafc; color: #334155; font-weight: 600; }
      .derived-img { background: #0b1220; height: 150px; display: flex; align-items: center; justify-content: center; }
      .derived-img img { max-width: 100%; max-height: 100%; object-fit: contain; }
      @page { size: A4; margin: 10mm; }
      @media print { body { margin: 0; } }
    </style>
  </head>
  <body>
    <div class="brand">
      <h1>NeuroScan AI</h1>
      <p>Brain Tumor Detection - Single Scan Patient Report</p>
    </div>
    <div class="grid">
      <div class="card"><div class="label">Patient</div><div class="value">${escapeHtml(scan.patientName)} (${escapeHtml(scan.patientId || 'N/A')})</div></div>
      <div class="card"><div class="label">Report Timestamp</div><div class="value">${escapeHtml(now)}</div></div>
      <div class="card"><div class="label">Scan ID</div><div class="value">${escapeHtml(scan.id)}</div></div>
      <div class="card"><div class="label">Model</div><div class="value">${escapeHtml(reportModelLabel)}</div></div>
    </div>
    <table>
      <thead><tr><th>Metric</th><th>Value</th></tr></thead>
      <tbody>
        <tr><td>Overall Result</td><td>${scan.tumorDetected ? 'Tumor Detected' : 'No Tumor Detected'}</td></tr>
        <tr><td>Classification</td><td>${escapeHtml(scan.tumorType || 'None')}</td></tr>
        <tr><td>Confidence</td><td>${confidenceToPercent(scan.confidence).toFixed(1)}%</td></tr>
        <tr><td>Location</td><td>${escapeHtml(scan.location || 'N/A')}</td></tr>
        <tr><td>Orientation</td><td>${escapeHtml(orientationValue)}</td></tr>
        <tr><td>Orientation Confidence</td><td>${orientationPct}%</td></tr>
        <tr><td>Status</td><td>${escapeHtml(scan.status)}</td></tr>
      </tbody>
    </table>
    <div class="section">
      <h3>Visual Evidence</h3>
      <div class="image-grid${hasExplanationImage ? '' : ' single'}">
        <div class="image-card">
          <div class="image-cap">Annotated MRI</div>
          <div class="image-wrap">${annotatedDataUrl ? `<img src="${annotatedDataUrl}" alt="Annotated MRI" />` : '<span style="color:#cbd5e1;font-size:12px;">Annotated image unavailable.</span>'}</div>
        </div>
        ${hasExplanationImage ? `<div class="image-card">
          <div class="image-cap">Attribution Heatmap</div>
          <div class="image-wrap"><img src="${explanationDataUrl}" alt="Attribution Heatmap" /></div>
        </div>` : ''}
      </div>
    </div>
    ${hasExplanationText ? `<div class="section">
      <h3>Simple Explanation</h3>
      <div class="copy">${escapeHtml(explanationText).replace(/\n/g, '<br/>')}</div>
    </div>` : ''}
    <div class="section">
      <h3>Derived MRI Views</h3>
      <div class="derived-grid">
        ${derivedViews.length > 0 ? derivedViews.map((view) => `
          <div class="derived-item">
            <div class="derived-cap">${escapeHtml(view.label)}</div>
            <div class="derived-img"><img src="${view.url}" alt="${escapeHtml(view.label)}" /></div>
          </div>
        `).join('') : '<div style="padding:12px;font-size:12px;color:#64748b;">Derived views are unavailable for this scan.</div>'}
      </div>
    </div>
  </body>
</html>`;
  };

  const printHtmlInPage = (html: string) => {
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.setAttribute('aria-hidden', 'true');
    document.body.appendChild(iframe);

    const doc = iframe.contentDocument;
    if (!doc) {
      document.body.removeChild(iframe);
      return;
    }

    doc.open();
    doc.write(html);
    doc.close();

    iframe.onload = () => {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
      window.setTimeout(() => {
        if (document.body.contains(iframe)) {
          document.body.removeChild(iframe);
        }
      }, 1200);
    };
  };

  const loadPdfPreviewAssets = useCallback(async (scanId: string) => {
    const [annotatedDataUrl, explanationDataUrl] = await Promise.all([
      scanService.downloadAnnotated(scanId)
        .then(blobToDataUrl)
        .catch(() => null),
      scanService.downloadExplanationImage(scanId)
        .then(blobToDataUrl)
        .catch(() => null),
    ]);

    setReportAnnotatedDataUrl(annotatedDataUrl);
    setReportExplanationDataUrl(explanationDataUrl);
    if (annotatedDataUrl) {
      const derivedViews = await generateDerivedViews(annotatedDataUrl).catch(() => []);
      setReportDerivedViews(derivedViews);
      return { annotatedDataUrl, explanationDataUrl, derivedViews };
    }
    setReportDerivedViews([]);
    return { annotatedDataUrl, explanationDataUrl, derivedViews: [] };
  }, [generateDerivedViews]);

  const warm3DVisualization = useCallback(async (scan: ScanRecord): Promise<Visualization3DPayload | null> => {
    if (!scan.boundingBox) return null;

    const cachedPayload = visualizationCacheRef.current[scan.id];
    if (cachedPayload) return cachedPayload;

    const inflightRequest = visualizationRequestRef.current[scan.id];
    if (inflightRequest) {
      return inflightRequest.catch(() => null);
    }

    const request = scanService.generate3DVisualization({
      imageId: scan.id,
      boundingBox: scan.boundingBox,
    });

    visualizationRequestRef.current[scan.id] = request;

    try {
      const payload = await request;
      visualizationCacheRef.current[scan.id] = payload;
      return payload;
    } catch {
      return null;
    } finally {
      visualizationRequestRef.current[scan.id] = null;
    }
  }, []);

  const handlePreview = async (scan: ScanRecord, type: 'image' | 'pdf' | '3d') => {
    try {
      setPreviewLoading(true);
      setPreviewError(null);
      setPreviewScan(scan);
      setPreviewType(type);
      setVisualization3d(null);
      setReportAnnotatedDataUrl(null);
      setReportExplanationDataUrl(null);
      setReportDerivedViews([]);

      if (type === '3d') {
        const cachedPayload = await warm3DVisualization(scan);
        if (cachedPayload) {
          setVisualization3d(cachedPayload);
          setPreviewLoading(false);
        } else {
          throw new Error('3D reconstruction could not be prepared for this scan.');
        }

        void scanService.downloadAnnotated(scan.id)
          .then((imageBlob) => {
            setNextPreviewUrl(URL.createObjectURL(imageBlob));
          })
          .catch(() => {});
        return;
      }

      if (type === 'pdf') {
        await loadPdfPreviewAssets(scan.id);
        return;
      }

      const blob = await scanService.downloadAnnotated(scan.id);
      const objectUrl = URL.createObjectURL(blob);
      setNextPreviewUrl(objectUrl);
    } catch (error: unknown) {
      const apiDetail = typeof error === 'object' && error !== null
        ? (error as { response?: { data?: { detail?: string; message?: string } } }).response?.data
        : undefined;
      const detail = apiDetail?.detail || apiDetail?.message;
      const fallback = type === 'image'
        ? 'Unable to load annotated image.'
        : type === 'pdf'
          ? 'Unable to load PDF review.'
          : 'Unable to load 3D reconstruction.';
      setPreviewError(detail ? `${fallback} ${detail}` : fallback);
    } finally {
      setPreviewLoading(false);
    }
  };

  const closePreview = () => {
    setPreviewScan(null);
    setPreviewType(null);
    setPreviewError(null);
    setVisualization3d(null);
    setReportAnnotatedDataUrl(null);
    setReportExplanationDataUrl(null);
    setReportDerivedViews([]);
    setThreeDDownloadUrl(null);
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    if (threeDDownloadUrlRef.current) {
      URL.revokeObjectURL(threeDDownloadUrlRef.current);
      threeDDownloadUrlRef.current = null;
    }
    setPreviewUrl(null);
  };

  const handlePreviewDownload = async () => {
    if (!previewScan || !previewType) return;

    if (previewType === 'image') {
      const blob = await scanService.downloadAnnotated(previewScan.id);
      triggerBlobDownload(blob, `${previewScan.id}_annotated.jpg`);
      return;
    }

    if (previewType === 'pdf') {
      const annotatedDataUrl = reportAnnotatedDataUrl || (await scanService.downloadAnnotated(previewScan.id).then(blobToDataUrl).catch(() => null));
      const explanationDataUrl = reportExplanationDataUrl || (await scanService.downloadExplanationImage(previewScan.id).then(blobToDataUrl).catch(() => null));
      const derivedViews = reportDerivedViews.length > 0
        ? reportDerivedViews
        : (annotatedDataUrl ? await generateDerivedViews(annotatedDataUrl).catch(() => []) : []);
      printHtmlInPage(buildClinicalReportHtml(previewScan, annotatedDataUrl, explanationDataUrl, derivedViews));
      return;
    }

    if (previewType === '3d') {
      const payload = visualization3d || await warm3DVisualization(previewScan);
      if (!payload) {
        setPreviewError('Unable to prepare the 3D reconstruction export.');
        return;
      }

      const downloadUrl = threeDDownloadUrl || (() => {
        try {
          const blob = new Blob([JSON.stringify(payload, null, 2)], {
            type: 'application/json;charset=utf-8;',
          });
          const url = URL.createObjectURL(blob);
          threeDDownloadUrlRef.current = url;
          setThreeDDownloadUrl(url);
          return url;
        } catch {
          return null;
        }
      })();

      if (!downloadUrl) {
        setPreviewError('Unable to prepare the 3D reconstruction export.');
        return;
      }

      const anchor = document.createElement('a');
      anchor.href = downloadUrl;
      anchor.download = `${previewScan.id}_3d_reconstruction.json`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
    }
  };

  const handleDeleteScan = async () => {
    const targets = deleteTarget ? [deleteTarget] : bulkDeleteTargets;
    if (!targets.length) return;

    try {
      setDeletingScan(true);
      const { deletedIds, failedIds } = await scanService.deleteMany(targets.map((scan) => scan.id));
      setSelectedScanIds((prev) => prev.filter((id) => !deletedIds.includes(id)));
      setDeleteTarget(null);
      setBulkDeleteTargets([]);
      await loadLogs();
      if (deletedIds.length > 0) {
        await showDeleteSuccessAlert({
          title: deletedIds.length === 1 ? 'Scan Deleted' : 'Scans Deleted',
          text: deletedIds.length === 1
            ? 'The scan was deleted successfully.'
            : `${deletedIds.length} scans were deleted successfully.`,
        });
      }
      if (failedIds.length > 0) {
        setLogsError(`Deleted ${deletedIds.length} scan(s), but ${failedIds.length} could not be removed.`);
      }
    } catch {
      setLogsError('Could not delete this scan log.');
    } finally {
      setDeletingScan(false);
    }
  };

  const toggleSelectScan = (scanId: string) => {
    setSelectedScanIds((prev) => (
      prev.includes(scanId)
        ? prev.filter((id) => id !== scanId)
        : [...prev, scanId]
    ));
  };

  const toggleSelectAllVisibleScans = () => {
    if (!logs.length) return;
    const visibleIds = logs.map((scan) => scan.id);
    const allVisibleSelected = visibleIds.every((id) => selectedScanIds.includes(id));
    setSelectedScanIds((prev) => {
      if (allVisibleSelected) {
        return prev.filter((id) => !visibleIds.includes(id));
      }
      return Array.from(new Set([...prev, ...visibleIds]));
    });
  };

  const openBulkDeleteModal = () => {
    const targets = logs.filter((scan) => selectedScanIds.includes(scan.id));
    if (!targets.length) return;
    setBulkDeleteTargets(targets);
    setDeleteTarget(null);
  };

  const confidenceToPercent = (value: number): number => (value > 1 ? value : value * 100);
  const isReviewNeeded = (tumorType?: string | null): boolean => Boolean(tumorType?.includes('Review Needed'));

  const logBadgeClass = (statusValue: ScanRecord['status']) => {
    if (statusValue === 'completed') return 'bg-green-100 text-green-700';
    if (statusValue === 'processing') return 'bg-blue-100 text-blue-700';
    if (statusValue === 'pending') return 'bg-amber-100 text-amber-700';
    return 'bg-red-100 text-red-700';
  };

  return (
    <div className="space-y-5 sm:space-y-6 animate-fade-in">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Scan Logs</h1>
          <p className="text-gray-500 mt-1">Portal-wide history of uploaded MRI scans and detection results.</p>
        </div>
        <button
          type="button"
          onClick={loadLogs}
          className="inline-flex w-full sm:w-auto items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-gray-200 text-sm font-medium text-gray-700 hover:bg-gray-50 transition-colors"
        >
          <HiOutlineArrowPath className="w-4 h-4" />
          Refresh
        </button>
      </div>

      {logsError && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          {logsError}
        </div>
      )}

      {hasRole('super_admin') && (
        <div className="rounded-xl border border-gray-200 bg-white px-4 py-4 shadow-card">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm font-semibold text-gray-800">
              {selectedScanIds.length} scan{selectedScanIds.length === 1 ? '' : 's'} selected
            </p>
            <button
              type="button"
              onClick={openBulkDeleteModal}
              disabled={!selectedScanIds.length || deletingScan}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-red-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-red-700 disabled:opacity-50"
            >
              <HiOutlineTrash className="w-4 h-4" />
              Delete Selected
            </button>
          </div>
        </div>
      )}


      <div className="bg-white rounded-2xl border border-gray-200 shadow-card overflow-hidden">
        <div className="px-4 py-4 sm:px-6 border-b border-gray-100 flex flex-col xl:flex-row xl:items-center xl:justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-gray-900">Scan History</h3>
            <p className="text-sm text-gray-500 mt-0.5">Every scan that happened on the portal.</p>
          </div>
          <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2">
            <input
              type="text"
              placeholder="Search patient, scan ID, uploader..."
              className="w-full sm:w-auto sm:min-w-[220px] px-3 py-2 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-primary-200"
              value={search}
              onChange={e => { setSearch(e.target.value); setPage(1); }}
            />
            <select
              className="w-full sm:w-auto px-3 py-2 rounded-lg border border-gray-200 text-sm"
              value={statusFilter}
              onChange={e => { setStatusFilter(e.target.value); setPage(1); }}
            >
              <option value="all">All Statuses</option>
              <option value="completed">Completed</option>
              <option value="processing">Processing</option>
              <option value="pending">Pending</option>
              <option value="failed">Failed</option>
            </select>
            <div className="text-sm text-gray-500 sm:ml-auto">
              {logsLoading ? 'Loading...' : `${total} scan${total === 1 ? '' : 's'}`}
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="min-w-[860px] w-full">
            <thead>
              <tr className="border-b border-gray-100 bg-gray-50/60">
                {hasRole('super_admin') && (
                  <th className="px-6 py-3 text-left">
                    <input
                      type="checkbox"
                      checked={logs.length > 0 && logs.every((scan) => selectedScanIds.includes(scan.id))}
                      onChange={toggleSelectAllVisibleScans}
                      aria-label="Select all visible scans"
                    />
                  </th>
                )}
                <th className="text-left text-xs font-semibold text-gray-500 uppercase tracking-wider px-6 py-3">Patient</th>
                <th className="text-left text-xs font-semibold text-gray-500 uppercase tracking-wider px-6 py-3">Scan</th>
                <th className="text-left text-xs font-semibold text-gray-500 uppercase tracking-wider px-6 py-3">Status</th>
                <th className="text-left text-xs font-semibold text-gray-500 uppercase tracking-wider px-6 py-3">Result</th>
                <th className="text-left text-xs font-semibold text-gray-500 uppercase tracking-wider px-6 py-3">Confidence</th>
                <th className="text-right text-xs font-semibold text-gray-500 uppercase tracking-wider px-6 py-3">Actions</th>
              </tr>
            </thead>
              <tbody>
                {logs.map((scan) => (
                <tr
                  key={scan.id}
                  ref={(node) => {
                    scanRowRefs.current[scan.id] = node;
                  }}
                  className={`border-b border-gray-50 transition-colors align-top ${
                    highlightedScanId === scan.id
                      ? 'bg-primary-50/90 ring-2 ring-inset ring-primary-300'
                      : 'hover:bg-gray-50/60'
                  }`}
                >
                  {hasRole('super_admin') && (
                    <td className="px-6 py-4">
                      <input
                        type="checkbox"
                        checked={selectedScanIds.includes(scan.id)}
                        onChange={() => toggleSelectScan(scan.id)}
                        aria-label={`Select scan ${scan.id}`}
                      />
                    </td>
                  )}
                  <td className="px-6 py-4">
                    <div>
                      <p className="text-sm font-semibold text-gray-900">{scan.patientName}</p>
                      <p className="text-xs text-gray-400">{scan.patientId}</p>
                    </div>
                  </td>
                  <td className="px-6 py-4">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-medium text-gray-900">{scan.id}</p>
                        {highlightedScanId === scan.id && (
                          <span className="inline-flex items-center rounded-full bg-primary-600 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-white shadow-sm">
                            Opened From Patient Records
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-gray-400 flex items-center gap-1 mt-1">
                        <HiOutlineClock className="w-3.5 h-3.5" />
                        {scan.createdAt
                          ? new Date(scan.createdAt).toLocaleString()
                          : (scan.date || '')}
                      </p>
                    </div>
                  </td>
                  <td className="px-6 py-4">
                    <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold ${logBadgeClass(scan.status)}`}>
                      {scan.status}
                    </span>
                  </td>
                  <td className="px-6 py-4">
                    <div>
                      <p className="text-sm font-medium text-gray-900">
                        {scan.tumorDetected ? scan.tumorType || 'Tumor Detected' : 'No Tumor'}
                      </p>
                      {isReviewNeeded(scan.tumorType) && (
                        <p className="text-[11px] font-semibold text-amber-700 mt-1">Borderline case - radiologist review needed</p>
                      )}
                      <p className="text-xs text-gray-400 flex items-center gap-1 mt-1">
                        <HiOutlineUser className="w-3.5 h-3.5" />
                        {scan.uploadedBy}
                      </p>
                    </div>
                  </td>
                  <td className="px-6 py-4 text-sm font-semibold text-gray-900">
                    {confidenceToPercent(scan.confidence).toFixed(1)}%
                  </td>
                  <td className="px-6 py-4">
                    <div className={`ml-auto grid gap-1.5 ${hasRole('super_admin') ? 'w-[392px] grid-cols-4' : 'w-[294px] grid-cols-3'}`}>
                      <button
                        type="button"
                        onClick={() => void handlePreview(scan, 'image')}
                        className="inline-flex h-9 items-center justify-center gap-1 rounded-lg border border-gray-200 bg-white px-1.5 text-[10px] font-semibold text-gray-700 shadow-sm transition-colors hover:bg-gray-50"
                      >
                        <HiOutlinePhoto className="w-3.5 h-3.5" />
                        View Image
                      </button>
                      <button
                        type="button"
                        onClick={() => void handlePreview(scan, 'pdf')}
                        className="inline-flex h-9 items-center justify-center gap-1 rounded-lg border border-gray-200 bg-white px-1.5 text-[10px] font-semibold text-gray-700 shadow-sm transition-colors hover:bg-gray-50"
                      >
                        <HiOutlineArrowTopRightOnSquare className="w-3.5 h-3.5" />
                        View PDF
                      </button>
                      <button
                        type="button"
                        onClick={() => void handlePreview(scan, '3d')}
                        onMouseEnter={() => { void warm3DVisualization(scan); }}
                        onFocus={() => { void warm3DVisualization(scan); }}
                        className="inline-flex h-9 items-center justify-center gap-1 rounded-lg border border-primary-500 bg-primary-500 px-1.5 text-[10px] font-semibold text-white shadow-sm transition-colors hover:bg-primary-600"
                      >
                        3D View
                      </button>
                      {hasRole('super_admin') && (
                        <button
                          type="button"
                          onClick={() => {
                            setBulkDeleteTargets([]);
                            setDeleteTarget(scan);
                          }}
                          className="inline-flex h-9 items-center justify-center gap-1 rounded-lg border border-red-600 bg-red-600 px-1.5 text-[10px] font-semibold text-white shadow-sm transition-colors hover:bg-red-700"
                        >
                          <HiOutlineTrash className="w-3.5 h-3.5" />
                          Delete
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Pagination Controls */}
        <div className="flex flex-col gap-3 px-4 py-4 sm:px-6 border-t border-gray-100 bg-gray-50 md:flex-row md:items-center md:justify-between">
          <div className="text-xs text-gray-500 text-center md:text-left">
            Page {page} of {totalPages} ({total} total)
          </div>
          <div className="flex flex-wrap items-center justify-center md:justify-end gap-2">
            <button
              type="button"
              className="px-3 py-1.5 rounded-lg border border-gray-200 text-xs font-semibold text-gray-700 hover:bg-gray-100 disabled:opacity-50"
              disabled={page === 1}
              onClick={() => setPage(page - 1)}
            >
              Previous
            </button>
            <span className="text-xs text-gray-500">{page}</span>
            <button
              type="button"
              className="px-3 py-1.5 rounded-lg border border-gray-200 text-xs font-semibold text-gray-700 hover:bg-gray-100 disabled:opacity-50"
              disabled={page === totalPages}
              onClick={() => setPage(page + 1)}
            >
              Next
            </button>
            <select
              className="px-2 py-1 rounded border border-gray-200 text-xs"
              value={pageSize}
              onChange={e => { setPageSize(Number(e.target.value)); setPage(1); }}
            >
              {[10, 20, 50, 100].map(size => (
                <option key={size} value={size}>{size} / page</option>
              ))}
            </select>
          </div>
        </div>

        {!logsLoading && logs.length === 0 && (
          <div className="py-12 text-center">
            <HiOutlineDocumentText className="w-10 h-10 text-gray-300 mx-auto mb-3" />
            <p className="text-gray-500 text-sm">No scan logs found yet.</p>
          </div>
        )}
      </div>

      <Modal
        isOpen={!!deleteTarget || bulkDeleteTargets.length > 0}
        onClose={() => {
          setDeleteTarget(null);
          setBulkDeleteTargets([]);
        }}
        title={bulkDeleteTargets.length > 0 ? 'Delete Scan Logs' : 'Delete Scan Log'}
        maxWidth="md"
      >
        <div className="space-y-4">
          <p className="text-sm text-gray-600">
            This will permanently remove the selected scan log record{bulkDeleteTargets.length > 1 ? 's' : ''} from the database. The stored MRI file remains on disk unless removed separately.
          </p>
          {deleteTarget && (
            <div className="rounded-xl bg-gray-50 border border-gray-200 p-4 text-sm text-gray-700 space-y-1">
              <p><span className="font-semibold">Scan:</span> {deleteTarget.id}</p>
              <p><span className="font-semibold">Patient:</span> {deleteTarget.patientName}</p>
              <p><span className="font-semibold">Status:</span> {deleteTarget.status}</p>
            </div>
          )}
          {bulkDeleteTargets.length > 0 && (
            <div className="rounded-xl bg-gray-50 border border-gray-200 p-4 text-sm text-gray-700 space-y-2">
              <p><span className="font-semibold">Scans selected:</span> {bulkDeleteTargets.length}</p>
              <div className="max-h-40 overflow-y-auto space-y-1">
                {bulkDeleteTargets.slice(0, 6).map((scan) => (
                  <p key={scan.id}>
                    <span className="font-semibold">{scan.id}</span> - {scan.patientName}
                  </p>
                ))}
                {bulkDeleteTargets.length > 6 && (
                  <p className="text-xs text-gray-500">
                    And {bulkDeleteTargets.length - 6} more scan{bulkDeleteTargets.length - 6 === 1 ? '' : 's'}.
                  </p>
                )}
              </div>
            </div>
          )}
          <div className="flex flex-col-reverse gap-3 pt-2 sm:flex-row sm:items-center sm:justify-end">
            <button
              type="button"
              onClick={() => {
                setDeleteTarget(null);
                setBulkDeleteTargets([]);
              }}
              className="w-full sm:w-auto px-4 py-2 rounded-xl border border-gray-200 text-sm font-semibold text-gray-700 hover:bg-gray-50 transition-colors"
              disabled={deletingScan}
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleDeleteScan}
              disabled={deletingScan}
              className="w-full sm:w-auto px-4 py-2 rounded-xl bg-red-600 text-white text-sm font-semibold hover:bg-red-700 transition-colors disabled:opacity-60"
            >
              {deletingScan ? 'Deleting...' : bulkDeleteTargets.length > 0 ? 'Delete Selected Scans' : 'Delete Scan'}
            </button>
          </div>
        </div>
      </Modal>

      <Modal
        isOpen={!!previewScan && !!previewType}
        onClose={closePreview}
        title={previewType === 'image' ? 'Annotated MRI Preview' : previewType === 'pdf' ? 'NeuroScan AI Patient Report Preview' : '3D Reconstruction'}
        maxWidth="5xl"
      >
        <div className="space-y-4">
          <div className="rounded-xl border border-gray-200 bg-white overflow-hidden min-h-[60vh] sm:min-h-[72vh]">
            {previewLoading && (
              <div className="h-[60vh] sm:h-[72vh] flex items-center justify-center text-sm text-gray-500">
                Loading preview...
              </div>
            )}

            {!previewLoading && previewError && (
              <div className="h-[60vh] sm:h-[72vh] flex items-center justify-center px-4 text-center text-sm text-red-600">
                {previewError}
              </div>
            )}

            {!previewLoading && !previewError && previewType === 'image' && previewUrl && (
              <div className="h-[60vh] sm:h-[72vh] bg-gray-900 flex items-center justify-center">
                <img src={previewUrl} alt="Annotated MRI" className="max-h-full max-w-full object-contain" />
              </div>
            )}

            {!previewLoading && !previewError && previewType === 'pdf' && previewScan && (
                <div className="h-[60vh] sm:h-[72vh] overflow-auto bg-white">
                <div className="max-w-5xl mx-auto p-3 sm:p-6 space-y-4">
                  {(() => {
                    const hasExplanationImage = Boolean(reportExplanationDataUrl);
                    const hasExplanationText = isMeaningfulExplanation(previewScan.nlpInterpretation);
                    return (
                  <div className="rounded-xl overflow-hidden border border-gray-200">
                    <div className="px-5 py-4 bg-gradient-to-r from-primary-700 to-cyan-600 text-white">
                      <h3 className="text-xl font-bold text-blue-100">NeuroScan AI</h3>
                      <p className="text-xs text-cyan-100 mt-1">Brain Tumor Detection - Single Scan Patient Report</p>
                    </div>
                    <div className="p-5 bg-white space-y-4">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div className="rounded-lg border border-gray-200 bg-gray-50 px-3 py-2">
                          <p className="text-[11px] text-gray-500 font-semibold uppercase">Patient</p>
                          <p className="text-sm font-semibold text-gray-900 mt-1">{previewScan.patientName}</p>
                          <p className="text-xs text-gray-500">{previewScan.patientId}</p>
                        </div>
                        <div className="rounded-lg border border-gray-200 bg-gray-50 px-3 py-2">
                          <p className="text-[11px] text-gray-500 font-semibold uppercase">Scan</p>
                          <p className="text-sm font-semibold text-gray-900 mt-1">{previewScan.id}</p>
                          <p className="text-xs text-gray-500">{previewScan.createdAt ? new Date(previewScan.createdAt).toLocaleString() : previewScan.date}</p>
                        </div>
                      </div>
                      <div className="rounded-lg border border-gray-200 bg-gray-50 px-3 py-2">
                        <p className="text-[11px] text-gray-500 font-semibold uppercase">Model</p>
                        <p className="text-sm font-semibold text-gray-900 mt-1">{reportModelLabel}</p>
                      </div>
                      <div className="overflow-x-auto">
                        <table className="min-w-full text-xs">
                          <thead className="bg-blue-50 border-y border-blue-100">
                            <tr className="text-left text-blue-800">
                              <th className="px-3 py-2 font-semibold">Metric</th>
                              <th className="px-3 py-2 font-semibold">Value</th>
                            </tr>
                          </thead>
                          <tbody>
                            <tr className="border-b border-gray-100"><td className="px-3 py-2">Result</td><td className="px-3 py-2 font-semibold">{previewScan.tumorDetected ? 'Tumor Detected' : 'No Tumor Detected'}</td></tr>
                            <tr className="border-b border-gray-100"><td className="px-3 py-2">Classification</td><td className="px-3 py-2">{previewScan.tumorType || 'None'}</td></tr>
                            <tr className="border-b border-gray-100"><td className="px-3 py-2">Confidence</td><td className="px-3 py-2">{confidenceToPercent(previewScan.confidence).toFixed(1)}%</td></tr>
                            <tr className="border-b border-gray-100"><td className="px-3 py-2">Location</td><td className="px-3 py-2">{previewScan.location || 'N/A'}</td></tr>
                            <tr className="border-b border-gray-100"><td className="px-3 py-2">Orientation</td><td className="px-3 py-2 capitalize">{previewScan.orientation || 'axial'}</td></tr>
                            <tr className="border-b border-gray-100"><td className="px-3 py-2">Orientation Confidence</td><td className="px-3 py-2">{confidenceToPercent(previewScan.orientationConfidence ?? 0).toFixed(1)}%</td></tr>
                            <tr><td className="px-3 py-2">Status</td><td className="px-3 py-2 capitalize">{previewScan.status}</td></tr>
                          </tbody>
                        </table>
                      </div>
                      {isReviewNeeded(previewScan.tumorType) && (
                        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2">
                          <p className="text-xs font-semibold uppercase tracking-wide text-amber-800">Review Needed</p>
                          <p className="text-sm text-amber-900 mt-1">
                            This result was flagged as borderline by the model and should be confirmed carefully by a radiologist.
                          </p>
                        </div>
                      )}

                      <div className="rounded-lg border border-gray-200 overflow-hidden">
                        <div className="px-3 py-2 bg-blue-50 border-b border-blue-100">
                          <p className="text-xs font-semibold text-blue-800 uppercase tracking-wide">Visual Evidence</p>
                        </div>
                        <div className={`p-3 grid grid-cols-1 ${hasExplanationImage ? 'sm:grid-cols-2' : ''} gap-3 bg-white`}>
                          <div className="rounded-lg border border-gray-200 overflow-hidden">
                            <div className="px-2 py-1 bg-gray-50 text-[11px] font-semibold text-gray-700">Annotated MRI</div>
                            <div className="bg-black min-h-[180px] flex items-center justify-center p-2">
                              {reportAnnotatedDataUrl ? (
                                <img src={reportAnnotatedDataUrl} alt="Annotated MRI" className="max-h-[320px] max-w-full object-contain" />
                              ) : (
                                <p className="text-xs text-gray-300">Annotated image unavailable.</p>
                              )}
                            </div>
                          </div>
                          {hasExplanationImage && (
                            <div className="rounded-lg border border-gray-200 overflow-hidden">
                              <div className="px-2 py-1 bg-gray-50 text-[11px] font-semibold text-gray-700">Attribution Heatmap</div>
                              <div className="bg-black min-h-[180px] flex items-center justify-center p-2">
                                <img src={reportExplanationDataUrl!} alt="Attribution Heatmap" className="max-h-[320px] max-w-full object-contain" />
                              </div>
                            </div>
                          )}
                        </div>
                      </div>

                      {hasExplanationText && (
                        <div className="rounded-lg border border-gray-200 overflow-hidden">
                          <div className="px-3 py-2 bg-blue-50 border-b border-blue-100">
                            <p className="text-xs font-semibold text-blue-800 uppercase tracking-wide">Simple Explanation</p>
                          </div>
                          <div className="p-4 bg-white text-sm text-gray-800 leading-relaxed font-medium whitespace-pre-wrap">
                            {previewScan.nlpInterpretation}
                          </div>
                        </div>
                      )}

                      <div className="rounded-lg border border-gray-200 overflow-hidden">
                        <div className="px-3 py-2 bg-blue-50 border-b border-blue-100">
                          <p className="text-xs font-semibold text-blue-800 uppercase tracking-wide">Derived MRI Views</p>
                        </div>
                        <div className="p-3 grid grid-cols-1 sm:grid-cols-2 gap-3 bg-white">
                          {reportDerivedViews.length === 0 ? (
                            <p className="text-xs text-gray-500">Derived views are unavailable for this scan.</p>
                          ) : (
                            reportDerivedViews.map((view) => (
                              <div key={view.key} className="rounded-lg border border-gray-200 overflow-hidden">
                                <div className="px-2 py-1 bg-gray-50 text-[11px] font-semibold text-gray-700">{view.label}</div>
                                <div className="bg-black h-32 flex items-center justify-center">
                                  <img src={view.url} alt={view.label} className="max-h-full max-w-full object-contain" />
                                </div>
                              </div>
                            ))
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                    );
                  })()}
                </div>
              </div>
            )}

            {!previewLoading && !previewError && previewType === '3d' && (
              visualization3d ? (
                <div className="h-[60vh] sm:h-[72vh] overflow-auto">
                  <Brain3DModelViewer
                    visualization={visualization3d}
                    imageUrl={previewUrl}
                    tumorType={previewScan?.tumorType}
                  />
                </div>
              ) : (
                <div className="h-[60vh] sm:h-[72vh] flex items-center justify-center text-sm text-gray-500">
                  3D reconstruction not available.
                </div>
              )
            )}
          </div>

          <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-end">
            <button
              type="button"
              onClick={closePreview}
              className="w-full sm:w-auto px-4 py-2 rounded-xl border border-gray-200 text-sm font-semibold text-gray-700 hover:bg-gray-50 transition-colors"
            >
              Close
            </button>
            <button
              type="button"
              onClick={() => void handlePreviewDownload()}
              className="w-full sm:w-auto px-4 py-2 rounded-xl bg-primary-600 text-sm font-semibold text-white hover:bg-primary-700 transition-colors"
            >
              {previewType === 'pdf'
                ? 'Download Report'
                : previewType === '3d'
                  ? 'Download 3D Data'
                  : 'Download'}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
};

export default ScanLogs;
