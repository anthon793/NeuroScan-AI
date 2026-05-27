// ─────────────────────────────────────────────────────────
// API Request / Response types for all backend endpoints
// ─────────────────────────────────────────────────────────

import type { UserRole } from '../types';

// ─── Generic ─────────────────────────────────────────────

/** Standard envelope returned by every API response */
export interface ApiResponse<T = void> {
  success: boolean;
  message?: string;
  data: T;
}

/** Paginated list responses */
export interface PaginatedResponse<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

/** Generic query params for list endpoints */
export interface PaginationParams {
  page?: number;
  pageSize?: number;
  search?: string;
  sortBy?: string;
  sortOrder?: 'asc' | 'desc';
}

/** File upload progress callback */
export type UploadProgressCallback = (progress: number) => void;

// ─── Auth ────────────────────────────────────────────────

export interface LoginRequest {
  email: string;
  password: string;
}

export interface LoginResponse {
  token: string;
  refreshToken: string;
  expiresIn: number;
  user: AuthUser;
}

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  avatar: string;
  department?: string;
  isActive: boolean;
  lastLogin: string;
}

export interface RefreshTokenRequest {
  refreshToken: string;
}

export interface RefreshTokenResponse {
  token: string;
  refreshToken: string;
  expiresIn: number;
}

export interface ForgotPasswordRequest {
  email: string;
}

export interface ResetPasswordRequest {
  token: string;
  newPassword: string;
  confirmPassword: string;
}

export interface ChangePasswordRequest {
  currentPassword: string;
  newPassword: string;
  confirmPassword: string;
}

// ─── Dashboard ───────────────────────────────────────────

export interface DashboardStats {
  totalScans: number;
  tumorsDetected: number;
  avgConfidence: number;
  modelMap50?: number;
  activeModels: number;
  pendingReviews: number;
  totalPatients: number;
  scansToday?: number;
  weeklyUploaded?: number;
}

export interface WeeklyActivityParams {
  startDate?: string; // ISO date
  endDate?: string;
}

export interface WeeklyActivityPoint {
  day: string;
  date: string;
  scans: number;
  detections: number;
}

export interface TumorDistribution {
  type: string;
  percentage: number;
  count: number;
  color: string;
}

// ─── Scans / MRI Upload ──────────────────────────────────

export interface ScanListParams extends PaginationParams {
  status?: 'pending' | 'processing' | 'completed' | 'failed';
  tumorDetected?: boolean;
  patientId?: string;
  startDate?: string;
  endDate?: string;
}

export interface ScanRecord {
  id: string;
  patientId: string;
  patientName: string;
  date: string;
  createdAt?: string;
  updatedAt?: string;
  status: 'pending' | 'processing' | 'completed' | 'failed';
  tumorDetected: boolean;
  confidence: number;
  tumorType?: string;
  location?: string;
  boundingBox?: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
  uploadedBy: string;
  imageUrl?: string;
  annotatedImageUrl?: string;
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
  spacingXyz?: [number, number, number];
  originXyz?: [number, number, number];
  volumeShape?: [number, number, number] | null;
  sliceIndex?: number | null;
  tumorCenter3d?: [number, number, number] | null;
  tumorPoints3d?: [number, number, number][] | null;
  nlpInterpretation?: string;
  explanationImageUrl?: string;
  explanationMimeType?: string;
  explanationSummary?: Record<string, unknown> | null;
}

export type ScanOrientation = 'axial' | 'sagittal' | 'coronal';

export interface UploadScanRequest {
  patientId: string;
  file: File;
}

export interface UploadScanResponse {
  scanId: string;
  status: 'pending';
  uploadedAt: string;
  orientation?: ScanOrientation;
  orientationConfidence?: number;
  orientationCertain?: boolean;
  predictedOrientation?: ScanOrientation;
  predictedOrientationConfidence?: number;
  predictedOrientationCertain?: boolean;
  metadataReady?: boolean;
}

export interface DetectionRequest {
  scanId: string;
  modelId?: string; // which model version to use
  orientation?: ScanOrientation;
}

export interface Generate3DRequest {
  imageId: string;
  boundingBox?: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
  force?: boolean;
}

export interface DetectionResult {
  scanId: string;
  tumorDetected: boolean;
  confidence: number;
  tumorType: string;
  reviewRecommended?: boolean;
  topPredictions?: Array<{
    tumorType: string;
    confidence: number;
    boundingBox: {
      x: number;
      y: number;
      width: number;
      height: number;
    };
  }>;
  location: string;
  boundingBox: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
  imageSize?: {
    width: number;
    height: number;
  };
  processingTime: number; // milliseconds
  modelVersion: string;
  annotatedImageUrl: string;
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
  explanationImageUrl?: string;
  explanationMimeType?: string;
  explanationSummary?: Record<string, unknown> | null;
  sliceIndex?: number | null;
  tumorCenter3d?: [number, number, number] | null;
  tumorPoints3d?: [number, number, number][] | null;
  nlpInterpretation?: string;
}

export interface ReconstructionPayload {
  scanId: string;
  orientation: ScanOrientation;
  orientationConfidence?: number | null;
  orientationCertain?: boolean | null;
  predictedOrientation?: ScanOrientation | null;
  predictedOrientationConfidence?: number | null;
  predictedOrientationCertain?: boolean | null;
  orientationReviewed?: boolean | null;
  orientationReviewedBy?: string | null;
  orientationReviewedAt?: string | null;
  orientationWasCorrected?: boolean | null;
  spacingXyz: [number, number, number];
  originXyz: [number, number, number];
  volumeShape?: [number, number, number] | null;
  sliceIndex?: number | null;
  tumorDetected: boolean;
  tumorCenter3d?: [number, number, number] | null;
  tumorPoints3d?: [number, number, number][];
  boundingBox?: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
}

export interface MeshPayload {
  format: 'indexed-triangles';
  vertices: [number, number, number][];
  faces: [number, number, number][];
}

export interface Visualization3DPayload {
  scanId?: string;
  scan_id?: string;
  cached?: boolean;
  processingTimeMs?: number;
  processing_time_ms?: number;
  segmentationModel?: string;
  segmentation_model?: string;
  segmentationConfidence?: number;
  segmentation_confidence?: number;
  clinicalValid?: boolean;
  clinical_valid?: boolean;
  mode?: 'volumetric-3d' | 'jpg-2.5d' | 'realistic-3d-mapped';
  warning?: string | null;
  spacingXyz?: [number, number, number];
  spacing_xyz?: [number, number, number];
  originXyz?: [number, number, number];
  origin_xyz?: [number, number, number];
  volumeShape?: [number, number, number];
  volume_shape?: [number, number, number];
  tumorDetected?: boolean;
  tumor_detected?: boolean;
  tumorCenter3d?: [number, number, number] | null;
  tumor_center_3d?: [number, number, number] | null;
  tumorVoxelCount?: number;
  tumor_voxel_count?: number;
  mesh?: MeshPayload;
  previewSlices?: string[];
  preview_slices?: string[];

  // NEW: Realistic brain model rendering
  brainModel?: {
    format: string;
    vertices: number[][];
    faces: number[][];
    metadata?: Record<string, any>;
  };
  brain_model?: {
    format: string;
    vertices: number[][];
    faces: number[][];
    metadata?: Record<string, any>;
  };
  tumorMesh?: {
    format: string;
    vertices: number[][];
    faces: number[][];
  };
  tumor_mesh?: {
    format: string;
    vertices: number[][];
    faces: number[][];
  };
  tumor_vertex_count?: number;
  tumor_face_count?: number;
  bounding_box?: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
  image_dimensions?: {
    width: number;
    height: number;
  };
  model_type?: string;
  coordinate_system?: string;
  pipelineVersion?: string;
  pipeline_version?: string;
}

// ─── Training ────────────────────────────────────────────

export interface StartTrainingRequest {
  epochs: number;
  batchSize: number;
  imgSize: number;
  learningRate: number;
  model: string;
  datasetId: string;
}

export interface TrainingJob {
  id: string;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'stopped';
  config: StartTrainingRequest;
  startedAt: string;
  completedAt?: string;
  currentEpoch: number;
  totalEpochs: number;
  progress: number; // 0-100
}

export interface TrainingEpochMetrics {
  epoch: number;
  precision: number;
  recall: number;
  mAP50: number;
  mAP5095: number;
  f1: number;
  boxLoss: number;
  clsLoss: number;
  dflLoss: number;
  elapsedTime: number; // seconds
}

export interface TrainingLogEntry {
  timestamp: string;
  level: 'info' | 'warning' | 'error';
  message: string;
}

export interface TrainingHistoryParams extends PaginationParams {
  status?: TrainingJob['status'];
}

// ─── Datasets ────────────────────────────────────────────

export interface DatasetListParams extends PaginationParams {
  format?: string;
  status?: 'ready' | 'processing' | 'error';
}

export interface DatasetRecord {
  id: string;
  name: string;
  size: string;
  images: number;
  annotations: number;
  uploadDate: string;
  status: 'ready' | 'processing' | 'error';
  format: string;
  description?: string;
  classes?: string[];
}

export interface CreateDatasetRequest {
  name: string;
  format: 'YOLO' | 'COCO' | 'VOC';
  description?: string;
  file: File;
}

export interface DatasetSummary {
  totalDatasets: number;
  totalImages: number;
  totalAnnotations: number;
}

// ─── Model / Evaluation Metrics ──────────────────────────

export interface ModelInfo {
  id: string;
  name: string;
  architecture: string;
  parameters: string;
  flops: string;
  inputSize: string;
  classes: string[];
  datasetName: string;
  epochs: number;
  batchSize: number;
  optimizer: string;
  trainingTime: string;
  version: string;
  createdAt: string;
}

export interface ModelMetricsSummary {
  precision: number;
  recall: number;
  mAP50: number;
  mAP5095: number;
  f1: number;
}

export interface PRCurvePoint {
  recall: number;
  precision: number;
}

export interface ConfusionMatrix {
  labels: string[];
  matrix: number[][]; // percentages
}

export interface LossHistoryPoint {
  epoch: number;
  boxLoss: number;
  clsLoss: number;
  dflLoss: number;
}

// ─── Reports ─────────────────────────────────────────────

export interface ReportListParams extends PaginationParams {
  type?: 'detection' | 'training' | 'evaluation';
}

export interface ReportRecord {
  id: string;
  title: string;
  type: 'detection' | 'training' | 'evaluation';
  date: string;
  generatedBy: string;
  size: string;
  downloadUrl: string;
}

export interface GenerateReportRequest {
  type: 'pdf' | 'csv';
  title?: string;
  scanIds?: string[];
  trainingJobId?: string;
  dateRange?: { start: string; end: string };
}

export interface GenerateReportResponse {
  reportId: string;
  status: 'generating' | 'ready';
  estimatedTime?: number; // seconds
  downloadUrl?: string;
}

// ─── Users ───────────────────────────────────────────────

export interface UserListParams extends PaginationParams {
  role?: UserRole;
  isActive?: boolean;
}

export interface UserRecord {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  avatar: string;
  department?: string;
  isActive: boolean;
  lastLogin?: string;
  createdAt: string;
}

export interface CreateUserRequest {
  name: string;
  email: string;
  password: string;
  role: UserRole;
  department?: string;
}

export interface UpdateUserRequest {
  name?: string;
  email?: string;
  role?: UserRole;
  department?: string;
}

// ─── Patients ────────────────────────────────────────────

export interface PatientListParams extends PaginationParams {
  status?: 'active' | 'discharged' | 'referred';
}

export interface PatientRecord {
  id: string;
  fileNo: string;
  firstName: string;
  lastName: string;
  dateOfBirth: string;
  age: number;
  gender: 'Male' | 'Female';
  bloodType: string;
  phone: string;
  email: string;
  address: string;
  city: string;
  emergencyContact: {
    name: string;
    relation: string;
    phone: string;
  };
  height: string;
  weight: string;
  bmi: number;
  allergies: string[];
  chronicConditions: string[];
  medications: string[];
  primaryPhysician: string;
  registrationDate: string;
  lastVisit: string;
  status: 'active' | 'discharged' | 'referred';
  insuranceProvider: string;
  insuranceId: string;
  mriScans: number;
  diagnosis: string;
  notes: string;
}

export interface CreatePatientRequest {
  firstName: string;
  lastName: string;
  dateOfBirth: string;
  gender: 'Male' | 'Female';
  bloodType: string;
  phone: string;
  email: string;
  address: string;
  city: string;
  emergencyContact: {
    name: string;
    relation: string;
    phone: string;
  };
  height: string;
  weight: string;
  allergies: string[];
  chronicConditions: string[];
  medications: string[];
  primaryPhysician: string;
  insuranceProvider: string;
  insuranceId: string;
}

export interface UpdatePatientRequest extends Partial<CreatePatientRequest> {
  status?: 'active' | 'discharged' | 'referred';
  diagnosis?: string;
}

export interface PatientClinicalNote {
  id: string;
  patientId: string;
  content: string;
  createdBy: string;
  createdAt: string;
}

export interface AddClinicalNoteRequest {
  patientId: string;
  content: string;
}

// ─── Notifications ───────────────────────────────────────

export interface NotificationListParams {
  unreadOnly?: boolean;
  page?: number;
  pageSize?: number;
}

export interface NotificationRecord {
  id: string;
  title: string;
  message: string;
  time: string;
  read: boolean;
  type: 'info' | 'success' | 'warning' | 'error';
}

// ─── System Settings ─────────────────────────────────────

export interface SystemSettings {
  model: {
    confidenceThreshold: number;
    iouThreshold: number;
    maxDetections: number;
    enableGPU: boolean;
    autoRetrain: boolean;
    retrainThreshold: number;
  };
  notifications: {
    emailAlerts: boolean;
    scanCompletionNotify: boolean;
    trainingCompletionNotify: boolean;
    systemAlerts: boolean;
  };
  security: {
    sessionTimeout: number;
    mfaEnabled: boolean;
    passwordExpiry: number;
    ipWhitelisting: boolean;
  };
  system: {
    darkMode: boolean;
    autoBackup: boolean;
    backupFrequency: string;
    logLevel: string;
    maintenanceMode: boolean;
  };
}

export interface SystemInfo {
  version: string;
  runtimeVersion: string;
  lastUpdated: string;
  uptime: string;
  updateAvailable: boolean;
  latestVersion?: string;
}
