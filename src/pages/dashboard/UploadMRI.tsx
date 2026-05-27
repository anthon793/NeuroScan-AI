import React, { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import {
  HiOutlineArrowUpTray,
  HiOutlinePhoto,
  HiOutlineXMark,
  HiOutlinePlay,
  HiOutlineArrowDownTray,
  HiOutlineCheckCircle,
  HiOutlineExclamationTriangle,
  HiOutlineArrowPath,
  HiOutlineDocumentArrowUp,
  HiOutlineMagnifyingGlassPlus,
} from 'react-icons/hi2';
import { patientService, scanService } from '../../api';
import type { PatientRecord, ScanOrientation, Visualization3DPayload } from '../../api/types';
import Modal from '../../components/ui/Modal';
import Brain3DModelViewer from '../../components/ui/Brain3DModelViewer';

type DetectionStatus = 'idle' | 'uploading' | 'detecting' | 'complete';

interface DetectionResult {
  tumorDetected: boolean;
  tumorType: string;
  confidence: number;
  location: string;
  processingTime: string;
  backendProcessingTime?: string;
  boundingBox: { x: number; y: number; w: number; h: number };
  imageSize?: { width: number; height: number };
  reviewRecommended?: boolean;
  topPredictions?: Array<{
    tumorType: string;
    confidence: number;
    boundingBox: { x: number; y: number; width: number; height: number };
  }>;
  orientation?: ScanOrientation;
  orientationConfidence?: number;
  orientationCertain?: boolean;
  predictedOrientation?: ScanOrientation;
  predictedOrientationConfidence?: number;
  predictedOrientationCertain?: boolean;
  orientationReviewed?: boolean;
  orientationReviewedBy?: string | null;
  orientationReviewedAt?: string | null;
  orientationWasCorrected?: boolean;
  nlpInterpretation?: string;
  explanationImageUrl?: string;
  explanationSummary?: Record<string, unknown> | null;
}

interface ImageSize {
  width: number;
  height: number;
}

interface DerivedView {
  key: string;
  label: string;
  url: string;
}

interface ScanPatientSummary {
  id: string;
  name: string;
}

interface ClientBrainScanValidationResult {
  valid: boolean;
  reason?: string;
}

const clampUnit = (value: number): number => Math.max(0, Math.min(1, value));
const clampPercent = (value: number): number => Math.max(0, Math.min(100, value));
const toOverlayBox = (
  box: DetectionResult['boundingBox'],
  imageSize?: ImageSize | null,
): { left: number; top: number; width: number; height: number } => {
  const looksLikePercent = (
    box.x >= 0 &&
    box.y >= 0 &&
    box.w >= 0 &&
    box.h >= 0 &&
    box.x <= 100 &&
    box.y <= 100 &&
    box.w <= 100 &&
    box.h <= 100 &&
    box.x + box.w <= 100 &&
    box.y + box.h <= 100
  );

  const left = imageSize?.width && !looksLikePercent ? (box.x / imageSize.width) * 100 : box.x;
  const top = imageSize?.height && !looksLikePercent ? (box.y / imageSize.height) * 100 : box.y;
  const width = imageSize?.width && !looksLikePercent ? (box.w / imageSize.width) * 100 : box.w;
  const height = imageSize?.height && !looksLikePercent ? (box.h / imageSize.height) * 100 : box.h;

  const clampedLeft = clampPercent(left);
  const clampedTop = clampPercent(top);
  return {
    left: clampedLeft,
    top: clampedTop,
    width: Math.max(0, Math.min(clampPercent(width), 100 - clampedLeft)),
    height: Math.max(0, Math.min(clampPercent(height), 100 - clampedTop)),
  };
};
const regionMean = (
  mask: Uint8Array,
  imageWidth: number,
  imageHeight: number,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
): number => {
  if (maxX <= minX || maxY <= minY) return 0;

  let count = 0;
  let area = 0;
  const clampedMinX = Math.max(0, minX);
  const clampedMaxX = Math.min(imageWidth, maxX);
  const clampedMinY = Math.max(0, minY);
  const clampedMaxY = Math.max(Math.min(maxY, imageHeight), clampedMinY);

  for (let y = clampedMinY; y < clampedMaxY; y += 1) {
    for (let x = clampedMinX; x < clampedMaxX; x += 1) {
      area += 1;
      count += mask[y * imageWidth + x];
    }
  }

  return area ? count / area : 0;
};
const formatProcessingTime = (milliseconds: number): string => `${(milliseconds / 1000).toFixed(2)}s`;
const isMeaningfulExplanation = (value?: string | null): boolean => {
  const text = (value || '').trim();
  if (!text) return false;

  const normalized = text.toLowerCase();
  if (normalized.includes('gemini_api_key not configured')) return false;
  if (normalized.includes('clinical nlp interpretation unavailable')) return false;

  return true;
};
const hasAsyncArtifacts = (payload: {
  nlpInterpretation?: string;
  explanationImageUrl?: string;
  explanationSummary?: Record<string, unknown> | null;
}): boolean => (
  Boolean(payload.explanationImageUrl) ||
  Boolean(payload.explanationSummary) ||
  isMeaningfulExplanation(payload.nlpInterpretation)
);

const loadImageFromFile = (file: File): Promise<HTMLImageElement> => (
  new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Unable to read image.'));
    };
    image.src = objectUrl;
  })
);

const validateBrainScanClient = async (file: File): Promise<ClientBrainScanValidationResult> => {
  try {
    const image = await loadImageFromFile(file);
    const width = image.naturalWidth || image.width;
    const height = image.naturalHeight || image.height;

    if (!width || !height || Math.min(width, height) < 64) {
      return {
        valid: false,
        reason: 'This image is too small or unclear to look like a brain MRI scan.',
      };
    }

    const maxSide = 256;
    const scale = Math.min(1, maxSide / Math.max(width, height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext('2d', { willReadFrequently: true });

    if (!ctx) {
      return { valid: true };
    }

    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const pixelCount = canvas.width * canvas.height;
    const gray = new Float32Array(pixelCount);
    let minGray = Infinity;
    let maxGray = -Infinity;
    let sumRgSq = 0;
    let sumYbSq = 0;
    let sumRg = 0;
    let sumYb = 0;

    for (let p = 0, i = 0; p < pixelCount; p += 1, i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const value = 0.299 * r + 0.587 * g + 0.114 * b;
      gray[p] = value;
      minGray = Math.min(minGray, value);
      maxGray = Math.max(maxGray, value);

      const rg = r - g;
      const yb = 0.5 * (r + g) - b;
      sumRgSq += rg * rg;
      sumYbSq += yb * yb;
      sumRg += rg;
      sumYb += yb;
    }

    const varianceRg = sumRgSq / pixelCount - (sumRg / pixelCount) ** 2;
    const varianceYb = sumYbSq / pixelCount - (sumYb / pixelCount) ** 2;
    const colorfulness = (
      Math.sqrt(Math.max(0, varianceRg) + Math.max(0, varianceYb)) +
      0.3 * Math.sqrt((sumRg / pixelCount) ** 2 + (sumYb / pixelCount) ** 2)
    ) / 255;

    if (colorfulness > 0.24) {
      return {
        valid: false,
        reason: 'This looks like a normal photo or colorful image, not a brain MRI scan.',
      };
    }

    const grayRange = Math.max(1, maxGray - minGray);
    const normalized = new Float32Array(pixelCount);
    for (let p = 0; p < pixelCount; p += 1) {
      normalized[p] = (gray[p] - minGray) / grayRange;
    }

    const sorted = Array.from(normalized).sort((a, b) => a - b);
    const thresholdIndex = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.72));
    const threshold = Math.max(sorted[thresholdIndex] * 0.68, 0.14);

    const mask = new Uint8Array(pixelCount);
    let maskCount = 0;
    let minX = canvas.width;
    let maxX = -1;
    let minY = canvas.height;
    let maxY = -1;

    for (let p = 0; p < pixelCount; p += 1) {
      if (normalized[p] > threshold) {
        mask[p] = 1;
        maskCount += 1;
        const x = p % canvas.width;
        const y = Math.floor(p / canvas.width);
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
        minY = Math.min(minY, y);
        maxY = Math.max(maxY, y);
      }
    }

    const maskRatio = maskCount / pixelCount;
    if (!maskCount || maxX < minX || maxY < minY) {
      return {
        valid: false,
        reason: 'This image does not contain enough MRI-like brain structure.',
      };
    }

    const cropWidth = maxX - minX + 1;
    const cropHeight = maxY - minY + 1;
    const bboxAreaRatio = (cropWidth * cropHeight) / pixelCount;

    let symmetryDiffSum = 0;
    let symmetrySamples = 0;
    const evenWidth = Math.floor(cropWidth / 2) * 2;
    if (evenWidth >= 8) {
      const halfWidth = evenWidth / 2;
      for (let y = minY; y <= maxY; y += 1) {
        for (let offset = 0; offset < halfWidth; offset += 1) {
          const leftIndex = y * canvas.width + (minX + offset);
          const rightIndex = y * canvas.width + (minX + evenWidth - 1 - offset);
          symmetryDiffSum += Math.abs(normalized[leftIndex] - normalized[rightIndex]);
          symmetrySamples += 1;
        }
      }
    }
    const symmetry = symmetrySamples ? 1 - symmetryDiffSum / symmetrySamples : 0;

    const centerMinX = Math.floor(canvas.width * 0.2);
    const centerMaxX = Math.ceil(canvas.width * 0.8);
    const centerMinY = Math.floor(canvas.height * 0.2);
    const centerMaxY = Math.ceil(canvas.height * 0.8);
    let centerCount = 0;
    let centerArea = 0;
    for (let y = centerMinY; y < centerMaxY; y += 1) {
      for (let x = centerMinX; x < centerMaxX; x += 1) {
        centerArea += 1;
        centerCount += mask[y * canvas.width + x];
      }
    }
    const centerRatio = centerArea ? centerCount / centerArea : 0;

    const borderHeight = Math.max(2, Math.floor(canvas.height * 0.08));
    const borderWidth = Math.max(2, Math.floor(canvas.width * 0.08));
    let borderCount = 0;
    let borderArea = 0;
    for (let y = 0; y < canvas.height; y += 1) {
      for (let x = 0; x < canvas.width; x += 1) {
        const isBorder =
          y < borderHeight ||
          y >= canvas.height - borderHeight ||
          x < borderWidth ||
          x >= canvas.width - borderWidth;
        if (!isBorder) continue;
        borderArea += 1;
        borderCount += mask[y * canvas.width + x];
      }
    }
    const borderRatio = borderArea ? borderCount / borderArea : 0;

    let xSum = 0;
    let ySum = 0;
    for (let p = 0; p < pixelCount; p += 1) {
      if (!mask[p]) continue;
      xSum += p % canvas.width;
      ySum += Math.floor(p / canvas.width);
    }
    const centroidX = maskCount ? xSum / maskCount / Math.max(1, canvas.width - 1) : 0.5;
    const centroidY = maskCount ? ySum / maskCount / Math.max(1, canvas.height - 1) : 0.5;
    const centerOffset = Math.sqrt((centroidX - 0.5) ** 2 + (centroidY - 0.5) ** 2);

    let ellipseHits = 0;
    for (let p = 0; p < pixelCount; p += 1) {
      if (!mask[p]) continue;
      const x = p % canvas.width;
      const y = Math.floor(p / canvas.width);
      const centeredX = (x - xSum / Math.max(maskCount, 1)) / Math.max(1, cropWidth / 2);
      const centeredY = (y - ySum / Math.max(maskCount, 1)) / Math.max(1, cropHeight / 2);
      if ((centeredX * centeredX) + (centeredY * centeredY) <= 1.15) {
        ellipseHits += 1;
      }
    }
    const ellipseScore = maskCount ? ellipseHits / maskCount : 0;
    const aspectRatio = cropWidth / Math.max(1, cropHeight);

    const upperBandMaxY = Math.max(4, Math.floor(canvas.height * 0.28));
    const upperLeftRatio = regionMean(mask, canvas.width, canvas.height, Math.floor(canvas.width * 0.16), Math.floor(canvas.width * 0.38), 0, upperBandMaxY);
    const upperCenterRatio = regionMean(mask, canvas.width, canvas.height, Math.floor(canvas.width * 0.42), Math.floor(canvas.width * 0.58), 0, upperBandMaxY);
    const upperRightRatio = regionMean(mask, canvas.width, canvas.height, Math.floor(canvas.width * 0.62), Math.floor(canvas.width * 0.84), 0, upperBandMaxY);
    const orbitalPairScore = Math.min(upperLeftRatio, upperRightRatio) / Math.max(upperCenterRatio, 1e-6);

    const brainScore =
      clampUnit(1 - colorfulness / 0.22) * 0.28 +
      clampUnit((symmetry - 0.42) / 0.4) * 0.24 +
      clampUnit(1 - Math.abs(maskRatio - 0.26) / 0.26) * 0.14 +
      clampUnit((centerRatio - 0.12) / 0.34) * 0.18 +
      clampUnit(1 - borderRatio / 0.22) * 0.1 +
      clampUnit(1 - Math.abs(bboxAreaRatio - 0.5) / 0.5) * 0.06;

    const rescuableBrainSlice =
      colorfulness < 0.09 &&
      centerOffset <= 0.24 &&
      bboxAreaRatio >= 0.08 &&
      bboxAreaRatio <= 0.97 &&
      aspectRatio >= 0.42 &&
      aspectRatio <= 1.8 &&
      ((ellipseScore >= 0.62) || (orbitalPairScore >= 1.08 && symmetry >= 0.62)) &&
      (brainScore >= 0.34 || centerRatio >= 0.11 || symmetry >= 0.3 || orbitalPairScore >= 1.08);

    if (maskRatio < 0.05 || bboxAreaRatio < 0.12) {
      return {
        valid: false,
        reason: 'This image does not contain enough scan structure to look like a brain MRI.',
      };
    }

    if (!rescuableBrainSlice && symmetry < 0.36 && centerRatio < 0.18 && brainScore < 0.43) {
      return {
        valid: false,
        reason: 'This image does not resemble a centered brain MRI slice.',
      };
    }

    if (!rescuableBrainSlice && brainScore < 0.4) {
      return {
        valid: false,
        reason: 'The uploaded image does not appear to be a valid brain scan.',
      };
    }

    return { valid: true };
  } catch {
    return {
      valid: false,
      reason: 'The uploaded image could not be checked. Please choose a clearer MRI scan image.',
    };
  }
};

const UploadMRI: React.FC = () => {
  const reportModelLabel = 'YOLOv8m + CBAM + BiFPN';
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [previewImageSize, setPreviewImageSize] = useState<ImageSize | null>(null);
  const [status, setStatus] = useState<DetectionStatus>('idle');
  const [result, setResult] = useState<DetectionResult | null>(null);
  const [scanId, setScanId] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [uploadAlertMessage, setUploadAlertMessage] = useState<string | null>(null);
  const [patients, setPatients] = useState<PatientRecord[]>([]);
  const [selectedPatientId, setSelectedPatientId] = useState('');
  const [resultPatient, setResultPatient] = useState<ScanPatientSummary | null>(null);
  const [orientation, setOrientation] = useState<ScanOrientation>('axial');
  const [orientationConfidence, setOrientationConfidence] = useState<number | null>(null);
  const [showOrientationOverride, setShowOrientationOverride] = useState(false);
  const [derivedViews, setDerivedViews] = useState<DerivedView[]>([]);
  const [isGeneratingDerivedViews, setIsGeneratingDerivedViews] = useState(false);
  const [isApplyingOrientation, setIsApplyingOrientation] = useState(false);
  const [showAnnotatedImagePreview, setShowAnnotatedImagePreview] = useState(false);
  const [show3DPreview, setShow3DPreview] = useState(false);
  const [showClinicalReportPreview, setShowClinicalReportPreview] = useState(false);
  const [reportAnnotatedDataUrl, setReportAnnotatedDataUrl] = useState<string | null>(null);
  const [reportExplanationDataUrl, setReportExplanationDataUrl] = useState<string | null>(null);
  const [loadingReportAssets, setLoadingReportAssets] = useState(false);
  const [loading3DPreview, setLoading3DPreview] = useState(false);
  const [threeDPreviewError, setThreeDPreviewError] = useState<string | null>(null);
  const [visualization3d, setVisualization3d] = useState<Visualization3DPayload | null>(null);
  const warmed3DScanIdRef = useRef<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const enrichmentPollRef = useRef<number | null>(null);

  const selectedPatient = useMemo(
    () => patients.find((patient) => patient.id === selectedPatientId) || null,
    [patients, selectedPatientId],
  );

  const showUploadValidationAlert = useCallback((message: string) => {
    setUploadAlertMessage(message);
  }, []);

  const loadPatients = useCallback(async () => {
    try {
      const response = await patientService.list({ page: 1, pageSize: 100 });
      setPatients(response.items);
      setSelectedPatientId((current) => current || '');
    } catch {
      setPatients([]);
      setSelectedPatientId('');
    }
  }, []);

  useEffect(() => {
    loadPatients();
  }, [loadPatients]);

  const stopEnrichmentPolling = useCallback(() => {
    if (enrichmentPollRef.current !== null) {
      window.clearInterval(enrichmentPollRef.current);
      enrichmentPollRef.current = null;
    }
  }, []);

  useEffect(() => () => {
    stopEnrichmentPolling();
  }, [stopEnrichmentPolling]);

  const applyDetectionResult = useCallback((detectionResult: {
    tumorDetected: boolean;
    tumorType?: string;
    confidence: number;
    location?: string;
    processingTime: number;
    boundingBox: { x: number; y: number; width: number; height: number };
    imageSize?: { width: number; height: number };
    reviewRecommended?: boolean;
    topPredictions?: Array<{
      tumorType: string;
      confidence: number;
      boundingBox: { x: number; y: number; width: number; height: number };
    }>;
    orientation?: ScanOrientation;
    orientationConfidence?: number;
    orientationCertain?: boolean;
    predictedOrientation?: ScanOrientation;
    predictedOrientationConfidence?: number;
    predictedOrientationCertain?: boolean;
    orientationReviewed?: boolean;
    orientationReviewedBy?: string | null;
    orientationReviewedAt?: string | null;
    orientationWasCorrected?: boolean;
    nlpInterpretation?: string;
    explanationImageUrl?: string;
    explanationSummary?: Record<string, unknown> | null;
  }, elapsedProcessingTimeMs?: number) => {
    const displayedProcessingTime = elapsedProcessingTimeMs ?? detectionResult.processingTime;
    setResult({
      tumorDetected: detectionResult.tumorDetected,
      tumorType: detectionResult.tumorType ?? 'None',
      confidence: detectionResult.confidence,
      location: detectionResult.location ?? 'N/A',
      processingTime: formatProcessingTime(displayedProcessingTime),
      backendProcessingTime: formatProcessingTime(detectionResult.processingTime),
      boundingBox: {
        x: detectionResult.boundingBox.x,
        y: detectionResult.boundingBox.y,
        w: detectionResult.boundingBox.width,
        h: detectionResult.boundingBox.height,
      },
      imageSize: detectionResult.imageSize,
      reviewRecommended: detectionResult.reviewRecommended,
      topPredictions: detectionResult.topPredictions,
      orientation: detectionResult.orientation,
      orientationConfidence: detectionResult.orientationConfidence,
      orientationCertain: detectionResult.orientationCertain,
      predictedOrientation: detectionResult.predictedOrientation,
      predictedOrientationConfidence: detectionResult.predictedOrientationConfidence,
      predictedOrientationCertain: detectionResult.predictedOrientationCertain,
      orientationReviewed: detectionResult.orientationReviewed,
      orientationReviewedBy: detectionResult.orientationReviewedBy,
      orientationReviewedAt: detectionResult.orientationReviewedAt,
      orientationWasCorrected: detectionResult.orientationWasCorrected,
      nlpInterpretation: detectionResult.nlpInterpretation,
      explanationImageUrl: detectionResult.explanationImageUrl,
      explanationSummary: detectionResult.explanationSummary,
    });
  }, []);

  const mergeAsyncDetectionArtifacts = useCallback((detectionResult: {
    nlpInterpretation?: string;
    explanationImageUrl?: string;
    explanationSummary?: Record<string, unknown> | null;
  }) => {
    setResult((current) => {
      if (!current) return current;
      return {
        ...current,
        nlpInterpretation: detectionResult.nlpInterpretation ?? current.nlpInterpretation,
        explanationImageUrl: detectionResult.explanationImageUrl ?? current.explanationImageUrl,
        explanationSummary: detectionResult.explanationSummary ?? current.explanationSummary,
      };
    });
  }, []);

  const startEnrichmentPolling = useCallback((targetScanId: string) => {
    stopEnrichmentPolling();

    let attempts = 0;
    enrichmentPollRef.current = window.setInterval(() => {
      attempts += 1;
      scanService.getDetectionResult(targetScanId)
        .then((freshResult) => {
          if (hasAsyncArtifacts(freshResult)) {
            mergeAsyncDetectionArtifacts(freshResult);
            stopEnrichmentPolling();
            return;
          }

          if (attempts >= 15) {
            stopEnrichmentPolling();
          }
        })
        .catch(() => {
          if (attempts >= 15) {
            stopEnrichmentPolling();
          }
        });
    }, 1500);
  }, [mergeAsyncDetectionArtifacts, stopEnrichmentPolling]);

  const handleFile = useCallback(async (f: File) => {
    if (!f.type.startsWith('image/')) {
      setError('Please upload an MRI image file.');
      return;
    }

    setResult(null);
    setResultPatient(null);
    setReportAnnotatedDataUrl(null);
    setReportExplanationDataUrl(null);
    setError(null);
    setStatus('idle');
    setFile(null);
    setPreview(null);
    setPreviewImageSize(null);
    stopEnrichmentPolling();

    const validation = await validateBrainScanClient(f);
    if (!validation.valid) {
      setDerivedViews([]);
      if (inputRef.current) inputRef.current.value = '';
      const reason = validation.reason || 'This file does not appear to be a brain MRI scan.';
      setError(reason);
      showUploadValidationAlert(reason);
      return;
    }

    setFile(f);
    const reader = new FileReader();
    reader.onload = (e) => setPreview(e.target?.result as string);
    reader.readAsDataURL(f);
  }, []);

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setDragActive(false);
      if (e.dataTransfer.files?.[0]) void handleFile(e.dataTransfer.files[0]);
    },
    [handleFile]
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

    for (let i = 0, p = 0; p < pixelCount; p++, i += 4) {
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
      for (let p = 0, i = 0; p < pixelCount; p++, i += 4) {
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

  useEffect(() => {
    let cancelled = false;

    if (!preview) {
      setDerivedViews([]);
      setIsGeneratingDerivedViews(false);
      return;
    }

    setIsGeneratingDerivedViews(true);
    generateDerivedViews(preview)
      .then((views) => {
        if (!cancelled) setDerivedViews(views);
      })
      .catch(() => {
        if (!cancelled) setDerivedViews([]);
      })
      .finally(() => {
        if (!cancelled) setIsGeneratingDerivedViews(false);
      });

    return () => {
      cancelled = true;
    };
  }, [preview, generateDerivedViews]);

  const handleDetection = async () => {
    if (!file) return;
    if (!selectedPatientId) {
      setError('Please choose a patient before uploading this scan.');
      return;
    }

    const requestStartedAt = performance.now();
    setStatus('uploading');
    setError(null);

    try {
      const patientSnapshot = {
        id: selectedPatientId,
        name: selectedPatient ? `${selectedPatient.firstName} ${selectedPatient.lastName}` : 'Unknown Patient',
      };

      // Try API upload first
      const scan = await scanService.upload(
        file,
        selectedPatientId,
        (pct) => {
          if (pct >= 100) setStatus('detecting');
        },
        patientSnapshot.name,
      );
      setResultPatient(patientSnapshot);
      setScanId(scan.scanId);
      const detectedOrientation = scan.orientation ?? 'axial';
      setOrientation(detectedOrientation);
      setOrientationConfidence(scan.orientationConfidence ?? null);
      setShowOrientationOverride(!(scan.orientationCertain ?? false));
      // Run detection on the uploaded scan
      const detectionResult = await scanService.runDetection({
        scanId: scan.scanId,
        orientation: detectedOrientation,
      });
      const elapsedProcessingTimeMs = Math.round(performance.now() - requestStartedAt);
      applyDetectionResult(detectionResult, elapsedProcessingTimeMs);
      if (!hasAsyncArtifacts(detectionResult)) {
        startEnrichmentPolling(scan.scanId);
      }
      setShowOrientationOverride(!(detectionResult.orientationCertain ?? false));
      setStatus('complete');
    } catch (error: unknown) {
      const apiDetail = typeof error === 'object' && error !== null
        ? (error as { response?: { data?: { detail?: string; message?: string } } }).response?.data
        : undefined;
      const detail = apiDetail?.detail || apiDetail?.message;
      setStatus('idle');
      setResult(null);
      setResultPatient(null);
      setScanId(null);
      stopEnrichmentPolling();
      const message =
        detail ||
        'Detection failed. Please verify the backend is running, you are logged in as Super Admin or Radiologist, and then try again.';
      setError(message);
      if (detail) {
        showUploadValidationAlert(message);
      }
    }
  };

  const handleOrientationOverride = async (nextOrientation: ScanOrientation) => {
    if (!scanId) return;

    try {
      const requestStartedAt = performance.now();
      setIsApplyingOrientation(true);
      setError(null);
      setOrientation(nextOrientation);
      setOrientationConfidence(1);
      setShowOrientationOverride(true);

      await scanService.confirmOrientation(scanId, nextOrientation);
      const detectionResult = await scanService.runDetection({
        scanId,
        orientation: nextOrientation,
      });
      const elapsedProcessingTimeMs = Math.round(performance.now() - requestStartedAt);
      applyDetectionResult(detectionResult, elapsedProcessingTimeMs);
      if (!hasAsyncArtifacts(detectionResult)) {
        startEnrichmentPolling(scanId);
      }
      setShowOrientationOverride(true);
    } catch {
      setError('Could not apply the selected orientation. Please try again.');
    } finally {
      setIsApplyingOrientation(false);
    }
  };

  const escapeHtml = (value: string): string => (
    value
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;')
  );

  const blobToDataUrl = (blob: Blob): Promise<string> => (
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Unable to read blob as data URL'));
      reader.readAsDataURL(blob);
    })
  );

  const reviewRecommended = Boolean(result?.reviewRecommended || result?.tumorType?.includes('Review Needed'));

  const ensureReportAssets = useCallback(async (): Promise<string | null> => {
    if (!scanId) return null;
    if (reportAnnotatedDataUrl) return reportAnnotatedDataUrl;

    setLoadingReportAssets(true);
    try {
      const blob = await scanService.downloadAnnotated(scanId);
      const dataUrl = await blobToDataUrl(blob);
      setReportAnnotatedDataUrl(dataUrl);
      return dataUrl;
    } catch {
      return null;
    } finally {
      setLoadingReportAssets(false);
    }
  }, [scanId, reportAnnotatedDataUrl]);

  const ensureExplanationAsset = useCallback(async (): Promise<string | null> => {
    if (!scanId) return null;
    if (reportExplanationDataUrl) return reportExplanationDataUrl;

    try {
      const blob = await scanService.downloadExplanationImage(scanId);
      const dataUrl = await blobToDataUrl(blob);
      setReportExplanationDataUrl(dataUrl);
      return dataUrl;
    } catch {
      return null;
    }
  }, [scanId, reportExplanationDataUrl]);

  const warm3DVisualization = useCallback(async (targetScanId: string, boundingBox?: {
    x: number;
    y: number;
    width: number;
    height: number;
  }) => {
    if (warmed3DScanIdRef.current === targetScanId && visualization3d) {
      return visualization3d;
    }

    const payload = await scanService.generate3DVisualization({
      imageId: targetScanId,
      boundingBox,
    });
    warmed3DScanIdRef.current = targetScanId;
    setVisualization3d(payload);
    return payload;
  }, [visualization3d]);

  const buildClinicalReportHtml = (annotatedDataUrl: string | null, explanationDataUrl: string | null) => {
    if (!result) return '';

    const patientName = selectedPatient ? `${selectedPatient.firstName} ${selectedPatient.lastName}` : 'Unknown Patient';
    const now = new Date().toLocaleString();
    const orientationValue = result.orientation ?? orientation;
    const orientationPct = (((result.orientationConfidence ?? orientationConfidence ?? 0) as number) * 100).toFixed(1);
    const explanationText = (result.nlpInterpretation || '').trim();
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
      .impression { margin-top: 12px; border: 1px solid #dbe3ee; border-radius: 8px; padding: 10px; background: #f8fafc; }
      .section { margin-top: 12px; border: 1px solid #dbe3ee; border-radius: 8px; overflow: hidden; }
      .section h3 { margin: 0; padding: 8px 10px; background: #eaf3fb; color: #0f4c81; font-size: 12px; text-transform: uppercase; letter-spacing: .03em; }
      .image-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; padding: 10px; background: #fff; }
      .image-grid.single { grid-template-columns: 1fr; }
      .image-card { border: 1px solid #e2e8f0; border-radius: 8px; overflow: hidden; }
      .image-cap { padding: 6px 8px; font-size: 11px; background: #f8fafc; color: #334155; font-weight: 600; }
      .image-wrap { padding: 10px; background: #0b1220; text-align: center; }
      .image-wrap img { max-width: 100%; max-height: 280px; object-fit: contain; }
      .derived-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; padding: 10px; }
      .derived-item { border: 1px solid #e2e8f0; border-radius: 6px; overflow: hidden; }
      .derived-item .cap { padding: 6px 8px; font-size: 11px; background: #f8fafc; color: #334155; font-weight: 600; }
      .derived-item .img { background: #0b1220; text-align: center; }
      .derived-item .img img { max-width: 100%; max-height: 180px; object-fit: contain; }
      .muted { color: #64748b; font-size: 11px; }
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
      <div class="card"><div class="label">Patient</div><div class="value">${escapeHtml(patientName)} (${escapeHtml(selectedPatientId || 'N/A')})</div></div>
      <div class="card"><div class="label">Report Timestamp</div><div class="value">${escapeHtml(now)}</div></div>
      <div class="card"><div class="label">Scan ID</div><div class="value">${escapeHtml(scanId || 'N/A')}</div></div>
      <div class="card"><div class="label">Model</div><div class="value">${escapeHtml(reportModelLabel)}</div></div>
    </div>
    <table>
      <thead><tr><th>Metric</th><th>Value</th></tr></thead>
      <tbody>
        <tr><td>Overall Result</td><td>${result.tumorDetected ? 'Tumor Detected' : 'No Tumor Detected'}</td></tr>
        <tr><td>Tumor Classification</td><td>${escapeHtml(result.tumorType || 'None')}</td></tr>
        <tr><td>Confidence Score</td><td>${(result.confidence * 100).toFixed(1)}%</td></tr>
        <tr><td>Anatomical Location</td><td>${escapeHtml(result.location)}</td></tr>
        <tr><td>Orientation</td><td>${escapeHtml(orientationValue)}</td></tr>
        <tr><td>Orientation Confidence</td><td>${orientationPct}%</td></tr>
        <tr><td>Processing Time</td><td>${escapeHtml(result.processingTime)}</td></tr>
        <tr><td>Bounding Box (x,y,w,h)</td><td>${result.boundingBox.x.toFixed(1)}, ${result.boundingBox.y.toFixed(1)}, ${result.boundingBox.w.toFixed(1)}, ${result.boundingBox.h.toFixed(1)}</td></tr>
      </tbody>
    </table>
    ${hasExplanationText ? `<div class="impression">
      <div class="label">Simple Explanation</div>
      <div class="value" style="font-size:13px; font-weight:500;">
        ${escapeHtml(explanationText)}
      </div>
    </div>` : ''}
    ${(annotatedDataUrl || explanationDataUrl) ? `
    <div class="section">
      <h3>Visual Evidence</h3>
      <div class="image-grid${hasExplanationImage ? '' : ' single'}">
        ${annotatedDataUrl ? `
        <div class="image-card">
          <div class="image-cap">Annotated MRI</div>
          <div class="image-wrap"><img src="${annotatedDataUrl}" alt="Annotated MRI" /></div>
        </div>
        ` : ''}
        ${hasExplanationImage ? `
        <div class="image-card">
          <div class="image-cap">Attribution Heatmap</div>
          <div class="image-wrap"><img src="${explanationDataUrl}" alt="Attribution Heatmap" /></div>
        </div>
        ` : ''}
      </div>
    </div>
    ` : ''}
    ${derivedViews.length ? `
    <div class="section">
      <h3>Derived MRI Views</h3>
      <div class="derived-grid">
        ${derivedViews.map((view) => `
          <div class="derived-item">
            <div class="cap">${escapeHtml(view.label)}</div>
            <div class="img"><img src="${view.url}" alt="${escapeHtml(view.label)}" /></div>
          </div>
        `).join('')}
      </div>
    </div>
    ` : ''}
    <p class="muted">This report is AI-assisted. A radiologist or doctor should confirm the result before treatment decisions are made.</p>
  </body>
</html>`;
  };

  const printClinicalReport = async () => {
    const annotatedDataUrl = await ensureReportAssets();
    const explanationDataUrl = await ensureExplanationAsset();
    const html = buildClinicalReportHtml(annotatedDataUrl, explanationDataUrl);
    if (!html) return;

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

  const handleOpen3DPreview = async () => {
    if (!scanId || !result) {
      setError('No completed scan is available for 3D reconstruction yet.');
      return;
    }

    try {
      setLoading3DPreview(true);
      setThreeDPreviewError(null);
      setError(null);
      setShow3DPreview(true);

      const boundingBox = {
        x: result.boundingBox.x,
        y: result.boundingBox.y,
        width: result.boundingBox.w,
        height: result.boundingBox.h,
      };
      await warm3DVisualization(scanId, boundingBox);
      void ensureReportAssets();
    } catch (previewError: unknown) {
      const apiDetail = typeof previewError === 'object' && previewError !== null
        ? (previewError as { response?: { data?: { detail?: string; message?: string } } }).response?.data
        : undefined;
      const detail = apiDetail?.detail || apiDetail?.message;
      setThreeDPreviewError(detail ? `Unable to load 3D reconstruction. ${detail}` : 'Unable to load 3D reconstruction.');
    } finally {
      setLoading3DPreview(false);
    }
  };

  const handleReset = () => {
    setFile(null);
    setPreview(null);
    setPreviewImageSize(null);
    setResult(null);
    setScanId(null);
    setError(null);
    setStatus('idle');
    setOrientation('axial');
    setOrientationConfidence(null);
    setShowOrientationOverride(false);
    setDerivedViews([]);
    setIsGeneratingDerivedViews(false);
    setIsApplyingOrientation(false);
    setShowAnnotatedImagePreview(false);
    setShow3DPreview(false);
    setReportAnnotatedDataUrl(null);
    setLoadingReportAssets(false);
    setLoading3DPreview(false);
    setThreeDPreviewError(null);
    setVisualization3d(null);
    warmed3DScanIdRef.current = null;
    setShowClinicalReportPreview(false);
    if (inputRef.current) inputRef.current.value = '';
  };

  useEffect(() => {
    if (!showClinicalReportPreview && !showAnnotatedImagePreview) return;
    void ensureReportAssets();
    void ensureExplanationAsset();
  }, [showClinicalReportPreview, showAnnotatedImagePreview, ensureReportAssets, ensureExplanationAsset]);

  useEffect(() => {
    if (status !== 'complete' || !scanId || !result) return;

    void warm3DVisualization(scanId, {
      x: result.boundingBox.x,
      y: result.boundingBox.y,
      width: result.boundingBox.w,
      height: result.boundingBox.h,
    });
  }, [status, scanId, result, warm3DVisualization]);

  const overlayBox = result?.tumorDetected
    ? toOverlayBox(result.boundingBox, result.imageSize ?? previewImageSize)
    : null;

  return (
    <div className="space-y-5 sm:space-y-6 animate-fade-in">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Upload MRI Scan</h1>
        <p className="text-gray-500 mt-1">Upload a brain MRI image for AI-powered tumor detection.</p>
      </div>

      <div className="grid gap-5 xl:grid-cols-2 xl:gap-6">
        {/* Left: Upload Area */}
        <div className="space-y-4">
          {error && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
              {error}
            </div>
          )}

          <div className="bg-white rounded-2xl border border-gray-200 p-4 shadow-card space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-sm font-semibold text-gray-900">Select Patient</p>
                <p className="text-xs text-gray-500">Choose the patient before uploading the MRI.</p>
              </div>
              {selectedPatient && (
                <span className="text-xs text-gray-500">
                  {selectedPatient.fileNo}
                </span>
              )}
            </div>
            <select
              value={selectedPatientId}
              onChange={(e) => setSelectedPatientId(e.target.value)}
              className="w-full px-4 py-3 bg-gray-50 border border-gray-200 rounded-xl text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-primary-500/20 focus:border-primary-500"
            >
              <option value="">Select patient</option>
              {patients.map((patient) => (
                <option key={patient.id} value={patient.id}>
                  {patient.firstName} {patient.lastName} ({patient.id})
                </option>
              ))}
            </select>
          </div>

          {!preview ? (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={handleDrop}
              onClick={() => inputRef.current?.click()}
              className={`drop-zone cursor-pointer px-6 py-10 sm:p-12 flex flex-col items-center justify-center min-h-[320px] sm:min-h-[400px] ${dragActive ? 'active' : ''
                }`}
            >
              <input
                ref={inputRef}
                type="file"
                accept="image/*"
                onChange={(e) => {
                  if (e.target.files?.[0]) {
                    void handleFile(e.target.files[0]);
                  }
                }}
                className="hidden"
              />
              <div className="w-16 h-16 bg-accent-100 rounded-2xl flex items-center justify-center mb-4">
                <HiOutlineArrowUpTray className="w-8 h-8 text-primary-500" />
              </div>
              <p className="text-base font-semibold text-gray-900 mb-1">Drop MRI scan here</p>
              <p className="text-sm text-gray-500 mb-4">or click to browse files</p>
              <div className="flex items-center gap-2">
                <HiOutlineDocumentArrowUp className="w-4 h-4 text-gray-400" />
                <span className="text-xs text-gray-400">
                  Supports JPEG, PNG, DICOM • Max 50MB
                </span>
              </div>
            </div>
          ) : (
            <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden shadow-card">
              {/* Image Header */}
              <div className="flex flex-col gap-3 px-4 py-3 border-b border-gray-100 bg-gray-50 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex min-w-0 items-center gap-2">
                  <HiOutlinePhoto className="w-4 h-4 text-gray-500" />
                  <span className="text-sm font-medium text-gray-700 truncate max-w-[160px] sm:max-w-[240px]">
                    {file?.name}
                  </span>
                  <span className="text-xs text-gray-400">
                    ({((file?.size || 0) / 1024 / 1024).toFixed(2)} MB)
                  </span>
                </div>
                <div className="flex items-center gap-1">
                  <button className="p-1.5 rounded-lg text-gray-400 hover:text-gray-600 hover:bg-gray-100 transition-colors">
                    <HiOutlineMagnifyingGlassPlus className="w-4 h-4" />
                  </button>
                  <button
                    onClick={handleReset}
                    className="p-1.5 rounded-lg text-gray-400 hover:text-red-500 hover:bg-red-50 transition-colors"
                  >
                    <HiOutlineXMark className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Image Preview */}
              <div className="relative bg-gray-900 flex items-center justify-center min-h-[260px] sm:min-h-[350px] overflow-hidden">
                <div className="relative inline-flex max-h-[260px] sm:max-h-[350px] max-w-full">
                  <img
                    src={preview}
                    alt="MRI Preview"
                    className="max-h-[260px] sm:max-h-[350px] max-w-full object-contain"
                    onLoad={(event) => {
                      const image = event.currentTarget;
                      setPreviewImageSize({
                        width: image.naturalWidth || image.clientWidth,
                        height: image.naturalHeight || image.clientHeight,
                      });
                    }}
                  />

                  {/* Bounding Box overlay when result exists */}
                  {result && overlayBox && status === 'complete' && (
                    <div
                      className="absolute border-2 border-green-400 rounded-lg pointer-events-none"
                      style={{
                        left: `${overlayBox.left}%`,
                        top: `${overlayBox.top}%`,
                        width: `${overlayBox.width}%`,
                        height: `${overlayBox.height}%`,
                      }}
                    >
                      <span
                        className={`absolute left-0 top-0 -translate-y-full text-white text-[10px] font-bold px-2 py-0.5 rounded-md whitespace-nowrap max-w-[min(220px,80vw)] overflow-hidden text-ellipsis ${reviewRecommended ? 'bg-amber-500' : 'bg-green-500'}`}
                      >
                        {result.tumorType} {(result.confidence * 100).toFixed(1)}%
                      </span>
                    </div>
                  )}
                </div>

                {/* Processing overlay */}
                {(status === 'uploading' || status === 'detecting') && (
                  <div className="absolute inset-0 bg-gray-900/60 flex items-center justify-center backdrop-blur-sm">
                    <div className="text-center">
                      <HiOutlineArrowPath className="w-10 h-10 text-primary-400 animate-spin mx-auto mb-3" />
                      <p className="text-white font-semibold text-sm">
                        {status === 'uploading' ? 'Uploading scan...' : 'Running YOLOv8 detection...'}
                      </p>
                    </div>
                  </div>
                )}
              </div>

              {/* Action Bar */}
              <div className="px-4 py-3 border-t border-gray-100 flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
                <button
                  onClick={handleReset}
                  className="text-left text-sm text-gray-500 hover:text-gray-700 font-medium transition-colors"
                >
                  Upload New
                </button>
                <button
                  onClick={handleDetection}
                  disabled={status !== 'idle' && status !== 'complete'}
                  className="inline-flex w-full sm:w-auto items-center justify-center gap-2 bg-primary-500 text-white px-5 py-2.5 rounded-xl text-sm font-semibold hover:bg-primary-600 transition-colors disabled:opacity-50 disabled:cursor-not-allowed shadow-md shadow-primary-500/25"
                >
                  <HiOutlinePlay className="w-4 h-4" />
                  {status === 'complete' ? 'Re-run Detection' : 'Run Detection'}
                </button>
              </div>
            </div>
          )}

          {preview && (
            <div className="bg-white rounded-2xl border border-gray-200 p-4 shadow-card">
              <div className="mb-3">
                <h3 className="text-sm font-semibold text-gray-900">Derived MRI Views</h3>
                <p className="text-xs text-gray-500 mt-1">
                  Post-upload enhancement maps for visual interpretation. Detection still uses the original uploaded image.
                </p>
              </div>

              {isGeneratingDerivedViews ? (
                <div className="text-sm text-gray-500 py-6 text-center">Generating enhanced views...</div>
              ) : derivedViews.length === 0 ? (
                <div className="text-sm text-gray-500 py-6 text-center">Could not generate derived views for this image.</div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {derivedViews.map((view) => (
                    <div key={view.key} className="rounded-xl border border-gray-200 overflow-hidden bg-black">
                      <div className="px-3 py-2 bg-gray-900/95 text-[11px] font-semibold text-gray-100 tracking-wide">
                        {view.label}
                      </div>
                      <div className="aspect-video flex items-center justify-center bg-black">
                        <img
                          src={view.url}
                          alt={view.label}
                          className="max-h-full max-w-full object-contain"
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right: Results Panel */}
        <div className="space-y-4">
          {status === 'complete' && result ? (
            <>
              {/* Result Summary */}
              <div className="bg-white rounded-2xl border border-gray-200 shadow-card overflow-hidden">
                <div className="px-4 py-4 sm:px-6 sm:py-5 bg-gradient-to-r from-primary-700 to-cyan-600 text-white">
                  <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                    <div>
                      <h3 className="text-lg sm:text-xl font-bold">Brain Tumor Detection Report</h3>
                      <p className="text-xs text-cyan-100 mt-1">AI-assisted single scan summary</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 sm:flex-col sm:items-end">
                      <span className="text-[11px] bg-white/15 px-2.5 py-1 rounded-full font-semibold">
                        {new Date().toLocaleString()}
                      </span>
                      {reviewRecommended && (
                        <span className="text-[11px] bg-amber-400/20 border border-amber-200/30 text-amber-50 px-2.5 py-1 rounded-full font-semibold">
                          Review Needed
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="p-6 space-y-5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="rounded-xl border border-gray-200 bg-gray-50 px-4 py-3">
                      <p className="text-[11px] uppercase tracking-wide text-gray-500 font-semibold">Patient</p>
                      <p className="text-sm font-semibold text-gray-900 mt-1">
                        {resultPatient?.name || (selectedPatient ? `${selectedPatient.firstName} ${selectedPatient.lastName}` : 'Unknown')}
                      </p>
                      <p className="text-xs text-gray-500 mt-0.5">{resultPatient?.id || selectedPatientId || 'Not selected'}</p>
                    </div>
                    <div className="rounded-xl border border-gray-200 bg-gray-50 px-4 py-3">
                      <p className="text-[11px] uppercase tracking-wide text-gray-500 font-semibold">Scan Information</p>
                      <p className="text-sm font-semibold text-gray-900 mt-1">{scanId || 'Pending scan id'}</p>
                      <p className="text-xs text-gray-500 mt-0.5">Model: {reportModelLabel}</p>
                    </div>
                  </div>

                  <div className="rounded-xl border border-cyan-200 bg-cyan-50/70 p-3">
                    <div className="space-y-2">
                      <div className="space-y-1">
                        <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-cyan-700">Detected Orientation</p>
                        <p className="text-lg font-bold tracking-tight text-cyan-950 capitalize">
                          {result.orientation ?? orientation}
                        </p>
                        <p className="text-xs font-semibold text-cyan-900">
                          Confidence: {(((result.orientationConfidence ?? orientationConfidence ?? 0) as number) * 100).toFixed(1)}%
                          {result.orientationReviewed
                            ? result.orientationWasCorrected
                              ? ' • Human-corrected'
                              : ' • Human-confirmed'
                            : result.orientationCertain
                              ? ' • Auto-confirmed'
                              : ' • Review recommended'}
                        </p>
                        {result.predictedOrientation && (
                          <p className="text-[10px] text-cyan-700">
                            Auto prediction: <span className="font-semibold capitalize">{result.predictedOrientation}</span>
                            {' '}({(((result.predictedOrientationConfidence ?? 0) as number) * 100).toFixed(1)}%)
                          </p>
                        )}
                        <p className="text-[10px] leading-4 text-cyan-700">
                          {result.orientationReviewed
                            ? `Reviewed by ${result.orientationReviewedBy || 'a clinician'}${result.orientationWasCorrected ? ' after correcting the auto-prediction.' : ' and kept as predicted.'}`
                            : result.orientationCertain
                              ? 'Orientation was detected automatically. Only adjust it if the plane looks incorrect.'
                            : 'Orientation confidence is low, so you can review and correct it below.'}
                        </p>
                      </div>
                    </div>

                    <div className="rounded-lg border border-cyan-100 bg-white/90 p-2">
                      <div className="mb-1">
                        <p className="text-[10px] font-semibold uppercase tracking-wide text-cyan-900">Manual Review</p>
                      </div>

                    {showOrientationOverride ? (
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                        {(['axial', 'sagittal', 'coronal'] as ScanOrientation[]).map((plane) => {
                          const activePlane = (result.orientation ?? orientation) === plane;
                          return (
                            <button
                              key={plane}
                              type="button"
                              onClick={() => void handleOrientationOverride(plane)}
                              disabled={!scanId || isApplyingOrientation}
                              className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors disabled:opacity-60 disabled:cursor-not-allowed ${
                                activePlane
                                  ? 'bg-cyan-600 border-cyan-600 text-white shadow-md shadow-cyan-500/20'
                                  : 'bg-white border-cyan-200 text-cyan-800 hover:bg-cyan-100'
                              }`}
                            >
                              {isApplyingOrientation && activePlane ? 'Applying...' : plane.charAt(0).toUpperCase() + plane.slice(1)}
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <div>
                        <button
                          type="button"
                          onClick={() => setShowOrientationOverride(true)}
                          className="inline-flex items-center rounded-lg border border-cyan-200 bg-cyan-50 px-2.5 py-1.5 text-xs font-semibold text-cyan-800 transition-colors hover:bg-cyan-100"
                        >
                          Adjust orientation manually
                        </button>
                      </div>
                    )}
                    </div>
                  </div>

                  <div className="rounded-xl border border-gray-200 overflow-hidden">
                    <div className="px-4 py-3 bg-gray-50 border-b border-gray-200">
                      <h4 className="text-sm font-semibold text-gray-900">Quantitative Findings</h4>
                    </div>
                    <div className="divide-y divide-gray-100">
                      {[
                        { label: 'Overall Result', value: result.tumorDetected ? 'Tumor Detected' : 'No Tumor Detected' },
                        { label: 'Tumor Classification', value: result.tumorType || 'None' },
                        { label: 'Confidence Score', value: `${(result.confidence * 100).toFixed(1)}%` },
                        { label: 'Anatomical Location', value: result.location },
                        { label: 'Orientation', value: result.orientation ?? orientation },
                        { label: 'Orientation Confidence', value: `${(((result.orientationConfidence ?? orientationConfidence ?? 0) as number) * 100).toFixed(1)}%` },
                        { label: 'Processing Time', value: result.processingTime },
                      ].map((item, i) => (
                        <div key={i} className="px-4 py-3 flex items-center justify-between gap-3">
                          <span className="text-sm text-gray-600">{item.label}</span>
                          <span className="text-sm font-semibold text-gray-900 text-right">{item.value}</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {result.topPredictions && result.topPredictions.length > 1 && (
                    <div className={`rounded-xl border p-4 ${reviewRecommended ? 'border-amber-200 bg-amber-50/70' : 'border-gray-200 bg-gray-50/70'}`}>
                      <div className="flex items-center justify-between gap-3 mb-3">
                        <div>
                          <h5 className={`text-sm font-semibold ${reviewRecommended ? 'text-amber-900' : 'text-gray-900'}`}>Model Alternatives</h5>
                          <p className={`text-xs mt-1 ${reviewRecommended ? 'text-amber-800' : 'text-gray-500'}`}>
                            {reviewRecommended
                              ? 'This scan is borderline, so the top competing predictions are shown for radiologist review.'
                              : 'Top alternative predictions from the model for this scan.'}
                          </p>
                        </div>
                      </div>
                      <div className="space-y-2">
                        {result.topPredictions.slice(0, 3).map((prediction, index) => (
                          <div key={`${prediction.tumorType}-${index}`} className="flex items-center justify-between rounded-lg border border-white/70 bg-white px-3 py-2">
                            <div className="min-w-0">
                              <p className="text-sm font-semibold text-gray-900">{prediction.tumorType}</p>
                              <p className="text-[11px] text-gray-500">
                                ROI {prediction.boundingBox.width.toFixed(1)} x {prediction.boundingBox.height.toFixed(1)}
                              </p>
                            </div>
                            <span className={`text-xs font-semibold ${index === 0 ? 'text-primary-700' : 'text-gray-700'}`}>
                              {(prediction.confidence * 100).toFixed(1)}%
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="rounded-xl border border-gray-200 p-4">
                      <h5 className="text-sm font-semibold text-gray-900 mb-2">Spatial Bounding Box (%)</h5>
                      <div className="grid grid-cols-2 gap-2 text-xs">
                        <div className="bg-gray-50 rounded-lg px-3 py-2"><span className="text-gray-500">X</span><p className="font-semibold text-gray-900">{result.boundingBox.x.toFixed(1)}</p></div>
                        <div className="bg-gray-50 rounded-lg px-3 py-2"><span className="text-gray-500">Y</span><p className="font-semibold text-gray-900">{result.boundingBox.y.toFixed(1)}</p></div>
                        <div className="bg-gray-50 rounded-lg px-3 py-2"><span className="text-gray-500">W</span><p className="font-semibold text-gray-900">{result.boundingBox.w.toFixed(1)}</p></div>
                        <div className="bg-gray-50 rounded-lg px-3 py-2"><span className="text-gray-500">H</span><p className="font-semibold text-gray-900">{result.boundingBox.h.toFixed(1)}</p></div>
                      </div>
                    </div>

                    <div className={`rounded-xl border p-4 ${reviewRecommended ? 'border-amber-200 bg-amber-50/70' : result.tumorDetected ? 'border-red-200 bg-red-50/70' : 'border-green-200 bg-green-50/70'}`}>
                      <h5 className={`text-sm font-semibold mb-1 ${reviewRecommended ? 'text-amber-900' : result.tumorDetected ? 'text-red-800' : 'text-green-800'}`}>
                        Impression
                      </h5>
                      <p className={`text-sm ${reviewRecommended ? 'text-amber-900' : result.tumorDetected ? 'text-red-700' : 'text-green-700'}`}>
                        {result.nlpInterpretation || (
                          reviewRecommended
                            ? `The model sees a glioma-like pattern, but this result is borderline and should be reviewed carefully alongside the alternative predictions.`
                            : result.tumorDetected
                            ? `Findings are consistent with ${result.tumorType} at ${result.location}. Recommend radiologist review and correlation with full clinical protocol.`
                            : 'No focal tumor detected by the model on this image. Recommend routine radiologist confirmation.'
                        )}
                      </p>
                    </div>
                  </div>

                  <div>
                    <h5 className="text-sm font-semibold text-gray-700 mb-2">Confidence Score</h5>
                    <div className="progress-bar">
                      <div
                        className="progress-bar-fill"
                        style={{ width: `${result.confidence * 100}%` }}
                      />
                    </div>
                    <div className="flex justify-between mt-2">
                      <span className="text-xs text-gray-400">0%</span>
                      <span className="text-xs font-semibold text-primary-600">
                        {(result.confidence * 100).toFixed(1)}%
                      </span>
                      <span className="text-xs text-gray-400">100%</span>
                    </div>
                  </div>
                </div>
              </div>

                <div className="rounded-2xl border border-gray-200 bg-gray-50/80 p-4 space-y-3">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h4 className="text-sm font-semibold text-gray-900">Post-Scan Actions</h4>
                    <p className="text-xs text-gray-500 mt-1">Review the annotated image, inspect the 3D model, or open the generated report.</p>
                  </div>
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-primary-600">Ready</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setShowAnnotatedImagePreview(true)}
                  disabled={!scanId || loadingReportAssets}
                  className="w-full inline-flex items-center justify-center gap-2 bg-white border border-gray-200 text-gray-700 px-5 py-3 rounded-xl text-sm font-semibold hover:bg-gray-50 transition-colors shadow-card disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  <HiOutlineMagnifyingGlassPlus className="w-4 h-4" />
                  {loadingReportAssets ? 'Loading Image...' : 'View Annotated Image'}
                </button>
                <button
                  type="button"
                  onClick={() => void handleOpen3DPreview()}
                  disabled={!scanId || loading3DPreview}
                  className="w-full inline-flex items-center justify-center gap-2 bg-primary-600 text-white px-5 py-3 rounded-xl text-sm font-semibold hover:bg-primary-700 transition-colors shadow-md shadow-primary-500/20 disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  <HiOutlinePlay className="w-4 h-4" />
                  {loading3DPreview ? 'Loading 3D Reconstruction...' : 'View 3D Reconstruction'}
                </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <button
                  type="button"
                  onClick={() => setShowClinicalReportPreview(true)}
                  disabled={!result}
                  className="w-full inline-flex items-center justify-center gap-2 bg-white border border-primary-200 text-primary-700 px-5 py-3 rounded-xl text-sm font-semibold hover:bg-primary-50 transition-colors shadow-card disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  <HiOutlineMagnifyingGlassPlus className="w-4 h-4" />
                  Preview NeuroScan AI Report
                  </button>
                  <button
                  type="button"
                  onClick={printClinicalReport}
                  disabled={!result}
                  className="w-full inline-flex items-center justify-center gap-2 bg-primary-600 text-white px-5 py-3 rounded-xl text-sm font-semibold hover:bg-primary-700 transition-colors shadow-md shadow-primary-500/20 disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  <HiOutlineArrowDownTray className="w-4 h-4" />
                  Download NeuroScan AI Report
                  </button>
                </div>
              </div>
            </>
          ) : (
            <div className="bg-white rounded-2xl border border-gray-200 px-6 py-10 sm:p-12 flex flex-col items-center justify-center min-h-[320px] sm:min-h-[400px] shadow-card">
              <div className="w-16 h-16 bg-gray-100 rounded-2xl flex items-center justify-center mb-4">
                <HiOutlinePhoto className="w-8 h-8 text-gray-400" />
              </div>
              <h3 className="text-lg font-semibold text-gray-900 mb-2">Detection Results</h3>
              <p className="text-sm text-gray-500 text-center max-w-xs">
                Upload an MRI scan and run detection to see AI-powered diagnostic results here.
              </p>
            </div>
          )}
        </div>
      </div>

      <Modal
        isOpen={showAnnotatedImagePreview}
        onClose={() => setShowAnnotatedImagePreview(false)}
        title="Annotated MRI Image"
        maxWidth="4xl"
      >
        <div className="rounded-lg border border-gray-200 overflow-hidden">
          <div className="bg-black min-h-[420px] flex items-center justify-center p-4">
            {loadingReportAssets ? (
              <p className="text-sm text-gray-300">Loading annotated image...</p>
            ) : reportAnnotatedDataUrl ? (
              <img src={reportAnnotatedDataUrl} alt="Annotated MRI" className="max-h-[70vh] max-w-full object-contain" />
            ) : (
              <p className="text-sm text-gray-300">Annotated image unavailable.</p>
            )}
          </div>
        </div>
      </Modal>

      <Modal
        isOpen={show3DPreview}
        onClose={() => setShow3DPreview(false)}
        title="3D Reconstruction"
        maxWidth="5xl"
      >
        <div className="space-y-4">
          <div className="rounded-xl border border-gray-200 bg-white overflow-hidden min-h-[60vh] sm:min-h-[72vh]">
            {loading3DPreview && (
              <div className="h-[60vh] sm:h-[72vh] flex items-center justify-center text-sm text-gray-500">
                Loading 3D reconstruction...
              </div>
            )}

            {!loading3DPreview && threeDPreviewError && (
              <div className="h-[60vh] sm:h-[72vh] flex items-center justify-center text-sm text-red-600 px-4 sm:px-6 text-center">
                {threeDPreviewError}
              </div>
            )}

            {!loading3DPreview && !threeDPreviewError && visualization3d && (
              <div className="h-[60vh] sm:h-[72vh] overflow-auto">
                <Brain3DModelViewer
                  visualization={visualization3d}
                  imageUrl={reportAnnotatedDataUrl}
                  tumorType={result?.tumorType}
                />
              </div>
            )}

            {!loading3DPreview && !threeDPreviewError && !visualization3d && (
              <div className="h-[60vh] sm:h-[72vh] flex items-center justify-center text-sm text-gray-500">
                3D reconstruction not available.
              </div>
            )}
          </div>
        </div>
      </Modal>

      <Modal
        isOpen={showClinicalReportPreview}
        onClose={() => setShowClinicalReportPreview(false)}
        title="NeuroScan AI Patient Report Preview"
        maxWidth="4xl"
      >
        {result && (
          <div className="space-y-4">
            {(() => {
              const hasExplanationText = isMeaningfulExplanation(result.nlpInterpretation);
              const hasExplanationImage = Boolean(reportExplanationDataUrl);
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
                    <p className="text-sm font-semibold text-gray-900 mt-1">{selectedPatient ? `${selectedPatient.firstName} ${selectedPatient.lastName}` : 'Unknown Patient'}</p>
                    <p className="text-xs text-gray-500">{selectedPatientId || 'N/A'}</p>
                  </div>
                  <div className="rounded-lg border border-gray-200 bg-gray-50 px-3 py-2">
                    <p className="text-[11px] text-gray-500 font-semibold uppercase">Scan</p>
                    <p className="text-sm font-semibold text-gray-900 mt-1">{scanId || 'N/A'}</p>
                    <p className="text-xs text-gray-500">{new Date().toLocaleString()}</p>
                  </div>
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
                      <tr className="border-b border-gray-100"><td className="px-3 py-2">Overall Result</td><td className="px-3 py-2 font-semibold">{result.tumorDetected ? 'Tumor Detected' : 'No Tumor Detected'}</td></tr>
                      <tr className="border-b border-gray-100"><td className="px-3 py-2">Classification</td><td className="px-3 py-2">{result.tumorType}</td></tr>
                      <tr className="border-b border-gray-100"><td className="px-3 py-2">Confidence</td><td className="px-3 py-2">{(result.confidence * 100).toFixed(1)}%</td></tr>
                      <tr className="border-b border-gray-100"><td className="px-3 py-2">Location</td><td className="px-3 py-2">{result.location}</td></tr>
                      <tr className="border-b border-gray-100"><td className="px-3 py-2">Orientation</td><td className="px-3 py-2">{result.orientation ?? orientation}</td></tr>
                      <tr className="border-b border-gray-100"><td className="px-3 py-2">Orientation Confidence</td><td className="px-3 py-2">{(((result.orientationConfidence ?? orientationConfidence ?? 0) as number) * 100).toFixed(1)}%</td></tr>
                      <tr><td className="px-3 py-2">Processing Time</td><td className="px-3 py-2">{result.processingTime}</td></tr>
                    </tbody>
                  </table>
                </div>

                <div className="rounded-lg border border-gray-200 overflow-hidden">
                  <div className="px-3 py-2 bg-blue-50 border-b border-blue-100">
                    <p className="text-xs font-semibold text-blue-800 uppercase tracking-wide">Visual Evidence</p>
                  </div>
                  <div className={`p-3 grid grid-cols-1 ${hasExplanationImage ? 'sm:grid-cols-2' : ''} gap-3 bg-white`}>
                    <div className="rounded-lg border border-gray-200 overflow-hidden">
                      <div className="px-2 py-1 bg-gray-50 text-[11px] font-semibold text-gray-700">Annotated MRI</div>
                      <div className="bg-black min-h-[180px] flex items-center justify-center p-2">
                        {loadingReportAssets ? (
                          <p className="text-xs text-gray-300">Loading annotated image...</p>
                        ) : reportAnnotatedDataUrl ? (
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
                      {result.nlpInterpretation}
                    </div>
                  </div>
                )}

                {derivedViews.length > 0 && (
                <div className="rounded-lg border border-gray-200 overflow-hidden">
                  <div className="px-3 py-2 bg-blue-50 border-b border-blue-100">
                    <p className="text-xs font-semibold text-blue-800 uppercase tracking-wide">Derived MRI Views</p>
                  </div>
                  <div className="p-3 grid grid-cols-1 sm:grid-cols-2 gap-3 bg-white">
                    {derivedViews.map((view) => (
                        <div key={view.key} className="rounded-lg border border-gray-200 overflow-hidden">
                          <div className="px-2 py-1 bg-gray-50 text-[11px] font-semibold text-gray-700">{view.label}</div>
                          <div className="bg-black h-32 flex items-center justify-center">
                            <img src={view.url} alt={view.label} className="max-h-full max-w-full object-contain" />
                          </div>
                        </div>
                      ))}
                  </div>
                </div>
                )}
              </div>
            </div>
              );
            })()}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={() => setShowClinicalReportPreview(false)}
                className="w-full sm:w-auto px-4 py-2 rounded-xl border border-gray-200 text-sm font-semibold text-gray-700 hover:bg-gray-50 transition-colors"
              >
                Close
              </button>
              <button
                type="button"
                onClick={printClinicalReport}
                className="w-full sm:w-auto px-4 py-2 rounded-xl bg-primary-600 text-sm font-semibold text-white hover:bg-primary-700 transition-colors"
              >
                Download Report
              </button>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        isOpen={!!uploadAlertMessage}
        onClose={() => setUploadAlertMessage(null)}
        title="Invalid MRI Upload"
        maxWidth="sm"
        showHeader={false}
        bodyClassName="px-5 py-6 sm:px-6 sm:py-7"
      >
        <div className="text-center">
          <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-amber-100">
            <HiOutlineExclamationTriangle className="h-8 w-8 text-amber-600" />
          </div>
          <h3 className="text-lg font-bold text-gray-900">Upload Validation Failed</h3>
          <p className="mt-3 text-sm leading-6 text-gray-600">
            {uploadAlertMessage}
          </p>
          <button
            type="button"
            onClick={() => setUploadAlertMessage(null)}
            className="mt-6 inline-flex w-full items-center justify-center rounded-xl bg-primary-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-primary-700"
          >
            Okay
          </button>
        </div>
      </Modal>

    </div>
  );
};

export default UploadMRI;
