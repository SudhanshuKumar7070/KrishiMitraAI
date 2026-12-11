export type FarmStatus = 'draft' | 'active' | 'inactive';
export type BoundaryStatus = 'draft' | 'confirmed' | 'superseded';
export type BaselineStatus =
  | 'queued'
  | 'processing'
  | 'partial'
  | 'completed'
  | 'failed'
  | 'unavailable';

export interface GeoJsonPolygon {
  type: 'Polygon';
  coordinates: number[][][];
}

export interface FarmBoundary {
  _id: string;
  farmId: string;
  version: number;
  geometry: GeoJsonPolygon;
  areaSqMeters: number;
  perimeterMeters: number;
  captureMethod: 'manual';
  status: BoundaryStatus;
  createdBy: string;
  confirmedAt?: string | null;
  createdAt: string;
}

export interface ProviderStatus {
  name: string;
  capability: string;
  status: 'pending' | 'processing' | 'completed' | 'failed' | 'unavailable';
  message: string;
  updatedAt?: string;
}

export interface FarmBaseline {
  _id: string;
  farmId: string;
  boundaryId: string | Partial<FarmBoundary>;
  version: number;
  status: BaselineStatus;
  providers: {
    sentinel2?: ProviderStatus;
    agroMonitoring?: ProviderStatus;
    copernicusDem?: ProviderStatus;
  };
  observationIds: string[];
  summary: Record<string, unknown> | null;
  findings: Array<Record<string, unknown>>;
  limitations: string[];
  processingVersion: string;
  modelVersion: string;
  generatedAt?: string | null;
  createdAt: string;
}

export interface FarmObservation {
  _id: string;
  farmId: string;
  boundaryId: string;
  source: string;
  observationType: string;
  observedAt: string;
  ingestedAt: string;
  data: Record<string, unknown>;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface Farm {
  _id: string;
  ownerId: string;
  name: string;
  description: string;
  currentBoundaryId: string | FarmBoundary | null;
  currentBoundary?: FarmBoundary | null;
  latestBaseline?: FarmBaseline | null;
  status: FarmStatus;
  createdAt: string;
  updatedAt: string;
}

export interface FarmDetails extends Farm {
  boundaries: FarmBoundary[];
  baselines: FarmBaseline[];
  observations: FarmObservation[];
}

export interface LocationResolutionResult {
  resolution: 'SINGLE_MATCH' | 'MULTIPLE_MATCHES' | 'NO_MATCH';
  poorGpsAccuracy: boolean;
  accuracyMeters: number | null;
  recommendedAction: string;
  matches: Array<{
    farmId: string;
    farmName: string;
    boundaryId: string;
    boundaryVersion: number;
    areaSqMeters: number;
  }>;
}

