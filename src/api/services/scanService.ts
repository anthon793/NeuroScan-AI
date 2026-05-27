// ─────────────────────────────────────────────────────────
// Scan Service — upload MRI, run detection, list scans
// ─────────────────────────────────────────────────────────

import apiClient from '../client';
import type {
  ApiResponse,
  PaginatedResponse,
  ScanListParams,
  ScanRecord,
  UploadScanResponse,
  DetectionRequest,
  Generate3DRequest,
  DetectionResult,
  ReconstructionPayload,
  Visualization3DPayload,
  ScanOrientation,
  UploadProgressCallback,
} from '../types';

const SCANS = '/scans';

const normalizeConfidence = (value: number): number => (
  value > 1 ? value / 100 : value
);

const normalizeScan = (scan: ScanRecord): ScanRecord => ({
  ...scan,
  confidence: normalizeConfidence(scan.confidence),
});

const scanService = {
  /**
   * GET /scans?page=&pageSize=&status=&patientId=&search=&sortBy=&sortOrder=
   * Paginated list of MRI scans with optional filters.
   */
  async list(params?: ScanListParams): Promise<PaginatedResponse<ScanRecord>> {
    const { data } = await apiClient.get<ApiResponse<PaginatedResponse<ScanRecord>>>(
      SCANS,
      { params },
    );
    return {
      ...data.data,
      items: data.data.items.map(normalizeScan),
    };
  },

  /**
   * GET /scans/:id
   * Get a single scan record by ID.
   */
  async getById(scanId: string): Promise<ScanRecord> {
    const { data } = await apiClient.get<ApiResponse<ScanRecord>>(
      `${SCANS}/${scanId}`,
    );
    return normalizeScan(data.data);
  },

  /**
   * POST /scans/upload
   * Upload a new MRI image file (multipart/form-data).
   * Accepts JPEG, PNG, DICOM — max 50 MB.
   */
  async upload(
    file: File,
    patientId: string,
    onProgress?: UploadProgressCallback,
    patientName?: string,
  ): Promise<UploadScanResponse> {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('patient_id', patientId);
    if (patientName) {
      formData.append('patient_name', patientName);
    }

    const { data } = await apiClient.post<ApiResponse<UploadScanResponse>>(
      `${SCANS}/upload`,
      formData,
      {
        headers: { 'Content-Type': 'multipart/form-data' },
        timeout: 120_000, // 2 min for large files
        onUploadProgress: (event) => {
          if (onProgress && event.total) {
            onProgress(Math.round((event.loaded * 100) / event.total));
          }
        },
      },
    );
    return data.data;
  },

  /**
   * POST /scans/:id/detect
   * Trigger YOLOv8 inference on an uploaded scan.
   * Optionally specify which model version to use.
   */
  async runDetection(payload: DetectionRequest): Promise<DetectionResult> {
    const { data } = await apiClient.post<ApiResponse<DetectionResult>>(
      `${SCANS}/${payload.scanId}/detect`,
      { modelId: payload.modelId, orientation: payload.orientation },
    );
    return {
      ...data.data,
      confidence: normalizeConfidence(data.data.confidence),
    };
  },

  async confirmOrientation(scanId: string, orientation: ScanOrientation): Promise<ScanRecord> {
    const { data } = await apiClient.post<ApiResponse<ScanRecord>>(
      `${SCANS}/${scanId}/orientation`,
      { orientation },
    );
    return normalizeScan(data.data);
  },

  async getReconstruction(scanId: string): Promise<ReconstructionPayload> {
    const { data } = await apiClient.get<ApiResponse<ReconstructionPayload>>(
      `${SCANS}/${scanId}/reconstruction`,
    );
    return data.data;
  },

  async generate3DVisualization(payload: Generate3DRequest): Promise<Visualization3DPayload> {
    const { data } = await apiClient.post<ApiResponse<Visualization3DPayload>>(
      `${SCANS}/generate-3d`,
      {
        imageId: payload.imageId,
        boundingBox: payload.boundingBox,
        force: payload.force ?? false,
      },
    );
    return data.data;
  },

  /**
   * GET /scans/:id/result
   * Fetch the detection result for a previously processed scan.
   */
  async getDetectionResult(scanId: string): Promise<DetectionResult> {
    const { data } = await apiClient.get<ApiResponse<DetectionResult>>(
      `${SCANS}/${scanId}/result`,
    );
    return {
      ...data.data,
      confidence: normalizeConfidence(data.data.confidence),
    };
  },

  /**
   * GET /scans/:id/annotated
   * Download the annotated image with bounding boxes as a Blob.
   */
  async downloadAnnotated(scanId: string): Promise<Blob> {
    const response = await apiClient.get(`${SCANS}/${scanId}/annotated`, {
      responseType: 'blob',
    });
    return response.data;
  },

  async downloadExplanationImage(scanId: string): Promise<Blob> {
    const response = await apiClient.get(`${SCANS}/${scanId}/explanation-image`, {
      responseType: 'blob',
    });
    return response.data;
  },

  /**
   * GET /scans/:id/review-pdf
   * Download detailed XAI-style PDF review for a completed detection.
   */
  async downloadReviewPdf(scanId: string): Promise<Blob> {
    const response = await apiClient.get(`${SCANS}/${scanId}/review-pdf`, {
      params: { _ts: Date.now() },
      responseType: 'blob',
    });
    return response.data;
  },

  /**
   * DELETE /scans/:id
   * Delete a scan record and its associated files.
   */
  async delete(scanId: string): Promise<void> {
    await apiClient.delete(`${SCANS}/${scanId}`);
  },

  async deleteMany(scanIds: string[]): Promise<{ deletedIds: string[]; failedIds: string[] }> {
    const uniqueIds = Array.from(new Set(scanIds.filter(Boolean)));
    const results = await Promise.allSettled(
      uniqueIds.map(async (scanId) => {
        await scanService.delete(scanId);
        return scanId;
      }),
    );

    return {
      deletedIds: uniqueIds.filter((_, index) => results[index].status === 'fulfilled'),
      failedIds: uniqueIds.filter((_, index) => results[index].status === 'rejected'),
    };
  },
};

export default scanService;
